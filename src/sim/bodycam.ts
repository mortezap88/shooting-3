/**
 * Bodycam / Unrecord physical handheld camera & free-aim decoupling solver.
 * Pure TypeScript (zero DOM/React dependencies — fully unit-testable).
 */
export interface DelayedShock {
  timer: number; // ~0.015–0.020s delay after trigger pull
  pitchVel: number;
  yawVel: number;
  rollVel: number;
  fovPunch: number;
}

export interface BodycamOutput {
  camYawOffset: number;
  camPitchOffset: number;
  camRoll: number;
  camPosX: number;
  camPosY: number;
  fovOffset: number;
  exposureFlare: number; // 0..1 brief muzzle-flash exposure flare/dip
  gunYawOffset: number;
  gunPitchOffset: number;
  gunSprintBlend: number;
  leanX: number;
  leanRoll: number;
  tremorX: number;
  tremorY: number;
  tremorRoll: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function stepSpring(
  val: number,
  vel: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number,
): [number, number] {
  const accel = (target - val) * stiffness - vel * damping;
  const nextVel = vel + accel * dt;
  const nextVal = val + nextVel * dt;
  return [nextVal, nextVel];
}

/**
 * Decoupled "Gun Leads, Camera Chases" handheld rig:
 * - Free-aim deadzone ellipse (±7° yaw, ±5° pitch by default)
 * - Critically damped spring camera follow with gentle flick overshoot
 * - Multi-frequency respiratory breathing (~0.22 Hz) + wrist tremor (3.5–7 Hz)
 * - Horizon banking roll from lateral strafe accel + angular mouse velocity
 * - Asymmetric heel-strike footstep dip + figure-8 chest sway
 * - Low-ready Shift sprint + Q/E tactical lean
 * - Delayed ~17ms chaotic bodycam shock/jolt + transient FOV punch + exposure flare
 */
export class BodycamRig {
  // Player body orientation (camera follows toward aim offset)
  public bodyYaw = 0;
  public bodyPitch = 0;

  // Decoupled weapon free-aim offset inside soft ellipse
  public aimYaw = 0;
  public aimPitch = 0;

  // Smooth spring velocities for body/camera follow
  private bodyYawVel = 0;
  private bodyPitchVel = 0;

  // Horizon roll spring (strafe accel + turn rate)
  private horizonRoll = 0;
  private horizonRollVel = 0;

  // Asymmetric heavy heel-strike dip spring
  private heelDip = 0;
  private heelDipVel = 0;
  private strideSide = 1;

  // Low-ready sprint & tactical Q/E lean springs
  public sprintBlend = 0;
  public lean = 0; // -1 (Q left) .. +1 (E right)
  private leanVel = 0;

  // Delayed 15–20ms bodycam shock/jolt queue & springs
  private readonly pendingShocks: DelayedShock[] = [];
  private shockPitch = 0;
  private shockPitchVel = 0;
  private shockYaw = 0;
  private shockYawVel = 0;
  private shockRoll = 0;
  private shockRollVel = 0;
  private fovPunch = 0;
  private fovPunchVel = 0;
  public exposureFlare = 0;

  // Physiological fatigue / post-shot tremor boost
  private postShotTremor = 0;
  private time = 0;
  private readonly phaseA: number;
  private readonly phaseB: number;
  private readonly phaseC: number;
  private rng = 0x9e3779b9;

  // Track recent mouse angular rate for horizon roll banking
  private turnRateSmoothed = 0;

  constructor(seed = 1337) {
    this.rng = seed >>> 0;
    this.phaseA = this.rand() * Math.PI * 2;
    this.phaseB = this.rand() * Math.PI * 2;
    this.phaseC = this.rand() * Math.PI * 2;
  }

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 0xffffffff;
  }

  private randSigned(): number {
    return this.rand() * 2 - 1;
  }

  public reset(): void {
    this.bodyYaw = 0;
    this.bodyPitch = 0;
    this.aimYaw = 0;
    this.aimPitch = 0;
    this.bodyYawVel = 0;
    this.bodyPitchVel = 0;
    this.horizonRoll = 0;
    this.horizonRollVel = 0;
    this.heelDip = 0;
    this.heelDipVel = 0;
    this.sprintBlend = 0;
    this.lean = 0;
    this.leanVel = 0;
    this.pendingShocks.length = 0;
    this.shockPitch = 0;
    this.shockPitchVel = 0;
    this.shockYaw = 0;
    this.shockYawVel = 0;
    this.shockRoll = 0;
    this.shockRollVel = 0;
    this.fovPunch = 0;
    this.fovPunchVel = 0;
    this.exposureFlare = 0;
    this.postShotTremor = 0;
    this.turnRateSmoothed = 0;
  }

