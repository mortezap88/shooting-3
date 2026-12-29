import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CH11_HARD_SLEEP_CAP_S,
  CH11_MAX_ARM_TORQUE_NM,
  CH11_MAX_HEAD_YAW_RAD,
  CH11_MAX_KNEE_TORQUE_NM,
  CH11_MAX_TORSO_TORQUE_NM,
  DEFAULT_CH11_CONFIG,
  DeathProfileController,
  classifyDeathProfile,
  computeCalibratedLethalImpulse,
  getPresetLethalScale,
  setBodyGroundImpactHook,
  setDeathProfileStartedHook,
} from './deathProfiles';

test('classifyDeathProfile maps head->cns, pelvis/legs->spinal, chest/arms->thoracic', () => {
  assert.equal(classifyDeathProfile('head'), 'cns');
  assert.equal(classifyDeathProfile('pelvis'), 'spinal');
  assert.equal(classifyDeathProfile('thighL'), 'spinal');
  assert.equal(classifyDeathProfile('shinR'), 'spinal');
  assert.equal(classifyDeathProfile('torso', true, false), 'spinal');
  assert.equal(classifyDeathProfile('torso', false, true), 'spinal');
  assert.equal(classifyDeathProfile('torso'), 'thoracic');
  assert.equal(classifyDeathProfile('upperArmL'), 'thoracic');
});

test('computeCalibratedLethalImpulse scales cleanly with Ch.7 presets and clamps vertical launch', () => {
  const out = { x: 0, y: 0, z: 0 };
  assert.equal(getPresetLethalScale('mp5'), 1.0);
  assert.equal(getPresetLethalScale('556'), 1.25);
  assert.equal(getPresetLethalScale('762'), 1.45);

  const magMp5 = computeCalibratedLethalImpulse(0, 0.9, -0.4, 'torso', 'mp5', 1.0, 1.0, out);
  assert.ok(magMp5 >= 5.5 && magMp5 <= 9.0, `9mm torso impulse should sit in 5.5..9.0 N*s, got ${magMp5}`);
  assert.ok(out.y <= 0.08 * magMp5 + 1e-6, `upward impulse must clamp <= +0.08*|J|, got ${out.y}`);

  const mag556 = computeCalibratedLethalImpulse(0, -0.95, -0.3, 'torso', '556', 1.0, 1.0, out);
  assert.ok(Math.abs(mag556 - magMp5 * 1.25) < 1e-5);
  assert.ok(out.y >= -0.30 * mag556 - 1e-6, `downward impulse must clamp >= -0.30*|J|, got ${out.y}`);

  const mag762 = computeCalibratedLethalImpulse(0, 0, -1, 'head', '762', 1.0, 1.0, out);
  assert.ok(mag762 > magMp5 * 0.6);
});

test('cns profile snaps muscleTone to 0 within 0.05s and provides brief vertical knee-unlock bias', () => {
  const ctrl = new DeathProfileController(11);
  let startedProfile = '';
  setDeathProfileStartedHook((_id, prof) => {
    startedProfile = prof;
  });
  ctrl.start('cns', 2.4, 0.1, false);
  assert.equal(startedProfile, 'cns');
  assert.equal(ctrl.lowerTone, 0);

  // Brief knee-unlock bias at t=0.02s
  const early = ctrl.step(0.02, DEFAULT_CH11_CONFIG);
  assert.ok(early.kneeTorqueL > 0 && early.kneeTorqueR > 0);
  assert.ok(Math.abs(early.kneeTorqueL) <= CH11_MAX_KNEE_TORQUE_NM);

  // Total lights-out shutdown by t=0.06s
  for (let i = 0; i < 6; i++) ctrl.step(1 / 120, DEFAULT_CH11_CONFIG);
  assert.equal(ctrl.muscleTone, 0);
  assert.equal(ctrl.upperTone, 0);
  assert.equal(ctrl.lowerTone, 0);

  // Pause freeze check
  const tBefore = ctrl.deathElapsed;
  ctrl.step(0, DEFAULT_CH11_CONFIG);
  assert.equal(ctrl.deathElapsed, tBefore);

  setDeathProfileStartedHook(null);
});

