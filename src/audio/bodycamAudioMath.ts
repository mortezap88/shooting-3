import type { RecoilPresetId } from '../weapon/recoilSystem';

/**
 * Pure Chapter 13 Bodycam Microphone acoustics math:
 * asymmetric MEMS capsule saturation curve, Paul Kellet pink noise,
 * neutral semi-enclosed bay convolver IR, caliber acoustic profiles,
 * and dynamic AGC ducking/muffle curves. Zero DOM/Web Audio imports so `node:test`
 * validates every invariant deterministically.
 */

export const MAX_GUNSHOT_VOICES = 4;
export const MIC_WAVESHAPER_LENGTH = 2048;
export const MIC_EQ_HP_HZ = 68;
export const MIC_EQ_WARM_HZ = 290;
export const MIC_EQ_WARM_Q = 1.0;
export const MIC_EQ_WARM_DB = 2.5;
export const MIC_EQ_BITE_HZ = 3100;
export const MIC_EQ_BITE_Q = 1.2;
export const MIC_EQ_BITE_DB = 2.0;
export const MIC_EQ_LP_HZ = 10800;
export const WORLD_MUFFLE_OPEN_HZ = 11500;
export const PREAMP_BASE_GAIN = 0.0031622777; // -50 dBFS subtle MEMS self-noise floor

export interface Ch13MicConfig {
  bodycamDspEnabled: boolean;
  agcEnabled: boolean;
  noiseFloorEnabled: boolean;
  clipDrive: number; // 0.0 .. 2.0 (def 1.0)
  agcDuckDb: number; // 0 .. 20 dB (def 13)
  agcReleaseSec: number; // 0.2 .. 2.0 s (def 0.65)
  muffleCutoffHz: number; // 1500 .. 10000 Hz (def 3200)
  reverbTailWet: number; // 0.0 .. 1.5 (def 0.55)
  gunshotLevel: number; // 0.2 .. 1.5 (def 0.90)
  noiseFloorLevel: number; // 0.0 .. 2.0 (def 0.80)
}

export const DEFAULT_CH13_CONFIG: Ch13MicConfig = {
  bodycamDspEnabled: true,
  agcEnabled: true,
  noiseFloorEnabled: true,
  clipDrive: 1.0,
  agcDuckDb: 13,
  agcReleaseSec: 0.65,
  muffleCutoffHz: 3200,
  reverbTailWet: 0.55,
  gunshotLevel: 0.9,
  noiseFloorLevel: 0.8,
};

export interface Ch13Telemetry {
  agcGainDb: number;
  muffleCutoffHz: number;
  activeGunVoices: number;
  maxGunVoices: number;
  clipPeak: number;
}

export interface CaliberAcousticProfile {
  label: string;
  clipDriveMult: number;
  preClipGain: number;
  crackFreqHz: number;
  crackDecaySec: number;
  thumpStartHz: number;
  thumpEndHz: number;
  thumpDecaySec: number;
  thumpGain: number;
  snapFreqHz: number;
  snapQ: number;
  snapDecaySec: number;
  snapGain: number;
  boltSlamDelaySec: number;
  boltSlamFreqHz: number;
  boltSlamGain: number;
  boltReturnDelaySec: number;
  boltReturnFreqHz: number;
  boltReturnGain: number;
  tailStartHz: number;
  tailEndHz: number;
  tailDecaySec: number;
  tailGain: number;
  reverbSendGain: number;
  agcDuckMult: number;
  agcReleaseOverrideSec: number;
  muffleCutoffScale: number;
}

