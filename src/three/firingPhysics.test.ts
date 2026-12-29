import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOLT_MAX_STROKE,
  CAMERA_PRESETS,
  STOCK_TRAVEL,
  computeBoltOffset,
  computeStockSlideOffset,
  createFiringState,
  setStockMode,
  stepFiringState,
  triggerShot,
} from './firingPhysics';

test('triggerShot increments shot counter, spikes muzzle flash, and spawns right-side brass casing', () => {
  const state = createFiringState(42);
  assert.equal(state.shotCount, 0);
  const fired = triggerShot(state);
  assert.equal(fired, true);
  assert.equal(state.shotCount, 1);
  assert.equal(state.muzzleFlash, 1);
  assert.equal(state.triggerPull, 1);

  const activeCasings = state.casings.filter((c) => c.active);
  assert.equal(activeCasings.length, 1);
  // Shooter right side is -Z
  assert.ok(activeCasings[0].vz < 0, 'Shell casing must eject toward right side (-Z)');
  assert.ok(activeCasings[0].vy > 0, 'Shell casing must pop upward (+Y)');
});

test('semi-auto cooldown prevents double triggering within cooldown window', () => {
  const state = createFiringState(7);
  assert.equal(triggerShot(state), true);
  assert.equal(triggerShot(state), false);
  assert.equal(state.shotCount, 1);

  for (let i = 0; i < 6; i++) {
    stepFiringState(state, 0.025);
  }
  assert.equal(triggerShot(state), true);
  assert.equal(state.shotCount, 2);
});

test('bolt cycles rearward to full stroke and returns cleanly to battery', () => {
  const state = createFiringState(9);
  triggerShot(state);

  let peakBolt = 0;
  let peakRecoil = 0;
  for (let i = 0; i < 80; i++) {
    stepFiringState(state, 0.016);
    peakBolt = Math.max(peakBolt, state.boltCycle);
    peakRecoil = Math.max(peakRecoil, state.recoilX);
  }

  assert.ok(peakBolt > 0.85, `Expected near-full bolt stroke, got ${peakBolt}`);
  assert.ok(peakRecoil > 0.05, `Expected positive rearward recoil (+X), got ${peakRecoil}`);
  assert.equal(state.boltCycle, 0, 'Bolt must return fully to battery');
  assert.equal(state.muzzleFlash, 0, 'Muzzle flash must extinguish');
  assert.ok(Math.abs(state.recoilX) < 0.002, 'Recoil must settle cleanly');
  assert.equal(computeBoltOffset(1), BOLT_MAX_STROKE);
});

test('stock mode slides CS1 stock smoothly forward into collapsed position', () => {
  const state = createFiringState(1);
  setStockMode(state, 'collapsed');
  for (let i = 0; i < 60; i++) {
    stepFiringState(state, 0.02);
  }
  assert.ok(state.stockLerp > 0.99);
  assert.ok(Math.abs(computeStockSlideOffset(state.stockLerp) + STOCK_TRAVEL) < 0.02);

  setStockMode(state, 'extended');
  for (let i = 0; i < 60; i++) {
    stepFiringState(state, 0.02);
  }
  assert.ok(state.stockLerp < 0.01);
});

test('camera presets place left side at +Z and right ejection port side at -Z', () => {
  assert.ok(CAMERA_PRESETS.left.position[2] > 0);
  assert.ok(CAMERA_PRESETS.right.position[2] < 0);
});
