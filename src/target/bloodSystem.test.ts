import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOOD_DECAL_BASE_Y,
  BLOOD_DECAL_STEP_Y,
  BLOOD_POOL_BASE_Y,
  BLOOD_POOL_STEP_Y,
  BLOOD_SMEAR_BASE_Y,
  BLOOD_SMEAR_STEP_Y,
  DEFAULT_CH12_CONFIG,
  MAX_BLOOD_DECALS,
  MAX_BLOOD_SMEARS,
  OXBLOOD_LINEAR,
  classifyDecalImpact,
  computeCoagulationAgeFactor,
  computePoolRadiusM,
  computeStreakStretchRatio,
  computeWoundBurstSpec,
  getAnatomicalPressure,
  getRingFloorY,
  projectDownhillTangent,
} from './bloodMath';

function luminance(rgb: readonly [number, number, number]): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

describe('Chapter 12 bloodMath — linear oxblood palette', () => {
  it('orders deep pool < mid burgundy < thin ruby rim strictly in linear space', () => {
    const deep = luminance(OXBLOOD_LINEAR.deepPool);
    const mid = luminance(OXBLOOD_LINEAR.midBurgundy);
    const rim = luminance(OXBLOOD_LINEAR.thinRubyRim);
    assert.ok(deep < mid, `expected deep (${deep}) < mid (${mid})`);
    assert.ok(mid < rim, `expected mid (${mid}) < rim (${rim})`);
    // No ketchup/raw sRGB red!
    assert.ok(OXBLOOD_LINEAR.deepPool[0] < 0.02);
    assert.ok(OXBLOOD_LINEAR.midBurgundy[0] < 0.08);
    assert.ok(OXBLOOD_LINEAR.thinRubyRim[0] < 0.30);
    assert.ok(OXBLOOD_LINEAR.postMortemLumScale > 0.5 && OXBLOOD_LINEAR.postMortemLumScale < 0.85);
  });
});

describe('Chapter 12 bloodMath — entry/exit asymmetry & anatomical pressure', () => {
  it('produces faster, larger, wider exit bursts than entry bursts when enabled', () => {
    const entry = computeWoundBurstSpec('torso', false, true, 1.0, DEFAULT_CH12_CONFIG);
    const exit = computeWoundBurstSpec('torso', true, true, 1.0, DEFAULT_CH12_CONFIG);
    assert.ok(exit.mistCount > entry.mistCount);
    assert.ok(exit.streakCount > entry.streakCount);
    assert.ok(exit.speedMax > entry.speedMax * 2.0);
    assert.ok(exit.speedMin > entry.speedMin * 2.0);
    assert.equal(entry.deoxygenated, false);
    assert.equal(exit.deoxygenated, false);
  });

  it('scales anatomical pressure head > trunk > limb', () => {
    const head = getAnatomicalPressure('head');
    const trunk = getAnatomicalPressure('torso');
    const limb = getAnatomicalPressure('thighL');
    assert.ok(head.mistScale > trunk.mistScale && trunk.mistScale > limb.mistScale);
    assert.ok(head.streakScale > trunk.streakScale && trunk.streakScale > limb.streakScale);
    assert.ok(head.speedScale > trunk.speedScale && trunk.speedScale > limb.speedScale);
  });

  it('collapses post-mortem arterial spray to ~30% and marks deoxygenated', () => {
    const alive = computeWoundBurstSpec('torso', true, true, 1.0, DEFAULT_CH12_CONFIG);
    const dead = computeWoundBurstSpec('torso', true, false, 1.0, DEFAULT_CH12_CONFIG);
    assert.ok(dead.mistCount < alive.mistCount * 0.5);
    assert.ok(dead.streakCount < alive.streakCount * 0.5);
    assert.ok(dead.speedMax < alive.speedMax * 0.6);
    assert.equal(dead.deoxygenated, true);
  });

  it('honors mistAndStreaksEnabled = false', () => {
    const spec = computeWoundBurstSpec('torso', true, true, 1.0, {
      ...DEFAULT_CH12_CONFIG,
      mistAndStreaksEnabled: false,
    });
    assert.equal(spec.mistCount, 0);
    assert.equal(spec.streakCount, 0);
  });
});

