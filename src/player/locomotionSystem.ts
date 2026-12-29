export type StanceLabel = 'Stand' | 'Walk' | 'Sprint' | 'Crouch' | 'Lean';
export type FootSide = 'left' | 'right';

export interface Ch4LocomotionConfig {
  enabled: boolean; // instant A/B toggle against instant arcade flat sliding
  walkSpeed: number; // 1.0..3.5, default 1.85 m/s
  sprintSpeed: number; // 3.2..6.8, default 5.0 m/s
  accelDecelWeight: number; // 0.3..2.5, default 1.0
  heelStrikeShock: number; // 0.0..2.0, default 1.0
  figure8Sway: number; // 0.0..2.0, default 1.0
  stoppingDip: number; // 0.0..2.0, default 1.0
  strafeBank: number; // 0.0..2.0, default 1.0
  leanArcRoll: number; // 0.0..2.0, default 1.0
  peekUnbalanceStrain: number; // 0.0..2.0, default 1.0
}

export const DEFAULT_CH4_LOCOMOTION_CONFIG: Ch4LocomotionConfig = {
  enabled: true,
  walkSpeed: 1.85,
  sprintSpeed: 5.0,
  accelDecelWeight: 1.0,
  heelStrikeShock: 1.0,
  figure8Sway: 1.0,
  stoppingDip: 1.0,
  strafeBank: 1.0,
  leanArcRoll: 1.0,
  peekUnbalanceStrain: 1.0,
};

export interface LocomotionOffsets {
  // Upright world-Y translations -> applied strictly to LocomotionOffsetNode (between SpineYawNode & ChestMountOffset)
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  // Additive rotations -> summed into ExternalHooksNode alongside Ch.3 physiology (never overwriting Ch.3!)
  rotPitch: number;
  rotYaw: number;
  rotRoll: number;
  // World horizontal displacement velocities (m/s) applied to PlayerBodyRoot
  worldVelX: number;
  worldVelZ: number;
  // Exported scalar couplings
  turnAgilityFactor: number; // 1.0 standing/walk -> 0.62 full sprint
  leanStrain: number; // 0..1 oblique balance strain fed into Ch.3 oxygenDebt
}

export interface LocomotionSnapshot {
  speedMps: number;
  speedNorm: number;
  isSprinting: boolean;
  sprintFactor: number;
  isCrouched: boolean;
  crouchFactor: number;
  leanValue: number;
  balanceStrain: number;
  turnAgilityFactor: number;
  stridePhase: number;
  stanceLabel: StanceLabel;
}

export interface LocomotionInput {
  moveX: number; // +1 right (D), -1 left (A)
  moveZ: number; // -1 forward (W), +1 back (S)
  shiftHeld: boolean;
  isAiming: boolean;
  leanInput: number; // -1 left (Q), +1 right (E), 0 none
  moveYaw: number; // strictly from SpineYawNode.rotation.y
  onGround: boolean;
  paused: boolean;
}

export type FootstepCallback = (foot: FootSide, intensity: number) => void;

const DEG2RAD = Math.PI / 180;
export const CH4_FIXED_DT = 1 / 120;
const CH4_MAX_FRAME_DT = 0.05;

// Human asymmetric speed ratios
const STRAFE_RATIO = 0.75; // ~1.39 m/s at 1.85 walk
const BACKPEDAL_RATIO = 0.58; // ~1.07 m/s at 1.85 walk
const BASE_CROUCH_SPEED = 1.05; // m/s forward crouch walk at default 1.85 walkSpeed
const DEEP_LEAN_SPEED_MULT = 0.48; // 48% max speed at full Q/E lean

// Full Left+Right stride cycle lengths (m)
const STRIDE_LEN_CROUCH = 1.25;
const STRIDE_LEN_WALK = 1.50;
const STRIDE_LEN_SPRINT = 2.25;

// Physical body offsets
const CROUCH_DROP_Y = -0.44; // 1.36 m -> ~0.92 m
const SPRINT_HUNCH_Y = -0.055;
const SPRINT_HUNCH_PITCH = -2.0 * DEG2RAD;
const MAX_LEAN_X = 0.28;
const MAX_LEAN_ROLL_RAD = 13.5 * DEG2RAD;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function safeFinite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash1D(n: number, seed: number): number {
  let x = (n * 374761393 + seed * 668265263) | 0;
  x = ((x ^ (x >> 13)) * 1274126177) | 0;
  x = x ^ (x >> 16);
  return (x & 0x7fffffff) / 0x3fffffff - 1;
}

