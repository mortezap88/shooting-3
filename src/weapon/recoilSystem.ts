/**
 * Chapter 7: Standalone Three-Stage Chaotic Recoil & Handling Instability System.
 * Zero Three.js / DOM dependencies so `node:test` runs cleanly in milliseconds.
 *
 * Exact Three.js coordinate signs (looking down -Z):
 * - Backward kick into shoulder: +Z translation
 * - Muzzle climb UP: +X pitch | Forward bolt-return dip DOWN: -X pitch
 * - Yaw kick RIGHT: -Y yaw | Yaw kick LEFT: +Y yaw
 * - Wrist roll twist CCW (top rail left): +Z roll | CW (top rail right): -Z roll
 *
 * Guarantees:
 * - Zero per-frame heap allocations (pre-allocated shock ring buffer & scatter plot buffer)
 * - Fixed-timestep symplectic Euler solver (FIXED_DT = 1/120, maxSubSteps = 4, clamped <= 0.05s)
 * - Zero setTimeout() — delayed chest shockwave advances strictly inside fixed-timestep loop
 * - Single-source dual-rate recovery split (persistent climb routed straight to bodycam/freeAim,
 *   never stored inside weapon spring -> zero double-climbing!)
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export const CH7_FIXED_DT = 1 / 120;
export const CH7_MAX_FRAME_DT = 0.05;
export const CH7_MAX_SUBSTEPS = 4;
export const CH7_MAX_PENDING_SHOCKS = 8;
export const CH7_SCATTER_CAPACITY = 10;

// Authentic MP5 cyclic rate: 780 RPM -> 0.076923 s between rounds
export const MP5_AUTO_RPM = 780;
export const MP5_AUTO_INTERVAL = 60 / MP5_AUTO_RPM;
export const MAX_AUTO_SHOTS_PER_FRAME = 2;

// Safety clamps (radians / meters)
export const MAX_WEAPON_POS_Z = 0.095;
export const MAX_WEAPON_PITCH_RAD = 14.0 * DEG2RAD;
export const MAX_WEAPON_YAW_RAD = 9.0 * DEG2RAD;
export const MAX_WEAPON_ROLL_RAD = 11.0 * DEG2RAD;
export const MAX_CAM_SHOCK_PITCH_RAD = 5.0 * DEG2RAD;
export const MAX_CAM_SHOCK_YAW_RAD = 3.2 * DEG2RAD;
export const MAX_CAM_SHOCK_ROLL_RAD = 4.5 * DEG2RAD;
export const MAX_FOV_PUNCH_DEG = 3.5;

/**
 * Computes maximum safe ADS linear +Z recoil kickback (meters) so the sealed rear
 * receiver cap never clips through `camera.near`.
 */
export function computeAdsMaxRecoilZ(
  adsEyeReliefDist: number,
  rearCapDistBehindSight: number,
  cameraNear = 0.03,
  safetyMargin = 0.025,
): number {
  const relief = safeFinite(adsEyeReliefDist, 0.135);
  const capDist = safeFinite(rearCapDistBehindSight, 0.052);
  const near = safeFinite(cameraNear, 0.03);
  const margin = safeFinite(safetyMargin, 0.025);
  return Math.max(0.012, relief - capDist - near - margin);
}

// Mechanical two-beat bolt timings (seconds)
export const BOLT_SLAM_END = 0.024;
export const BOLT_DWELL_END = 0.044;
export const BOLT_RETURN_END = 0.072;

export type RecoilPresetId = 'mp5' | '556' | '762';
export type BoltPhaseLabel = 'Closed' | 'Slam' | 'Dwell' | 'Return' | 'Locked';

export interface Ch7RecoilConfig {
  enabled: boolean;
  preset: RecoilPresetId;
  weaponKickScale: number; // default 1.0
  wristTwistVariance: number; // default 1.0
  cameraDelayMs: number; // default 20 ms (18–24 typical)
  cameraShockScale: number; // default 1.0
  fovPunchDeg: number; // default 1.55°
  instabilityRamp: number; // default 1.0
  boltReturnDipScale: number; // default 1.0
  persistentClimbRatio: number; // default 0.43 (0.38–0.48)
  releaseDipScale: number; // default 1.0
  rpm: number; // default 780 (MP5)
}

export const CH7_PRESETS: Record<RecoilPresetId, Omit<Ch7RecoilConfig, 'enabled' | 'preset'>> = {
  mp5: {
    weaponKickScale: 1.0,
    wristTwistVariance: 1.0,
    cameraDelayMs: 20,
    cameraShockScale: 1.0,
    fovPunchDeg: 1.55,
    instabilityRamp: 1.0,
    boltReturnDipScale: 1.0,
    persistentClimbRatio: 0.43,
    releaseDipScale: 1.0,
    rpm: 780,
  },
  '556': {
    weaponKickScale: 1.38,
    wristTwistVariance: 1.28,
    cameraDelayMs: 21,
    cameraShockScale: 1.35,
    fovPunchDeg: 2.05,
    instabilityRamp: 1.25,
    boltReturnDipScale: 1.22,
    persistentClimbRatio: 0.48,
    releaseDipScale: 1.2,
    rpm: 720,
  },
  '762': {
    weaponKickScale: 1.82,
    wristTwistVariance: 1.62,
    cameraDelayMs: 22,
    cameraShockScale: 1.78,
    fovPunchDeg: 2.65,
    instabilityRamp: 1.55,
    boltReturnDipScale: 1.55,
    persistentClimbRatio: 0.54,
    releaseDipScale: 1.48,
    rpm: 600,
  },
};

