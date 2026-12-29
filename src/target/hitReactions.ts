/**
 * Chapter 10: Standalone Non-Lethal Hit Reactions, Capture-Point Stumble Stepping,
 * 2-Bone Analytical Leg/Arm IK, Unilateral Kneeling & Pain Posture Engine.
 *
 * Pure TypeScript (zero Three.js / DOM dependencies) so `node:test` verifies
 * every kinetic, IK, grounding, and collapse invariant in milliseconds.
 * Zero per-frame heap allocations (all scratch buffers pre-allocated).
 */

import type { BodyPart } from '../sim/config';

export type StanceMode = 'standing' | 'stepping' | 'kneeling';
export type WoundZone =
  | 'none'
  | 'chest'
  | 'abdomen'
  | 'shoulderL'
  | 'shoulderR'
  | 'armL'
  | 'armR'
  | 'legL'
  | 'legR'
  | 'head';
export type TestHitZone = 'chest' | 'shoulderL' | 'armR' | 'kneeL' | 'abdomen';

export interface Ch10HitReactionConfig {
  localizedHitPhysics: boolean;
  stumbleStepping: boolean;
  unilateralLegKneel: boolean;
  painPostureAndGuard: boolean;
  showCapturePoint: boolean;
  staggerSensitivity: number; // 0.3..2.0, default 1.0
  torsoTwistScale: number; // 0.3..2.0, default 1.0
  stumbleStepDist: number; // 0.15..0.60 m, default 0.34
  painPostureBlend: number; // 0.0..1.5, default 1.0
}

export const DEFAULT_CH10_CONFIG: Ch10HitReactionConfig = {
  localizedHitPhysics: true,
  stumbleStepping: true,
  unilateralLegKneel: true,
  painPostureAndGuard: true,
  showCapturePoint: false,
  staggerSensitivity: 1.0,
  torsoTwistScale: 1.0,
  stumbleStepDist: 0.34,
  painPostureBlend: 1.0,
};

export interface Ch10Telemetry {
  staggerLoad: number; // 0..1
  injurySeverity: number; // 0..1
  legIntegrityL: number; // 0..1
  legIntegrityR: number; // 0..1
  pelvisIntegrity: number; // 0..1
  stanceMode: StanceMode;
  primaryWoundZone: WoundZone;
}

export interface Vec3Plain {
  x: number;
  y: number;
  z: number;
}

export interface HitReactionEventInput {
  part: BodyPart;
  hitWorldX: number;
  hitWorldY: number;
  hitWorldZ: number;
  boneWorldX: number;
  boneWorldY: number;
  boneWorldZ: number;
  rayDirX: number;
  rayDirY: number;
  rayDirZ: number;
  keRatio: number; // Ch.8 ∈ [0.15..1.0]
  facingYaw: number;
  hipX: number;
  thighL1: number;
  shinL2: number;
  isNonLethalHead?: boolean;
  randUnitA?: number; // optional deterministic override [0..1]
  randUnitB?: number; // optional deterministic override [0..1]
}

export interface HitReactionEventOutput {
  zone: WoundZone;
  shouldCollapse: boolean;
  triggeredStumble: boolean;
  triggeredKneel: boolean;
  staggerAdded: number;
  injuryAdded: number;
}

export interface TwoBoneIKResult {
  midX: number;
  midY: number;
  midZ: number;
  endX: number;
  endY: number;
  endZ: number;
  dist: number;
}

export interface HitReactionPoseState {
  rootX: number;
  rootZ: number;
  pelvisShiftLocalX: number;
  pelvisShiftLocalZ: number;
  pelvisDropY: number;
  pelvisPitch: number;
  pelvisRoll: number;
  pelvisYaw: number;
  torsoPitch: number;
  torsoRoll: number;
  torsoYaw: number;
  headPitch: number;
  headYaw: number;
  headRoll: number;
  armPitchL: number;
  armPitchR: number;
  armRollL: number;
  armRollR: number;
  elbowBendL: number;
  elbowBendR: number;
  shoulderHunch: number;
  // Breathing & tracking multipliers consumed by Ch.9
  breathRateMult: number;
  breathAmpMult: number;
  gazeTrackMult: number;
  tremorX: number;
  tremorY: number;
  // Explicit world-space foot targets for 2-bone leg IK
  footWorldLX: number;
  footWorldLY: number;
  footWorldLZ: number;
  footWorldRX: number;
  footWorldRY: number;
  footWorldRZ: number;
  footPlantedL: boolean;
  footPlantedR: boolean;
  // Unilateral kneel info (-1 = right knee down, +1 = left knee down, 0 = none)
  kneelBlend: number;
  kneelSide: -1 | 0 | 1;
  // Outward wound-guard arm IK target in torso-local space
  guardArmSide: -1 | 0 | 1; // +1 = left arm guarding, -1 = right arm guarding
  guardWeight: number; // 0..1
  guardLocalTargetX: number;
  guardLocalTargetY: number;
  guardLocalTargetZ: number;
  // Capture-point debug coordinates (world XZ)
  capturePointX: number;
  capturePointZ: number;
  comWorldX: number;
  comWorldY: number;
  comWorldZ: number;
  stanceMode: StanceMode;
  primaryWoundZone: WoundZone;
  staggerLoad: number;
  injurySeverity: number;
  legIntegrityL: number;
  legIntegrityR: number;
  pelvisIntegrity: number;
}

export type HitReactionAudioHook = (
  zone: WoundZone,
  severity: number,
  isStumbleStep: boolean,
  isKneelDown: boolean,
) => void;

let registeredAudioHook: HitReactionAudioHook | null = null;

export function setHitReactionAudioHook(hook: HitReactionAudioHook | null): void {
  registeredAudioHook = hook;
}

/**
 * Clean exported audio event hook for future Part IV synthesis.
 */
export function onTargetHitReaction(
  zone: WoundZone,
  severity: number,
  isStumbleStep: boolean,
  isKneelDown: boolean,
): void {
  if (registeredAudioHook) {
    registeredAudioHook(zone, severity, isStumbleStep, isKneelDown);
  }
}

const FIXED_STEP_DT = 1 / 120;
const DEG2RAD = Math.PI / 180;

// Cervical clamp bounds strictly within Fix Ch.2 limits (prevents head entering chest!)
export const CH10_HEAD_PITCH_MIN = -0.36;
export const CH10_HEAD_PITCH_MAX = 0.40;
export const CH10_HEAD_YAW_MAX = 0.56;
export const CH10_HEAD_ROLL_MAX = 0.32;

// Kneel surface clearances (knee sphere radius ~0.066 m -> center near 0.045..0.065 m)
export const CH10_KNEE_REST_Y = 0.045;
export const CH10_LEG_DISABLE_THRESHOLD = 0.35;
export const CH10_PELVIS_COLLAPSE_THRESHOLD = 0.20;
export const CH10_WOUND_GUARD_NORMAL_OFFSET = 0.08;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Transforms a world-space vector into target-local coordinates given `facingYaw` (+Z forward, +X left).
 */
export function worldToTargetLocalXZ(
  wx: number,
  wz: number,
  facingYaw: number,
  out: { x: number; z: number },
): void {
  const c = Math.cos(facingYaw);
  const s = Math.sin(facingYaw);
  out.x = c * wx - s * wz;
  out.z = s * wx + c * wz;
}

/**
 * Transforms a target-local XZ offset into world-space XZ given `facingYaw` (+Z forward, +X left).
 */
export function targetLocalToWorldXZ(
  lx: number,
  lz: number,
  facingYaw: number,
  out: { x: number; z: number },
): void {
  const c = Math.cos(facingYaw);
  const s = Math.sin(facingYaw);
  out.x = c * lx + s * lz;
  out.z = -s * lx + c * lz;
}

