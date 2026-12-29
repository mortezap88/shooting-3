import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BallisticsPool,
  CH8_CALIBER_PROFILES,
  CH8_MAX_PROJECTILES,
  CH8_MIN_KE_RATIO,
  computeKeRatio,
  DEFAULT_CH8_CONFIG,
  evaluateFloorRicochet,
  evaluatePenetration,
  isExtremityPart,
} from './ballistics.ts';

describe('BallisticsPool (Chapter 8)', () => {
  it('syncs caliber profiles cleanly with Ch.7 presets (mp5 / 556 / 762)', () => {
    assert.equal(CH8_CALIBER_PROFILES.mp5.muzzleVel, 390);
    assert.equal(CH8_CALIBER_PROFILES.mp5.massKg, 0.008);
    assert.equal(CH8_CALIBER_PROFILES['556'].muzzleVel, 880);
    assert.equal(CH8_CALIBER_PROFILES['556'].massKg, 0.004);
    assert.equal(CH8_CALIBER_PROFILES['762'].muzzleVel, 820);
    assert.equal(CH8_CALIBER_PROFILES['762'].massKg, 0.0097);
    assert.equal(CH8_CALIBER_PROFILES.mp5.penetratesTorso, false);
    assert.equal(CH8_CALIBER_PROFILES['556'].penetratesTorso, true);
    assert.equal(CH8_CALIBER_PROFILES['762'].penetratesTorso, true);
    assert.equal(DEFAULT_CH8_CONFIG.casingScale, 1.0);
    assert.equal(DEFAULT_CH8_CONFIG.brassBrightness, 0.85);
  });

  it('uses point-blank safe sweep anchor on segment 0 and integrates gravity + quadratic drag', () => {
    const pool = new BallisticsPool();
    const p = pool.spawnShot(
      { x: 0, y: 1.5, z: -0.6 },
      { x: 0, y: 0, z: -1 },
      'mp5',
      { x: 0, y: 1.5, z: -0.15 },
    );
    const alive = pool.integrateOne(p, 1 / 120, -9.81);
    assert.equal(alive, true);
    assert.ok(Math.abs(p.prevPosZ - -0.15) < 1e-6, 'segment 0 must start behind muzzle');
    assert.ok(p.posZ < -0.6, 'projectile must advance downrange');
    assert.ok(p.velY < 0, 'gravity must accelerate projectile downward');
    assert.ok(Math.abs(p.velZ) < 390, 'quadratic drag must slow projectile');

    // Segment 1 starts cleanly from previous posZ
    const oldZ = p.posZ;
    pool.integrateOne(p, 1 / 120, -9.81);
    assert.ok(Math.abs(p.prevPosZ - oldZ) < 1e-6);
  });

  it('clamps kinetic energy ratio cleanly between 0.15 and 1.0', () => {
    assert.equal(computeKeRatio(390 * 390, 390), 1.0);
    assert.equal(computeKeRatio(999 * 999, 390), 1.0);
    assert.equal(computeKeRatio(10 * 10, 390), CH8_MIN_KE_RATIO);
    const mid = computeKeRatio(250 * 250, 390);
    assert.ok(mid > 0.35 && mid < 0.5);
  });

  it('triggers grazing floor ricochet only under 18 deg and sufficient KE', () => {
    // 10 deg downward graze -> SHOULD ricochet!
    const rad10 = (10 * Math.PI) / 180;
    const ok = evaluateFloorRicochet(
      0, -Math.sin(rad10), -Math.cos(rad10),
      0, 1, 0,
      0.8,
      0.2, -0.3, 0.5,
    );
    assert.equal(ok.ricochet, true);
    assert.ok(ok.reflectY > 0);
    assert.ok(ok.speedRetain >= 0.45 && ok.speedRetain <= 0.60);

    // 45 deg steep hit -> NO ricochet
    const rad45 = (45 * Math.PI) / 180;
    const steep = evaluateFloorRicochet(
      0, -Math.sin(rad45), -Math.cos(rad45),
      0, 1, 0,
      0.9,
      0, 0, 0.5,
    );
    assert.equal(steep.ricochet, false);

    // 10 deg graze with depleted KE (0.18 <= 0.25) -> NO ricochet
    const lowKe = evaluateFloorRicochet(
      0, -Math.sin(rad10), -Math.cos(rad10),
      0, 1, 0,
      0.18,
      0, 0, 0.5,
    );
    assert.equal(lowKe.ricochet, false);
  });

  it('handles soft-target limb penetration for all calibers and torso penetration only for 5.56/7.62', () => {
    assert.equal(isExtremityPart('forearmL'), true);
    assert.equal(isExtremityPart('shinR'), true);
    assert.equal(isExtremityPart('torso'), false);

    // 9x19 limb -> penetrates, torso -> stops
    const mp5Arm = evaluatePenetration('mp5', 'forearmL', 0.85, 0, true, 0.5);
    assert.equal(mp5Arm.penetrate, true);
    assert.ok(mp5Arm.velRetain >= 0.28 && mp5Arm.velRetain <= 0.45);
    assert.equal(evaluatePenetration('mp5', 'torso', 0.95, 0, true, 0.5).penetrate, false);

    // 5.56 torso high energy -> penetrates once, never twice
    assert.equal(evaluatePenetration('556', 'torso', 0.85, 0, true, 0.5).penetrate, true);
    assert.equal(evaluatePenetration('556', 'torso', 0.85, 1, true, 0.5).penetrate, false);
    assert.equal(evaluatePenetration('556', 'torso', 0.25, 0, true, 0.5).penetrate, false);
    assert.equal(evaluatePenetration('762', 'torso', 0.70, 0, false, 0.5).penetrate, false);
  });

  it('tracks ignoreBodyId on exit continuation and clears pools/arcs completely', () => {
    const pool = new BallisticsPool();
    const parent = pool.spawnShot({ x: 0, y: 1.3, z: 0 }, { x: 0, y: 0, z: -1 }, '762');
    const exit = pool.spawnPenetration(parent, { x: 0, y: 1.3, z: -10 }, { x: 0, y: 0, z: -1 }, 0.35, 42);
    assert.equal(exit.ignoreBodyId, 42);
    assert.equal(exit.penetrationCount, 1);
    assert.ok(exit.posZ < -10.05);

    const rc = pool.spawnRicochet(parent, { x: 0, y: 0.0, z: -8 }, { x: 0, y: 0.2, z: -1 }, 0.5);
    assert.equal(rc.isRicochet, true);
    assert.equal(rc.ricochetCount, 1);

    // Ring buffer capacity safety
    for (let i = 0; i < CH8_MAX_PROJECTILES + 10; i++) {
      pool.spawnShot({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 }, 'mp5');
    }
    assert.equal(pool.countActive(), CH8_MAX_PROJECTILES);

    pool.clear();
    assert.equal(pool.countActive(), 0);
    assert.equal(pool.lastImpactKind, 'None');
    assert.ok(pool.arcs.every((a) => !a.active && a.count === 0));
  });
});