export const CALIBER_ACOUSTIC_PROFILES: Record<RecoilPresetId, CaliberAcousticProfile> = {
  mp5: {
    label: '9×19 MP5',
    clipDriveMult: 1.0,
    preClipGain: 1.15,
    crackFreqHz: 1450,
    crackDecaySec: 0.014,
    thumpStartHz: 185,
    thumpEndHz: 42,
    thumpDecaySec: 0.068,
    thumpGain: 0.95,
    snapFreqHz: 3900,
    snapQ: 1.45,
    snapDecaySec: 0.032,
    snapGain: 0.78,
    boltSlamDelaySec: 0.024,
    boltSlamFreqHz: 1750,
    boltSlamGain: 0.42,
    boltReturnDelaySec: 0.056,
    boltReturnFreqHz: 2550,
    boltReturnGain: 0.46,
    tailStartHz: 3400,
    tailEndHz: 340,
    tailDecaySec: 0.24,
    tailGain: 0.58,
    reverbSendGain: 0.5,
    agcDuckMult: 1.0,
    agcReleaseOverrideSec: 0.58,
    muffleCutoffScale: 1.08,
  },
  '556': {
    label: '5.56 Heavy',
    clipDriveMult: 1.3,
    preClipGain: 1.48,
    crackFreqHz: 1620,
    crackDecaySec: 0.015,
    thumpStartHz: 165,
    thumpEndHz: 38,
    thumpDecaySec: 0.074,
    thumpGain: 1.12,
    snapFreqHz: 4450,
    snapQ: 1.35,
    snapDecaySec: 0.036,
    snapGain: 0.94,
    boltSlamDelaySec: 0.025,
    boltSlamFreqHz: 1580,
    boltSlamGain: 0.36,
    boltReturnDelaySec: 0.058,
    boltReturnFreqHz: 2320,
    boltReturnGain: 0.38,
    tailStartHz: 3800,
    tailEndHz: 300,
    tailDecaySec: 0.32,
    tailGain: 0.72,
    reverbSendGain: 0.74,
    agcDuckMult: 1.18,
    agcReleaseOverrideSec: 0.85,
    muffleCutoffScale: 0.92,
  },
  '762': {
    label: '7.62 Violent',
    clipDriveMult: 1.6,
    preClipGain: 1.82,
    crackFreqHz: 1320,
    crackDecaySec: 0.017,
    thumpStartHz: 148,
    thumpEndHz: 32,
    thumpDecaySec: 0.088,
    thumpGain: 1.35,
    snapFreqHz: 3450,
    snapQ: 1.3,
    snapDecaySec: 0.042,
    snapGain: 1.05,
    boltSlamDelaySec: 0.026,
    boltSlamFreqHz: 1340,
    boltSlamGain: 0.4,
    boltReturnDelaySec: 0.06,
    boltReturnFreqHz: 2050,
    boltReturnGain: 0.42,
    tailStartHz: 4200,
    tailEndHz: 260,
    tailDecaySec: 0.42,
    tailGain: 0.88,
    reverbSendGain: 0.98,
    agcDuckMult: 1.38,
    agcReleaseOverrideSec: 1.2,
    muffleCutoffScale: 0.78,
  },
};

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Never allow 0 or NaN into Web Audio exponentialRampToValueAtTime(). */
export function safeExpTarget(v: number): number {
  if (!Number.isFinite(v) || v < 0.0001) return 0.0001;
  return v;
}

export function dbToLinear(db: number): number {
  return Math.pow(10, clamp(db, -60, 24) / 20);
}

export function linearToDb(linear: number): number {
  const safe = Math.max(0.001, Number.isFinite(linear) ? linear : 0.001);
  return clamp(20 * Math.log10(safe), -60, 12);
}

export function makeSeededAudioRng(seed: number): () => number {
  let s = (seed | 0) || 133713;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Asymmetric MEMS capsule WaveShaper curve:
 * positive pressure peaks bottom out harder than negative troughs.
 * Rebuild ONLY when clipDrive / bypass changes (never per shot!).
 */
export function buildAsymmetricClipCurve(
  clipDrive: number,
  enabled: boolean,
  length = MIC_WAVESHAPER_LENGTH,
): Float32Array {
  const n = Math.max(64, Math.floor(length));
  const curve = new Float32Array(n);
  if (!enabled) {
    for (let i = 0; i < n; i++) {
      curve[i] = (i * 2) / (n - 1) - 1;
    }
    return curve;
  }
  const drive = 1.0 + clamp(clipDrive, 0, 2.5) * 6.5;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    if (x >= 0) {
      curve[i] = Math.tanh(x * drive * 1.25) * 0.92;
    } else {
      curve[i] = Math.tanh(x * drive * 0.9) * 0.98;
    }
  }
  return curve;
}

export function generateWhiteNoiseData(length: number, seed = 1301): Float32Array {
  const n = Math.max(128, Math.floor(length));
  const out = new Float32Array(n);
  const rand = makeSeededAudioRng(seed);
  for (let i = 0; i < n; i++) {
    out[i] = rand() * 2 - 1;
  }
  return out;
}

/**
 * Paul Kellet 7-term pink noise generator, strictly normalized into [-0.85, +0.85].
 */
export function generatePinkNoiseData(length: number, seed = 1307): Float32Array {
  const n = Math.max(128, Math.floor(length));
  const out = new Float32Array(n);
  const rand = makeSeededAudioRng(seed);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let maxAbs = 1e-6;

  for (let i = 0; i < n; i++) {
    const white = rand() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    out[i] = pink;
    const a = Math.abs(pink);
    if (a > maxAbs) maxAbs = a;
  }

  const norm = 0.85 / maxAbs;
  for (let i = 0; i < n; i++) {
    out[i] *= norm;
  }
  return out;
}

/**
 * Generates stereo impulse response (~1.05s) for neutral semi-enclosed firing bay acoustics:
 * sparse early reflections across 8–65 ms + smooth exponentially decaying filtered noise tail.
 */
