import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ARM_FORE_LEN,
  ARM_UPPER_LEN,
  EMPTY_RELOAD_DURATION,
  LEFT_ELBOW_POLE,
  LEFT_SHOULDER_BASE,
  MAG_CHECK_DURATION,
  PRESS_CHECK_DURATION,
  RIGHT_ELBOW_POLE,
  RIGHT_SHOULDER_BASE,
  TACTICAL_RELOAD_DURATION,
  WeaponActionMachine,
  computeMagWitnessLevel,
  computeRightIndexFinger,
  DEFAULT_CH5_RIG_CONFIG,
  evalCubicBezier,
  evalQuadBezier,
  evaluateTargetCarryPose,
  getThumbSideSign,
  solveTwoBoneIK,
} from './ch5RigLogic';

function dist(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function isOrthonormal(b: {
  rx: number; ry: number; rz: number;
  ux: number; uy: number; uz: number;
  fx: number; fy: number; fz: number;
}): boolean {
  const lr = Math.hypot(b.rx, b.ry, b.rz);
  const lu = Math.hypot(b.ux, b.uy, b.uz);
  const lf = Math.hypot(b.fx, b.fy, b.fz);
  const d1 = b.rx * b.ux + b.ry * b.uy + b.rz * b.uz;
  const d2 = b.rx * b.fx + b.ry * b.fy + b.rz * b.fz;
  const d3 = b.ux * b.fx + b.uy * b.fy + b.uz * b.fz;
  // Right-handed determinant == +1
  const cx = b.rx * (b.uy * b.fz - b.uz * b.fy)
    - b.ux * (b.ry * b.fz - b.rz * b.fy)
    + b.fx * (b.ry * b.uz - b.rz * b.uy);
  return (
    Math.abs(lr - 1) < 1e-4 &&
    Math.abs(lu - 1) < 1e-4 &&
    Math.abs(lf - 1) < 1e-4 &&
    Math.abs(d1) < 1e-4 &&
    Math.abs(d2) < 1e-4 &&
    Math.abs(d3) < 1e-4 &&
    Math.abs(cx - 1) < 1e-4
  );
}

describe('Chapter 5: 2-Bone Analytical IK & Orthonormal Basis', () => {
  it('preserves exact segment lengths and orthonormal right-handed bases for normal targets', () => {
    const res = solveTwoBoneIK(
      RIGHT_SHOULDER_BASE,
      { x: 0.16, y: -0.18, z: -0.22 },
      RIGHT_ELBOW_POLE,
      ARM_UPPER_LEN,
      ARM_FORE_LEN,
      0.0,
    );
    assert.equal(res.valid, true);
    assert.ok(Math.abs(dist(res.shoulder, res.elbow) - ARM_UPPER_LEN) < 1e-4);
    assert.ok(Math.abs(dist(res.elbow, res.wrist) - ARM_FORE_LEN) < 1e-4);
    assert.equal(isOrthonormal(res.upperBasis), true);
    assert.equal(isOrthonormal(res.foreBasis), true);
  });

  it('never produces NaN on zero-distance, collinear, NaN, or unreachable targets', () => {
    const cases = [
      { s: RIGHT_SHOULDER_BASE, t: RIGHT_SHOULDER_BASE, p: RIGHT_ELBOW_POLE },
      { s: RIGHT_SHOULDER_BASE, t: { x: 0.22, y: -0.22, z: -9.5 }, p: { x: 0, y: 0, z: -1 } },
      { s: LEFT_SHOULDER_BASE, t: { x: -5, y: 5, z: -5 }, p: { x: 0, y: 0, z: 0 } },
      { s: { x: NaN, y: -0.22, z: 0.16 }, t: { x: Infinity, y: -0.2, z: -0.3 }, p: LEFT_ELBOW_POLE },
    ];
    for (const c of cases) {
      const r = solveTwoBoneIK(c.s, c.t, c.p, ARM_UPPER_LEN, ARM_FORE_LEN, 0);
      assert.equal(r.valid, true);
      assert.ok(Number.isFinite(r.elbow.x) && Number.isFinite(r.elbow.y) && Number.isFinite(r.elbow.z));
      assert.ok(Number.isFinite(r.wrist.x) && Number.isFinite(r.wrist.y) && Number.isFinite(r.wrist.z));
      assert.equal(isOrthonormal(r.upperBasis), true);
      assert.equal(isOrthonormal(r.foreBasis), true);
    }
  });

  it('uses scapular protraction when reaching far-forward left handguard sockets', () => {
    const target = { x: -0.02, y: -0.21, z: -0.45 };
    const noProt = solveTwoBoneIK(LEFT_SHOULDER_BASE, target, LEFT_ELBOW_POLE, ARM_UPPER_LEN, ARM_FORE_LEN, 0);
    const withProt = solveTwoBoneIK(LEFT_SHOULDER_BASE, target, LEFT_ELBOW_POLE, ARM_UPPER_LEN, ARM_FORE_LEN, 0.28);
    assert.equal(noProt.protractionOffset, 0);
    assert.ok(withProt.protractionOffset > 0.05);
    assert.ok(dist(withProt.wrist, target) < 0.02);
  });
});

describe('Chapter 5: Mirror-Correct Hand Polarity & Trigger Finger Discipline', () => {
  it('places right thumb on -X (medial) and left thumb on +X (medial)', () => {
    assert.equal(getThumbSideSign('right'), -1);
    assert.equal(getThumbSideSign('left'), 1);
  });

  it('keeps right index finger straight when safe and curls progressively on trigger pull', () => {
    const safe = computeRightIndexFinger(0, 0);
    const onGuard = computeRightIndexFinger(1, 0);
    const pulled = computeRightIndexFinger(1, 1);
    assert.ok(safe.proximal > -0.15, 'safe finger should be nearly straight');
    assert.ok(onGuard.proximal < safe.proximal - 0.35, 'ready finger should curl onto trigger');
    assert.ok(pulled.proximal < onGuard.proximal - 0.25, 'pulled finger should bend further back');
  });

  it('evaluates Bezier clearance curves smoothly at endpoints and midpoint', () => {
    const p0 = { x: 0, y: 0, z: 0 };
    const p1 = { x: -0.1, y: 0.2, z: 0.1 };
    const p2 = { x: 0.2, y: -0.1, z: 0.3 };
    const q0 = evalQuadBezier(p0, p1, p2, 0);
    const q1 = evalQuadBezier(p0, p1, p2, 1);
    assert.deepEqual(q0, p0);
    assert.deepEqual(q1, p2);
    const cMid = evalCubicBezier(p0, p1, p2, p2, 0.5);
    assert.ok(Number.isFinite(cMid.x) && Number.isFinite(cMid.y) && Number.isFinite(cMid.z));
  });
});

describe('Chapter 5: WeaponActionMachine (Reloads, HK Slap, Fumble & Press-Check)', () => {
  it('runs tactical reload (~1.85s) with hot chamber, no bolt rack, and smooth return arc', () => {
    const m = new WeaponActionMachine();
    const started = m.startReload(15, 30, 0, 1.0);
    assert.equal(started, 'reload_tactical');
    assert.equal(m.startReload(15, 30, 0, 1.0), null, 'repeat R must be ignored during reload');

    let refillCount = 0;
    let dropCount = 0;
    let slapCount = 0;
    let minReturnW = 2;
    let maxReturnW = -1;
    for (let i = 0; i < 60; i++) {
      const ev = m.step(0.035, false);
      if (ev.refillAmmo) refillCount += 1;
      if (ev.dropEmptyMag) dropCount += 1;
      if (ev.releaseBoltSlap) slapCount += 1;
      const evalRes = m.evaluate(15, 0, 1.0);
      if (m.state === 'reload_tactical') {
        assert.equal(evalRes.boltOverride, null, 'tactical reload keeps bolt closed');
        assert.equal(evalRes.chargingHandlePull, 0, 'tactical reload does not rack charging handle');
        if (m.timer >= 1.25 && m.timer < TACTICAL_RELOAD_DURATION - 0.05) {
          minReturnW = Math.min(minReturnW, evalRes.leftHandSocketBlend.weight);
          maxReturnW = Math.max(maxReturnW, evalRes.leftHandSocketBlend.weight);
        }
      }
    }
    assert.equal(refillCount, 1);
    assert.equal(dropCount, 0, 'tactical reload retains magazine');
    assert.equal(slapCount, 0, 'tactical reload does not HK slap');
    assert.equal(m.state, 'none');
    assert.ok(maxReturnW > 0.7 && minReturnW < 0.25, 'return arc blends smoothly from 1 -> 0');
  });

  it('runs empty reload (~2.55s) dropping mag, locking bolt open, and releasing via HK slap', () => {
    const m = new WeaponActionMachine();
    m.onAmmoChanged(0);
    assert.equal(m.boltLockedOpen, true);
    assert.equal(m.startReload(0, 30, 0, 1.0), 'reload_empty');

    let dropped = false;
    let slapped = false;
    let refilled = false;
    let slapTime = -1;
    let sawEarlyLock = false;
    const dt = 0.03;
    for (let i = 0; i < 100; i++) {
      const ev = m.step(dt, false);
      if (ev.dropEmptyMag) dropped = true;
      if (ev.refillAmmo) refilled = true;
      if (ev.releaseBoltSlap) {
        slapped = true;
        slapTime = m.timer;
      }
      if (m.state === 'reload_empty' && m.timer < 1.9) {
        const res = m.evaluate(0, 0, 1.0);
        if (res.boltOverride === 1.0 && res.chargingHandleLockUp === 1.0) sawEarlyLock = true;
      }
    }
    assert.equal(dropped, true);
    assert.equal(slapped, true);
    assert.equal(refilled, true);
    assert.equal(sawEarlyLock, true);
    assert.equal(m.boltLockedOpen, false);
    assert.ok(slapTime > 1.9 && slapTime < EMPTY_RELOAD_DURATION);
    assert.equal(m.state, 'none');
  });

  it('adds high-stress fumble hesitation (~0.14–0.22s) when Ch.3 baselineStress > 0.55', () => {
    const calm = new WeaponActionMachine();
    const stressed = new WeaponActionMachine();
    calm.startReload(10, 30, 0.2, 1.0);
    stressed.startReload(10, 30, 0.85, 1.0);
    assert.equal(calm.fumbleDelay, 0);
    assert.ok(stressed.fumbleDelay >= 0.14 && stressed.fumbleDelay <= 0.225);
    assert.ok(stressed.duration > calm.duration + 0.13);
  });

  it('supports Press-Check start, smooth return arc, and instant LMB/Shift cancel', () => {
    const m = new WeaponActionMachine();
    assert.equal(m.startPressCheck(), true);
    assert.equal(m.startPressCheck(), false);
    m.step(0.05, false);
    for (let i = 0; i < 12; i++) m.step(0.04, false);
    const mid = m.evaluate(12, 0, 1.0);
    assert.ok(mid.weaponRotOffset.z > 0.6, 'press-check should cant rifle sharply sideways');
    assert.ok(mid.chargingHandlePull > 0.25, 'press-check should retract bolt/handle');
    assert.equal(mid.chamberRoundVisible, true);
    assert.equal(mid.forceTriggerSafe, true);

    assert.equal(m.cancelPressCheck(), true);
    assert.equal(m.state, 'none');

    // Run full press-check with empty chamber to confirm brass round hides & return finishes cleanly
    m.startPressCheck();
    for (let i = 0; i < Math.ceil(PRESS_CHECK_DURATION / 0.04) + 5; i++) {
      m.step(0.04, false);
      if (m.timer > 0.45 && m.timer < 0.7) {
        const emptyEval = m.evaluate(0, 0, 1.0);
        if (emptyEval.action === 'press_check') {
          assert.equal(emptyEval.chamberRoundVisible, false);
        }
      }
    }
    assert.equal(m.state, 'none');
  });
});

describe('Chapter 5: 5-Posture Carry Blender', () => {
  it('blends across Neutral Alert, Active Ready (~2.5s decay), Sprint Low-Ready, Lean Cant, and Crouch Tuck', () => {
    const base = {
      sprintFactor: 0,
      crouchFactor: 0,
      leanValue: 0,
      isAiming: false,
      adsBlend: 0,
      timeSinceFireOrAim: 5.0,
      stridePhase: 0,
      speedMps: 0,
      carryOffsetScale: 1.0,
      sprintCantScale: 1.0,
    };

    const neutral = evaluateTargetCarryPose(base);
    assert.equal(neutral.primaryPosture, 'neutral_alert');
    assert.equal(neutral.activeReadyBlend, 0);

    const active = evaluateTargetCarryPose({ ...base, timeSinceFireOrAim: 0.4 });
    assert.equal(active.primaryPosture, 'active_ready');
    assert.ok(active.activeReadyBlend > 0.9);
    assert.ok(active.pose.rotX > neutral.pose.rotX);

    const decayed = evaluateTargetCarryPose({ ...base, timeSinceFireOrAim: 2.6 });
    assert.equal(decayed.primaryPosture, 'neutral_alert');

    const sprint = evaluateTargetCarryPose({ ...base, sprintFactor: 1.0, stridePhase: 0.25, speedMps: 5.0 });
    assert.equal(sprint.primaryPosture, 'sprint_low_ready');
    assert.ok(sprint.pose.rotX < -0.4, 'sprint drops muzzle sharply downward (~28°)');
    assert.ok(sprint.pose.rotY > 0.35, 'sprint sweeps muzzle across chest left (~26°)');

    const leanR = evaluateTargetCarryPose({ ...base, leanValue: 1.0 });
    assert.equal(leanR.primaryPosture, 'lean_cant');
    assert.ok(Math.abs(leanR.pose.rotZ - neutral.pose.rotZ) > 0.2);

    const crouch = evaluateTargetCarryPose({ ...base, crouchFactor: 1.0 });
    assert.equal(crouch.primaryPosture, 'crouch_tuck');
    assert.ok(crouch.pose.posY < neutral.pose.posY);
  });
});

describe('Chapter 17: Diegetic Magazine Witness Level & Mag Check', () => {
  it('maps ammo counts cleanly across 5 discrete witness tiers (Empty/Low/Half/MostlyFull/Full)', () => {
    assert.equal(computeMagWitnessLevel(0, 30), 0);
    assert.equal(computeMagWitnessLevel(-2, 30), 0);
    assert.equal(computeMagWitnessLevel(NaN, 30), 0);
    assert.equal(computeMagWitnessLevel(1, 30), 1);
    assert.equal(computeMagWitnessLevel(5, 30), 1);
    assert.equal(computeMagWitnessLevel(6, 30), 2);
    assert.equal(computeMagWitnessLevel(15, 30), 2);
    assert.equal(computeMagWitnessLevel(16, 30), 3);
    assert.equal(computeMagWitnessLevel(24, 30), 3);
    assert.equal(computeMagWitnessLevel(25, 30), 4);
    assert.equal(computeMagWitnessLevel(30, 30), 4);
  });

  it('rolls left flank UP for KeyM mag_check, holds trigger safe, and cancels cleanly', () => {
    const m = new WeaponActionMachine();
    assert.equal(m.startMagCheck(), true);
    assert.equal(m.startMagCheck(), false, 'repeat start while inspecting must be ignored');
    for (let i = 0; i < 12; i++) m.step(0.05, false);
    const mid = m.evaluate(12, 0, 1.0);
    assert.equal(mid.action, 'mag_check');
    assert.ok(mid.weaponRotOffset.z < -0.6, 'mag-check must roll left-flank witness strip UP toward lens');
    assert.equal(mid.forceTriggerSafe, true);
    assert.equal(mid.leftHandSocketBlend.targetSocket, 'mag');
    assert.equal(mid.magVisible, true);

    assert.equal(m.cancelMagCheck(), true);
    assert.equal(m.state, 'none');

    // Full playback completes automatically
    assert.equal(m.startMagCheck(), true);
    for (let i = 0; i < Math.ceil(MAG_CHECK_DURATION / 0.04) + 5; i++) {
      m.step(0.04, false);
    }
    assert.equal(m.state, 'none');

    // cancelInspectActions handles both press_check and mag_check
    assert.equal(m.startPressCheck(), true);
    assert.equal(m.cancelInspectActions(), true);
    assert.equal(m.state, 'none');
  });
});

describe('Fix Ch.3: Elevated Reload Framing, HK-Slap Hover Beat & Punch Scale', () => {
  it('elevates and centers reload pose with readable cant and exposes open-palm hover before slap', () => {
    assert.equal(TACTICAL_RELOAD_DURATION, 1.95);
    assert.equal(EMPTY_RELOAD_DURATION, 2.65);
    assert.equal(DEFAULT_CH5_RIG_CONFIG.reloadHeightLiftY, 0.065);
    assert.equal(DEFAULT_CH5_RIG_CONFIG.reloadCenterShiftX, 0.055);
    assert.equal(DEFAULT_CH5_RIG_CONFIG.floorBounceFill, 0.80);

    const m = new WeaponActionMachine();
    m.startReload(12, 30, 0, 1.0);
    for (let i = 0; i < 15; i++) m.step(0.03, false);
    const tacMid = m.evaluate(12, 0, 1.0);
    assert.ok(tacMid.weaponPosOffset.y > 0.055, 'tactical reload must lift upward (+Y)');
    assert.ok(tacMid.weaponPosOffset.x < -0.045, 'tactical reload must center inward (-X)');
    assert.ok(tacMid.weaponRotOffset.z < -0.50, 'tactical reload must roll left flank UP (-Z CW) to show magwell & witness strip');

    const e = new WeaponActionMachine();
    e.onAmmoChanged(0);
    e.startReload(0, 30, 0, 1.0);
    let sawHover = false;
    let sawSlap = false;
    for (let i = 0; i < 110; i++) {
      e.step(0.025, false, 1.5);
      const res = e.evaluate(0, 0, 1.0);
      if (res.slapPhase === 'hover') sawHover = true;
      if (res.slapPhase === 'slap') sawSlap = true;
    }
    assert.equal(sawHover, true, 'empty reload must include readable open-palm hover beat');
    assert.equal(sawSlap, true, 'empty reload must include crisp downward slap beat');
  });

  it('scales HK slap impulse linearly with hkSlapPunchScale', () => {
    const runSlap = (punchScale: number) => {
      const m = new WeaponActionMachine();
      m.onAmmoChanged(0);
      m.startReload(0, 30, 0, 1.0);
      let slapImpY = 0;
      for (let i = 0; i < 120; i++) {
        const ev = m.step(0.025, false, punchScale);
        if (ev.releaseBoltSlap) {
          slapImpY = m.consumeImpulses().y;
          break;
        }
        m.consumeImpulses();
      }
      return slapImpY;
    };
    const low = runSlap(0.5);
    const high = runSlap(1.5);
    assert.ok(low < 0 && high < low, 'slap impulse must be downward and stronger at higher scale');
    assert.ok(Math.abs(high / low - 3.0) < 0.05, 'slap impulse should scale proportionally');
  });
});

