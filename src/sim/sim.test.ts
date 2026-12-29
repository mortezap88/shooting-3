import test from 'node:test';
import assert from 'node:assert/strict';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import {
  FIXED_DT,
  GRP_CASING,
  GRP_CORPSE,
  GRP_FLOOR,
  GRP_LIVE,
  MAX_AMMO,
  MAX_SUBSTEPS,
  RAGDOLL_TOTAL_MASS,
  RELOAD_DURATION,
  SEGMENT_MASS,
} from './config';
import { BodycamRig } from './bodycam';
import { PhysicsWorld } from './physics';
import { RagdollEntity } from './ragdoll';
import {
  RELOAD_STAGE_BOLT_SLAP,
  RELOAD_STAGE_MAG_IN,
  RELOAD_STAGE_MAG_OUT,
  SHOT_INTERVAL,
  WeaponController,
  computeFloorRicochet,
  stepBallisticProjectile,
} from './weapon';

test('compressed mass ratios stay <= 3.6:1 and power-of-2 bitmasks are distinct', () => {
  assert.equal(SEGMENT_MASS.torso, 16.0);
  assert.equal(SEGMENT_MASS.pelvis, 14.0);
  assert.equal(SEGMENT_MASS.head, 6.0);
  assert.equal(SEGMENT_MASS.upperArmL, 4.5);
  assert.equal(SEGMENT_MASS.forearmL, 3.5);
  assert.equal(SEGMENT_MASS.thighL, 9.0);
  assert.equal(SEGMENT_MASS.shinL, 6.0);
  assert.ok(SEGMENT_MASS.torso / SEGMENT_MASS.upperArmL <= 3.6);
  assert.equal(RAGDOLL_TOTAL_MASS, 82.0);

  assert.equal(GRP_FLOOR, 1);
  assert.equal(GRP_LIVE, 2);
  assert.equal(GRP_CORPSE, 4);
  assert.equal(GRP_CASING, 8);
});

test('physics world disables allowSleep and locks fixed timestep accumulator at 1/120s', () => {
  const physics = new PhysicsWorld(-9.81);
  assert.equal(physics.world.allowSleep, false);
  let steps = 0;
  const taken = physics.advance(2.0, () => { steps += 1; }, () => {});
  assert.equal(taken, MAX_SUBSTEPS);
  assert.equal(steps, MAX_SUBSTEPS);
  assert.ok(Math.abs(physics.getSimTime() - MAX_SUBSTEPS * FIXED_DT) < 1e-6);
  assert.equal(physics.groundBody.collisionFilterGroup, GRP_FLOOR);
  assert.equal(physics.groundBody.collisionFilterMask, GRP_LIVE | GRP_CORPSE | GRP_CASING);
});

test('living target stays KINEMATIC with planted feet and zero gravity wobble', () => {
  const physics = new PhysicsWorld(-9.81);
  const ragdoll = new RagdollEntity(1, physics, 0, -18, 0, 0.5);

  for (const seg of ragdoll.segmentList) {
    assert.equal(seg.body.type, CANNON.Body.KINEMATIC);
    assert.equal(seg.body.mass, 0);
    assert.equal(seg.body.collisionFilterGroup, GRP_LIVE);
    assert.equal(seg.body.collisionFilterMask, GRP_FLOOR);
  }

  const headStartY = ragdoll.segments.get('head')!.body.position.y;
  for (let i = 0; i < 180; i++) {
    physics.stepOnce(
      (dt) => ragdoll.updateKinematicPose(dt, i * dt),
      (dt) => ragdoll.postSubStepDynamic(dt),
    );
  }
  const evalMinSoleY = (part: 'shinL' | 'shinR') => {
    const s = ragdoll.segments.get(part)!;
    const q = new THREE.Quaternion(s.body.quaternion.x, s.body.quaternion.y, s.body.quaternion.z, s.body.quaternion.w);
    const p = new THREE.Vector3(s.body.position.x, s.body.position.y, s.body.position.z);
    const f = new THREE.Vector3(0, ragdoll.dims.bootSoleBottomLocalY, ragdoll.dims.bootSoleFrontZ).applyQuaternion(q).add(p).y;
    const b = new THREE.Vector3(0, ragdoll.dims.bootSoleBottomLocalY, ragdoll.dims.bootSoleBackZ).applyQuaternion(q).add(p).y;
    return Math.min(f, b);
  };
  const minSoleY = Math.min(evalMinSoleY('shinL'), evalMinSoleY('shinR'));
  const headY = ragdoll.segments.get('head')!.body.position.y;
  assert.ok(Math.abs(minSoleY) < 0.002, `Lowest boot sole drifted off floor y=0: ${minSoleY}`);
  assert.ok(Math.abs(headY - headStartY) < 0.04, `Head height drifted: start=${headStartY}, now=${headY}`);
  ragdoll.dispose();
});

