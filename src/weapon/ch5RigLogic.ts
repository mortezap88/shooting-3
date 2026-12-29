/**
 * Chapter 5: Pure math, kinematics, hand-pose presets, reload/press-check state machine,
 * and 5-posture damped carry blender.
 * Zero Three.js / DOM dependencies so `node:test` runs cleanly in milliseconds.
 */

import type { WeaponFoleyPhaseEvent } from '../audio/weaponFoleyMath';

export type WeaponActionState = 'none' | 'reload_tactical' | 'reload_empty' | 'press_check' | 'mag_check';
export type MagWitnessLevel = 0 | 1 | 2 | 3 | 4;
export type SupportHandPoseId = 'GripHandguard' | 'GrabMag' | 'PinchHandle' | 'SlapOpen';
export type CarryPostureId = 'neutral_alert' | 'active_ready' | 'sprint_low_ready' | 'lean_cant' | 'crouch_tuck';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Mat3Basis {
  // Columns: right (X), up (Y), forward (Z) — strictly orthonormal right-handed basis
  rx: number; ry: number; rz: number;
  ux: number; uy: number; uz: number;
  fx: number; fy: number; fz: number;
}

export interface TwoBoneIKResult {
  shoulder: Vec3;
  elbow: Vec3;
  wrist: Vec3;
  upperBasis: Mat3Basis;
  foreBasis: Mat3Basis;
  clampedDist: number;
  rawDist: number;
  protractionOffset: number;
  valid: boolean;
}

export interface Ch5RigConfig {
  showArms: boolean;
  showGizmos: boolean;
  shoulderWidthScale: number; // 0.7..1.4, default 1.0 (±0.22 m)
  carryOffsetScale: number; // 0.6..1.4, default 1.0
  sprintCantScale: number; // 0.0..2.0, default 1.0
  physFumbleScale: number; // 0.0..2.0, default 1.0
  gloveSleeveLift: number; // 0.5..2.0, default 1.0 (Fix Ch.3)
  floorBounceFill: number; // 0.0..2.0, default 0.80 (Fix Ch.3 permanent HemisphereLight)
  reloadHeightLiftY: number; // 0.00..0.12 m, default 0.065 (Fix Ch.3)
  reloadCenterShiftX: number; // 0.00..0.10 m, default 0.055 (Fix Ch.3)
  hkSlapPunchScale: number; // 0.4..2.0, default 1.0 (Fix Ch.3)
}

export const DEFAULT_CH5_RIG_CONFIG: Ch5RigConfig = {
  showArms: true,
  showGizmos: false,
  shoulderWidthScale: 1.0,
  carryOffsetScale: 1.0,
  sprintCantScale: 1.0,
  physFumbleScale: 1.0,
  gloveSleeveLift: 1.0,
  floorBounceFill: 0.80,
  reloadHeightLiftY: 0.065,
  reloadCenterShiftX: 0.055,
  hkSlapPunchScale: 1.0,
};

export const ARM_UPPER_LEN = 0.28; // m
export const ARM_FORE_LEN = 0.26; // m
export const MAX_DROPPED_MAGS = 8;

// Base shoulder anchors in ViewmodelRoot (camera-local) coordinates
export const RIGHT_SHOULDER_BASE: Readonly<Vec3> = { x: 0.22, y: -0.22, z: 0.16 };
export const LEFT_SHOULDER_BASE: Readonly<Vec3> = { x: -0.22, y: -0.22, z: 0.16 };
export const RIGHT_ELBOW_POLE: Readonly<Vec3> = { x: 0.65, y: -0.80, z: 0.25 };
export const LEFT_ELBOW_POLE: Readonly<Vec3> = { x: -0.65, y: -0.80, z: 0.25 };

// Action durations (seconds) — Fix Ch.3 snappy framing pacing
export const TACTICAL_RELOAD_DURATION = 1.95;
export const EMPTY_RELOAD_DURATION = 2.65;
export const PRESS_CHECK_DURATION = 1.38;
export const MAG_CHECK_DURATION = 1.48;

/**
 * Diegetic magazine witness-window fill tier (Chapter 17):
 * 0 = Empty (0)
 * 1 = Low (1–5)
 * 2 = Half (6–15)
 * 3 = Mostly Full (16–24)
 * 4 = Full (25–30)
 */
export function computeMagWitnessLevel(ammo: number, maxAmmo = 30): MagWitnessLevel {
  if (!Number.isFinite(ammo) || ammo <= 0) return 0;
  const safeMax = Math.max(1, Number.isFinite(maxAmmo) ? maxAmmo : 30);
  const scaled = safeMax === 30 ? ammo : (ammo / safeMax) * 30;
  if (scaled <= 5) return 1;
  if (scaled <= 15) return 2;
  if (scaled <= 24) return 3;
  return 4;
}

// Mirror-correct local hand convention:
// Wrist at (0,0,0), fingers point forward along -Z, palm faces -Y,
// curling inward bends around local X (rotation.x < 0).
export const HAND_DIMENSIONS = {
  palmWidth: 0.082,
  palmThickness: 0.026,
  palmLength: 0.085,
  fingerGap: 0.002,
} as const;

export function getThumbSideSign(hand: 'right' | 'left'): -1 | 1 {
  // Right hand: thumb on -X (medial/inner), pinky on +X (outer)
  // Left hand (TRUE MIRROR): thumb on +X (medial/inner), pinky on -X (outer)
  return hand === 'right' ? -1 : 1;
}

