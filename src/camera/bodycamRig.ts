import * as THREE from 'three';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export const CH1_FIXED_DT = 1 / 120;
export const CH1_MAX_FRAME_DT = 0.05;
export const CH1_CLASSIC_EYE_HEIGHT = 1.68;

// Realistic chest-mount pitch limits & soft resistance zone (outer 10 deg)
export const CH1_MIN_PITCH = -72 * DEG2RAD; // looking down (-X rot)
export const CH1_MAX_PITCH = 68 * DEG2RAD; // looking up (+X rot)
export const CH1_PITCH_ZONE = 10 * DEG2RAD;
export const CH1_COMFORT_MIN_PITCH = -67 * DEG2RAD;
export const CH1_COMFORT_MAX_PITCH = 63 * DEG2RAD;

// Roll & Stop-Slop safety limits
const MAX_ROLL_RAD = 7 * DEG2RAD; // ±7°
const MAX_TURN_ROLL_TARGET = 0.105; // ~6° dynamic banking target clamp
const MAX_PITCH_TWIST = 2.2 * DEG2RAD; // ±2.2° max strap twist
const SLOP_MAX_PITCH = 1.2 * DEG2RAD;
const SLOP_MAX_YAW = 1.0 * DEG2RAD;
const SLOP_MAX_ROLL = 1.5 * DEG2RAD;
const SLOP_COOLDOWN = 0.12; // 120 ms cooldown between stop-rebound impulses

export interface BodycamMountConfig {
  enabled: boolean; // instant A/B toggle against classic 1.68m locked FPS
  mountX: number; // default -0.06 m (left chest strap)
  mountY: number; // default 1.36 m (upper sternum/chest height)
  mountZ: number; // default 0.18 m (applied as -mountZ so camera sits IN FRONT of spine axis!)
  staticStrapCantDeg: number; // default -1.4°
  rollBankScale: number; // default 1.0 (0..2.5)
  pitchTwistScale: number; // default 1.0 (0..2.0)
  inertiaScale: number; // default 1.0 (0..2.0; 0 = instant snap)
  stopSlopScale: number; // default 1.0 (0..2.0)
  idleDriftScale: number; // default 1.0 (0..2.5)
}

export const DEFAULT_CH1_MOUNT_CONFIG: BodycamMountConfig = {
  enabled: true,
  mountX: -0.06,
  mountY: 1.36,
  mountZ: 0.18,
  staticStrapCantDeg: -1.4,
  rollBankScale: 1.0,
  pitchTwistScale: 1.0,
  inertiaScale: 1.0,
  stopSlopScale: 1.0,
  idleDriftScale: 1.0,
};

export interface BodycamTelemetry {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  angVelDeg: number;
  breath: number;
  mountX: number;
  mountY: number;
  mountZ: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function safeFinite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/**
 * Deterministic seeded hash -> [-1, 1] for smooth 1D value/Hermite noise.
 * Zero allocations and zero repeating plain sine waves.
 */
function hash1D(n: number, seed: number): number {
  let x = (n * 374761393 + seed * 668265263) | 0;
  x = ((x ^ (x >> 13)) * 1274126177) | 0;
  x = x ^ (x >> 16);
  return (x & 0x7fffffff) / 0x3fffffff - 1;
}

/**
 * Seeded 1D smooth Hermite (cubic smoothstep) value noise in [-1, 1].
 */
export function noise1D(t: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  const a = hash1D(i, seed);
  const b = hash1D(i + 1, seed);
  return a + (b - a) * u;
}

/**
 * Chapter 1 + Chapter 4: Physically grounded 9-node gimbal-free chest-mounted bodycam rig.
 *
 * Exact hierarchy (all rotational nodes strictly rotation.order = 'YXZ'):
 *   1. PlayerBodyRoot       (world XZ, y = 0 ground contact, ZERO pitch/roll)
 *   2. SpineYawNode         (rotation.y = physYaw only -> clean WASD basis!)
 *   3. LocomotionOffsetNode (upright world-Y locomotion X/Y/Z: crouch, bob, dip, lean arc!)
 *   4. ChestMountOffset     (x = mountX, y = mountY, z = -mountZ anterior!)
 *   5. ChestPitchRollNode   (spine pitch-arc translation + physPitch + roll)
 *   6. StopSlopNode         (under-damped stop-rebound flick rattle)
 *   7. OrganicDriftNode     (purely additive leaf: postural + breath + tremor)
 *   8. ExternalHooksNode    (locomotion Pitch/Roll + Ch.3 physiology hooks)
 *   9. PerspectiveCamera    (local pos 0,0,0, local rot 0,0,0)
 */
export class BodycamChestRig {
  public readonly playerBodyRoot = new THREE.Group();
  public readonly spineYawNode = new THREE.Group();
  public readonly locomotionOffsetNode = new THREE.Group();
  public readonly chestMountOffset = new THREE.Group();
  public readonly chestPitchRollNode = new THREE.Group();
  public readonly stopSlopNode = new THREE.Group();
  public readonly organicDriftNode = new THREE.Group();
  public readonly externalHooksNode = new THREE.Group();
  public readonly camera: THREE.PerspectiveCamera;