  /**
   * Feeds mouse delta into the decoupled rig:
   * - Bodycam ON: mouse steers weapon aim inside soft ellipse (±deadzoneYaw, ±deadzonePitch) first;
   *   overflow pushes the target body orientation immediately while camera spring-follows!
   * - Bodycam OFF: crisp standard 1:1 center-locked FPS look.
   */
  public feedMouse(
    dYaw: number,
    dPitch: number,
    bodycamMode: boolean,
    deadzoneYawDeg: number,
    adsBlend: number,
  ): void {
    this.turnRateSmoothed = clamp(this.turnRateSmoothed + dYaw * 18, -1.6, 1.6);

    if (!bodycamMode) {
      this.aimYaw = 0;
      this.aimPitch = 0;
      this.bodyYaw += dYaw;
      this.bodyPitch = clamp(this.bodyPitch + dPitch, -1.28, 1.28);
      return;
    }

    // Tighter deadzone while ADS so sights stay responsive & controllable
    const adsScale = 1 - adsBlend * 0.58;
    const maxYaw = ((deadzoneYawDeg * Math.PI) / 180) * adsScale;
    const maxPitch = maxYaw * (5 / 7); // ~±5° pitch when yaw is ±7°

    this.aimYaw += dYaw;
    this.aimPitch += dPitch;

    // Soft elliptical clamp: excess pushes body target smoothly right away
    const nx = maxYaw > 1e-4 ? this.aimYaw / maxYaw : 0;
    const ny = maxPitch > 1e-4 ? this.aimPitch / maxPitch : 0;
    const ell = Math.hypot(nx, ny);
    if (ell > 1.0) {
      const targetYaw = this.aimYaw / ell;
      const targetPitch = this.aimPitch / ell;
      this.bodyYaw += this.aimYaw - targetYaw;
      this.bodyPitch = clamp(this.bodyPitch + (this.aimPitch - targetPitch), -1.28, 1.28);
      this.aimYaw = targetYaw;
      this.aimPitch = targetPitch;
    }
  }

  /** Applies unrecovered permanent recoil climb directly onto camera/aim look vector */
  public addUnrecoveredRecoil(dPitch: number, dYaw: number, bodycamMode: boolean): void {
    if (bodycamMode) {
      this.bodyPitch = clamp(this.bodyPitch + dPitch * 0.65, -1.28, 1.28);
      this.bodyYaw += dYaw * 0.65;
      this.aimPitch = clamp(this.aimPitch + dPitch * 0.35, -0.22, 0.22);
      this.aimYaw = clamp(this.aimYaw + dYaw * 0.35, -0.24, 0.24);
    } else {
      this.bodyPitch = clamp(this.bodyPitch + dPitch, -1.28, 1.28);
      this.bodyYaw += dYaw;
    }
  }

  /**
   * Queues a realistic delayed (~15–20ms) bodycam shock/jolt right after trigger pull!
   */
  public triggerShotShock(instability: number, recoilStrength: number): void {
    const r = Math.max(0, recoilStrength);
    const delay = 0.015 + this.rand() * 0.005; // 15–20 ms after ignition!
    const chaotic = 1 + instability * 0.95;
    this.pendingShocks.push({
      timer: delay,
      pitchVel: (0.48 + this.rand() * 0.34) * r * chaotic,
      yawVel: this.randSigned() * (0.28 + instability * 0.35) * r,
      rollVel: this.randSigned() * (0.58 + instability * 0.62) * r,
      fovPunch: (0.85 + this.rand() * 0.45) * r * chaotic,
    });
    this.postShotTremor = clamp(this.postShotTremor + 0.42, 0, 1);
    this.exposureFlare = 1.0;
  }

  /** Sharp downward heel-strike impulse dip triggered synchronously with each footstep */
  public triggerFootstep(isSprint: boolean): void {
    this.strideSide *= -1;
    this.heelDipVel -= isSprint ? 0.56 : 0.28;
    this.horizonRollVel += this.strideSide * (isSprint ? 0.16 : 0.065);
  }

