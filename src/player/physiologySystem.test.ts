import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CH3_PHYSIOLOGY_CONFIG,
  PhysiologySystem,
  evaluateBreathWave,
  evaluateLubDubPulse,
  getBreathPhaseFractions,
} from './physiologySystem';

test('default physiology starts calm at ~66 BPM and freezes strictly when paused', () => {
  const sys = new PhysiologySystem();
  assert.equal(DEFAULT_CH3_PHYSIOLOGY_CONFIG.enabled, true);
  assert.equal(sys.bpm, 66);
  assert.equal(sys.getSnapshot().phaseLabel, 'Calm');

  sys.onShotFired(false);
  const acuteBefore = sys.acuteSpike;
  const phaseBefore = sys.getSnapshot().breathPhase;
  for (let i = 0; i < 60; i++) {
    sys.update(1 / 60, 1.0, 0, false, false, true); // paused!
  }
  assert.equal(sys.acuteSpike, acuteBefore);
  assert.equal(sys.getSnapshot().breathPhase, phaseBefore);
});

test('dual-timescale shocks accumulate with diminishing returns and respect sticky plateau above 0.65', () => {
  const sys = new PhysiologySystem();
  for (let i = 0; i < 12; i++) {
    sys.onKill(2.0); // close-range kills push baseline > 0.65
  }
  assert.ok(sys.acuteSpike <= 1.0 && sys.baselineStress <= 1.0);
  assert.ok(sys.baselineStress > 0.65);

  const bStart = sys.baselineStress;
  // During the first ~1.5s plateau hold, baselineStress should NOT decay
  for (let i = 0; i < 90; i++) {
    sys.update(1 / 60, 1.0, 0, false, false, false);
  }
  assert.ok(Math.abs(sys.baselineStress - bStart) < 1e-4, 'baselineStress must hold plateau for ~1.8 s above 0.65');

  // After ~2.5s more, slow decay begins while acuteSpike drops much faster
  const aStart = sys.acuteSpike;
  for (let i = 0; i < 150; i++) {
    sys.update(1 / 60, 1.0, 0, false, false, false);
  }
  assert.ok(sys.baselineStress < bStart);
  assert.ok(sys.acuteSpike < aStart);
});

test('close-range kill spikes harder than distant kill, and shot/dryfire/whip triggers respect rules', () => {
  const close = new PhysiologySystem();
  const far = new PhysiologySystem();
  close.onKill(2.0);
  far.onKill(20.0);
  assert.ok(close.acuteSpike > far.acuteSpike);
  assert.ok(close.baselineStress > far.baselineStress);

  const dry = new PhysiologySystem();
  dry.onDryFire();
  assert.ok(dry.acuteSpike > 0.14);

  const autoShot = new PhysiologySystem();
  const semiShot = new PhysiologySystem();
  autoShot.onShotFired(true);
  semiShot.onShotFired(false);
  assert.ok(semiShot.acuteSpike > autoShot.acuteSpike);

  const whip = new PhysiologySystem();
  whip.onCameraWhipAccel(25.0);
  const afterFirst = whip.acuteSpike;
  assert.ok(afterFirst >= 0.06);
  // Second whip immediately inside 400ms cooldown must be ignored
  whip.onCameraWhipAccel(35.0);
  assert.equal(whip.acuteSpike, afterFirst);
});

test('heart rate attacks rapidly upward and releases sluggishly downward within [62, 185]', () => {
  const sys = new PhysiologySystem();
  sys.onKill(1.5);
  sys.onKill(1.5);
  sys.onKill(1.5);

  const startBpm = sys.bpm;
  for (let i = 0; i < 30; i++) sys.update(1 / 60, 1.0, 0, false, false, false); // 0.5 s
  const rise = sys.bpm - startBpm;
  assert.ok(rise > 15, `expected rapid BPM attack, got +${rise.toFixed(1)}`);
  assert.ok(sys.bpm <= 185);

  // Drop stressors instantly and verify sluggish downward release over 0.5 s
  sys.acuteSpike = 0;
  sys.baselineStress = 0;
  sys.oxygenDebt = 0;
  const peak = sys.bpm;
  for (let i = 0; i < 30; i++) sys.update(1 / 60, 1.0, 0, false, false, false); // 0.5 s
  const drop = peak - sys.bpm;
  assert.ok(drop < rise, `release (${drop.toFixed(1)}) must be slower than attack (${rise.toFixed(1)})`);
});