  // Mutable live config object (read directly per substep, zero React per-frame state!)
  public readonly config: BodycamMountConfig;

  // Raw user target angles (mouse input updates ONLY these!)
  public targetYaw = 0;
  public targetPitch = 0;
  private pushingIntoPitchZone = false;
  private recentMouseSpeed = 0;
  private smoothedMouseSpeed = 0;

  // Physical spring-chased torso angles & velocities
  public physYaw = 0;
  public physPitch = 0;
  public physRoll = 0;
  private yawVel = 0;
  private pitchVel = 0;
  private rollVel = 0;

  // Smoothed angular kinematics for banking & stop-rebound detection
  private prevYawVel = 0;
  private prevPitchVel = 0;
  private yawVelSmoothed = 0;
  private yawAccelSmoothed = 0;
  private pitchVelSmoothed = 0;

  // Stop-rebound micro-rattle spring state (StopSlopNode)
  private slopPitch = 0;
  private slopPitchVel = 0;
  private slopYaw = 0;
  private slopYawVel = 0;
  private slopRoll = 0;
  private slopRollVel = 0;
  private slopCooldown = 0;

  // Continuous seeded organic drift & asymmetric breathing cycle
  private time = 0;
  private accumulator = 0;
  private breathPhase = 0; // 0..1 within current cycle
  private breathCycleDuration = 4.55; // ~0.22 Hz base
  private breathValue = 0; // 0..1 output

  // Optional Chapter 3 respiratory override (prevents double-breathing when Ch.3 is ON!)
  private useExternalBreath = false;
  private extBreathPosY = 0;
  private extBreathPosZ = 0;
  private extBreathRotX = 0;
  private extBreathRotZ = 0;

  // Chapter 4 locomotion upright translation & sprint turn-inertia coupling
  private locoOffsetX = 0;
  private locoOffsetY = 0;
  private locoOffsetZ = 0;
  private turnAgilityFactor = 1.0;

  // Distinct integer seeds generated once on boot for non-repeating noise channels
  private readonly seedFabric: number;
  private readonly seedPosX: number;
  private readonly seedPosZ: number;
  private readonly seedSwyRoll: number;
  private readonly seedSwyYaw: number;
  private readonly seedBreathRoll: number;
  private readonly seedBreathDur: number;
  private readonly seedTremX: number;
  private readonly seedTremY: number;
  private readonly seedTremZ: number;
  private readonly seedTremPX: number;
  private readonly seedTremPY: number;
  private readonly seedTremPZ: number;
  private breathCycleIndex = 0;

  // Pre-allocated scratch objects (ZERO per-frame heap allocations!)
  private readonly _tmpMountWorld = new THREE.Vector3();
  private readonly _telemetry: BodycamTelemetry = {
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    angVelDeg: 0,
    breath: 0,
    mountX: -0.06,
    mountY: 1.36,
    mountZ: -0.18,
  };

  constructor(
    camera: THREE.PerspectiveCamera,
    initialConfig: Partial<BodycamMountConfig> = {},
    seed = 0x51a7c3,
  ) {
    this.camera = camera;
    this.config = { ...DEFAULT_CH1_MOUNT_CONFIG, ...initialConfig };

    // Deterministic LCG to derive distinct per-channel noise seeds
    let rng = seed >>> 0;
    const nextSeed = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return (rng % 100000) + 17;
    };
    this.seedFabric = nextSeed();
    this.seedPosX = nextSeed();
    this.seedPosZ = nextSeed();
    this.seedSwyRoll = nextSeed();
    this.seedSwyYaw = nextSeed();
    this.seedBreathRoll = nextSeed();
    this.seedBreathDur = nextSeed();
    this.seedTremX = nextSeed();
    this.seedTremY = nextSeed();
    this.seedTremZ = nextSeed();
    this.seedTremPX = nextSeed();
    this.seedTremPY = nextSeed();
    this.seedTremPZ = nextSeed();

