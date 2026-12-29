import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CH6_FREE_AIM_CONFIG,
  FreeAimController,
  type FreeAimStepInput,
} from './freeAimController';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

const BASE_INPUT: FreeAimStepInput = {
  wantAds: false,
  isReloading: false,
  isPressCheck: false,
  isSprinting: false,
  baselineStress: 0,
  oxygenDebt: 0,
  paused: false,
};

function stepSeconds(ctrl: FreeAimController, seconds: number, input: FreeAimStepInput, dt = 1 / 60): {
  bodyYaw: number;
  bodyPitch: number;
} {
  let bodyYaw = 0;
  let bodyPitch = 0;
  const ticks = Math.max(1, Math.round(seconds / dt));
  for (let i = 0; i < ticks; i++) {
    ctrl.step(dt, 1.0, input);
    const bd = ctrl.consumeBodyDelta();
    bodyYaw += bd.yaw;
    bodyPitch += bd.pitch;
  }
  return { bodyYaw, bodyPitch };
}

describe('Ch.6 FreeAimController', () => {
  it('strictly conserves mouse delta inside ellipse, near boundary, and on 360° whips', () => {
    const ctrl = new FreeAimController();
    let totalInYaw = 0;
    let totalInPitch = 0;
    let totalBodyYaw = 0;
    let totalBodyPitch = 0;

    const deltas: Array<[number, number]> = [
      [1.2 * DEG2RAD, 0.5 * DEG2RAD],
      [3.5 * DEG2RAD, -1.2 * DEG2RAD],
      [6.0 * DEG2RAD, 2.0 * DEG2RAD],
      [12.0 * DEG2RAD, 4.0 * DEG2RAD],
      [-45.0 * DEG2RAD, -8.0 * DEG2RAD], // huge whip past edge
      [360.0 * DEG2RAD, 0.0], // full 360° whip
      [-15.0 * DEG2RAD, 11.0 * DEG2RAD],
    ];

    for (const [dy, dp] of deltas) {
      ctrl.feedMouseDelta(dy, dp, 1 / 60);
      const bd = ctrl.consumeBodyDelta();
      totalInYaw += dy;
      totalInPitch += dp;
      totalBodyYaw += bd.yaw;
      totalBodyPitch += bd.pitch;
    }

    assert.ok(Math.abs((totalBodyYaw + ctrl.targetYaw) - totalInYaw) < 1e-6, 'total yaw must be conserved exactly');
    assert.ok(Math.abs((totalBodyPitch + ctrl.targetPitch) - totalInPitch) < 1e-6, 'total pitch must be conserved exactly');
  });

  it('enforces asymmetric hipfire deadzone (inward left ~9.5° > outward right ~8.2°)', () => {
    const leftCtrl = new FreeAimController();
    leftCtrl.feedMouseDelta(40 * DEG2RAD, 0, 1 / 60);
    const leftMaxDeg = leftCtrl.targetYaw * RAD2DEG;

    const rightCtrl = new FreeAimController();
    rightCtrl.feedMouseDelta(-40 * DEG2RAD, 0, 1 / 60);
    const rightMaxDeg = Math.abs(rightCtrl.targetYaw * RAD2DEG);

    assert.ok(Math.abs(leftMaxDeg - 9.5) < 0.15, `expected left max ~9.5°, got ${leftMaxDeg.toFixed(2)}°`);
    assert.ok(Math.abs(rightMaxDeg - 8.2) < 0.15, `expected right max ~8.2°, got ${rightMaxDeg.toFixed(2)}°`);
    assert.ok(leftMaxDeg > rightMaxDeg, 'left inward reach must exceed right outward reach');
  });

  it('preserves exact world aim during conservation-law continuous soft recentering', () => {
    const ctrl = new FreeAimController();
    ctrl.feedMouseDelta(7.5 * DEG2RAD, 3.2 * DEG2RAD, 1 / 60);
    const initialBody = ctrl.consumeBodyDelta();
    const initBodyYaw = initialBody.yaw;
    const initBodyPitch = initialBody.pitch;
    const initialWorldYaw = initBodyYaw + ctrl.targetYaw;
    const initialWorldPitch = initBodyPitch + ctrl.targetPitch;

    const acc = stepSeconds(ctrl, 1.5, BASE_INPUT);
    const finalWorldYaw = initBodyYaw + acc.bodyYaw + ctrl.targetYaw;
    const finalWorldPitch = initBodyPitch + acc.bodyPitch + ctrl.targetPitch;

    assert.ok(Math.abs(finalWorldYaw - initialWorldYaw) < 1e-6, 'world yaw must remain invariant during recenter');
    assert.ok(Math.abs(finalWorldPitch - initialWorldPitch) < 1e-6, 'world pitch must remain invariant during recenter');
    assert.ok(Math.abs(ctrl.targetYaw) < 1.2 * DEG2RAD, 'freeAim targetYaw should have mostly recentered into torso');
  });

  it('damps recentering gently during slow micro-aim adjustments', () => {
    const idleCtrl = new FreeAimController();
    idleCtrl.feedMouseDelta(5 * DEG2RAD, 0, 1 / 60);
    idleCtrl.consumeBodyDelta();
    stepSeconds(idleCtrl, 0.35, BASE_INPUT);

    const microCtrl = new FreeAimController();
    microCtrl.feedMouseDelta(5 * DEG2RAD, 0, 1 / 60);
    microCtrl.consumeBodyDelta();
    let microIn = 0;
    for (let i = 0; i < 21; i++) {
      const tiny = 0.0012; // ~0.07 rad/s -> inside micro-aim band (0.025..0.42)
      microCtrl.feedMouseDelta(tiny, 0, 1 / 60);
      microIn += tiny;
      microCtrl.step(1 / 60, 1.0, BASE_INPUT);
      microCtrl.consumeBodyDelta();
    }
    void microIn;
    assert.ok(
      Math.abs(microCtrl.targetYaw) > Math.abs(idleCtrl.targetYaw),
      'micro-aim should damp soft recentering so it never fights steady tracking',
    );
  });

  it('bypasses cleanly on A/B toggle without jumping world aim', () => {
    const ctrl = new FreeAimController();
    ctrl.feedMouseDelta(6 * DEG2RAD, -2 * DEG2RAD, 1 / 60);
    const b0 = ctrl.consumeBodyDelta();
    const b0Yaw = b0.yaw;
    const b0Pitch = b0.pitch;
    const worldYawBefore = b0Yaw + ctrl.targetYaw;
    const worldPitchBefore = b0Pitch + ctrl.targetPitch;

    ctrl.setConfig({ enabled: false });
    const b1 = ctrl.consumeBodyDelta();
    const worldYawAfter = b0Yaw + b1.yaw + ctrl.targetYaw;
    const worldPitchAfter = b0Pitch + b1.pitch + ctrl.targetPitch;

    assert.equal(ctrl.targetYaw, 0);
    assert.equal(ctrl.targetPitch, 0);
    assert.ok(Math.abs(worldYawAfter - worldYawBefore) < 1e-6);
    assert.ok(Math.abs(worldPitchAfter - worldPitchBefore) < 1e-6);

    ctrl.feedMouseDelta(10 * DEG2RAD, 3 * DEG2RAD, 1 / 60);
    const b2 = ctrl.consumeBodyDelta();
    assert.ok(Math.abs(b2.yaw - 10 * DEG2RAD) < 1e-6);
    assert.ok(Math.abs(b2.pitch - 3 * DEG2RAD) < 1e-6);
  });

  it('exhibits ~3 kg weapon lag inertia and sweep-coupled wrist roll', () => {
    const ctrl = new FreeAimController();
    ctrl.feedMouseDelta(8 * DEG2RAD, 0, 1 / 60);
    ctrl.consumeBodyDelta();

    // Immediately after 1 frame, weapon lags behind targetYaw (inertial carry!)
    ctrl.step(1 / 60, 1.0, BASE_INPUT);
    assert.ok(ctrl.weaponYaw > 0, 'weapon must begin moving toward targetYaw');
    assert.ok(ctrl.weaponYaw < ctrl.targetYaw, 'weapon must lag behind targetYaw due to mass inertia');

    // Step a couple frames so swing velocity builds sweep roll
    for (let i = 0; i < 6; i++) {
      ctrl.step(1 / 60, 1.0, BASE_INPUT);
    }
    assert.ok(Math.abs(ctrl.sweepRoll) > 0.005, 'horizontal sweep must couple into subtle wrist roll/cant');
  });

  it('transitions smoothly into close-to-lens ADS (~0.20–0.28s) and shifts Ch.2 FOV offset gently', () => {
    const ctrl = new FreeAimController();
    const adsInput: FreeAimStepInput = { ...BASE_INPUT, wantAds: true };

    stepSeconds(ctrl, 0.25, adsInput);
    assert.ok(ctrl.adsFactor > 0.85, `expected ADS > 85% by 0.25s, got ${(ctrl.adsFactor * 100).toFixed(1)}%`);

    stepSeconds(ctrl, 0.45, adsInput);
    assert.ok(Math.abs(ctrl.adsFactor - 1.0) < 0.03, `expected ADS settled ~1.0, got ${ctrl.adsFactor.toFixed(3)}`);
    assert.ok(
      Math.abs(ctrl.adsFovOffsetDeg - DEFAULT_CH6_FREE_AIM_CONFIG.adsFovOffsetDeg) < 0.3,
      `expected FOV offset ~-9.0°, got ${ctrl.adsFovOffsetDeg.toFixed(2)}°`,
    );
  });

  it('slows ADS transition subtly under Ch.3 oxygen debt & stress', () => {
    const fresh = new FreeAimController();
    const tired = new FreeAimController();

    stepSeconds(fresh, 0.14, { ...BASE_INPUT, wantAds: true, baselineStress: 0, oxygenDebt: 0 });
    stepSeconds(tired, 0.14, { ...BASE_INPUT, wantAds: true, baselineStress: 0.9, oxygenDebt: 0.9 });

    assert.ok(tired.adsFactor < fresh.adsFactor, 'fatigued operator should raise sights slightly slower');
  });

  it('suppresses ADS cleanly during Reload, Press-Check, and Sprint', () => {
    for (const blocker of ['isReloading', 'isPressCheck', 'isSprinting'] as const) {
      const ctrl = new FreeAimController();
      stepSeconds(ctrl, 0.5, { ...BASE_INPUT, wantAds: true });
      assert.ok(ctrl.adsFactor > 0.95);

      stepSeconds(ctrl, 0.5, { ...BASE_INPUT, wantAds: true, [blocker]: true });
      assert.ok(ctrl.adsFactor < 0.08, `${blocker} must smoothly suppress ADS`);
    }
  });

  it('freezes cleanly while paused and conserves aim when shrinking into tight ADS ellipse', () => {
    const ctrl = new FreeAimController();
    ctrl.feedMouseDelta(8.5 * DEG2RAD, 4.0 * DEG2RAD, 1 / 60);
    const b0 = ctrl.consumeBodyDelta();
    const b0Yaw = b0.yaw;
    const b0Pitch = b0.pitch;
    const worldYawStart = b0Yaw + ctrl.targetYaw;
    const worldPitchStart = b0Pitch + ctrl.targetPitch;

    const snapYaw = ctrl.weaponYaw;
    const snapAds = ctrl.adsFactor;
    stepSeconds(ctrl, 0.5, { ...BASE_INPUT, wantAds: true, paused: true });
    assert.equal(ctrl.weaponYaw, snapYaw, 'paused solver must not advance weaponYaw');
    assert.equal(ctrl.adsFactor, snapAds, 'paused solver must not advance adsFactor');

    const acc = stepSeconds(ctrl, 0.6, { ...BASE_INPUT, wantAds: true, paused: false });
    const worldYawEnd = b0Yaw + acc.bodyYaw + ctrl.targetYaw;
    const worldPitchEnd = b0Pitch + acc.bodyPitch + ctrl.targetPitch;
    assert.ok(Math.abs(worldYawEnd - worldYawStart) < 1e-6, 'ADS ellipse shrink must conserve world yaw');
    assert.ok(Math.abs(worldPitchEnd - worldPitchStart) < 1e-6, 'ADS ellipse shrink must conserve world pitch');
    assert.ok(Math.abs(ctrl.targetYaw) <= 2.1 * DEG2RAD, 'targetYaw must tighten into ADS ellipse');
  });
});
