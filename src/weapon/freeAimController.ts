/**
 * Chapter 6: Standalone Free-Aim Coupling & Unpredictable Aim Dynamics controller.
 * Zero Three.js / DOM dependencies so `node:test` runs cleanly in milliseconds.
 *
 * Guarantees:
 * - Single-source mouse routing (mouse delta enters FreeAimController FIRST, never double-applied)
 * - Soft asymmetric elliptical deadzone (left inward > right outward)
 * - Conservation-law continuous soft recentering (`freeAimTarget -= pull`, `bodyDelta += pull`)
 *   so world aim stays invariant while the bodycam torso smoothly rotates to catch up
 * - Symplectic Euler spring-damper integration substepped at FIXED_DT = 1/120
 * - Close-to-lens ADS curve (~0.20–0.28s) with subtle organic cheek-weld cant & Ch.2 FOV offset
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export const CH6_FIXED_DT = 1 / 120;
export const CH6_MAX_FRAME_DT = 0.05;

export interface Ch6FreeAimConfig {
  enabled: boolean;
  hipDeadzoneYawDeg: number; // default 9.0° (asymmetric left ~9.5°, right ~8.2°)
  hipDeadzonePitchDeg: number; // default 6.5°
  adsDeadzoneYawDeg: number; // default 2.0°
  adsDeadzonePitchDeg: number; // default 1.4°
  baseBodyTransferHip: number; // default 0.16
  baseBodyTransferAds: number; // default 0.55
  recenterRateHip: number; // default 1.7 /s
  recenterRateAds: number; // default 4.2 /s
  inertiaScale: number; // 0.2..2.0, default 1.0
  adsReliefDist: number; // 0.09..0.28 m, default 0.135 m
  adsSightOffsetY: number; // -0.03..+0.03 m, default 0.00 m
  adsCantRollDeg: number; // -8..+2°, default -3.0°
  adsFovOffsetDeg: number; // -16..0°, default -9.0°
  stockCollapse: number; // 0.0 (extended) .. 1.0 (CQB collapsed), default 0.0
  rearApertureWidth: number; // 0.8..2.0x, default 1.35x
  adsNearDofScale: number; // 0.3..1.2, default 0.78
}

export const DEFAULT_CH6_FREE_AIM_CONFIG: Ch6FreeAimConfig = {
  enabled: true,
  hipDeadzoneYawDeg: 9.0,
  hipDeadzonePitchDeg: 6.5,
  adsDeadzoneYawDeg: 2.0,
  adsDeadzonePitchDeg: 1.4,
  baseBodyTransferHip: 0.16,
  baseBodyTransferAds: 0.55,
  recenterRateHip: 1.7,
  recenterRateAds: 4.2,
  inertiaScale: 1.0,
  adsReliefDist: 0.135,
  adsSightOffsetY: 0.0,
  adsCantRollDeg: -3.0,
  adsFovOffsetDeg: -9.0,
  stockCollapse: 0.0,
  rearApertureWidth: 1.35,
  adsNearDofScale: 0.78,
};

export interface FreeAimStepInput {
  wantAds: boolean;
  isReloading: boolean;
  isPressCheck: boolean;
  isSprinting: boolean;
  baselineStress: number; // 0..1 from Ch.3
  oxygenDebt: number; // 0..1 from Ch.3
  paused: boolean;
}

export interface FreeAimTelemetry {
  enabled: boolean;
  freeYawDeg: number;
  freePitchDeg: number;
  ellipseRadius: number;
  adsFactor: number;
  adsFovOffsetDeg: number;
  weaponRollDeg: number;
  bodyTransferRatio: number;
  rearCapCamZ: number;
  buttpadCamZ: number;
}

export interface BodyDelta {
  yaw: number;
  pitch: number;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function safeFinite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

// Human asymmetry ratios around nominal hipfire yaw deadzone (9.0° -> left 9.5°, right 8.2°)
const ASYM_LEFT_RATIO = 9.5 / 9.0; // +yaw = turn left (inward cross-chest)
const ASYM_RIGHT_RATIO = 8.2 / 9.0; // -yaw = turn right (outward away from chest)

const MAX_SWEEP_ROLL_RAD = 6.5 * DEG2RAD;
const MAX_FREE_AIM_OVERSHOOT_RAD = 14.0 * DEG2RAD;

export class FreeAimController {
  public readonly config: Ch6FreeAimConfig;

  // Target free-aim angles (relative to torso/bodycam forward) — radians
  public targetYaw = 0;
  public targetPitch = 0;

  // Independent ~3 kg weapon wrist/arm inertia spring state — radians
  public weaponYaw = 0;
  public weaponPitch = 0;
  public weaponYawVel = 0;
  public weaponPitchVel = 0;
  public sweepRoll = 0;
  public sweepRollVel = 0;

  // Close-to-lens ADS transition spring (0 = hip, 1 = ADS, tiny natural overshoot allowed)
  public adsFactor = 0;
  public adsVel = 0;
  public adsArcRoll = 0; // subtle curved wrist-arc twist while bringing gun up to eye
  public adsArcDropY = 0; // subtle curved downward-then-up dip mid-transition

  // Dynamic FOV offset applied cleanly on top of Ch.2 base FOV (never mutates user slider!)
  public adsFovOffsetDeg = 0;

  // Pending bodycam target delta queued from mouse split + overflow + conservation recentering
  private pendingBodyYaw = 0;
  private pendingBodyPitch = 0;

  // Mouse speed estimate for gentle micro-aim recenter damping
  private recentMouseSpeed = 0;
  private smoothedMouseSpeed = 0;
  private lastTransferRatio = 0.16;
  private lastEllipseRadius = 0;
  private accumulator = 0;

  // Cached zero-allocation telemetry & delta output
  private readonly _bodyDelta: BodyDelta = { yaw: 0, pitch: 0 };
  private readonly _telemetry: FreeAimTelemetry = {
    enabled: true,
    freeYawDeg: 0,
    freePitchDeg: 0,
    ellipseRadius: 0,
    adsFactor: 0,
    adsFovOffsetDeg: 0,
    weaponRollDeg: 0,
    bodyTransferRatio: 0.16,
    rearCapCamZ: -0.35,
    buttpadCamZ: -0.10,
  };

  constructor(initialConfig: Partial<Ch6FreeAimConfig> = {}) {
    this.config = { ...DEFAULT_CH6_FREE_AIM_CONFIG, ...initialConfig };
  }

  public setConfig(partial: Partial<Ch6FreeAimConfig>): void {
    const wasEnabled = this.config.enabled;
    Object.assign(this.config, partial);
    if (wasEnabled && !this.config.enabled) {
      // Fold remaining freeAimTarget cleanly into torso so aim never jumps on A/B toggle!
      this.pendingBodyYaw += this.targetYaw;
      this.pendingBodyPitch += this.targetPitch;
      this.targetYaw = 0;
      this.targetPitch = 0;
      this.weaponYaw = 0;
      this.weaponPitch = 0;
      this.weaponYawVel = 0;
      this.weaponPitchVel = 0;
      this.sweepRoll = 0;
      this.sweepRollVel = 0;
      this.lastEllipseRadius = 0;
      this.lastTransferRatio = 1.0;
    }
  }

  public resetConfigDefaults(): void {
    Object.assign(this.config, DEFAULT_CH6_FREE_AIM_CONFIG);
  }

  public reset(): void {
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.weaponYaw = 0;
    this.weaponPitch = 0;
    this.weaponYawVel = 0;
    this.weaponPitchVel = 0;
    this.sweepRoll = 0;
    this.sweepRollVel = 0;
    this.adsFactor = 0;
    this.adsVel = 0;
    this.adsArcRoll = 0;
    this.adsArcDropY = 0;
    this.adsFovOffsetDeg = 0;
    this.pendingBodyYaw = 0;
    this.pendingBodyPitch = 0;
    this.recentMouseSpeed = 0;
    this.smoothedMouseSpeed = 0;
    this.lastTransferRatio = this.config.baseBodyTransferHip;
    this.lastEllipseRadius = 0;
    this.accumulator = 0;
  }

  private getCurrentDeadzoneRadii(yawHint = this.targetYaw): { maxYaw: number; maxPitch: number } {
    const a = clamp(this.adsFactor, 0, 1);
    const hipY = Math.max(0.5, safeFinite(this.config.hipDeadzoneYawDeg, 9.0)) * DEG2RAD;
    const adsY = Math.max(0.3, safeFinite(this.config.adsDeadzoneYawDeg, 2.0)) * DEG2RAD;
    const nominalYaw = lerp(hipY, adsY, a);
    // Subtle left/right human asymmetry (inward left wider than outward right in hipfire)
    const asymRatio = lerp(yawHint >= 0 ? ASYM_LEFT_RATIO : ASYM_RIGHT_RATIO, 1.0, a * 0.65);
    const hipP = Math.max(0.5, safeFinite(this.config.hipDeadzonePitchDeg, 6.5)) * DEG2RAD;
    const adsP = Math.max(0.3, safeFinite(this.config.adsDeadzonePitchDeg, 1.4)) * DEG2RAD;
    return {
      maxYaw: nominalYaw * asymRatio,
      maxPitch: lerp(hipP, adsP, a),
    };
  }

  private computeNormalizedRadius(u: number, v: number): { r: number; maxYaw: number; maxPitch: number } {
    const { maxYaw, maxPitch } = this.getCurrentDeadzoneRadii(u);
    const nx = u / Math.max(1e-4, maxYaw);
    const ny = v / Math.max(1e-4, maxPitch);
    return { r: Math.hypot(nx, ny), maxYaw, maxPitch };
  }

  /**
   * Single-source mouse router: call INSTEAD of feeding `bodycamRig.feedLookDelta()` directly!
   * Strictly conserves total mouse delta: `freeAimDelta + bodyDelta === (dYaw, dPitch)`.
   */
  public feedMouseDelta(dYawRaw: number, dPitchRaw: number, dtHint = 1 / 60): void {
    const dYaw = safeFinite(dYawRaw, 0);
    const dPitch = safeFinite(dPitchRaw, 0);
    const speedEst = Math.hypot(dYaw, dPitch) / Math.max(0.004, dtHint);
    this.recentMouseSpeed = Math.max(this.recentMouseSpeed, Math.min(25, speedEst));

    if (!this.config.enabled) {
      this.pendingBodyYaw += dYaw;
      this.pendingBodyPitch += dPitch;
      this.lastTransferRatio = 1.0;
      this.lastEllipseRadius = 0;
      return;
    }

    const a = clamp(this.adsFactor, 0, 1);
    const baseTransfer = lerp(
      clamp(this.config.baseBodyTransferHip, 0, 1),
      clamp(this.config.baseBodyTransferAds, 0, 1),
      a,
    );

    const { r: curR } = this.computeNormalizedRadius(this.targetYaw, this.targetPitch);
    const edgeWeight = smoothstep(0.35, 1.0, curR);
    const transfer = lerp(baseTransfer, 1.0, edgeWeight);
    this.lastTransferRatio = transfer;

    // Split delta cleanly between weapon free-aim and bodycam torso
    const freeShareYaw = dYaw * (1 - transfer);
    const freeSharePitch = dPitch * (1 - transfer);
    let bodyShareYaw = dYaw * transfer;
    let bodySharePitch = dPitch * transfer;

    let candYaw = this.targetYaw + freeShareYaw;
    let candPitch = this.targetPitch + freeSharePitch;

    // Soft boundary clamp onto ellipse r <= 1.0: 100% of overflow transfers cleanly to body!
    const { r: candR, maxYaw, maxPitch } = this.computeNormalizedRadius(candYaw, candPitch);
    if (candR > 1.0) {
      const clampedYaw = (candYaw / candR);
      const clampedPitch = (candPitch / candR);
      // Overflow = candidate - clamped (guaranteed exact delta conservation!)
      bodyShareYaw += candYaw - clampedYaw;
      bodySharePitch += candPitch - clampedPitch;
      candYaw = clampedYaw;
      candPitch = clampedPitch;
      this.lastEllipseRadius = 1.0;
      // Preserve boundary stability even if asymmetric yaw switched sign
      const recheck = this.computeNormalizedRadius(candYaw, candPitch);
      if (recheck.r > 1.0) {
        const sc = 1.0 / recheck.r;
        bodyShareYaw += candYaw * (1 - sc);
        bodySharePitch += candPitch * (1 - sc);
        candYaw *= sc;
        candPitch *= sc;
      }
      void maxYaw;
      void maxPitch;
    } else {
      this.lastEllipseRadius = candR;
    }

    this.targetYaw = candYaw;
    this.targetPitch = candPitch;
    this.pendingBodyYaw += bodyShareYaw;
    this.pendingBodyPitch += bodySharePitch;
  }

  /**
   * Returns & zeroes accumulated bodycam torso delta (from mouse split + overflow + conservation recenter).
   */
  public consumeBodyDelta(): BodyDelta {
    this._bodyDelta.yaw = this.pendingBodyYaw;
    this._bodyDelta.pitch = this.pendingBodyPitch;
    this.pendingBodyYaw = 0;
    this.pendingBodyPitch = 0;
    return this._bodyDelta;
  }

  /**
   * Steps fixed-timestep (1/120 s) symplectic spring-damper solver.
   * Freezes cleanly when `paused === true`.
   */
  public step(rawDt: number, timeScale: number, input: FreeAimStepInput): void {
    if (input.paused) return;

    const clampedRaw = clamp(safeFinite(rawDt, 0.016), 0, CH6_MAX_FRAME_DT);
    const scaledDt = clampedRaw * clamp(safeFinite(timeScale, 1.0), 0, 2.0);
    if (scaledDt <= 0) return;

    this.accumulator = Math.min(this.accumulator + scaledDt, CH6_MAX_FRAME_DT);
    let steps = 0;
    while (this.accumulator >= CH6_FIXED_DT && steps < 6) {
      this.stepSub(CH6_FIXED_DT, input);
      this.accumulator -= CH6_FIXED_DT;
      steps += 1;
    }
    if (steps === 0 && this.accumulator > 1e-5) {
      this.stepSub(this.accumulator, input);
      this.accumulator = 0;
    }
  }

  private stepSub(h: number, input: FreeAimStepInput): void {
    // Track smoothed mouse velocity for gentle micro-aim recenter damping
    this.smoothedMouseSpeed += (this.recentMouseSpeed - this.smoothedMouseSpeed) * (1 - Math.exp(-14 * h));
    this.recentMouseSpeed *= Math.exp(-20 * h);

    const stress = clamp(safeFinite(input.baselineStress, 0), 0, 1);
    const o2Debt = clamp(safeFinite(input.oxygenDebt, 0), 0, 1);
    const fatigue = clamp(stress * 0.55 + o2Debt * 0.65, 0, 1);

    // 1. State priority arbitration for ADS (Reload / Press-Check / Sprint smoothly suppress ADS!)
    const adsAllowed = !input.isReloading && !input.isPressCheck && !input.isSprinting;
    const adsTarget = input.wantAds && adsAllowed ? 1.0 : 0.0;

    // Curved wrist-arc ADS transition spring (~0.20–0.28s with slight organic settle/overshoot,
    // subtly slowed by high Ch.3 oxygenDebt/baselineStress)
    const speedMult = 1.0 / (1.0 + fatigue * 0.35);
    const kAds = (adsTarget > this.adsFactor ? 225 : 210) * speedMult;
    const cAds = (adsTarget > this.adsFactor ? 22.8 : 24.5) * Math.sqrt(speedMult);
    const adsAcc = (adsTarget - this.adsFactor) * kAds - this.adsVel * cAds;
    this.adsVel += adsAcc * h;
    this.adsFactor = clamp(this.adsFactor + this.adsVel * h, -0.02, 1.06);

    const aClamped = clamp(this.adsFactor, 0, 1);
    // Subtle curved mid-transition wrist arc (peaks at adsFactor = 0.5, zeroes cleanly at 0 & 1)
    const midArc = Math.sin(aClamped * Math.PI);
    this.adsArcRoll = -midArc * 0.095; // subtle canted lift-into-pocket feel
    this.adsArcDropY = -midArc * 0.016;

    // Clean Ch.2 FOV offset (0° -> -9° subtle focus pull, NOT sniper zoom!)
    this.adsFovOffsetDeg = safeFinite(this.config.adsFovOffsetDeg, -9.0) * aClamped;

    // If bypassed (instant A/B comparison), keep weapon rigidly centered!
    if (!this.config.enabled) {
      this.targetYaw = 0;
      this.targetPitch = 0;
      this.weaponYaw = 0;
      this.weaponPitch = 0;
      this.weaponYawVel = 0;
      this.weaponPitchVel = 0;
      this.sweepRoll = 0;
      this.sweepRollVel = 0;
      this.lastEllipseRadius = 0;
      this.lastTransferRatio = 1.0;
      return;
    }

    // 2. If entering tight ADS from a wide hipfire free-aim angle, gently shrink target inside ADS ellipse
    //    via exact conservation transfer into bodycam torso (zero aim jump!)
    const { r: curR } = this.computeNormalizedRadius(this.targetYaw, this.targetPitch);
    if (curR > 1.0) {
      const shrink = 1.0 - Math.exp(-10.5 * h);
      const clampedYaw = this.targetYaw / curR;
      const clampedPitch = this.targetPitch / curR;
      const pullYaw = (this.targetYaw - clampedYaw) * shrink;
      const pullPitch = (this.targetPitch - clampedPitch) * shrink;
      this.targetYaw -= pullYaw;
      this.targetPitch -= pullPitch;
      this.pendingBodyYaw += pullYaw;
      this.pendingBodyPitch += pullPitch;
    }

    // 3. Conservation-Law Continuous Soft Recentering (World Aim Stays Invariant!)
    //    Damped gently during tiny slow micro-aim adjustments so steady tracking never fights player.
    const baseRate = lerp(
      Math.max(0.0, safeFinite(this.config.recenterRateHip, 1.7)),
      Math.max(0.0, safeFinite(this.config.recenterRateAds, 4.2)),
      aClamped,
    );
    const isMicroAiming = this.smoothedMouseSpeed > 0.025 && this.smoothedMouseSpeed < 0.42;
    const microDamp = isMicroAiming ? 0.32 : 1.0;
    const effRate = baseRate * microDamp;
    if (effRate > 0.001) {
      const alpha = 1.0 - Math.exp(-effRate * h);
      const pullYaw = this.targetYaw * alpha;
      const pullPitch = this.targetPitch * alpha;
      this.targetYaw -= pullYaw;
      this.targetPitch -= pullPitch;
      this.pendingBodyYaw += pullYaw;
      this.pendingBodyPitch += pullPitch;
    }

    // Refresh normalized radius for telemetry
    this.lastEllipseRadius = clamp(this.computeNormalizedRadius(this.targetYaw, this.targetPitch).r, 0, 1);

    // 4. Independent ~3 kg Weapon Inertia & Lag Spring
    //    Hipfire: k = 135, c = 16.5 | ADS: k = 185, c = 22.0 | Slightly looser under sprint/fatigue
    const inertia = clamp(safeFinite(this.config.inertiaScale, 1.0), 0.2, 2.0);
    const kBase = lerp(135.0, 185.0, aClamped);
    const cBase = lerp(16.5, 22.0, aClamped);
    const sprintLoose = input.isSprinting ? 0.72 : 1.0;
    const fatigueLoose = 1.0 - fatigue * 0.16;
    const kScale = (1.0 / (0.45 + 0.55 * inertia)) * sprintLoose * fatigueLoose;
    const cScale = Math.sqrt(kScale);

    const kW = kBase * kScale;
    const cW = cBase * cScale;

    const accYaw = (this.targetYaw - this.weaponYaw) * kW - this.weaponYawVel * cW;
    this.weaponYawVel += accYaw * h;
    this.weaponYaw = clamp(
      this.weaponYaw + this.weaponYawVel * h,
      -MAX_FREE_AIM_OVERSHOOT_RAD,
      MAX_FREE_AIM_OVERSHOOT_RAD,
    );

    const accPitch = (this.targetPitch - this.weaponPitch) * kW - this.weaponPitchVel * cW;
    this.weaponPitchVel += accPitch * h;
    this.weaponPitch = clamp(
      this.weaponPitch + this.weaponPitchVel * h,
      -MAX_FREE_AIM_OVERSHOOT_RAD,
      MAX_FREE_AIM_OVERSHOOT_RAD,
    );

    // 5. Sweep-coupled wrist roll/cant proportional to horizontal weapon swing velocity
    //    (muzzle leads slightly ahead of rear receiver during quick horizontal sweeps!)
    const rollTarget = clamp(
      this.weaponYawVel * 0.055 * (1 - aClamped * 0.65) * (0.5 + 0.5 * inertia),
      -MAX_SWEEP_ROLL_RAD,
      MAX_SWEEP_ROLL_RAD,
    );
    const accRoll = (rollTarget - this.sweepRoll) * 140.0 - this.sweepRollVel * 16.0;
    this.sweepRollVel += accRoll * h;
    this.sweepRoll = clamp(this.sweepRoll + this.sweepRollVel * h, -MAX_SWEEP_ROLL_RAD, MAX_SWEEP_ROLL_RAD);
  }

  public getTelemetry(): FreeAimTelemetry {
    this._telemetry.enabled = this.config.enabled;
    this._telemetry.freeYawDeg = this.weaponYaw * RAD2DEG;
    this._telemetry.freePitchDeg = this.weaponPitch * RAD2DEG;
    this._telemetry.ellipseRadius = this.lastEllipseRadius;
    this._telemetry.adsFactor = clamp(this.adsFactor, 0, 1);
    this._telemetry.adsFovOffsetDeg = this.adsFovOffsetDeg;
    this._telemetry.weaponRollDeg = (this.sweepRoll + this.adsArcRoll) * RAD2DEG;
    this._telemetry.bodyTransferRatio = this.lastTransferRatio;
    return this._telemetry;
  }
}