    // Name nodes for clean scene graph inspection
    this.playerBodyRoot.name = 'PlayerBodyRoot';
    this.spineYawNode.name = 'SpineYawNode';
    this.locomotionOffsetNode.name = 'LocomotionOffsetNode';
    this.chestMountOffset.name = 'ChestMountOffset';
    this.chestPitchRollNode.name = 'ChestPitchRollNode';
    this.stopSlopNode.name = 'StopSlopNode';
    this.organicDriftNode.name = 'OrganicDriftNode';
    this.externalHooksNode.name = 'ExternalHooksNode';

    // Strict gimbal-free YXZ order on EVERY rotational node
    this.playerBodyRoot.rotation.order = 'YXZ';
    this.spineYawNode.rotation.order = 'YXZ';
    this.locomotionOffsetNode.rotation.order = 'YXZ';
    this.chestMountOffset.rotation.order = 'YXZ';
    this.chestPitchRollNode.rotation.order = 'YXZ';
    this.stopSlopNode.rotation.order = 'YXZ';
    this.organicDriftNode.rotation.order = 'YXZ';
    this.externalHooksNode.rotation.order = 'YXZ';
    this.camera.rotation.order = 'YXZ';

    // Ensure camera local transform is strictly zeroed and near plane keeps weapon safe
    this.camera.near = Math.min(this.camera.near, 0.03);
    this.camera.position.set(0, 0, 0);
    this.camera.rotation.set(0, 0, 0);

    // Build exact 9-node nested parent-child tree
    this.playerBodyRoot.add(this.spineYawNode);
    this.spineYawNode.add(this.locomotionOffsetNode);
    this.locomotionOffsetNode.add(this.chestMountOffset);
    this.chestMountOffset.add(this.chestPitchRollNode);
    this.chestPitchRollNode.add(this.stopSlopNode);
    this.stopSlopNode.add(this.organicDriftNode);
    this.organicDriftNode.add(this.externalHooksNode);
    this.externalHooksNode.add(this.camera);

    this.applyNodeTransforms();
  }

  public setConfig(partial: Partial<BodycamMountConfig>): void {
    Object.assign(this.config, partial);
    // Keep instant A/B toggle clean
    if (partial.enabled === false) {
      this.slopPitch = 0;
      this.slopPitchVel = 0;
      this.slopYaw = 0;
      this.slopYawVel = 0;
      this.slopRoll = 0;
      this.slopRollVel = 0;
      this.physRoll = 0;
      this.rollVel = 0;
      this.yawVel = 0;
      this.pitchVel = 0;
      this.physYaw = this.targetYaw;
      this.physPitch = this.targetPitch;
      this.applyNodeTransforms();
    } else if (partial.enabled === true) {
      this.physYaw = this.targetYaw;
      this.physPitch = this.targetPitch;
      this.yawVel = 0;
      this.pitchVel = 0;
      this.rollVel = 0;
      this.applyNodeTransforms();
    }
  }

  public resetConfigDefaults(): void {
    Object.assign(this.config, DEFAULT_CH1_MOUNT_CONFIG);
    this.applyNodeTransforms();
  }

  public resetState(): void {
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.physYaw = 0;
    this.physPitch = 0;
    this.physRoll = 0;
    this.yawVel = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.prevYawVel = 0;
    this.prevPitchVel = 0;
    this.yawVelSmoothed = 0;
    this.yawAccelSmoothed = 0;
    this.pitchVelSmoothed = 0;
    this.recentMouseSpeed = 0;
    this.smoothedMouseSpeed = 0;
    this.pushingIntoPitchZone = false;
    this.slopPitch = 0;
    this.slopPitchVel = 0;
    this.slopYaw = 0;
    this.slopYawVel = 0;
    this.slopRoll = 0;
    this.slopRollVel = 0;
    this.slopCooldown = 0;
    this.accumulator = 0;
    this.breathPhase = 0;
    this.breathValue = 0;
    this.locoOffsetX = 0;
    this.locoOffsetY = 0;
    this.locoOffsetZ = 0;
    this.turnAgilityFactor = 1.0;
    this.locomotionOffsetNode.position.set(0, 0, 0);
    this.locomotionOffsetNode.rotation.set(0, 0, 0);
    this.externalHooksNode.position.set(0, 0, 0);
    this.externalHooksNode.rotation.set(0, 0, 0);
    this.applyNodeTransforms();
  }

