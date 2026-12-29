import type { RecoilPresetId } from '../weapon/recoilSystem';
import { clamp } from './bodycamAudioMath';

export interface Ch14FoleyConfig {
  enabled: boolean;
  brassTumbleLevel: number; // 0.0 - 2.0 (def 1.0)
  actionReloadLevel: number; // 0.0 - 2.0 (def 1.0)
  handlingRattleLevel: number; // 0.0 - 2.0 (def 0.85)
  brassPitchScale: number; // 0.6 - 1.4 (def 1.0)
}

export const DEFAULT_CH14_CONFIG: Ch14FoleyConfig = {
  enabled: true,
  brassTumbleLevel: 1.0,
  actionReloadLevel: 1.0,
  handlingRattleLevel: 0.85,
  brassPitchScale: 1.0,
};

export interface Ch14Telemetry {
  casingPings: number;
  maxCasingPings: number;
  magClatters: number;
  maxMagClatters: number;
  foleyVoices: number;
  maxFoleyVoices: number;
  droppedVoices: number;
}

export const MAX_CASING_PINGS = 4;
export const MAX_MAG_CLATTERS = 2;
export const MAX_FOLEY_VOICES = 6;

export const MAX_CASING_BOUNCE_COUNT = 3;
export const CASING_MIN_IMPACT_SPEED = 0.35;
export const CASING_BOUNCE_DEBOUNCE_S = 0.038;

export const MAX_MAG_BOUNCE_COUNT = 3;
export const MAG_MIN_IMPACT_SPEED = 0.45;
export const MAG_BOUNCE_DEBOUNCE_S = 0.09;

export const HANDLING_RATTLE_COOLDOWN_S = 0.26;

/** Non-harmonic 4-mode cylinder partial cluster inside Ch.13's audible MEMS Mic EQ window. */
export const BRASS_MODE_BASE_HZ: readonly [number, number, number, number] = [
  3950,
  5620,
  7480,
  9650,
];

export const CALIBER_BRASS_PITCH: Record<RecoilPresetId, number> = {
  mp5: 1.0,
  '556': 0.78,
  '762': 0.68,
};

export type WeaponFoleyPhaseEvent =
  | 'magRelease'
  | 'magStrip'
  | 'magInsertScrape'
  | 'magFumbleBump'
  | 'magLockClick'
  | 'magSeatTap'
  | 'hkSlapPalm'
  | 'hkBoltSlam'
  | 'boltLockback'
  | 'pressPullBack'
  | 'pressEaseForward'
  | 'magCheckTilt';

export interface BrassModeSpec {
  freqHz: number;
  gain: number;
  decaySec: number;
}

export interface CasingBouncePlan {
  modes: [BrassModeSpec, BrassModeSpec, BrassModeSpec, BrassModeSpec];
  gritFreqHz: number;
  gritDecaySec: number;
  gritGain: number;
  rimTapDelaySec: number | null;
  rimTapGain: number;
  rimTapPitchShift: number;
}

/**
 * Pure planner for non-musical brass casing tumble on concrete.
 * Uses an inharmonic 4-mode cylinder cluster, ultra-dry 18–62 ms decay,
 * high-passed grit scratch, and dual-edge rim+mouth micro-double-tap on bounce 0.
 */
export function computeCasingBouncePlan(
  impactSpeed: number,
  bounceIndex: number,
  caliber: RecoilPresetId,
  config: Ch14FoleyConfig,
  rand01: () => number = Math.random,
): CasingBouncePlan | null {
  if (!config.enabled) return null;
  if (!Number.isFinite(impactSpeed) || impactSpeed < CASING_MIN_IMPACT_SPEED) return null;
  if (bounceIndex < 0 || bounceIndex >= MAX_CASING_BOUNCE_COUNT) return null;

  const level = clamp(config.brassTumbleLevel, 0, 2);
  if (level <= 0.0001) return null;

  const speedNorm = clamp((impactSpeed - CASING_MIN_IMPACT_SPEED) / 3.4, 0.08, 1.0);
  // Gentle downward gain & decay scaling across bounces 0 -> 1 -> 2
  const bounceGainAtten = bounceIndex === 0 ? 1.0 : bounceIndex === 1 ? 0.62 : 0.34;
  const bounceDecayScale = bounceIndex === 0 ? 1.0 : bounceIndex === 1 ? 0.72 : 0.48;

  const jitter = 0.88 + clamp(rand01(), 0, 1) * 0.24; // 0.88..1.12
  const pitchScale =
    CALIBER_BRASS_PITCH[caliber] * clamp(config.brassPitchScale, 0.6, 1.4) * jitter;

  const baseWeights = [0.34, 0.27, 0.22, 0.14];
  const baseDecay = 0.036 + speedNorm * 0.022;

  const mkMode = (idx: 0 | 1 | 2 | 3): BrassModeSpec => {
    const partialVar = 0.96 + clamp(rand01(), 0, 1) * 0.08;
    const weightVar = 0.72 + clamp(rand01(), 0, 1) * 0.56;
    const freqHz = clamp(BRASS_MODE_BASE_HZ[idx] * pitchScale * partialVar, 1800, 12500);
    // Keep decay strictly ultra-dry within 18–62 ms (NO bell ring!)
    const modeDecay = clamp(
      baseDecay * bounceDecayScale * (1.0 - idx * 0.12) * (0.85 + clamp(rand01(), 0, 1) * 0.3),
      0.018,
      0.062,
    );
    const gain = baseWeights[idx] * weightVar * (0.045 + speedNorm * 0.085) * bounceGainAtten * level;
    return { freqHz, gain, decaySec: modeDecay };
  };

  const modes: [BrassModeSpec, BrassModeSpec, BrassModeSpec, BrassModeSpec] = [
    mkMode(0),
    mkMode(1),
    mkMode(2),
    mkMode(3),
  ];

  // Grit contact scratch: ultra-short 3–6 ms high-passed noise tick (5.0–8.5 kHz)
  const gritFreqHz = 5000 + clamp(rand01(), 0, 1) * 3500;
  const gritDecaySec = 0.003 + clamp(rand01(), 0, 1) * 0.003;
  const gritGain = (0.09 + speedNorm * 0.12) * bounceGainAtten * level;

  // Dual-edge "Rim + Mouth" micro-double-tap strictly on bounceIndex === 0 (4–11 ms later)
  const rimTapDelaySec = bounceIndex === 0 ? 0.004 + clamp(rand01(), 0, 1) * 0.007 : null;
  const rimTapGain = rimTapDelaySec !== null ? gritGain * (0.55 + clamp(rand01(), 0, 1) * 0.18) : 0;
  const rimTapPitchShift = 1.04 + clamp(rand01(), 0, 1) * 0.1;

  return {
    modes,
    gritFreqHz,
    gritDecaySec,
    gritGain,
    rimTapDelaySec,
    rimTapGain,
    rimTapPitchShift,
  };
}

