import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RAGDOLL_INTEGRITY_CONFIG,
  clampGroundedCorpseImpulse,
  computeCorpseDamping,
  computeCorpseHeatSaturation,
  computeCorpseImpulseMagnitude,
  computeEffectiveHitPoint,
  decayCorpseHitHeat,
  projectSocketPair,
  type ProjectableBody,
  type Vec3Mut,
} from './ragdollIntegrity.ts';

function makeMockBody(x: number, y: number, z: number, mass: number, vx = 0, vy = 0, vz = 0): ProjectableBody {
  return {
    mass,
    invMass: mass > 0 ? 1 / mass : 0,
    position: { x, y, z },
    velocity: { x: vx, y: vy, z: vz },
    aabbNeedsUpdate: false,
  };
}

test('computeEffectiveHitPoint blends toward CoM cleanly without mutating inputs', () => {
  const hit = { x: 0.2, y: 1.0, z: 0.1 };
  const com = { x: 0.0, y: 1.0, z: 0.0 };
  const out = { x: 0, y: 0, z: 0 };
  computeEffectiveHitPoint(hit, com, 0.65, out);
  assert.ok(Math.abs(out.x - 0.07) < 1e-6);
  assert.ok(Math.abs(out.z - 0.035) < 1e-6);
  assert.equal(hit.x, 0.2);
});

test('clampGroundedCorpseImpulse forbids upward launch and floor-slam trampoline flips', () => {
  const out = { x: 0, y: 0, z: 0 };
  clampGroundedCorpseImpulse(0, 0.95, -0.31, 4.0, out);
  assert.ok(out.y <= 0.04 * 4.0 + 1e-6, `upward impulse exceeded +0.04*mag: ${out.y}`);

  clampGroundedCorpseImpulse(0, -0.95, -0.31, 4.0, out);
  assert.ok(out.y >= -0.35 * 4.0 - 1e-6, `downward impulse exceeded -0.35*mag: ${out.y}`);
  assert.ok(Math.hypot(out.x, out.y, out.z) <= 4.0 + 1e-5);
});

test('recentHitHeat decays with ~0.10s half-life and saturates AUTO follow-up corpse impulse to 0.30x', () => {
  assert.ok(Math.abs(computeCorpseHeatSaturation(0) - 1.0) < 1e-6);
  assert.ok(Math.abs(computeCorpseHeatSaturation(1) - 0.30) < 1e-6);

  const half = decayCorpseHitHeat(1.0, 0.10);
  assert.ok(Math.abs(half - 0.5) < 1e-6, `expected 0.5 after 0.10s half-life, got ${half}`);

  const coldMag = computeCorpseImpulseMagnitude(11.0, 0.22, 1.0, 0.0);
  const hotMag = computeCorpseImpulseMagnitude(11.0, 0.22, 1.0, 1.0);
  const crazyKeMag = computeCorpseImpulseMagnitude(40.0, 0.22, 1.0, 0.0);
  assert.ok(coldMag >= 2.0 && coldMag <= 3.0, `expected realistic 9mm deadweight twitch ~2.4 N*s, got ${coldMag}`);
  assert.ok(Math.abs(hotMag / coldMag - 0.30) < 1e-5);
  assert.ok(crazyKeMag <= 5.2, 'corpse impulse must stay capped regardless of high rifle KE');
});

test('computeCorpseDamping switches between crisp airborne drop and heavy grounded viscosity', () => {
  const air = computeCorpseDamping(false, DEFAULT_RAGDOLL_INTEGRITY_CONFIG.corpseGroundDamping);
  const gnd = computeCorpseDamping(true, DEFAULT_RAGDOLL_INTEGRITY_CONFIG.corpseGroundDamping);
  assert.equal(air.linearDamping, 0.15);
  assert.equal(air.angularDamping, 0.48);
  assert.equal(gnd.linearDamping, 0.42);
  assert.equal(gnd.angularDamping, 0.78);
});

test('projectSocketPair pulls separated bones back within MAX_GAP, strips outward velocity only, and protects floor', () => {
  const pelvis = makeMockBody(0, 0.08, 0, 14.0, 0, 0, 0);
  const thigh = makeMockBody(0.5, 0.01, 0, 9.0, 4.0, 0, 0); // separated + flying outward +X
  const res = projectSocketPair(
    pelvis,
    thigh,
    pelvis.position,
    thigh.position,
    0.015,
    0.045,
    0.04,
  );
  assert.equal(res.clamped, true);
  assert.ok(res.error > 0.49);
  const postSep = Math.hypot(
    thigh.position.x - pelvis.position.x,
    thigh.position.y - pelvis.position.y,
    thigh.position.z - pelvis.position.z,
  );
  assert.ok(postSep <= 0.08, `post-projection gap stayed too wide after floor clamp: ${postSep}`);
  assert.ok(thigh.position.y >= 0.04, 'floor clamp prevented bone from sinking under y=0');
  const len = Math.hypot(0.5, -0.07);
  const nx = 0.5 / len;
  const ny = -0.07 / len;
  const postRelDot =
    (thigh.velocity.x - pelvis.velocity.x) * nx + (thigh.velocity.y - pelvis.velocity.y) * ny;
  assert.ok(postRelDot <= 1e-5, `outward separating velocity must be stripped (got ${postRelDot})`);
  assert.equal(pelvis.aabbNeedsUpdate, true);
  assert.equal(thigh.aabbNeedsUpdate, true);
});