function noise1D(t: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  const a = hash1D(i, seed);
  const b = hash1D(i + 1, seed);
  return a + (b - a) * u;
}

/**
 * Evaluates the asymmetric single-step heel-strike vertical curve for half-cycle u in [0, 1):
 *   - 0.00 -> 0.14: sharp impact drop downward to trough (-1.0)
 *   - 0.14 -> 0.65: slower knee-cushioned rebound back toward crest (+0.28)
 *   - 0.65 -> 0.85: slight push-off crest (+0.34 -> +0.16)
 *   - 0.85 -> 1.00: smooth transition into next strike (0.0)
 */
export function evaluateHeelStrikeCurve(uRaw: number): number {
  const u = uRaw - Math.floor(uRaw);
  if (u < 0.14) {
    // Rapid impact snap downward
    const t = u / 0.14;
    return -Math.sin(t * Math.PI * 0.5);
  }
  if (u < 0.65) {
    // Slower knee-cushioned rebound
    const t = (u - 0.14) / 0.51;
    const ease = 1 - Math.pow(1 - t, 2.2);
    return lerp(-1.0, 0.28, ease);
  }
  if (u < 0.85) {
    // Subtle push-off crest
    const t = (u - 0.65) / 0.20;
    return 0.28 + Math.sin(t * Math.PI) * 0.08 - t * 0.10;
  }
  // Smooth fall into next heel contact
  const t = (u - 0.85) / 0.15;
  return 0.18 * (1 - t * t * (3 - 2 * t));
}

/**
 * Evaluates the sharp downward chest-nod impulse coinciding with heel-strike impact.
 * Returns normalized [0, 1] peaking sharply around u = 0.14.
 */
export function evaluateHeelStrikePitchPulse(uRaw: number): number {
  const u = uRaw - Math.floor(uRaw);
  const d = u - 0.14;
  const sigma = d < 0 ? 0.06 : 0.14;
  return Math.exp(-(d * d) / (2 * sigma * sigma));
}

/**
 * Chapter 4: Standalone zero-allocation Player Locomotion & Body Weight System.
 * Strictly decoupled from React state; freezes cleanly when paused.
 * Stepped via clamped dt (<= 0.05) and fixed 120Hz symplectic Euler integration.
 */
export class LocomotionSystem {
  public readonly config: Ch4LocomotionConfig;

  // World horizontal velocity (m/s)
  public worldVelX = 0;
  public worldVelZ = 0;
  public speedMps = 0;
  public isSprinting = false;
  public isCrouched = false;

  // Smooth blend & spring states
  public sprintFactor = 0;
  private crouchPos = 0; // 0 = standing, 1 = crouched
  private crouchVel = 0;

  private leanPos = 0; // -1 = left (Q), +1 = right (E)
  private leanVel = 0;
  private prevLeanAbs = 0;
  private leanRecenterArmed = false;

  // Linear acceleration tracking (local frame)
  private prevLocalVx = 0;
  private prevLocalVz = 0;
  private localAccelX = 0;
  private localAccelZ = 0;

  // Stopping dip & forward/back lunge spring
  private stopDipY = 0;
  private stopDipYVel = 0;
  private stopPitch = 0;
  private stopPitchVel = 0;
  private brakeTriggerCooldown = 0;

  // Strafe / cut banking roll spring (k = 72, c = 10.5)
  private strafeRoll = 0;
  private strafeRollVel = 0;

  // Continuous stride phase (0..1 full Left+Right cycle; NEVER snaps to 0 on stop!)
  public stridePhase = 0;
  private gaitBlend = 0;
  private stepAmpScale = 1.0;
  private stepTiltBias = 0.0;
  private stepCounter = 0;
  private classicStepDist = 0;
  private classicNextLeft = true;

  // Subtle oblique balance strain clock & seeds
  private time = 0;
  private accumulator = 0;
  private readonly seedStepAmp: number;
  private readonly seedStepBias: number;
  private readonly seedStrainX: number;
  private readonly seedStrainR: number;
  private readonly seedStrainP: number;

  // Single-source footstep listener
  private footstepListener: FootstepCallback | null = null;

  // Zero-allocation reusable outputs
  public readonly output: LocomotionOffsets = {
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    rotPitch: 0,
    rotYaw: 0,
    rotRoll: 0,
    worldVelX: 0,
    worldVelZ: 0,
    turnAgilityFactor: 1.0,
    leanStrain: 0,
  };