test('lethal headshot transitions all 11 bodies KINEMATIC -> DYNAMIC with invMass > 0 and 0.000 socket error', () => {
  const physics = new PhysicsWorld(-9.81);
  const ragdoll = new RagdollEntity(2, physics, 0, -18, 0, 0.5);
  const headPos = ragdoll.segments.get('head')!.body.position;
  const res = ragdoll.applyBallisticHit(
    'head',
    new THREE.Vector3(headPos.x, headPos.y, headPos.z + 0.09),
    new THREE.Vector3(0, 0, -1),
    18,
    0.5,
  );

  assert.equal(res.headshot, true);
  assert.equal(res.killed, true);
  assert.equal(ragdoll.alive, false);

  for (const seg of ragdoll.segmentList) {
    assert.equal(seg.body.type, CANNON.Body.DYNAMIC);
    assert.equal(seg.body.mass, SEGMENT_MASS[seg.part]);
    assert.ok(seg.body.invMass > 0, `invMass stayed 0 on ${seg.part}!`);
    assert.equal(seg.body.collisionFilterGroup, GRP_CORPSE);
    assert.equal(seg.body.collisionFilterMask, GRP_FLOOR);
  }

  // Frame-0 joint separation error must be strictly ~0.000
  const wa = new CANNON.Vec3();
  const wb = new CANNON.Vec3();
  for (const link of ragdoll.jointLinks) {
    link.bodyA.pointToWorldFrame(link.pivotA, wa);
    link.bodyB.pointToWorldFrame(link.pivotB, wb);
    const sep = wa.distanceTo(wb);
    assert.ok(sep < 0.001, `Frame-0 socket gap on ${link.partA}-${link.partB}: ${sep}`);
  }

  // Simulate 1.0s collapse under -9.81 m/s^2 gravity (never hangs frozen!)
  for (let i = 0; i < 120; i++) {
    physics.stepOnce(
      (dt) => ragdoll.updateKinematicPose(dt, i * dt),
      (dt) => ragdoll.postSubStepDynamic(dt),
    );
  }
  const fallenTorsoY = ragdoll.segments.get('torso')!.body.position.y;
  assert.ok(fallenTorsoY < 0.55, `Expected torso collapsed near floor, got ${fallenTorsoY}`);
  ragdoll.dispose();
});

test('front lethal chest shot pushes upper torso backward (negative Z velocity)', () => {
  const physics = new PhysicsWorld(-9.81);
  const ragdoll = new RagdollEntity(3, physics, 0, -18, 0, 0.5);
  const hitPt = new THREE.Vector3(0, 1.32, -17.88);
  const dir = new THREE.Vector3(0, 0, -1);

  ragdoll.applyBallisticHit('torso', hitPt, dir, 20, 0.5);
  ragdoll.applyBallisticHit('torso', hitPt, dir, 20, 0.5);
  const res3 = ragdoll.applyBallisticHit('torso', hitPt, dir, 20, 0.5);
  assert.equal(res3.killed, true);

  physics.stepOnce(
    (dt) => ragdoll.updateKinematicPose(dt, 0),
    (dt) => ragdoll.postSubStepDynamic(dt),
  );
  assert.ok(ragdoll.segments.get('torso')!.body.velocity.z < -0.5);
  ragdoll.dispose();
});

