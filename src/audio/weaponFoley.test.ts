import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BRASS_MODE_BASE_HZ,
  CALIBER_BRASS_PITCH,
  DEFAULT_CH14_CONFIG,
  MAX_CASING_BOUNCE_COUNT,
  MAX_MAG_BOUNCE_COUNT,
  computeCasingBouncePlan,
  computeMagBouncePlan,
  computeMagCheckBrassSpec,
} from './weaponFoleyMath';
import { WeaponActionMachine } from '../weapon/ch5RigLogic';

describe('Chapter 14 weaponFoleyMath — non-musical brass tumble', () => {
  it('ignores jitter below 0.35 m/s, disabled toggle, and bounce index >= 3', () => {
    assert.equal(computeCasingBouncePlan(0.2, 0, 'mp5', DEFAULT_CH14_CONFIG), null);
    assert.equal(computeCasingBouncePlan(2.5, MAX_CASING_BOUNCE_COUNT, 'mp5', DEFAULT_CH14_CONFIG), null);
    assert.equal(computeCasingBouncePlan(2.5, 0, 'mp5', { ...DEFAULT_CH14_CONFIG, enabled: false }), null);
  });

  it('produces 4 inharmonic modes with ultra-dry 18-62 ms decay and rim double-tap only on bounce 0', () => {
    const fixedRng = () => 0.5;
    const b0 = computeCasingBouncePlan(2.6, 0, 'mp5', DEFAULT_CH14_CONFIG, fixedRng)!;
    const b1 = computeCasingBouncePlan(1.5, 1, 'mp5', DEFAULT_CH14_CONFIG, fixedRng)!;
    const b2 = computeCasingBouncePlan(0.8, 2, 'mp5', DEFAULT_CH14_CONFIG, fixedRng)!;

    assert.ok(b0 && b1 && b2);
    assert.equal(b0.modes.length, 4);
    for (const m of [...b0.modes, ...b1.modes, ...b2.modes]) {
      assert.ok(m.decaySec >= 0.018 && m.decaySec <= 0.062, `decay ${m.decaySec} out of [0.018, 0.062]`);
      assert.ok(m.freqHz > 1800 && m.freqHz < 12500);
    }

    // Dual-edge rim+mouth tap strictly on bounce 0 (4-11 ms)
    assert.ok(b0.rimTapDelaySec !== null && b0.rimTapDelaySec >= 0.004 && b0.rimTapDelaySec <= 0.011);
    assert.equal(b1.rimTapDelaySec, null);
    assert.equal(b2.rimTapDelaySec, null);

    // Gain decreases across bounces 0 -> 1 -> 2
    assert.ok(b0.modes[0].gain > b1.modes[0].gain);
    assert.ok(b1.modes[0].gain > b2.modes[0].gain);

    // Grit scratch stays 3-6 ms and 5.0-8.5 kHz
    assert.ok(b0.gritDecaySec >= 0.003 && b0.gritDecaySec <= 0.006);
    assert.ok(b0.gritFreqHz >= 5000 && b0.gritFreqHz <= 8500);
  });

  it('scales brass modal pitch by caliber (9x19 > 5.56 > 7.62)', () => {
    const rng = () => 0.5;
    const p9 = computeCasingBouncePlan(2.2, 0, 'mp5', DEFAULT_CH14_CONFIG, rng)!;
    const p556 = computeCasingBouncePlan(2.2, 0, '556', DEFAULT_CH14_CONFIG, rng)!;
    const p762 = computeCasingBouncePlan(2.2, 0, '762', DEFAULT_CH14_CONFIG, rng)!;

    assert.ok(p9.modes[0].freqHz > p556.modes[0].freqHz);
    assert.ok(p556.modes[0].freqHz > p762.modes[0].freqHz);
    assert.equal(CALIBER_BRASS_PITCH.mp5, 1.0);
    assert.equal(CALIBER_BRASS_PITCH['556'], 0.78);
    assert.equal(CALIBER_BRASS_PITCH['762'], 0.68);
    assert.deepEqual([...BRASS_MODE_BASE_HZ], [3950, 5620, 7480, 9650]);
  });
});

