import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BodycamChestRig,
  CH1_CLASSIC_EYE_HEIGHT,
  CH1_COMFORT_MAX_PITCH,
  CH1_COMFORT_MIN_PITCH,
  CH1_MAX_PITCH,
  CH1_MIN_PITCH,
  noise1D,
} from './bodycamRig';

const RAD2DEG = 180 / Math.PI;
const DEG2RAD = Math.PI / 180;

test('exact 9-node gimbal-free hierarchy, YXZ order, and clean leaf transforms', () => {
  const cam = new THREE.PerspectiveCamera(84, 16 / 9, 0.04, 160);
  const rig = new BodycamChestRig(cam);

  assert.equal(rig.playerBodyRoot.name, 'PlayerBodyRoot');
  assert.equal(rig.spineYawNode.parent, rig.playerBodyRoot);
  assert.equal(rig.locomotionOffsetNode.name, 'LocomotionOffsetNode');
  assert.equal(rig.locomotionOffsetNode.parent, rig.spineYawNode);
  assert.equal(rig.chestMountOffset.parent, rig.locomotionOffsetNode);
  assert.equal(rig.chestPitchRollNode.parent, rig.chestMountOffset);
  assert.equal(rig.stopSlopNode.parent, rig.chestPitchRollNode);
  assert.equal(rig.organicDriftNode.parent, rig.stopSlopNode);
  assert.equal(rig.externalHooksNode.parent, rig.organicDriftNode);
  assert.equal(cam.parent, rig.externalHooksNode);

  for (const node of [
    rig.playerBodyRoot,
    rig.spineYawNode,
    rig.locomotionOffsetNode,
    rig.chestMountOffset,
    rig.chestPitchRollNode,
    rig.stopSlopNode,
    rig.organicDriftNode,
    rig.externalHooksNode,
    cam,
  ]) {
    assert.equal(node.rotation.order, 'YXZ');
  }

  assert.equal(rig.playerBodyRoot.position.y, 0);
  assert.equal(rig.chestMountOffset.position.x, -0.06);
  assert.equal(rig.chestMountOffset.position.y, 1.36);
  assert.equal(rig.chestMountOffset.position.z, -0.18); // strictly anterior (-Z)!
  assert.equal(cam.near, 0.03);
  assert.equal(cam.position.lengthSq(), 0);
  assert.equal(rig.externalHooksNode.position.lengthSq(), 0);
});

test('spine-arc horizontal parallax & pitch-arc translation offsets work with exact signs', () => {
  const cam = new THREE.PerspectiveCamera(84, 16 / 9, 0.03, 160);
  const rig = new BodycamChestRig(cam, { idleDriftScale: 0, inertiaScale: 0 });
  rig.setBodyPosition(0, 0, 0);

  // Turning 90° left (+π/2 yaw) arcs chest mount from (x=-0.06, z=-0.18) around (0, y, 0)!
  rig.feedLookDelta(Math.PI * 0.5, 0);
  rig.update(0.016, 1.0);
  rig.playerBodyRoot.updateMatrixWorld(true);
  const wp = rig.chestMountOffset.getWorldPosition(new THREE.Vector3());
  assert.ok(wp.x < -0.15, `Expected anterior chest arc toward -X on +90° left turn, got x=${wp.x}`);
  assert.ok(Math.abs(wp.z - 0.06) < 0.01, `Expected z≈+0.06 from left chest offset, got z=${wp.z}`);

  // Looking DOWN (physPitch < 0) shifts ChestPitchRollNode forward (-Z) and downward (-Y)
  rig.feedLookDelta(0, -0.6);
  rig.update(0.016, 1.0);
  assert.ok(rig.chestPitchRollNode.position.z < -0.03, `Expected -Z hunch forward, got ${rig.chestPitchRollNode.position.z}`);
  assert.ok(rig.chestPitchRollNode.position.y < -0.02, `Expected -Y hunch down, got ${rig.chestPitchRollNode.position.y}`);

  // Looking UP (physPitch > 0) shifts ChestPitchRollNode back (+Z) and slightly up (+Y)
  rig.feedLookDelta(0, 1.1);
  rig.update(0.016, 1.0);
  assert.ok(rig.chestPitchRollNode.position.z > 0.02, `Expected +Z shift up, got ${rig.chestPitchRollNode.position.z}`);
  assert.ok(rig.chestPitchRollNode.position.y > 0.008, `Expected +Y lift up, got ${rig.chestPitchRollNode.position.y}`);
});

