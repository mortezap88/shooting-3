import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTargetDimensions } from './targetBuilder';
import {
  DEFAULT_CH9_TARGET_CONFIG,
  GAZE_EYE_MAX_PITCH,
  GAZE_EYE_MAX_YAW,
  GAZE_HEAD_MAX_PITCH,
  GAZE_HEAD_MAX_YAW,
  GAZE_HEAD_MIN_PITCH,
  GAZE_TORSO_MAX_YAW,
  TargetLifeController,
  computeBlinkAmount,
  computeFootGroundingShift,
  pickTargetProfile,
  pointToRayDistance,
  solveGazeHierarchy,
  wrapAngle,
  type TargetLifeInputs,
} from './targetLife';

function makeInputs(overrides: Partial<TargetLifeInputs> = {}): TargetLifeInputs {
  return {
    rootX: 0,
    rootZ: -18,
    headWorldX: 0,
    headWorldY: 1.66,
    headWorldZ: -18,
    chestWorldX: 0,
    chestWorldY: 1.32,
    chestWorldZ: -18,
    playerX: 0,
    playerY: 1.60,
    playerZ: 0,
    barrelRayOriginX: 0,
    barrelRayOriginY: 1.50,
    barrelRayOriginZ: 0,
    barrelRayDirX: 0,
    barrelRayDirY: 0,
    barrelRayDirZ: 1, // facing away initially
    laserActive: false,
    playerHasGun: true,
    ...overrides,
  };
}

test('buildTargetDimensions scales height, halfExtents, sockets, and boot sole bottom consistently', () => {
  const d1 = buildTargetDimensions(1.0);
  const dBig = buildTargetDimensions(1.05);
  assert.ok(Math.abs(d1.heightM - 1.80) < 1e-6);
  assert.ok(Math.abs(dBig.heightM - 1.89) < 1e-6);
  // Boot bottom at y = 0 in rest pose: shin.y + bootSoleBottomLocalY === 0
  assert.ok(Math.abs(d1.restPos.shinL[1] + d1.bootSoleBottomLocalY) < 1e-6);
  assert.ok(Math.abs(dBig.restPos.shinL[1] + dBig.bootSoleBottomLocalY) < 1e-6);
  // Neck socket stays strictly above torso top (Fix Ch.2 anti-sinking invariant!)
  const torsoTop = d1.restPos.torso[1] + d1.halfExtents.torso[1];
  const neckSocket = d1.jointSockets.find((j) => j.partA === 'torso' && j.partB === 'head')!;
  assert.ok(neckSocket.socketRest[1] - torsoTop >= 0.03, 'neck pivot must remain cleanly above torso top');
});

test('wrapAngle maps arbitrary angles strictly into [-PI, +PI] without ±180° snaps', () => {
  assert.ok(Math.abs(wrapAngle(0)) < 1e-6);
  assert.ok(Math.abs(wrapAngle(Math.PI * 2)) < 1e-6);
  assert.ok(Math.abs(wrapAngle(Math.PI * 1.25) - -Math.PI * 0.75) < 1e-6);
  assert.ok(Math.abs(wrapAngle(-Math.PI * 1.25) - Math.PI * 0.75) < 1e-6);
});

test('solveGazeHierarchy enforces anatomical clamps (no owl necks) and triggers auto-face past 55°', () => {
  const behind = solveGazeHierarchy(Math.PI * 0.95, 0.9);
  assert.ok(Math.abs(behind.eyeYaw) <= GAZE_EYE_MAX_YAW + 1e-6);
  assert.ok(Math.abs(behind.eyePitch) <= GAZE_EYE_MAX_PITCH + 1e-6);
  assert.ok(Math.abs(behind.headYaw) <= GAZE_HEAD_MAX_YAW + 1e-6);
  assert.ok(behind.headPitch <= GAZE_HEAD_MAX_PITCH + 1e-6 && behind.headPitch >= GAZE_HEAD_MIN_PITCH - 1e-6);
  assert.ok(Math.abs(behind.torsoYaw) <= GAZE_TORSO_MAX_YAW + 1e-6);
  assert.equal(behind.shouldAutoFace, true);

  const straight = solveGazeHierarchy(0.25, 0.05);
  assert.equal(straight.shouldAutoFace, false);
});