  /**
   * Mouse input updates ONLY targetYaw and targetPitch (never camera.rotation!).
   * Includes non-linear soft resistance inside the outer 10° pitch zone.
   */
  public feedLookDelta(dYaw: number, dPitch: number, dtHint = 1 / 60): void {
    const yawIn = safeFinite(dYaw, 0);
    const pitchIn = safeFinite(dPitch, 0);

    this.targetYaw += yawIn;
    const speedEst = Math.hypot(yawIn, pitchIn) / Math.max(0.004, dtHint);
    this.recentMouseSpeed = Math.max(this.recentMouseSpeed, Math.min(25, speedEst));

    if (!this.config.enabled) {
      this.targetPitch = clamp(this.targetPitch + pitchIn, -1.32, 1.32);
      this.pushingIntoPitchZone = false;
      return;
    }

    // Soft resistance inside outer 10° of [-72°, +68°]
    let scaledPitch = pitchIn;
    let pushingOuter = false;
    if (pitchIn < 0 && this.targetPitch < CH1_MIN_PITCH + CH1_PITCH_ZONE) {
      const depth = clamp(CH1_MIN_PITCH + CH1_PITCH_ZONE - this.targetPitch, 0, CH1_PITCH_ZONE);
      const factor = 1 - Math.pow(depth / CH1_PITCH_ZONE, 1.5) * 0.85;
      scaledPitch = pitchIn * factor;
      pushingOuter = true;
    } else if (pitchIn > 0 && this.targetPitch > CH1_MAX_PITCH - CH1_PITCH_ZONE) {
      const depth = clamp(this.targetPitch - (CH1_MAX_PITCH - CH1_PITCH_ZONE), 0, CH1_PITCH_ZONE);
      const factor = 1 - Math.pow(depth / CH1_PITCH_ZONE, 1.5) * 0.85;
      scaledPitch = pitchIn * factor;
      pushingOuter = true;
    }
    this.pushingIntoPitchZone = pushingOuter;
    this.targetPitch = clamp(this.targetPitch + scaledPitch, CH1_MIN_PITCH, CH1_MAX_PITCH);
  }

  /**
   * Chapter 6 seam: routes split/overflow/recentering torso deltas straight into targetYaw/targetPitch
   * while reusing the exact outer-10° soft pitch resistance zone.
   */
  public addTargetDelta(dYaw: number, dPitch: number, dtHint = 1 / 60): void {
    this.feedLookDelta(dYaw, dPitch, dtHint);
  }

  /**
   * Injects permanent recoil climb/drift into target aim angles (still driven physically through chest springs!).
   */
  public addRecoilDrift(dPitch: number, dYaw: number): void {
    this.targetYaw += safeFinite(dYaw, 0);
    if (this.config.enabled) {
      this.targetPitch = clamp(this.targetPitch + safeFinite(dPitch, 0), CH1_MIN_PITCH, CH1_MAX_PITCH);
    } else {
      this.targetPitch = clamp(this.targetPitch + safeFinite(dPitch, 0), -1.32, 1.32);
    }
  }

  /**
   * Updates PlayerBodyRoot strictly on ground plane (y = 0 when grounded; jumpY >= 0).
   */
  public setBodyPosition(x: number, jumpY: number, z: number): void {
    this.playerBodyRoot.position.set(safeFinite(x), Math.max(0, safeFinite(jumpY)), safeFinite(z));
  }

  /**
   * Returns current clean horizontal movement yaw basis (never from canted/pitching camera!).
   */
  public getMovementYaw(): number {
    return this.spineYawNode.rotation.y;
  }

  /**
   * Read-only smoothed yaw angular acceleration (rad/s^2) for Chapter 3 whip-startle detection.
   */
  public getYawAccelSmoothed(): number {
    return this.yawAccelSmoothed;
  }

  /**
   * Allows Chapter 3 PhysiologySystem to drive breathing cleanly as single source of truth.
   * Pass enabled = false to fall back seamlessly to Chapter 1's calm 0.22 Hz breath wave.
   */
  public setExternalBreathOverride(
    enabled: boolean,
    posY = 0,
    posZ = 0,
    rotX = 0,
    rotZ = 0,
  ): void {
    this.useExternalBreath = enabled;
    this.extBreathPosY = posY;
    this.extBreathPosZ = posZ;
    this.extBreathRotX = rotX;
    this.extBreathRotZ = rotZ;
  }

  /**
   * Chapter 4 seam: applies upright world-Y locomotion translations strictly to LocomotionOffsetNode
   * so crouching/bobbing/leaning stays upright even when staring straight down at -70° pitch.
   * Clamps total vertical height safely >= 0.45 m above y = 0.
   */
  public setLocomotionOffset(x: number, y: number, z: number): void {
    const baseMountY = this.config.enabled ? this.config.mountY : CH1_CLASSIC_EYE_HEIGHT;
    const minY = 0.45 - baseMountY;
    this.locoOffsetX = safeFinite(x, 0);
    this.locoOffsetY = Math.max(minY, safeFinite(y, 0));
    this.locoOffsetZ = safeFinite(z, 0);
    this.locomotionOffsetNode.position.set(this.locoOffsetX, this.locoOffsetY, this.locoOffsetZ);
    this.locomotionOffsetNode.rotation.set(0, 0, 0);
  }