test('non-linear pitch clamps [-72°, +68°], outer 10° resistance, and comfort pull-back', () => {
  const cam = new THREE.PerspectiveCamera(84, 16 / 9, 0.03, 160);
  const rig = new BodycamChestRig(cam);

  // Push deep past -72°
  for (let i = 0; i < 40; i++) rig.feedLookDelta(0, -0.1);
  assert.ok(rig.targetPitch >= CH1_MIN_PITCH - 1e-6);
  assert.ok(rig.targetPitch < CH1_COMFORT_MIN_PITCH);

  // Verify soft resistance scales down incoming delta near boundary
  rig.targetPitch = CH1_MIN_PITCH + 0.02;
  const before = rig.targetPitch;
  rig.feedLookDelta(0, -0.05);
  assert.ok(Math.abs(rig.targetPitch - before) < 0.05, 'Outer 10° zone must resist further pushing');

  // Stop pushing -> gentle spring pulls back toward comfortable boundary edge (-67°)
  for (let i = 0; i < 60; i++) rig.update(0.016, 1.0);
  assert.ok(rig.targetPitch > CH1_MIN_PITCH + 0.04);
  assert.ok(rig.targetPitch <= CH1_COMFORT_MIN_PITCH + 0.02);

  // Push deep past +68°
  for (let i = 0; i < 40; i++) rig.feedLookDelta(0, 0.1);
  assert.ok(rig.targetPitch <= CH1_MAX_PITCH + 1e-6);
  for (let i = 0; i < 60; i++) rig.update(0.016, 1.0);
  assert.ok(rig.targetPitch >= CH1_COMFORT_MAX_PITCH - 0.02);
});

test('fast whip yaw turn overshoots, banks roll left (+Z), and triggers StopSlopNode rattle', () => {
  const cam = new THREE.PerspectiveCamera(84, 16 / 9, 0.03, 160);
  const rig = new BodycamChestRig(cam, { idleDriftScale: 0, staticStrapCantDeg: 0, pitchTwistScale: 0 });

  // Fast 60° LEFT flick (+yaw)
  const target = 60 * DEG2RAD;
  rig.feedLookDelta(target, 0, 0.016);

  let maxYaw = -Infinity;
  let maxRoll = -Infinity;
  let maxSlop = 0;
  for (let i = 0; i < 90; i++) {
    rig.update(1 / 60, 1.0);
    if (rig.physYaw > maxYaw) maxYaw = rig.physYaw;
    if (rig.physRoll > maxRoll) maxRoll = rig.physRoll;
    const s = Math.abs(rig.stopSlopNode.rotation.z) + Math.abs(rig.stopSlopNode.rotation.y);
    if (s > maxSlop) maxSlop = s;
  }

  const overshootDeg = (maxYaw - target) * RAD2DEG;
  assert.ok(overshootDeg > 0.4, `Expected whip overshoot > 0.4°, got ${overshootDeg.toFixed(2)}°`);
  assert.ok(overshootDeg < 6.0, `Expected controlled whip overshoot, got ${overshootDeg.toFixed(2)}°`);
  assert.ok(maxRoll > 0.01, `Expected LEFT turn +Z banking roll, got ${maxRoll}`);
  assert.ok(maxSlop > 0.0005, `Expected stop-rebound slop impulse rattle, got ${maxSlop}`);
});