/**
 * Crash-proof, zero-NaN, zero-allocation analytical 2-bone IK solver.
 * Strictly clamps reach to [|L1 - L2| + 0.005, (L1 + L2) - 0.005] and projects the pole vector
 * cleanly onto the perpendicular bend plane (forward-only knees, downward-outward elbows).
 */
export function solveTwoBoneIK(
  rootX: number,
  rootY: number,
  rootZ: number,
  targetX: number,
  targetY: number,
  targetZ: number,
  poleX: number,
  poleY: number,
  poleZ: number,
  L1: number,
  L2: number,
  out: TwoBoneIKResult,
): TwoBoneIKResult {
  const safeL1 = Math.max(0.05, Number.isFinite(L1) ? L1 : 0.44);
  const safeL2 = Math.max(0.05, Number.isFinite(L2) ? L2 : 0.48);

  const rx = targetX - rootX;
  const ry = targetY - rootY;
  const rz = targetZ - rootZ;
  const rawDistSq = rx * rx + ry * ry + rz * rz;
  const rawDist = rawDistSq > 1e-10 ? Math.sqrt(rawDistSq) : 0;

  let dx = 0;
  let dy = -1;
  let dz = 0;
  if (rawDist > 1e-5) {
    const inv = 1 / rawDist;
    dx = rx * inv;
    dy = ry * inv;
    dz = rz * inv;
  }

  const minD = Math.abs(safeL1 - safeL2) + 0.005;
  const maxD = safeL1 + safeL2 - 0.005;
  const d = clamp(rawDist, minD, maxD);

  // Law of cosines for bend angle at root joint
  const cosA = clamp((safeL1 * safeL1 + d * d - safeL2 * safeL2) / (2 * safeL1 * d), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // Gram-Schmidt pole vector projection orthogonal to bone direction (dx, dy, dz)
  const pDot = poleX * dx + poleY * dy + poleZ * dz;
  let bx = poleX - dx * pDot;
  let by = poleY - dy * pDot;
  let bz = poleZ - dz * pDot;
  let bLenSq = bx * bx + by * by + bz * bz;

  if (bLenSq < 1e-8) {
    // Degenerate pole fallback: pick a safe orthogonal axis (bias forward +Z / +X)
    const fx = Math.abs(dz) < 0.9 ? 0 : 1;
    const fz = Math.abs(dz) < 0.9 ? 1 : 0;
    const fDot = fx * dx + fz * dz;
    bx = fx - dx * fDot;
    by = -dy * fDot;
    bz = fz - dz * fDot;
    bLenSq = bx * bx + by * by + bz * bz;
  }
  const invBLen = bLenSq > 1e-10 ? 1 / Math.sqrt(bLenSq) : 1;
  bx *= invBLen;
  by *= invBLen;
  bz *= invBLen;

  const along = safeL1 * cosA;
  const perp = safeL1 * sinA;

  out.midX = rootX + dx * along + bx * perp;
  out.midY = rootY + dy * along + by * perp;
  out.midZ = rootZ + dz * along + bz * perp;
  out.endX = rootX + dx * d;
  out.endY = rootY + dy * d;
  out.endZ = rootZ + dz * d;
  out.dist = d;

  // Hard NaN belt-and-suspenders guard
  if (!Number.isFinite(out.midX) || !Number.isFinite(out.midY) || !Number.isFinite(out.midZ)) {
    out.midX = rootX;
    out.midY = rootY - safeL1;
    out.midZ = rootZ + 0.02;
    out.endX = rootX;
    out.endY = rootY - d;
    out.endZ = rootZ;
    out.dist = d;
  }

  return out;
}

interface Spring1D {
  x: number;
  v: number;
}

function stepSpringClamped(
  s: Spring1D,
  target: number,
  k: number,
  d: number,
  dt: number,
  minX: number,
  maxX: number,
): void {
  const a = (target - s.x) * k - s.v * d;
  s.v += a * dt;
  s.x += s.v * dt;
  if (!Number.isFinite(s.x) || !Number.isFinite(s.v)) {
    s.x = clamp(target, minX, maxX);
    s.v = 0;
    return;
  }
  if (s.x < minX) {
    s.x = minX;
    if (s.v < 0) s.v = 0;
  } else if (s.x > maxX) {
    s.x = maxX;
    if (s.v > 0) s.v = 0;
  }
}

function classifyWoundZone(part: BodyPart, hitLocalX: number, hitLocalY: number): WoundZone {
  if (part === 'head') return 'head';
  if (part === 'pelvis') return 'abdomen';
  if (part === 'torso') {
    if (hitLocalY < -0.09) return 'abdomen';
    if (hitLocalX > 0.085) return 'shoulderL';
    if (hitLocalX < -0.085) return 'shoulderR';
    return 'chest';
  }
  if (part === 'upperArmL') return hitLocalY > 0.04 ? 'shoulderL' : 'armL';
  if (part === 'upperArmR') return hitLocalY > 0.04 ? 'shoulderR' : 'armR';
  if (part === 'forearmL') return 'armL';
  if (part === 'forearmR') return 'armR';
  if (part === 'thighL' || part === 'shinL') return 'legL';
  return 'legR';
}

function hashNoise(t: number, seed: number): number {
  const s = Math.sin(t * 17.31 + seed * 91.7);
  return s - Math.floor(s) - 0.5;
}

// Module-scope scratch structs (ZERO allocations inside step or applyHit!)
const _localDir = { x: 0, z: 0 };
const _localR = { x: 0, z: 0 };
const _worldTmp = { x: 0, z: 0 };
const _footBaseL = { x: 0, z: 0 };
const _footBaseR = { x: 0, z: 0 };

export class HitReactionController {
  public readonly seed: number;
  public readonly initialOriginX: number;
  public readonly initialOriginZ: number;
  public rootX: number;
  public rootZ: number;

  // Persistent per-target Ch.10 state
  public staggerLoad = 0;
  public injurySeverity = 0;
  public legIntegrityL = 1.0;
  public legIntegrityR = 1.0;
  public pelvisIntegrity = 1.0;
  public primaryWoundZone: WoundZone = 'none';
  public stanceMode: StanceMode = 'standing';
  public footWorldLX = 0;
  public footWorldLZ = 0;
  public footWorldRX = 0;
  public footWorldRZ = 0;
  public footWorldLY = 0;
  public footWorldRY = 0;

  // Internal stumble stepping state (zero foot ice-skating!)
  private stepActive = false;
  private stepFoot: 'L' | 'R' = 'L';
  private stepTimer = 0;
  private stepDuration = 0.28;
  private stepStartX = 0;
  private stepStartZ = 0;
  private stepTargetX = 0;
  private stepTargetZ = 0;
  private queuedSteps = 0;
  private pendingStepDirX = 0;
  private pendingStepDirZ = 0;
  private pendingStepLen = 0.32;
  private lastStepFoot: 'L' | 'R' = 'R';
  private plantDip = 0;

  // Kneel transition state
  private kneelSide: -1 | 0 | 1 = 0; // +1 = left knee down, -1 = right knee down
  private kneelProgress = 0; // 0..1 smoothed over ~0.42s
  private lastInjuryZone: WoundZone = 'none';
  private guardSide: -1 | 0 | 1 = 0;
  private guardTargetLocalX = 0;
  private guardTargetLocalY = 0.04;
  private guardTargetLocalZ = 0.20;
  private guardHoldTimer = 0;
  private guardActive = 0;
  private collapseOverwhelmCount = 0;
  private hitCount = 0;
  private accumulator = 0;
  private simClock = 0;
  private lastFacingYaw = 0;
  private currentHipX = 0.105;
  private initializedFeet = false;
  private limbImpulseSignL = 0;
  private limbImpulseSignR = 0;
  private kneelFootOffsetForward = 0.24;
  private kneelBackShinZ = -0.36;
  private painNodTimer = 2.8;
  private painNodVal = 0;
  private stunTimer = 0;
  private recentTorqueXZ = 0;

  // Inertialized second-order spring-dampers for compounding rapid hits cleanly!
  private readonly sPelvisShiftX: Spring1D = { x: 0, v: 0 };
  private readonly sPelvisShiftZ: Spring1D = { x: 0, v: 0 };
  private readonly sPelvisDrop: Spring1D = { x: 0, v: 0 };
  private readonly sPelvisPitch: Spring1D = { x: 0, v: 0 };
  private readonly sPelvisRoll: Spring1D = { x: 0, v: 0 };
  private readonly sPelvisYaw: Spring1D = { x: 0, v: 0 };
  private readonly sTorsoPitch: Spring1D = { x: 0, v: 0 };
  private readonly sTorsoRoll: Spring1D = { x: 0, v: 0 };
  private readonly sTorsoYaw: Spring1D = { x: 0, v: 0 };
  private readonly sHeadPitch: Spring1D = { x: 0, v: 0 };
  private readonly sHeadYaw: Spring1D = { x: 0, v: 0 };
  private readonly sHeadRoll: Spring1D = { x: 0, v: 0 };
  private readonly sArmPitchL: Spring1D = { x: 0, v: 0 };
  private readonly sArmPitchR: Spring1D = { x: 0, v: 0 };
  private readonly sArmRollL: Spring1D = { x: 0, v: 0 };
  private readonly sArmRollR: Spring1D = { x: 0, v: 0 };
  private readonly sElbowL: Spring1D = { x: 0, v: 0 };
  private readonly sElbowR: Spring1D = { x: 0, v: 0 };
  private readonly sShoulderHunch: Spring1D = { x: 0, v: 0 };
  private readonly sLegBuckleL: Spring1D = { x: 0, v: 0 };
  private readonly sLegBuckleR: Spring1D = { x: 0, v: 0 };

  public readonly out: HitReactionPoseState = {
    rootX: 0,
    rootZ: 0,
    pelvisShiftLocalX: 0,
    pelvisShiftLocalZ: 0,
    pelvisDropY: 0,
    pelvisPitch: 0,
    pelvisRoll: 0,
    pelvisYaw: 0,
    torsoPitch: 0,
    torsoRoll: 0,
    torsoYaw: 0,
    headPitch: 0,
    headYaw: 0,
    headRoll: 0,
    armPitchL: 0,
    armPitchR: 0,
    armRollL: 0,
    armRollR: 0,
    elbowBendL: 0,
    elbowBendR: 0,
    shoulderHunch: 0,
    breathRateMult: 1.0,
    breathAmpMult: 1.0,
    gazeTrackMult: 1.0,
    tremorX: 0,
    tremorY: 0,
    footWorldLX: 0.105,
    footWorldLY: 0,
    footWorldLZ: 0,
    footWorldRX: -0.105,
    footWorldRY: 0,
    footWorldRZ: 0,
    footPlantedL: true,
    footPlantedR: true,
    kneelBlend: 0,
    kneelSide: 0,
    guardArmSide: 0,
    guardWeight: 0,
    guardLocalTargetX: 0,
    guardLocalTargetY: 0.04,
    guardLocalTargetZ: 0.20,
    capturePointX: 0,
    capturePointZ: 0,
    comWorldX: 0,
    comWorldY: 1.0,
    comWorldZ: 0,
    stanceMode: 'standing',
    primaryWoundZone: 'none',
    staggerLoad: 0,
    injurySeverity: 0,
    legIntegrityL: 1,
    legIntegrityR: 1,
    pelvisIntegrity: 1,
  };

  constructor(originX: number, originZ: number, seed = 1, hipX = 0.105, facingYaw = 0) {
    this.initialOriginX = originX;
    this.initialOriginZ = originZ;
    this.rootX = originX;
    this.rootZ = originZ;
    this.seed = seed;
    this.currentHipX = hipX;
    this.lastFacingYaw = facingYaw;
    this.initFeet(originX, originZ, hipX, facingYaw);
  }

  public initFeet(originX: number, originZ: number, hipX: number, facingYaw: number): void {
    this.currentHipX = hipX;
    this.lastFacingYaw = facingYaw;
    targetLocalToWorldXZ(hipX, 0, facingYaw, _footBaseL);
    targetLocalToWorldXZ(-hipX, 0, facingYaw, _footBaseR);
    this.footWorldLX = originX + _footBaseL.x;
    this.footWorldLZ = originZ + _footBaseL.z;
    this.footWorldRX = originX + _footBaseR.x;
    this.footWorldRZ = originZ + _footBaseR.z;
    this.footWorldLY = 0;
    this.footWorldRY = 0;
    this.out.rootX = originX;
    this.out.rootZ = originZ;
    this.out.footWorldLX = this.footWorldLX;
    this.out.footWorldLZ = this.footWorldLZ;
    this.out.footWorldRX = this.footWorldRX;
    this.out.footWorldRZ = this.footWorldRZ;
    this.out.capturePointX = originX;
    this.out.capturePointZ = originZ;
    this.out.comWorldX = originX;
    this.out.comWorldZ = originZ;
    this.initializedFeet = true;
  }

  public reset(): void {
    this.rootX = this.initialOriginX;
    this.rootZ = this.initialOriginZ;
    this.staggerLoad = 0;
    this.injurySeverity = 0;
    this.legIntegrityL = 1.0;
    this.legIntegrityR = 1.0;
    this.pelvisIntegrity = 1.0;
    this.primaryWoundZone = 'none';
    this.lastInjuryZone = 'none';
    this.stanceMode = 'standing';
    this.stepActive = false;
    this.stepTimer = 0;
    this.queuedSteps = 0;
    this.plantDip = 0;
    this.kneelSide = 0;
    this.kneelProgress = 0;
    this.guardSide = 0;
    this.guardHoldTimer = 0;
    this.guardActive = 0;
    this.collapseOverwhelmCount = 0;
    this.hitCount = 0;
    this.stunTimer = 0;
    this.recentTorqueXZ = 0;
    this.accumulator = 0;
    const springs = [
      this.sPelvisShiftX, this.sPelvisShiftZ, this.sPelvisDrop,
      this.sPelvisPitch, this.sPelvisRoll, this.sPelvisYaw,
      this.sTorsoPitch, this.sTorsoRoll, this.sTorsoYaw,
      this.sHeadPitch, this.sHeadYaw, this.sHeadRoll,
      this.sArmPitchL, this.sArmPitchR, this.sArmRollL, this.sArmRollR,
      this.sElbowL, this.sElbowR, this.sShoulderHunch,
      this.sLegBuckleL, this.sLegBuckleR,
    ];
    for (let i = 0; i < springs.length; i++) {
      springs[i].x = 0;
      springs[i].v = 0;
    }
    this.initFeet(this.initialOriginX, this.initialOriginZ, this.currentHipX, this.lastFacingYaw);
    this.syncOutState();
  }

  private nextRand(override?: number): number {
    if (override !== undefined && Number.isFinite(override)) return clamp(override, 0, 1);
    return Math.random();
  }

  private startStumbleStep(dirX: number, dirZ: number, stepLen: number): void {
    const hLen = Math.hypot(dirX, dirZ);
    if (hLen < 1e-4) return;
    const nx = dirX / hLen;
    const nz = dirZ / hLen;

    // Choose the trailing/same-side foot along impulseXZ so legs never scissor-cross awkwardly!
    worldToTargetLocalXZ(nx, nz, this.lastFacingYaw, _localDir);
    let foot: 'L' | 'R';
    if (this.lastStepFoot === 'L') {
      foot = 'R';
    } else if (this.lastStepFoot === 'R' && this.stepActive) {
      foot = 'L';
    } else {
      foot = _localDir.x >= 0 ? 'L' : 'R';
    }
    // If one leg is injured (but not kneeling yet), prefer stepping with the injured leg for a limp half-step
    if (this.legIntegrityL < 0.85 && this.legIntegrityR >= 0.85 && !this.stepActive) foot = 'L';
    else if (this.legIntegrityR < 0.85 && this.legIntegrityL >= 0.85 && !this.stepActive) foot = 'R';

    const curX = foot === 'L' ? this.footWorldLX : this.footWorldRX;
    const curZ = foot === 'L' ? this.footWorldLZ : this.footWorldRZ;
    const otherX = foot === 'L' ? this.footWorldRX : this.footWorldLX;
    const otherZ = foot === 'L' ? this.footWorldRZ : this.footWorldLZ;

    // Keep lateral hip-width clearance relative to the planted foot so feet never collide/cross!
    const sideSign = foot === 'L' ? 1 : -1;
    targetLocalToWorldXZ(sideSign * this.currentHipX * 1.95, 0, this.lastFacingYaw, _worldTmp);

    const clampedLen = clamp(stepLen, 0.14, 0.56);
    let tx = curX + nx * clampedLen;
    let tz = curZ + nz * clampedLen;

    // Gently nudge sideways toward natural stance corridor if overly crossed
    const desiredX = otherX + _worldTmp.x + nx * clampedLen * 0.55;
    const desiredZ = otherZ + _worldTmp.z + nz * clampedLen * 0.55;
    tx = lerp(tx, desiredX, 0.35);
    tz = lerp(tz, desiredZ, 0.35);

    this.stepActive = true;
    this.stepFoot = foot;
    this.lastStepFoot = foot;
    this.stepTimer = 0;
    this.stepDuration = 0.24 + (clampedLen / 0.42) * 0.08;
    this.stepStartX = curX;
    this.stepStartZ = curZ;
    this.stepTargetX = tx;
    this.stepTargetZ = tz;
    this.stanceMode = 'stepping';
    this.out.capturePointX = tx;
    this.out.capturePointZ = tz;
  }

  private configureWoundGuard(zone: WoundZone, torsoHalfZ = 0.118): void {
    // Outward +0.08 m surface normal clearance guarantees hands NEVER clip inside torso mesh!
    const frontSurfaceZ = torsoHalfZ + CH10_WOUND_GUARD_NORMAL_OFFSET; // ~0.198 m!
    this.guardHoldTimer = 4.2;
    if (zone === 'chest') {
      this.guardSide = this.lastStepFoot === 'L' ? -1 : 1; // free hand presses sternum
      this.guardTargetLocalX = -this.guardSide * 0.03;
      this.guardTargetLocalY = 0.025;
      this.guardTargetLocalZ = frontSurfaceZ + 0.015;
    } else if (zone === 'abdomen') {
      this.guardSide = 1;
      this.guardTargetLocalX = 0.01;
      this.guardTargetLocalY = -0.10;
      this.guardTargetLocalZ = frontSurfaceZ + 0.01;
    } else if (zone === 'shoulderL') {
      this.guardSide = -1; // OPPOSITE right hand guards left shoulder!
      this.guardTargetLocalX = 0.135;
      this.guardTargetLocalY = 0.14;
      this.guardTargetLocalZ = frontSurfaceZ + 0.02;
    } else if (zone === 'shoulderR') {
      this.guardSide = 1; // OPPOSITE left hand guards right shoulder!
      this.guardTargetLocalX = -0.135;
      this.guardTargetLocalY = 0.14;
      this.guardTargetLocalZ = frontSurfaceZ + 0.02;
    } else if (zone === 'armL') {
      this.guardSide = -1;
      this.guardTargetLocalX = 0.18;
      this.guardTargetLocalY = 0.01;
      this.guardTargetLocalZ = frontSurfaceZ + 0.025;
    } else if (zone === 'armR') {
      this.guardSide = 1;
      this.guardTargetLocalX = -0.18;
      this.guardTargetLocalY = 0.01;
      this.guardTargetLocalZ = frontSurfaceZ + 0.025;
    } else {
      return;
    }
    this.out.guardArmSide = this.guardSide;
    this.out.guardLocalTargetX = this.guardTargetLocalX;
    this.out.guardLocalTargetY = this.guardTargetLocalY;
    this.out.guardLocalTargetZ = this.guardTargetLocalZ;
  }

  /**
   * Applies directional impulse & localized anatomical torque (`r × J`) from a Ch.8 projectile hit.
   * Transforms shot direction and lever arm into target-local coordinates (+Z forward, +X left).
   */
  public applyHit(
    input: HitReactionEventInput,
    config: Ch10HitReactionConfig,
    torsoHalfZ = 0.118,
  ): HitReactionEventOutput {
    this.hitCount += 1;
    if (!this.initializedFeet) {
      this.initFeet(this.rootX, this.rootZ, input.hipX, input.facingYaw);
    }
    this.lastFacingYaw = input.facingYaw;
    this.currentHipX = input.hipX;

    const sens = clamp(config.staggerSensitivity, 0.3, 2.0);
    const twistScale = clamp(config.torsoTwistScale, 0.3, 2.0);
    const ke = clamp(input.keRatio, 0.15, 1.0);

    // Random ±15% impulse bias & roll variation (zero robotic identical snaps!)
    const rA = this.nextRand(input.randUnitA);
    const rB = this.nextRand(input.randUnitB);
    const randBias = 0.85 + rA * 0.30; // 0.85..1.15
    const randRollSign = rB * 2 - 1; // -1..+1

    // Normalize ray direction
    const dLen = Math.hypot(input.rayDirX, input.rayDirY, input.rayDirZ) || 1;
    const wdx = input.rayDirX / dLen;
    const wdy = input.rayDirY / dLen;
    const wdz = input.rayDirZ / dLen;

    // Transform shot vector & lever arm into target-local space (+Z forward, +X left)
    worldToTargetLocalXZ(wdx, wdz, input.facingYaw, _localDir);
    const localDx = _localDir.x;
    const localDy = wdy;
    const localDz = _localDir.z;

    const rwx = input.hitWorldX - input.boneWorldX;
    const rwy = input.hitWorldY - input.boneWorldY;
    const rwz = input.hitWorldZ - input.boneWorldZ;
    worldToTargetLocalXZ(rwx, rwz, input.facingYaw, _localR);
    const rx = _localR.x;
    const ry = rwy;
    const rz = _localR.z;

    const zone = input.isNonLethalHead
      ? 'head'
      : classifyWoundZone(input.part, rx, ry);

    // Anatomical torque r × J in target-local coordinates:
    // +tauX pitches +Z DOWN (forward fold), -tauX pitches BACK (hollow chest)
    // +tauY twists +Z toward +X (LEFT), -tauY twists toward -X (RIGHT)
    // +tauZ rolls shoulders counterclockwise around +Z
    const tauX = ry * localDz - rz * localDy;
    const tauY = rz * localDx - rx * localDz;
    const tauZ = rx * localDy - ry * localDx;

    const localized = config.localizedHitPhysics;
    let staggerAdd = 0;
    let injuryAdd = 0;
    let triggeredKneel = false;
    let triggeredStumble = false;
    let horizTorqueBias = 0;

    // Front hit has localDz < 0; back hit has localDz > 0
    const frontSign = localDz <= 0 ? -1 : 1; // -1 = from front pushes torso BACK (-X rot)

    if (zone === 'chest') {
      staggerAdd = (0.34 + 0.14 * rA) * ke * sens;
      injuryAdd = 0.24 * ke;
      if (localized) {
        // Hollow-chest backward buckle + inward protective shoulder curl + clamped chin whip
        this.sTorsoPitch.v += (frontSign * 6.8 + tauX * 6.5) * randBias;
        this.sTorsoYaw.v += clamp(tauY * 14.0 + randRollSign * 1.1, -9, 9) * twistScale;
        this.sTorsoRoll.v += clamp((rx * -12.0 + tauZ * 6.0) + randRollSign * 1.4, -7, 7) * twistScale;
        this.sPelvisShiftZ.v += localDz * 1.15 * ke * randBias;
        this.sPelvisDrop.v -= 0.72 * ke * randBias;
        // Chin whips slightly down/forward on hollow-chest impact (clamped within Fix Ch.2 limits!)
        this.sHeadPitch.v += (localDz <= 0 ? 3.8 : -2.8) * randBias;
        this.sHeadYaw.v += -tauY * 5.0 * twistScale;
        // Subtle asymmetric protective flinch (avoids boxer double-guard; wound-guard IK handles single hand!)
        this.sArmPitchL.v += -1.3 * randBias;
        this.sArmPitchR.v += -0.9 * randBias;
        this.sArmRollL.v += -0.8;
        this.sArmRollR.v += 0.8;
        this.sElbowL.v += 1.6;
        this.sElbowR.v += 1.2;
        this.sShoulderHunch.v += 0.30;
      }
      this.configureWoundGuard('chest', torsoHalfZ);
    } else if (zone === 'shoulderL' || zone === 'shoulderR') {
      const sideSign = zone === 'shoulderL' ? 1 : -1;
      staggerAdd = (0.28 + 0.12 * rA) * ke * sens;
      injuryAdd = 0.19 * ke;
      horizTorqueBias = 0.18;
      if (localized) {
        // Asymmetric rotational torque: hitting RIGHT (-X) from front (-Z) twists RIGHT (-torsoYaw)!
        // Head lags opposite briefly for real ballistic mass inertia!
        const effectiveRx = Math.abs(rx) > 0.06 ? rx : sideSign * 0.18;
        const torqueYaw = (rz * localDx - effectiveRx * localDz);
        const yawDir = Math.abs(torqueYaw) > 0.02 ? torqueYaw : sideSign * (-localDz);
        this.sTorsoYaw.v += Math.sign(yawDir) * (8.4 + Math.abs(yawDir) * 8.0) * ke * twistScale * randBias;
        this.sTorsoPitch.v += frontSign * 4.4 * ke * randBias;
        this.sTorsoRoll.v += -sideSign * 4.6 * ke * randBias;
        this.sPelvisYaw.v += Math.sign(yawDir) * 2.2 * ke * twistScale;
        this.sPelvisShiftZ.v += localDz * 0.85 * ke;
        // Head lags opposite briefly
        this.sHeadYaw.v += -Math.sign(yawDir) * 5.2 * ke;
        this.sHeadPitch.v += 2.1 * randBias;
        if (sideSign === 1) {
          this.sArmPitchL.v += (localDz <= 0 ? 7.8 : -7.8) * ke * randBias;
          this.sArmRollL.v += 4.8 * randBias;
        } else {
          this.sArmPitchR.v += (localDz <= 0 ? 7.8 : -7.8) * ke * randBias;
          this.sArmRollR.v += -4.8 * randBias;
        }
        this.sShoulderHunch.v += 0.28;
      }
      this.configureWoundGuard(zone, torsoHalfZ);
    } else if (zone === 'armL' || zone === 'armR') {
      const sideSign = zone === 'armL' ? 1 : -1;
      staggerAdd = (0.10 + 0.08 * rA) * ke * sens;
      injuryAdd = 0.11 * ke;
      if (localized) {
        // Crisp localized limb whip away from shot vector + 25-35% sympathetic shoulder tug!
        const armSwingSign = localDz <= 0 ? 1 : -1; // front hit swings arm BACK (+pitch)
        if (sideSign === 1) {
          this.sArmPitchL.v += armSwingSign * 13.5 * ke * randBias;
          this.sArmRollL.v += 7.2 * ke * randBias;
          this.sElbowL.v += 3.2 * randBias;
          this.limbImpulseSignL = armSwingSign;
        } else {
          this.sArmPitchR.v += armSwingSign * 13.5 * ke * randBias;
          this.sArmRollR.v += -7.2 * ke * randBias;
          this.sElbowR.v += 3.2 * randBias;
          this.limbImpulseSignR = armSwingSign;
        }
        // Sympathetic 30% shoulder/torso tug
        this.sTorsoYaw.v += sideSign * (localDz <= 0 ? 3.8 : -3.8) * ke * twistScale;
        this.sTorsoRoll.v += -sideSign * 1.9 * ke;
        this.sTorsoPitch.v += frontSign * 1.5 * ke;
      }
      this.configureWoundGuard(zone, torsoHalfZ);
    } else if (zone === 'abdomen') {
      staggerAdd = (0.30 + 0.12 * rA) * ke * sens;
      injuryAdd = 0.23 * ke;
      if (input.part === 'pelvis') {
        this.pelvisIntegrity = Math.max(0, this.pelvisIntegrity - (0.36 + 0.10 * rA) * ke);
      } else {
        this.pelvisIntegrity = Math.max(0, this.pelvisIntegrity - 0.14 * ke);
      }
      if (localized) {
        // Distinct JACKKNIFE FORWARD FOLD: hips slide slightly back, upper torso folds FORWARD/DOWN (+pitch)!
        this.sPelvisShiftZ.v += localDz * 1.45 * ke; // hips slide away from shot
        this.sPelvisDrop.v -= 1.35 * ke * randBias;
        this.sPelvisPitch.v += -2.8 * ke;
        this.sTorsoPitch.v += 8.6 * ke * randBias; // positive X = forward/down fold!
        this.sTorsoYaw.v += (rx * 10.0 + randRollSign * 1.6) * twistScale;
        this.sTorsoRoll.v += randRollSign * 2.1;
        this.sHeadPitch.v += 3.4 * randBias;
        // Both shoulders hunch protectively around gut
        this.sArmPitchL.v += -5.2 * randBias;
        this.sArmPitchR.v += -5.0 * randBias;
        this.sArmRollL.v += -2.5;
        this.sArmRollR.v += 2.5;
        this.sElbowL.v += 6.2;
        this.sElbowR.v += 6.2;
        this.sShoulderHunch.v += 0.34;
      }
      this.configureWoundGuard('abdomen', torsoHalfZ);
    } else if (zone === 'head') {
      // Non-lethal grazing head/neck hit: clamped sharp cervical whip + heavy stagger + stun wobble!
      staggerAdd = 0.50 * ke * sens;
      injuryAdd = 0.34 * ke;
      this.stunTimer = Math.max(this.stunTimer, 0.95);
      if (localized) {
        this.sHeadPitch.v += (localDz <= 0 ? -9.5 : 8.5) * ke * randBias;
        this.sHeadYaw.v += (rx > 0 ? 10.5 : -10.5) * ke * randBias;
        this.sHeadRoll.v += randRollSign * 5.2 * ke;
        this.sTorsoPitch.v += frontSign * 4.5 * ke;
        this.sTorsoYaw.v += randRollSign * 3.0 * twistScale;
        this.sPelvisDrop.v -= 0.9 * ke;
      }
    } else if (zone === 'legL' || zone === 'legR') {
      const isLeft = zone === 'legL';
      const dropAmt = (0.38 + 0.14 * rA) * ke;
      staggerAdd = (0.26 + 0.12 * rA) * ke * sens;
      injuryAdd = 0.22 * ke;

      if (isLeft) {
        this.legIntegrityL = Math.max(0, this.legIntegrityL - dropAmt);
      } else {
        this.legIntegrityR = Math.max(0, this.legIntegrityR - dropAmt);
      }

      const legInt = isLeft ? this.legIntegrityL : this.legIntegrityR;
      const sideSign = isLeft ? 1 : -1;

      if (localized) {
        // Sharp unilateral buckle on THAT specific side only (never symmetric knock-kneed squat!)
        if (isLeft) this.sLegBuckleL.v += 8.2 * ke * randBias;
        else this.sLegBuckleR.v += 8.2 * ke * randBias;
        // Pelvis tilts down on injured side, torso compensates slightly
        this.sPelvisRoll.v += -sideSign * 4.8 * ke;
        this.sPelvisShiftX.v += -sideSign * 0.95 * ke;
        this.sPelvisDrop.v -= 1.25 * ke;
        this.sTorsoRoll.v += sideSign * 3.0 * ke;
        this.sTorsoPitch.v += 2.6 * ke;
        this.sTorsoYaw.v += sideSign * 2.8 * twistScale;
      }

      // Check unilateral disablement -> smooth kneeling transition!
      if (config.unilateralLegKneel && legInt <= CH10_LEG_DISABLE_THRESHOLD && this.kneelSide === 0) {
        this.kneelSide = sideSign;
        this.stanceMode = 'kneeling';
        this.stepActive = false;
        this.queuedSteps = 0;
        triggeredKneel = true;
        onTargetHitReaction(zone, clamp(this.injurySeverity + injuryAdd, 0, 1), false, true);
      }
    }

    this.staggerLoad = clamp(this.staggerLoad + staggerAdd, 0, 1.0);
    this.injurySeverity = clamp(this.injurySeverity + injuryAdd, 0, 1.0);
    this.recentTorqueXZ = Math.max(this.recentTorqueXZ, horizTorqueBias + (Math.abs(tauY) * 0.4));

    if (zone !== 'none') {
      if (this.primaryWoundZone === 'none' || injuryAdd >= 0.16) {
        this.primaryWoundZone = zone;
      }
      this.lastInjuryZone = zone;
    }

    // Structural Collapse Bypass -> atomic Fix Ch.2 convertToDynamic()!
    const bothLegsDisabled =
      this.legIntegrityL <= CH10_LEG_DISABLE_THRESHOLD && this.legIntegrityR <= CH10_LEG_DISABLE_THRESHOLD;
    const pelvisFailed = this.pelvisIntegrity <= CH10_PELVIS_COLLAPSE_THRESHOLD;
    let criticalOverwhelm = false;
    if (this.injurySeverity >= 0.85 && this.stanceMode === 'kneeling' && this.staggerLoad >= 0.96) {
      this.collapseOverwhelmCount += 1;
      if (this.collapseOverwhelmCount >= 2) criticalOverwhelm = true;
    }
    const shouldCollapse = bothLegsDisabled || pelvisFailed || criticalOverwhelm;

    // Trigger Zero-Slide Capture-Point Stumble Step when balance disrupted while standing!
    const horizLen = Math.hypot(wdx, wdz);
    const hdx = horizLen > 1e-4 ? wdx / horizLen : 0;
    const hdz = horizLen > 1e-4 ? wdz / horizLen : -1;

    if (
      !shouldCollapse &&
      config.stumbleStepping &&
      this.kneelSide === 0 &&
      (this.staggerLoad >= 0.30 || this.recentTorqueXZ >= 0.32 || zone === 'legL' || zone === 'legR')
    ) {
      const baseStep = clamp(config.stumbleStepDist, 0.15, 0.60);
      const scaleByStagger = clamp(0.68 + this.staggerLoad * 0.58, 0.70, 1.24);
      const stepLen = clamp(baseStep * scaleByStagger, 0.16, 0.48);

      if (!this.stepActive) {
        this.startStumbleStep(hdx, hdz, stepLen);
        this.queuedSteps = this.staggerLoad >= 0.58 ? 1 : 0;
        this.pendingStepDirX = hdx;
        this.pendingStepDirZ = hdz;
        this.pendingStepLen = stepLen * 0.76;
        triggeredStumble = true;
      } else {
        this.queuedSteps = Math.min(1, this.queuedSteps + 1);
        this.pendingStepDirX = hdx;
        this.pendingStepDirZ = hdz;
        this.pendingStepLen = stepLen * 0.8;
      }
    }

    onTargetHitReaction(zone, this.injurySeverity, triggeredStumble, triggeredKneel);

    // Update immediate out snapshot
    this.syncOutState();
    return {
      zone,
      shouldCollapse,
      triggeredStumble,
      triggeredKneel,
      staggerAdded: staggerAdd,
      injuryAdded: injuryAdd,
    };
  }

  /**
   * Advances hit reaction springs, stumble step parabola, kneel blend & pain posture using fixed 1/120s substeps.
   * Freezes completely when `paused` is true.
   */
  public step(
    rawDt: number,
    timeScale: number,
    paused: boolean,
    facingYaw: number,
    config: Ch10HitReactionConfig,
    comWorldY = 1.0,
  ): HitReactionPoseState {
    if (!this.initializedFeet) {
      this.initFeet(this.rootX, this.rootZ, this.currentHipX, facingYaw);
    }

    // Keep resting feet synced cleanly when Ch.9 auto-faces while healthy/standing
    if (!this.stepActive && this.kneelSide === 0 && Math.abs(facingYaw - this.lastFacingYaw) > 1e-4) {
      const dYaw = facingYaw - this.lastFacingYaw;
      const c = Math.cos(dYaw);
      const s = Math.sin(dYaw);
      const lx = this.footWorldLX - this.rootX;
      const lz = this.footWorldLZ - this.rootZ;
      const rx = this.footWorldRX - this.rootX;
      const rz = this.footWorldRZ - this.rootZ;
      this.footWorldLX = this.rootX + (c * lx + s * lz);
      this.footWorldLZ = this.rootZ + (-s * lx + c * lz);
      this.footWorldRX = this.rootX + (c * rx + s * rz);
      this.footWorldRZ = this.rootZ + (-s * rx + c * rz);
    }
    this.lastFacingYaw = facingYaw;

    if (paused) {
      this.out.comWorldY = comWorldY;
      return this.out;
    }

    const dt = clamp(rawDt, 0, 0.05) * clamp(timeScale, 0, 4.0);
    if (dt <= 0) {
      this.out.comWorldY = comWorldY;
      return this.out;
    }

    this.accumulator += dt;
    let guard = 0;
    while (this.accumulator >= FIXED_STEP_DT && guard < 8) {
      this.stepFixed(FIXED_STEP_DT, config);
      this.accumulator -= FIXED_STEP_DT;
      guard += 1;
    }
    // Drain tiny remainder smoothly if under 1/120s
    if (this.accumulator > 1e-6 && guard === 0) {
      this.stepFixed(this.accumulator, config);
      this.accumulator = 0;
    }

    this.out.comWorldY = comWorldY;
    this.syncOutState();
    return this.out;
  }

  private stepFixed(dt: number, config: Ch10HitReactionConfig): void {
    this.simClock += dt;

    // 1. Decay stagger load (~0.9-1.5s, slower when injured!)
    const decayRate = lerp(1.05, 0.62, this.injurySeverity);
    this.staggerLoad = Math.max(0, this.staggerLoad - dt * decayRate);
    this.recentTorqueXZ = Math.max(0, this.recentTorqueXZ - dt * 1.4);
    if (this.stunTimer > 0) this.stunTimer = Math.max(0, this.stunTimer - dt);

    // 2. Pain posture equilibrium targets (never snaps back to healthy!)
    const pBlend = config.painPostureAndGuard ? clamp(config.painPostureBlend, 0, 1.5) : 0;
    const sev = this.injurySeverity;
    const injuredLeftBias = (this.legIntegrityR < 0.9 ? 1 : 0) - (this.legIntegrityL < 0.9 ? 1 : 0);
    const woundBias =
      this.primaryWoundZone === 'shoulderL' || this.primaryWoundZone === 'armL'
        ? 1
        : this.primaryWoundZone === 'shoulderR' || this.primaryWoundZone === 'armR'
          ? -1
          : injuredLeftBias;

    const eqTorsoPitch = sev * 0.24 * pBlend + (this.lastInjuryZone === 'abdomen' ? sev * 0.14 * pBlend : 0);
    const eqTorsoRoll = woundBias * sev * 0.11 * pBlend;
    const eqPelvisDrop =
      -sev * 0.042 * pBlend +
      (this.kneelSide !== 0 ? -0.40 : 0) +
      this.plantDip;
    const eqPelvisRoll =
      this.kneelSide !== 0
        ? -this.kneelSide * 0.09
        : injuredLeftBias * (1 - Math.min(this.legIntegrityL, this.legIntegrityR)) * 0.14;
    const eqPelvisPitch = this.kneelSide !== 0 ? 0.06 : sev * 0.05 * pBlend;
    const eqShoulderHunch = sev * 0.006 * pBlend;

    // Critical nodding head (jerks weakly back up to keep watching you!)
    let nodOffset = 0;
    if (sev >= 0.52 && pBlend > 0.05) {
      this.painNodTimer -= dt;
      if (this.painNodTimer <= 0) {
        this.painNodTimer = 2.1 + Math.random() * 1.8;
        this.painNodVal = 0.22;
      }
      this.painNodVal *= Math.exp(-3.6 * dt);
      nodOffset = this.painNodVal * clamp((sev - 0.45) * 2.0, 0, 1) * pBlend;
    }

    const stunWobble = this.stunTimer > 0 ? Math.sin(this.simClock * 11.0) * 0.09 * Math.min(1, this.stunTimer) : 0;

    // 3. Stumble stepping parabolic swing arc (zero foot ice-skating!)
    if (this.stepActive) {
      this.stepTimer += dt;
      const t = clamp(this.stepTimer / Math.max(0.12, this.stepDuration), 0, 1);
      const ease = t * t * (3 - 2 * t);
      const sx = lerp(this.stepStartX, this.stepTargetX, ease);
      const sz = lerp(this.stepStartZ, this.stepTargetZ, ease);
      const sy = Math.sin(t * Math.PI) * 0.11;

      if (this.stepFoot === 'L') {
        this.footWorldLX = sx;
        this.footWorldLZ = sz;
        this.footWorldLY = sy;
        this.footWorldRY = 0; // planted strictly at y=0!
      } else {
        this.footWorldRX = sx;
        this.footWorldRZ = sz;
        this.footWorldRY = sy;
        this.footWorldLY = 0; // planted strictly at y=0!
      }

      if (t >= 1) {
        this.stepActive = false;
        this.footWorldLY = 0;
        this.footWorldRY = 0;
        this.plantDip = -0.044; // crisp heavy knee-cushion dip on foot plant!
        if (this.queuedSteps > 0 && this.kneelSide === 0 && this.staggerLoad > 0.18) {
          this.queuedSteps -= 1;
          this.startStumbleStep(this.pendingStepDirX, this.pendingStepDirZ, this.pendingStepLen);
        } else {
          this.stanceMode = this.kneelSide !== 0 ? 'kneeling' : 'standing';
        }
      }
    } else {
      this.footWorldLY = 0;
      this.footWorldRY = 0;
    }

    // Plant cushion dip recovery
    this.plantDip *= Math.exp(-11.0 * dt);

    // 4. Smooth kneel transition (~0.42 s)
    if (this.kneelSide !== 0) {
      this.kneelProgress = Math.min(1, this.kneelProgress + dt / 0.42);
      this.stanceMode = 'kneeling';
      // Position disabled foot backward along ground & healthy foot flat forward
      const s = this.kneelSide; // +1 = left injured kneeling, -1 = right injured kneeling
      targetLocalToWorldXZ(s * this.currentHipX, this.kneelBackShinZ, this.lastFacingYaw, _footBaseL);
      targetLocalToWorldXZ(-s * this.currentHipX, this.kneelFootOffsetForward, this.lastFacingYaw, _footBaseR);
      const blendRate = Math.min(1, dt * 8.0);
      if (s === 1) {
        this.footWorldLX = lerp(this.footWorldLX, this.rootX + _footBaseL.x, blendRate);
        this.footWorldLZ = lerp(this.footWorldLZ, this.rootZ + _footBaseL.z, blendRate);
        this.footWorldRX = lerp(this.footWorldRX, this.rootX + _footBaseR.x, blendRate);
        this.footWorldRZ = lerp(this.footWorldRZ, this.rootZ + _footBaseR.z, blendRate);
        this.footWorldLY = lerp(this.footWorldLY, CH10_KNEE_REST_Y, blendRate);
        this.footWorldRY = 0;
      } else {
        this.footWorldRX = lerp(this.footWorldRX, this.rootX + _footBaseL.x, blendRate);
        this.footWorldRZ = lerp(this.footWorldRZ, this.rootZ + _footBaseL.z, blendRate);
        this.footWorldLX = lerp(this.footWorldLX, this.rootX + _footBaseR.x, blendRate);
        this.footWorldLZ = lerp(this.footWorldLZ, this.rootZ + _footBaseR.z, blendRate);
        this.footWorldRY = lerp(this.footWorldRY, CH10_KNEE_REST_Y, blendRate);
        this.footWorldLY = 0;
      }
    } else {
      // Smoothly move rootXZ toward the support midpoint of both boots (zero sliding planted feet!)
      const midX = (this.footWorldLX + this.footWorldRX) * 0.5;
      const midZ = (this.footWorldLZ + this.footWorldRZ) * 0.5;
      const followRate = this.stepActive ? Math.min(1, dt * 11.5) : Math.min(1, dt * 5.0);
      this.rootX = lerp(this.rootX, midX, followRate);
      this.rootZ = lerp(this.rootZ, midZ, followRate);
    }

    // 5. Outward wound-guard blend
    if (config.painPostureAndGuard && this.guardSide !== 0 && this.guardHoldTimer > 0) {
      this.guardHoldTimer = Math.max(0, this.guardHoldTimer - dt);
      const wantGuard = this.injurySeverity > 0.10 ? 1.0 : 0.7;
      this.guardActive = lerp(this.guardActive, wantGuard, Math.min(1, dt * 6.5));
    } else {
      // Keep mild protective guard if critically injured!
      const keepGuard = config.painPostureAndGuard && this.injurySeverity >= 0.45 && this.guardSide !== 0 ? 0.65 : 0;
      this.guardActive = lerp(this.guardActive, keepGuard, Math.min(1, dt * 3.0));
    }

    // 6. Step inertialized spring-dampers with anatomical clamps
    stepSpringClamped(this.sPelvisShiftX, 0, 56, 10.5, dt, -0.14, 0.14);
    stepSpringClamped(this.sPelvisShiftZ, 0, 54, 10.0, dt, -0.18, 0.18);
    stepSpringClamped(this.sPelvisDrop, eqPelvisDrop, 46, 9.2, dt, -0.58, 0.06);
    stepSpringClamped(this.sPelvisPitch, eqPelvisPitch, 52, 9.8, dt, -0.32, 0.35);
    stepSpringClamped(this.sPelvisRoll, eqPelvisRoll, 52, 9.8, dt, -0.32, 0.32);
    stepSpringClamped(this.sPelvisYaw, 0, 56, 10.2, dt, -0.45, 0.45);

    stepSpringClamped(this.sTorsoPitch, eqTorsoPitch, 68, 10.4, dt, -0.48, 0.72);
    stepSpringClamped(this.sTorsoRoll, eqTorsoRoll + stunWobble, 64, 10.2, dt, -0.46, 0.46);
    stepSpringClamped(this.sTorsoYaw, 0, 62, 9.8, dt, -0.68, 0.68);

    // Strictly clamped cervical springs (Fix Ch.2 anti-sinking!)
    stepSpringClamped(
      this.sHeadPitch,
      clamp(nodOffset + sev * 0.08 * pBlend, CH10_HEAD_PITCH_MIN, CH10_HEAD_PITCH_MAX),
      84,
      12.2,
      dt,
      CH10_HEAD_PITCH_MIN,
      CH10_HEAD_PITCH_MAX,
    );
    stepSpringClamped(this.sHeadYaw, stunWobble * 1.4, 78, 11.4, dt, -CH10_HEAD_YAW_MAX, CH10_HEAD_YAW_MAX);
    stepSpringClamped(this.sHeadRoll, -eqTorsoRoll * 0.45, 76, 11.4, dt, -CH10_HEAD_ROLL_MAX, CH10_HEAD_ROLL_MAX);

    const eqArmDropL = sev * 0.04 * pBlend + (this.primaryWoundZone === 'armL' ? 0.12 : 0);
    const eqArmDropR = sev * 0.04 * pBlend + (this.primaryWoundZone === 'armR' ? 0.12 : 0);
    stepSpringClamped(this.sArmPitchL, -eqArmDropL, 54, 8.8, dt, -1.25, 0.95);
    stepSpringClamped(this.sArmPitchR, -eqArmDropR, 54, 8.8, dt, -1.25, 0.95);
    stepSpringClamped(this.sArmRollL, 0, 54, 8.8, dt, -0.45, 0.95);
    stepSpringClamped(this.sArmRollR, 0, 54, 8.8, dt, -0.95, 0.45);
    stepSpringClamped(this.sElbowL, sev * 0.10 * pBlend, 58, 9.4, dt, -0.15, 1.35);
    stepSpringClamped(this.sElbowR, sev * 0.10 * pBlend, 58, 9.4, dt, -0.15, 1.35);
    stepSpringClamped(this.sShoulderHunch, eqShoulderHunch, 56, 9.6, dt, -0.006, 0.014);

    // Unilateral leg buckle target (when hit once, drops that knee 25°–40° ~ 0.48–0.65 rad!)
    const eqBuckleL =
      this.legIntegrityL < 0.99 && this.kneelSide === 0
        ? clamp((1 - this.legIntegrityL) * 0.78, 0.22, 0.68)
        : 0;
    const eqBuckleR =
      this.legIntegrityR < 0.99 && this.kneelSide === 0
        ? clamp((1 - this.legIntegrityR) * 0.78, 0.22, 0.68)
        : 0;
    stepSpringClamped(this.sLegBuckleL, eqBuckleL, 48, 8.6, dt, 0, 0.95);
    stepSpringClamped(this.sLegBuckleR, eqBuckleR, 48, 8.6, dt, 0, 0.95);

    // Suppress unused field warnings
    void this.hitCount;
    void this.limbImpulseSignL;
    void this.limbImpulseSignR;
    void DEG2RAD;
  }

  private syncOutState(): void {
    const o = this.out;
    const sev = this.injurySeverity;
    const tremorMag = sev > 0.20 ? (sev - 0.18) * 0.022 : 0;

    o.rootX = this.rootX;
    o.rootZ = this.rootZ;
    o.pelvisShiftLocalX = this.sPelvisShiftX.x;
    o.pelvisShiftLocalZ = this.sPelvisShiftZ.x;
    o.pelvisDropY = this.sPelvisDrop.x;
    o.pelvisPitch = this.sPelvisPitch.x;
    o.pelvisRoll = this.sPelvisRoll.x;
    o.pelvisYaw = this.sPelvisYaw.x;
    o.torsoPitch = this.sTorsoPitch.x;
    o.torsoRoll = this.sTorsoRoll.x;
    o.torsoYaw = this.sTorsoYaw.x;
    o.headPitch = this.sHeadPitch.x;
    o.headYaw = this.sHeadYaw.x;
    o.headRoll = this.sHeadRoll.x;
    o.armPitchL = this.sArmPitchL.x;
    o.armPitchR = this.sArmPitchR.x;
    o.armRollL = this.sArmRollL.x;
    o.armRollR = this.sArmRollR.x;
    o.elbowBendL = this.sElbowL.x;
    o.elbowBendR = this.sElbowR.x;
    o.shoulderHunch = this.sShoulderHunch.x;

    // Ragged accelerated breathing & weaker head tracking as injurySeverity rises!
    o.breathRateMult = 1.0 + sev * 0.72; // +60%+ ragged rate at critical injury
    o.breathAmpMult = 1.0 + sev * 0.58;
    o.gazeTrackMult = clamp(1.0 - sev * 0.52, 0.42, 1.0);
    o.tremorX = hashNoise(this.simClock * 0.9, this.seed) * tremorMag;
    o.tremorY = hashNoise(this.simClock * 1.15, this.seed + 3.1) * tremorMag;

    o.footWorldLX = this.footWorldLX;
    o.footWorldLY = this.footWorldLY;
    o.footWorldLZ = this.footWorldLZ;
    o.footWorldRX = this.footWorldRX;
    o.footWorldRY = this.footWorldRY;
    o.footWorldRZ = this.footWorldRZ;
    o.footPlantedL = this.kneelSide === 1 ? false : !(this.stepActive && this.stepFoot === 'L');
    o.footPlantedR = this.kneelSide === -1 ? false : !(this.stepActive && this.stepFoot === 'R');

    o.kneelBlend = this.kneelProgress;
    o.kneelSide = this.kneelSide;
    o.guardArmSide = this.guardSide;
    o.guardWeight = this.guardActive;

    // Compute world CoM estimate (for debug visualization & balance checks)
    o.comWorldX = this.rootX + this.sPelvisShiftX.x * Math.cos(this.lastFacingYaw) + this.sPelvisShiftZ.x * Math.sin(this.lastFacingYaw);
    o.comWorldZ = this.rootZ - this.sPelvisShiftX.x * Math.sin(this.lastFacingYaw) + this.sPelvisShiftZ.x * Math.cos(this.lastFacingYaw);
    if (!this.stepActive && this.kneelSide === 0) {
      o.capturePointX = (this.footWorldLX + this.footWorldRX) * 0.5;
      o.capturePointZ = (this.footWorldLZ + this.footWorldRZ) * 0.5;
    }

    o.stanceMode = this.stanceMode;
    o.primaryWoundZone = this.primaryWoundZone;
    o.staggerLoad = this.staggerLoad;
    o.injurySeverity = this.injurySeverity;
    o.legIntegrityL = this.legIntegrityL;
    o.legIntegrityR = this.legIntegrityR;
    o.pelvisIntegrity = this.pelvisIntegrity;
  }

  /**
   * Returns current unilateral buckle angle (radians) for left/right leg (used when blending standing/buckling).
   */
  public getLegBuckleRad(side: 'L' | 'R'): number {
    return side === 'L' ? this.sLegBuckleL.x : this.sLegBuckleR.x;
  }

  public getTelemetry(): Ch10Telemetry {
    return {
      staggerLoad: this.staggerLoad,
      injurySeverity: this.injurySeverity,
      legIntegrityL: this.legIntegrityL,
      legIntegrityR: this.legIntegrityR,
      pelvisIntegrity: this.pelvisIntegrity,
      stanceMode: this.stanceMode,
      primaryWoundZone: this.primaryWoundZone,
    };
  }
}
