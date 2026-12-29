/**
 * Chapter 11: Lethal Collapse Profiles, Clamped PD Fall Bias & Post-Mortem Realism.
 * Pure TypeScript module (ZERO Three.js / DOM / cannon-es imports) so `node:test` can verify every
 * invariant in milliseconds. Strictly zero per-frame heap allocations inside `step()`.
 *
 * Designed to preserve Fix Ch.2 invariants (`Max Joint Error < 1.5 cm`, atomic sleep watchdog,
 * `corpseImpulseScale = 0.22`, zero `HingeConstraint.setLimits()` calls).
 */

import type { BodyPart } from '../sim/config';
import type { RecoilPresetId } from '../weapon/recoilSystem';

export type DeathProfileId = 'cns' | 'spinal' | 'thoracic';
export type GroundImpactZone = 'pelvis' | 'torso' | 'head' | 'kneeL' | 'kneeR';
export type DistalTremorPart = 'forearmL' | 'forearmR' | 'shinL' | 'shinR';

export interface Ch11DeathConfig {
  deathProfilesEnabled: boolean;
  asymmetricFallBiasEnabled: boolean;
  postMortemDetailEnabled: boolean;
  lethalDropImpulseScale: number; // 0.3..2.0, default 1.0
  thoracicDecayTime: number; // 0.2..1.8 s, default 0.75
  fallLimbCurlBias: number; // 0.0..2.0, default 1.0
  postMortemTremorScale: number; // 0.0..2.0, default 1.0
}

export const DEFAULT_CH11_CONFIG: Ch11DeathConfig = {
  deathProfilesEnabled: true,
  asymmetricFallBiasEnabled: true,
  postMortemDetailEnabled: true,
  lethalDropImpulseScale: 1.0,
  thoracicDecayTime: 0.75,
  fallLimbCurlBias: 1.0,
  postMortemTremorScale: 1.0,
};

export interface Ch11Telemetry {
  lastProfile: DeathProfileId | 'none';
  muscleTone: number; // 0..1
  fallSide: -1 | 0 | 1;
  postMortemTimer: number; // s
  maxJointErrorCm: number;
}

export interface WorldPosSimple {
  x: number;
  y: number;
  z: number;
}

export interface FallBiasOutput {
  muscleTone: number; // 0..1 overall
  upperTone: number; // 0..1 torso/arms/head
  lowerTone: number; // 0..1 pelvis/thighs/shins
  kneeTorqueL: number; // clamped N*m (+ bends knee backward naturally)
  kneeTorqueR: number;
  kneeTargetFlexL: number; // rad (0..1.35)
  kneeTargetFlexR: number;
  elbowTorqueL: number; // clamped N*m (+ bends elbow inward/forward)
  elbowTorqueR: number;
  elbowTargetFlexL: number; // rad
  elbowTargetFlexR: number;
  shoulderInwardBiasL: number; // clamped N*m
  shoulderInwardBiasR: number;
  spineHunchBias: number; // clamped N*m (+ curls forward/inward breath-knock clutch)
  torsoSideTwistBias: number; // clamped N*m around Y (dominant fall side)
  headRestYawTargetRad: number; // clamped [-1.13, +1.13] rad (~±65°)
  headBiasStrength: number; // 0..1
  exhaleRibScaleDrop: number; // 0..0.055 (~4–7 mm visual deflate!)
  tremorPart: DistalTremorPart | null;
  tremorOffsetRad: number; // ultra-subtle ~0.5°–1.5° damped micro-tremor
  tremorOffsetM: number; // ultra-subtle 1–3 mm
  allowFinalSleep: boolean; // true once post-mortem finished or <= 3.5s hard cap reached
  postMortemTimer: number;
}

export type GroundImpactHook = (
  entityId: number,
  bodyPart: BodyPart,
  impactSpeed: number,
  worldPos: WorldPosSimple,
) => void;

export type DeathProfileStartedHook = (entityId: number, profile: DeathProfileId) => void;

let registeredGroundImpactHook: GroundImpactHook | null = null;
let registeredDeathStartedHook: DeathProfileStartedHook | null = null;