  private readonly _snapshot: LocomotionSnapshot = {
    speedMps: 0,
    speedNorm: 0,
    isSprinting: false,
    sprintFactor: 0,
    isCrouched: false,
    crouchFactor: 0,
    leanValue: 0,
    balanceStrain: 0,
    turnAgilityFactor: 1.0,
    stridePhase: 0,
    stanceLabel: 'Stand',
  };

  constructor(initialConfig: Partial<Ch4LocomotionConfig> = {}, seed = 0x9c2e51) {
    this.config = { ...DEFAULT_CH4_LOCOMOTION_CONFIG, ...initialConfig };

    let rng = seed >>> 0;
    const nextSeed = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return (rng % 100000) + 41;
    };
    this.seedStepAmp = nextSeed();
    this.seedStepBias = nextSeed();
    this.seedStrainX = nextSeed();
    this.seedStrainR = nextSeed();
    this.seedStrainP = nextSeed();
  }

  public setFootstepListener(cb: FootstepCallback | null): void {
    this.footstepListener = cb;
  }

  public setConfig(partial: Partial<Ch4LocomotionConfig>): void {
    Object.assign(this.config, partial);
    if (partial.enabled === false) {
      this.clearDynamicOffsets();
    }
  }

  public resetConfigDefaults(): void {
    Object.assign(this.config, DEFAULT_CH4_LOCOMOTION_CONFIG);
  }

  public toggleCrouch(): boolean {
    this.isCrouched = !this.isCrouched;
    return this.isCrouched;
  }

  public setCrouch(crouched: boolean): void {
    this.isCrouched = crouched;
  }

  private clearDynamicOffsets(): void {
    this.stopDipY = 0;
    this.stopDipYVel = 0;
    this.stopPitch = 0;
    this.stopPitchVel = 0;
    this.strafeRoll = 0;
    this.strafeRollVel = 0;
    this.localAccelX = 0;
    this.localAccelZ = 0;
    this.gaitBlend = 0;
  }

  /** Cleanly resets velocity, crouch, lean, stridePhase, and all springs (used on Reset Range). */
  public reset(): void {
    this.worldVelX = 0;
    this.worldVelZ = 0;
    this.speedMps = 0;
    this.isSprinting = false;
    this.isCrouched = false;
    this.sprintFactor = 0;
    this.crouchPos = 0;
    this.crouchVel = 0;
    this.leanPos = 0;
    this.leanVel = 0;
    this.prevLeanAbs = 0;
    this.leanRecenterArmed = false;
    this.prevLocalVx = 0;
    this.prevLocalVz = 0;
    this.localAccelX = 0;
    this.localAccelZ = 0;
    this.stopDipY = 0;
    this.stopDipYVel = 0;
    this.stopPitch = 0;
    this.stopPitchVel = 0;
    this.brakeTriggerCooldown = 0;
    this.stridePhase = 0;
    this.gaitBlend = 0;
    this.stepAmpScale = 1.0;
    this.stepTiltBias = 0.0;
    this.stepCounter = 0;
    this.classicStepDist = 0;
    this.classicNextLeft = true;
    this.accumulator = 0;
    this.output.offsetX = 0;
    this.output.offsetY = 0;
    this.output.offsetZ = 0;
    this.output.rotPitch = 0;
    this.output.rotYaw = 0;
    this.output.rotRoll = 0;
    this.output.worldVelX = 0;
    this.output.worldVelZ = 0;
    this.output.turnAgilityFactor = 1.0;
    this.output.leanStrain = 0;
    this.syncSnapshot(0);
  }

  public update(rawDt: number, timeScale: number, input: LocomotionInput): void {
    if (input.paused) {
      this.syncSnapshot(this.output.leanStrain);
      return;
    }

    const clampedRaw = clamp(safeFinite(rawDt, 0.016), 0, CH4_MAX_FRAME_DT);
    const scaledDt = clampedRaw * clamp(safeFinite(timeScale, 1.0), 0, 2.0);
    if (scaledDt <= 0) return;

    // Normalize horizontal input vector FIRST so diagonal W+D never runs at 141% speed!
    let ix = safeFinite(input.moveX, 0);
    let iz = safeFinite(input.moveZ, 0);
    const inLen = Math.hypot(ix, iz);
    if (inLen > 1) {
      ix /= inLen;
      iz /= inLen;
    }

    // Shift triggers Sprint ONLY while moving forward (iz < -0.1) and NOT aiming (RMB)!
    const canSprint = input.shiftHeld && iz < -0.1 && !input.isAiming;
    this.isSprinting = canSprint;

    // Classic flat arcade sliding fallback (instant A/B comparison toggle)
    if (!this.config.enabled) {
      this.stepClassicArcade(scaledDt, ix, iz, canSprint, input);
      return;
    }

    // Auto-stand smoothly out of crouch when sprinting
    if (canSprint && this.isCrouched) {
      this.isCrouched = false;
    }

    this.accumulator = Math.min(this.accumulator + scaledDt, CH4_MAX_FRAME_DT);
    let steps = 0;
    while (this.accumulator >= CH4_FIXED_DT && steps < 6) {
      this.stepSub(CH4_FIXED_DT, ix, iz, canSprint, input);
      this.accumulator -= CH4_FIXED_DT;
      steps += 1;
    }
    if (steps === 0 && this.accumulator > 1e-5) {
      this.stepSub(this.accumulator, ix, iz, canSprint, input);
      this.accumulator = 0;
    }

    this.computeOutputs();
  }

  private stepClassicArcade(
    dt: number,
    ix: number,
    iz: number,
    canSprint: boolean,
    input: LocomotionInput,
  ): void {
    const walkSpd = clamp(safeFinite(this.config.walkSpeed, 1.85), 1.0, 3.5);
    const sprintSpd = clamp(safeFinite(this.config.sprintSpeed, 5.0), 3.2, 6.8);
    const targetSpeed = input.isAiming ? walkSpd * 0.72 : canSprint ? sprintSpd : this.isCrouched ? BASE_CROUCH_SPEED : walkSpd;

    const sinY = Math.sin(input.moveYaw);
    const cosY = Math.cos(input.moveYaw);
    // local forward (-Z): world (-sinY, -cosY); local right (+X): world (cosY, -sinY)
    const targetVx = (-sinY * -iz + cosY * ix) * targetSpeed;
    const targetVz = (-cosY * -iz - sinY * ix) * targetSpeed;

    // Instant crisp arcade response
    this.worldVelX = targetVx;
    this.worldVelZ = targetVz;
    this.speedMps = Math.hypot(this.worldVelX, this.worldVelZ);
    this.sprintFactor = canSprint && this.speedMps > 0.5 ? 1 : 0;
    this.crouchPos = this.isCrouched ? 1 : 0;
    this.leanPos = clamp(safeFinite(input.leanInput, 0), -1, 1);

    // Keep simple distance-based single-source footstep for fair A/B comparison
    if (input.onGround && this.speedMps >= 0.25) {
      this.classicStepDist += this.speedMps * dt;
      const halfCycle = (canSprint ? STRIDE_LEN_SPRINT : this.isCrouched ? STRIDE_LEN_CROUCH : STRIDE_LEN_WALK) * 0.5;
      if (this.classicStepDist >= halfCycle) {
        this.classicStepDist -= halfCycle;
        const foot: FootSide = this.classicNextLeft ? 'left' : 'right';
        this.classicNextLeft = !this.classicNextLeft;
        this.footstepListener?.(foot, canSprint ? 0.95 : this.isCrouched ? 0.28 : 0.55);
      }
    }

    // Flat classic offsets (zero bob, zero banking, zero dip, zero torso arc drop)
    const leanScale = clamp(safeFinite(this.config.leanArcRoll, 1.0), 0, 2.0);
    const out = this.output;
    out.offsetX = this.leanPos * MAX_LEAN_X * leanScale;
    out.offsetY = this.crouchPos === 0 ? 0 : this.crouchPos * CROUCH_DROP_Y;
    out.offsetZ = 0;
    out.rotPitch = 0;
    out.rotYaw = 0;
    out.rotRoll = this.leanPos === 0 ? 0 : -this.leanPos * MAX_LEAN_ROLL_RAD * leanScale;
    out.worldVelX = this.worldVelX;
    out.worldVelZ = this.worldVelZ;
    out.turnAgilityFactor = 1.0;
    out.leanStrain = 0;

    this.syncSnapshot(0);
  }

  private stepSub(
    h: number,
    ix: number,
    iz: number,
    canSprint: boolean,
    input: LocomotionInput,
  ): void {
    this.time += h;
    if (this.brakeTriggerCooldown > 0) {
      this.brakeTriggerCooldown = Math.max(0, this.brakeTriggerCooldown - h);
    }

    // 1. Upgraded Q/E Tactical Lean under-damped spring (k = 58, c = 9.2)
    // Smoothly cancelled toward 0 while sprinting!
    const rawLeanTarget = canSprint ? 0 : clamp(safeFinite(input.leanInput, 0), -1, 1);
    const leanAcc = (rawLeanTarget - this.leanPos) * 58 - this.leanVel * 9.2;
    this.leanVel += leanAcc * h;
    this.leanPos = clamp(this.leanPos + this.leanVel * h, -1.18, 1.18);

    // Subtle re-centering weight settle dip when returning upright from deep lean
    const absLean = Math.abs(this.leanPos);
    if (absLean > 0.65) {
      this.leanRecenterArmed = true;
    } else if (this.leanRecenterArmed && absLean < 0.14 && Math.abs(rawLeanTarget) < 0.05) {
      this.leanRecenterArmed = false;
      this.stopDipYVel -= 0.17 * clamp(safeFinite(this.config.leanArcRoll, 1.0), 0, 2.0);
    }
    this.prevLeanAbs = absLean;

    // 2. Heavy knee-bend crouch spring (k = 65, c = 12.2) — no linear elevator slide!
    const crouchTarget = this.isCrouched ? 1.0 : 0.0;
    const crouchAcc = (crouchTarget - this.crouchPos) * 65 - this.crouchVel * 12.2;
    this.crouchVel += crouchAcc * h;
    this.crouchPos = clamp(this.crouchPos + this.crouchVel * h, -0.08, 1.14);

    // 3. Asymmetric directional target speeds (normalized input guarantees no 141% diagonal speed!)
    const walkSpd = clamp(safeFinite(this.config.walkSpeed, 1.85), 1.0, 3.5);
    const sprintSpd = clamp(safeFinite(this.config.sprintSpeed, 5.0), 3.2, 6.8);
    const crouchScale = BASE_CROUCH_SPEED * (walkSpd / 1.85);
    const baseFwd = canSprint ? sprintSpd : this.isCrouched ? crouchScale : walkSpd;
    const baseLat = (this.isCrouched ? crouchScale : walkSpd) * STRAFE_RATIO;
    const baseBack = (this.isCrouched ? crouchScale : walkSpd) * BACKPEDAL_RATIO;

    // Deep lean linearly reduces max speed down to 48% at full |lean| = 1
    const leanSpeedMult = lerp(1.0, DEEP_LEAN_SPEED_MULT, clamp(this.prevLeanAbs, 0, 1));
    const aimSpeedMult = input.isAiming && !canSprint ? 0.78 : 1.0;
    const speedMult = leanSpeedMult * aimSpeedMult;

    // Target local velocity along SpineYawNode basis (+X right, -Z forward)
    const desLocalVx = ix * baseLat * speedMult;
    const desLocalVz = (iz < 0 ? iz * baseFwd : iz * baseBack) * speedMult;

    // Project current world velocity into current SpineYawNode local frame
    const sinY = Math.sin(input.moveYaw);
    const cosY = Math.cos(input.moveYaw);
    // right = (cosY, -sinY), fwd = (-sinY, -cosY), back(+Z) = (sinY, cosY)
    let localVx = cosY * this.worldVelX - sinY * this.worldVelZ;
    let localVz = sinY * this.worldVelX + cosY * this.worldVelZ;

    // 4. Weighted momentum acceleration, braking & reversal bleeding
    const weight = clamp(safeFinite(this.config.accelDecelWeight, 1.0), 0.3, 2.5);
    const airMult = input.onGround ? 1.0 : 0.28;
    const walkAccelRate = (walkSpd / 0.24) / weight * airMult;
    const sprintAccelRate = (sprintSpd / 0.50) / weight * airMult;
    const walkDecelRate = (walkSpd / 0.22) / weight * airMult;
    const sprintDecelRate = (sprintSpd / 0.32) / weight * airMult;
    const curAccelRate = canSprint ? sprintAccelRate : walkAccelRate;
    const curDecelRate = Math.hypot(localVx, localVz) > walkSpd * 1.25 ? sprintDecelRate : walkDecelRate;

    localVx = this.approachAxis(localVx, desLocalVx, curAccelRate, curDecelRate, h);
    localVz = this.approachAxis(localVz, desLocalVz, curAccelRate, curDecelRate, h);

    // Transform updated local velocity back to world XZ
    this.worldVelX = cosY * localVx + sinY * localVz;
    this.worldVelZ = -sinY * localVx + cosY * localVz;
    this.speedMps = Math.hypot(this.worldVelX, this.worldVelZ);

    // 5. Linear acceleration estimate for starting lunge, stopping dip & strafe banking
    const rawAccX = (localVx - this.prevLocalVx) / h;
    const rawAccZ = (localVz - this.prevLocalVz) / h;
    this.prevLocalVx = localVx;
    this.prevLocalVz = localVz;

    const accAlpha = 1 - Math.exp(-14 * h);
    this.localAccelX += (clamp(rawAccX, -22, 22) - this.localAccelX) * accAlpha;
    this.localAccelZ += (clamp(rawAccZ, -22, 22) - this.localAccelZ) * accAlpha;

    // Track sprintFactor smoothly (0 -> 1)
    const sprintTarget = canSprint && localVz < -0.5 ? clamp((-localVz - walkSpd * 0.55) / Math.max(0.5, sprintSpd - walkSpd * 0.55), 0, 1) : 0;
    this.sprintFactor += (sprintTarget - this.sprintFactor) * (1 - Math.exp(-6.5 * h));

    // 6. Hard forward stop / braking dip impulse
    const dipScale = clamp(safeFinite(this.config.stoppingDip, 1.0), 0, 2.0);
    if (
      input.onGround &&
      dipScale > 0.001 &&
      this.brakeTriggerCooldown <= 0 &&
      this.localAccelZ > 3.6 &&
      localVz < -0.25 &&
      desLocalVz >= -0.05
    ) {
      const stopNorm = clamp(Math.abs(localVz) / Math.max(1.5, sprintSpd), 0.25, 1.0);
      this.stopDipYVel -= lerp(0.32, 0.78, stopNorm) * dipScale;
      this.stopPitchVel -= lerp(0.42, 0.96, stopNorm) * dipScale;
      this.brakeTriggerCooldown = 0.24;
    }

    // Continuous starting lunge & braking target pitch + knee dip spring
    // Accelerating forward (localAccelZ < 0) pitches forward/down (-X)!
    // Braking forward (localAccelZ > 0) also pitches forward/down (-X) via momentum nod!
    const lungeTargetPitch =
      this.localAccelZ < -0.5
        ? clamp(this.localAccelZ * 0.0032, -3.2 * DEG2RAD, 0) * dipScale
        : this.localAccelZ > 0.5 && localVz < -0.1
          ? clamp(-this.localAccelZ * 0.0036, -3.8 * DEG2RAD, 0) * dipScale
          : 0;

    // Step dedicated damped stop-dip spring (k = 82, c = 11.4 -> crisp elastic settle!)
    const dipAcc = -this.stopDipY * 82 - this.stopDipYVel * 11.4;
    this.stopDipYVel += dipAcc * h;
    this.stopDipY = clamp(this.stopDipY + this.stopDipYVel * h, -0.085, 0.025);

    const pitchAcc = (lungeTargetPitch - this.stopPitch) * 78 - this.stopPitchVel * 10.6;
    this.stopPitchVel += pitchAcc * h;
    this.stopPitch = clamp(this.stopPitch + this.stopPitchVel * h, -5.0 * DEG2RAD, 2.5 * DEG2RAD);

    // 7. Strafe / cut banking roll spring (k = 72, c = 10.5)
    // Strafing RIGHT (+X accel) -> strafeBankRoll < 0 (right side down, CW -Z)!
    // Strafing LEFT (-X accel) -> strafeBankRoll > 0 (left side down, CCW +Z)!
    const bankScale = clamp(safeFinite(this.config.strafeBank, 1.0), 0, 2.0);
    const maxBankRad = lerp(1.6, 3.8, this.sprintFactor) * DEG2RAD;
    const bankDrive = clamp(
      (this.localAccelX * 0.0055 + localVx * 0.011) * bankScale,
      -maxBankRad,
      maxBankRad,
    );
    const bankAcc = (bankDrive * -1 - this.strafeRoll) * 72 - this.strafeRollVel * 10.5;
    this.strafeRollVel += bankAcc * h;
    this.strafeRoll = clamp(this.strafeRoll + this.strafeRollVel * h, -5.2 * DEG2RAD, 5.2 * DEG2RAD);

    // 8. Continuous stride phase & single-source heel-strike footstep crossing
    const targetGait = input.onGround ? smoothstep(0.15, 0.85, this.speedMps) : 0;
    this.gaitBlend += (targetGait - this.gaitBlend) * (1 - Math.exp(-10 * h));

    if (input.onGround && this.speedMps > 0.05) {
      const cycleLen = lerp(
        this.isCrouched ? STRIDE_LEN_CROUCH : STRIDE_LEN_WALK,
        STRIDE_LEN_SPRINT,
        this.sprintFactor,
      );
      const prevPhase = this.stridePhase;
      let nextPhase = prevPhase + (this.speedMps / cycleLen) * h;

      // Check left heel-strike crossing (1.0 -> 0.0)
      if (nextPhase >= 1.0) {
        nextPhase -= Math.floor(nextPhase);
        this.triggerFootstep('left');
      }
      // Check right heel-strike crossing (0.5)
      if (prevPhase < 0.5 && nextPhase >= 0.5) {
        this.triggerFootstep('right');
      }
      this.stridePhase = nextPhase;
    }
  }

  /**
   * Bleeds opposing velocity through deceleration before accelerating the opposite direction
   * (zero instant arcade counter-strafe snaps!).
   */
  private approachAxis(
    cur: number,
    target: number,
    accelRate: number,
    decelRate: number,
    h: number,
  ): number {
    const diff = target - cur;
    if (Math.abs(diff) < 1e-5) return target;

    const reversing = cur * target < -0.001;
    const slowing = Math.abs(target) < Math.abs(cur);
    const rate = reversing ? decelRate : slowing ? decelRate : accelRate;
    const step = rate * h;
    if (Math.abs(diff) <= step) {
      return target;
    }
    return cur + Math.sign(diff) * step;
  }

  private triggerFootstep(foot: FootSide): void {
    this.stepCounter += 1;
    // Imperfect human asymmetry on every step crossing: amplitude [0.90, 1.12] + slight tilt bias
    const hAmp = (hash1D(this.stepCounter * 3, this.seedStepAmp) + 1) * 0.5;
    this.stepAmpScale = lerp(0.90, 1.12, hAmp);
    this.stepTiltBias = hash1D(this.stepCounter * 5, this.seedStepBias) * 0.25 + (foot === 'left' ? 0.08 : -0.08);

    if (this.speedMps >= 0.25) {
      const intensity = clamp(
        this.isCrouched
          ? 0.28 + (this.speedMps / 1.5) * 0.14
          : lerp(0.46, 1.0, this.sprintFactor),
        0.2,
        1.0,
      );
      this.footstepListener?.(foot, intensity);
    }
  }

  private computeOutputs(): void {
    const out = this.output;
    const gb = this.gaitBlend;
    const sp = this.sprintFactor;
    const shockScale = clamp(safeFinite(this.config.heelStrikeShock, 1.0), 0, 2.0);
    const swayScale = clamp(safeFinite(this.config.figure8Sway, 1.0), 0, 2.0);
    const leanScale = clamp(safeFinite(this.config.leanArcRoll, 1.0), 0, 2.0);
    const strainScale = clamp(safeFinite(this.config.peekUnbalanceStrain, 1.0), 0, 2.0);

    // Asymmetric heel-strike curve (2x frequency per full Left+Right cycle)
    const halfPhase = (this.stridePhase * 2) % 1.0;
    const vertCurve = evaluateHeelStrikeCurve(halfPhase);
    const pitchPulse = evaluateHeelStrikePitchPulse(halfPhase);

    const crouchBobMult = this.isCrouched ? 0.62 : 1.0;
    const bobAmpY = lerp(0.022, 0.056, sp) * crouchBobMult * this.stepAmpScale;
    const bobY = vertCurve * bobAmpY * gb * shockScale;

    // Heel-strike downward chest nod (-X pitch): -0.5 deg walk -> -2.1 deg sprint
    const heelPitch =
      -lerp(0.5, 2.1, sp) * DEG2RAD * pitchPulse * this.stepAmpScale * gb * shockScale;

    // Figure-8 lateral sway (1x horizontal vs 2x vertical) + supporting-leg roll tilt
    const sin1 = Math.sin(this.stridePhase * Math.PI * 2);
    const latAmp = lerp(0.016, 0.036, sp) * crouchBobMult * this.stepAmpScale;
    const bobX = sin1 * latAmp * gb * swayScale;
    const strideRoll =
      (-sin1 + this.stepTiltBias * 0.25) *
      lerp(0.6, 2.8, sp) *
      DEG2RAD *
      gb *
      swayScale;

    // Low-ready sprint hunch
    const paceDropY = SPRINT_HUNCH_Y * sp;
    const pacePitch = SPRINT_HUNCH_PITCH * sp;

    // Upgraded Q/E Tactical Lean (curved spine arc + exact Three.js right-handed signs!)
    // Q (leanPos = -1): leanX < 0, leanArcDropY < 0, leanRoll > 0 (+13.5 deg CCW)!
    // E (leanPos = +1): leanX > 0, leanArcDropY < 0, leanRoll < 0 (-13.5 deg CW)!
    const leanX = this.leanPos * MAX_LEAN_X * leanScale;
    const theta = this.leanPos * MAX_LEAN_ROLL_RAD * leanScale;
    const leanRoll = -theta;
    // Torso arc drop (~0.048 m clean visible arc at full 13.5° lean)
    const leanArcDropY =
      (-1.15 * (1 - Math.cos(theta)) - 0.016 * Math.min(1.3, this.leanPos * this.leanPos) * leanScale);

    // Corner-Peek Balance Strain (pure body mechanics, never mutating mouse target!)
    const balanceStrain =
      Math.min(1.0, Math.abs(this.leanPos)) * (0.65 + 0.35 * smoothstep(0.1, 1.0, this.speedMps));
    const strainMult = lerp(1.0, 2.1, balanceStrain) * strainScale;
    const strainPosX = noise1D(this.time * 1.45, this.seedStrainX) * 0.0045 * balanceStrain * strainMult;
    const strainRotZ = noise1D(this.time * 1.72, this.seedStrainR) * (0.42 * DEG2RAD) * balanceStrain * strainMult;
    const strainRotX = noise1D(this.time * 1.28, this.seedStrainP) * (0.28 * DEG2RAD) * balanceStrain * strainMult;

    // Crouch vertical drop
    const crouchDropY = this.crouchPos * CROUCH_DROP_Y;

    // Output upright world-Y translations for LocomotionOffsetNode
    out.offsetX = leanX + bobX + strainPosX;
    out.offsetY = crouchDropY + paceDropY + bobY + this.stopDipY + leanArcDropY;
    out.offsetZ = 0;

    // Output additive rotations for ExternalHooksNode (summed alongside Ch.3!)
    out.rotPitch = heelPitch + pacePitch + this.stopPitch + strainRotX;
    out.rotYaw = 0;
    out.rotRoll = leanRoll + this.strafeRoll + strideRoll + strainRotZ;

    out.worldVelX = this.worldVelX;
    out.worldVelZ = this.worldVelZ;
    // Turn inertia coupling: full-speed sprinting feels heavier to whip around (1.0 -> 0.62)
    out.turnAgilityFactor = lerp(1.0, 0.62, sp);
    out.leanStrain = balanceStrain;

    this.syncSnapshot(balanceStrain);
  }

  private syncSnapshot(balanceStrain: number): void {
    const sprintSpd = Math.max(1, clamp(safeFinite(this.config.sprintSpeed, 5.0), 3.2, 6.8));
    const absLean = Math.abs(this.leanPos);

    let stanceLabel: StanceLabel = 'Stand';
    if (this.sprintFactor > 0.35 || (this.isSprinting && this.speedMps > 2.2)) {
      stanceLabel = 'Sprint';
    } else if (absLean > 0.25) {
      stanceLabel = 'Lean';
    } else if (this.crouchPos > 0.35 || this.isCrouched) {
      stanceLabel = 'Crouch';
    } else if (this.speedMps > 0.25) {
      stanceLabel = 'Walk';
    }

    const s = this._snapshot;
    s.speedMps = this.speedMps;
    s.speedNorm = clamp(this.speedMps / sprintSpd, 0, 1);
    s.isSprinting = this.isSprinting;
    s.sprintFactor = this.sprintFactor;
    s.isCrouched = this.isCrouched;
    s.crouchFactor = clamp(this.crouchPos, 0, 1);
    s.leanValue = this.leanPos;
    s.balanceStrain = balanceStrain;
    s.turnAgilityFactor = this.output.turnAgilityFactor;
    s.stridePhase = this.stridePhase;
    s.stanceLabel = stanceLabel;
  }

  public getSnapshot(): LocomotionSnapshot {
    return this._snapshot;
  }
}
