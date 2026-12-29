import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  RecoilSystem,
  CH7_MAX_PENDING_SHOCKS,
  MAX_WEAPON_POS_Z,
  MAX_WEAPON_PITCH_RAD,
  MAX_WEAPON_YAW_RAD,
  MAX_WEAPON_ROLL_RAD,
  MAX_CAM_SHOCK_PITCH_RAD,
  MAX_CAM_SHOCK_ROLL_RAD,
  MAX_FOV_PUNCH_DEG,
  MP5_AUTO_INTERVAL,
  MAX_AUTO_SHOTS_PER_FRAME,
  computeAdsMaxRecoilZ,
  type RecoilStanceInput,
} from './recoilSystem.ts';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function baseStance(overrides: Partial<RecoilStanceInput> = {}): RecoilStanceInput {
  return {
    isAuto: false,
    adsFactor: 0,
    crouchFactor: 0,
    speedMps: 0,
    leanAbs: 0,
    recoilInstabilityFactor: 0,
    isHoldingBreath: false,
    isCanted: false,
    isCqbRetracted: false,
    ...overrides,
  };
}

function advance(sys: RecoilSystem, totalSeconds: number, timeScale = 1.0, paused = false): void {
  const stepDt = 1 / 120;
  let elapsed = 0;
  while (elapsed < totalSeconds - 1e-9) {
    const dt = Math.min(stepDt, totalSeconds - elapsed);
    sys.step(dt, timeScale, paused);
    elapsed += dt;
  }
}