export function setBodyGroundImpactHook(hook: GroundImpactHook | null): void {
  registeredGroundImpactHook = hook;
}

export function setDeathProfileStartedHook(hook: DeathProfileStartedHook | null): void {
  registeredDeathStartedHook = hook;
}

/** Clean decoupled Part IV audio event hook fired on heavy corpse ground impacts. */
export function onBodyGroundImpact(
  entityId: number,
  bodyPart: BodyPart,
  impactSpeed: number,
  worldPos: WorldPosSimple,
): void {
  if (registeredGroundImpactHook) {
    registeredGroundImpactHook(entityId, bodyPart, impactSpeed, worldPos);
  }
}

/** Clean decoupled Part IV audio event hook fired when a target enters a lethal collapse profile. */
export function onDeathProfileStarted(entityId: number, profile: DeathProfileId): void {
  if (registeredDeathStartedHook) {
    registeredDeathStartedHook(entityId, profile);
  }
}

// Physical constants (strictly capped to prevent fighting Fix Ch.2 socket projection!)
export const CH11_HARD_SLEEP_CAP_S = 3.5;
export const CH11_GROUND_IMPACT_MIN_SPEED = 1.0; // m/s downward
export const CH11_GROUND_IMPACT_COOLDOWN_S = 0.12; // >= 120 ms per bone
export const CH11_SETTLED_RESTITUTION = 0.02;
export const CH11_SETTLED_LINEAR_DAMPING = 0.44;
export const CH11_SETTLED_ANGULAR_DAMPING = 0.80;
export const CH11_SETTLED_FRICTION = 0.88;
export const CH11_MAX_KNEE_TORQUE_NM = 6.5;
export const CH11_MAX_ARM_TORQUE_NM = 3.2;
export const CH11_MAX_TORSO_TORQUE_NM = 7.5;
export const CH11_MAX_HEAD_YAW_RAD = 1.13; // ~65° max cheek rest turn
export const CH11_MAX_HEAD_TORQUE_NM = 1.1;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Deterministic hash in [0, 1) so each corpse ID gets a unique silhouette without GC. */
function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Maps a lethal hit part & structural collapse flags strictly to the Ch.11 death profile. */
export function classifyDeathProfile(
  part: BodyPart,
  bothLegsDisabled = false,
  pelvisFailed = false,
): DeathProfileId {
  if (part === 'head') return 'cns';
  if (
    bothLegsDisabled ||
    pelvisFailed ||
    part === 'pelvis' ||
    part === 'thighL' ||
    part === 'thighR' ||
    part === 'shinL' ||
    part === 'shinR'
  ) {
    return 'spinal';
  }
  return 'thoracic';
}

/** Caliber preset scaling for standing lethal drop impulse (Ch.7: mp5 / 556 / 762). */
export function getPresetLethalScale(preset: RecoilPresetId): number {
  if (preset === '556') return 1.25;
  if (preset === '762') return 1.45;
  return 1.0;
}

/**
 * Calibrated standing lethal drop impulse (distinct from Fix Ch.2's post-mortem corpse calibration!).
 * Default range ~5.5–9.0 N·s for 9×19mm, scaled gently by Ch.7 preset & Ch.8 keRatio.
 * Strictly clamps vertical launch to [-0.30 * |J|, +0.08 * |J|] (zero karate-kick backflips!).
 */