test('non-lethal unilateral leg hit keeps uninjured foot firmly planted on floor y=0', () => {
  const physics = new PhysicsWorld(-9.81);
  const ragdoll = new RagdollEntity(4, physics, 0, -18, 0, 0.5);
  ragdoll.applyBallisticHit('shinL', new THREE.Vector3(0.105, 0.25, -17.94), new THREE.Vector3(0, 0, -1), 18, 0.5);
  assert.equal(ragdoll.alive, true);

  for (let i = 0; i < 60; i++) {
    ragdoll.updateKinematicPose(FIXED_DT, i * FIXED_DT);
  }
  const rightShin = ragdoll.segments.get('shinR')!;
  const rq = new THREE.Quaternion(rightShin.body.quaternion.x, rightShin.body.quaternion.y, rightShin.body.quaternion.z, rightShin.body.quaternion.w);
  const rp = new THREE.Vector3(rightShin.body.position.x, rightShin.body.position.y, rightShin.body.position.z);
  const rFrontY = new THREE.Vector3(0, ragdoll.dims.bootSoleBottomLocalY, ragdoll.dims.bootSoleFrontZ).applyQuaternion(rq).add(rp).y;
  const rBackY = new THREE.Vector3(0, ragdoll.dims.bootSoleBottomLocalY, ragdoll.dims.bootSoleBackZ).applyQuaternion(rq).add(rp).y;
  const rightMinSoleY = Math.min(rFrontY, rBackY);
  assert.ok(Math.abs(rightMinSoleY) < 0.002, `Uninjured foot sole lifted off floor: ${rightMinSoleY}`);
  const leftThighQuat = ragdoll.segments.get('thighL')!.body.quaternion;
  assert.ok(Math.abs(leftThighQuat.x) > 0.05, 'Injured left leg should flex procedurally');
  ragdoll.dispose();
});

test('atomic whole-corpse sleep wakes ALL bones when airborne or shot post-mortem', () => {
  const physics = new PhysicsWorld(-9.81);
  const ragdoll = new RagdollEntity(5, physics, 0, -18, 0, 0.5);
  ragdoll.applyBallisticHit('head', new THREE.Vector3(0, 1.66, -17.91), new THREE.Vector3(0, 0, -1), 15, 0.5);

  // Force sleep while head/torso are still airborne -> postSubStepDynamic MUST wake whole corpse!
  ragdoll.isSleeping = true;
  for (const s of ragdoll.segmentList) s.body.sleep();
  ragdoll.postSubStepDynamic(FIXED_DT);
  assert.equal(ragdoll.isSleeping, false, 'Airborne sleeping corpse must wake atomically');

  // Force sleep cleanly, then shoot thighR post-mortem -> ALL bones must wake!
  ragdoll.isSleeping = true;
  for (const s of ragdoll.segmentList) {
    s.body.position.y = 0.22;
    s.body.sleep();
  }
  ragdoll.applyBallisticHit('thighR', new THREE.Vector3(-0.105, 0.25, -17.92), new THREE.Vector3(0, 0, -1), 20, 0.5);
  assert.equal(ragdoll.isSleeping, false);
  for (const s of ragdoll.segmentList) {
    assert.notEqual(s.body.sleepState, 2, `Bone ${s.part} stayed asleep after post-mortem shot!`);
  }
  ragdoll.dispose();
});

test('dynamic elbow and knee hinges enforce strict 0..135 deg flexion without hyperextension', () => {
  const physics = new PhysicsWorld(-9.81);
  const ragdoll = new RagdollEntity(6, physics, 0, -18, 0, 0.5);
  ragdoll.applyBallisticHit('head', new THREE.Vector3(0, 1.66, -17.91), new THREE.Vector3(0, 0, -1), 10, 0.5);

  const fAR = ragdoll.segments.get('forearmR')!;
  const sL = ragdoll.segments.get('shinL')!;
  fAR.body.quaternion.setFromEuler(0.95, 0, 0); // illegal backward elbow bend
  sL.body.quaternion.setFromEuler(-0.95, 0, 0); // illegal forward knee bend

  ragdoll.postSubStepDynamic(FIXED_DT);

  const uAR = ragdoll.segments.get('upperArmR')!;
  const thL = ragdoll.segments.get('thighL')!;
  const qUA = new THREE.Quaternion(uAR.body.quaternion.x, uAR.body.quaternion.y, uAR.body.quaternion.z, uAR.body.quaternion.w);
  const qFA = new THREE.Quaternion(fAR.body.quaternion.x, fAR.body.quaternion.y, fAR.body.quaternion.z, fAR.body.quaternion.w);
  const qRelElbow = qUA.clone().invert().multiply(qFA);
  const elbowX = 2 * Math.atan2(qRelElbow.x, Math.hypot(qRelElbow.x, qRelElbow.w) > 1e-6 ? qRelElbow.w : 1);

  const qTh = new THREE.Quaternion(thL.body.quaternion.x, thL.body.quaternion.y, thL.body.quaternion.z, thL.body.quaternion.w);
  const qSh = new THREE.Quaternion(sL.body.quaternion.x, sL.body.quaternion.y, sL.body.quaternion.z, sL.body.quaternion.w);
  const qRelKnee = qTh.clone().invert().multiply(qSh);
  const kneeX = 2 * Math.atan2(qRelKnee.x, Math.hypot(qRelKnee.x, qRelKnee.w) > 1e-6 ? qRelKnee.w : 1);
  assert.ok(elbowX <= 0.05, `Elbow hyperextended: ${elbowX}`);
  assert.ok(kneeX >= -0.05, `Knee hyperextended: ${kneeX}`);
  ragdoll.dispose();
});