  /**
   * Chapter 4 seam: sprint turn-inertia coupling (1.0 standing/walk -> 0.62 full sprint).
   */
  public setTurnAgilityFactor(factor: number): void {
    this.turnAgilityFactor = clamp(safeFinite(factor, 1.0), 0.35, 1.25);
  }

  /**
   * Steps the fixed-timestep 120Hz symplectic Euler camera rig solver.
   * ZERO per-frame heap allocations!
   */
  public update(rawDt: number, timeScale = 1.0): void {
    const clampedRaw = clamp(safeFinite(rawDt, 0.016), 0, CH1_MAX_FRAME_DT);
    const scaledDt = clampedRaw * clamp(safeFinite(timeScale, 1.0), 0.0, 2.0);

    // Classic locked eye-level FPS bypass (instant A/B comparison)
    if (!this.config.enabled) {
      this.physYaw = this.targetYaw;
      this.physPitch = this.targetPitch;
      this.physRoll = 0;
      this.yawVel = 0;
      this.pitchVel = 0;
      this.rollVel = 0;
      this.yawVelSmoothed = 0;
      this.yawAccelSmoothed = 0;
      this.pitchVelSmoothed = 0;
      this.breathValue = 0;
      this.applyNodeTransforms();
      return;
    }

    if (scaledDt <= 0) {
      this.applyNodeTransforms();
      return;
    }

    this.accumulator = Math.min(this.accumulator + scaledDt, CH1_MAX_FRAME_DT);
    let steps = 0;
    while (this.accumulator >= CH1_FIXED_DT && steps < 6) {
      this.stepSub(CH1_FIXED_DT);
      this.accumulator -= CH1_FIXED_DT;
      steps += 1;
    }
    // Always advance residual tiny dt if framerate is super high (keeps continuous motion buttery!)
    if (steps === 0 && this.accumulator > 1e-5) {
      this.stepSub(this.accumulator);
      this.accumulator = 0;
    }

    this.applyNodeTransforms();
  }