export function computeCalibratedLethalImpulse(
  dirX: number,
  dirY: number,
  dirZ: number,
  part: BodyPart,
  preset: RecoilPresetId,
  keRatio: number,
  lethalScale: number,
  out: WorldPosSimple,
): number {
  let partBase = 8.4; // torso default (~5.5–9.0 N·s 9×19mm)
  if (part === 'head') partBase = 5.6;
  else if (part === 'pelvis') partBase = 7.8;
  else if (part === 'upperArmL' || part === 'upperArmR' || part === 'forearmL' || part === 'forearmR') {
    partBase = 5.8;
  } else if (part === 'thighL' || part === 'thighR' || part === 'shinL' || part === 'shinR') {
    partBase = 6.9;
  }

  const ke = clamp(keRatio, 0.25, 1.0);
  const presetMult = getPresetLethalScale(preset);
  const userMult = clamp(lethalScale, 0.3, 2.0);
  const mag = partBase * presetMult * ke * userMult;

  const dLen = Math.hypot(dirX, dirY, dirZ) || 1;
  let ix = (dirX / dLen) * mag;
  let iy = (dirY / dLen) * mag;
  let iz = (dirZ / dLen) * mag;

  const minDown = -0.30 * mag;
  const maxUp = 0.08 * mag;
  if (iy < minDown) iy = minDown;
  if (iy > maxUp) iy = maxUp;

  // Keep horizontal momentum finite and bounded cleanly
  if (!Number.isFinite(ix) || !Number.isFinite(iy) || !Number.isFinite(iz)) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    return 0;
  }

  out.x = ix;
  out.y = iy;
  out.z = iz;
  return mag;
}

/**
 * Per-corpse stateful controller for Chapter 11 lethal collapse, clamped PD bias,
 * ground-impact viscosity transitions, and capped post-mortem detail.
 */
export class DeathProfileController {
  public readonly entityId: number;
  public active = false;
  public profile: DeathProfileId = 'thoracic';
  public dominantFallSide: -1 | 1 = 1;
  public deathElapsed = 0;
  public postMortemTimer = 0;
  public muscleTone = 1.0;
  public upperTone = 1.0;
  public lowerTone = 1.0;
  public skipPostMortem = false;

  // Unique per-corpse silhouette variation (never clone 5 identical silhouettes!)
  private armCurlBias = 1.0;
  private kneeAsymRatio = 1.0;
  private delayLeftKnee = true;
  private kneeDelayS = 0.16;
  private cnsDuration = 0.03;
  private spinalUpperHoldS = 0.28;
  private thoracicClutchS = 0.22;
  private cnsMildElbowBend = false;
  private headRestYawTargetRad = 0.72;
  private shotDirLocalX = 0;

  // Ground impact tracking (Pelvis, Torso, Head, KneeL, KneeR)
  public firstImpactTime = -1;
  public impactedPelvis = false;
  public impactedTorso = false;
  public impactedHead = false;
  public impactedKneeL = false;
  public impactedKneeR = false;
  private lastImpactTimes: Record<GroundImpactZone, number> = {
    pelvis: -10,
    torso: -10,
    head: -10,
    kneeL: -10,
    kneeR: -10,
  };

  // Post-mortem micro-detail parameters
  private exhaleStartS = 0.45;
  private exhaleDurationS = 1.1;
  private exhaleMaxDrop = 0.036; // visual ribcage scale delta (~5–7 mm physical deflate)
  private hasTremor = false;
  private tremorPart: DistalTremorPart = 'forearmR';
  private tremorFadeS = 2.2;
  private tremorFreqHz = 5.4;
  private tremorPhase = 0;
  private finalReleaseStartS = 0.85;
  private finalReleaseEndS = 1.75;
  private finalReleaseDone = false;

  public readonly out: FallBiasOutput = {
    muscleTone: 1,
    upperTone: 1,
    lowerTone: 1,
    kneeTorqueL: 0,
    kneeTorqueR: 0,
    kneeTargetFlexL: 0.45,
    kneeTargetFlexR: 0.45,
    elbowTorqueL: 0,
    elbowTorqueR: 0,
    elbowTargetFlexL: 0.35,
    elbowTargetFlexR: 0.35,
    shoulderInwardBiasL: 0,
    shoulderInwardBiasR: 0,
    spineHunchBias: 0,
    torsoSideTwistBias: 0,
    headRestYawTargetRad: 0,
    headBiasStrength: 0,
    exhaleRibScaleDrop: 0,
    tremorPart: null,
    tremorOffsetRad: 0,
    tremorOffsetM: 0,
    allowFinalSleep: false,
    postMortemTimer: 0,
  };

  constructor(entityId: number) {
    this.entityId = entityId;
  }

