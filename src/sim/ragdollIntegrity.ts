/**
 * Fix Chapter 2: Pure Ragdoll Integrity, Neck Torque, Socket Projection & Corpse Impulse Helpers.
 * Zero Three.js / DOM dependencies so `node:test` can verify every invariant in milliseconds.
 */

export interface RagdollIntegrityConfig {
  corpseImpulseScale: number; // 0.05..1.0, default 0.22 (~2–4 N*s realistic 9x19 deadweight twitch)
  headTorqueScale: number; // 0.2..1.5, default 0.55
  corpseGroundDamping: number; // 0.2..1.0, default 0.78 angular damping when grounded
  maxJointGapM: number; // hard outward socket projection gap tolerance (0.015 m)
  sleepMaxJointErrorM: number; // corpse may ONLY sleep if maxJointError < 0.03 m
  maxCorpseLinearSpeed: number; // 5.5 m/s grounded/falling corpse clamp
  maxCorpseAngularSpeed: number; // 8.0 rad/s corpse spin clamp
  maxHeadAngularSpeed: number; // 6.5 rad/s post-hit head whip clamp
  maxStandingKillLinearSpeed: number; // 7.5 m/s initial standing-kill frame clamp
  socketProjectionPasses: number; // 3 outward tree-ordered passes per FIXED_DT substep
}

export const DEFAULT_RAGDOLL_INTEGRITY_CONFIG: RagdollIntegrityConfig = {
  corpseImpulseScale: 0.22,
  headTorqueScale: 0.55,
  corpseGroundDamping: 0.78,
  maxJointGapM: 0.015,
  sleepMaxJointErrorM: 0.03,
  maxCorpseLinearSpeed: 5.5,
  maxCorpseAngularSpeed: 8.0,
  maxHeadAngularSpeed: 6.5,
  maxStandingKillLinearSpeed: 7.5,
  socketProjectionPasses: 8,
};

export interface RagdollIntegrityTelemetry {
  maxJointErrorCm: number;
  socketClampsCount: number;
  blockedDoubleKills: number;
  activeCorpses: number;
  maxCorpses: number;
}

export interface Vec3Mut {
  x: number;
  y: number;
  z: number;
}

export interface ProjectableBody {
  mass: number;
  invMass: number;
  position: Vec3Mut;
  velocity: Vec3Mut;
  aabbNeedsUpdate?: boolean;
}

export function clampFinite(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

/** Linearly blends a world hit point toward a bone's center of mass to curb edge-leverage spins. */
export function computeEffectiveHitPoint(
  hit: Vec3Mut,
  com: Vec3Mut,
  blendToCom: number,
  out: Vec3Mut,
): Vec3Mut {
  const t = clampFinite(blendToCom, 0, 1);
  out.x = hit.x + (com.x - hit.x) * t;
  out.y = hit.y + (com.y - hit.y) * t;
  out.z = hit.z + (com.z - hit.z) * t;
  return out;
}

/**
 * Strictly clamps vertical impulse on grounded dead corpses to [-0.35 * mag, +0.04 * mag]
 * and channels momentum mostly along the ground plane so corpses twitch & scoot instead of flipping.
 */
export function clampGroundedCorpseImpulse(
  dirX: number,
  dirY: number,
  dirZ: number,
  mag: number,
  out: Vec3Mut,
): Vec3Mut {
  const safeMag = Number.isFinite(mag) && mag > 0 ? mag : 0;
  let ix = dirX * safeMag;
  let iy = dirY * safeMag;
  let iz = dirZ * safeMag;

  if (!Number.isFinite(ix) || !Number.isFinite(iy) || !Number.isFinite(iz)) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    return out;
  }

  const minDown = -0.35 * safeMag;
  const maxUp = 0.04 * safeMag;
  if (iy < minDown) iy = minDown;
  if (iy > maxUp) iy = maxUp;

  // Keep total magnitude reasonable after vertical clamping
  const horizLen = Math.hypot(ix, iz);
  if (horizLen > 1e-6) {
    const targetHoriz = Math.sqrt(Math.max(0, safeMag * safeMag - iy * iy));
    // Gently boost horizontal slightly toward ground-plane drag, capped so it never exceeds safeMag
    const blended = horizLen + (targetHoriz - horizLen) * 0.65;
    const scale = Math.min(safeMag, blended) / horizLen;
    ix *= scale;
    iz *= scale;
  }

  out.x = ix;
  out.y = iy;
  out.z = iz;
  return out;
}

/** Scales rapid follow-up AUTO corpse impulse smoothly down from 1.0 to 0.30 as heat rises. */
export function computeCorpseHeatSaturation(recentHitHeat: number): number {
  const h = clampFinite(recentHitHeat, 0, 1);
  return 1.0 + (0.30 - 1.0) * h;
}

