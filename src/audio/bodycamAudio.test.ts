import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CALIBER_ACOUSTIC_PROFILES,
  DEFAULT_CH13_CONFIG,
  MIC_WAVESHAPER_LENGTH,
  PREAMP_BASE_GAIN,
  WORLD_MUFFLE_OPEN_HZ,
  buildAsymmetricClipCurve,
  computeAgcDuckPlan,
  computeNoiseFloorGain,
  generateBayReverbIrChannels,
  generatePinkNoiseData,
  generateWhiteNoiseData,
  safeExpTarget,
} from './bodycamAudioMath';

describe('Chapter 13 bodycamAudioMath — WaveShaper asymmetric saturation', () => {
  it('returns exact linear identity when bodycam DSP is bypassed (A/B compare)', () => {
    const curve = buildAsymmetricClipCurve(1.6, false, MIC_WAVESHAPER_LENGTH);
    assert.equal(curve.length, MIC_WAVESHAPER_LENGTH);
    assert.ok(Math.abs(curve[0] - -1) < 1e-5);
    assert.ok(Math.abs(curve[curve.length - 1] - 1) < 1e-5);
    const mid = Math.floor(curve.length / 2);
    assert.ok(Math.abs(curve[mid]) < 0.005);
  });

  it('clips positive peaks harder than negative troughs with MEMS asymmetry', () => {
    const curve = buildAsymmetricClipCurve(1.2, true, MIC_WAVESHAPER_LENGTH);
    const posMax = curve[curve.length - 1];
    const negMax = Math.abs(curve[0]);
    assert.ok(posMax > 0.85 && posMax <= 0.925);
    assert.ok(negMax > posMax, `expected negative ceiling (${negMax}) > positive ceiling (${posMax})`);
    assert.ok(negMax <= 0.985);
    // Check monotonic across entire curve
    for (let i = 1; i < curve.length; i++) {
      assert.ok(curve[i] >= curve[i - 1], `non-monotonic at index ${i}`);
    }
  });
});

describe('Chapter 13 bodycamAudioMath — noise buffers & bay convolver IR', () => {
  it('normalizes Paul Kellet pink noise strictly within [-0.85, +0.85] with finite samples', () => {
    const pink = generatePinkNoiseData(4096, 1307);
    let maxAbs = 0;
    for (let i = 0; i < pink.length; i++) {
      assert.ok(Number.isFinite(pink[i]));
      maxAbs = Math.max(maxAbs, Math.abs(pink[i]));
    }
    assert.ok(maxAbs > 0.8 && maxAbs <= 0.8501);
  });

  it('generates bounded white noise and decaying stereo bay reverb IR', () => {
    const white = generateWhiteNoiseData(2048, 1301);
    for (let i = 0; i < white.length; i++) {
      assert.ok(white[i] >= -1 && white[i] <= 1);
    }

    const [irL, irR] = generateBayReverbIrChannels(48000, 1.05, 1319);
    assert.equal(irL.length, Math.floor(48000 * 1.05));
    assert.equal(irR.length, irL.length);
    let earlyEnergy = 0;
    let lateEnergy = 0;
    for (let i = 0; i < 4800; i++) earlyEnergy += irL[i] * irL[i];
    for (let i = irL.length - 4800; i < irL.length; i++) lateEnergy += irL[i] * irL[i];
    assert.ok(earlyEnergy > lateEnergy * 100, 'reverb tail must decay strongly');
  });
});

describe('Chapter 13 bodycamAudioMath — AGC ducking, muffle, caliber profiles & safety', () => {
  it('scales clip drive, AGC release, and reverb send across mp5 < 556 < 762', () => {
    const mp5 = CALIBER_ACOUSTIC_PROFILES.mp5;
    const r556 = CALIBER_ACOUSTIC_PROFILES['556'];
    const r762 = CALIBER_ACOUSTIC_PROFILES['762'];
    assert.ok(mp5.clipDriveMult < r556.clipDriveMult && r556.clipDriveMult < r762.clipDriveMult);
    assert.ok(mp5.agcReleaseOverrideSec < r556.agcReleaseOverrideSec && r556.agcReleaseOverrideSec < r762.agcReleaseOverrideSec);
    assert.ok(mp5.reverbSendGain < r556.reverbSendGain && r556.reverbSendGain < r762.reverbSendGain);
  });

  it('computes deeper ducking, tighter muffle, and pre-clip heat boost during AUTO fire', () => {
    const cold = computeAgcDuckPlan(DEFAULT_CH13_CONFIG, 'mp5', 0.0, false);
    const hot762 = computeAgcDuckPlan(DEFAULT_CH13_CONFIG, '762', 1.0, true);
    assert.ok(cold.duckDbActual <= -10 && cold.duckDbActual >= -18);
    assert.ok(hot762.duckGain < cold.duckGain);
    assert.ok(hot762.muffleHz < cold.muffleHz);
    assert.ok(hot762.preClipHeatGain >= 1.31);
    assert.ok(cold.reverbDuckGain > cold.duckGain, 'reverb tail must duck much more lightly than world foley');
  });

  it('bypasses AGC & muffle cleanly when bodycam DSP or AGC toggle is OFF', () => {
    const off = computeAgcDuckPlan({ ...DEFAULT_CH13_CONFIG, agcEnabled: false }, '762', 1.0, true);
    assert.equal(off.duckGain, 1.0);
    assert.equal(off.muffleHz, WORLD_MUFFLE_OPEN_HZ);
    assert.equal(off.reverbDuckGain, 1.0);
  });

  it('never allows 0 or NaN into exponentialRampToValueAtTime targets', () => {
    assert.equal(safeExpTarget(0), 0.0001);
    assert.equal(safeExpTarget(-5), 0.0001);
    assert.equal(safeExpTarget(NaN), 0.0001);
    assert.equal(safeExpTarget(0.5), 0.5);
  });

  it('computes subtle preamp self-noise floor around -50 dBFS and zeroes when muted/disabled', () => {
    assert.equal(computeNoiseFloorGain({ ...DEFAULT_CH13_CONFIG, noiseFloorEnabled: false }), 0);
    assert.equal(computeNoiseFloorGain({ ...DEFAULT_CH13_CONFIG, bodycamDspEnabled: false }), 0);
    const on = computeNoiseFloorGain(DEFAULT_CH13_CONFIG);
    assert.ok(Math.abs(on - PREAMP_BASE_GAIN * 0.8) < 1e-6);
  });
});