  /**
   * Initializes the lethal collapse profile strictly once at death handoff.
   * Randomizes fall side, arm curl, knee asymmetry, head rest yaw, and distal tremor limb.
   */
  public start(
    profile: DeathProfileId,
    seedOffset: number,
    shotDirX = 0,
    skipPostMortem = false,
  ): void {
    if (this.active) return;
    this.active = true;
    this.profile = profile;
    this.deathElapsed = 0;
    this.postMortemTimer = 0;
    this.firstImpactTime = -1;
    this.finalReleaseDone = false;
    this.skipPostMortem = skipPostMortem;
    this.impactedPelvis = false;
    this.impactedTorso = false;
    this.impactedHead = false;
    this.impactedKneeL = false;
    this.impactedKneeR = false;
    this.lastImpactTimes.pelvis = -10;
    this.lastImpactTimes.torso = -10;
    this.lastImpactTimes.head = -10;
    this.lastImpactTimes.kneeL = -10;
    this.lastImpactTimes.kneeR = -10;

    const r1 = hash01(this.entityId * 3.17 + seedOffset * 1.13 + 0.7);
    const r2 = hash01(this.entityId * 5.71 + seedOffset * 2.31 + 1.9);
    const r3 = hash01(this.entityId * 7.43 + seedOffset * 3.79 + 4.3);
    const r4 = hash01(this.entityId * 11.2 + seedOffset * 4.17 + 8.1);
    const r5 = hash01(this.entityId * 13.8 + seedOffset * 5.53 + 2.5);
    const r6 = hash01(this.entityId * 17.6 + seedOffset * 6.91 + 5.7);

    // Unique per-corpse silhouette bias
    this.dominantFallSide = Math.abs(shotDirX) > 0.25
      ? (shotDirX >= 0 ? 1 : -1)
      : (r1 >= 0.5 ? 1 : -1);
    this.armCurlBias = 0.65 + r2 * 0.70; // 0.65..1.35
    this.kneeAsymRatio = 0.55 + r3 * 0.90; // 0.55..1.45
    this.delayLeftKnee = r4 >= 0.5;
    this.kneeDelayS = 0.10 + r5 * 0.18; // 0.10..0.28 s
    this.shotDirLocalX = clamp(shotDirX, -1, 1);

    // Profile-specific timings
    this.cnsDuration = r1 * 0.05; // 0.00..0.05 s
    this.cnsMildElbowBend = r2 < 0.20; // ~20% subtle inward elbow bend
    this.spinalUpperHoldS = 0.18 + r3 * 0.24; // 0.18..0.42 s
    this.thoracicClutchS = 0.15 + r4 * 0.17; // 0.15..0.32 s

    // Subtle head cheek rest turn ±35°..65° toward dominant gravity-down side
    const yawMagRad = (35 + r5 * 30) * (Math.PI / 180);
    this.headRestYawTargetRad = clamp(this.dominantFallSide * yawMagRad, -CH11_MAX_HEAD_YAW_RAD, CH11_MAX_HEAD_YAW_RAD);

    // Post-mortem micro-detail parameters
    this.exhaleStartS = 0.4 + r2 * 0.35; // 0.40..0.75 s post-impact
    this.exhaleDurationS = 0.7 + r3 * 0.50; // finishes ~1.1..1.6 s post-impact
    this.exhaleMaxDrop = 0.028 + r4 * 0.018; // subtle ~4–7 mm ribcage settle

    // ~45% of thoracic/spinal collapses exhibit one ultra-subtle distal limb tremor
    this.hasTremor = !skipPostMortem && profile !== 'cns' && r6 < 0.45;
    const limbs: DistalTremorPart[] = ['forearmL', 'forearmR', 'shinL', 'shinR'];
    this.tremorPart = limbs[Math.floor(r4 * limbs.length) % limbs.length];
    this.tremorFadeS = 1.5 + r5 * 1.7; // 1.5..3.2 s
    this.tremorFreqHz = 4.2 + r1 * 3.1;
    this.tremorPhase = r3 * Math.PI * 2;
    this.finalReleaseStartS = 0.8 + r2 * 0.4;
    this.finalReleaseEndS = this.finalReleaseStartS + 0.65 + r5 * 0.35; // 1.45..2.2 s

    // Set immediate initial tone snapshot
    if (profile === 'cns') {
      this.upperTone = this.cnsDuration > 0.005 ? 0.55 : 0.0;
      this.lowerTone = 0.0;
      this.muscleTone = this.upperTone;
    } else if (profile === 'spinal') {
      this.upperTone = 1.0;
      this.lowerTone = 0.0;
      this.muscleTone = 0.5;
    } else {
      this.upperTone = 1.0;
      this.lowerTone = 1.0;
      this.muscleTone = 1.0;
    }

    this.out.muscleTone = this.muscleTone;
    this.out.upperTone = this.upperTone;
    this.out.lowerTone = this.lowerTone;
    this.out.headRestYawTargetRad = this.headRestYawTargetRad;

    onDeathProfileStarted(this.entityId, profile);
  }