  public step(
    dt: number,
    localRightAccel: number,
    horizSpeed: number,
    isSprint: boolean,
    leanInput: number, // -1 (Q), 0, +1 (E)
    adsBlend: number,
    bodycamMode: boolean,
    cameraLag: number,
    handheldShake: number,
    instability: number,
    stridePhase: number,
  ): BodycamOutput {
    this.time += dt;
    const t = this.time;

    // 1. Decay delayed shock queue (15–20ms after trigger pull!)
    for (let i = this.pendingShocks.length - 1; i >= 0; i--) {
      const s = this.pendingShocks[i];
      s.timer -= dt;
      if (s.timer <= 0) {
        this.shockPitchVel += s.pitchVel;
        this.shockYawVel += s.yawVel;
        this.shockRollVel += s.rollVel;
        this.fovPunchVel += s.fovPunch * 12;
        this.pendingShocks.splice(i, 1);
      }
    }

    // 2. Free-aim camera chase spring (gun leads inside ellipse, camera lags softly behind!)
    if (bodycamMode && (Math.abs(this.aimYaw) > 1e-4 || Math.abs(this.aimPitch) > 1e-4)) {
      const lagScale = clamp(cameraLag, 0.2, 2.0);
      const chaseRate = 4.4 / lagScale;
      const pullYaw = this.aimYaw * Math.min(1, chaseRate * dt);
      const pullPitch = this.aimPitch * Math.min(1, chaseRate * dt);
      this.bodyYaw += pullYaw;
      this.bodyPitch = clamp(this.bodyPitch + pullPitch, -1.28, 1.28);
      this.aimYaw -= pullYaw;
      this.aimPitch -= pullPitch;
    }

    // Subtle visual lag spring on body chase velocity
    [this.bodyYawVel] = stepSpring(this.bodyYawVel, 0, 0, 120, 18, dt);
    [this.bodyPitchVel] = stepSpring(this.bodyPitchVel, 0, 0, 120, 18, dt);

    // 3. Always-alive layered incommensurate handheld noise (never visibly loops, alive in ADS too!)
    const shakeScale = bodycamMode ? handheldShake : handheldShake * 0.2;
    const adsQuiet = 1 - adsBlend * 0.45; // NEVER zero out in ADS!
    const breath = Math.sin(t * (2 * Math.PI * 0.22) + this.phaseA) * 0.7
      + Math.sin(t * (2 * Math.PI * 0.37) + this.phaseB) * 0.3;
    const breathRoll = Math.sin(t * (2 * Math.PI * 0.19) + this.phaseC);

    // Physiological wrist/hand tremor (3.5–7 Hz) amplified after shooting or sprinting
    this.postShotTremor = Math.max(0, this.postShotTremor - dt * 1.15);
    const tremorGain = (0.35 + this.postShotTremor * 1.3 + instability * 1.15 + this.sprintBlend * 0.75) * adsQuiet * shakeScale;
    const tremorX = (Math.sin(t * 23.1 + this.phaseA) * 0.55 + Math.sin(t * 39.7 + this.phaseB) * 0.45) * 0.0022 * tremorGain;
    const tremorY = (Math.sin(t * 28.4 + this.phaseC) * 0.55 + Math.sin(t * 43.3 + this.phaseA) * 0.45) * 0.0024 * tremorGain;
    const tremorRoll = Math.sin(t * 19.6 + this.phaseB) * 0.0028 * tremorGain;

    // 4. Turn & strafe horizon roll banking (±1.5°–3.5° spring-damped with slight overshoot!)
    this.turnRateSmoothed *= Math.exp(-10 * dt);
    const rollTarget = bodycamMode
      ? clamp(-localRightAccel * 0.0038 - this.turnRateSmoothed * 0.036, -0.061, 0.061) * Math.max(0.25, shakeScale)
      : 0;
    [this.horizonRoll, this.horizonRollVel] = stepSpring(this.horizonRoll, this.horizonRollVel, rollTarget, 92, 11.5, dt);

    // 5. Heavy asymmetric heel-strike dip + figure-8 chest sway synced to stride
    [this.heelDip, this.heelDipVel] = stepSpring(this.heelDip, this.heelDipVel, 0, 145, 13.5, dt);
    const moveFactor = clamp(horizSpeed / 4.1, 0, 1.4) * (1 - adsBlend * 0.72) * Math.max(0.2, shakeScale);
    const fig8X = Math.sin(stridePhase * 0.5) * 0.016 * moveFactor;
    const fig8Y = Math.sin(stridePhase) * 0.009 * moveFactor;

    // 6. Low-ready sprint & Q/E tactical lean springs
    this.sprintBlend += ((isSprint ? 1 : 0) - this.sprintBlend) * (1 - Math.exp(-9.5 * dt));
    [this.lean, this.leanVel] = stepSpring(this.lean, this.leanVel, leanInput, 115, 14, dt);

    // 7. Delayed chaotic shock spring recovery + transient FOV punch + exposure flare
    [this.shockPitch, this.shockPitchVel] = stepSpring(this.shockPitch, this.shockPitchVel, 0, 195, 15, dt);
    [this.shockYaw, this.shockYawVel] = stepSpring(this.shockYaw, this.shockYawVel, 0, 175, 14, dt);
    [this.shockRoll, this.shockRollVel] = stepSpring(this.shockRoll, this.shockRollVel, 0, 185, 14, dt);
    [this.fovPunch, this.fovPunchVel] = stepSpring(this.fovPunch, this.fovPunchVel, 0, 160, 14, dt);
    this.exposureFlare = Math.max(0, this.exposureFlare - dt * 10.5);

    const leanX = this.lean * 0.26;
    const leanRoll = -this.lean * 0.13; // ~7.5° authentic head/shoulder lean tilt

    return {
      camYawOffset: this.shockYaw + tremorX * 0.85,
      camPitchOffset: this.shockPitch + breath * 0.0055 * adsQuiet * shakeScale + tremorY * 0.9,
      camRoll: this.horizonRoll + this.shockRoll + leanRoll + breathRoll * 0.007 * adsQuiet * shakeScale + tremorRoll,
      camPosX: leanX + fig8X,
      camPosY: this.heelDip + fig8Y + breath * 0.011 * adsQuiet * shakeScale,
      fovOffset: clamp(this.fovPunch * 0.35, -0.4, 2.2),
      exposureFlare: this.exposureFlare,
      gunYawOffset: this.aimYaw,
      gunPitchOffset: this.aimPitch,
      gunSprintBlend: this.sprintBlend,
      leanX,
      leanRoll,
      tremorX,
      tremorY,
      tremorRoll,
    };
  }
}