test('weapon state machine enforces semi/auto cadence, reload lockout, and swept ballistics', () => {
  const w = new WeaponController();
  assert.equal(w.ammo, MAX_AMMO);
  w.setFireMode('semi');
  w.setTrigger(true);
  assert.ok(w.fireShot(new THREE.Vector3(), new THREE.Vector3(0, 0, -1), 1.0, false));
  w.step(SHOT_INTERVAL * 2, false);
  assert.equal(w.canFireNow(), false);

  w.setTrigger(false);
  w.setFireMode('auto');
  w.setTrigger(true);
  assert.ok(w.fireShot(new THREE.Vector3(), new THREE.Vector3(0, 0, -1), 1.0, false));
  w.step(SHOT_INTERVAL + 0.002, false);
  assert.equal(w.canFireNow(), true);

  assert.equal(w.startReload(), true);
  let flags = 0;
  for (let t = 0; t <= RELOAD_DURATION + 0.1; t += 0.02) {
    const ev = w.step(0.02, false);
    if (ev.reloadStage === 'magOut' && RELOAD_STAGE_MAG_OUT < RELOAD_STAGE_MAG_IN) flags |= 1;
    if (ev.reloadStage === 'magIn' && RELOAD_STAGE_MAG_IN < RELOAD_STAGE_BOLT_SLAP) flags |= 2;
    if (ev.reloadStage === 'boltSlap') flags |= 4;
    if (ev.reloadComplete) flags |= 8;
  }
  assert.equal(flags, 15);
  assert.equal(w.ammo, MAX_AMMO);

  const proj = {
    active: true,
    prevPos: new THREE.Vector3(0, 1.66, 0),
    pos: new THREE.Vector3(0, 1.66, 0),
    vel: new THREE.Vector3(0, 0, -375),
    age: 0,
    maxAge: 2.0,
    isRicochet: false,
  };
  for (let i = 0; i < 12; i++) stepBallisticProjectile(proj, FIXED_DT, -9.81);
  assert.ok(proj.pos.z < -35 && proj.pos.y < 1.66);
  assert.equal(computeFloorRicochet(new THREE.Vector3(0, -0.15, -1), new THREE.Vector3(0, 1, 0)).ricochet, true);
  assert.equal(computeFloorRicochet(new THREE.Vector3(0, -0.9, -0.4), new THREE.Vector3(0, 1, 0)).ricochet, false);
});

test('BodycamRig free-aim deadzone leads weapon before body, overflows cleanly, and bypasses in standard mode', () => {
  const bc = new BodycamRig(42);
  // Small yaw inside ±7° deadzone moves aimYaw without pushing bodyYaw
  bc.feedMouse(0.05, 0, true, 7.0, 0);
  assert.ok(Math.abs(bc.aimYaw - 0.05) < 1e-6);
  assert.equal(bc.bodyYaw, 0);

  // Large excess pushes bodyYaw while clamping aimYaw at deadzone boundary
  bc.feedMouse(0.25, 0, true, 7.0, 0);
  const maxRad = (7.0 * Math.PI) / 180;
  assert.ok(Math.abs(bc.aimYaw - maxRad) < 1e-4, `Expected aimYaw clamped near ${maxRad}, got ${bc.aimYaw}`);
  assert.ok(bc.bodyYaw > 0.1, `Expected bodyYaw overflow > 0.1, got ${bc.bodyYaw}`);

  // Stepping pulls bodyYaw smoothly toward weapon lead
  const beforeAim = bc.aimYaw;
  const beforeBody = bc.bodyYaw;
  bc.step(0.05, 0, 0, false, 0, 0, true, 1.0, 1.0, 0, 0);
  assert.ok(Math.abs(bc.aimYaw) < Math.abs(beforeAim));
  assert.ok(bc.bodyYaw > beforeBody);

  // Standard 1:1 FPS mode zeroes aim offset immediately
  bc.reset();
  bc.feedMouse(0.08, -0.04, false, 7.0, 0);
  assert.equal(bc.aimYaw, 0);
  assert.equal(bc.aimPitch, 0);
  assert.ok(Math.abs(bc.bodyYaw - 0.08) < 1e-6);
  assert.ok(Math.abs(bc.bodyPitch + 0.04) < 1e-6);
});