  /**
   * Registers a bone-to-floor impact check inside the fixed substep loop.
   * Returns `true` if this bone just crossed into heavy settled ground viscosity (restitution 0.02, friction 0.88).
   */
  public notifyBoneGroundContact(
    zone: GroundImpactZone,
    bodyPart: BodyPart,
    bodyY: number,
    minExtentY: number,
    velY: number,
    worldX: number,
    worldY: number,
    worldZ: number,
  ): boolean {
    if (!this.active) return false;
    const isNearFloor = bodyY <= minExtentY + 0.06;
    const downwardSpd = -velY;
    if (!isNearFloor || downwardSpd <= CH11_GROUND_IMPACT_MIN_SPEED) return false;

    const lastT = this.lastImpactTimes[zone];
    if (this.deathElapsed - lastT < CH11_GROUND_IMPACT_COOLDOWN_S) return false;
    this.lastImpactTimes[zone] = this.deathElapsed;

    if (zone === 'pelvis') this.impactedPelvis = true;
    else if (zone === 'torso') this.impactedTorso = true;
    else if (zone === 'head') this.impactedHead = true;
    else if (zone === 'kneeL') this.impactedKneeL = true;
    else if (zone === 'kneeR') this.impactedKneeR = true;

    if (this.firstImpactTime < 0 && (zone === 'pelvis' || zone === 'torso' || zone === 'kneeL' || zone === 'kneeR')) {
      this.firstImpactTime = this.deathElapsed;
    }

    onBodyGroundImpact(this.entityId, bodyPart, downwardSpd, { x: worldX, y: worldY, z: worldZ });
    return true;
  }

