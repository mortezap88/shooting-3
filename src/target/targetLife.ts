export type StanceArchetype = 'casual' | 'guarded' | 'tense';
export type AwarenessState = 'casual' | 'alert' | 'threatened';
export type ForceAwarenessMode = 'auto' | AwarenessState;
export type CloseRangeReaction = 'freeze' | 'hand_raise' | 'lean_back';

export interface Ch9TargetConfig {
  awarenessAi: boolean;
  contrappostoEnabled: boolean;
  closeRangeGuard: boolean;
  showGazeRay: boolean;
  forceAwareness: ForceAwarenessMode;
  breathingScale: number; // 0..2.0 (default 1.0)
}

export const DEFAULT_CH9_TARGET_CONFIG: Ch9TargetConfig = {
  awarenessAi: true,
  contrappostoEnabled: true,
  closeRangeGuard: true,
  showGazeRay: false,
  forceAwareness: 'auto',
  breathingScale: 1.0,
};

export interface Ch9Telemetry {
  archetype: StanceArchetype;
  awareness: AwarenessState;
  buildScale: number;
  breathBpm: number;
  threat: number;
  liveCount: number;
  geomCount: number;
  texCount: number;
}

export interface TargetProfile {
  archetype: StanceArchetype;
  buildScale: number; // 0.95..1.05 (±5%)
  paletteIndex: number;
  dominantSide: 1 | -1; // +1 = weight on left (+X), -1 = weight on right (-X)
  restBreathBpm: number; // 12..18 br/min
  closeReaction: CloseRangeReaction;
  stanceAsym: number; // 0.7..1.25 subtle per-target randomization
  seed: number;
}

export interface TargetLifeInputs {
  rootX: number;
  rootZ: number;
  headWorldX: number;
  headWorldY: number;
  headWorldZ: number;
  chestWorldX: number;
  chestWorldY: number;
  chestWorldZ: number;
  playerX: number;
  playerY: number;
  playerZ: number;
  barrelRayOriginX: number;
  barrelRayOriginY: number;
  barrelRayOriginZ: number;
  barrelRayDirX: number;
  barrelRayDirY: number;
  barrelRayDirZ: number;
  laserActive: boolean;
  playerHasGun: boolean;
  // Optional Ch.10 injury modifiers (defaults to 1.0 when absent)
  breathRateMult?: number;
  breathAmpMult?: number;
  gazeTrackMult?: number;
}

export interface TargetLifePoseOutput {
  facingYaw: number;
  pelvisShiftX: number;
  pelvisShiftZ: number;
  pelvisDropY: number;
  pelvisPitch: number;
  pelvisRoll: number;
  pelvisYaw: number;
  torsoPitch: number;
  torsoRoll: number;
  torsoYaw: number;
  chestExpand: number;
  shoulderRiseY: number;
  headPitch: number;
  headYaw: number;
  headRoll: number;
  eyeYaw: number;
  eyePitch: number;
  blink: number; // 0 = open, 1 = closed
  armPitchL: number;
  armPitchR: number;
  armRollL: number;
  armRollR: number;
  elbowBendL: number;
  elbowBendR: number;
  thighPitchL: number;
  thighPitchR: number;
  thighYawL: number;
  thighYawR: number;
  thighRollL: number;
  thighRollR: number;
  kneeFlexL: number;
  kneeFlexR: number;
  awareness: AwarenessState;
  threat: number;
  breathBpm: number;
  autoFacing: boolean;
}

const DEG2RAD = Math.PI / 180;

export const GAZE_EYE_MAX_YAW = 18 * DEG2RAD;
export const GAZE_EYE_MAX_PITCH = 12 * DEG2RAD;
export const GAZE_HEAD_MAX_YAW = 48 * DEG2RAD;
export const GAZE_HEAD_MIN_PITCH = -28 * DEG2RAD;
export const GAZE_HEAD_MAX_PITCH = 32 * DEG2RAD;
export const GAZE_TORSO_MAX_YAW = 24 * DEG2RAD;
export const GAZE_AUTO_FACE_THRESHOLD = 55 * DEG2RAD;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Wraps any angle strictly into [-PI, +PI] to eliminate ±180° flips & snaps!
 */