test('BodycamRig delayed shot shock fires ~15-20ms after trigger pull with FOV punch & exposure flare', () => {
  const bc = new BodycamRig(7);
  bc.triggerShotShock(0.5, 1.0);
  assert.equal(bc.exposureFlare, 1.0);

  // Before delay expires (~5ms), shock FOV punch has not yet spiked
  const early = bc.step(0.005, 0, 0, false, 0, 0, true, 1.0, 1.0, 0.5, 0);
  assert.equal(early.fovOffset, 0);
  assert.ok(early.exposureFlare > 0.5);

  // After ~25ms, delayed shock fires and pulses FOV & camera roll/pitch
  let maxFov = 0;
  for (let i = 0; i < 6; i++) {
    const out = bc.step(0.006, 0, 0, false, 0, 0, true, 1.0, 1.0, 0.5, 0);
    if (out.fovOffset > maxFov) maxFov = out.fovOffset;
  }
  assert.ok(maxFov > 0.05, `Expected delayed FOV punch > 0.05, got ${maxFov}`);
});

test('WeaponController rapid-fire instability accumulates and decays over 0.6s', () => {
  const w = new WeaponController();
  w.setFireMode('auto');
  w.setTrigger(true);
  for (let i = 0; i < 3; i++) {
    assert.ok(w.fireShot(new THREE.Vector3(), new THREE.Vector3(0, 0, -1), 1.0, false));
    w.step(SHOT_INTERVAL + 0.001, false);
  }
  assert.ok(w.instability > 0.25, `Expected instability buildup, got ${w.instability}`);

  // Wait > 0.65s without firing -> decays cleanly back to 0
  for (let i = 0; i < 40; i++) {
    w.step(0.02, false);
  }
  assert.equal(w.instability, 0);
});

test('lying corpse hit clamps upward velocity <= 0.65 m/s and keeps corpse grounded', () => {
  const physics = new PhysicsWorld(-9.81);
  const ragdoll = new RagdollEntity(7, physics, 0, -18, 0, 0.5);
  ragdoll.applyBallisticHit('head', new THREE.Vector3(0, 1.66, -17.91), new THREE.Vector3(0, 0, -1), 11.0, 0.5, 0.36);

  // Settle corpse near floor
  for (const s of ragdoll.segmentList) {
    s.body.position.y = 0.14;
    s.body.velocity.set(0, 0, 0);
    s.body.angularVelocity.set(0, 0, 0);
  }

  // Shoot strongly upward into torso of lying corpse
  const torso = ragdoll.segments.get('torso')!;
  ragdoll.applyBallisticHit(
    'torso',
    new THREE.Vector3(torso.body.position.x, torso.body.position.y, torso.body.position.z),
    new THREE.Vector3(0, 0.95, -0.31),
    11.0,
    0.5,
    0.36,
  );
  assert.ok(torso.body.velocity.y <= 0.65 + 1e-6, `Corpse launched upward: vy=${torso.body.velocity.y}`);
  ragdoll.dispose();
});