test('sprinting raises oxygenDebt faster than walking, and resting recovers', () => {
  const walk = new PhysiologySystem();
  const sprint = new PhysiologySystem();
  for (let i = 0; i < 300; i++) {
    walk.update(1 / 60, 1.0, 3.8, false, false, false); // 5 s walk
    sprint.update(1 / 60, 1.0, 6.8, true, false, false); // 5 s sprint
  }
  assert.ok(sprint.oxygenDebt > 0.35);
  assert.ok(sprint.oxygenDebt > walk.oxygenDebt * 4);

  const beforeRest = sprint.oxygenDebt;
  for (let i = 0; i < 300; i++) {
    sprint.update(1 / 60, 1.0, 0, false, false, false);
  }
  assert.ok(sprint.oxygenDebt < beforeRest);
});

test('dynamic respiratory fractions morph cleanly and lub-dub has dual S1/S2 peaks', () => {
  const calm = getBreathPhaseFractions(0);
  const peak = getBreathPhaseFractions(1);
  assert.ok(Math.abs(calm[0] - 0.42) < 1e-6);
  assert.ok(Math.abs(peak[0] - 0.26) < 1e-6);
  assert.ok(Math.abs(peak[2] - 0.52) < 1e-6);

  // Double-inhale physiological sigh exceeds normal peak (1.0)
  const sighPeak = evaluateBreathWave(0.46, 0.5, true);
  assert.ok(sighPeak > 1.2);

  // S1 ("lub") near 0.08 is stronger than S2 ("dub") near 0.26-0.35 and diastolic rest is near 0
  const s1 = evaluateLubDubPulse(0.08, 70);
  const s2 = evaluateLubDubPulse(0.264, 70);
  const rest = evaluateLubDubPulse(0.75, 70);
  assert.ok(s1 > 0.95);
  assert.ok(s2 > 0.55 && s2 < 0.7);
  assert.ok(rest < 0.01);
});

test('hold-breath damps breathing, drains reserve faster when stressed, and triggers gasp rebound', () => {
  const calm = new PhysiologySystem();
  for (let i = 0; i < 30; i++) {
    calm.update(1 / 60, 1.0, 0, false, true, false); // 0.5 s hold
  }
  assert.equal(calm.getSnapshot().isHoldingBreath, true);
  assert.equal(calm.getSnapshot().phaseLabel, 'Holding');
  assert.ok(calm.getSnapshot().holdBreathReserve > 0.85);

  // Exhaust reserve completely -> involuntary gasp rebound!
  let sawGasp = false;
  for (let i = 0; i < 320; i++) {
    calm.update(1 / 60, 1.0, 0, false, true, false);
    if (calm.getSnapshot().isGaspingRebound) {
      sawGasp = true;
      assert.equal(calm.getSnapshot().isHoldingBreath, false);
      assert.equal(calm.getSnapshot().phaseLabel, 'Gasp');
      break;
    }
  }
  assert.equal(sawGasp, true, 'exhausting hold-breath reserve must trigger involuntary gasp rebound');

  // Stressed operator drains reserve much faster than calm
  const stressed = new PhysiologySystem();
  stressed.setMaxAdrenaline();
  const c2 = new PhysiologySystem();
  for (let i = 0; i < 60; i++) {
    stressed.update(1 / 60, 1.0, 0, false, true, false); // 1 s
    c2.update(1 / 60, 1.0, 0, false, true, false);
  }
  assert.ok(stressed.getSnapshot().holdBreathReserve < c2.getSnapshot().holdBreathReserve * 0.7);
});

test('reset clears everything back to resting calm 66 BPM and optics stays neutral (noNaN)', () => {
  const sys = new PhysiologySystem();
  sys.setMaxAdrenaline();
  sys.update(1 / 60, 1.0, 6.8, true, false, false);
  assert.ok(sys.motion.stressVignetteBoost > 0);
  assert.ok(sys.motion.stressVignetteBoost <= 0.30);

  sys.reset();
  assert.equal(sys.bpm, 66);
  assert.equal(sys.acuteSpike, 0);
  assert.equal(sys.baselineStress, 0);
  assert.equal(sys.oxygenDebt, 0);
  assert.equal(sys.motion.stressVignetteBoost, 0);
  assert.equal(sys.motion.hookRotX, 0);
});