export const DEFAULT_CH7_RECOIL_CONFIG: Ch7RecoilConfig = {
  enabled: true,
  preset: 'mp5',
  ...CH7_PRESETS.mp5,
};

export interface RecoilStanceInput {
  isAuto: boolean;
  adsFactor: number; // 0 = hip, 1 = ADS
  crouchFactor: number; // 0 = stand, 1 = crouched
  speedMps: number;
  leanAbs: number; // 0..1
  recoilInstabilityFactor: number; // 0..1 from Ch.3
  isHoldingBreath: boolean;
  isCanted?: boolean;
  isCqbRetracted?: boolean;
}

export interface RecoilShotResult {
  pitchKickDeg: number;
  yawKickDeg: number;
  rollKickDeg: number;
  stanceMult: number;
  burstMult: number;
  fireHeat: number;
  burstCount: number;
}

export interface ShotScatterPoint {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  heat: number;
}

export interface PendingShock {
  active: boolean;
  delayRemaining: number;
  pitch: number; // rad/s velocity impulse
  yaw: number; // rad/s velocity impulse
  roll: number; // rad/s velocity impulse
  fovPunch: number; // degrees
}

export interface PersistentClimbDelta {
  pitch: number; // rad (+ = up)
  yaw: number; // rad (- = right, + = left)
}