export function wrapAngle(rad: number): number {
  let a = (rad + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function hash1D(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Lightweight inline 1D smooth Hermite noise in [-1, +1] for non-repeating idle sway.
 */
export function smoothHermiteNoise1D(t: number, seed: number): number {
  const x = t + seed * 17.31;
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3.0 - 2.0 * f);
  const a = hash1D(i) * 2.0 - 1.0;
  const b = hash1D(i + 1) * 2.0 - 1.0;
  return a + (b - a) * u;
}

/**
 * Deterministic PRNG helper for seeded target archetype & build variation.
 */
function seededUnit(seed: number, salt: number): number {
  return hash1D(seed * 19.37 + salt * 73.11);
}

export function pickTargetProfile(entityId: number): TargetProfile {
  const rArch = seededUnit(entityId, 1);
  const archetype: StanceArchetype = rArch < 0.44 ? 'casual' : rArch < 0.78 ? 'guarded' : 'tense';
  const buildScale = 0.95 + seededUnit(entityId, 2) * 0.10; // ±5% (~1.71..1.89 m)
  const paletteIndex = Math.floor(seededUnit(entityId, 3) * 4) % 4;
  const dominantSide: 1 | -1 = seededUnit(entityId, 4) < 0.5 ? 1 : -1;
  const restBreathBpm = 12 + seededUnit(entityId, 5) * 6; // 12..18 br/min
  const rReact = seededUnit(entityId, 6);
  const closeReaction: CloseRangeReaction =
    rReact < 0.34 ? 'freeze' : rReact < 0.70 ? 'hand_raise' : 'lean_back';
  const stanceAsym = 0.78 + seededUnit(entityId, 7) * 0.42;
  return {
    archetype,
    buildScale,
    paletteIndex,
    dominantSide,
    restBreathBpm,
    closeReaction,
    stanceAsym,
    seed: entityId * 1.6180339,
  };
}

/**
 * Pure zero-alloc point-to-ray distance (clamped t >= 0 along ray).
 */
export function pointToRayDistance(
  px: number,
  py: number,
  pz: number,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
): { dist: number; along: number } {
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq < 1e-8) {
    return { dist: Math.hypot(px - ox, py - oy, pz - oz), along: 0 };
  }
  const invLen = 1 / Math.sqrt(lenSq);
  const ndx = dx * invLen;
  const ndy = dy * invLen;
  const ndz = dz * invLen;
  const wx = px - ox;
  const wy = py - oy;
  const wz = pz - oz;
  const along = Math.max(0, wx * ndx + wy * ndy + wz * ndz);
  const cx = ox + ndx * along;
  const cy = oy + ndy * along;
  const cz = oz + ndz * along;
  return { dist: Math.hypot(px - cx, py - cy, pz - cz), along };
}

export interface GazeSolution {
  wrappedYaw: number;
  eyeYaw: number;
  eyePitch: number;
  headYaw: number;
  headPitch: number;
  torsoYaw: number;
  shouldAutoFace: boolean;
}

/**
 * Angle-wrapped gaze hierarchy (NO owl necks & NO ±180° snaps!).
 * - Eyes: ±18° yaw / ±12° pitch
 * - Neck/Head: ±48° yaw / -28°..+32° pitch
 * - Upper Torso: ~40% of leftover angle clamped ±24° yaw
 * - Auto-Face: triggers ONLY when |wrappedYaw| > 55°
 */
export function solveGazeHierarchy(rawRelYaw: number, rawPitch: number): GazeSolution {
  const wrappedYaw = wrapAngle(rawRelYaw);
  const clampedPitch = clamp(rawPitch, -Math.PI * 0.45, Math.PI * 0.45);

  const torsoShare = clamp(wrappedYaw * 0.40, -GAZE_TORSO_MAX_YAW, GAZE_TORSO_MAX_YAW);
  const leftoverForHead = wrappedYaw - torsoShare;
  const headYaw = clamp(leftoverForHead, -GAZE_HEAD_MAX_YAW, GAZE_HEAD_MAX_YAW);
  const leftoverForEyes = wrappedYaw - (torsoShare + headYaw);
  const eyeYaw = clamp(leftoverForEyes + headYaw * 0.14, -GAZE_EYE_MAX_YAW, GAZE_EYE_MAX_YAW);

  const headPitch = clamp(clampedPitch * 0.82, GAZE_HEAD_MIN_PITCH, GAZE_HEAD_MAX_PITCH);
  const eyePitch = clamp(clampedPitch - headPitch, -GAZE_EYE_MAX_PITCH, GAZE_EYE_MAX_PITCH);

  return {
    wrappedYaw,
    eyeYaw,
    eyePitch,
    headYaw,
    headPitch,
    torsoYaw: torsoShare,
    shouldAutoFace: Math.abs(wrappedYaw) > GAZE_AUTO_FACE_THRESHOLD,
  };
}

/**
 * Smooth ~110 ms eyelid blink curve (0 = fully open, 1 = fully closed).
 */
export function computeBlinkAmount(blinkElapsedSec: number, durationSec = 0.11): number {
  if (blinkElapsedSec < 0 || blinkElapsedSec > durationSec) return 0;
  const u = blinkElapsedSec / Math.max(0.02, durationSec);
  if (u < 0.45) {
    const t = u / 0.45;
    return t * t * (3 - 2 * t);
  }
  const t = (u - 0.45) / 0.55;
  const s = t * t * (3 - 2 * t);
  return 1 - s;
}

/**
 * Exact foot-plane grounding shift so the lowest boot sole sits strictly flush on y = 0.000 m.
 */
export function computeFootGroundingShift(leftSoleMinY: number, rightSoleMinY: number): number {
  const lowest = Math.min(leftSoleMinY, rightSoleMinY);
  return Number.isFinite(lowest) ? -lowest : 0;
}

interface Spring1D {
  x: number;
  v: number;
}

function stepSpring(s: Spring1D, target: number, k: number, d: number, dt: number): void {
  const a = (target - s.x) * k - s.v * d;
  s.v += a * dt;
  s.x += s.v * dt;
}

export class TargetLifeController {
  public readonly profile: TargetProfile;
  public facingYaw = 0; // local +Z faces player spawned at z=0 when target is at z=-18
  public awareness: AwarenessState = 'casual';
  public threat = 0; // smoothed 0..1
  public breathBpm: number;

  private breathPhase = 0;
  private blinkTimer = 0;
  private blinkElapsed = -1;
  private startleTimer = 0;
  private startleDuration = 0.24;
  private recentGunshotThreat = 0;
  private wanderTimer = 0;
  private wanderYaw = 0;
  private wanderPitch = 0;
  private stepBobPhase = 0;
  private autoFacing = false;

  private readonly sHeadYaw: Spring1D = { x: 0, v: 0 };
  private readonly sHeadPitch: Spring1D = { x: 0, v: 0 };
  private readonly sTorsoYaw: Spring1D = { x: 0, v: 0 };
  private readonly sEyeYaw: Spring1D = { x: 0, v: 0 };
  private readonly sEyePitch: Spring1D = { x: 0, v: 0 };
  private readonly sHandGuard: Spring1D = { x: 0, v: 0 };
  private readonly sBrace: Spring1D = { x: 0, v: 0 };

  public readonly out: TargetLifePoseOutput = {
    facingYaw: 0,
    pelvisShiftX: 0,
    pelvisShiftZ: 0,
    pelvisDropY: 0,
    pelvisPitch: 0,
    pelvisRoll: 0,
    pelvisYaw: 0,
    torsoPitch: 0,
    torsoRoll: 0,
    torsoYaw: 0,
    chestExpand: 0,
    shoulderRiseY: 0,
    headPitch: 0,
    headYaw: 0,
    headRoll: 0,
    eyeYaw: 0,
    eyePitch: 0,
    blink: 0,
    armPitchL: 0,
    armPitchR: 0,
    armRollL: 0,
    armRollR: 0,
    elbowBendL: 0.26,
    elbowBendR: 0.26,
    thighPitchL: 0,
    thighPitchR: 0,
    thighYawL: 0,
    thighYawR: 0,
    thighRollL: 0,
    thighRollR: 0,
    kneeFlexL: 0.08,
    kneeFlexR: 0.08,
    awareness: 'casual',
    threat: 0,
    breathBpm: 14,
    autoFacing: false,
  };

  constructor(entityId: number) {
    this.profile = pickTargetProfile(entityId);
    this.breathBpm = this.profile.restBreathBpm;
    this.breathPhase = seededUnit(entityId, 11) * Math.PI * 2;
    this.blinkTimer = 2.0 + seededUnit(entityId, 12) * 3.0;
    this.wanderTimer = 1.4 + seededUnit(entityId, 13) * 2.2;
  }

  public triggerStartle(strength = 1.0): void {
    const s = clamp(strength, 0.25, 1.5);
    this.startleDuration = 0.18 + 0.10 * Math.min(1, s);
    this.startleTimer = this.startleDuration;
    this.recentGunshotThreat = Math.max(this.recentGunshotThreat, Math.min(1.0, 0.72 * s));
    // Immediate reflex blink!
    if (this.blinkElapsed < 0 || this.blinkElapsed > 0.06) {
      this.blinkElapsed = 0;
    }
  }

  public step(
    dt: number,
    simTime: number,
    inputs: TargetLifeInputs,
    config: Ch9TargetConfig,
  ): TargetLifePoseOutput {
    const safeDt = clamp(dt, 0, 0.05);
    const out = this.out;
    const p = this.profile;

    // -------------------------------------------------------------------------
    // 1. Lightweight 3-Tier Situational Awareness (pure point-to-ray math!)
    // -------------------------------------------------------------------------
    this.recentGunshotThreat = Math.max(0, this.recentGunshotThreat - safeDt * 0.24);
    if (this.startleTimer > 0) this.startleTimer = Math.max(0, this.startleTimer - safeDt);

    const dxP = inputs.playerX - inputs.rootX;
    const dyP = inputs.playerY - inputs.headWorldY;
    const dzP = inputs.playerZ - inputs.rootZ;
    const distP = Math.hypot(dxP, dzP);

    let desiredAwareness: AwarenessState = 'casual';
    let targetThreat = 0;

    if (config.forceAwareness !== 'auto') {
      desiredAwareness = config.forceAwareness;
      targetThreat = desiredAwareness === 'threatened' ? 0.9 : desiredAwareness === 'alert' ? 0.42 : 0.06;
    } else if (config.awarenessAi) {
      const barrelChest = pointToRayDistance(
        inputs.chestWorldX, inputs.chestWorldY, inputs.chestWorldZ,
        inputs.barrelRayOriginX, inputs.barrelRayOriginY, inputs.barrelRayOriginZ,
        inputs.barrelRayDirX, inputs.barrelRayDirY, inputs.barrelRayDirZ,
      );
      const barrelHead = pointToRayDistance(
        inputs.headWorldX, inputs.headWorldY, inputs.headWorldZ,
        inputs.barrelRayOriginX, inputs.barrelRayOriginY, inputs.barrelRayOriginZ,
        inputs.barrelRayDirX, inputs.barrelRayDirY, inputs.barrelRayDirZ,
      );
      const minAimDist = Math.min(barrelChest.dist, barrelHead.dist);

      const aimedAtByBarrel = inputs.playerHasGun && distP < 10.0 && minAimDist < 0.55;
      const aimedAtByLaser = inputs.laserActive && minAimDist < 0.28;
      const closeBarrelStare = inputs.playerHasGun && distP < 5.5 && minAimDist < 0.85;

      if (aimedAtByBarrel || aimedAtByLaser || closeBarrelStare || this.recentGunshotThreat > 0.35) {
        desiredAwareness = 'threatened';
        targetThreat = Math.max(0.76, this.recentGunshotThreat, closeBarrelStare ? 0.96 : 0.80);
      } else if (distP < 12.0 || this.recentGunshotThreat > 0.08) {
        desiredAwareness = 'alert';
        targetThreat = Math.max(0.28, (1.0 - clamp(distP / 12.0, 0, 1)) * 0.55, this.recentGunshotThreat);
      } else {
        desiredAwareness = 'casual';
        targetThreat = 0.0;
      }
    }

    this.awareness = desiredAwareness;
    const threatAlpha = targetThreat > this.threat ? Math.min(1, safeDt * 7.5) : Math.min(1, safeDt * 1.4);
    this.threat += (targetThreat - this.threat) * threatAlpha;

    // -------------------------------------------------------------------------
    // 2. Asymmetric Breathing (12-18 resting, +40% -> 24-32 br/min Threatened, ragged when injured!)
    // -------------------------------------------------------------------------
    const bRateMult = clamp(inputs.breathRateMult ?? 1.0, 0.5, 2.5);
    const bAmpMult = clamp(inputs.breathAmpMult ?? 1.0, 0.5, 2.5);
    const baseBpm = p.archetype === 'tense' ? Math.max(15.5, p.restBreathBpm) : p.restBreathBpm;
    const threatenedBpm = Math.max(24, Math.min(32, baseBpm * 1.45 + 5.0));
    const targetBpm = (baseBpm + (threatenedBpm - baseBpm) * this.threat) * bRateMult;
    this.breathBpm += (targetBpm - this.breathBpm) * Math.min(1, safeDt * 2.5);
    this.breathPhase += (this.breathBpm / 60) * Math.PI * 2 * safeDt;
    const bScale = clamp(config.breathingScale, 0, 2.0) * bAmpMult;
    // Asymmetric inhale slightly quicker than exhale
    const rawB = Math.sin(this.breathPhase);
    const breathWave = rawB + 0.16 * Math.sin(this.breathPhase * 2 - 0.6);

    // -------------------------------------------------------------------------
    // 3. Natural Eyelid Blinking (every 2.5-5.5 s, ~110 ms close/open)
    // -------------------------------------------------------------------------
    if (this.blinkElapsed >= 0) {
      this.blinkElapsed += safeDt;
      if (this.blinkElapsed > 0.11) {
        this.blinkElapsed = -1;
        this.blinkTimer = 2.5 + Math.random() * 3.0;
      }
    } else {
      this.blinkTimer -= safeDt;
      if (this.blinkTimer <= 0) {
        this.blinkElapsed = 0;
      }
    }
    const blink = computeBlinkAmount(this.blinkElapsed, 0.11);

    // -------------------------------------------------------------------------
    // 4. Startle Flinch & Close-Range Defensive Reaction
    // -------------------------------------------------------------------------
    let startleNorm = 0;
    if (this.startleTimer > 0 && this.startleDuration > 0) {
      const u = 1 - this.startleTimer / this.startleDuration; // 0 -> 1 over flinch
      const attack = Math.min(1, u / 0.14);
      const decay = Math.pow(Math.max(0, 1 - u), 1.35);
      startleNorm = attack * decay * 1.35;
      if (startleNorm > 1) startleNorm = 1;
    }

    const closeRangeThreat = config.closeRangeGuard && this.awareness === 'threatened' && distP < 5.5;
    const guardTarget = closeRangeThreat && p.closeReaction === 'hand_raise' ? 1.0 : 0.0;
    const braceTarget = this.awareness === 'threatened' ? 1.0 : this.awareness === 'alert' ? 0.35 : 0.0;
    stepSpring(this.sHandGuard, guardTarget, 52, 9.5, safeDt);
    stepSpring(this.sBrace, braceTarget, 38, 8.5, safeDt);

    const leanBackActive = closeRangeThreat && p.closeReaction === 'lean_back' ? 1.0 : 0.0;

    // -------------------------------------------------------------------------
    // 5. Angle-Wrapped Gaze Hierarchy & Smooth Root Auto-Face (>55°)
    // -------------------------------------------------------------------------
    let desiredRelYaw = 0;
    let desiredPitch = 0;
    this.autoFacing = false;

    if (this.awareness === 'casual' || !config.awarenessAi) {
      this.wanderTimer -= safeDt;
      if (this.wanderTimer <= 0) {
        this.wanderTimer = 2.2 + Math.random() * 3.0;
        this.wanderYaw = (Math.random() - 0.5) * 0.52;
        this.wanderPitch = (Math.random() - 0.5) * 0.16;
      }
      desiredRelYaw = this.wanderYaw;
      desiredPitch = this.wanderPitch;
    } else {
      const worldYawToPlayer = Math.atan2(dxP, dzP);
      desiredRelYaw = wrapAngle(worldYawToPlayer - this.facingYaw);
      // Target forward is +Z: positive X Euler rotation tilts +Z DOWN toward -Y!
      desiredPitch = -Math.atan2(dyP, Math.max(0.25, distP));
    }

    const gaze = solveGazeHierarchy(desiredRelYaw, desiredPitch);
    if (this.awareness !== 'casual' && config.awarenessAi && gaze.shouldAutoFace) {
      this.autoFacing = true;
      const turnRate = this.awareness === 'threatened' ? 2.4 : 1.85;
      const maxStep = turnRate * safeDt;
      const deltaYaw = clamp(gaze.wrappedYaw, -maxStep, maxStep);
      this.facingYaw = wrapAngle(this.facingYaw + deltaYaw);
      this.stepBobPhase += safeDt * 7.5;
    }

    const gazeMult = clamp(inputs.gazeTrackMult ?? 1.0, 0.25, 1.2);
    stepSpring(this.sEyeYaw, gaze.eyeYaw, 190 * gazeMult, 22, safeDt);
    stepSpring(this.sEyePitch, gaze.eyePitch, 190 * gazeMult, 22, safeDt);
    stepSpring(this.sHeadYaw, gaze.headYaw, 68 * gazeMult, 12.5, safeDt);
    stepSpring(this.sHeadPitch, gaze.headPitch, 68 * gazeMult, 12.5, safeDt);
    stepSpring(this.sTorsoYaw, gaze.torsoYaw, 44 * gazeMult, 10.5, safeDt);

    // -------------------------------------------------------------------------
    // 6. Contrapposto Stance Archetypes + Hermite Idle Weight Drift
    // -------------------------------------------------------------------------
    const dom = p.dominantSide;
    const asym = p.stanceAsym;
    const drift = smoothHermiteNoise1D(simTime * 0.28, p.seed);
    const drift2 = smoothHermiteNoise1D(simTime * 0.19 + 4.1, p.seed);
    const tremor = this.threat > 0.55
      ? smoothHermiteNoise1D(simTime * 9.5, p.seed + 2.7) * 0.008 * (this.threat - 0.55)
      : 0;

    let pelShiftX = drift * 0.015;
    let pelShiftZ = 0;
    let pelDrop = 0;
    let pelTiltZ = 0;
    let pelYaw = 0;
    let pelPitch = 0;
    let torPitch = 0;
    let torRoll = 0;
    let elbowL = 0.28;
    let elbowR = 0.28;
    let armPitchBaseL = -0.05;
    let armPitchBaseR = -0.05;
    let armRollOut = 0.07;
    let thighPitchL = 0;
    let thighPitchR = 0;
    let thighYawL = 0;
    let thighYawR = 0;
    let thighRollL = 0;
    let thighRollR = 0;
    let kneeL = 0.07;
    let kneeR = 0.07;

    if (config.contrappostoEnabled) {
      if (p.archetype === 'casual') {
        // ~70% weight on dominant leg (4-6° soft knee unlock), free leg forward/outward (11-16° knee bend)
        pelShiftX += dom * 0.036 * asym;
        pelTiltZ = -dom * (4.0 * DEG2RAD) * asym; // pelvis drops gently on free side
        torRoll = dom * (5.2 * DEG2RAD) * asym; // ribcage counter-tilts opposite so head balances level
        pelYaw = -dom * (5.0 * DEG2RAD);
        armPitchBaseL = -0.07 + drift2 * 0.025;
        armPitchBaseR = -0.06 - drift2 * 0.025;
        elbowL = 0.26 + (dom === 1 ? 0.04 : 0.08);
        elbowR = 0.26 + (dom === -1 ? 0.04 : 0.08);
        armRollOut = 0.085;
        if (dom === 1) {
          kneeL = 5.0 * DEG2RAD + drift * 0.012;
          kneeR = 13.5 * DEG2RAD * asym;
          thighPitchR = -0.14 * asym;
          thighYawR = -16 * DEG2RAD;
          thighRollR = -0.06;
          thighYawL = 5 * DEG2RAD;
          pelDrop = -0.014;
        } else {
          kneeR = 5.0 * DEG2RAD - drift * 0.012;
          kneeL = 13.5 * DEG2RAD * asym;
          thighPitchL = -0.14 * asym;
          thighYawL = 16 * DEG2RAD;
          thighRollL = 0.06;
          thighYawR = -5 * DEG2RAD;
          pelDrop = -0.014;
        }
      } else if (p.archetype === 'guarded') {
        // Wider athletic base (~0.28-0.34 m), splayed toes (12-18°), knees bent 8-13°, forward torso lean
        pelDrop = -0.028;
        torPitch = 0.075;
        thighRollL = 0.095;
        thighRollR = -0.095;
        thighYawL = 15 * DEG2RAD;
        thighYawR = -15 * DEG2RAD;
        kneeL = 10.5 * DEG2RAD + drift * 0.012;
        kneeR = 10.5 * DEG2RAD - drift * 0.012;
        thighPitchL = -0.09;
        thighPitchR = -0.06;
        armRollOut = 0.14;
        elbowL = 0.36;
        elbowR = 0.36;
        armPitchBaseL = -0.10;
        armPitchBaseR = -0.10;
      } else {
        // Tense / Nervous: narrower defensive hunch, raised shoulders, tucked chin, tighter elbows
        pelDrop = -0.022;
        torPitch = 0.11;
        thighRollL = 0.03;
        thighRollR = -0.03;
        thighYawL = 7 * DEG2RAD;
        thighYawR = -7 * DEG2RAD;
        kneeL = 10 * DEG2RAD;
        kneeR = 12 * DEG2RAD;
        thighPitchR = -0.08;
        armRollOut = 0.035;
        elbowL = 0.44;
        elbowR = 0.44;
        armPitchBaseL = -0.12;
        armPitchBaseR = -0.12;
      }
    }

    const stepBob = this.autoFacing ? Math.abs(Math.sin(this.stepBobPhase)) * 0.012 : 0;
    const brace = this.sBrace.x;
    const guard = this.sHandGuard.x;

    const shoulderRise =
      (breathWave * 0.0065 * bScale) +
      (p.archetype === 'tense' ? 0.012 : 0) +
      brace * 0.010 +
      startleNorm * 0.024;

    out.facingYaw = this.facingYaw;
    out.pelvisShiftX = pelShiftX;
    out.pelvisShiftZ = pelShiftZ - leanBackActive * 0.03;
    out.pelvisDropY = pelDrop - brace * 0.024 - startleNorm * 0.028 + stepBob + breathWave * 0.0025 * bScale;
    out.pelvisPitch = pelPitch + brace * 0.04;
    out.pelvisRoll = pelTiltZ + drift * 0.010;
    out.pelvisYaw = pelYaw;

    out.torsoPitch =
      torPitch +
      breathWave * 0.013 * bScale +
      startleNorm * 0.14 -
      leanBackActive * 0.11 +
      brace * 0.03;
    out.torsoRoll = torRoll - drift * 0.010 + tremor * 0.6;
    out.torsoYaw = this.sTorsoYaw.x + tremor;
    out.chestExpand = breathWave * 0.026 * bScale * (1 + this.threat * 0.4);
    out.shoulderRiseY = shoulderRise;

    const chinTuck = p.archetype === 'tense' ? 0.10 : 0;
    out.headPitch = this.sHeadPitch.x + chinTuck + startleNorm * 0.22 + breathWave * 0.006 * bScale;
    out.headYaw = this.sHeadYaw.x + tremor * 1.4;
    out.headRoll = -torRoll * 0.65 + drift2 * 0.02;
    out.eyeYaw = this.sEyeYaw.x;
    out.eyePitch = this.sEyePitch.x;
    out.blink = blink;

    // Breathing drifts arms faintly outward; close-range hand_raise lifts palms halfway toward chest!
    const breathArmOut = breathWave * 0.012 * bScale;
    out.armPitchL = armPitchBaseL - guard * 0.62 - startleNorm * 0.28 + tremor * 0.8;
    out.armPitchR = armPitchBaseR - guard * 0.56 - startleNorm * 0.28 - tremor * 0.8;
    out.armRollL = armRollOut + breathArmOut + guard * 0.16;
    out.armRollR = -(armRollOut + breathArmOut + guard * 0.16);
    out.elbowBendL = elbowL + guard * 0.72 + startleNorm * 0.35;
    out.elbowBendR = elbowR + guard * 0.68 + startleNorm * 0.35;

    out.thighPitchL = thighPitchL - brace * 0.04;
    out.thighPitchR = thighPitchR - brace * 0.04;
    out.thighYawL = thighYawL;
    out.thighYawR = thighYawR;
    out.thighRollL = thighRollL;
    out.thighRollR = thighRollR;
    out.kneeFlexL = kneeL + brace * 0.06;
    out.kneeFlexR = kneeR + brace * 0.06;

    out.awareness = this.awareness;
    out.threat = this.threat;
    out.breathBpm = this.breathBpm;
    out.autoFacing = this.autoFacing;
    return out;
  }
}