export function clamp(v: number, lo: number, hi: number): number {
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

function v3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function v3AddScaled(a: Vec3, b: Vec3, s: number): Vec3 {
  return { x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s };
}

function v3Len(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

function v3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function v3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function v3Normalize(a: Vec3, fallback: Vec3 = { x: 0, y: 0, z: -1 }): Vec3 {
  const l = v3Len(a);
  if (!Number.isFinite(l) || l < 1e-6) return { ...fallback };
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

/** Evaluates a quadratic Bezier waypoint curve P0 -> P1 -> P2 for t in [0,1]. */
export function evalQuadBezier(p0: Vec3, p1: Vec3, p2: Vec3, tRaw: number): Vec3 {
  const t = clamp(tRaw, 0, 1);
  const inv = 1 - t;
  return {
    x: inv * inv * p0.x + 2 * inv * t * p1.x + t * t * p2.x,
    y: inv * inv * p0.y + 2 * inv * t * p1.y + t * t * p2.y,
    z: inv * inv * p0.z + 2 * inv * t * p1.z + t * t * p2.z,
  };
}

/** Evaluates a cubic Bezier clearance arc P0 -> P1 -> P2 -> P3 for t in [0,1]. */
export function evalCubicBezier(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, tRaw: number): Vec3 {
  const t = clamp(tRaw, 0, 1);
  const u = 1 - t;
  const u2 = u * u;
  const u3 = u2 * u;
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: u3 * p0.x + 3 * u2 * t * p1.x + 3 * u * t2 * p2.x + t3 * p3.x,
    y: u3 * p0.y + 3 * u2 * t * p1.y + 3 * u * t2 * p2.y + t3 * p3.y,
    z: u3 * p0.z + 3 * u2 * t * p1.z + 3 * u * t2 * p2.z + t3 * p3.z,
  };
}

/**
 * Builds an explicit right-handed orthonormal basis where:
 * - local +Y aligns with segment direction `segDir` (from joint toward child joint)
 * - local +X aligns with `bendNormal` (perpendicular to bend plane -> zero pretzel flips!)
 * - local +Z = X cross Y
 */
function buildSegmentBasis(segDir: Vec3, bendNormal: Vec3): Mat3Basis {
  const y = v3Normalize(segDir, { x: 0, y: 0, z: -1 });
  let x = v3Sub(bendNormal, {
    x: y.x * v3Dot(bendNormal, y),
    y: y.y * v3Dot(bendNormal, y),
    z: y.z * v3Dot(bendNormal, y),
  });
  if (v3Len(x) < 1e-4) {
    const ref: Vec3 = Math.abs(y.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    x = v3Cross(ref, y);
  }
  x = v3Normalize(x, { x: 1, y: 0, z: 0 });
  const z = v3Normalize(v3Cross(x, y), { x: 0, y: 0, z: 1 });
  return {
    rx: x.x, ry: x.y, rz: x.z,
    ux: y.x, uy: y.y, uz: y.z,
    fx: z.x, fy: z.y, fz: z.z,
  };
}

/**
 * Crash-proof analytical 2-bone IK solver with explicit bend-plane orthonormal basis.
 * - Strictly clamps `d` inside `[|L1 - L2| + 0.005, (L1 + L2) - 0.005]` before law-of-cosines -> ZERO NaN!
 * - Optional `allowScapulaProtraction` shifts the shoulder joint gently forward along the reach ray
 *   when reaching far-forward handguard sockets so the wrist stays 100% locked onto the weapon while
 *   the shoulder sleeve continues back into the off-screen body frame.
 */
export function solveTwoBoneIK(
  baseShoulder: Vec3,
  targetWrist: Vec3,
  poleHint: Vec3,
  L1 = ARM_UPPER_LEN,
  L2 = ARM_FORE_LEN,
  maxProtraction = 0.0,
): TwoBoneIKResult {
  const safeL1 = Math.max(0.05, Number.isFinite(L1) ? L1 : ARM_UPPER_LEN);
  const safeL2 = Math.max(0.05, Number.isFinite(L2) ? L2 : ARM_FORE_LEN);
  const minReach = Math.abs(safeL1 - safeL2) + 0.005;
  const maxReach = safeL1 + safeL2 - 0.005;

  const safeShoulder: Vec3 = {
    x: Number.isFinite(baseShoulder.x) ? baseShoulder.x : 0,
    y: Number.isFinite(baseShoulder.y) ? baseShoulder.y : -0.22,
    z: Number.isFinite(baseShoulder.z) ? baseShoulder.z : 0.16,
  };
  const safeTarget: Vec3 = {
    x: Number.isFinite(targetWrist.x) ? targetWrist.x : safeShoulder.x,
    y: Number.isFinite(targetWrist.y) ? targetWrist.y : safeShoulder.y,
    z: Number.isFinite(targetWrist.z) ? targetWrist.z : safeShoulder.z - 0.35,
  };

  let toTarget = v3Sub(safeTarget, safeShoulder);
  const rawDist = v3Len(toTarget);
  let dir = v3Normalize(toTarget, { x: 0, y: -0.2, z: -0.98 });

  // Anatomical scapular protraction: slide shoulder forward along reach axis ONLY if target exceeds maxReach
  let protractionOffset = 0;
  let shoulder = { ...safeShoulder };
  if (maxProtraction > 0 && rawDist > maxReach - 0.025) {
    const desiredShift = rawDist - (maxReach - 0.025);
    protractionOffset = clamp(desiredShift, 0, maxProtraction);
    shoulder = v3AddScaled(safeShoulder, dir, protractionOffset);
    toTarget = v3Sub(safeTarget, shoulder);
    dir = v3Normalize(toTarget, dir);
  }

  const adjDist = v3Len(toTarget);
  const d = clamp(adjDist, minReach, maxReach);

  // Law of cosines with strict [-1, 1] clamp before acos
  const cosAngle = clamp(
    (safeL1 * safeL1 + d * d - safeL2 * safeL2) / (2 * safeL1 * d),
    -1,
    1,
  );
  const sinAngle = Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle));

  // Explicit orthonormal bend-plane normal = normalize(cross(toTarget, poleVec))
  const safePole = v3Normalize(poleHint, { x: safeShoulder.x >= 0 ? 0.65 : -0.65, y: -0.8, z: 0.25 });
  let bendNormal = v3Cross(dir, safePole);
  if (v3Len(bendNormal) < 1e-4) {
    // Co-linear fallback: pick stable orthogonal axis biased downward/outward
    bendNormal = v3Cross(dir, { x: 0, y: 0, z: 1 });
    if (v3Len(bendNormal) < 1e-4) {
      bendNormal = { x: 0, y: 1, z: 0 };
    }
  }
  bendNormal = v3Normalize(bendNormal, { x: 0, y: 0, z: 1 });

  // Bend direction lies inside the bend plane, oriented toward the pole hint!
  let bendDir = v3Cross(bendNormal, dir);
  bendDir = v3Normalize(bendDir, safePole);
  if (v3Dot(bendDir, safePole) < 0) {
    bendDir = { x: -bendDir.x, y: -bendDir.y, z: -bendDir.z };
    bendNormal = { x: -bendNormal.x, y: -bendNormal.y, z: -bendNormal.z };
  }

  const elbow: Vec3 = {
    x: shoulder.x + dir.x * (safeL1 * cosAngle) + bendDir.x * (safeL1 * sinAngle),
    y: shoulder.y + dir.y * (safeL1 * cosAngle) + bendDir.y * (safeL1 * sinAngle),
    z: shoulder.z + dir.z * (safeL1 * cosAngle) + bendDir.z * (safeL1 * sinAngle),
  };

  // Clamped wrist (matches target exactly when adjDist <= maxReach!)
  const wrist: Vec3 = {
    x: shoulder.x + dir.x * d,
    y: shoulder.y + dir.y * d,
    z: shoulder.z + dir.z * d,
  };

  const upperDir = v3Normalize(v3Sub(elbow, shoulder), dir);
  const foreDir = v3Normalize(v3Sub(wrist, elbow), dir);

  const upperBasis = buildSegmentBasis(upperDir, bendNormal);
  const foreBasis = buildSegmentBasis(foreDir, bendNormal);

  const valid =
    Number.isFinite(elbow.x) &&
    Number.isFinite(elbow.y) &&
    Number.isFinite(elbow.z) &&
    Number.isFinite(wrist.x) &&
    Number.isFinite(wrist.y) &&
    Number.isFinite(wrist.z) &&
    Number.isFinite(upperBasis.rx) &&
    Number.isFinite(foreBasis.rx);

  return {
    shoulder,
    elbow,
    wrist,
    upperBasis,
    foreBasis,
    clampedDist: d,
    rawDist,
    protractionOffset,
    valid,
  };
}

// =============================================================================
// Hand Finger Curl Presets (rotation.x < 0 curls inward!)
// =============================================================================

export interface FingerCurl {
  proximal: number; // rad (<= 0 curls inward)
  middle: number;
  distal: number;
  splayZ: number; // slight lateral splay
}

export interface ThumbCurl {
  baseX: number;
  baseY: number;
  distalX: number;
}

export interface HandPose {
  index: FingerCurl;
  middle: FingerCurl;
  ring: FingerCurl;
  pinky: FingerCurl;
  thumb: ThumbCurl;
}

export function lerpFingerCurl(a: FingerCurl, b: FingerCurl, t: number): FingerCurl {
  return {
    proximal: lerp(a.proximal, b.proximal, t),
    middle: lerp(a.middle, b.middle, t),
    distal: lerp(a.distal, b.distal, t),
    splayZ: lerp(a.splayZ, b.splayZ, t),
  };
}

export function lerpHandPose(a: HandPose, b: HandPose, tRaw: number): HandPose {
  const t = clamp(tRaw, 0, 1);
  return {
    index: lerpFingerCurl(a.index, b.index, t),
    middle: lerpFingerCurl(a.middle, b.middle, t),
    ring: lerpFingerCurl(a.ring, b.ring, t),
    pinky: lerpFingerCurl(a.pinky, b.pinky, t),
    thumb: {
      baseX: lerp(a.thumb.baseX, b.thumb.baseX, t),
      baseY: lerp(a.thumb.baseY, b.thumb.baseY, t),
      distalX: lerp(a.thumb.distalX, b.thumb.distalX, t),
    },
  };
}

// Right-hand pistol grip preset (trigger finger controlled dynamically!)
export const RIGHT_GRIP_BASE: HandPose = {
  index: { proximal: -0.05, middle: -0.06, distal: -0.05, splayZ: 0.04 }, // SAFE straight index!
  middle: { proximal: -1.18, middle: -1.10, distal: -0.68, splayZ: 0.0 },
  ring: { proximal: -1.25, middle: -1.18, distal: -0.74, splayZ: -0.02 },
  pinky: { proximal: -1.32, middle: -1.22, distal: -0.78, splayZ: -0.05 },
  thumb: { baseX: -0.45, baseY: -0.58, distalX: -0.42 },
};

// Support (left) hand pose presets
export const SUPPORT_HAND_POSES: Record<SupportHandPoseId, HandPose> = {
  GripHandguard: {
    index: { proximal: -0.78, middle: -0.92, distal: -0.58, splayZ: -0.03 },
    middle: { proximal: -0.88, middle: -0.98, distal: -0.64, splayZ: 0.0 },
    ring: { proximal: -0.94, middle: -1.02, distal: -0.68, splayZ: 0.02 },
    pinky: { proximal: -1.00, middle: -1.06, distal: -0.70, splayZ: 0.05 },
    thumb: { baseX: -0.18, baseY: 0.22, distalX: -0.14 }, // thumb forward along left rib
  },
  GrabMag: {
    index: { proximal: -1.02, middle: -1.08, distal: -0.72, splayZ: -0.02 },
    middle: { proximal: -1.10, middle: -1.14, distal: -0.76, splayZ: 0.0 },
    ring: { proximal: -1.14, middle: -1.16, distal: -0.78, splayZ: 0.02 },
    pinky: { proximal: -1.16, middle: -1.12, distal: -0.74, splayZ: 0.04 },
    thumb: { baseX: -0.68, baseY: 0.62, distalX: -0.52 },
  },
  PinchHandle: {
    index: { proximal: -1.06, middle: -1.28, distal: -0.82, splayZ: -0.06 },
    middle: { proximal: -0.96, middle: -1.18, distal: -0.74, splayZ: 0.02 },
    ring: { proximal: -0.52, middle: -0.58, distal: -0.40, splayZ: 0.06 },
    pinky: { proximal: -0.42, middle: -0.46, distal: -0.32, splayZ: 0.09 },
    thumb: { baseX: -0.54, baseY: 0.45, distalX: -0.40 },
  },
  SlapOpen: {
    index: { proximal: -0.06, middle: -0.04, distal: -0.03, splayZ: -0.04 },
    middle: { proximal: -0.04, middle: -0.03, distal: -0.02, splayZ: 0.0 },
    ring: { proximal: -0.05, middle: -0.04, distal: -0.02, splayZ: 0.03 },
    pinky: { proximal: -0.08, middle: -0.06, distal: -0.04, splayZ: 0.07 },
    thumb: { baseX: -0.10, baseY: 0.35, distalX: -0.08 },
  },
};

/**
 * Computes right index finger curl:
 * - `triggerReadyBlend = 0`: SAFE straight & flat along receiver frame outside trigger guard
 * - `triggerReadyBlend = 1`: curled cleanly inside trigger guard onto TriggerMesh
 * - `triggerPull = 0..1`: pulls backward in lockstep with TriggerMesh rotation!
 */
export function computeRightIndexFinger(triggerReadyBlend: number, triggerPull: number): FingerCurl {
  const ready = clamp(triggerReadyBlend, 0, 1);
  const pull = clamp(triggerPull, 0, 1);
  const onGuard: FingerCurl = {
    proximal: -0.58 - pull * 0.42,
    middle: -0.72 - pull * 0.44,
    distal: -0.36 - pull * 0.32,
    splayZ: 0.0,
  };
  return lerpFingerCurl(RIGHT_GRIP_BASE.index, onGuard, ready);
}

// =============================================================================
// Chapter 5 Carry Posture Blender (5 Smooth Damped Postures)
// =============================================================================

export interface CarryPose {
  posX: number;
  posY: number;
  posZ: number;
  rotX: number; // pitch (+up, -down)
  rotY: number; // yaw (+left, -right)
  rotZ: number; // roll (+CCW/left-cant, -CW/right-cant)
}

export interface PostureInputs {
  sprintFactor: number; // 0..1 from Ch.4
  crouchFactor: number; // 0..1 from Ch.4
  leanValue: number; // -1..+1 from Ch.4
  isAiming: boolean;
  adsBlend: number; // 0..1
  timeSinceFireOrAim: number; // seconds since last shot or RMB release
  stridePhase: number; // Ch.4 continuous phase 0..1
  speedMps: number;
  carryOffsetScale: number;
  sprintCantScale: number;
}

export const POSTURE_NEUTRAL_ALERT: Readonly<CarryPose> = {
  posX: 0.148,
  posY: -0.156,
  posZ: -0.425,
  rotX: -0.135, // ~7.7° downward alert muzzle
  rotY: 0.105, // ~6.0° inward
  rotZ: 0.045,
};

export const POSTURE_ACTIVE_READY: Readonly<CarryPose> = {
  posX: 0.142,
  posY: -0.138,
  posZ: -0.405,
  rotX: -0.020, // nearly level shouldered ready
  rotY: 0.032,
  rotZ: 0.015,
};

export const POSTURE_SPRINT_LOW_READY: Readonly<CarryPose> = {
  posX: 0.082,
  posY: -0.228,
  posZ: -0.355,
  rotX: -0.49, // ~28° muzzle dropped sharply downward
  rotY: 0.45, // ~26° swept across chest left
  rotZ: 0.36, // comfortable chest cant
};

export function evaluateTargetCarryPose(inp: PostureInputs): {
  pose: CarryPose;
  activeReadyBlend: number;
  primaryPosture: CarryPostureId;
} {
  const sp = clamp(inp.sprintFactor, 0, 1);
  const cr = clamp(inp.crouchFactor, 0, 1);
  const ln = clamp(inp.leanValue, -1, 1);
  const cScale = clamp(inp.carryOffsetScale, 0.6, 1.4);
  const sCant = clamp(inp.sprintCantScale, 0, 2.0);

  // Active Firing / Shouldered Ready engages immediately on fire/aim, decays gracefully after ~2.5s calm
  const activeReadyBlend = inp.isAiming
    ? 1.0
    : inp.timeSinceFireOrAim < 2.5
      ? 1.0 - smoothstep(1.3, 2.5, inp.timeSinceFireOrAim)
      : 0.0;

  let posX = lerp(POSTURE_NEUTRAL_ALERT.posX, POSTURE_ACTIVE_READY.posX, activeReadyBlend);
  let posY = lerp(POSTURE_NEUTRAL_ALERT.posY, POSTURE_ACTIVE_READY.posY, activeReadyBlend);
  let posZ = lerp(POSTURE_NEUTRAL_ALERT.posZ, POSTURE_ACTIVE_READY.posZ, activeReadyBlend);
  let rotX = lerp(POSTURE_NEUTRAL_ALERT.rotX, POSTURE_ACTIVE_READY.rotX, activeReadyBlend);
  let rotY = lerp(POSTURE_NEUTRAL_ALERT.rotY, POSTURE_ACTIVE_READY.rotY, activeReadyBlend);
  let rotZ = lerp(POSTURE_NEUTRAL_ALERT.rotZ, POSTURE_ACTIVE_READY.rotZ, activeReadyBlend);

  // Apply gentle crouch tuck (tighter, lower, braced elbow tuck)
  if (cr > 0.001) {
    posX += -0.012 * cr;
    posY += -0.018 * cr;
    posZ += 0.018 * cr;
    rotX += -0.03 * cr;
    rotZ += 0.08 * cr;
  }

  // Apply tactical lean cant (~12-16° inward tilt keeping stock tucked in leaning shoulder pocket)
  if (Math.abs(ln) > 0.001) {
    posX += -ln * 0.022;
    posY += -Math.abs(ln) * 0.014;
    rotZ += -ln * 0.25; // ~14.3° cant following torso lean!
  }

  // Apply Low-Ready Sprint posture (multiplied by sCant slider)
  if (sp > 0.001) {
    const sprintTargetX = lerp(posX, POSTURE_SPRINT_LOW_READY.posX, clamp(sCant, 0, 1.35));
    const sprintTargetY = lerp(posY, POSTURE_SPRINT_LOW_READY.posY, clamp(sCant, 0, 1.35));
    const sprintTargetZ = lerp(posZ, POSTURE_SPRINT_LOW_READY.posZ, clamp(sCant, 0, 1.35));
    posX = lerp(posX, sprintTargetX, sp);
    posY = lerp(posY, sprintTargetY, sp);
    posZ = lerp(posZ, sprintTargetZ, sp);
    rotX = lerp(rotX, POSTURE_SPRINT_LOW_READY.rotX * sCant, sp);
    rotY = lerp(rotY, POSTURE_SPRINT_LOW_READY.rotY * sCant, sp);
    rotZ = lerp(rotZ, POSTURE_SPRINT_LOW_READY.rotZ * sCant, sp);

    // Arm figure-8 stride lag & heel-strike dips synced to Ch.4 stridePhase
    const sin1 = Math.sin(inp.stridePhase * Math.PI * 2);
    const cos2 = Math.cos(inp.stridePhase * Math.PI * 4);
    posX += sin1 * 0.016 * sp;
    posY += (cos2 * 0.013 - 0.006) * sp;
    rotX += cos2 * 0.045 * sp;
    rotZ += -sin1 * 0.065 * sp;
  } else if (inp.speedMps > 0.35) {
    // Subtle walk bob lag
    const walkNorm = clamp(inp.speedMps / 2.2, 0, 1);
    const sin1 = Math.sin(inp.stridePhase * Math.PI * 2);
    const cos2 = Math.cos(inp.stridePhase * Math.PI * 4);
    posX += sin1 * 0.0045 * walkNorm;
    posY += cos2 * 0.004 * walkNorm;
    rotZ += -sin1 * 0.016 * walkNorm;
  }

  // Apply Carry Offset Scale around chest center
  posX *= cScale;
  posY *= cScale;

  let primaryPosture: CarryPostureId = 'neutral_alert';
  if (sp > 0.35) primaryPosture = 'sprint_low_ready';
  else if (Math.abs(ln) > 0.25) primaryPosture = 'lean_cant';
  else if (cr > 0.35) primaryPosture = 'crouch_tuck';
  else if (activeReadyBlend > 0.45) primaryPosture = 'active_ready';

  return {
    pose: { posX, posY, posZ, rotX, rotY, rotZ },
    activeReadyBlend,
    primaryPosture,
  };
}

// =============================================================================
// Chapter 5 Multi-Stage Action State Machine
// =============================================================================

export interface ActionEvalResult {
  action: WeaponActionState;
  progress: number; // 0..1
  weaponPosOffset: Vec3;
  weaponRotOffset: Vec3;
  magOffset: Vec3; // rifle-local magazine offset (units in rifle local space!)
  magVisible: boolean;
  magHasTopRound: boolean;
  magDetachedToLeftHand: boolean;
  chargingHandlePull: number; // 0..1 rearward travel
  chargingHandleLockUp: number; // 0..1 upward notch rotation
  boltOverride: number | null; // null = follow weapon.boltStroke, else forced 0..1
  leftHandTargetMode: 'handguard' | 'bezier';
  leftHandLocalPos: Vec3; // relative to weapon root if bezier? We return ViewmodelRoot-space waypoint blend!
  leftHandSocketBlend: {
    targetSocket: 'handguard' | 'mag' | 'charging' | 'off_bottom';
    weight: number;
  };
  supportPose: SupportHandPoseId;
  forceTriggerSafe: boolean;
  slapImpulseReady: boolean;
  slapPhase: 'none' | 'approach' | 'hover' | 'slap';
  chamberRoundVisible: boolean;
  fumbleActive: boolean;
}

export interface ActionEvents {
  dropEmptyMag: boolean;
  refillAmmo: boolean;
  releaseBoltSlap: boolean;
  magTapImpulse: boolean;
  audioCue: 'magOut' | 'magIn' | 'boltSlap' | 'pressOpen' | 'pressClose' | null;
  foleyEvents: WeaponFoleyPhaseEvent[];
  actionComplete: boolean;
}

/**
 * Standalone Chapter 5 action state machine managing:
 * - Tactical Reload (1-29 rounds, ~1.85s, retains mag, hot chamber, no bolt rack)
 * - Empty / Emergency Reload (0/30, ~2.55s, drops physical mag, bolt locked open, authentic HK Slap!)
 * - Press-Check (KeyV, ~1.38s, cancelable via LMB or Shift, pulls bolt slightly back revealing brass round!)
 * - High-stress fumble lip-bump hesitation when Ch.3 baselineStress > 0.55
 */
export class WeaponActionMachine {
  public state: WeaponActionState = 'none';
  public timer = 0;
  public duration = 0;
  public boltLockedOpen = false;
  public magHasRounds = true;
  public fumbleDelay = 0; // 0..0.22s extra hesitation on high stress

  // One-shot stage flags
  private droppedMagFired = false;
  private magReleaseFired = false;
  private magOutCueFired = false;
  private magInsertScrapeFired = false;
  private magFumbleBumpFired = false;
  private magInCueFired = false;
  private magTapFired = false;
  private ammoRefillFired = false;
  private slapPalmFired = false;
  private slapFired = false;
  private pressOpenFired = false;
  private pressCloseFired = false;
  private magCheckTiltFired = false;

  // Selector lever flip animation (B toggle)
  public selectorAnimTimer = 0;
  public selectorTargetAngle = 0; // 0 = SEMI, 0.785 = AUTO (45°)
  public selectorCurrentAngle = 0;

  // Impulses consumed by viewmodel springs
  public pendingImpulseY = 0;
  public pendingImpulseZ = 0;
  public pendingImpulsePitch = 0;
  public pendingImpulseRoll = 0;

  // Stress micro-jitter clock
  private clock = 0;

  public isBusy(): boolean {
    return this.state !== 'none';
  }

  public isReloading(): boolean {
    return this.state === 'reload_tactical' || this.state === 'reload_empty';
  }

  public triggerSelectorFlip(isAuto: boolean): void {
    this.selectorTargetAngle = isAuto ? -0.785 : -0.06; // ~45° throw between SEMI and AUTO
    this.selectorAnimTimer = 0.24;
  }

  public startReload(ammo: number, maxAmmo: number, baselineStress = 0, fumbleScale = 1.0): WeaponActionState | null {
    // Ignore repeat R presses during active reload!
    if (this.isReloading()) return null;
    if (ammo >= maxAmmo) return null;

    // Cancel press-check cleanly if starting reload
    const isEmpty = ammo <= 0 || this.boltLockedOpen;
    this.state = isEmpty ? 'reload_empty' : 'reload_tactical';
    this.timer = 0;

    // High stress fumble hesitation (brief ~0.14–0.22s lip-bump before magazine snaps home)
    const highStress = baselineStress > 0.55;
    this.fumbleDelay = highStress
      ? clamp(0.14 + (baselineStress - 0.55) * 0.18, 0.14, 0.22) * clamp(fumbleScale, 0, 2.0)
      : 0;

    this.duration = (isEmpty ? EMPTY_RELOAD_DURATION : TACTICAL_RELOAD_DURATION) + this.fumbleDelay;
    this.resetActionFlags();
    if (isEmpty) {
      this.boltLockedOpen = true;
    }
    return this.state;
  }

  private resetActionFlags(): void {
    this.droppedMagFired = false;
    this.magReleaseFired = false;
    this.magOutCueFired = false;
    this.magInsertScrapeFired = false;
    this.magFumbleBumpFired = false;
    this.magInCueFired = false;
    this.magTapFired = false;
    this.ammoRefillFired = false;
    this.slapPalmFired = false;
    this.slapFired = false;
    this.pressOpenFired = false;
    this.pressCloseFired = false;
    this.magCheckTiltFired = false;
  }

  /** Debug test helper to force-start a specific reload animation regardless of current ammo */
  public forceStartAction(
    kind: 'reload_tactical' | 'reload_empty' | 'press_check' | 'mag_check',
    baselineStress = 0,
    fumbleScale = 1.0,
  ): void {
    this.state = kind;
    this.timer = 0;
    const highStress = baselineStress > 0.55 && kind !== 'press_check' && kind !== 'mag_check';
    this.fumbleDelay = highStress
      ? clamp(0.14 + (baselineStress - 0.55) * 0.18, 0.14, 0.22) * clamp(fumbleScale, 0, 2.0)
      : 0;
    this.duration =
      kind === 'reload_tactical'
        ? TACTICAL_RELOAD_DURATION + this.fumbleDelay
        : kind === 'reload_empty'
          ? EMPTY_RELOAD_DURATION + this.fumbleDelay
          : kind === 'mag_check'
            ? MAG_CHECK_DURATION
            : PRESS_CHECK_DURATION;

    this.resetActionFlags();
    if (kind === 'reload_empty') {
      this.boltLockedOpen = true;
    }
  }

  public startPressCheck(): boolean {
    if (this.state !== 'none') return false;
    this.state = 'press_check';
    this.timer = 0;
    this.duration = PRESS_CHECK_DURATION;
    this.fumbleDelay = 0;
    this.resetActionFlags();
    return true;
  }

  public cancelPressCheck(): boolean {
    if (this.state !== 'press_check') return false;
    this.state = 'none';
    this.timer = 0;
    this.duration = 0;
    return true;
  }

  public startMagCheck(): boolean {
    if (this.state !== 'none') return false;
    this.state = 'mag_check';
    this.timer = 0;
    this.duration = MAG_CHECK_DURATION;
    this.fumbleDelay = 0;
    this.resetActionFlags();
    return true;
  }

  public cancelMagCheck(): boolean {
    if (this.state !== 'mag_check') return false;
    this.state = 'none';
    this.timer = 0;
    this.duration = 0;
    return true;
  }

  public cancelInspectActions(): boolean {
    if (this.state === 'press_check' || this.state === 'mag_check') {
      this.state = 'none';
      this.timer = 0;
      this.duration = 0;
      return true;
    }
    return false;
  }

  public onAmmoChanged(ammo: number): void {
    this.magHasRounds = ammo > 0;
    if (ammo <= 0) {
      this.boltLockedOpen = true;
    }
  }

  public toggleBoltLock(): boolean {
    this.boltLockedOpen = !this.boltLockedOpen;
    return this.boltLockedOpen;
  }

  public reset(): void {
    this.state = 'none';
    this.timer = 0;
    this.duration = 0;
    this.boltLockedOpen = false;
    this.magHasRounds = true;
    this.fumbleDelay = 0;
    this.selectorAnimTimer = 0;
    this.pendingImpulseY = 0;
    this.pendingImpulseZ = 0;
    this.pendingImpulsePitch = 0;
    this.pendingImpulseRoll = 0;
    this.resetActionFlags();
  }

  public consumeImpulses(): { y: number; z: number; pitch: number; roll: number } {
    const res = {
      y: this.pendingImpulseY,
      z: this.pendingImpulseZ,
      pitch: this.pendingImpulsePitch,
      roll: this.pendingImpulseRoll,
    };
    this.pendingImpulseY = 0;
    this.pendingImpulseZ = 0;
    this.pendingImpulsePitch = 0;
    this.pendingImpulseRoll = 0;
    return res;
  }

  public step(dtRaw: number, paused: boolean, hkSlapPunchScale = 1.0): ActionEvents {
    const ev: ActionEvents = {
      dropEmptyMag: false,
      refillAmmo: false,
      releaseBoltSlap: false,
      magTapImpulse: false,
      audioCue: null,
      foleyEvents: [],
      actionComplete: false,
    };
    if (paused) return ev;

    const dt = clamp(dtRaw, 0, 0.05);
    this.clock += dt;

    // Smooth selector lever flip animation
    if (this.selectorAnimTimer > 0) {
      this.selectorAnimTimer = Math.max(0, this.selectorAnimTimer - dt);
    }
    this.selectorCurrentAngle +=
      (this.selectorTargetAngle - this.selectorCurrentAngle) * (1 - Math.exp(-26 * dt));

    if (this.state === 'none') return ev;

    this.timer += dt;
    const t = this.timer;
    const slapPunch = clamp(hkSlapPunchScale, 0.4, 2.0);

    if (this.state === 'reload_tactical') {
      const magReleaseT = 0.24;
      const magOutT = 0.34;
      const fumbleEnd = 1.08 + this.fumbleDelay;
      const insertScrapeT = 0.94;
      const seatT = fumbleEnd + 0.14;
      const tapT = seatT + 0.14;

      if (!this.magReleaseFired && t >= magReleaseT) {
        this.magReleaseFired = true;
        ev.foleyEvents.push('magRelease');
      }
      if (!this.magOutCueFired && t >= magOutT) {
        this.magOutCueFired = true;
        ev.audioCue = 'magOut';
        ev.foleyEvents.push('magStrip');
      }
      if (!this.magInsertScrapeFired && t >= insertScrapeT) {
        this.magInsertScrapeFired = true;
        ev.foleyEvents.push('magInsertScrape');
      }
      if (this.fumbleDelay > 0.02 && !this.magFumbleBumpFired && t >= 1.08) {
        this.magFumbleBumpFired = true;
        ev.foleyEvents.push('magFumbleBump');
      }
      if (!this.magInCueFired && t >= seatT) {
        this.magInCueFired = true;
        this.ammoRefillFired = true;
        this.magHasRounds = true;
        ev.refillAmmo = true;
        ev.audioCue = 'magIn';
        ev.foleyEvents.push('magLockClick');
      }
      if (!this.magTapFired && t >= tapT) {
        this.magTapFired = true;
        ev.magTapImpulse = true;
        ev.foleyEvents.push('magSeatTap');
        // Crisp +2.1° upward lock-in rifle/arm bump
        this.pendingImpulseY += 0.024;
        this.pendingImpulsePitch += 0.042;
      }
      if (t >= this.duration) {
        this.state = 'none';
        this.timer = 0;
        ev.actionComplete = true;
      }
    } else if (this.state === 'reload_empty') {
      const magReleaseT = 0.22;
      const dropT = 0.32;
      const insertScrapeT = 1.08;
      const fumbleEnd = 1.22 + this.fumbleDelay;
      const seatT = fumbleEnd + 0.12;
      const slapT = 2.10 + this.fumbleDelay;
      const slapPalmT = slapT - 0.036;

      if (!this.magReleaseFired && t >= magReleaseT) {
        this.magReleaseFired = true;
        ev.foleyEvents.push('magRelease');
      }
      if (!this.droppedMagFired && t >= dropT) {
        this.droppedMagFired = true;
        this.magOutCueFired = true;
        ev.dropEmptyMag = true;
        ev.audioCue = 'magOut';
      }
      if (!this.magInsertScrapeFired && t >= insertScrapeT) {
        this.magInsertScrapeFired = true;
        ev.foleyEvents.push('magInsertScrape');
      }
      if (this.fumbleDelay > 0.02 && !this.magFumbleBumpFired && t >= 1.22) {
        this.magFumbleBumpFired = true;
        ev.foleyEvents.push('magFumbleBump');
      }
      if (!this.magInCueFired && t >= seatT) {
        this.magInCueFired = true;
        this.magHasRounds = true;
        ev.audioCue = 'magIn';
        ev.foleyEvents.push('magLockClick');
        // Crisp upward lock-in bump on fresh mag seat (~2.1°)
        this.pendingImpulseY += 0.020;
        this.pendingImpulsePitch += 0.040;
      }
      if (!this.slapPalmFired && t >= slapPalmT) {
        this.slapPalmFired = true;
        ev.foleyEvents.push('hkSlapPalm');
      }
      if (!this.slapFired && t >= slapT) {
        this.slapFired = true;
        this.boltLockedOpen = false;
        this.ammoRefillFired = true;
        ev.releaseBoltSlap = true;
        ev.refillAmmo = true;
        ev.audioCue = 'boltSlap';
        ev.foleyEvents.push('hkBoltSlam');
        // Crisp downward-left HK slap lunge scaled by HK Slap Punch Scale slider!
        this.pendingImpulseY -= 0.040 * slapPunch;
        this.pendingImpulseZ -= 0.022 * slapPunch;
        this.pendingImpulsePitch -= 0.13 * slapPunch;
        this.pendingImpulseRoll += 0.18 * slapPunch;
      }
      if (t >= this.duration) {
        this.state = 'none';
        this.timer = 0;
        ev.actionComplete = true;
      }
    } else if (this.state === 'press_check') {
      if (!this.pressOpenFired && t >= 0.34) {
        this.pressOpenFired = true;
        ev.audioCue = 'pressOpen';
        ev.foleyEvents.push('pressPullBack');
      }
      if (!this.pressCloseFired && t >= 0.96) {
        this.pressCloseFired = true;
        ev.audioCue = 'pressClose';
        ev.foleyEvents.push('pressEaseForward');
      }
      if (t >= this.duration) {
        this.state = 'none';
        this.timer = 0;
        ev.actionComplete = true;
      }
    } else if (this.state === 'mag_check') {
      if (!this.magCheckTiltFired && t >= 0.28) {
        this.magCheckTiltFired = true;
        ev.foleyEvents.push('magCheckTilt');
      }
      if (t >= this.duration) {
        this.state = 'none';
        this.timer = 0;
        ev.actionComplete = true;
      }
    }

    return ev;
  }

  /**
   * Evaluates current pose offsets, bolt/handle positions, magazine translation,
   * and left-hand pose preset with zero allocations.
   */
  public evaluate(
    ammo: number,
    reloadFumbleFactor = 0,
    physFumbleScale = 1.0,
    framing?: { reloadHeightLiftY?: number; reloadCenterShiftX?: number },
  ): ActionEvalResult {
    const fumbleScale = clamp(physFumbleScale, 0, 2.0);
    const stressJitter = clamp(reloadFumbleFactor, 0, 1) * fumbleScale;
    const liftY = clamp(framing?.reloadHeightLiftY ?? DEFAULT_CH5_RIG_CONFIG.reloadHeightLiftY, 0, 0.12);
    const shiftX = clamp(framing?.reloadCenterShiftX ?? DEFAULT_CH5_RIG_CONFIG.reloadCenterShiftX, 0, 0.10);

    const baseResult: ActionEvalResult = {
      action: this.state,
      progress: this.duration > 0 ? clamp(this.timer / this.duration, 0, 1) : 0,
      weaponPosOffset: { x: 0, y: 0, z: 0 },
      weaponRotOffset: { x: 0, y: 0, z: 0 },
      magOffset: { x: 0, y: 0, z: 0 },
      magVisible: true,
      magHasTopRound: ammo > 0,
      magDetachedToLeftHand: false,
      chargingHandlePull: this.boltLockedOpen ? 1.0 : 0.0,
      chargingHandleLockUp: this.boltLockedOpen ? 1.0 : 0.0,
      boltOverride: this.boltLockedOpen ? 1.0 : null,
      leftHandTargetMode: 'handguard',
      leftHandLocalPos: { x: 0, y: 0, z: 0 },
      leftHandSocketBlend: { targetSocket: 'handguard', weight: 1.0 },
      supportPose: 'GripHandguard',
      forceTriggerSafe: false,
      slapImpulseReady: false,
      slapPhase: 'none',
      chamberRoundVisible: ammo > 0,
      fumbleActive: false,
    };

    if (this.state === 'none') return baseResult;

    const t = this.timer;

    if (this.state === 'reload_tactical') {
      const f = this.fumbleDelay;
      const tiltIn = smoothstep(0.0, 0.24, t);
      const tiltOut = 1 - smoothstep(1.56 + f, TACTICAL_RELOAD_DURATION + f, t);
      const tilt = tiltIn * tiltOut;

      // Fix Ch.3 elevated centered reload carry pose (CW -Z roll lifts left flank, witness slot & magwell toward lens!)
      baseResult.weaponPosOffset = {
        x: -shiftX * tilt,
        y: liftY * tilt,
        z: 0.032 * tilt, // brought slightly closer inside wide-angle fisheye while keeping rear cap well clear of near=0.03!
      };
      // ~34° CW inward cant exposing open magwell & witness strip squarely toward camera
      baseResult.weaponRotOffset = { x: 0.12 * tilt, y: -0.22 * tilt, z: -0.60 * tilt };
      baseResult.forceTriggerSafe = true;

      // Left hand stages: 0..0.32 sweep to mag -> 0.32..0.74 unseat & dip -> 0.74..1.08+f curved insert -> tap -> return
      if (t < 0.32) {
        const w = smoothstep(0.04, 0.30, t);
        baseResult.leftHandSocketBlend = { targetSocket: 'mag', weight: w };
        baseResult.supportPose = w > 0.4 ? 'GrabMag' : 'GripHandguard';
      } else if (t < 0.74) {
        const u = (t - 0.32) / 0.42;
        const dip = Math.sin(clamp(u, 0, 1) * Math.PI * 0.5);
        baseResult.magOffset = { x: -0.22 * dip, y: -2.15 * dip, z: 0.08 * dip };
        baseResult.magDetachedToLeftHand = true;
        baseResult.magHasTopRound = true;
        baseResult.leftHandSocketBlend = { targetSocket: 'mag', weight: 1.0 };
        baseResult.supportPose = 'GrabMag';
      } else if (t < 1.08 + f) {
        const u = (t - 0.74) / Math.max(0.01, 0.34 + f);
        const rise = smoothstep(0, 1, u);
        // Curved upward seating arc
        const arcOut = Math.sin(rise * Math.PI) * 0.18;
        const bump = f > 0.02 && u > 0.60 ? Math.sin((u - 0.60) * 18) * 0.075 * stressJitter : 0;
        const jitterX = stressJitter * Math.sin(this.clock * 29) * 0.04;
        baseResult.fumbleActive = f > 0.02 && u > 0.55;
        baseResult.magOffset = {
          x: -0.22 * (1 - rise) - arcOut + jitterX + bump,
          y: -2.15 * (1 - rise) - 0.14 * (1 - Math.abs(bump)),
          z: 0.08 * (1 - rise) + bump * 0.4,
        };
        baseResult.magDetachedToLeftHand = true;
        baseResult.magHasTopRound = true;
        baseResult.leftHandSocketBlend = { targetSocket: 'mag', weight: 1.0 };
        baseResult.supportPose = 'GrabMag';
      } else if (t < 1.32 + f) {
        const u = (t - (1.08 + f)) / 0.24;
        const seat = smoothstep(0, 0.52, u);
        baseResult.magOffset = { x: 0, y: -0.22 * (1 - seat), z: 0 };
        baseResult.magHasTopRound = true;
        baseResult.leftHandSocketBlend = { targetSocket: 'mag', weight: 1.0 };
        baseResult.supportPose = 'SlapOpen'; // crisp upward palm tap bump!
      } else {
        const w = 1 - smoothstep(1.32 + f, 1.82 + f, t);
        baseResult.leftHandSocketBlend = { targetSocket: w > 0.01 ? 'mag' : 'handguard', weight: w };
        baseResult.supportPose = 'GripHandguard';
        baseResult.magHasTopRound = true;
      }

      // Hot chamber -> bolt stays closed!
      baseResult.boltOverride = null;
      baseResult.chargingHandlePull = 0;
      baseResult.chargingHandleLockUp = 0;
      return baseResult;
    }

    if (this.state === 'reload_empty') {
      const f = this.fumbleDelay;
      const tiltIn = smoothstep(0.0, 0.26, t);
      const tiltOut = 1 - smoothstep(2.26 + f, EMPTY_RELOAD_DURATION + f, t);
      const tilt = tiltIn * tiltOut;

      // Elevated centered reload pose: CW -Z roll (~34°) presents left flank, open magwell & brass witness slot,
      // then rolls further (-0.78 rad) to present the front-left cocking tube squarely inside the lens for the HK slap!
      const slapT = 2.10 + f;
      const slapTwist = smoothstep(1.56 + f, slapT - 0.14, t) * (1 - smoothstep(slapT + 0.14, 2.50 + f, t));
      baseResult.weaponPosOffset = {
        x: -shiftX * tilt - 0.018 * slapTwist,
        y: liftY * tilt + 0.022 * slapTwist,
        z: 0.032 * tilt + 0.018 * slapTwist,
      };
      baseResult.weaponRotOffset = {
        x: 0.12 * tilt - 0.04 * slapTwist,
        y: -0.20 * tilt - 0.12 * slapTwist,
        z: -0.58 * tilt - 0.22 * slapTwist, // CW -33° for magwell/witness slot -> -46° for left-side HK slap right in frame!
      };
      baseResult.forceTriggerSafe = true;

      // Bolt & charging handle locked rearward until exact slapT = 2.10 + f!
      if (t < slapT) {
        baseResult.boltOverride = 1.0;
        baseResult.chargingHandlePull = 1.0;
        baseResult.chargingHandleLockUp = 1.0;
      } else {
        // Violent ~0.045s forward slam!
        const slam = clamp((t - slapT) / 0.045, 0, 1);
        baseResult.boltOverride = 1.0 - slam * slam;
        baseResult.chargingHandlePull = 1.0 - slam * slam;
        baseResult.chargingHandleLockUp = clamp(1.0 - (t - (slapT - 0.04)) / 0.06, 0, 1);
      }

      // Magazine visual timeline (drops empty mag physically at t=0.32!)
      if (t < 0.32) {
        baseResult.magVisible = true;
        baseResult.magHasTopRound = false;
        const w = smoothstep(0.05, 0.28, t);
        baseResult.leftHandSocketBlend = { targetSocket: 'mag', weight: w };
        baseResult.supportPose = w > 0.35 ? 'GrabMag' : 'GripHandguard';
      } else if (t < 0.80) {
        // Old mag dropped physically in world -> hide weapon mag while left hand retrieves fresh mag off bottom!
        baseResult.magVisible = false;
        baseResult.magHasTopRound = false;
        baseResult.leftHandSocketBlend = { targetSocket: 'off_bottom', weight: 1.0 };
        baseResult.supportPose = 'GrabMag';
      } else if (t < 1.22 + f) {
        const u = (t - 0.80) / Math.max(0.01, 0.42 + f);
        const rise = smoothstep(0, 1, u);
        const arcOut = Math.sin(rise * Math.PI) * 0.20;
        const bump = f > 0.02 && u > 0.62 ? Math.sin((u - 0.62) * 18) * 0.08 * stressJitter : 0;
        baseResult.fumbleActive = f > 0.02 && u > 0.56;
        baseResult.magVisible = true;
        baseResult.magHasTopRound = true;
        baseResult.magDetachedToLeftHand = true;
        baseResult.magOffset = {
          x: -0.16 * (1 - rise) - arcOut + bump,
          y: -2.35 * (1 - rise),
          z: 0.08 * (1 - rise) + bump * 0.35,
        };
        baseResult.leftHandSocketBlend = { targetSocket: 'mag', weight: 1.0 };
        baseResult.supportPose = 'GrabMag';
      } else if (t < 1.48 + f) {
        baseResult.magVisible = true;
        baseResult.magHasTopRound = true;
        baseResult.magOffset = { x: 0, y: 0, z: 0 };
        baseResult.leftHandSocketBlend = { targetSocket: 'mag', weight: 1.0 };
        baseResult.supportPose = 'GrabMag';
      } else if (t < slapT - 0.08) {
        // Beat 3a: Sweep left hand up & outward-left around handguard toward charging handle
        const w = smoothstep(1.48 + f, slapT - 0.14, t);
        baseResult.leftHandSocketBlend = { targetSocket: 'charging', weight: w };
        baseResult.supportPose = 'SlapOpen';
        baseResult.slapImpulseReady = true;
        baseResult.slapPhase = 'approach';
      } else if (t < slapT - 0.005) {
        // Beat 3b: Crisp readable ~0.075s open-palm hover right above ChargingHandleMesh!
        baseResult.leftHandSocketBlend = { targetSocket: 'charging', weight: 1.0 };
        baseResult.supportPose = 'SlapOpen';
        baseResult.slapImpulseReady = true;
        baseResult.slapPhase = 'hover';
      } else if (t < slapT + 0.16) {
        // Beat 3c: Sharp downward/forward HK slap across ChargingHandleMesh!
        baseResult.leftHandSocketBlend = { targetSocket: 'charging', weight: 1.0 };
        baseResult.supportPose = 'SlapOpen';
        baseResult.slapPhase = 'slap';
      } else {
        // Return cleanly to handguard
        const w = 1 - smoothstep(slapT + 0.16, this.duration, t);
        baseResult.leftHandSocketBlend = { targetSocket: w > 0.01 ? 'charging' : 'handguard', weight: w };
        baseResult.supportPose = 'GripHandguard';
      }
      return baseResult;
    }

    if (this.state === 'mag_check') {
      // Mag Check (KeyM): roll left flank (+Z local) UP toward the chest bodycam lens so the curved
      // magazine witness strip & stacked brass rounds are clearly readable!
      const inBlend = smoothstep(0.0, 0.32, t);
      const outBlend = 1 - smoothstep(1.12, MAG_CHECK_DURATION, t);
      const inspect = inBlend * outBlend;
      baseResult.weaponPosOffset = {
        x: 0.056 * inspect,
        y: 0.072 * inspect,
        z: 0.036 * inspect,
      };
      baseResult.weaponRotOffset = {
        x: 0.24 * inspect,
        y: -0.44 * inspect,
        z: -0.92 * inspect,
      };
      baseResult.forceTriggerSafe = true;
      baseResult.magVisible = true;
      baseResult.magHasTopRound = ammo > 0;
      baseResult.chamberRoundVisible = ammo > 0;

      if (t < 0.34) {
        baseResult.leftHandSocketBlend = { targetSocket: 'mag', weight: smoothstep(0.06, 0.30, t) };
        baseResult.supportPose = 'GrabMag';
      } else if (t < 1.10) {
        baseResult.leftHandSocketBlend = { targetSocket: 'mag', weight: 1.0 };
        baseResult.supportPose = 'GrabMag';
      } else {
        const w = 1 - smoothstep(1.10, MAG_CHECK_DURATION, t);
        baseResult.leftHandSocketBlend = {
          targetSocket: w > 0.01 ? 'mag' : 'handguard',
          weight: w,
        };
        baseResult.supportPose = 'GripHandguard';
      }
      return baseResult;
    }

    // Press-Check (KeyV): cant ~55° & yaw slightly LEFT (+Y) so the RIGHT-side ejection port & brass round face the lens!
    const inBlend = smoothstep(0.0, 0.30, t);
    const outBlend = 1 - smoothstep(1.06, PRESS_CHECK_DURATION, t);
    const cant = inBlend * outBlend;
    baseResult.weaponPosOffset = {
      x: -0.048 * cant,
      y: 0.026 * cant,
      z: 0.018 * cant,
    };
    baseResult.weaponRotOffset = {
      x: 0.09 * cant,
      y: 0.38 * cant, // turns right-side (+X) ejection port squarely toward bodycam lens!
      z: 0.94 * cant, // ~54° sideways cant right in front of fisheye lens!
    };
    baseResult.forceTriggerSafe = true;

    // Pull charging handle & bolt gently rearward (~0.018m ≈ 0.37 stroke) revealing brass round (or empty dark chamber!)
    const pullIn = smoothstep(0.32, 0.50, t);
    const pullOut = 1 - smoothstep(0.84, 1.02, t);
    const checkStroke = this.boltLockedOpen ? 1.0 : pullIn * pullOut * 0.37;
    baseResult.chargingHandlePull = checkStroke;
    baseResult.chargingHandleLockUp = this.boltLockedOpen ? 1.0 : 0.0;
    baseResult.boltOverride = checkStroke;
    baseResult.chamberRoundVisible = ammo > 0;

    if (t < 0.34) {
      baseResult.leftHandSocketBlend = { targetSocket: 'charging', weight: smoothstep(0.06, 0.32, t) };
      baseResult.supportPose = 'PinchHandle';
    } else if (t < 1.02) {
      baseResult.leftHandSocketBlend = { targetSocket: 'charging', weight: 1.0 };
      baseResult.supportPose = 'PinchHandle';
    } else {
      const w = 1 - smoothstep(1.02, PRESS_CHECK_DURATION, t);
      baseResult.leftHandSocketBlend = {
        targetSocket: w > 0.01 ? 'charging' : 'handguard',
        weight: w,
      };
      baseResult.supportPose = 'GripHandguard';
    }
    return baseResult;
  }
}
