import * as THREE from 'three';
import {
  ADS_FOV,
  HIP_FOV,
  MAX_AMMO,
  MUZZLE_VELOCITY,
  RELOAD_DURATION,
  WEAPON_RPM,
  type FireMode,
} from './config';

export interface Projectile {
  active: boolean;
  prevPos: THREE.Vector3;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  isRicochet: boolean;
}

export interface WeaponStepEvents {
  reloadStage: 'magOut' | 'magIn' | 'boltSlap' | null;
  reloadComplete: boolean;
  dryFired: boolean;
}

export interface FiredShotInfo {
  muzzleOrigin: THREE.Vector3;
  rayDir: THREE.Vector3;
  velocity: THREE.Vector3;
  weaponImpulse: number;
}

export interface SwayState {
  offsetX: number;
  offsetY: number;
  pitch: number;
  yaw: number;
  roll: number;
}

// Strict clamped viewmodel sway bounds so the gun never drifts wildly or exposes hollow rear faces
export const MAX_SWAY_OFFSET_X = 0.024;
export const MAX_SWAY_OFFSET_Y = 0.018;
export const MAX_SWAY_PITCH = 0.042;
export const MAX_SWAY_YAW = 0.052;
export const MAX_SWAY_ROLL = 0.068;

// Exact shot cadence derived from 800 RPM
export const SHOT_INTERVAL = 60 / WEAPON_RPM; // 0.075s

// Reload stage timestamps (seconds inside RELOAD_DURATION = 1.42s)
export const RELOAD_STAGE_MAG_OUT = 0.18;
export const RELOAD_STAGE_MAG_IN = 0.78;
export const RELOAD_STAGE_BOLT_SLAP = 1.16;

// Shallow ricochet threshold on concrete floor (radians from horizontal)
export const RICOCHET_MAX_ANGLE_RAD = (22 * Math.PI) / 180;

/**
 * Pure swept ballistic step integrating gravity.
 * Advances `proj.prevPos <- proj.pos`, then updates velocity & position.
 */
export function stepBallisticProjectile(proj: Projectile, dt: number, gravity: number): void {
  proj.prevPos.copy(proj.pos);
  proj.vel.y += gravity * dt;
  // Subtle aerodynamic drag for 9x19mm
  const drag = Math.exp(-0.28 * dt);
  proj.vel.x *= drag;
  proj.vel.y *= drag;
  proj.vel.z *= drag;
  proj.pos.addScaledVector(proj.vel, dt);
  proj.age += dt;
  if (proj.age >= proj.maxAge) {
    proj.active = false;
  }
}

/**
 * Checks if an incoming ray direction hits a flat +Y floor at a shallow enough angle to ricochet.
 */
export function computeFloorRicochet(
  dir: THREE.Vector3,
  normal: THREE.Vector3,
): { ricochet: boolean; reflectDir: THREE.Vector3 } {
  const n = normal.clone().normalize();
  const d = dir.clone().normalize();
  const sinAngle = Math.abs(d.dot(n));
  const grazingAngle = Math.asin(Math.min(1, sinAngle));
  const reflectDir = d.clone().reflect(n).normalize();
  return {
    ricochet: grazingAngle < RICOCHET_MAX_ANGLE_RAD,
    reflectDir,
  };
}

/**
 * Pure 1D semi-implicit damped harmonic oscillator step.
 * Keeps springs rock-solid even during slow-mo or 120Hz substeps.
 */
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

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Complete decoupled PTR 9CT SBR weapon state machine:
 * - 30-rd magazine, 800 RPM semi/auto fire selector, R reload lockout & 3-stage cues
 * - True 6-DoF spring-damper recoil independently on weapon viewmodel AND player camera
 * - Partial unreturned recoil climb/drift (shots fired rapidly follow perturbed aim vector!)
 * - Tightly clamped viewmodel sway around shoulder-pivot root
 * - Swept ballistic projectiles with gravity & shallow floor ricochets
 */
export class WeaponController {
  public ammo = MAX_AMMO;
  public readonly maxAmmo = MAX_AMMO;
  public fireMode: FireMode = 'semi';

  public isReloading = false;
  public reloadTimer = 0;
  private reloadMagOutFired = false;
  private reloadMagInFired = false;
  private reloadBoltFired = false;

