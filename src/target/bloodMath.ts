import type { BodyPart } from '../sim/config';

/**
 * Pure Chapter 12 blood physics, Beer-Lambert linear color science, forensic decal shaping,
 * and pool growth math. Zero Three.js/DOM imports so `node:test` validates deterministically.
 */

export const MAX_BLOOD_MIST = 180;
export const MAX_BLOOD_STREAKS = 260;
export const MAX_BLOOD_DROPS = 90;
export const MAX_BLOOD_DECALS = 180;
export const MAX_BLOOD_SMEARS = 40;
export const MAX_WOUNDS_PER_TARGET = 12;
export const MAX_BLOOD_POOLS_CH12 = 8;
export const MAX_POOLS_PER_CORPSE = 2;

export const BLOOD_MIST_DRAG = 8.5; // 1/s extreme aerosol stopping power
export const BLOOD_STREAK_DRAG = 2.3; // 1/s moderate fluid jet drag
export const BLOOD_DROP_DRAG = 0.9; // 1/s heavy drop ballistic arc

// Floor stratification heights (strictly separated, zero Z-fighting!)
export const BLOOD_DECAL_BASE_Y = 0.002;
export const BLOOD_DECAL_STEP_Y = 0.000004;
export const BLOOD_SMEAR_BASE_Y = 0.003;
export const BLOOD_SMEAR_STEP_Y = 0.000015;
export const BLOOD_POOL_BASE_Y = 0.004;
export const BLOOD_POOL_STEP_Y = 0.00015;

// Calibrated LINEAR RGB oxblood palette (NO raw sRGB #FF0000, NO pow(1/2.2) in shaders!)
export const OXBLOOD_LINEAR = {
  deepPool: [0.0085, 0.0006, 0.0009] as const, // >3mm pooled oxblood (~#180203 sRGB)
  midBurgundy: [0.043, 0.0012, 0.0021] as const, // mid-depth arterial burgundy (~#3b0407)
  thinRubyRim: [0.205, 0.0036, 0.0056] as const, // thin translucent meniscus rim (~#7d0b10)
  driedEdge: [0.022, 0.0027, 0.0018] as const, // coagulated edge aging 25-50s (~#290906)
  wetFabricSoak: [0.011, 0.0012, 0.0016] as const, // dark soaked cloth/skin ring
  coreTear: [0.0045, 0.0004, 0.0006] as const, // jagged dark trauma cavity (~#120304)
  postMortemLumScale: 0.7,
} as const;

export interface Ch12BloodConfig {
  mistAndStreaksEnabled: boolean;
  entryExitAsymmetryEnabled: boolean;
  dynamicSoakAndDripsEnabled: boolean;
  liquidPoolsEnabled: boolean;
  dragSmearsEnabled: boolean;
  mistDensity: number; // 0.0 .. 2.0 (def 1.0)
  sprayVelocity: number; // 0.4 .. 2.0 (def 1.0)
  absorptionDarkness: number; // 0.5 .. 1.5 (def 1.0)
  poolGrowthRate: number; // 0.2 .. 2.5 (def 1.0)
  poolWetGloss: number; // 0.0 .. 2.0 (def 1.1)
  postMortemSprayRatio: number; // 0.05 .. 0.8 (def 0.30)
}

export const DEFAULT_CH12_CONFIG: Ch12BloodConfig = {
  mistAndStreaksEnabled: true,
  entryExitAsymmetryEnabled: true,
  dynamicSoakAndDripsEnabled: true,
  liquidPoolsEnabled: true,
  dragSmearsEnabled: true,
  mistDensity: 1.0,
  sprayVelocity: 1.0,
  absorptionDarkness: 1.0,
  poolGrowthRate: 1.0,
  poolWetGloss: 1.1,
  postMortemSprayRatio: 0.3,
};

export interface Ch12Telemetry {
  activeMist: number;
  activeStreaks: number;
  activeDrops: number;
  groundDecals: number;
  maxDecals: number;
  dragSmears: number;
  maxSmears: number;
  activePools: number;
  maxPools: number;
  localWounds: number;
}

export interface AnatomicalPressureProfile {
  label: 'head' | 'trunk' | 'limb';
  mistScale: number;
  streakScale: number;
  dropScale: number;
  speedScale: number;
  poolMaxRadiusM: number;
  soakGrowRate: number;
}