describe('RecoilSystem (Chapter 7)', () => {
  it('follows exact Three.js coordinate signs (+Z back, +X climb, right yaw bias -Y, ±Z wrist roll)', () => {
    const sys = new RecoilSystem({ enabled: true }, 0x12345678);
    let yawSum = 0;
    let sawPosRoll = false;
    let sawNegRoll = false;

    for (let i = 0; i < 60; i++) {
      const r = sys.triggerShot(baseStance({ isAuto: false }), 25);
      yawSum += r.yawKickDeg;
      if (r.rollKickDeg > 0) sawPosRoll = true;
      if (r.rollKickDeg < 0) sawNegRoll = true;
      assert.ok(r.pitchKickDeg > 0, `expected positive pitch climb, got ${r.pitchKickDeg}`);
      if (i === 0) {
        advance(sys, 0.016);
        assert.ok(sys.weaponPosZ > 0, `expected +Z backward kick, got ${sys.weaponPosZ}`);
        assert.ok(sys.weaponPitch > 0, `expected +X muzzle climb, got ${sys.weaponPitch}`);
      }
      sys.flush();
    }

    const meanYaw = yawSum / 60;
    assert.ok(meanYaw < 0, `expected right-biased mean yaw (<0 in Three.js), got ${meanYaw}`);
    assert.ok(sawPosRoll && sawNegRoll, 'expected both CCW (+Z) and CW (-Z) wrist roll twists');
  });

  it('produces non-repeating stochastic kicks and obeys hard safety clamps on 7.62 full-auto dump', () => {
    const sys = new RecoilSystem({}, 0xdeadbeef);
    sys.applyPreset('762');
    const kicks = new Set<string>();

    for (let i = 0; i < 30; i++) {
      const r = sys.triggerShot(baseStance({ isAuto: true, speedMps: 4.0, leanAbs: 1.0 }), 30 - i);
      kicks.add(`${r.pitchKickDeg.toFixed(4)}_${r.yawKickDeg.toFixed(4)}_${r.rollKickDeg.toFixed(4)}`);
      advance(sys, 0.03);
      assert.ok(sys.weaponPosZ <= MAX_WEAPON_POS_Z + 1e-6);
      assert.ok(sys.weaponPitch <= MAX_WEAPON_PITCH_RAD + 1e-6);
      assert.ok(Math.abs(sys.weaponYaw) <= MAX_WEAPON_YAW_RAD + 1e-6);
      assert.ok(Math.abs(sys.weaponRoll) <= MAX_WEAPON_ROLL_RAD + 1e-6);
      assert.ok(sys.camShockPitch <= MAX_CAM_SHOCK_PITCH_RAD + 1e-6);
      assert.ok(Math.abs(sys.camShockRoll) <= MAX_CAM_SHOCK_ROLL_RAD + 1e-6);
      assert.ok(sys.fovPunchDeg <= MAX_FOV_PUNCH_DEG + 1e-6);
    }

    assert.equal(kicks.size, 30, 'every consecutive shot kick must be unique');
  });

  it('splits dual-rate persistent climb cleanly without duplicating into weapon spring', () => {
    const sys = new RecoilSystem({ persistentClimbRatio: 0.5 }, 0x2222);
    const shot = sys.triggerShot(baseStance({ adsFactor: 1 }), 29);
    const climb = sys.consumePersistentClimb();

    assert.ok(climb.pitch > 0, 'persistent pitch climb should be positive');
    assert.ok(
      Math.abs(climb.pitch * RAD2DEG - shot.pitchKickDeg * 0.5) < 1e-4,
      'persistent climb should match persistentClimbRatio',
    );
    const climbSecond = sys.consumePersistentClimb();
    assert.equal(climbSecond.pitch, 0, 'consumePersistentClimb must drain queue');

    // Weapon spring receives only transient half, not full pitch
    advance(sys, 0.04);
    assert.ok(sys.weaponPitch * RAD2DEG < shot.pitchKickDeg * 0.85);
  });

  it('delays camera shock via ring buffer (zero at 5ms, spikes after 20ms), respects slow-mo and pause', () => {
    const sys = new RecoilSystem({ cameraDelayMs: 20 }, 0x4242);
    sys.triggerShot(baseStance({ isAuto: true }), 29);

    // At 5ms nothing should have reached the camera yet
    advance(sys, 0.005, 1.0, false);
    assert.equal(sys.camShockPitch, 0, 'camera shock pitch must stay 0 before delay');
    assert.equal(sys.camShockRoll, 0, 'camera shock roll must stay 0 before delay');
    assert.equal(sys.fovPunchDeg, 0, 'FOV punch must stay 0 before delay');

    // Paused for 1 full second: shock must remain frozen
    advance(sys, 1.0, 1.0, true);
    assert.equal(sys.camShockPitch, 0, 'camera shock must freeze while paused');
    assert.equal(sys.fovPunchDeg, 0, 'FOV punch must freeze while paused');

    // Slow-mo 0.10x for 50ms real time = 5ms sim time -> total 10ms sim time -> still waiting!
    advance(sys, 0.05, 0.1, false);
    assert.equal(sys.camShockPitch, 0, 'slow-mo must slow delayed shock timer proportionally');

    // Advance another 18ms sim time (total 28ms >= 20ms) -> shock fires!
    advance(sys, 0.018, 1.0, false);
    assert.ok(sys.camShockPitch !== 0 || sys.camShockRoll !== 0, 'delayed shock must trigger after delay');
    assert.ok(sys.fovPunchDeg > 0, 'additive FOV punch must spike after delay');

    // Verify ring buffer capacity clamp
    for (let i = 0; i < CH7_MAX_PENDING_SHOCKS + 4; i++) {
      sys.triggerShot(baseStance({ isAuto: true }), 20);
    }
    assert.equal(sys.pendingShocks.length, CH7_MAX_PENDING_SHOCKS);
  });

  it('implements realistic burst curve, 780 RPM auto cadence, immediate shot 1, and max 2 shots/frame', () => {
    const sys = new RecoilSystem({ rpm: 780 }, 0x777);

    // Round 1 fires immediately on fresh AUTO trigger press
    const first = sys.consumeFireRequests(0.001, true, true, true);
    assert.equal(first, 1, 'round 1 must fire immediately on trigger press');

    // Too soon -> 0 shots
    assert.equal(sys.consumeFireRequests(0.02, true, true, true), 0);

    // Remaining time past MP5_AUTO_INTERVAL -> 1 shot
    assert.equal(sys.consumeFireRequests(MP5_AUTO_INTERVAL, true, true, true), 1);

    // Huge lag frame -> capped at MAX_AUTO_SHOTS_PER_FRAME (2)
    assert.equal(sys.consumeFireRequests(0.5, true, true, true), MAX_AUTO_SHOTS_PER_FRAME);

    // Verify burst curve multipliers: 1 = 1.24x, 2–3 = 0.94x, 4+ ramps with fireHeat
    const curveSys = new RecoilSystem({ instabilityRamp: 1.0 }, 0x999);
    const b1 = curveSys.triggerShot(baseStance({ isAuto: true }), 30);
    const b2 = curveSys.triggerShot(baseStance({ isAuto: true }), 29);
    const b3 = curveSys.triggerShot(baseStance({ isAuto: true }), 28);
    const b4 = curveSys.triggerShot(baseStance({ isAuto: true }), 27);
    const b5 = curveSys.triggerShot(baseStance({ isAuto: true }), 26);

    assert.equal(b1.burstMult, 1.24);
    assert.equal(b2.burstMult, 0.94);
    assert.equal(b3.burstMult, 0.94);
    assert.ok(b4.burstMult > 1.0, `round 4 burst mult should ramp >1.0, got ${b4.burstMult}`);
    assert.ok(b5.burstMult > b4.burstMult, `round 5 should escalate further over round 4`);
  });

  it('applies exact cross-chapter stance multipliers and hold-breath only on round 1', () => {
    const sys = new RecoilSystem({}, 0x555);
    const standHip = sys.computeStanceMultiplier(baseStance(), 1).total;
    const crouchHip = sys.computeStanceMultiplier(baseStance({ crouchFactor: 1 }), 1).total;
    assert.ok(Math.abs(crouchHip / standHip - 0.72) < 1e-4, 'crouch should be 0.72x');

    const moveSlow = sys.computeStanceMultiplier(baseStance({ speedMps: 0.3 }), 1).total;
    const moveFast = sys.computeStanceMultiplier(baseStance({ speedMps: 4.5 }), 1).total;
    assert.ok(moveSlow / standHip >= 1.21 && moveSlow / standHip <= 1.25);
    assert.ok(Math.abs(moveFast / standHip - 1.35) < 1e-4);

    const leanDeep = sys.computeStanceMultiplier(baseStance({ leanAbs: 1.0 }), 1);
    assert.ok(Math.abs(leanDeep.total / standHip - 1.28) < 1e-4, 'deep lean should be 1.28x');
    assert.ok(leanDeep.rollBonus > 1.2, 'deep lean should amplify wrist roll twist');

    const hb1 = sys.computeStanceMultiplier(baseStance({ isHoldingBreath: true }), 1).total;
    const hb2 = sys.computeStanceMultiplier(baseStance({ isHoldingBreath: true }), 2).total;
    assert.ok(Math.abs(hb1 / standHip - 0.84) < 1e-4, 'hold-breath should grant 0.84x on round 1');
    assert.ok(Math.abs(hb2 / standHip - 1.0) < 1e-4, 'hold-breath bonus must NOT persist past round 1');

    const adsLat = sys.computeStanceMultiplier(baseStance({ adsFactor: 1 }), 1).lateral;
    assert.ok(Math.abs(adsLat - 0.78) < 1e-4, 'ADS lateral multiplier should be 0.78x');

    const canted = sys.computeStanceMultiplier(baseStance({ isCanted: true }), 1).total;
    const cqb = sys.computeStanceMultiplier(baseStance({ isCqbRetracted: true }), 1).total;
    assert.ok(Math.abs(canted - 1.32) < 1e-4, 'canted multiplier should be 1.32x');
    assert.ok(Math.abs(cqb - 1.55) < 1e-4, 'CQB retracted multiplier should be 1.55x');
  });

  it('triggers muscular release dip ONLY after burstCount >= 3 and fireHeat >= 0.35', () => {
    // Calm single tap -> NO dip
    const calm = new RecoilSystem({}, 0x111);
    calm.consumeFireRequests(0.016, true, true, true);
    calm.triggerShot(baseStance({ isAuto: true }), 29);
    calm.flush(true);
    calm.burstCount = 1;
    calm.fireHeat = 0.165;
    calm.triggerHeldPrev = true;
    calm.consumeFireRequests(0.016, false, true, true);
    advance(calm, 0.05);
    assert.equal(calm.weaponPitch, 0, 'single calm tap must not cause trigger-release dip');

    // Sustained burst (4 rounds, heat >= 0.35) -> downward negative pitch dip!
    const burst = new RecoilSystem({}, 0x111);
    burst.consumeFireRequests(0.016, true, true, true);
    for (let i = 0; i < 4; i++) {
      burst.triggerShot(baseStance({ isAuto: true }), 29 - i);
    }
    assert.ok(burst.burstCount >= 3 && burst.fireHeat >= 0.35);
    // Reset weapon spring directly so we isolate the release dip cleanly
    burst.flush(true);
    burst.burstCount = 4;
    burst.fireHeat = 0.75;
    burst.triggerHeldPrev = true;
    burst.consumeFireRequests(0.016, false, true, true);
    advance(burst, 0.06);
    assert.ok(burst.weaponPitch < -0.2 * DEG2RAD, `expected downward release dip, got ${burst.weaponPitch * RAD2DEG}`);
  });

  it('executes two-beat bolt cycle with return dip normally, and locks rearward with NO dip on last round', () => {
    const normal = new RecoilSystem({}, 0x333);
    normal.triggerShot(baseStance({ isAuto: false }), 5);
    assert.equal(normal.boltPhase, 'Slam');

    advance(normal, 0.012);
    assert.equal(normal.boltPhase, 'Slam');
    assert.ok(normal.boltStroke > 0.3 && normal.boltStroke < 1.0);

    advance(normal, 0.020); // ~32ms -> Dwell
    assert.equal(normal.boltPhase, 'Dwell');
    assert.equal(normal.boltStroke, 1.0);

    advance(normal, 0.024); // ~56ms -> Return
    assert.equal(normal.boltPhase, 'Return');
    assert.ok(normal.boltStroke > 0 && normal.boltStroke < 1.0);

    advance(normal, 0.030); // ~86ms -> Closed
    assert.equal(normal.boltPhase, 'Closed');
    assert.equal(normal.boltStroke, 0);

    // Last round (ammoRemaining === 0): Slam -> Locked, skips Dwell/Return completely
    const last = new RecoilSystem({}, 0x333);
    last.triggerShot(baseStance({ isAuto: false }), 0);
    assert.equal(last.boltPhase, 'Slam');
    advance(last, 0.12);
    assert.equal(last.boltPhase, 'Locked', 'last round must lock bolt rearward');
    assert.equal(last.boltStroke, 1.0, 'locked bolt stroke must stay at 1.0');
  });

  it('flushes state cleanly on flush(), toggle OFF, and reset()', () => {
    const sys = new RecoilSystem({}, 0x888);
    for (let i = 0; i < 4; i++) {
      sys.triggerShot(baseStance({ isAuto: true }), 20 - i);
    }
    sys.setConfig({ enabled: false });
    assert.equal(sys.fireHeat, 0);
    assert.equal(sys.burstCount, 0);
    assert.equal(sys.fovPunchDeg, 0);
    assert.equal(sys.boltPhase, 'Closed');
    assert.ok(sys.pendingShocks.every((s) => !s.active));

    sys.setConfig({ enabled: true });
    sys.triggerShot(baseStance({ isAuto: true }), 10);
    sys.reset();
    assert.equal(sys.getScatterPoints().length, 0);
    assert.equal(sys.fireHeat, 0);
    assert.equal(sys.triggerHeldPrev, false);
  });

  it('escalates monotonically across presets mp5 < 556 < 762', () => {
    const mp5 = new RecoilSystem();
    mp5.applyPreset('mp5');
    const r556 = new RecoilSystem();
    r556.applyPreset('556');
    const r762 = new RecoilSystem();
    r762.applyPreset('762');

    assert.ok(mp5.config.weaponKickScale < r556.config.weaponKickScale);
    assert.ok(r556.config.weaponKickScale < r762.config.weaponKickScale);
    assert.ok(mp5.config.fovPunchDeg < r556.config.fovPunchDeg);
    assert.ok(r556.config.fovPunchDeg < r762.config.fovPunchDeg);
  });

  it('computes dynamic ADS max recoil Z safely and clamps ADS kickback while redirecting excess into pitch', () => {
    const safeDefault = computeAdsMaxRecoilZ(0.135, 0.05, 0.03, 0.025);
    assert.ok(Math.abs(safeDefault - 0.03) < 1e-6, `expected 0.030m, got ${safeDefault}`);
    assert.equal(computeAdsMaxRecoilZ(0.09, 0.05, 0.03, 0.025), 0.012, 'tight eye relief must hit 0.012m floor');

    const unclamped = new RecoilSystem({}, 0x10101);
    unclamped.applyPreset('762');
    unclamped.setAdsLinearZLimit(MAX_WEAPON_POS_Z, 1.0);
    const rUnclamped = unclamped.triggerShot(baseStance({ isAuto: true, adsFactor: 1.0 }), 29);

    const clamped = new RecoilSystem({}, 0x10101);
    clamped.applyPreset('762');
    const maxAdsZ = computeAdsMaxRecoilZ(0.135, 0.05, 0.03, 0.025);
    clamped.setAdsLinearZLimit(maxAdsZ, 1.0);
    const rClamped = clamped.triggerShot(baseStance({ isAuto: true, adsFactor: 1.0 }), 29);

    assert.ok(
      rClamped.pitchKickDeg > rUnclamped.pitchKickDeg,
      `clamped ADS linear Z should redirect excess punch into pitch (${rClamped.pitchKickDeg} vs ${rUnclamped.pitchKickDeg})`,
    );

    for (let i = 0; i < 15; i++) {
      clamped.triggerShot(baseStance({ isAuto: true, adsFactor: 1.0 }), 28 - i);
      advance(clamped, 0.025);
      assert.ok(
        clamped.weaponPosZ <= maxAdsZ + 1e-6,
        `ADS weaponPosZ ${clamped.weaponPosZ} exceeded clamp ${maxAdsZ}`,
      );
    }
  });
});