export function generateBayReverbIrChannels(
  sampleRate: number,
  durationSec = 1.05,
  seed = 1319,
): [Float32Array, Float32Array] {
  const sr = Math.max(8000, Math.floor(sampleRate));
  const len = Math.max(1024, Math.floor(sr * durationSec));
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  const rand = makeSeededAudioRng(seed);

  // Sparse early reflections strictly in 8–65 ms window
  const earlyTapsMs = [8.5, 13.2, 19.8, 27.4, 34.1, 43.6, 52.8, 63.5];

  for (let ch = 0; ch < 2; ch++) {
    const out = ch === 0 ? left : right;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const attack = 1 - Math.exp(-t * 140);
      const decay = Math.exp(-t * 5.6);
      const raw = (rand() * 2 - 1) * attack * decay;
      const alpha = Math.max(0.06, 0.52 - t * 0.38);
      lp += (raw - lp) * alpha;
      out[i] = lp * 0.58;
    }
    for (let k = 0; k < earlyTapsMs.length; k++) {
      const offsetMs = earlyTapsMs[k] + (ch === 1 ? 1.45 + (k % 2) * 0.8 : 0);
      const idx = Math.floor((offsetMs / 1000) * sr);
      if (idx >= 0 && idx < len - 2) {
        const polarity = (k + ch) % 2 === 0 ? 1 : -1;
        out[idx] += polarity * (0.48 / (1 + k * 0.42));
      }
    }
  }

  return [left, right];
}

export interface AgcDuckPlan {
  duckGain: number; // linear worldAgcGain floor (>= 0.0001)
  duckDbActual: number; // negative dB depth applied
  holdSec: number; // brief 55–110 ms hold
  releaseSec: number; // slow 0.50–1.30+ s release
  muffleHz: number; // dropped low-pass cutoff (Hz)
  muffleReleaseSec: number;
  reverbDuckGain: number; // light ~ -2 dB reverb tail duck
  preClipHeatGain: number; // 1.0 -> 1.32x during sustained AUTO fire
}

export function computeAgcDuckPlan(
  cfg: Ch13MicConfig,
  caliber: RecoilPresetId,
  burstHeat: number,
  isAuto: boolean,
): AgcDuckPlan {
  const prof = CALIBER_ACOUSTIC_PROFILES[caliber];
  const heat = clamp(Number.isFinite(burstHeat) ? burstHeat : 0, 0, 1);
  // Pre-clip scaling: 1.0 -> 1.32x during sustained AUTO bursts so bursts choke & thicken
  const preClipHeatGain = 1.0 + (isAuto ? 0.32 : 0.14) * heat;

  if (!cfg.bodycamDspEnabled || !cfg.agcEnabled) {
    return {
      duckGain: 1.0,
      duckDbActual: 0,
      holdSec: 0,
      releaseSec: 0.2,
      muffleHz: WORLD_MUFFLE_OPEN_HZ,
      muffleReleaseSec: 0.2,
      reverbDuckGain: 1.0,
      preClipHeatGain: cfg.bodycamDspEnabled ? preClipHeatGain : 1.0,
    };
  }

  const baseDuckDb = clamp(cfg.agcDuckDb, 0, 20);
  const effectiveDuckDb = clamp(baseDuckDb * prof.agcDuckMult * (0.92 + heat * 0.16), 0, 20);
  const duckGain = safeExpTarget(dbToLinear(-effectiveDuckDb));
  const holdSec = clamp(0.055 + heat * 0.04 + (caliber === '762' ? 0.025 : caliber === '556' ? 0.012 : 0), 0.055, 0.12);
  // Blend user's AGC Release slider around the 0.65 default with caliber natural profile
  const sliderRatio = clamp(cfg.agcReleaseSec, 0.2, 2.0) / 0.65;
  const releaseSec = clamp(prof.agcReleaseOverrideSec * sliderRatio * (0.95 + heat * 0.15), 0.2, 2.4);

  const muffleHz = clamp(cfg.muffleCutoffHz * prof.muffleCutoffScale * (1.0 - heat * 0.12), 1400, WORLD_MUFFLE_OPEN_HZ);
  const muffleReleaseSec = clamp(releaseSec * 0.92, 0.2, 2.2);
  const reverbDuckGain = effectiveDuckDb > 1 ? dbToLinear(-Math.min(2.2, effectiveDuckDb * 0.16)) : 1.0;

  return {
    duckGain,
    duckDbActual: -effectiveDuckDb,
    holdSec,
    releaseSec,
    muffleHz,
    muffleReleaseSec,
    reverbDuckGain,
    preClipHeatGain,
  };
}

export function computeNoiseFloorGain(cfg: Ch13MicConfig): number {
  if (!cfg.bodycamDspEnabled || !cfg.noiseFloorEnabled) return 0;
  return clamp(PREAMP_BASE_GAIN * clamp(cfg.noiseFloorLevel, 0, 2.0), 0, 0.02);
}

/**
 * Computes effective asymmetric clip drive scaling caliber preset onto user's slider.
 */
export function computeEffectiveClipDrive(baseDrive: number, caliber: RecoilPresetId): number {
  return clamp(baseDrive * CALIBER_ACOUSTIC_PROFILES[caliber].clipDriveMult, 0, 2.5);
}