  public cooldown = 0;
  public triggerHeld = false;
  public triggerConsumed = false; // for semi-auto single-shot lock

  public adsBlend = 0; // 0 = hip, 1 = ADS
  public isAiming = false;

  // Bolt carrier visual stroke (0 = battery, 1 = fully rearward)
  public boltStroke = 0;
  public boltPhase = 0;
  public muzzleFlashTimer = 0;
  public triggerPull = 0;

  // Independent 6-DoF WEAPON viewmodel recoil spring
  public gunZ = 0;
  public gunZVel = 0;
  public gunPitch = 0;
  public gunPitchVel = 0;
  public gunYaw = 0;
  public gunYawVel = 0;
  public gunRoll = 0;
  public gunRollVel = 0;

  // Independent 6-DoF CAMERA recoil spring (drives actual sight/aim vector!)
  public camPitch = 0;
  public camPitchVel = 0;
  public camYaw = 0;
  public camYawVel = 0;
  public camRoll = 0;
  public camRollVel = 0;
  public camKickZ = 0;
  public camKickZVel = 0;

  // Subtle unreturned climb/drift added to player camera angles per shot (feels real, never snaps back to 0!)
  public unrecoveredPitchDelta = 0;
  public unrecoveredYawDelta = 0;

  // Cumulative rapid-fire instability ("heat/fatigue", 0..1, decays over 0.6s)
  public instability = 0;

  // Tightly clamped weapon sway (strafe + turn velocity)
  public readonly sway: SwayState = {
    offsetX: 0,
    offsetY: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
  };
  private swayTargetX = 0;
  private swayTargetY = 0;
  private swayTargetPitch = 0;
  private swayTargetYaw = 0;
  private swayTargetRoll = 0;

  // Crosshair spread (0..1)
  public spread = 0;

  // Deterministic lightweight LCG PRNG for recoil nuance
  private rng = 0x5f3759df;

