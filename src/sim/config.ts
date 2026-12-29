export type GameMode = 'title' | 'playing' | 'paused';
export type FireMode = 'semi' | 'auto';
export type HudPreset = 'zero' | 'minimal' | 'lab';
export type BodySide = 'center' | 'left' | 'right';

export type BodyPart =
  | 'head'
  | 'torso'
  | 'pelvis'
  | 'upperArmL'
  | 'upperArmR'
  | 'forearmL'
  | 'forearmR'
  | 'thighL'
  | 'thighR'
  | 'shinL'
  | 'shinR';

export interface SimParams {
  timeScale: number; // 0.05..1.0
  physicsPaused: boolean;
  gravity: number; // m/s^2 (default -9.81)
  bulletImpulse: number; // N*s realistic 9x19mm lethal knock (8..14 typical)
  corpseImpulseScale: number; // multiplier on lying corpses (0.05..1.0, default 0.22 => ~2–4 N*s)
  headTorqueScale: number; // multiplier on head hit torque (0.2..1.5, default 0.55)
  corpseGroundDamping: number; // angular damping when resting on floor (0.2..1.0, default 0.78)
  jointDamping: number; // angular damping (0.50 default for dynamic bones)
  muscleDecayTime: number;
  recoilStrength: number; // multiplier on weapon/camera recoil
  keepCorpses: boolean;
  maxCorpses: number;
  fireMode: FireMode;
  showHitboxes: boolean;
  showJoints: boolean;
  showCom: boolean;
  showRays: boolean;
  showHitLabels: boolean;
  // Bodycam / Unrecord handheld camera controls
  bodycamMode: boolean; // decoupled gun-leads/camera-chases free-aim
  freeAimDeadzoneDeg: number; // ±yaw deg (pitch is ~71% of yaw)
  cameraLag: number; // 0.2..2.0 lag strength
  handheldShake: number; // 0..2.0 breathing + tremor + roll + heel-strike
  bodycamFov: number; // 70..95 degrees (hipfire)
  opticsEnabled: boolean; // lightweight vignette + grain + muzzle exposure flare
  showCrosshair: boolean; // hidden by default in Bodycam mode
  showLaser: boolean; // optional subtle barrel-aligned dot
  // Chapter 17: Zero-HUD Diegetic Realism
  hudPreset: HudPreset; // 'zero' (default pure footage) | 'minimal' | 'lab'
  bodycamStamp: boolean; // optional subtle recording stamp (OFF by default)
  bodycamStampOpacity: number; // 0.2..1.0 (default 0.85)
}

export const DEFAULT_SIM_PARAMS: SimParams = {
  timeScale: 1.0,
  physicsPaused: false,
  gravity: -9.81,
  bulletImpulse: 11.0,
  corpseImpulseScale: 0.22, // ~2.4 N*s realistic 9x19 deadweight twitch
  headTorqueScale: 0.55,
  corpseGroundDamping: 0.78,
  jointDamping: 0.50,
  muscleDecayTime: 0.50,
  recoilStrength: 1.0,
  keepCorpses: true,
  maxCorpses: 5,
  fireMode: 'semi',
  showHitboxes: false,
  showJoints: false,
  showCom: false,
  showRays: false,
  showHitLabels: false,
  bodycamMode: true,
  freeAimDeadzoneDeg: 7.0,
  cameraLag: 1.0,
  handheldShake: 1.0,
  bodycamFov: 88,
  opticsEnabled: true,
  showCrosshair: false,
  showLaser: false,
  hudPreset: 'zero',
  bodycamStamp: false,
  bodycamStampOpacity: 0.85,
};

// Fixed physics timestep & delta clamp
export const FIXED_DT = 1 / 120;
export const MAX_SUBSTEPS = 4;
export const MAX_FRAME_DT = 0.05;

// Stabilized Gauss-Seidel solver tuning
export const SOLVER_ITERATIONS = 30;
export const SOLVER_TOLERANCE = 0.0001;

// Ground contact material (heavy wet deadweight, zero bouncy hollow wood)
export const GROUND_RESTITUTION = 0.02;
export const GROUND_FRICTION = 0.88;
export const GROUND_STIFFNESS = 5e6;
export const GROUND_RELAXATION = 4;

// Dynamic bone damping
export const DYNAMIC_LINEAR_DAMPING = 0.15;
export const DYNAMIC_ANGULAR_DAMPING = 0.48;

// Post-step sanity clamps
export const MAX_BONE_LINEAR_SPEED = 5.5;
export const MAX_BONE_ANGULAR_SPEED = 8.0;
export const MAX_HANDOFF_SPEED = 2.2;

// Explicit power-of-2 collision filter bitmasks
export const GRP_FLOOR = 1;
export const GRP_LIVE = 2;
export const GRP_CORPSE = 4;
export const GRP_CASING = 8;
export const MASK_BULLET_RAYCAST = GRP_FLOOR | GRP_LIVE | GRP_CORPSE;