  private stepSub(h: number): void {
    this.time += h;
    if (this.slopCooldown > 0) this.slopCooldown = Math.max(0, this.slopCooldown - h);

    // Smooth mouse speed decay
    this.smoothedMouseSpeed += (this.recentMouseSpeed - this.smoothedMouseSpeed) * (1 - Math.exp(-16 * h));
    this.recentMouseSpeed *= Math.exp(-22 * h);

    // Gentle soft spring pull back toward comfortable boundary edge (-67° / +63°) when not pushing outward
    if (!this.pushingIntoPitchZone) {
      if (this.targetPitch < CH1_COMFORT_MIN_PITCH) {
        this.targetPitch += (CH1_COMFORT_MIN_PITCH - this.targetPitch) * (1 - Math.exp(-4.5 * h));
      } else if (this.targetPitch > CH1_COMFORT_MAX_PITCH) {
        this.targetPitch += (CH1_COMFORT_MAX_PITCH - this.targetPitch) * (1 - Math.exp(-4.5 * h));
      }
    }
    this.pushingIntoPitchZone = false;

    const inertia = clamp(safeFinite(this.config.inertiaScale, 1.0), 0, 2.0);
    if (inertia < 0.005) {
      // Zero lag override
      this.yawVel = (this.targetYaw - this.physYaw) / h;
      this.pitchVel = (this.targetPitch - this.physPitch) / h;
      this.physYaw = this.targetYaw;
      this.physPitch = this.targetPitch;
    } else {
      // 1. Velocity-adaptive YAW spring (tight on fine aim, physical overshoot on fast whips!)
      const errYaw = this.targetYaw - this.physYaw;
      const errBlend = clamp((Math.abs(errYaw) - 0.07) / (0.25 - 0.07), 0, 1);
      const velBlend = clamp((Math.abs(this.yawVel) - 0.9) / (1.8 - 0.9), 0, 1);
      const whip = Math.max(errBlend, velBlend);

      const baseKYaw = 220 + (115 - 220) * whip;
      const baseCYaw = 24.5 + (13.5 - 24.5) * whip;
      // Higher inertiaScale or lower turnAgilityFactor -> lower stiffness (heavier torso)!
      const kScale = (1 / (0.4 + 0.6 * inertia)) * this.turnAgilityFactor;
      const cScale = Math.sqrt(kScale);

      const yawAcc = errYaw * (baseKYaw * kScale) - this.yawVel * (baseCYaw * cScale);
      this.yawVel += yawAcc * h;
      this.physYaw += this.yawVel * h;

      // 2. Heavier PITCH spring (driven by torso/back mass)
      const errPitch = this.targetPitch - this.physPitch;
      const kPitch = 118 * kScale;
      const cPitch = 18.8 * cScale;
      const pitchAcc = errPitch * kPitch - this.pitchVel * cPitch;
      this.pitchVel += pitchAcc * h;
      this.physPitch += this.pitchVel * h;
    }

    // Clamp NaN safety
    this.physYaw = safeFinite(this.physYaw, this.targetYaw);
    this.physPitch = clamp(safeFinite(this.physPitch, this.targetPitch), CH1_MIN_PITCH, CH1_MAX_PITCH);
    this.yawVel = safeFinite(this.yawVel, 0);
    this.pitchVel = safeFinite(this.pitchVel, 0);

    // 3. Smoothed angular velocity & acceleration for banking + stop-rebound slop
    const rawYawAccel = (this.yawVel - this.prevYawVel) / h;
    const rawPitchAccel = (this.pitchVel - this.prevPitchVel) / h;
    this.yawVelSmoothed += (this.yawVel - this.yawVelSmoothed) * (1 - Math.exp(-18 * h));
    this.yawAccelSmoothed += (clamp(rawYawAccel, -60, 60) - this.yawAccelSmoothed) * (1 - Math.exp(-14 * h));
    this.pitchVelSmoothed += (this.pitchVel - this.pitchVelSmoothed) * (1 - Math.exp(-18 * h));

    // 4. Stop-rebound strap slop (120 ms cooldown, crisp flick-stop rattle!)
    const slopScale = clamp(safeFinite(this.config.stopSlopScale, 1.0), 0, 2.0);
    if (slopScale > 0.001 && this.slopCooldown <= 0) {
      const yawBraking =
        Math.abs(this.prevYawVel) > 1.2 &&
        (this.yawVel * this.prevYawVel <= 0 ||
          (Math.sign(rawYawAccel) === -Math.sign(this.prevYawVel) && Math.abs(rawYawAccel) > 10.5));
      const pitchBraking =
        Math.abs(this.prevPitchVel) > 0.9 &&
        (this.pitchVel * this.prevPitchVel <= 0 ||
          (Math.sign(rawPitchAccel) === -Math.sign(this.prevPitchVel) && Math.abs(rawPitchAccel) > 8.5));

      if (yawBraking || pitchBraking) {
        const yMag = clamp(Math.abs(this.prevYawVel) * 0.09, 0, 0.35) * slopScale;
        const pMag = clamp(Math.abs(this.prevPitchVel) * 0.09, 0, 0.35) * slopScale;
        this.slopYawVel += Math.sign(this.prevYawVel) * yMag * 0.85;
        this.slopRollVel += Math.sign(this.prevYawVel) * yMag * 1.15;
        this.slopPitchVel += (pitchBraking ? Math.sign(this.prevPitchVel) * pMag : -Math.abs(yMag) * 0.35);
        this.slopCooldown = SLOP_COOLDOWN;
      }
    }
    this.prevYawVel = this.yawVel;
    this.prevPitchVel = this.pitchVel;

    // Step high-frequency under-damped StopSlopNode spring (k = 155, c = 10.5)
    this.slopPitchVel += (-this.slopPitch * 155 - this.slopPitchVel * 10.5) * h;
    this.slopPitch = clamp(this.slopPitch + this.slopPitchVel * h, -SLOP_MAX_PITCH, SLOP_MAX_PITCH);

    this.slopYawVel += (-this.slopYaw * 155 - this.slopYawVel * 10.5) * h;
    this.slopYaw = clamp(this.slopYaw + this.slopYawVel * h, -SLOP_MAX_YAW, SLOP_MAX_YAW);

    this.slopRollVel += (-this.slopRoll * 155 - this.slopRollVel * 10.5) * h;
    this.slopRoll = clamp(this.slopRoll + this.slopRollVel * h, -SLOP_MAX_ROLL, SLOP_MAX_ROLL);

    // 5. Soft under-damped dynamic Roll banking spring (k = 50, c = 7.4, ζ ≈ 0.52)
    // Turning LEFT (yawVel > 0) banks horizon left-side-down (+Z roll)!
    const bankScale = clamp(safeFinite(this.config.rollBankScale, 1.0), 0, 2.5);
    const turnRollTarget = clamp(
      (this.yawVelSmoothed * 0.018 + this.yawAccelSmoothed * 0.0022) * bankScale,
      -MAX_TURN_ROLL_TARGET,
      MAX_TURN_ROLL_TARGET,
    );
    const rollAcc = (turnRollTarget - this.physRoll) * 50 - this.rollVel * 7.4;
    this.rollVel += rollAcc * h;
    this.physRoll += this.rollVel * h;
    // Soft tanh compression near ±7°
    this.physRoll = MAX_ROLL_RAD * Math.tanh(safeFinite(this.physRoll, 0) / MAX_ROLL_RAD);

    // 6. Asymmetric Sternum Breathing Cycle (~0.20–0.24 Hz with ±8% per-cycle duration jitter)
    this.breathPhase += h / Math.max(2.5, this.breathCycleDuration);
    if (this.breathPhase >= 1.0) {
      this.breathPhase -= 1.0;
      this.breathCycleIndex += 1;
      const jitter = noise1D(this.breathCycleIndex * 1.73, this.seedBreathDur) * 0.08;
      this.breathCycleDuration = 4.55 * (1 + jitter); // ~0.20–0.24 Hz
    }
    const p = this.breathPhase;
    if (p < 0.42) {
      // ~42% smooth inhale rise
      this.breathValue = easeInOutQuad(p / 0.42);
    } else if (p < 0.52) {
      // ~10% brief top hold
      this.breathValue = 1.0;
    } else if (p < 0.85) {
      // ~33% faster exhale drop
      this.breathValue = 1.0 - easeInOutQuad((p - 0.52) / 0.33);
    } else {
      // ~15% resting bottom pause
      this.breathValue = 0.0;
    }
  }