export interface Ch7RecoilTelemetry {
  enabled: boolean;
  preset: RecoilPresetId;
  fireHeat: number;
  burstCount: number;
  stanceMult: number;
  boltPhase: BoltPhaseLabel;
  lastKickPitchDeg: number;
  lastKickYawDeg: number;
  lastKickRollDeg: number;
  fovPunchDeg: number;
  scatterCount: number;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function safeFinite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class RecoilSystem {
  public readonly config: Ch7RecoilConfig;

  // Stage 1: Primary 6-DoF Weapon Snap (dual-rate fast punch + slower shoulder return)
  public weaponPosX = 0;
  public weaponPosY = 0;
  public weaponPosZ = 0;
  private weaponPosXVel = 0;
  private weaponPosYVel = 0;
  private weaponPosZVel = 0;

  // Fast snap spring (k ≈ 260, c ≈ 20)
  private fastPitch = 0;
  private fastPitchVel = 0;
  private fastYaw = 0;
  private fastYawVel = 0;
  private fastRoll = 0;
  private fastRollVel = 0;

  // Slower shoulder recovery spring (k ≈ 85, c ≈ 14)
  private slowPitch = 0;
  private slowPitchVel = 0;
  private slowYaw = 0;
  private slowYawVel = 0;
  private slowRoll = 0;
  private slowRollVel = 0;

  // Combined weapon rotation outputs (radians, clamped safely)
  public weaponPitch = 0;
  public weaponYaw = 0;
  public weaponRoll = 0;

  // Persistent climb delta queued for Ch.6 / Ch.1 target angles (zero double-climbing!)
  private pendingClimbPitch = 0;
  private pendingClimbYaw = 0;
  private readonly _climbOut: PersistentClimbDelta = { pitch: 0, yaw: 0 };

  // Stage 2: Delayed bodycam shock spring (k ≈ 92, c ≈ 10.5) + additive FOV punch
  public camShockPitch = 0;
  public camShockYaw = 0;
  public camShockRoll = 0;
  private camShockPitchVel = 0;
  private camShockYawVel = 0;
  private camShockRollVel = 0;
  public fovPunchDeg = 0;
  private fovPunchTarget = 0;

  // Pre-allocated ring buffer for delayed shock impulses (NO setTimeout!)
  public readonly pendingShocks: PendingShock[] = Array.from({ length: CH7_MAX_PENDING_SHOCKS }, () => ({
    active: false,
    delayRemaining: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    fovPunch: 0,
  }));
  private shockCursor = 0;

  // Stage 3: Cumulative instability, burst tracking, release over-comp dip, and cadence accumulator
  public fireHeat = 0;
  public burstCount = 0;
  public lastStanceMult = 1.0;
  public timeSinceShot = 10;
  public triggerHeldPrev = false;
  public semiModeActive = true;
  private fireAccumulator = 0;
  private releaseDipPitch = 0;
  private releaseDipVel = 0;
  private triggerSqueezeNudge = 0; // tiny stress anticipation in SEMI

  // Optional dynamic ADS linear +Z kickback clamp (meters) updated from weapon geometry
  private adsMaxRecoilZ = MAX_WEAPON_POS_Z;
  private lastAdsFactor = 0;

  // Mechanical two-beat bolt cycle & frame rattle
  public boltPhase: BoltPhaseLabel = 'Closed';
  public boltStroke = 0; // 0 = battery, 1 = locked rearward
  public boltRattleZ = 0; // subtle ~22Hz metallic buzz (<= 0.002m)
  private boltTimer = 0;
  private boltLastRound = false;
  private boltReturnDipFired = false;

  // Fixed-timestep accumulator
  private accumulator = 0;

  // Scatter history ring buffer (last 10 shots, zero allocations)
  public readonly scatterHistory: ShotScatterPoint[] = Array.from({ length: CH7_SCATTER_CAPACITY }, () => ({
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    heat: 0,
  }));
  private scatterHead = 0;
  private scatterCount = 0;
  private lastKickPitchDeg = 0;
  private lastKickYawDeg = 0;
  private lastKickRollDeg = 0;

  // Deterministic lightweight LCG PRNG seeded per instance
  private rng = 0x9e3779b9;

  // Cached telemetry output (zero allocations)
  private readonly _telemetry: Ch7RecoilTelemetry = {
    enabled: true,
    preset: 'mp5',
    fireHeat: 0,
    burstCount: 0,
    stanceMult: 1.0,
    boltPhase: 'Closed',
    lastKickPitchDeg: 0,
    lastKickYawDeg: 0,
    lastKickRollDeg: 0,
    fovPunchDeg: 0,
    scatterCount: 0,
  };

  constructor(initialConfig: Partial<Ch7RecoilConfig> = {}, seed = 0x9e3779b9) {
    this.config = { ...DEFAULT_CH7_RECOIL_CONFIG, ...initialConfig };
    this.rng = (seed >>> 0) || 1;
  }

  private rand(): number {
    this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0;
    return this.rng / 0xffffffff;
  }

  private randSigned(): number {
    return this.rand() * 2 - 1;
  }

  public setConfig(partial: Partial<Ch7RecoilConfig>): void {
    const wasEnabled = this.config.enabled;
    Object.assign(this.config, partial);
    if (wasEnabled && !this.config.enabled) {
      this.flush();
    }
  }

  public applyPreset(preset: RecoilPresetId): Ch7RecoilConfig {
    const p = CH7_PRESETS[preset];
    this.config.preset = preset;
    Object.assign(this.config, p);
    return { ...this.config };
  }

  public resetConfigDefaults(): Ch7RecoilConfig {
    Object.assign(this.config, DEFAULT_CH7_RECOIL_CONFIG);
    return { ...this.config };
  }

  /**
   * Flushes pending shocks, fire heat, burst count, springs, FOV punch, and bolt cycle cleanly.
   * Call on Reset Range, Reload start, and Toggle OFF.
   */
  public flush(keepBoltLocked = false): void {
    this.weaponPosX = 0;
    this.weaponPosY = 0;
    this.weaponPosZ = 0;
    this.weaponPosXVel = 0;
    this.weaponPosYVel = 0;
    this.weaponPosZVel = 0;
    this.fastPitch = 0;
    this.fastPitchVel = 0;
    this.fastYaw = 0;
    this.fastYawVel = 0;
    this.fastRoll = 0;
    this.fastRollVel = 0;
    this.slowPitch = 0;
    this.slowPitchVel = 0;
    this.slowYaw = 0;
    this.slowYawVel = 0;
    this.slowRoll = 0;
    this.slowRollVel = 0;
    this.weaponPitch = 0;
    this.weaponYaw = 0;
    this.weaponRoll = 0;
    this.pendingClimbPitch = 0;
    this.pendingClimbYaw = 0;
    this.camShockPitch = 0;
    this.camShockYaw = 0;
    this.camShockRoll = 0;
    this.camShockPitchVel = 0;
    this.camShockYawVel = 0;
    this.camShockRollVel = 0;
    this.fovPunchDeg = 0;
    this.fovPunchTarget = 0;
    for (let i = 0; i < CH7_MAX_PENDING_SHOCKS; i++) {
      this.pendingShocks[i].active = false;
      this.pendingShocks[i].delayRemaining = 0;
    }
    this.fireHeat = 0;
    this.burstCount = 0;
    this.lastStanceMult = 1.0;
    this.timeSinceShot = 10;
    this.fireAccumulator = 0;
    this.releaseDipPitch = 0;
    this.releaseDipVel = 0;
    this.triggerSqueezeNudge = 0;
    this.boltRattleZ = 0;
    this.boltTimer = 0;
    this.boltLastRound = false;
    this.boltReturnDipFired = false;
    if (!keepBoltLocked) {
      this.boltPhase = 'Closed';
      this.boltStroke = 0;
    }
    this.accumulator = 0;
  }

  public clearScatter(): void {
    this.scatterHead = 0;
    this.scatterCount = 0;
    this.lastKickPitchDeg = 0;
    this.lastKickYawDeg = 0;
    this.lastKickRollDeg = 0;
  }

  public reset(): void {
    this.flush(false);
    this.clearScatter();
    this.triggerHeldPrev = false;
  }

  public setAdsLinearZLimit(maxAdsRecoilZ: number, adsFactor: number): void {
    this.adsMaxRecoilZ = clamp(safeFinite(maxAdsRecoilZ, MAX_WEAPON_POS_Z), 0.012, MAX_WEAPON_POS_Z);
    this.lastAdsFactor = clamp(safeFinite(adsFactor, 0), 0, 1);
  }

  public getAutoInterval(): number {
    const rpm = clamp(safeFinite(this.config.rpm, MP5_AUTO_RPM), 180, 1200);
    return 60 / rpm;
  }

  /**
   * Computes physical cross-chapter stance multiplier (Ch.3 + Ch.4 + Ch.6).
   */
  public computeStanceMultiplier(s: RecoilStanceInput, nextBurstCount: number): { total: number; lateral: number; rollBonus: number } {
    const crouchFactor = clamp(safeFinite(s.crouchFactor, 0), 0, 1);
    const speed = Math.max(0, safeFinite(s.speedMps, 0));
    const leanAbs = clamp(safeFinite(s.leanAbs, 0), 0, 1);
    const adsFactor = clamp(safeFinite(s.adsFactor, 0), 0, 1);
    const physInstab = clamp(safeFinite(s.recoilInstabilityFactor, 0), 0, 1);

    // Ch.4 locomotion: crouch 0.72x | moving/strafing 1.22–1.35x | deep Q/E lean 1.28x (+roll twist)
    let mult = lerp(1.0, 0.72, crouchFactor);
    if (speed > 0.25) {
      const moveT = clamp((speed - 0.25) / 3.8, 0, 1);
      mult *= lerp(1.22, 1.35, moveT);
    }
    const leanWeight = clamp((leanAbs - 0.25) / 0.75, 0, 1);
    mult *= lerp(1.0, 1.28, leanWeight);
    const rollBonus = 1.0 + leanWeight * 0.42;

    // Ch.3 physiology: stress/O2 debt loosens grip even on round 1; hold-breath helps ONLY round 1 (0.84x)
    mult *= 1.0 + physInstab * 0.36;
    if (s.isHoldingBreath && nextBurstCount === 1) {
      mult *= 0.84;
    }

    // Ch.6 aim mode: ADS 0.78x lateral drift | hipfire 1.18x | canted 1.32x | CQB retracted 1.55x
    let lateral = 1.0;
    if (s.isCqbRetracted) {
      mult *= 1.55;
      lateral = 1.48;
    } else if (s.isCanted) {
      mult *= 1.32;
      lateral = 1.24;
    } else {
      const aimTotal = lerp(1.18, 0.94, adsFactor);
      mult *= aimTotal;
      lateral = lerp(1.18, 0.78, adsFactor);
    }

    return { total: mult, lateral, rollBonus };
  }

  /**
   * Frame-accurate cyclic fire gate for AUTO (780 RPM default, max 2 shots/frame) and SEMI.
   * Returns how many shots should fire THIS rendered frame (0, 1, or 2).
   */
  public consumeFireRequests(
    scaledDt: number,
    triggerHeld: boolean,
    isAuto: boolean,
    canShootNow: boolean,
  ): number {
    this.semiModeActive = !isAuto;
    const justPressed = !this.triggerHeldPrev && triggerHeld;
    const justReleased = this.triggerHeldPrev && !triggerHeld;
    this.triggerHeldPrev = triggerHeld;

    // Muscular trigger-release over-compensation dip ONLY after sustained burst (burstCount >= 3 && fireHeat >= 0.35)
    if (justReleased && this.config.enabled) {
      if (this.burstCount >= 3 && this.fireHeat >= 0.35) {
        const dipScale = clamp(safeFinite(this.config.releaseDipScale, 1.0), 0, 2.5);
        const dipDeg = lerp(1.0, 2.0, clamp((this.fireHeat - 0.35) / 0.65, 0, 1)) * dipScale;
        this.releaseDipVel += -dipDeg * DEG2RAD * 15.5;
      }
      this.burstCount = 0;
      this.fireAccumulator = 0;
    } else if (justReleased) {
      this.burstCount = 0;
      this.fireAccumulator = 0;
    }

    if (!canShootNow || !triggerHeld || !isAuto) {
      this.fireAccumulator = 0;
      return 0;
    }

    const interval = this.getAutoInterval();
    if (justPressed && this.fireAccumulator < interval) {
      this.fireAccumulator = interval;
    }
    this.fireAccumulator = Math.min(this.fireAccumulator + Math.max(0, scaledDt), interval * MAX_AUTO_SHOTS_PER_FRAME);
    let shots = 0;
    while (this.fireAccumulator >= interval && shots < MAX_AUTO_SHOTS_PER_FRAME) {
      this.fireAccumulator -= interval;
      shots += 1;
    }
    return shots;
  }

  /**
   * Fires one primary chaotic shot impulse across Stage 1 (weapon snap),
   * Stage 2 (delayed ring-buffered camera shock), Stage 3 (heat/burst escalation),
   * and Mechanical two-beat bolt cycle.
   */
  public triggerShot(stance: RecoilStanceInput, ammoRemaining: number): RecoilShotResult {
    this.burstCount += 1;
    this.timeSinceShot = 0;
    this.semiModeActive = !stance.isAuto;

    const stanceCalc = this.computeStanceMultiplier(stance, this.burstCount);
    this.lastStanceMult = stanceCalc.total;

    // Realistic burst curve:
    // round 1 = 1.24x surprise kick | rounds 2–3 = 0.94x shoulder load | 4+ = escalating loss of control!
    const ramp = clamp(safeFinite(this.config.instabilityRamp, 1.0), 0, 2.5);
    let burstMult = 1.0;
    if (this.burstCount === 1) {
      burstMult = 1.24;
    } else if (this.burstCount <= 3) {
      burstMult = 0.94;
    } else {
      burstMult = 1.0 + this.fireHeat * 0.95 * ramp;
    }

    // Trigger-squeeze micro-nudge in SEMI mode under high Ch.3 stress
    if (!stance.isAuto && stance.recoilInstabilityFactor > 0.35) {
      this.triggerSqueezeNudge = this.randSigned() * 0.006 * stance.recoilInstabilityFactor;
    } else {
      this.triggerSqueezeNudge = 0;
    }

    const heatBefore = this.fireHeat;
    const kickScale = clamp(safeFinite(this.config.weaponKickScale, 1.0), 0, 2.5);
    const twistVar = clamp(safeFinite(this.config.wristTwistVariance, 1.0), 0, 2.5);
    const climbRatio = clamp(safeFinite(this.config.persistentClimbRatio, 0.43), 0, 0.85);
    const adsFactor = clamp(safeFinite(stance.adsFactor, 0), 0, 1);

    // Stage 1: Unique non-repeating 6-DoF kick around ShoulderButtSocket
    // Linear punch (+Z back into shoulder, +Y small hop, ±X stochastic slip)
    // Dynamically clamp ADS linear +Z kickback based on rear cap clearance, redirecting any
    // excess Z punch seamlessly into crisp upward wrist pitch & Ch.7 camera jolt!
    const rawKickZ = lerp(0.032, 0.048, this.rand()) * kickScale * Math.min(1.45, burstMult * 0.72 + 0.28);
    const maxSafeZ = lerp(MAX_WEAPON_POS_Z, this.adsMaxRecoilZ, adsFactor);
    const effectiveZBudget = Math.min(rawKickZ, maxSafeZ * 0.85);
    const clampedExcessZ = Math.max(0, rawKickZ - effectiveZBudget);
    const kickZ = adsFactor > 0.05 ? Math.min(rawKickZ * lerp(1.0, 0.55, adsFactor), effectiveZBudget) : rawKickZ;
    const excessPitchBoostDeg = clampedExcessZ * 52.0 * adsFactor; // ~1.0-1.8° extra crisp muzzle snap!
    const excessCamJoltBoost = 1.0 + clampedExcessZ * 10.5 * adsFactor;

    const kickY = lerp(0.004, 0.010, this.rand()) * kickScale * Math.min(1.35, stanceCalc.total);
    const kickX = this.randSigned() * 0.004 * kickScale * stanceCalc.lateral;
    this.weaponPosZVel += kickZ * 21.0;
    this.weaponPosYVel += kickY * 19.0;
    this.weaponPosXVel += kickX * 18.0;

    // Stochastic pitch climb (+X UP), varied ±22% around ~3.0° base (2.2°–3.8° MP5 range!)
    const basePitchDeg = 3.0 * (0.78 + this.rand() * 0.44); // ~2.34°–3.66°
    const totalPitchDeg = basePitchDeg * kickScale * burstMult * stanceCalc.total + excessPitchBoostDeg;
    const totalPitchRad = totalPitchDeg * DEG2RAD;

    // Split cleanly: persistent climb routed directly to torso/freeAim; transient goes to weapon springs!
    const persistPitchRad = totalPitchRad * climbRatio;
    const transientPitchRad = totalPitchRad * (1 - climbRatio);

    // Asymmetric yaw drift biased slightly right (-Y in Three.js!), widened strongly by fireHeat
    const yawSpreadDeg = (0.75 + heatBefore * 1.95 * ramp) * stanceCalc.lateral * kickScale * burstMult;
    const rightBias = -0.32 * yawSpreadDeg;
    const totalYawDeg = rightBias + this.randSigned() * yawSpreadDeg;
    const totalYawRad = totalYawDeg * DEG2RAD;
    const persistYawRad = totalYawRad * (climbRatio * 0.65);
    const transientYawRad = totalYawRad * (1 - climbRatio * 0.65);

    // Random wrist roll twist: ±1.6°–4.5° CCW(+Z)/CW(-Z) so forearms visibly wrestle the rifle!
    const rollSign = this.rand() < 0.5 ? -1 : 1;
    const baseRollDeg = lerp(1.6, 4.5, this.rand()) * rollSign;
    const chaosRollScale = 1.0 + heatBefore * 0.85 * ramp;
    const totalRollDeg = baseRollDeg * twistVar * chaosRollScale * stanceCalc.rollBonus * Math.sqrt(kickScale);
    const totalRollRad = totalRollDeg * DEG2RAD;

    // Queue persistent climb (NEVER stored in weapon spring -> zero double-climbing!)
    this.pendingClimbPitch += persistPitchRad;
    this.pendingClimbYaw += persistYawRad + this.triggerSqueezeNudge;

    // Inject transient kick into dual-rate springs (fast snap absorbs hit; slower spring carries shoulder recovery)
    this.fastPitchVel += transientPitchRad * 20.5;
    this.slowPitchVel += transientPitchRad * 7.8;
    this.fastYawVel += transientYawRad * 18.5;
    this.slowYawVel += transientYawRad * 6.5;
    this.fastRollVel += totalRollRad * 18.5;
    this.slowRollVel += totalRollRad * 5.8;

    // Stage 2: Enqueue delayed bodycam shock impulse (NO setTimeout!)
    const delaySec = clamp(safeFinite(this.config.cameraDelayMs, 20), 0, 80) * 0.001;
    const shockScale = clamp(safeFinite(this.config.cameraShockScale, 1.0), 0, 2.5);
    const slot = this.pendingShocks[this.shockCursor];
    this.shockCursor = (this.shockCursor + 1) % CH7_MAX_PENDING_SHOCKS;
    slot.active = true;
    slot.delayRemaining = delaySec;
    slot.pitch = lerp(0.8, 1.8, this.rand()) * DEG2RAD * shockScale * Math.min(1.8, burstMult) * 14.5 * excessCamJoltBoost;
    slot.yaw = this.randSigned() * lerp(0.4, 1.0, this.rand()) * DEG2RAD * shockScale * (1 + heatBefore * 0.5) * 13.5 * excessCamJoltBoost;
    const shockRollSign = this.rand() < 0.5 ? -1 : 1;
    slot.roll = shockRollSign * lerp(1.2, 2.8, this.rand()) * DEG2RAD * shockScale * (1 + heatBefore * 0.4) * 13.5;
    slot.fovPunch = clamp(
      safeFinite(this.config.fovPunchDeg, 1.55) * lerp(0.72, 1.32, this.rand()) * Math.min(1.6, kickScale * 0.65 + 0.35),
      0,
      MAX_FOV_PUNCH_DEG,
    );

    // Stage 3: Accumulate fireHeat (0..1)
    const heatAdd = stance.isAuto ? 0.165 * Math.max(0.4, ramp) : 0.12;
    this.fireHeat = clamp(this.fireHeat + heatAdd, 0, 1);

    // Mechanical two-beat bolt cycle (normal vs last round lock-open!)
    this.boltPhase = 'Slam';
    this.boltTimer = 0;
    this.boltLastRound = ammoRemaining <= 0;
    this.boltReturnDipFired = false;

    // Record shot kick in scatter ring buffer
    const pt = this.scatterHistory[this.scatterHead];
    pt.yawDeg = totalYawDeg;
    pt.pitchDeg = totalPitchDeg;
    pt.rollDeg = totalRollDeg;
    pt.heat = this.fireHeat;
    this.scatterHead = (this.scatterHead + 1) % CH7_SCATTER_CAPACITY;
    if (this.scatterCount < CH7_SCATTER_CAPACITY) this.scatterCount += 1;

    this.lastKickPitchDeg = totalPitchDeg;
    this.lastKickYawDeg = totalYawDeg;
    this.lastKickRollDeg = totalRollDeg;

    return {
      pitchKickDeg: totalPitchDeg,
      yawKickDeg: totalYawDeg,
      rollKickDeg: totalRollDeg,
      stanceMult: stanceCalc.total,
      burstMult,
      fireHeat: this.fireHeat,
      burstCount: this.burstCount,
    };
  }

  public consumePersistentClimb(): PersistentClimbDelta {
    this._climbOut.pitch = this.pendingClimbPitch;
    this._climbOut.yaw = this.pendingClimbYaw;
    this.pendingClimbPitch = 0;
    this.pendingClimbYaw = 0;
    return this._climbOut;
  }

  /**
   * Fixed-timestep symplectic Euler update (1/120 s, maxSubSteps = 4).
   * Freezes completely while `paused === true`.
   */
  public step(rawDt: number, timeScale: number, paused: boolean): void {
    if (paused) return;
    if (!this.config.enabled) return;

    const clampedRaw = clamp(safeFinite(rawDt, 0.016), 0, CH7_MAX_FRAME_DT);
    const scaledDt = clampedRaw * clamp(safeFinite(timeScale, 1.0), 0, 2.0);
    if (scaledDt <= 0) return;

    this.accumulator = Math.min(this.accumulator + scaledDt, CH7_MAX_FRAME_DT);
    let steps = 0;
    while (this.accumulator >= CH7_FIXED_DT && steps < CH7_MAX_SUBSTEPS) {
      this.stepSub(CH7_FIXED_DT);
      this.accumulator -= CH7_FIXED_DT;
      steps += 1;
    }
    if (steps === 0 && this.accumulator > 1e-5) {
      this.stepSub(this.accumulator);
      this.accumulator = 0;
    }
  }

  private stepSub(h: number): void {
    this.timeSinceShot += h;

    // Fire heat exponential decay (~0.90s in AUTO; crisp ~0.30s calm drain in SEMI!)
    const decayTau = this.semiModeActive && this.timeSinceShot > 0.14 ? 0.24 : 0.90;
    if (this.timeSinceShot > 0.06) {
      this.fireHeat *= Math.exp(-h / decayTau);
      if (this.fireHeat < 0.004) this.fireHeat = 0;
    }
    if (this.timeSinceShot > 0.42 && !this.triggerHeldPrev) {
      this.burstCount = 0;
    }

    // Dynamic damping ratio drops up to -28% as fireHeat rises -> looser, sloppier sustained bursts!
    const dampDrop = 1.0 - this.fireHeat * 0.28;

    // Stage 1: Linear shoulder thrust springs (clamped cleanly below near-plane clearance in ADS!)
    const activeMaxZ = lerp(MAX_WEAPON_POS_Z, this.adsMaxRecoilZ, this.lastAdsFactor);
    this.weaponPosZVel += (-this.weaponPosZ * 255 - this.weaponPosZVel * (21.5 * dampDrop)) * h;
    const nextPosZ = this.weaponPosZ + this.weaponPosZVel * h;
    if (nextPosZ > activeMaxZ && this.lastAdsFactor > 0.05) {
      const over = nextPosZ - activeMaxZ;
      this.fastPitchVel += over * 48.0 * this.lastAdsFactor;
      this.weaponPosZVel = Math.min(0, this.weaponPosZVel * -0.15);
      this.weaponPosZ = activeMaxZ;
    } else {
      this.weaponPosZ = clamp(nextPosZ, -0.025, MAX_WEAPON_POS_Z);
    }

    this.weaponPosYVel += (-this.weaponPosY * 240 - this.weaponPosYVel * (20.0 * dampDrop)) * h;
    this.weaponPosY = clamp(this.weaponPosY + this.weaponPosYVel * h, -0.028, 0.032);

    this.weaponPosXVel += (-this.weaponPosX * 225 - this.weaponPosXVel * (19.0 * dampDrop)) * h;
    this.weaponPosX = clamp(this.weaponPosX + this.weaponPosXVel * h, -0.022, 0.022);

    // Stage 1: Dual-rate fast snap (k=260, c=20) & slower shoulder recovery (k=85, c=14)
    const kFast = 260;
    const cFast = 20 * dampDrop;
    const kSlow = 85;
    const cSlow = 14 * dampDrop;

    this.fastPitchVel += (-this.fastPitch * kFast - this.fastPitchVel * cFast) * h;
    this.fastPitch += this.fastPitchVel * h;
    this.slowPitchVel += (-this.slowPitch * kSlow - this.slowPitchVel * cSlow) * h;
    this.slowPitch += this.slowPitchVel * h;

    this.fastYawVel += (-this.fastYaw * kFast - this.fastYawVel * cFast) * h;
    this.fastYaw += this.fastYawVel * h;
    this.slowYawVel += (-this.slowYaw * kSlow - this.slowYawVel * cSlow) * h;
    this.slowYaw += this.slowYawVel * h;

    this.fastRollVel += (-this.fastRoll * kFast - this.fastRollVel * cFast) * h;
    this.fastRoll += this.fastRollVel * h;
    this.slowRollVel += (-this.slowRoll * kSlow - this.slowRollVel * cSlow) * h;
    this.slowRoll += this.slowRollVel * h;

    // Stage 3: Muscular trigger-release downward dip recovery (~0.25s smooth settle)
    this.releaseDipVel += (-this.releaseDipPitch * 115 - this.releaseDipVel * 14.5) * h;
    this.releaseDipPitch = clamp(this.releaseDipPitch + this.releaseDipVel * h, -3.5 * DEG2RAD, 1.5 * DEG2RAD);

    // Hard safety clamps on combined Stage 1 weapon rotation
    this.weaponPitch = clamp(
      this.fastPitch + this.slowPitch + this.releaseDipPitch,
      -4.5 * DEG2RAD,
      MAX_WEAPON_PITCH_RAD,
    );
    this.weaponYaw = clamp(this.fastYaw + this.slowYaw, -MAX_WEAPON_YAW_RAD, MAX_WEAPON_YAW_RAD);
    this.weaponRoll = clamp(this.fastRoll + this.slowRoll, -MAX_WEAPON_ROLL_RAD, MAX_WEAPON_ROLL_RAD);

    // Stage 2: Advance delayed ring-buffered shock impulses cleanly inside fixed timestep
    for (let i = 0; i < CH7_MAX_PENDING_SHOCKS; i++) {
      const s = this.pendingShocks[i];
      if (!s.active) continue;
      s.delayRemaining -= h;
      if (s.delayRemaining <= 0) {
        this.camShockPitchVel += s.pitch;
        this.camShockYawVel += s.yaw;
        this.camShockRollVel += s.roll;
        this.fovPunchTarget = Math.min(MAX_FOV_PUNCH_DEG, Math.max(this.fovPunchTarget, s.fovPunch));
        this.fovPunchDeg = Math.min(MAX_FOV_PUNCH_DEG, Math.max(this.fovPunchDeg, s.fovPunch));
        s.active = false;
      }
    }

    // Stage 2: Under-damped bodycam shock spring (k=92, c=10.5)
    this.camShockPitchVel += (-this.camShockPitch * 92 - this.camShockPitchVel * 10.5) * h;
    this.camShockPitch = clamp(this.camShockPitch + this.camShockPitchVel * h, -2.5 * DEG2RAD, MAX_CAM_SHOCK_PITCH_RAD);

    this.camShockYawVel += (-this.camShockYaw * 92 - this.camShockYawVel * 10.5) * h;
    this.camShockYaw = clamp(this.camShockYaw + this.camShockYawVel * h, -MAX_CAM_SHOCK_YAW_RAD, MAX_CAM_SHOCK_YAW_RAD);

    this.camShockRollVel += (-this.camShockRoll * 92 - this.camShockRollVel * 10.5) * h;
    this.camShockRoll = clamp(this.camShockRoll + this.camShockRollVel * h, -MAX_CAM_SHOCK_ROLL_RAD, MAX_CAM_SHOCK_ROLL_RAD);

    // Additive FOV punch decays smoothly over ~0.13s
    this.fovPunchTarget *= Math.exp(-h / 0.055);
    this.fovPunchDeg += (this.fovPunchTarget - this.fovPunchDeg) * (1 - Math.exp(-h * 28));
    if (this.fovPunchDeg < 0.005 && this.fovPunchTarget < 0.005) {
      this.fovPunchDeg = 0;
      this.fovPunchTarget = 0;
    }

    // Mechanical two-beat bolt reciprocation + subtle 22 Hz metallic rattle (<= 0.002 m)
    if (this.boltPhase !== 'Closed' && this.boltPhase !== 'Locked') {
      this.boltTimer += h;
      if (this.boltTimer < BOLT_SLAM_END) {
        this.boltPhase = 'Slam';
        const u = this.boltTimer / BOLT_SLAM_END;
        this.boltStroke = Math.sin(u * Math.PI * 0.5);
        this.boltRattleZ = Math.sin(this.boltTimer * Math.PI * 2 * 22) * 0.0018 * (1 - u * 0.4);
      } else if (this.boltLastRound) {
        // Last round: bolt locks rearward and SKIPS the forward return dip completely!
        this.boltPhase = 'Locked';
        this.boltStroke = 1.0;
        this.boltRattleZ = 0;
      } else if (this.boltTimer < BOLT_DWELL_END) {
        this.boltPhase = 'Dwell';
        this.boltStroke = 1.0;
        this.boltRattleZ = Math.sin(this.boltTimer * Math.PI * 2 * 22) * 0.0010;
      } else if (this.boltTimer < BOLT_RETURN_END) {
        this.boltPhase = 'Return';
        const u = (this.boltTimer - BOLT_DWELL_END) / (BOLT_RETURN_END - BOLT_DWELL_END);
        this.boltStroke = 1.0 - Math.pow(u, 1.3);
        this.boltRattleZ = 0;
      } else {
        this.boltPhase = 'Closed';
        this.boltStroke = 0;
        this.boltRattleZ = 0;
        // Fire crisp forward/downward counter-dip impulse right on reaching battery!
        if (!this.boltReturnDipFired) {
          this.boltReturnDipFired = true;
          const dipScale = clamp(safeFinite(this.config.boltReturnDipScale, 1.0), 0, 2.5);
          const noseDipDeg = lerp(0.5, 0.85, this.rand()) * dipScale;
          this.fastPitchVel += -noseDipDeg * DEG2RAD * 19.5;
          this.weaponPosZVel += -0.007 * dipScale * 22.0;
        }
      }
    } else {
      this.boltRattleZ = 0;
    }
  }

  /**
   * Returns scatter plot points ordered oldest -> newest (max 10 points).
   */
  public getScatterPoints(): ShotScatterPoint[] {
    const out: ShotScatterPoint[] = [];
    const start = (this.scatterHead - this.scatterCount + CH7_SCATTER_CAPACITY) % CH7_SCATTER_CAPACITY;
    for (let i = 0; i < this.scatterCount; i++) {
      out.push(this.scatterHistory[(start + i) % CH7_SCATTER_CAPACITY]);
    }
    return out;
  }

  public getTelemetry(): Ch7RecoilTelemetry {
    this._telemetry.enabled = this.config.enabled;
    this._telemetry.preset = this.config.preset;
    this._telemetry.fireHeat = this.fireHeat;
    this._telemetry.burstCount = this.burstCount;
    this._telemetry.stanceMult = this.lastStanceMult;
    this._telemetry.boltPhase = this.boltPhase;
    this._telemetry.lastKickPitchDeg = this.lastKickPitchDeg;
    this._telemetry.lastKickYawDeg = this.lastKickYawDeg;
    this._telemetry.lastKickRollDeg = this.lastKickRollDeg;
    this._telemetry.fovPunchDeg = this.fovPunchDeg;
    this._telemetry.scatterCount = this.scatterCount;
    return this._telemetry;
  }
}