test('continuous seeded noise & asymmetric breathing never repeat or mutate aim target', () => {
  const cam = new THREE.PerspectiveCamera(84, 16 / 9, 0.03, 160);
  const rig = new BodycamChestRig(cam);

  // Confirm noise1D is smooth and non-constant
  const n0 = noise1D(0.1, 42);
  const n1 = noise1D(1.37, 42);
  assert.notEqual(n0, n1);

  // Record idle frame A vs idle frame B (~1.5s later during inhale)
  rig.update(0.016, 1.0);
  const posA = rig.organicDriftNode.position.clone();
  const rotA = rig.organicDriftNode.rotation.clone();

  let maxInhalePitch = -Infinity;
  let maxBreath = 0;
  for (let i = 0; i < 120; i++) {
    rig.update(0.016, 1.0);
    const t = rig.getTelemetry();
    if (t.breath > maxBreath) maxBreath = t.breath;
    if (rig.organicDriftNode.rotation.x > maxInhalePitch) {
      maxInhalePitch = rig.organicDriftNode.rotation.x;
    }
  }
  assert.ok(!posA.equals(rig.organicDriftNode.position) || !rotA.equals(rig.organicDriftNode.rotation));
  assert.ok(maxBreath > 0.9, `Expected asymmetric breathing peak near 1.0, got ${maxBreath}`);
  assert.ok(maxInhalePitch > 0.005, `Expected inhale pitching lens upward (+X), got ${maxInhalePitch}`);
  // Leaf layer NEVER feeds back into targetYaw/targetPitch!
  assert.equal(rig.targetYaw, 0);
  assert.equal(rig.targetPitch, 0);
});

test('instant A/B toggle reverts cleanly to classic 1.68m eye-level locked FPS', () => {
  const cam = new THREE.PerspectiveCamera(84, 16 / 9, 0.03, 160);
  const rig = new BodycamChestRig(cam);
  for (let i = 0; i < 30; i++) rig.update(0.016, 1.0);

  rig.setConfig({ enabled: false });
  rig.update(0.016, 1.0);
  assert.equal(rig.chestMountOffset.position.x, 0);
  assert.equal(rig.chestMountOffset.position.y, CH1_CLASSIC_EYE_HEIGHT);
  assert.equal(rig.chestMountOffset.position.z, 0);
  assert.equal(rig.chestPitchRollNode.rotation.z, 0);
  assert.equal(rig.organicDriftNode.position.lengthSq(), 0);
  assert.equal(rig.organicDriftNode.rotation.x, 0);
  assert.equal(rig.stopSlopNode.rotation.z, 0);
});

test('LocomotionOffsetNode stays upright at -70° pitch and clamps camera height >= 0.45m', () => {
  const cam = new THREE.PerspectiveCamera(84, 16 / 9, 0.03, 160);
  const rig = new BodycamChestRig(cam, { idleDriftScale: 0, inertiaScale: 0 });
  rig.setBodyPosition(0, 0, 0);
  rig.feedLookDelta(0, -70 * DEG2RAD);
  rig.setLocomotionOffset(0, -0.44, 0);
  rig.update(0.016, 1.0);
  rig.playerBodyRoot.updateMatrixWorld(true);

  const wp = cam.getWorldPosition(new THREE.Vector3());
  assert.ok(wp.y >= 0.45, `Expected crouched camera world Y >= 0.45m, got ${wp.y}`);
  assert.equal(rig.locomotionOffsetNode.rotation.x, 0);
  assert.equal(rig.locomotionOffsetNode.rotation.z, 0);

  // Extreme negative drop clamps cleanly at 0.45m above y=0
  rig.setLocomotionOffset(0, -2.0, 0);
  rig.update(0.016, 1.0);
  rig.playerBodyRoot.updateMatrixWorld(true);
  assert.ok(Math.abs(rig.locomotionOffsetNode.position.y - (0.45 - 1.36)) < 1e-6);
});
