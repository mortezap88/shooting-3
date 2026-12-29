import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CH10_HEAD_PITCH_MAX,
  CH10_HEAD_PITCH_MIN,
  CH10_HEAD_YAW_MAX,
  CH10_LEG_DISABLE_THRESHOLD,
  CH10_PELVIS_COLLAPSE_THRESHOLD,
  CH10_WOUND_GUARD_NORMAL_OFFSET,
  DEFAULT_CH10_CONFIG,
  HitReactionController,
  setHitReactionAudioHook,
  solveTwoBoneIK,
  targetLocalToWorldXZ,
  worldToTargetLocalXZ,
  type TwoBoneIKResult,
} from './hitReactions';

function makeIKOut(): TwoBoneIKResult {
  return { midX: 0, midY: 0, midZ: 0, endX: 0, endY: 0, endZ: 0, dist: 0 };
}

test('worldToTargetLocalXZ and targetLocalToWorldXZ are exact inverses across facing angles', () => {
  const localOut = { x: 0, z: 0 };
  const worldOut = { x: 0, z: 0 };
  for (const yaw of [0, Math.PI * 0.5, -Math.PI * 0.75, Math.PI * 0.33]) {
    worldToTargetLocalXZ(0.42, -0.78, yaw, localOut);
    targetLocalToWorldXZ(localOut.x, localOut.z, yaw, worldOut);
    assert.ok(Math.abs(worldOut.x - 0.42) < 1e-6);
    assert.ok(Math.abs(worldOut.z - -0.78) < 1e-6);
  }
});

test('solveTwoBoneIK never produces NaN, clamps reach safely, and bends knee strictly forward', () => {
  const out = makeIKOut();
  // Over-extended target beyond L1 + L2
  solveTwoBoneIK(0, 1.0, 0, 0, -2.5, 0, 0, 0.2, 0.95, 0.44, 0.48, out);
  assert.ok(Number.isFinite(out.midX) && Number.isFinite(out.midY) && Number.isFinite(out.midZ));
  assert.ok(out.dist <= 0.44 + 0.48 - 0.0049);
  assert.ok(out.midZ > 0, `expected forward knee bend (+Z), got ${out.midZ}`);

  // Collapsed target right at root (zero distance)
  solveTwoBoneIK(0, 0.9, 0, 0, 0.9, 0, 0, 0.2, 0.95, 0.44, 0.48, out);
  assert.ok(Number.isFinite(out.midX) && Number.isFinite(out.midY) && Number.isFinite(out.midZ));
  assert.ok(out.dist >= Math.abs(0.44 - 0.48) + 0.0049);

  // Collinear pole fallback
  solveTwoBoneIK(0, 0.9, 0, 0, 0.2, 0, 0, -1, 0, 0.44, 0.48, out);
  assert.ok(Number.isFinite(out.midX) && Number.isFinite(out.midY) && Number.isFinite(out.midZ));
});