test('newly spawned target starts strictly grounded with shin bottom at y=0.000', () => {
  const physics = new PhysicsWorld(-9.81);
  const ragdoll = new RagdollEntity(8, physics, 0, -18, 0, 0.5);
  ragdoll.syncVisuals();
  const evalMinSoleY = (part: 'shinL' | 'shinR') => {
    const s = ragdoll.segments.get(part)!;
    const f = new THREE.Vector3(0, ragdoll.dims.bootSoleBottomLocalY, ragdoll.dims.bootSoleFrontZ).applyQuaternion(s.bone.quaternion).add(s.bone.position).y;
    const b = new THREE.Vector3(0, ragdoll.dims.bootSoleBottomLocalY, ragdoll.dims.bootSoleBackZ).applyQuaternion(s.bone.quaternion).add(s.bone.position).y;
    return Math.min(f, b);
  };
  const minSoleY = Math.min(evalMinSoleY('shinL'), evalMinSoleY('shinR'));
  assert.ok(Math.abs(minSoleY) < 0.002, `Expected boot sole flush on y=0.000, got ${minSoleY}`);
  ragdoll.dispose();
});

test('non-lethal torso/shoulder hits produce varied asymmetric reactions', () => {
  const physics = new PhysicsWorld(-9.81);
  const samples = new Set<string>();
  for (let i = 0; i < 6; i++) {
    const ragdoll = new RagdollEntity(10 + i, physics, 0, -18, 0, 0.5);
    ragdoll.applyBallisticHit('upperArmR', new THREE.Vector3(-0.24, 1.34, -17.95), new THREE.Vector3(0, 0, -1), 11.0, 0.5);
    for (let s = 0; s < 4; s++) ragdoll.updateKinematicPose(FIXED_DT, s * FIXED_DT);
    ragdoll.syncVisuals();
    const tq = ragdoll.segments.get('torso')!.bone.quaternion;
    const aq = ragdoll.segments.get('upperArmR')!.bone.quaternion;
    samples.add(`${tq.y.toFixed(4)}:${aq.x.toFixed(4)}`);
    ragdoll.dispose();
  }
  assert.ok(samples.size >= 2, `Expected randomized asymmetric hit reactions, got only ${samples.size} unique pose`);
});

test('Fix Ch.2: one-shot death guard blocks penetrating double-kill & never duplicates constraints', () => {
  const physics = new PhysicsWorld(-9.81);
  const r = new RagdollEntity(100, physics, 0, -18, 0, 0.5);
  const headPos = r.segments.get('head')!.body.position;
  const torsoPos = r.segments.get('torso')!.body.position;
  const dir = new THREE.Vector3(0, 0, -1);

  const h1 = r.applyBallisticHit('head', new THREE.Vector3(headPos.x, headPos.y, headPos.z + 0.08), dir, 14, 0.5, 0.22, { deferTransition: true });
  const h2 = r.applyBallisticHit('torso', new THREE.Vector3(torsoPos.x, torsoPos.y, torsoPos.z + 0.1), dir, 14, 0.5, 0.22, { deferTransition: true });

  assert.equal(h1.killed, true);
  assert.equal(h2.killed, false);
  assert.equal(h2.blockedDoubleKill, true);
  assert.equal(r.blockedDoubleKills, 1);

  // Flush strictly between substeps
  r.flushPendingDeathTransition();
  assert.equal(r.deathTransitionDone, true);
  assert.equal(r.bundle.constraints.length, 10, 'must build exactly 10 joint constraints once');
  assert.equal(physics.world.constraints.length, 10);

  // Head angular velocity must stay clamped <= 6.5 rad/s post-hit
  const headAng = r.segments.get('head')!.body.angularVelocity.length();
  assert.ok(headAng <= 6.5 + 1e-4, `head angular speed exceeded 6.5 rad/s: ${headAng}`);

  // Simulate 1.2s fall and verify neck/all sockets stay tightly coherent (< 2.0 cm)
  for (let i = 0; i < 144; i++) {
    physics.stepOnce(
      (dt) => r.updateKinematicPose(dt, i * dt),
      (dt) => r.postSubStepDynamic(dt),
    );
  }
  assert.ok(r.maxJointErrorM < 0.02, `maxJointErrorM exceeded 2cm: ${r.maxJointErrorM}`);
  r.dispose();
  assert.equal(physics.world.constraints.length, 0, 'dispose must remove all constraints cleanly');
  assert.equal(physics.world.bodies.length, 1, 'only ground body should remain after dispose');
});