  private applyNodeTransforms(): void {
    const baseMountY = this.config.enabled ? this.config.mountY : CH1_CLASSIC_EYE_HEIGHT;
    const clampedLocoY = Math.max(0.45 - baseMountY, this.locoOffsetY);
    this.locomotionOffsetNode.position.set(this.locoOffsetX, clampedLocoY, this.locoOffsetZ);
    this.locomotionOffsetNode.rotation.set(0, 0, 0);

    if (!this.config.enabled) {
      // Classic locked eye-level FPS (instant A/B compare!)
      this.spineYawNode.rotation.set(0, this.physYaw, 0);
      this.chestMountOffset.position.set(0, CH1_CLASSIC_EYE_HEIGHT, 0);
      this.chestPitchRollNode.position.set(0, 0, 0);
      this.chestPitchRollNode.rotation.set(this.physPitch, 0, 0);
      this.stopSlopNode.rotation.set(0, 0, 0);
      this.organicDriftNode.position.set(0, 0, 0);
      this.organicDriftNode.rotation.set(0, 0, 0);
      this.externalHooksNode.position.set(0, 0, 0);
      this.externalHooksNode.rotation.set(0, 0, 0);
      this.camera.position.set(0, 0, 0);
      this.camera.rotation.set(0, 0, 0);
      return;
    }

    const t = this.time;

    // Node 2: SpineYawNode (Y rotation ONLY)
    this.spineYawNode.rotation.set(0, this.physYaw, 0);

    // Node 4: ChestMountOffset (mountZ MUST be negated so camera sits ANTERIOR / in front of spine!)
    this.chestMountOffset.position.set(
      this.config.mountX,
      this.config.mountY,
      -this.config.mountZ,
    );

    // Node 4: ChestPitchRollNode (spine pitch-arc translation + cant + turn bank + twist)
    const arcZ = 0.08 * Math.sin(this.physPitch);
    const arcY = this.physPitch < 0
      ? -0.05 * Math.sin(-this.physPitch)
      : 0.025 * Math.sin(this.physPitch);

    // Static strap skew + ultra-slow ~0.03 Hz fabric drift (±0.5°)
    const activeStrapCant =
      this.config.staticStrapCantDeg * DEG2RAD +
      noise1D(t * 0.03, this.seedFabric) * (0.5 * DEG2RAD);

    // Pitch-coupled strap twist (max ±2.2°)
    const twistScale = clamp(safeFinite(this.config.pitchTwistScale, 1.0), 0, 2.0);
    const pitchCoupledTwist = clamp(
      (this.physPitch * 0.028 + 0.015 * Math.sin(this.physPitch * 2)) * twistScale,
      -MAX_PITCH_TWIST,
      MAX_PITCH_TWIST,
    );

    const totalRoll = clamp(
      activeStrapCant + this.physRoll + pitchCoupledTwist,
      -MAX_ROLL_RAD * 1.45,
      MAX_ROLL_RAD * 1.45,
    );

    this.chestPitchRollNode.position.set(0, arcY, arcZ);
    this.chestPitchRollNode.rotation.set(this.physPitch, 0, totalRoll);

    // Node 5: StopSlopNode (under-damped stop-rebound flick rattle)
    this.stopSlopNode.rotation.set(this.slopPitch, this.slopYaw, this.slopRoll);

    // Node 6: OrganicDriftNode (purely additive leaf layer — NEVER mutates targetYaw/targetPitch!)
    const driftScale = clamp(safeFinite(this.config.idleDriftScale, 1.0), 0, 2.5);
    const b = this.breathValue;

    // 1. Slow postural weight drift (~0.11–0.17 Hz)
    const postPosX = noise1D(t * 0.13, this.seedPosX) * 0.012;
    const postPosZ = noise1D(t * 0.11, this.seedPosZ) * 0.008;
    const postRotZ = noise1D(t * 0.15, this.seedSwyRoll) * (0.45 * DEG2RAD);
    const postRotY = noise1D(t * 0.17, this.seedSwyYaw) * (0.35 * DEG2RAD);

    // 2. Asymmetric sternum breathing coupling (inhale pitches lens slightly UPWARD!)
    // When Ch.3 Physiology is active, it drives breathing cleanly (ZERO double-breathing!)
    const brPosY = this.useExternalBreath ? this.extBreathPosY : b * 0.008;
    const brPosZ = this.useExternalBreath ? this.extBreathPosZ : -b * 0.005;
    const brRotX = this.useExternalBreath ? this.extBreathRotX : b * (0.65 * DEG2RAD);
    const brRotZ = this.useExternalBreath
      ? this.extBreathRotZ
      : b * noise1D(t * 0.4, this.seedBreathRoll) * (0.28 * DEG2RAD);

    // 3. Multi-octave micro-tremor / strap vibration (1.9–4.3 Hz, blended freq & freq*2.17)
    const trRotX = (noise1D(t * 2.1, this.seedTremX) * 0.65 + noise1D(t * 2.1 * 2.17, this.seedTremX + 11) * 0.35) * (0.11 * DEG2RAD);
    const trRotY = (noise1D(t * 1.9, this.seedTremY) * 0.65 + noise1D(t * 1.9 * 2.17, this.seedTremY + 13) * 0.35) * (0.09 * DEG2RAD);
    const trRotZ = (noise1D(t * 2.3, this.seedTremZ) * 0.65 + noise1D(t * 2.3 * 2.17, this.seedTremZ + 17) * 0.35) * (0.13 * DEG2RAD);
    const trPosX = (noise1D(t * 2.2, this.seedTremPX) * 0.65 + noise1D(t * 2.2 * 2.17, this.seedTremPX + 19) * 0.35) * 0.0012;
    const trPosY = (noise1D(t * 2.0, this.seedTremPY) * 0.65 + noise1D(t * 2.0 * 2.17, this.seedTremPY + 23) * 0.35) * 0.0012;
    const trPosZ = (noise1D(t * 2.4, this.seedTremPZ) * 0.65 + noise1D(t * 2.4 * 2.17, this.seedTremPZ + 29) * 0.35) * 0.0012;

    this.organicDriftNode.position.set(
      (postPosX + trPosX) * driftScale + (this.useExternalBreath ? brPosY * 0 : 0),
      (this.useExternalBreath ? brPosY : brPosY * driftScale) + trPosY * driftScale,
      (postPosZ + trPosZ) * driftScale + (this.useExternalBreath ? brPosZ : brPosZ * driftScale),
    );
    this.organicDriftNode.rotation.set(
      (this.useExternalBreath ? brRotX : brRotX * driftScale) + trRotX * driftScale,
      (postRotY + trRotY) * driftScale,
      (postRotZ + trRotZ) * driftScale + (this.useExternalBreath ? brRotZ : brRotZ * driftScale),
    );

    // Node 7: ExternalHooksNode left untouched here so SimulationEngine/Ch.3 drives it directly!

    // Node 8: PerspectiveCamera local transform strictly (0,0,0)
    this.camera.position.set(0, 0, 0);
    this.camera.rotation.set(0, 0, 0);
  }

  /**
   * Populates zero-allocation telemetry snapshot (for throttled ~10 Hz Debug UI readout).
   */
  public getTelemetry(): BodycamTelemetry {
    this.chestMountOffset.getWorldPosition(this._tmpMountWorld);
    this._telemetry.yawDeg = this.physYaw * RAD2DEG;
    this._telemetry.pitchDeg = this.physPitch * RAD2DEG;
    this._telemetry.rollDeg = (this.chestPitchRollNode.rotation.z + this.stopSlopNode.rotation.z + this.organicDriftNode.rotation.z) * RAD2DEG;
    this._telemetry.angVelDeg = Math.hypot(this.yawVelSmoothed, this.pitchVelSmoothed) * RAD2DEG;
    this._telemetry.breath = this.breathValue;
    this._telemetry.mountX = this._tmpMountWorld.x;
    this._telemetry.mountY = this._tmpMountWorld.y;
    this._telemetry.mountZ = this._tmpMountWorld.z;
    return this._telemetry;
  }
}