describe('Chapter 14 weaponFoleyMath — empty mag bounce & mag check', () => {
  it('enforces 0.45 m/s threshold, max 3 bounces, hollow modes, and follower rattle only on firm bounce 0', () => {
    assert.equal(computeMagBouncePlan(0.3, 0, DEFAULT_CH14_CONFIG), null);
    assert.equal(computeMagBouncePlan(2.2, MAX_MAG_BOUNCE_COUNT, DEFAULT_CH14_CONFIG), null);

    const rng = () => 0.5;
    const m0 = computeMagBouncePlan(2.2, 0, DEFAULT_CH14_CONFIG, rng)!;
    const mSoft = computeMagBouncePlan(0.8, 0, DEFAULT_CH14_CONFIG, rng)!;
    const m1 = computeMagBouncePlan(2.0, 1, DEFAULT_CH14_CONFIG, rng)!;

    assert.ok(m0.lowFreqHz >= 324 && m0.lowFreqHz <= 396);
    assert.ok(m0.highFreqHz >= 1062 && m0.highFreqHz <= 1298);
    assert.equal(m0.hasFollowerRattle, true);
    assert.equal(mSoft.hasFollowerRattle, false);
    assert.equal(m1.hasFollowerRattle, false);
    assert.ok(m0.lowGain > m1.lowGain);
  });

  it('distinguishes empty, low, and loaded mag witness checks', () => {
    const empty = computeMagCheckBrassSpec(0);
    const low = computeMagCheckBrassSpec(3);
    const full = computeMagCheckBrassSpec(30);
    assert.equal(empty.hasBrass, false);
    assert.equal(low.hasBrass, true);
    assert.equal(full.hasBrass, true);
    assert.ok(full.brassLevel > low.brassLevel);
  });
});

describe('Chapter 14 phase-synced reload events in WeaponActionMachine', () => {
  it('emits every tactical reload phase event exactly once even at 0.20x slow-mo', () => {
    const m = new WeaponActionMachine();
    m.startReload(15, 30, 0.8, 1.0); // stressed -> triggers fumble bump!
    const seen: string[] = [];
    const slowDt = (1 / 60) * 0.2;
    for (let i = 0; i < 800; i++) {
      const ev = m.step(slowDt, false);
      seen.push(...ev.foleyEvents);
      if (ev.actionComplete) break;
    }
    assert.deepEqual(seen, [
      'magRelease',
      'magStrip',
      'magInsertScrape',
      'magFumbleBump',
      'magLockClick',
      'magSeatTap',
    ]);
  });

  it('emits HK slap palm and bolt slam in exact order on empty reload and freezes while paused', () => {
    const m = new WeaponActionMachine();
    m.startReload(0, 30, 0.0, 1.0);
    const seen: string[] = [];
    for (let i = 0; i < 200; i++) {
      const ev = m.step(1 / 60, false);
      seen.push(...ev.foleyEvents);
      if (i === 50) {
        const pausedEv = m.step(0.5, true);
        assert.equal(pausedEv.foleyEvents.length, 0);
      }
      if (ev.actionComplete) break;
    }
    assert.deepEqual(seen, [
      'magRelease',
      'magInsertScrape',
      'magLockClick',
      'hkSlapPalm',
      'hkBoltSlam',
    ]);
  });

  it('emits press-check and mag-check phase events cleanly', () => {
    const m = new WeaponActionMachine();
    m.startPressCheck();
    const pressSeen: string[] = [];
    for (let i = 0; i < 120; i++) {
      const ev = m.step(1 / 60, false);
      pressSeen.push(...ev.foleyEvents);
      if (ev.actionComplete) break;
    }
    assert.deepEqual(pressSeen, ['pressPullBack', 'pressEaseForward']);

    m.startMagCheck();
    const magSeen: string[] = [];
    for (let i = 0; i < 120; i++) {
      const ev = m.step(1 / 60, false);
      magSeen.push(...ev.foleyEvents);
      if (ev.actionComplete) break;
    }
    assert.deepEqual(magSeen, ['magCheckTilt']);
  });
});