test('pointToRayDistance accurately detects barrel/laser rays passing near target', () => {
  const hit = pointToRayDistance(0, 1.32, -18, 0, 1.50, 0, 0, -0.01, -1);
  assert.ok(hit.dist < 0.05);
  assert.ok(hit.along > 17.5);

  const miss = pointToRayDistance(0, 1.32, -18, 0, 1.50, 0, 0, 0, 1);
  assert.ok(miss.dist > 17.5);
  assert.equal(miss.along, 0);
});

test('computeBlinkAmount and computeFootGroundingShift behave smoothly and ground lowest sole to y=0', () => {
  assert.equal(computeBlinkAmount(-0.1), 0);
  assert.ok(computeBlinkAmount(0.05) > 0.95);
  assert.equal(computeBlinkAmount(0.2), 0);
  assert.ok(Math.abs(computeFootGroundingShift(0.018, -0.024) - 0.024) < 1e-6);
});

test('TargetLifeController escalates Casual -> Alert -> Threatened, speeds breathing, and auto-faces behind player', () => {
  const ctrl = new TargetLifeController(7);
  const restBpm = ctrl.profile.restBreathBpm;

  // Far away (>= 12 m) & off-axis -> Casual
  let out = ctrl.step(1 / 60, 0.1, makeInputs({ playerZ: 0 }), DEFAULT_CH9_TARGET_CONFIG);
  assert.equal(out.awareness, 'casual');

  // Approaching (< 12 m) -> Alert
  out = ctrl.step(1 / 60, 0.2, makeInputs({ playerZ: -10 }), DEFAULT_CH9_TARGET_CONFIG);
  assert.equal(out.awareness, 'alert');

  // Aimed at (< 10 m barrel ray within 0.55 m of chest) -> Threatened & faster breathing
  const threatenedIn = makeInputs({
    playerZ: -13.5,
    barrelRayOriginZ: -13.5,
    barrelRayDirX: 0,
    barrelRayDirY: -0.03,
    barrelRayDirZ: -1,
  });
  for (let i = 0; i < 60; i++) {
    out = ctrl.step(1 / 60, 0.3 + i / 60, threatenedIn, DEFAULT_CH9_TARGET_CONFIG);
  }
  assert.equal(out.awareness, 'threatened');
  assert.ok(out.breathBpm > restBpm * 1.25, `expected faster breathing when threatened (${out.breathBpm} vs ${restBpm})`);

  // Circle behind target -> triggers smooth auto-face turning (never instant ±180° flip)
  const behindIn = makeInputs({ playerX: 0.4, playerZ: -24 });
  const prevYaw = ctrl.facingYaw;
  out = ctrl.step(1 / 60, 2.0, behindIn, DEFAULT_CH9_TARGET_CONFIG);
  assert.equal(out.autoFacing, true);
  assert.ok(Math.abs(out.facingYaw - prevYaw) > 0 && Math.abs(out.facingYaw - prevYaw) < 0.1);
});

test('TargetLifeController startle flinch triggers reflex blink and shoulder hunch', () => {
  const ctrl = new TargetLifeController(3);
  ctrl.triggerStartle(1.0);
  const out = ctrl.step(0.02, 1.0, makeInputs(), DEFAULT_CH9_TARGET_CONFIG);
  assert.ok(out.blink > 0.1, 'gunshot startle must trigger immediate reflex blink');
  assert.ok(out.shoulderRiseY > 0.005, 'gunshot startle must hunch shoulders upward');
});

test('pickTargetProfile distributes buildScale within ±5% across archetypes', () => {
  for (let id = 1; id <= 20; id++) {
    const p = pickTargetProfile(id);
    assert.ok(p.buildScale >= 0.95 && p.buildScale <= 1.05);
    assert.ok(p.restBreathBpm >= 12 && p.restBreathBpm <= 18);
  }
});