export function getAnatomicalPressure(part: BodyPart): AnatomicalPressureProfile {
  if (part === 'head') {
    return {
      label: 'head',
      mistScale: 1.35,
      streakScale: 1.25,
      dropScale: 1.15,
      speedScale: 1.18,
      poolMaxRadiusM: 0.46,
      soakGrowRate: 1.25,
    };
  }
  if (part === 'torso' || part === 'pelvis') {
    return {
      label: 'trunk',
      mistScale: 1.0,
      streakScale: 1.05,
      dropScale: 1.0,
      speedScale: 1.0,
      poolMaxRadiusM: 0.62,
      soakGrowRate: 1.35,
    };
  }
  return {
    label: 'limb',
    mistScale: 0.48,
    streakScale: 0.55,
    dropScale: 0.6,
    speedScale: 0.78,
    poolMaxRadiusM: 0.34,
    soakGrowRate: 0.75,
  };
}

export interface WoundBurstSpec {
  mistCount: number;
  streakCount: number;
  dropCount: number;
  coneHalfAngleRad: number;
  speedMin: number;
  speedMax: number;
  mistSpeedMin: number;
  mistSpeedMax: number;
  mistEndScaleMin: number;
  mistEndScaleMax: number;
  streakWidthMin: number;
  streakWidthMax: number;
  deoxygenated: boolean;
}

export function computeWoundBurstSpec(
  part: BodyPart,
  isExit: boolean,
  isAlive: boolean,
  keRatio: number,
  cfg: Ch12BloodConfig,
): WoundBurstSpec {
  const anat = getAnatomicalPressure(part);
  const ke = Math.max(0.25, Math.min(1.25, Number.isFinite(keRatio) ? keRatio : 1.0));
  const pmScale = isAlive ? 1.0 : Math.max(0.05, Math.min(0.8, cfg.postMortemSprayRatio));
  const asymOn = cfg.entryExitAsymmetryEnabled;
  const effExit = asymOn ? isExit : false;

  const mistMult = Math.max(0, Math.min(2, cfg.mistDensity)) * anat.mistScale * pmScale * (0.65 + 0.35 * ke);
  const velMult = Math.max(0.4, Math.min(2, cfg.sprayVelocity)) * anat.speedScale * (isAlive ? 1.0 : 0.48);

  if (effExit) {
    // Exit wound: larger, faster forward fan (16°-28° half-angle) projecting 1.5–4.5 m downrange!
    const coneDeg = part === 'head' ? 27 : part === 'torso' || part === 'pelvis' ? 22 : 16;
    return {
      mistCount: cfg.mistAndStreaksEnabled ? Math.round(clamp(12 * mistMult, 1, 24)) : 0,
      streakCount: cfg.mistAndStreaksEnabled ? Math.round(clamp(20 * anat.streakScale * pmScale * ke, 2, 34)) : 0,
      dropCount: Math.round(clamp(6 * anat.dropScale * pmScale, 1, 10)),
      coneHalfAngleRad: (coneDeg * Math.PI) / 180,
      speedMin: 4.8 * velMult,
      speedMax: 10.6 * velMult,
      mistSpeedMin: 4.2 * velMult,
      mistSpeedMax: 9.8 * velMult,
      mistEndScaleMin: 0.32,
      mistEndScaleMax: 0.52,
      streakWidthMin: 0.0052,
      streakWidthMax: 0.0096,
      deoxygenated: !isAlive,
    };
  }

  // Entry wound: compact tight back-spatter cone (±22°), shorter reach (0.3–0.85 m)
  const entryScale = asymOn ? 1.0 : 1.15;
  return {
    mistCount: cfg.mistAndStreaksEnabled ? Math.round(clamp(6 * mistMult * entryScale, 1, 14)) : 0,
    streakCount: cfg.mistAndStreaksEnabled ? Math.round(clamp(8 * anat.streakScale * pmScale * entryScale * ke, 1, 16)) : 0,
    dropCount: Math.round(clamp(4 * anat.dropScale * pmScale, 1, 7)),
    coneHalfAngleRad: (22 * Math.PI) / 180,
    speedMin: 1.5 * velMult,
    speedMax: 3.4 * velMult,
    mistSpeedMin: 2.2 * velMult,
    mistSpeedMax: 5.2 * velMult,
    mistEndScaleMin: 0.28,
    mistEndScaleMax: 0.42,
    streakWidthMin: 0.0044,
    streakWidthMax: 0.0076,
    deoxygenated: !isAlive,
  };
}

export interface DecalShapeResult {
  tileIndex: number; // 0..15
  aspect: number; // length / width (>= 1.0)
  yawRad: number; // world Y rotation aligning long axis (+Z) along travel
  baseSizeM: number;
  slope: number;
}

/**
 * Forensic impact-angle shaping for floor decals:
 * - Near-vertical drip (slope < 0.35): round/scalloped tiles 0–3, aspect 1:1.0–1.25, random yaw
 * - Angled spray (slope > 0.70): elongated teardrop/satellite tiles 4–15, aspect 1:2.0–4.8, oriented atan2(vx, vz)
 */