// Deterministic object pool / ring-buffer limits
export const MAX_BULLET_HOLES = 120;
export const MAX_BLOOD_DECALS = 150;
export const MAX_BLOOD_POOLS = 10;
export const MAX_WOUND_DECALS = 120;
export const MAX_CASINGS = 50;
export const MAX_DROPLETS = 160;
export const MAX_DUST = 56;
export const MAX_TRACERS = 12;
export const MAX_DEBUG_RAYS = 5;

// Range geometry & player specs
export const EYE_HEIGHT = 1.66;
export const TARGET_SPAWN_Z = -18.0;
export const MIN_SPAWN_CLEARANCE = 1.3;
export const WALK_SPEED = 4.1;
export const SPRINT_SPEED = 6.8;
export const ADS_SPEED = 2.05;
export const HIP_FOV = 84;
export const ADS_FOV = 54;
export const WORLD_HALF_X = 24;
export const WORLD_MIN_Z = -26;
export const WORLD_MAX_Z = 22;

// Weapon specs (PTR 9CT SBR, 9x19mm)
export const RIFLE_SCALE = 0.105;
export const MAX_AMMO = 30;
export const WEAPON_RPM = 800;
export const RELOAD_DURATION = 1.42;
export const MUZZLE_VELOCITY = 375;

// Compressed adjacent mass ratios (<= 3.55:1 for Gauss-Seidel stability, ~82 kg total)
export const SEGMENT_MASS: Record<BodyPart, number> = {
  torso: 16.0,
  pelvis: 14.0,
  thighL: 9.0,
  thighR: 9.0,
  head: 6.0,
  shinL: 6.0,
  shinR: 6.0,
  upperArmL: 4.5,
  upperArmR: 4.5,
  forearmL: 3.5,
  forearmR: 3.5,
};

export const RAGDOLL_TOTAL_MASS = Object.values(SEGMENT_MASS).reduce((a, b) => a + b, 0);

export const SEGMENT_HALF_EXTENTS: Record<BodyPart, [number, number, number]> = {
  pelvis: [0.165, 0.09, 0.11],
  torso: [0.185, 0.24, 0.118],
  head: [0.08, 0.11, 0.09],
  upperArmL: [0.052, 0.14, 0.052],
  upperArmR: [0.052, 0.14, 0.052],
  forearmL: [0.044, 0.15, 0.044],
  forearmR: [0.044, 0.15, 0.044],
  thighL: [0.074, 0.22, 0.078],
  thighR: [0.074, 0.22, 0.078],
  shinL: [0.058, 0.24, 0.064],
  shinR: [0.058, 0.24, 0.064],
};

// Rest bone center positions relative to target spawn root (originX, 0, originZ)
// Exact ground contact: shin center y=0.24 - halfY 0.24 = 0.000
export const SEGMENT_REST_POS: Record<BodyPart, [number, number, number]> = {
  pelvis: [0, 0.97, 0],
  torso: [0, 1.30, 0],
  head: [0, 1.66, 0],
  upperArmL: [0.242, 1.34, 0],
  upperArmR: [-0.242, 1.34, 0],
  forearmL: [0.242, 1.05, 0],
  forearmR: [-0.242, 1.05, 0],
  thighL: [0.105, 0.70, 0],
  thighR: [-0.105, 0.70, 0],
  shinL: [0.105, 0.24, 0],
  shinR: [-0.105, 0.24, 0],
};

export const PART_DAMAGE: Record<BodyPart, number> = {
  head: 100,
  torso: 38,
  pelvis: 28,
  upperArmL: 22,
  upperArmR: 22,
  forearmL: 16,
  forearmR: 16,
  thighL: 26,
  thighR: 26,
  shinL: 20,
  shinR: 20,
};

export const BODY_PART_LABELS: Record<BodyPart, string> = {
  head: 'HEAD',
  torso: 'TORSO',
  pelvis: 'PELVIS',
  upperArmL: 'L. SHOULDER',
  upperArmR: 'R. SHOULDER',
  forearmL: 'L. ARM',
  forearmR: 'R. ARM',
  thighL: 'L. THIGH',
  thighR: 'R. THIGH',
  shinL: 'L. LEG',
  shinR: 'R. LEG',
};

export const BODY_PART_SIDE: Record<BodyPart, BodySide> = {
  head: 'center',
  torso: 'center',
  pelvis: 'center',
  upperArmL: 'left',
  upperArmR: 'right',
  forearmL: 'left',
  forearmR: 'right',
  thighL: 'left',
  thighR: 'right',
  shinL: 'left',
  shinR: 'right',
};

export interface DiscreteHudState {
  mode: GameMode;
  ammo: number;
  maxAmmo: number;
  isReloading: boolean;
  fireMode: FireMode;
  shots: number;
  hits: number;
  kills: number;
  headshots: number;
  targetHp: number;
  targetAlive: boolean;
  corpseCount: number;
  muted: boolean;
  debugOpen: boolean;
  showHitLabels: boolean;
  bodycamMode: boolean;
  opticsEnabled: boolean;
  showCrosshair: boolean;
  showLaser: boolean;
  hudPreset: HudPreset;
  bodycamStamp: boolean;
  bodycamStampOpacity: number;
  lastHitPart: string | null;
  lastHitHeadshot: boolean;
}