  /**
   * Steps death profile tone decay, clamped PD fall bias & post-mortem micro-detail strictly at FIXED_DT.
   * ZERO heap allocations. Freezes automatically if `dt <= 0` or paused.
   */
  public step(dt: number, config: Ch11DeathConfig): FallBiasOutput {
    const o = this.out;
    if (!this.active) {
      o.muscleTone = 1;
      o.upperTone = 1;
      o.lowerTone = 1;
      o.kneeTorqueL = 0;
      o.kneeTorqueR = 0;
      o.elbowTorqueL = 0;
      o.elbowTorqueR = 0;
      o.shoulderInwardBiasL = 0;
      o.shoulderInwardBiasR = 0;
      o.spineHunchBias = 0;
      o.torsoSideTwistBias = 0;
      o.headBiasStrength = 0;
      o.exhaleRibScaleDrop = 0;
      o.tremorPart = null;
      o.tremorOffsetRad = 0;
      o.tremorOffsetM = 0;
      o.allowFinalSleep = false;
      o.postMortemTimer = 0;
      return o;
    }

    if (dt > 0) {
      this.deathElapsed += dt;
      if (this.firstImpactTime >= 0) {
        this.postMortemTimer = Math.min(CH11_HARD_SLEEP_CAP_S, this.deathElapsed - this.firstImpactTime);
      } else if (this.deathElapsed > 1.8) {
        // Safety fallback if somehow corpse rests low without high-speed impact event
        this.firstImpactTime = this.deathElapsed;
      }
    }

    const asym = config.asymmetricFallBiasEnabled;
    const curl = clamp(config.fallLimbCurlBias, 0.0, 2.0);
    const profilesOn = config.deathProfilesEnabled;
    const t = this.deathElapsed;

    // 1. Update profile-specific muscleTone decay curves (always strictly reaching 0.0 before sleep!)
    if (!profilesOn) {
      this.upperTone = Math.max(0, 1 - t / 0.12);
      this.lowerTone = 0;
      this.muscleTone = this.upperTone * 0.5;
    } else if (this.profile === 'cns') {
      // "Lights Out": total immediate shutdown in 0.00–0.05 s
      const snap = this.cnsDuration <= 1e-4 ? 0 : clamp(1 - t / this.cnsDuration, 0, 1);
      this.upperTone = snap;
      this.lowerTone = 0.0;
      this.muscleTone = snap;
    } else if (this.profile === 'spinal') {
      // Lower body instant 0.0; upper torso/arms brief shock hold (~0.18–0.42 s)
      this.lowerTone = 0.0;
      const u = clamp(1 - t / Math.max(0.10, this.spinalUpperHoldS), 0, 1);
      this.upperTone = u * u;
      this.muscleTone = this.upperTone * 0.55;
    } else {
      // Thoracic: staged exponential decay (0.20..1.80 s)
      const tau = Math.max(0.20, clamp(config.thoracicDecayTime, 0.2, 1.8));
      const baseExp = Math.exp(-t / (tau * 0.65));
      this.upperTone = baseExp < 0.03 ? 0 : baseExp;
      const legExp = Math.exp(-t / (tau * 0.42));
      this.lowerTone = legExp < 0.03 ? 0 : legExp;
      this.muscleTone = Math.max(this.upperTone, this.lowerTone);
    }

    // Final residual muscle release (0.8..1.8 s post-impact) guarantees soft final drop onto y=0
    if (this.firstImpactTime >= 0 && this.postMortemTimer >= this.finalReleaseStartS) {
      const relT = clamp(
        (this.postMortemTimer - this.finalReleaseStartS) /
          Math.max(0.25, this.finalReleaseEndS - this.finalReleaseStartS),
        0,
        1,
      );
      const releaseMult = 1 - relT;
      this.upperTone *= releaseMult;
      this.lowerTone *= releaseMult;
      this.muscleTone *= releaseMult;
      if (relT >= 1) {
        this.finalReleaseDone = true;
        this.upperTone = 0;
        this.lowerTone = 0;
        this.muscleTone = 0;
      }
    }

    // 2. Compute strictly clamped anatomical fall bias torques (NEVER fights Fix Ch.2 socket clamp!)
    const activeBias = this.muscleTone > 0.04;
    let kneeTorqueL = 0;
    let kneeTorqueR = 0;
    let elbowTorqueL = 0;
    let elbowTorqueR = 0;
    let shoulderBiasL = 0;
    let shoulderBiasR = 0;
    let spineHunch = 0;
    let torsoTwist = 0;
    let headBiasStrength = 0;

    // Asymmetric flexion targets (25°–75° knees!)
    const baseKneeFlex = 0.62; // ~36°
    const kneeFlexL = clamp(baseKneeFlex * (asym ? this.kneeAsymRatio : 1.0), 0.44, 1.31);
    const kneeFlexR = clamp(baseKneeFlex * (asym ? (2.0 - this.kneeAsymRatio) : 1.0), 0.44, 1.31);
    const elbowFlexL = clamp(0.58 * this.armCurlBias * (asym ? 1.12 : 1.0), 0.25, 1.25);
    const elbowFlexR = clamp(0.58 * this.armCurlBias * (asym ? 0.88 : 1.0), 0.25, 1.25);

    if (profilesOn && this.profile === 'cns') {
      // Gravity-assisted vertical crumble: subtle asymmetric knee-unlock torque bias for first 0.12 s!
      if (t < 0.12 && curl > 0.01) {
        const unlockEnv = (1 - t / 0.12) * Math.min(1.5, curl);
        const sideLead = this.dominantFallSide === 1 ? 1.25 : 0.75;
        const sideLag = this.dominantFallSide === 1 ? 0.65 : 1.25;
        kneeTorqueL = clamp(2.8 * unlockEnv * sideLead * (asym ? this.kneeAsymRatio : 1.0), -CH11_MAX_KNEE_TORQUE_NM, CH11_MAX_KNEE_TORQUE_NM);
        kneeTorqueR = clamp(2.8 * unlockEnv * sideLag * (asym ? (2.0 - this.kneeAsymRatio) : 1.0), -CH11_MAX_KNEE_TORQUE_NM, CH11_MAX_KNEE_TORQUE_NM);
      }
      // Optional ~20% mild inward elbow bend (15°–25°), NEVER a wide T-pose or overhead flip
      if (this.cnsMildElbowBend && t < 0.14 && curl > 0.01) {
        const eEnv = (1 - t / 0.14) * Math.min(1.2, curl);
        elbowTorqueL = clamp(1.3 * eEnv, 0, CH11_MAX_ARM_TORQUE_NM);
        elbowTorqueR = clamp(1.3 * eEnv, 0, CH11_MAX_ARM_TORQUE_NM);
      }
    } else if (activeBias && curl > 0.01) {
      const side = asym ? this.dominantFallSide : 0;

      // Asymmetric knee buckle delay so body twists naturally onto its side instead of flat supine!
      let kMultL = 1.0;
      let kMultR = 1.0;
      if (profilesOn && this.profile === 'thoracic' && asym) {
        if (this.delayLeftKnee && t < this.kneeDelayS) kMultL = 0.25;
        else if (!this.delayLeftKnee && t < this.kneeDelayS) kMultR = 0.25;
      }

      const impactedTrunk = this.impactedPelvis || this.impactedTorso;
      const kneeReleaseMult = impactedTrunk ? 0.0 : clamp(1 - Math.max(0, t - 0.16) / 0.28, 0, 1);
      const lowerDrive = Math.max(this.lowerTone, t < 0.22 ? 0.50 * (1 - t / 0.22) : 0) * kneeReleaseMult;
      kneeTorqueL = clamp(
        2.6 * lowerDrive * kMultL * curl * (asym ? this.kneeAsymRatio : 1.0),
        -CH11_MAX_KNEE_TORQUE_NM,
        CH11_MAX_KNEE_TORQUE_NM,
      );
      kneeTorqueR = clamp(
        2.6 * lowerDrive * kMultR * curl * (asym ? (2.0 - this.kneeAsymRatio) : 1.0),
        -CH11_MAX_KNEE_TORQUE_NM,
        CH11_MAX_KNEE_TORQUE_NM,
      );

      // Gentle downward-inward ribcage drape (eliminates wide snow-angel T-poses!)
      const uDrive = this.upperTone * (impactedTrunk ? 0.35 : 1.0);
      const clutchBoost =
        profilesOn && this.profile === 'thoracic' && t < this.thoracicClutchS
          ? lerp(1.30, 1.0, t / this.thoracicClutchS)
          : 1.0;

      elbowTorqueL = clamp(1.7 * uDrive * clutchBoost * this.armCurlBias * curl, 0, CH11_MAX_ARM_TORQUE_NM);
      elbowTorqueR = clamp(1.7 * uDrive * clutchBoost * this.armCurlBias * curl, 0, CH11_MAX_ARM_TORQUE_NM);
      shoulderBiasL = clamp(1.5 * uDrive * curl, 0, CH11_MAX_ARM_TORQUE_NM);
      shoulderBiasR = clamp(1.5 * uDrive * curl, 0, CH11_MAX_ARM_TORQUE_NM);

      // Spine hunch (thoracic breath-knock clutch or spinal brief slump over collapsing legs)
      if (profilesOn && this.profile === 'thoracic') {
        spineHunch = clamp(3.6 * uDrive * clutchBoost * curl, 0, CH11_MAX_TORSO_TORQUE_NM);
      } else if (profilesOn && this.profile === 'spinal') {
        spineHunch = clamp(3.0 * uDrive * curl, 0, CH11_MAX_TORSO_TORQUE_NM);
      }

      // Dominant fall-side twist + shot lean bias (rolls fallen knees/torso naturally off flat supine!)
      torsoTwist = clamp(
        (side * 4.2 + this.shotDirLocalX * 1.4) * uDrive * curl,
        -CH11_MAX_TORSO_TORQUE_NM,
        CH11_MAX_TORSO_TORQUE_NM,
      );
      headBiasStrength = clamp(this.upperTone * 0.65, 0, 1);
    }

    // 3. Subtle post-mortem detail (capped strictly <= 3.5 s, zero CPU leak!)
    let exhaleDrop = 0;
    let tremorRad = 0;
    let tremorM = 0;
    let tremorOutPart: DistalTremorPart | null = null;
    const detailOn = config.postMortemDetailEnabled && !this.skipPostMortem && this.firstImpactTime >= 0;

    if (detailOn) {
      const pmT = this.postMortemTimer;
      // Final exhale / ribcage settle (~0.4–1.6 s post-impact, ~4–7 mm downward deflate)
      if (pmT >= this.exhaleStartS) {
        const exT = clamp((pmT - this.exhaleStartS) / Math.max(0.3, this.exhaleDurationS), 0, 1);
        exhaleDrop = exT * exT * (3 - 2 * exT) * this.exhaleMaxDrop;
      }

      // Terminal micro-tremor (~45% of thoracic/spinal, strictly ~0.5°–1.5° / 1–3 mm, fades cleanly!)
      const tremScale = clamp(config.postMortemTremorScale, 0, 2.0);
      if (this.hasTremor && tremScale > 0.01 && pmT < this.tremorFadeS) {
        const env = Math.exp(-pmT / (this.tremorFadeS * 0.38)) * Math.max(0, 1 - pmT / this.tremorFadeS);
        const wave =
          Math.sin(pmT * this.tremorFreqHz * Math.PI * 2 + this.tremorPhase) * 0.65 +
          Math.sin(pmT * this.tremorFreqHz * 1.73 * Math.PI * 2 + this.tremorPhase * 0.7) * 0.35;
        tremorOutPart = this.tremorPart;
        // Max ~0.022 rad (~1.25°) * user scale
        tremorRad = wave * env * 0.020 * tremScale;
        tremorM = wave * env * 0.0022 * tremScale; // ~2.2 mm
      }
    }

    // Hard sleep cap strictly <= 3.5 s so corpses NEVER stay awake forever
    const allowSleep =
      this.skipPostMortem ||
      !config.postMortemDetailEnabled ||
      (this.firstImpactTime >= 0 && (this.postMortemTimer >= CH11_HARD_SLEEP_CAP_S || (this.finalReleaseDone && (!this.hasTremor || this.postMortemTimer >= this.tremorFadeS * 0.85))));

    o.muscleTone = this.muscleTone;
    o.upperTone = this.upperTone;
    o.lowerTone = this.lowerTone;
    o.kneeTorqueL = kneeTorqueL;
    o.kneeTorqueR = kneeTorqueR;
    o.kneeTargetFlexL = kneeFlexL;
    o.kneeTargetFlexR = kneeFlexR;
    o.elbowTorqueL = elbowTorqueL;
    o.elbowTorqueR = elbowTorqueR;
    o.elbowTargetFlexL = elbowFlexL;
    o.elbowTargetFlexR = elbowFlexR;
    o.shoulderInwardBiasL = shoulderBiasL;
    o.shoulderInwardBiasR = shoulderBiasR;
    o.spineHunchBias = spineHunch;
    o.torsoSideTwistBias = torsoTwist;
    o.headRestYawTargetRad = this.headRestYawTargetRad;
    o.headBiasStrength = headBiasStrength;
    o.exhaleRibScaleDrop = exhaleDrop;
    o.tremorPart = tremorOutPart;
    o.tremorOffsetRad = tremorRad;
    o.tremorOffsetM = tremorM;
    o.allowFinalSleep = allowSleep;
    o.postMortemTimer = this.postMortemTimer;
    return o;
  }

  public getTelemetry(maxJointErrorM: number): Ch11Telemetry {
    return {
      lastProfile: this.active ? this.profile : 'none',
      muscleTone: this.active ? this.muscleTone : 1.0,
      fallSide: this.active ? this.dominantFallSide : 0,
      postMortemTimer: this.active ? this.postMortemTimer : 0,
      maxJointErrorCm: maxJointErrorM * 100,
    };
  }
}