  // Active ballistic projectiles (ring pool of 24)
  public readonly projectiles: Projectile[] = Array.from({ length: 24 }, () => ({
    active: false,
    prevPos: new THREE.Vector3(),
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    age: 0,
    maxAge: 2.0,
    isRicochet: false,
  }));
  private projCursor = 0;

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 0xffffffff;
  }

  private randSigned(): number {
    return this.rand() * 2 - 1;
  }

  public setFireMode(mode: FireMode): void {
    this.fireMode = mode;
  }

  public toggleFireMode(): FireMode {
    this.fireMode = this.fireMode === 'semi' ? 'auto' : 'semi';
    return this.fireMode;
  }

  public setTrigger(held: boolean): void {
    this.triggerHeld = held;
    if (!held) {
      this.triggerConsumed = false;
    }
  }

  public setAiming(aiming: boolean): void {
    this.isAiming = aiming && !this.isReloading;
  }

  public startReload(): boolean {
    if (this.isReloading || this.ammo >= this.maxAmmo) return false;
    this.isReloading = true;
    this.reloadTimer = 0;
    this.reloadMagOutFired = false;
    this.reloadMagInFired = false;
    this.reloadBoltFired = false;
    this.isAiming = false;
    return true;
  }

  public reset(): void {
    this.ammo = MAX_AMMO;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.reloadMagOutFired = false;
    this.reloadMagInFired = false;
    this.reloadBoltFired = false;
    this.cooldown = 0;
    this.triggerHeld = false;
    this.triggerConsumed = false;
    this.adsBlend = 0;
    this.isAiming = false;
    this.boltStroke = 0;
    this.boltPhase = 0;
    this.muzzleFlashTimer = 0;
    this.triggerPull = 0;
    this.gunZ = 0;
    this.gunZVel = 0;
    this.gunPitch = 0;
    this.gunPitchVel = 0;
    this.gunYaw = 0;
    this.gunYawVel = 0;
    this.gunRoll = 0;
    this.gunRollVel = 0;
    this.camPitch = 0;
    this.camPitchVel = 0;
    this.camYaw = 0;
    this.camYawVel = 0;
    this.camRoll = 0;
    this.camRollVel = 0;
    this.camKickZ = 0;
    this.camKickZVel = 0;
    this.unrecoveredPitchDelta = 0;
    this.unrecoveredYawDelta = 0;
    this.instability = 0;
    this.spread = 0;
    this.sway.offsetX = 0;
    this.sway.offsetY = 0;
    this.sway.pitch = 0;
    this.sway.yaw = 0;
    this.sway.roll = 0;
    for (let i = 0; i < this.projectiles.length; i++) {
      this.projectiles[i].active = false;
    }
  }

  public getCurrentFov(hipFov = HIP_FOV): number {
    return hipFov + (ADS_FOV - hipFov) * this.adsBlend;
  }

  public feedLookInput(dx: number, dy: number): void {
    const scale = 1 - this.adsBlend * 0.65;
    this.swayTargetYaw = clamp(this.swayTargetYaw - dx * 0.00045 * scale, -MAX_SWAY_YAW, MAX_SWAY_YAW);
    this.swayTargetPitch = clamp(this.swayTargetPitch - dy * 0.00038 * scale, -MAX_SWAY_PITCH, MAX_SWAY_PITCH);
    this.swayTargetRoll = clamp(this.swayTargetRoll - dx * 0.00055 * scale, -MAX_SWAY_ROLL, MAX_SWAY_ROLL);
  }

  public feedStrafeInput(localRightVel: number, localFwdVel: number): void {
    const scale = 1 - this.adsBlend * 0.72;
    this.swayTargetX = clamp(-localRightVel * 0.0046 * scale, -MAX_SWAY_OFFSET_X, MAX_SWAY_OFFSET_X);
    this.swayTargetY = clamp(-Math.abs(localRightVel) * 0.0008 * scale - Math.abs(localFwdVel) * 0.0005 * scale, -MAX_SWAY_OFFSET_Y, MAX_SWAY_OFFSET_Y);
  }

  /**
   * Checks whether a shot should fire this tick based on trigger state, cadence, reload lockout & ammo.
   */
  public canFireNow(): boolean {
    if (this.isReloading || this.cooldown > 0) return false;
    if (!this.triggerHeld) return false;
    if (this.fireMode === 'semi' && this.triggerConsumed) return false;
    return true;
  }

  /**
   * Executes one real shot: decrements magazine, injects independent 6-DoF spring impulses
   * to weapon AND camera, adds partial permanent climb/drift, and spawns a swept projectile.
   */
  public fireShot(
    rayOrigin: THREE.Vector3,
    aimDir: THREE.Vector3,
    recoilStrength: number,
    isMoving: boolean,
    exactBarrelRay = false,
  ): FiredShotInfo | null {
    if (this.ammo <= 0 || this.isReloading || this.cooldown > 0) return null;

    this.ammo -= 1;
    this.cooldown = SHOT_INTERVAL;
    this.triggerConsumed = true;
    this.triggerPull = 1.0;
    this.boltPhase = 0.001;
    this.muzzleFlashTimer = 0.04;

    const dir = aimDir.clone().normalize();
    if (!exactBarrelRay) {
      const adsMul = 1 - this.adsBlend * 0.42;
      const r = Math.max(0, recoilStrength);
      const chaos = 1 + this.instability * 0.85;

      // Legacy weapon wrist recoil (bypassed completely when Ch.7 recoilSystem is active!)
      this.gunZVel += (0.95 + this.rand() * 0.25) * r * (0.85 + 0.15 * adsMul);
      this.gunPitchVel += (1.28 + this.rand() * 0.48) * r * adsMul * chaos;
      this.gunYawVel += this.randSigned() * 0.65 * r * adsMul * chaos;
      const rollTwist = (0.035 + this.rand() * 0.044) * (this.rand() < 0.5 ? -1 : 1);
      this.gunRollVel += rollTwist * 18.0 * r * adsMul * chaos;

      const camScale = adsMul * r;
      this.camPitchVel += (0.38 + this.rand() * 0.18) * camScale * chaos;
      this.camYawVel += this.randSigned() * 0.24 * camScale * chaos;
      this.camRollVel += this.randSigned() * 0.30 * camScale * chaos;
      this.camKickZVel += 0.18 * camScale;

      this.unrecoveredPitchDelta += (0.0082 + this.rand() * 0.0056) * camScale * chaos;
      this.unrecoveredYawDelta += this.randSigned() * (0.0058 + this.instability * 0.0052) * camScale;

      this.instability = clamp(this.instability + 0.24, 0, 1);

      const baseMoa = this.adsBlend > 0.7 ? 0.0008 : 0.0024;
      const movePen = isMoving ? (this.adsBlend > 0.7 ? 0.0045 : 0.015) : 0;
      const rapidPen = this.spread * (this.adsBlend > 0.7 ? 0.012 : 0.026);
      const totalDisp = baseMoa + movePen + rapidPen;
      if (totalDisp > 0.0001) {
        const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
        if (right.lengthSq() < 0.01) right.set(1, 0, 0);
        const up = new THREE.Vector3().crossVectors(right, dir).normalize();
        dir.addScaledVector(right, this.randSigned() * totalDisp);
        dir.addScaledVector(up, this.randSigned() * totalDisp);
        dir.normalize();
      }
    }

    // Increase dynamic crosshair spread
    this.spread = clamp(this.spread + (this.adsBlend > 0.7 ? 0.18 : 0.34), 0, 1);

    // Spawn swept ballistic projectile directly from exact world barrel tip + forward vector
    const proj = this.projectiles[this.projCursor];
    this.projCursor = (this.projCursor + 1) % this.projectiles.length;
    proj.active = true;
    proj.age = 0;
    proj.maxAge = 2.0;
    proj.isRicochet = false;
    proj.prevPos.copy(rayOrigin);
    proj.pos.copy(rayOrigin);
    proj.vel.copy(dir).multiplyScalar(MUZZLE_VELOCITY);

    return {
      muzzleOrigin: rayOrigin.clone(),
      rayDir: dir,
      velocity: proj.vel.clone(),
      weaponImpulse: 1.0,
    };
  }

  public spawnRicochet(point: THREE.Vector3, reflectDir: THREE.Vector3, speed: number): void {
    const proj = this.projectiles[this.projCursor];
    this.projCursor = (this.projCursor + 1) % this.projectiles.length;
    proj.active = true;
    proj.age = 0;
    proj.maxAge = 0.65;
    proj.isRicochet = true;
    proj.prevPos.copy(point).addScaledVector(reflectDir, 0.02);
    proj.pos.copy(proj.prevPos);
    proj.vel.copy(reflectDir).multiplyScalar(Math.max(40, speed * 0.48));
  }

  public consumeUnrecoveredDrift(): { dPitch: number; dYaw: number } {
    const dPitch = this.unrecoveredPitchDelta;
    const dYaw = this.unrecoveredYawDelta;
    this.unrecoveredPitchDelta = 0;
    this.unrecoveredYawDelta = 0;
    return { dPitch, dYaw };
  }

  public step(dt: number, isMoving: boolean): WeaponStepEvents {
    const ev: WeaponStepEvents = {
      reloadStage: null,
      reloadComplete: false,
      dryFired: false,
    };

    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.muzzleFlashTimer > 0) this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - dt);
    // Decay rapid-fire instability over ~0.6s
    if (this.instability > 0) this.instability = Math.max(0, this.instability - dt / 0.6);
    this.triggerPull += (0 - this.triggerPull) * (1 - Math.exp(-24 * dt));

    // Reload timer + 3-stage tactile cues
    if (this.isReloading) {
      this.reloadTimer += dt;
      if (!this.reloadMagOutFired && this.reloadTimer >= RELOAD_STAGE_MAG_OUT) {
        this.reloadMagOutFired = true;
        ev.reloadStage = 'magOut';
      }
      if (!this.reloadMagInFired && this.reloadTimer >= RELOAD_STAGE_MAG_IN) {
        this.reloadMagInFired = true;
        ev.reloadStage = 'magIn';
      }
      if (!this.reloadBoltFired && this.reloadTimer >= RELOAD_STAGE_BOLT_SLAP) {
        this.reloadBoltFired = true;
        ev.reloadStage = 'boltSlap';
      }
      if (this.reloadTimer >= RELOAD_DURATION) {
        this.isReloading = false;
        this.reloadTimer = 0;
        this.ammo = this.maxAmmo;
        ev.reloadComplete = true;
      }
    }

    // Dry-fire click on empty mag press
    if (!this.isReloading && this.triggerHeld && !this.triggerConsumed && this.ammo <= 0 && this.cooldown <= 0) {
      this.triggerConsumed = true;
      this.cooldown = 0.22;
      ev.dryFired = true;
    }

    // Smooth damped ADS transition
    const adsTarget = this.isAiming && !this.isReloading ? 1 : 0;
    this.adsBlend += (adsTarget - this.adsBlend) * (1 - Math.exp(-15.5 * dt));

    // Bolt carrier reciprocation animation curve (fast rearward snap, firm return to battery)
    if (this.boltPhase > 0) {
      this.boltPhase += dt / 0.068;
      if (this.boltPhase >= 1) {
        this.boltPhase = 0;
        this.boltStroke = 0;
      } else if (this.boltPhase < 0.34) {
        this.boltStroke = Math.sin((this.boltPhase / 0.34) * (Math.PI * 0.5));
      } else {
        this.boltStroke = 1 - Math.pow((this.boltPhase - 0.34) / 0.66, 1.35);
      }
    } else if (this.isReloading && this.reloadTimer > 0.08 && this.reloadTimer < RELOAD_STAGE_BOLT_SLAP) {
      this.boltStroke = 1.0; // locked back during HK slap reload!
    } else {
      this.boltStroke += (0 - this.boltStroke) * (1 - Math.exp(-26 * dt));
    }

    // 6-DoF WEAPON spring-damper recovery (under-damped crisp shoulder kick)
    [this.gunZ, this.gunZVel] = stepSpring(this.gunZ, this.gunZVel, 0, 290, 22, dt);
    [this.gunPitch, this.gunPitchVel] = stepSpring(this.gunPitch, this.gunPitchVel, 0, 240, 19, dt);
    [this.gunYaw, this.gunYawVel] = stepSpring(this.gunYaw, this.gunYawVel, 0, 210, 18, dt);
    [this.gunRoll, this.gunRollVel] = stepSpring(this.gunRoll, this.gunRollVel, 0, 230, 19, dt);

    // 6-DoF CAMERA spring-damper recovery (slight under-damped jolt)
    [this.camPitch, this.camPitchVel] = stepSpring(this.camPitch, this.camPitchVel, 0, 165, 16, dt);
    [this.camYaw, this.camYawVel] = stepSpring(this.camYaw, this.camYawVel, 0, 155, 16, dt);
    [this.camRoll, this.camRollVel] = stepSpring(this.camRoll, this.camRollVel, 0, 170, 17, dt);
    [this.camKickZ, this.camKickZVel] = stepSpring(this.camKickZ, this.camKickZVel, 0, 240, 21, dt);

    // Tightly clamped weapon sway decay + smooth follow
    const swayFollow = 1 - Math.exp(-16 * dt);
    const swayRelax = Math.exp(-9.5 * dt);
    this.sway.offsetX += (this.swayTargetX - this.sway.offsetX) * swayFollow;
    this.sway.offsetY += (this.swayTargetY - this.sway.offsetY) * swayFollow;
    this.sway.pitch += (this.swayTargetPitch - this.sway.pitch) * swayFollow;
    this.sway.yaw += (this.swayTargetYaw - this.sway.yaw) * swayFollow;
    this.sway.roll += (this.swayTargetRoll - this.sway.roll) * swayFollow;
    this.swayTargetX *= swayRelax;
    this.swayTargetY *= swayRelax;
    this.swayTargetPitch *= swayRelax;
    this.swayTargetYaw *= swayRelax;
    this.swayTargetRoll *= swayRelax;

    // Crosshair spread recovery
    const targetSpread = isMoving ? (this.adsBlend > 0.7 ? 0.08 : 0.24) : 0;
    const rate = this.spread > targetSpread ? 4.2 : 8.0;
    this.spread += (targetSpread - this.spread) * (1 - Math.exp(-rate * dt));

    return ev;
  }

  /** Computes clean reload tilt/drop offsets for the weapon viewmodel */
  public getReloadPose(): { dropY: number; pitch: number; roll: number; magOffsetY: number } {
    if (!this.isReloading) return { dropY: 0, pitch: 0, roll: 0, magOffsetY: 0 };
    const t = this.reloadTimer / RELOAD_DURATION;
    const lift = Math.sin(clamp(t, 0, 1) * Math.PI);
    let magOffsetY = 0;
    if (this.reloadTimer > 0.14 && this.reloadTimer < 0.78) {
      const mt = (this.reloadTimer - 0.14) / (0.78 - 0.14);
      magOffsetY = -Math.sin(mt * Math.PI) * 1.45;
    }
    return {
      dropY: -lift * 0.068,
      pitch: lift * 0.24,
      roll: lift * 0.34,
      magOffsetY,
    };
  }
}