describe('Chapter 12 bloodMath — forensic impact decals', () => {
  it('selects round tiles (0..3) and aspect 1.0..1.25 for vertical drips (slope < 0.35)', () => {
    const d = classifyDecalImpact(0.2, -3.5, 0.1, 0.72, 0.5);
    assert.ok(d.slope < 0.35);
    assert.ok(d.tileIndex >= 0 && d.tileIndex <= 3);
    assert.ok(d.aspect >= 1.0 && d.aspect <= 1.25);
  });

  it('selects elongated tiles (4..15), aspect 2.0..4.8, and atan2(vx,vz) yaw for angled spray', () => {
    const d = classifyDecalImpact(4.0, -2.0, 2.0, 0.6, 0.4);
    assert.ok(d.slope > 0.7);
    assert.ok(d.tileIndex >= 4 && d.tileIndex <= 15);
    assert.ok(d.aspect >= 2.0 && d.aspect <= 4.8);
    assert.ok(Math.abs(d.yawRad - Math.atan2(4.0, 2.0)) < 1e-6);
  });
});

describe('Chapter 12 bloodMath — pools, coagulation, drips, stretch, stratification', () => {
  it('surges fast 0..4s, creeps 4..28s, plateaus after 28s, and coagulates 25..55s', () => {
    const r0 = computePoolRadiusM(0, 0.6, 1.0);
    const r4 = computePoolRadiusM(4, 0.6, 1.0);
    const r28 = computePoolRadiusM(28, 0.6, 1.0);
    const r60 = computePoolRadiusM(60, 0.6, 1.0);
    assert.ok(r0 < 0.10);
    assert.ok(r4 > 0.2 && r4 <= 0.35);
    assert.ok(r28 > r4 && Math.abs(r28 - 0.6) < 0.02);
    assert.ok(Math.abs(r60 - r28) < 1e-4);

    assert.equal(computeCoagulationAgeFactor(10), 0);
    assert.equal(computeCoagulationAgeFactor(25), 0);
    const c40 = computeCoagulationAgeFactor(40);
    assert.ok(c40 > 0.45 && c40 < 0.55);
    assert.equal(computeCoagulationAgeFactor(60), 1);
  });

  it('zeros downhill drip steepness on upward-facing surfaces', () => {
    const flat = projectDownhillTangent(0, -1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1);
    assert.equal(flat.steepness, 0);

    const wall = projectDownhillTangent(0, -1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0);
    assert.ok(wall.steepness > 0.99);
    assert.ok(Math.abs(wall.dirV - -1) < 1e-5);
  });

  it('clamps velocity streak stretch ratio to [1.8, 9.5] and guards NaN', () => {
    assert.equal(computeStreakStretchRatio(NaN), 1.8);
    assert.equal(computeStreakStretchRatio(-5), 1.8);
    assert.equal(computeStreakStretchRatio(0.5), 1.8);
    assert.equal(computeStreakStretchRatio(100), 9.5);
    const mid = computeStreakStretchRatio(8);
    assert.ok(Math.abs(mid - 5.4) < 1e-5);
  });

  it('strictly stratifies decals < smears < pools to prevent Z-fighting', () => {
    const maxDecalY = getRingFloorY(BLOOD_DECAL_BASE_Y, MAX_BLOOD_DECALS - 1, BLOOD_DECAL_STEP_Y);
    const minSmearY = getRingFloorY(BLOOD_SMEAR_BASE_Y, 0, BLOOD_SMEAR_STEP_Y);
    const maxSmearY = getRingFloorY(BLOOD_SMEAR_BASE_Y, MAX_BLOOD_SMEARS - 1, BLOOD_SMEAR_STEP_Y);
    const minPoolY = getRingFloorY(BLOOD_POOL_BASE_Y, 0, BLOOD_POOL_STEP_Y);
    assert.ok(maxDecalY >= minSmearY ? false : true, `decal (${maxDecalY}) must stay below smear (${minSmearY})`);
    assert.ok(maxSmearY < minPoolY, `smear (${maxSmearY}) must stay below pool (${minPoolY})`);
  });
});