export function classifyDecalImpact(
  vx: number,
  vy: number,
  vz: number,
  r01a: number,
  r01b: number,
  baseSizeM = 0.085,
): DecalShapeResult {
  const horiz = Math.hypot(vx, vz);
  const slope = horiz / Math.max(Math.abs(vy), 0.25);

  if (slope < 0.35) {
    const tileIndex = Math.min(3, Math.floor(r01a * 4));
    const aspect = 1.0 + r01b * 0.25;
    return {
      tileIndex,
      aspect,
      yawRad: r01b * Math.PI * 2,
      baseSizeM,
      slope,
    };
  }

  if (slope > 0.7) {
    const tileIndex = 4 + Math.min(11, Math.floor(r01a * 12));
    const slopeT = clamp((slope - 0.7) / 2.2, 0, 1);
    const aspect = 2.0 + slopeT * 2.1 + r01b * 0.7; // strictly 1:2.0 .. 1:4.8!
    return {
      tileIndex,
      aspect: Math.min(4.8, aspect),
      yawRad: Math.atan2(vx, vz),
      baseSizeM,
      slope,
    };
  }

  // Intermediate oblique drop (0.35 .. 0.70)
  const blend = (slope - 0.35) / 0.35;
  const tileIndex = blend > 0.5 ? 4 + Math.min(5, Math.floor(r01a * 6)) : Math.min(3, Math.floor(r01a * 4));
  const aspect = 1.25 + blend * 0.75 + r01b * 0.2;
  return {
    tileIndex,
    aspect,
    yawRad: horiz > 0.05 ? Math.atan2(vx, vz) : r01b * Math.PI * 2,
    baseSizeM,
    slope,
  };
}

/**
 * Computes physically grounded viscous pool radius over age:
 * - Fast initial surge: 0..4 s -> ~0.18–0.34 m radius
 * - Slow creeping expansion: 4..28 s -> ~0.35–0.65 m depending on wound zone
 * - Plateau + coagulation darkening: 28..55 s
 */
export function computePoolRadiusM(
  ageS: number,
  maxRadiusM: number,
  growthRate = 1.0,
): number {
  const effAge = Math.max(0, ageS) * Math.max(0.2, Math.min(2.5, growthRate));
  const cappedMax = Math.max(0.22, Math.min(0.68, maxRadiusM));
  const surgeTarget = Math.min(cappedMax * 0.56, 0.34);

  if (effAge <= 4.0) {
    const t = effAge / 4.0;
    // Ease-out viscous surge starting from 0.085 m puddle emerging around resting bone
    const ease = 1 - Math.pow(1 - t, 2.4);
    return 0.085 + (surgeTarget - 0.085) * ease;
  }
  const creepT = Math.min(1, (effAge - 4.0) / 24.0);
  const creepEase = 1 - Math.pow(1 - creepT, 1.65);
  return surgeTarget + (cappedMax - surgeTarget) * creepEase;
}

export function computeCoagulationAgeFactor(ageS: number): number {
  if (ageS <= 25) return 0;
  return Math.min(1, (ageS - 25) / 30); // full dried outer rim shift over 25..55 s
}

/**
 * Projects world -Y direction into a bone-local surface tangent plane for gravity drip trickles.
 * Returns normalized 2D tangent vector (tx, ty) in wound-quad UV space & downward steepness (0..1).
 * If surface faces upward (normal aligned with +Y) or trickle would run uphill, steepness drops cleanly to 0.
 */
export function projectDownhillTangent(
  downLocalX: number,
  downLocalY: number,
  downLocalZ: number,
  normX: number,
  normY: number,
  normZ: number,
  rightX: number,
  rightY: number,
  rightZ: number,
  upX: number,
  upY: number,
  upZ: number,
): { dirU: number; dirV: number; steepness: number } {
  const dotN = downLocalX * normX + downLocalY * normY + downLocalZ * normZ;
  const px = downLocalX - normX * dotN;
  const py = downLocalY - normY * dotN;
  const pz = downLocalZ - normZ * dotN;
  const len = Math.hypot(px, py, pz);
  if (len < 0.14) {
    return { dirU: 0, dirV: -1, steepness: 0 };
  }
  const ux = px / len;
  const uy = py / len;
  const uz = pz / len;
  return {
    dirU: ux * rightX + uy * rightY + uz * rightZ,
    dirV: ux * upX + uy * upY + uz * upZ,
    steepness: Math.min(1, len),
  };
}

/**
 * Safe velocity stretch ratio for Tier-2 fluid ribbons: `clamp(1.0 + speed * 0.55, 1.8, 9.5)`.
 */
export function computeStreakStretchRatio(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 1.8;
  return Math.max(1.8, Math.min(9.5, 1.0 + speed * 0.55));
}

export function getRingFloorY(baseY: number, slotIndex: number, stepY: number): number {
  return baseY + Math.max(0, slotIndex) * stepY;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