test('Fix Ch.2: 7-target rollover past MAX_CORPSES=5 leaves zero orphaned constraints or shattered corpses', () => {
  const physics = new PhysicsWorld(-9.81);
  const corpses: RagdollEntity[] = [];
  const dir = new THREE.Vector3(0, -0.05, -1).normalize();

  for (let i = 0; i < 7; i++) {
    if (corpses.length >= 5) {
      const oldest = corpses.shift()!;
      oldest.dispose();
    }
    const r = new RagdollEntity(200 + i, physics, (i - 3) * 1.5, -18, i, 0.5);
    const hp = r.segments.get('head')!.body.position;
    r.applyBallisticHit('head', new THREE.Vector3(hp.x, hp.y, hp.z + 0.08), dir, 12, 0.5, 0.22, { deferTransition: true });
    r.flushPendingDeathTransition();
    corpses.push(r);

    for (let s = 0; s < 30; s++) {
      physics.stepOnce(
        () => {},
        (dt) => {
          for (const c of corpses) c.postSubStepDynamic(dt);
        },
      );
    }
  }

  assert.equal(corpses.length, 5);
  assert.equal(physics.world.constraints.length, 50, 'exactly 5 * 10 constraints should exist');
  assert.equal(physics.world.bodies.length, 1 + 55, 'ground + 5 * 11 bodies only');

  for (const c of corpses) {
    assert.ok(c.maxJointErrorM < 0.02, `corpse ${c.id} joint error too high: ${c.maxJointErrorM}`);
    c.dispose();
  }
  assert.equal(physics.world.constraints.length, 0);
  assert.equal(physics.world.bodies.length, 1);
});

test('Fix Ch.2: AUTO burst on lying corpse thigh/pelvis causes grounded twitch with no trampoline flip', () => {
  const physics = new PhysicsWorld(-9.81);
  const r = new RagdollEntity(300, physics, 0, -18, 0, 0.5);
  r.applyBallisticHit('head', new THREE.Vector3(0, 1.66, -17.92), new THREE.Vector3(0, 0, -1), 11.0, 0.5, 0.22);

  // Let target drop naturally to floor (~1.4s)
  for (let i = 0; i < 168; i++) {
    physics.stepOnce(
      () => {},
      (dt) => r.postSubStepDynamic(dt),
    );
  }
  const restTorsoY = r.segments.get('torso')!.body.position.y;
  let peakTorsoY = restTorsoY;

  // Dump 8 rounds at ~780 RPM (0.077s spacing) into thighR/pelvis edge!
  const dir = new THREE.Vector3(0, -0.3, -0.95).normalize();
  for (let shot = 0; shot < 8; shot++) {
    const part = shot % 2 === 0 ? 'thighR' : 'pelvis';
    const b = r.segments.get(part)!.body;
    r.applyBallisticHit(
      part,
      new THREE.Vector3(b.position.x + 0.08, b.position.y + 0.06, b.position.z + 0.06),
      dir,
      11.0,
      0.5,
      0.22,
    );
    for (let s = 0; s < 9; s++) {
      physics.stepOnce(
        () => {},
        (dt) => r.postSubStepDynamic(dt),
      );
      const ty = r.segments.get('torso')!.body.position.y;
      if (ty > peakTorsoY) peakTorsoY = ty;
    }
  }

  assert.ok(peakTorsoY < restTorsoY + 0.30, `lying corpse flipped/bounced upward: rest=${restTorsoY.toFixed(3)} peak=${peakTorsoY.toFixed(3)}`);
  assert.ok(r.maxJointErrorM < 0.02, `joint error exceeded 2cm during AUTO dump: ${r.maxJointErrorM}`);
  r.dispose();
});

test('Fix Ch.2: sleep watchdog refuses to sleep separated corpse (> 0.03m)', () => {
  const physics = new PhysicsWorld(-9.81);
  const r = new RagdollEntity(400, physics, 0, -18, 0, 0.5);
  r.applyBallisticHit('head', new THREE.Vector3(0, 1.66, -17.92), new THREE.Vector3(0, 0, -1), 11.0, 0.5, 0.22);
  // Mark separated + force low/slow check
  r.maxJointErrorM = 0.09;
  r.isSleeping = true;
  for (const s of r.segmentList) {
    s.body.position.y = 0.12;
    s.body.velocity.set(0, 0, 0);
    s.body.sleep();
  }
  r.postSubStepDynamic(FIXED_DT);
  assert.equal(r.isSleeping, false, 'separated corpse must wake instead of staying frozen apart');
  r.dispose();
});