test('directional hits produce anatomically correct r x J torque (chest buckle, shoulder twist, abdomen jackknife)', () => {
  // 1. Center chest front hit -> hollow-chest backward buckle (-torsoPitch)
  const chestCtrl = new HitReactionController(0, -18, 1, 0.105, 0);
  chestCtrl.applyHit(
    {
      part: 'torso',
      hitWorldX: 0,
      hitWorldY: 1.38,
      hitWorldZ: -17.88,
      boneWorldX: 0,
      boneWorldY: 1.30,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: -0.02,
      rayDirZ: -1,
      keRatio: 0.95,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.5,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  chestCtrl.step(0.05, 1, false, 0, DEFAULT_CH10_CONFIG);
  assert.ok(chestCtrl.out.torsoPitch < -0.05, `front chest hit must pitch torso back (<0), got ${chestCtrl.out.torsoPitch}`);
  assert.ok(chestCtrl.out.headPitch >= CH10_HEAD_PITCH_MIN && chestCtrl.out.headPitch <= CH10_HEAD_PITCH_MAX);

  // 2. Right shoulder (-X) front hit twists RIGHT (-torsoYaw); Left shoulder (+X) twists LEFT (+torsoYaw)
  const rCtrl = new HitReactionController(0, -18, 2, 0.105, 0);
  rCtrl.applyHit(
    {
      part: 'torso',
      hitWorldX: -0.17,
      hitWorldY: 1.44,
      hitWorldZ: -17.88,
      boneWorldX: 0,
      boneWorldY: 1.30,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: 0,
      rayDirZ: -1,
      keRatio: 0.95,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.5,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  rCtrl.step(0.05, 1, false, 0, DEFAULT_CH10_CONFIG);
  assert.ok(rCtrl.out.torsoYaw < -0.05, `right shoulder hit must twist right (<0), got ${rCtrl.out.torsoYaw}`);

  const lCtrl = new HitReactionController(0, -18, 3, 0.105, 0);
  lCtrl.applyHit(
    {
      part: 'torso',
      hitWorldX: 0.17,
      hitWorldY: 1.44,
      hitWorldZ: -17.88,
      boneWorldX: 0,
      boneWorldY: 1.30,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: 0,
      rayDirZ: -1,
      keRatio: 0.95,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.5,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  lCtrl.step(0.05, 1, false, 0, DEFAULT_CH10_CONFIG);
  assert.ok(lCtrl.out.torsoYaw > 0.05, `left shoulder hit must twist left (>0), got ${lCtrl.out.torsoYaw}`);

  // 3. Abdomen hit -> distinct jackknife FORWARD fold (+torsoPitch)
  const abdCtrl = new HitReactionController(0, -18, 4, 0.105, 0);
  abdCtrl.applyHit(
    {
      part: 'torso',
      hitWorldX: 0,
      hitWorldY: 1.14,
      hitWorldZ: -17.88,
      boneWorldX: 0,
      boneWorldY: 1.30,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: 0,
      rayDirZ: -1,
      keRatio: 0.95,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.5,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  abdCtrl.step(0.06, 1, false, 0, DEFAULT_CH10_CONFIG);
  assert.ok(abdCtrl.out.torsoPitch > 0.08, `abdomen hit must fold forward (+pitch), got ${abdCtrl.out.torsoPitch}`);
});

test('non-lethal chest hit triggers zero-slide capture-point stumble step with planted foot pinned', () => {
  const ctrl = new HitReactionController(0, -18, 5, 0.105, 0);
  const startLX = ctrl.footWorldLX;
  const startLZ = ctrl.footWorldLZ;
  const startRX = ctrl.footWorldRX;
  const startRZ = ctrl.footWorldRZ;

  const res = ctrl.applyHit(
    {
      part: 'torso',
      hitWorldX: 0,
      hitWorldY: 1.38,
      hitWorldZ: -17.88,
      boneWorldX: 0,
      boneWorldY: 1.30,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: 0,
      rayDirZ: -1,
      keRatio: 1.0,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.8,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );

  assert.equal(res.triggeredStumble, true);
  assert.equal(ctrl.stanceMode, 'stepping');

  // Step partway through parabolic swing arc (realistic 1/60s frames; step() clamps single dt <= 0.05s)
  for (let i = 0; i < 9; i++) {
    ctrl.step(1 / 60, 1, false, 0, DEFAULT_CH10_CONFIG);
  }
  const plantedIsLeft = ctrl.out.footPlantedL;
  if (plantedIsLeft) {
    assert.ok(Math.abs(ctrl.footWorldLX - startLX) < 1e-6 && Math.abs(ctrl.footWorldLZ - startLZ) < 1e-6);
    assert.equal(ctrl.footWorldLY, 0);
    assert.ok(ctrl.footWorldRY > 0.03, `swing foot must lift along parabolic arc, got ${ctrl.footWorldRY}`);
    assert.ok(ctrl.footWorldRZ < startRZ - 0.05, 'swing foot must step backward along shot direction');
  } else {
    assert.ok(Math.abs(ctrl.footWorldRX - startRX) < 1e-6 && Math.abs(ctrl.footWorldRZ - startRZ) < 1e-6);
    assert.equal(ctrl.footWorldRY, 0);
    assert.ok(ctrl.footWorldLY > 0.03, `swing foot must lift along parabolic arc, got ${ctrl.footWorldLY}`);
    assert.ok(ctrl.footWorldLZ < startLZ - 0.05, 'swing foot must step backward along shot direction');
  }
});

test('unilateral leg disablement transitions to single-knee kneeling and bilateral disablement collapses', () => {
  const hookEvents: Array<{ zone: string; kneel: boolean }> = [];
  setHitReactionAudioHook((zone, _sev, _step, isKneelDown) => {
    hookEvents.push({ zone, kneel: isKneelDown });
  });

  const ctrl = new HitReactionController(0, -18, 9, 0.105, 0);
  // First left leg hit: unilateral drop, still standing/stepping
  const hit1 = ctrl.applyHit(
    {
      part: 'thighL',
      hitWorldX: 0.105,
      hitWorldY: 0.65,
      hitWorldZ: -17.92,
      boneWorldX: 0.105,
      boneWorldY: 0.70,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: -0.05,
      rayDirZ: -1,
      keRatio: 0.95,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.5,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  assert.ok(ctrl.legIntegrityL < 0.7);
  assert.equal(ctrl.legIntegrityR, 1.0);
  assert.equal(hit1.shouldCollapse, false);

  // Second left leg hit drops integrity <= 0.35 -> single-knee kneeling!
  const hit2 = ctrl.applyHit(
    {
      part: 'thighL',
      hitWorldX: 0.105,
      hitWorldY: 0.60,
      hitWorldZ: -17.92,
      boneWorldX: 0.105,
      boneWorldY: 0.70,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: -0.05,
      rayDirZ: -1,
      keRatio: 1.0,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.8,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  assert.ok(ctrl.legIntegrityL <= CH10_LEG_DISABLE_THRESHOLD);
  assert.equal(ctrl.stanceMode, 'kneeling');
  assert.equal(hit2.triggeredKneel, true);
  assert.equal(hit2.shouldCollapse, false);
  assert.ok(hookEvents.some((e) => e.zone === 'legL' && e.kneel === true));

  // Advance kneel transition and confirm healthy foot stays at y=0
  for (let i = 0; i < 40; i++) ctrl.step(0.016, 1, false, 0, DEFAULT_CH10_CONFIG);
  assert.ok(ctrl.out.kneelBlend > 0.9);
  assert.equal(ctrl.footWorldRY, 0);

  // Disabling the second leg triggers Structural Collapse Bypass!
  ctrl.applyHit(
    {
      part: 'thighR',
      hitWorldX: -0.105,
      hitWorldY: 0.60,
      hitWorldZ: -17.92,
      boneWorldX: -0.105,
      boneWorldY: 0.70,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: -0.05,
      rayDirZ: -1,
      keRatio: 1.0,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.9,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  const collapseHit = ctrl.applyHit(
    {
      part: 'thighR',
      hitWorldX: -0.105,
      hitWorldY: 0.55,
      hitWorldZ: -17.92,
      boneWorldX: -0.105,
      boneWorldY: 0.70,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: -0.05,
      rayDirZ: -1,
      keRatio: 1.0,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.9,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  assert.equal(collapseHit.shouldCollapse, true);

  // Pelvis collapse threshold check
  const pelCtrl = new HitReactionController(0, -18, 12, 0.105, 0);
  let pelRes = pelCtrl.applyHit(
    {
      part: 'pelvis',
      hitWorldX: 0,
      hitWorldY: 0.95,
      hitWorldZ: -17.89,
      boneWorldX: 0,
      boneWorldY: 0.97,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: 0,
      rayDirZ: -1,
      keRatio: 1.0,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.9,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  assert.equal(pelRes.shouldCollapse, false);
  pelRes = pelCtrl.applyHit(
    {
      part: 'pelvis',
      hitWorldX: 0,
      hitWorldY: 0.95,
      hitWorldZ: -17.89,
      boneWorldX: 0,
      boneWorldY: 0.97,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: 0,
      rayDirZ: -1,
      keRatio: 1.0,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.9,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  assert.ok(pelCtrl.pelvisIntegrity <= CH10_PELVIS_COLLAPSE_THRESHOLD);
  assert.equal(pelRes.shouldCollapse, true);

  setHitReactionAudioHook(null);
});

test('pain posture persists, breathing speeds up, wound guard stays +0.08m outward, and pause freezes simulation', () => {
  const ctrl = new HitReactionController(0, -18, 21, 0.105, 0);
  const torsoHalfZ = 0.118;

  ctrl.applyHit(
    {
      part: 'torso',
      hitWorldX: 0.16,
      hitWorldY: 1.44,
      hitWorldZ: -17.88,
      boneWorldX: 0,
      boneWorldY: 1.30,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: 0,
      rayDirZ: -1,
      keRatio: 1.0,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      randUnitA: 0.5,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
    torsoHalfZ,
  );
  const injBefore = ctrl.injurySeverity;
  assert.ok(injBefore > 0.15);
  // Opposite arm (right = -1) must guard left shoulder (+X), pushed +0.08m outside chest!
  assert.equal(ctrl.out.guardArmSide, -1);
  assert.ok(ctrl.out.guardLocalTargetZ >= torsoHalfZ + CH10_WOUND_GUARD_NORMAL_OFFSET - 1e-4);

  // Let stagger decay over 2s; injurySeverity MUST persist and breathing rate stay elevated!
  for (let i = 0; i < 120; i++) ctrl.step(1 / 60, 1, false, 0, DEFAULT_CH10_CONFIG);
  assert.equal(ctrl.injurySeverity, injBefore);
  assert.ok(ctrl.staggerLoad < 0.05);
  assert.ok(ctrl.out.breathRateMult > 1.12);
  assert.ok(ctrl.out.gazeTrackMult < 0.95);
  assert.ok(Math.abs(ctrl.out.headYaw) <= CH10_HEAD_YAW_MAX);

  // Non-lethal head graze clamps cervical spring & raises stagger
  ctrl.applyHit(
    {
      part: 'head',
      hitWorldX: 0.06,
      hitWorldY: 1.66,
      hitWorldZ: -17.91,
      boneWorldX: 0,
      boneWorldY: 1.66,
      boneWorldZ: -18,
      rayDirX: 0,
      rayDirY: 0,
      rayDirZ: -1,
      keRatio: 1.0,
      facingYaw: 0,
      hipX: 0.105,
      thighL1: 0.44,
      shinL2: 0.48,
      isNonLethalHead: true,
      randUnitA: 0.5,
      randUnitB: 0.5,
    },
    DEFAULT_CH10_CONFIG,
  );
  const staggerAtPause = ctrl.staggerLoad;
  ctrl.step(0.05, 1, true, 0, DEFAULT_CH10_CONFIG);
  assert.equal(ctrl.staggerLoad, staggerAtPause, 'paused step must freeze staggerLoad completely');
});