export interface MagBouncePlan {
  lowFreqHz: number;
  lowQ: number;
  lowDecaySec: number;
  lowGain: number;
  highFreqHz: number;
  highQ: number;
  highDecaySec: number;
  highGain: number;
  slapFreqHz: number;
  slapDecaySec: number;
  slapGain: number;
  hasFollowerRattle: boolean;
  rattleFreqHz: number;
  rattleDecaySec: number;
  rattleGain: number;
}

/**
 * Pure planner for hollow curved steel/polymer empty magazine floor clatter (~200 g).
 */
export function computeMagBouncePlan(
  impactSpeed: number,
  bounceIndex: number,
  config: Ch14FoleyConfig,
  rand01: () => number = Math.random,
): MagBouncePlan | null {
  if (!config.enabled) return null;
  if (!Number.isFinite(impactSpeed) || impactSpeed < MAG_MIN_IMPACT_SPEED) return null;
  if (bounceIndex < 0 || bounceIndex >= MAX_MAG_BOUNCE_COUNT) return null;

  const level = clamp(config.actionReloadLevel, 0, 2);
  if (level <= 0.0001) return null;

  const speedNorm = clamp((impactSpeed - MAG_MIN_IMPACT_SPEED) / 3.2, 0.12, 1.0);
  const atten = bounceIndex === 0 ? 1.0 : bounceIndex === 1 ? 0.58 : 0.3;

  const jLow = 0.9 + clamp(rand01(), 0, 1) * 0.2; // ±10%
  const jHigh = 0.9 + clamp(rand01(), 0, 1) * 0.2; // ±10%

  const hasFollowerRattle = bounceIndex === 0 && impactSpeed > 1.2;

  return {
    lowFreqHz: 360 * jLow,
    lowQ: 4.5,
    lowDecaySec: 0.055 * (bounceIndex === 2 ? 0.72 : 1.0),
    lowGain: (0.16 + speedNorm * 0.24) * atten * level,
    highFreqHz: 1180 * jHigh,
    highQ: 5.0,
    highDecaySec: 0.042 * (bounceIndex === 2 ? 0.72 : 1.0),
    highGain: (0.11 + speedNorm * 0.17) * atten * level,
    slapFreqHz: 1600 + clamp(rand01(), 0, 1) * 2600,
    slapDecaySec: 0.012,
    slapGain: (0.14 + speedNorm * 0.18) * atten * level,
    hasFollowerRattle,
    rattleFreqHz: 2200 + clamp(rand01(), 0, 1) * 900,
    rattleDecaySec: 0.035 + clamp(rand01(), 0, 1) * 0.015,
    rattleGain: hasFollowerRattle ? (0.045 + speedNorm * 0.04) * level : 0,
  };
}

export interface MagCheckBrassSpec {
  hasBrass: boolean;
  brassLevel: number; // 0..1
  clinkFreqHz: number;
  plasticTickGain: number;
}

/** Scales mag witness check stacked-brass whisper by live magazine count. */
export function computeMagCheckBrassSpec(ammo: number): MagCheckBrassSpec {
  if (ammo <= 0) {
    return {
      hasBrass: false,
      brassLevel: 0,
      clinkFreqHz: 1450,
      plasticTickGain: 0.16,
    };
  }
  const isLow = ammo <= 5;
  return {
    hasBrass: true,
    brassLevel: isLow ? 0.48 : clamp(0.65 + (ammo / 30) * 0.35, 0.65, 1.0),
    clinkFreqHz: isLow ? 4650 : 4180,
    plasticTickGain: 0.11,
  };
}