/** Exponential ~0.10s half-life decay for per-corpse AUTO hit saturation heat. */
export function decayCorpseHitHeat(recentHitHeat: number, dt: number): number {
  if (!Number.isFinite(recentHitHeat) || recentHitHeat <= 0) return 0;
  if (!Number.isFinite(dt) || dt <= 0) return clampFinite(recentHitHeat, 0, 1);
  const next = recentHitHeat * Math.pow(0.5, dt / 0.10);
  return next < 1e-4 ? 0 : clampFinite(next, 0, 1);
}

/** Heavy dead-flesh viscosity switch between airborne drop and floor contact. */
export function computeCorpseDamping(
  isGrounded: boolean,
  groundAngularDamping: number,
): { linearDamping: number; angularDamping: number } {
  const angGround = clampFinite(groundAngularDamping, 0.2, 1.0);
  if (isGrounded) {
    return { linearDamping: 0.42, angularDamping: angGround };
  }
  return { linearDamping: 0.15, angularDamping: Math.min(0.48, angGround) };
}

/** Computes a safe corpse impulse using a capped reference lethal impulse (never wild 5.56/7.62 KE jumps). */
export function computeCorpseImpulseMagnitude(
  referenceBulletImpulse: number,
  corpseImpulseScale: number,
  partScale: number,
  recentHitHeat: number,
): number {
  const base9mmRef = clampFinite(referenceBulletImpulse, 0, 14.0);
  const scale = clampFinite(corpseImpulseScale, 0.05, 1.0);
  const sat = computeCorpseHeatSaturation(recentHitHeat);
  // Realistic ~2–4 N*s deadweight twitch at default 0.22 * 11.0 * partScale
  const raw = base9mmRef * scale * partScale * sat;
  return clampFinite(raw, 0, 5.2);
}

/**
 * Inverse-mass-weighted hard outward socket projection for ONE parent->child bone pair:
 * - Zero bounce energy injected (strips ONLY outward separating relative velocity).
 * - Clamps child (and parent) above floor center limits so pulling down never shoves bones under y=0.
 * - Guards all math against NaN/Infinity.
 */
export function projectSocketPair(
  bodyA: ProjectableBody,
  bodyB: ProjectableBody,
  worldPivotA: Vec3Mut,
  worldPivotB: Vec3Mut,
  maxGap: number,
  minFloorCenterYA: number,
  minFloorCenterYB: number,
): { error: number; clamped: boolean } {
  const dx = worldPivotB.x - worldPivotA.x;
  const dy = worldPivotB.y - worldPivotA.y;
  const dz = worldPivotB.z - worldPivotA.z;
  const errSq = dx * dx + dy * dy + dz * dz;
  if (!Number.isFinite(errSq)) {
    return { error: 0, clamped: false };
  }
  const err = Math.sqrt(errSq);
  if (err <= maxGap || err <= 1e-6) {
    return { error: err, clamped: false };
  }

  const invA = bodyA.mass > 0 && Number.isFinite(bodyA.invMass) ? bodyA.invMass : 0;
  const invB = bodyB.mass > 0 && Number.isFinite(bodyB.invMass) ? bodyB.invMass : 0;
  const invSum = invA + invB;
  if (invSum <= 1e-6) {
    return { error: err, clamped: false };
  }

  const nx = dx / err;
  const ny = dy / err;
  const nz = dz / err;
  const corr = err - maxGap;
  const wA = (corr * invA) / invSum;
  const wB = (corr * invB) / invSum;

  bodyA.position.x += nx * wA;
  bodyA.position.y += ny * wA;
  bodyA.position.z += nz * wA;
  bodyB.position.x -= nx * wB;
  bodyB.position.y -= ny * wB;
  bodyB.position.z -= nz * wB;

  if (bodyA.position.y < minFloorCenterYA) bodyA.position.y = minFloorCenterYA;
  if (bodyB.position.y < minFloorCenterYB) bodyB.position.y = minFloorCenterYB;

  // Strip ONLY outward separating relative velocity (zero bounce energy injected)
  const relVelDot =
    (bodyB.velocity.x - bodyA.velocity.x) * nx +
    (bodyB.velocity.y - bodyA.velocity.y) * ny +
    (bodyB.velocity.z - bodyA.velocity.z) * nz;
  if (relVelDot > 0 && Number.isFinite(relVelDot)) {
    const velRemove = relVelDot / invSum;
    bodyA.velocity.x += nx * (velRemove * invA);
    bodyA.velocity.y += ny * (velRemove * invA);
    bodyA.velocity.z += nz * (velRemove * invA);
    bodyB.velocity.x -= nx * (velRemove * invB);
    bodyB.velocity.y -= ny * (velRemove * invB);
    bodyB.velocity.z -= nz * (velRemove * invB);
  }

  if (bodyA.aabbNeedsUpdate !== undefined) bodyA.aabbNeedsUpdate = true;
  if (bodyB.aabbNeedsUpdate !== undefined) bodyB.aabbNeedsUpdate = true;

  return { error: err, clamped: true };
}