test('spinal drops lower body tone immediately while upper torso holds decreasing shock tone', () => {
  const ctrl = new DeathProfileController(22);
  ctrl.start('spinal', 3.7, -0.3, false);
  const early = ctrl.step(0.04, DEFAULT_CH11_CONFIG);
  assert.equal(early.lowerTone, 0);
  assert.ok(early.upperTone > 0.35, `spinal upper shock tone should still be active at 0.04s, got ${early.upperTone}`);
  assert.ok(Math.abs(early.spineHunchBias) <= CH11_MAX_TORSO_TORQUE_NM);

  for (let i = 0; i < 60; i++) ctrl.step(1 / 120, DEFAULT_CH11_CONFIG);
  assert.equal(ctrl.upperTone, 0);
});

test('thoracic profile produces asymmetric torques, clamped head yaw, ground hook cooldown, and hard sleep cap', () => {
  const impacts: Array<{ part: string; spd: number }> = [];
  setBodyGroundImpactHook((_id, part, spd) => {
    impacts.push({ part, spd });
  });

  const ctrl = new DeathProfileController(33);
  ctrl.start('thoracic', 1.2, 0.2, false);
  const o1 = ctrl.step(1 / 120, DEFAULT_CH11_CONFIG);
  assert.ok(o1.spineHunchBias > 0);
  assert.ok(o1.elbowTorqueL >= 0 && o1.elbowTorqueL <= CH11_MAX_ARM_TORQUE_NM);
  assert.ok(Math.abs(o1.headRestYawTargetRad) <= CH11_MAX_HEAD_YAW_RAD + 1e-6);

  // Simulate torso ground impact -> triggers hook once, cooldown blocks rapid drumroll!
  const hit1 = ctrl.notifyBoneGroundContact('torso', 'torso', 0.14, 0.12, -2.4, 0, 0.14, -18);
  const hitSpam = ctrl.notifyBoneGroundContact('torso', 'torso', 0.14, 0.12, -2.1, 0, 0.14, -18);
  assert.equal(hit1, true);
  assert.equal(hitSpam, false);
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0].part, 'torso');

  // Verify exhale settle & hard sleep cap <= 3.5s
  let maxExhale = 0;
  let maxTremorRad = 0;
  for (let i = 0; i < 460; i++) {
    const o = ctrl.step(1 / 120, DEFAULT_CH11_CONFIG);
    if (o.exhaleRibScaleDrop > maxExhale) maxExhale = o.exhaleRibScaleDrop;
    if (Math.abs(o.tremorOffsetRad) > maxTremorRad) maxTremorRad = Math.abs(o.tremorOffsetRad);
  }
  assert.ok(maxExhale > 0.02, `expected subtle ribcage exhale settle, got ${maxExhale}`);
  assert.ok(maxTremorRad < 0.05, `micro-tremor must stay ultra-subtle, got ${maxTremorRad}`);
  assert.ok(ctrl.postMortemTimer <= CH11_HARD_SLEEP_CAP_S + 1e-6);
  assert.equal(ctrl.out.allowFinalSleep, true);
  assert.equal(ctrl.muscleTone, 0);

  setBodyGroundImpactHook(null);
});

test('5 consecutive corpses receive distinct silhouette parameters', () => {
  const signatures = new Set<string>();
  for (let id = 1; id <= 5; id++) {
    const c = new DeathProfileController(id);
    c.start('thoracic', id * 1.9, 0, false);
    const o = c.step(0.05, DEFAULT_CH11_CONFIG);
    signatures.add(
      `${c.dominantFallSide}:${o.kneeTargetFlexL.toFixed(3)}:${o.elbowTargetFlexL.toFixed(3)}:${o.headRestYawTargetRad.toFixed(3)}`,
    );
  }
  assert.equal(signatures.size, 5, 'all 5 corpses should have distinct fall silhouettes');
});

test('skipPostMortem allows immediate final sleep for fast burst tests', () => {
  const c = new DeathProfileController(99);
  c.start('cns', 0.5, 0, true);
  const o = c.step(0.02, DEFAULT_CH11_CONFIG);
  assert.equal(o.allowFinalSleep, true);
  assert.equal(o.tremorPart, null);
  assert.equal(o.exhaleRibScaleDrop, 0);
});
