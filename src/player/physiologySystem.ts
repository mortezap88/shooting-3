export type PhysiologyPhaseLabel = 'Calm' | 'Tense' | 'Peak' | 'Holding' | 'Gasp';

export interface Ch3PhysiologyConfig {
  enabled: boolean;
  stressSensitivity: number; // 0..2, default 1.0
  breathHeaveScale: number; // 0..2, default 1.0
  tremorScale: number; // 0..2, default 1.0
  heartbeatPulseScale: number; // 0..2, default 1.0
  stressOpticsScale: number; // 0..2, default 1.0
  recoverySpeed: number; // 0.3..3.0, default 1.0
}

export const DEFAULT_CH3_PHYSIOLOGY_CONFIG: Ch3PhysiologyConfig = {
  enabled: true,
  stressSensitivity: 1.0,
  breathHeaveScale: 1.0,
  tremorScale: 1.0,
  heartbeatPulseScale: 1.0,
  stressOpticsScale: 1.0,
  recoverySpeed: 1.0,
};

export interface PhysiologyMotionOutput {
  // Chest-mount breath output (drives Ch.1 OrganicDriftNode when Ch.3 is ON -> single source of truth!)
  breathPosY: number;
  breathPosZ: number;
  breathRotX: number;
  breathRotZ: number;
  // Additive micro-motion applied strictly to Ch.1 ExternalHooksNode
  hookPosX: number;
  hookPosY: number;
  hookPosZ: number;
  hookRotX: number;
  hookRotY: number;
  hookRotZ: number;
  // Subtle neutral-dark optics coupling uniforms for Ch.2 (strictly NO red tint!)
  stressVignetteBoost: number;
  stressDesatBoost: number;
  stressContrastBoost: number;
  stressGrainBoost: number;
}

export interface PhysiologySnapshot {
  bpm: number;
  acuteSpike: number;
  baselineStress: number;
  oxygenDebt: number;
  breathRateBpm: number;
  breathPhase: number;
  breathValue: number;
  beatPulse: number;
  isHoldingBreath: boolean;
  holdBreathReserve: number;
  isGaspingRebound: boolean;
  phaseLabel: PhysiologyPhaseLabel;
  tremorMagnitude: number;
  // Exported normalized scalars for future weapon hands/recoil & audio chapters
  weaponTremorScale: number;
  gripSwayScale: number;
  recoilInstabilityFactor: number;
  reloadFumbleFactor: number;
}

const DEG2RAD = Math.PI / 180;
const LN2 = Math.LN2;

// Limits & physiological constants
const BPM_MIN = 62;
const BPM_MAX = 185;
const BPM_BASE = 66;
const BPM_ATTACK_TAU = 0.35; // rapid upward rise
const BPM_RELEASE_TAU = 6.5; // sluggish downward decay
const ACUTE_HALF_LIFE = 2.2;
const BASELINE_HALF_LIFE = 16.0;
const RECOVERY_HOLD_DURATION = 1.8; // sticky plateau above baselineStress > 0.65
const WHIP_COOLDOWN = 0.4; // 400 ms cooldown
const HOLD_COOLDOWN_AFTER_GASP = 1.8;
const GASP_REBOUND_DURATION = 1.1;

// Strict camera safety caps (radians & meters)
const MAX_TREMOR_PITCH = 0.22 * DEG2RAD;
const MAX_TREMOR_YAW = 0.22 * DEG2RAD;
const MAX_TREMOR_ROLL = 0.20 * DEG2RAD;
const MAX_TREMOR_TRANS = 0.0012; // 1.2 mm
const MAX_BEAT_PITCH = 0.26 * DEG2RAD;
const MAX_BEAT_ROLL = 0.14 * DEG2RAD;
const MAX_BEAT_TRANS = 0.0015; // 1.5 mm

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function safeFinite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function hash1D(n: number, seed: number): number {
  let x = (n * 374761393 + seed * 668265263) | 0;
  x = ((x ^ (x >> 13)) * 1274126177) | 0;
  x = x ^ (x >> 16);
  return (x & 0x7fffffff) / 0x3fffffff - 1;
}

function noise1D(t: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  const a = hash1D(i, seed);
  const b = hash1D(i + 1, seed);
  return a + (b - a) * u;
}

function diminishAdd(current: number, gain: number): number {
  const g = Math.max(0, safeFinite(gain, 0));
  return clamp(current + g * (1 - current), 0, 1);
}

/**
 * Computes the dual-peak S1 ("lub") + S2 ("dub") cardiac waveform for phase p in [0, 1).
 */
export function evaluateLubDubPulse(beatPhase: number, bpm: number): number {
  const p = beatPhase - Math.floor(beatPhase);
  const d1 = p - 0.08;
  const s1 = Math.exp(-(d1 * d1) / (2 * 0.042 * 0.042));
  const s2Center = lerp(0.26, 0.35, clamp((bpm - 65) / 115, 0, 1));
  const d2 = p - s2Center;
  const s2 = 0.62 * Math.exp(-(d2 * d2) / (2 * 0.038 * 0.038));
  return clamp(s1 + s2, 0, 1);
}

/**
 * Computes dynamic respiratory waveform fractions [inhale, hold, exhale, rest]
 * smoothly interpolated from calm (0) to peak exertion (1).
 */
export function getBreathPhaseFractions(exertion: number): [number, number, number, number] {
  const e = clamp(exertion, 0, 1);
  return [
    lerp(0.42, 0.26, e),
    lerp(0.10, 0.02, e),
    lerp(0.33, 0.52, e),
    lerp(0.15, 0.20, e),
  ];
}

/**
 * Evaluates a single breath cycle value [0, 1+] given phase [0, 1), exertion, and optional sigh flag.
 */
export function evaluateBreathWave(
  phase: number,
  exertion: number,
  isSighCycle = false,
): number {
  const p = phase - Math.floor(phase);
  if (isSighCycle) {
    // Physiological sigh: double-inhale crest (~0..0.46) -> long heavy exhale (~0.46..0.90) -> rest
    if (p < 0.28) return easeInOutQuad(p / 0.28) * 0.88;
    if (p < 0.36) return 0.88 - easeInOutQuad((p - 0.28) / 0.08) * 0.14;
    if (p < 0.46) return 0.74 + easeInOutQuad((p - 0.36) / 0.10) * 0.52; // tall 1.26 double-inhale peak
    if (p < 0.90) return 1.26 * (1 - easeInOutQuad((p - 0.46) / 0.44));
    return 0;
  }

  const [inhale, hold, exhale] = getBreathPhaseFractions(exertion);
  if (p < inhale) {
    return easeInOutQuad(p / Math.max(0.01, inhale));
  }
  if (p < inhale + hold) {
    return 1.0;
  }
  if (p < inhale + hold + exhale) {
    return 1.0 - easeInOutQuad((p - inhale - hold) / Math.max(0.01, exhale));
  }
  return 0.0;
}

/**
 * Chapter 3: Standalone zero-allocation Stress, Adrenaline & Physiology System.
 * Strictly decoupled from React state; freezes cleanly when paused.
 */
export class PhysiologySystem {
  public readonly config: Ch3PhysiologyConfig;

  // Dual-timescale state variables (all clamped [0, 1])
  public acuteSpike = 0;
  public baselineStress = 0;
  public oxygenDebt = 0;
  public bpm = BPM_BASE;

  private recoveryHoldTimer = 0;
  private prevBaselineStress = 0;
  private whipCooldown = 0;

  // Rapid-fire burst-pause rebound tracker
  private timeSinceLastShot = 99;
  private recentBurstCount = 0;
  private burstPauseRebound = 0;

  // Sub-second startle / concussion brace micro-flinch
  private flinchPos = 0;
  private flinchVel = 0;

  // Continuous respiratory state (single source of truth when Ch.3 enabled!)
  private breathPhase = 0;
  private breathRateBpm = 13.0;
  private smoothedExertion = 0;
  private cycleJitter = 0;
  private cycleIndex = 0;
  private isSighCycle = false;
  private sighPending = false;
  private sighCooldown = 0;
  private rawBreathValue = 0;
  private breathAmpSmoothed = 1.0;

  // Continuous cardiac state
  private beatPhase = 0;
  private beatPulse = 0;

  // Hold-breath & involuntary gasp rebound state
  private isHoldingBreath = false;
  private holdBreathReserve = 1.0; // normalized [0, 1]
  private gaspTimer = 0;
  private holdCooldown = 0;

  // Continuous tremor noise clock & distinct seeds
  private time = 0;
  private readonly seedFineP: number;
  private readonly seedFineY: number;
  private readonly seedFineR: number;
  private readonly seedFineT: number;
  private readonly seedFatigueP: number;
  private readonly seedFatigueY: number;
  private readonly seedBreathRoll: number;
  private readonly seedCycleJitter: number;

  // Zero-allocation output & snapshot buffers
  public readonly motion: PhysiologyMotionOutput = {
    breathPosY: 0,
    breathPosZ: 0,
    breathRotX: 0,
    breathRotZ: 0,
    hookPosX: 0,
    hookPosY: 0,
    hookPosZ: 0,
    hookRotX: 0,
    hookRotY: 0,
    hookRotZ: 0,
    stressVignetteBoost: 0,
    stressDesatBoost: 0,
    stressContrastBoost: 0,
    stressGrainBoost: 0,
  };

  private readonly _snapshot: PhysiologySnapshot = {
    bpm: BPM_BASE,
    acuteSpike: 0,
    baselineStress: 0,
    oxygenDebt: 0,
    breathRateBpm: 13.0,
    breathPhase: 0,
    breathValue: 0,
    beatPulse: 0,
    isHoldingBreath: false,
    holdBreathReserve: 1.0,
    isGaspingRebound: false,
    phaseLabel: 'Calm',
    tremorMagnitude: 0,
    weaponTremorScale: 0,
    gripSwayScale: 0,
    recoilInstabilityFactor: 0,
    reloadFumbleFactor: 0,
  };

  constructor(initialConfig: Partial<Ch3PhysiologyConfig> = {}, seed = 0x7b4e19) {
    this.config = { ...DEFAULT_CH3_PHYSIOLOGY_CONFIG, ...initialConfig };

    let rng = seed >>> 0;
    const nextSeed = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return (rng % 100000) + 31;
    };
    this.seedFineP = nextSeed();
    this.seedFineY = nextSeed();
    this.seedFineR = nextSeed();
    this.seedFineT = nextSeed();
    this.seedFatigueP = nextSeed();
    this.seedFatigueY = nextSeed();
    this.seedBreathRoll = nextSeed();
    this.seedCycleJitter = nextSeed();
  }

  public setConfig(partial: Partial<Ch3PhysiologyConfig>): void {
    Object.assign(this.config, partial);
    if (partial.enabled === false) {
      this.clearMotionOutputs();
      this.isHoldingBreath = false;
    }
  }

  public resetConfigDefaults(): void {
    Object.assign(this.config, DEFAULT_CH3_PHYSIOLOGY_CONFIG);
  }

  /** Resets all dynamic stress, cardiac, respiratory, and hold-breath state to calm rest (~66 BPM). */
  public reset(): void {
    this.acuteSpike = 0;
    this.baselineStress = 0;
    this.prevBaselineStress = 0;
    this.oxygenDebt = 0;
    this.bpm = BPM_BASE;
    this.recoveryHoldTimer = 0;
    this.whipCooldown = 0;
    this.timeSinceLastShot = 99;
    this.recentBurstCount = 0;
    this.burstPauseRebound = 0;
    this.flinchPos = 0;
    this.flinchVel = 0;
    this.breathPhase = 0;
    this.breathRateBpm = 13.0;
    this.smoothedExertion = 0;
    this.cycleJitter = 0;
    this.isSighCycle = false;
    this.sighPending = false;
    this.sighCooldown = 0;
    this.rawBreathValue = 0;
    this.breathAmpSmoothed = 1.0;
    this.beatPhase = 0;
    this.beatPulse = 0;
    this.isHoldingBreath = false;
    this.holdBreathReserve = 1.0;
    this.gaspTimer = 0;
    this.holdCooldown = 0;
    this.clearMotionOutputs();
    this.syncSnapshot(0);
  }

  private clearMotionOutputs(): void {
    this.motion.breathPosY = 0;
    this.motion.breathPosZ = 0;
    this.motion.breathRotX = 0;
    this.motion.breathRotZ = 0;
    this.motion.hookPosX = 0;
    this.motion.hookPosY = 0;
    this.motion.hookPosZ = 0;
    this.motion.hookRotX = 0;
    this.motion.hookRotY = 0;
    this.motion.hookRotZ = 0;
    this.motion.stressVignetteBoost = 0;
    this.motion.stressDesatBoost = 0;
    this.motion.stressContrastBoost = 0;
    this.motion.stressGrainBoost = 0;
  }

  // ---------------------------------------------------------------------------
  // Event-Driven Stress Triggers
  // ---------------------------------------------------------------------------

  private addShock(acuteGain: number, baselineGain = 0): void {
    if (!this.config.enabled) return;
    const sens = clamp(safeFinite(this.config.stressSensitivity, 1.0), 0, 2.0);
    const aGain = acuteGain * sens;
    const bGain = (baselineGain + aGain * 0.30) * sens; // ~30% shock energy spills into baseline!
    this.acuteSpike = diminishAdd(this.acuteSpike, aGain);
    this.baselineStress = diminishAdd(this.baselineStress, bGain);
    if (this.baselineStress > 0.65) {
      this.recoveryHoldTimer = RECOVERY_HOLD_DURATION;
    }
  }

  public onShotFired(isAuto: boolean): void {
    if (!this.config.enabled) return;
    const aGain = isAuto ? 0.095 : 0.14;
    const bGain = isAuto ? 0.032 : 0.045;
    // Direct specified values (avoid double-counting baseline spill beyond natural tuning)
    const sens = clamp(safeFinite(this.config.stressSensitivity, 1.0), 0, 2.0);
    this.acuteSpike = diminishAdd(this.acuteSpike, aGain * sens);
    this.baselineStress = diminishAdd(this.baselineStress, (bGain + aGain * 0.18) * sens);
    if (this.baselineStress > 0.65) {
      this.recoveryHoldTimer = RECOVERY_HOLD_DURATION;
    }

    // Track rapid-fire bursts for burst-pause tremor rebound
    if (this.timeSinceLastShot < 0.35) {
      this.recentBurstCount = Math.min(12, this.recentBurstCount + 1);
    } else {
      this.recentBurstCount = 1;
    }
    this.timeSinceLastShot = 0;

    // Sub-second startle / concussion brace micro-flinch (strongest out of calm!)
    const startleStrength = (1 - this.baselineStress * 0.5) * sens;
    this.flinchVel += 0.24 * startleStrength;
  }

  public onKill(distanceMeters: number): void {
    if (!this.config.enabled) return;
    const d = Math.max(0.5, safeFinite(distanceMeters, 18));
    const prox = clamp(1.0 - (d - 1.5) / 10.0, 0.2, 1.0);
    this.addShock(0.18 + prox * 0.28, 0.08 + prox * 0.16);
  }

  public onDryFire(): void {
    if (!this.config.enabled) return;
    this.addShock(0.16 + this.baselineStress * 0.12, 0.05);
  }

  public onReloadStart(): void {
    if (!this.config.enabled) return;
    this.addShock(0.04, 0.0);
  }

  /**
   * Subtle startle bump when camera angular acceleration crosses a snap whip threshold (400ms cooldown).
   */
  public onCameraWhipAccel(angAccelRadPerSec2: number): void {
    if (!this.config.enabled || this.whipCooldown > 0) return;
    const absAcc = Math.abs(safeFinite(angAccelRadPerSec2, 0));
    if (absAcc >= 16.0) {
      const intensity = clamp((absAcc - 16.0) / 28.0, 0, 1);
      this.addShock(lerp(0.06, 0.12, intensity), 0.0);
      this.whipCooldown = WHIP_COOLDOWN;
    }
  }

  /** Debug action helpers */
  public triggerStartleSpike(): void {
    if (!this.config.enabled) return;
    this.addShock(0.45, 0.08);
    this.flinchVel += 0.28;
  }

  public setMaxAdrenaline(): void {
    if (!this.config.enabled) return;
    this.acuteSpike = 0.85;
    this.baselineStress = 0.92;
    this.oxygenDebt = Math.max(this.oxygenDebt, 0.55);
    this.recoveryHoldTimer = RECOVERY_HOLD_DURATION;
    this.bpm = Math.max(this.bpm, 168);
  }

  public setExhausted(): void {
    if (!this.config.enabled) return;
    this.oxygenDebt = 0.95;
    this.baselineStress = Math.max(this.baselineStress, 0.45);
    this.bpm = Math.max(this.bpm, 152);
  }

  // ---------------------------------------------------------------------------
  // Fixed/Clamped Frame Update
  // ---------------------------------------------------------------------------

  public update(
    rawDt: number,
    timeScale: number,
    speedMps: number,
    isSprinting: boolean,
    wantHoldBreath: boolean,
    paused: boolean,
    leanStrain = 0,
  ): void {
    if (!this.config.enabled) {
      this.clearMotionOutputs();
      this.isHoldingBreath = false;
      this.syncSnapshot(0);
      return;
    }

    // Freeze physiology simulation clock strictly while paused!
    if (paused) {
      this.syncSnapshot(this._snapshot.tremorMagnitude);
      return;
    }

    const dt = clamp(safeFinite(rawDt, 0.016), 0, 0.05) * clamp(safeFinite(timeScale, 1.0), 0, 2.0);
    if (dt <= 0) return;

    this.time += dt;
    if (this.whipCooldown > 0) this.whipCooldown = Math.max(0, this.whipCooldown - dt);
    if (this.holdCooldown > 0) this.holdCooldown = Math.max(0, this.holdCooldown - dt);
    if (this.sighCooldown > 0) this.sighCooldown = Math.max(0, this.sighCooldown - dt);

    const rec = clamp(safeFinite(this.config.recoverySpeed, 1.0), 0.3, 3.0);

    // Burst-pause rebound: right after stopping >= 3 rapid shots, spike tremor briefly (~0.8 s)
    this.timeSinceLastShot += dt;
    if (this.recentBurstCount >= 3 && this.timeSinceLastShot >= 0.22 && this.timeSinceLastShot < 0.35) {
      this.burstPauseRebound = Math.max(this.burstPauseRebound, 0.25);
      this.recentBurstCount = 0;
    }
    this.burstPauseRebound *= Math.exp(-dt / 0.38);
    if (this.burstPauseRebound < 0.002) this.burstPauseRebound = 0;

    // 1. Acute spike exponential decay (half-life ~2.2 s)
    this.acuteSpike *= Math.exp((-LN2 / (ACUTE_HALF_LIFE / rec)) * dt);
    if (this.acuteSpike < 0.001) this.acuteSpike = 0;

    // 2. Baseline stress decay with sticky plateau hold above 0.65 (~1.8 s hold)
    if (this.recoveryHoldTimer > 0) {
      this.recoveryHoldTimer = Math.max(0, this.recoveryHoldTimer - dt);
    } else if (this.baselineStress > 0) {
      const rate = this.baselineStress > 0.65 ? 0.65 : 1.0;
      this.baselineStress *= Math.exp((-LN2 / (BASELINE_HALF_LIFE / (rec * rate))) * dt);
      if (this.baselineStress < 0.001) this.baselineStress = 0;
    }

    // Queue occasional physiological sigh when transitioning downward from > 0.5
    if (this.prevBaselineStress > 0.52 && this.baselineStress < this.prevBaselineStress && this.sighCooldown <= 0) {
      this.sighPending = true;
      this.sighCooldown = 14.0;
    }
    this.prevBaselineStress = this.baselineStress;

    // 3. Hold-breath & involuntary gasp rebound state machine
    const canHold = this.holdCooldown <= 0 && this.gaspTimer <= 0;
    if (wantHoldBreath && canHold && this.holdBreathReserve > 0.01) {
      this.isHoldingBreath = true;
    } else {
      if (this.isHoldingBreath) {
        this.isHoldingBreath = false;
        // Releasing after heavy drain (< 25% reserve) triggers gasp rebound!
        if (this.holdBreathReserve < 0.25) {
          this.gaspTimer = GASP_REBOUND_DURATION;
          this.holdCooldown = HOLD_COOLDOWN_AFTER_GASP;
        }
      }
    }

    if (this.isHoldingBreath) {
      const stressDrainFactor = clamp(this.baselineStress * 0.65 + this.oxygenDebt * 0.85, 0, 1);
      // Calm ~5.0 s hold window; stressed/exhausted ~1.65 s window
      const windowSec = lerp(5.0, 1.65, stressDrainFactor);
      this.holdBreathReserve = Math.max(0, this.holdBreathReserve - dt / windowSec);
      this.oxygenDebt = clamp(this.oxygenDebt + 0.09 * dt, 0, 1);
      if (this.holdBreathReserve <= 0) {
        this.isHoldingBreath = false;
        this.gaspTimer = GASP_REBOUND_DURATION;
        this.holdCooldown = HOLD_COOLDOWN_AFTER_GASP;
      }
    } else {
      const refillRate = this.gaspTimer > 0 ? 0.35 : lerp(0.42, 0.20, this.oxygenDebt) * rec;
      this.holdBreathReserve = Math.min(1.0, this.holdBreathReserve + refillRate * dt);
    }

    if (this.gaspTimer > 0) {
      this.gaspTimer = Math.max(0, this.gaspTimer - dt);
    }

    // 4. Aerobic oxygenDebt from continuous horizontal movement speed
    const spd = Math.max(0, safeFinite(speedMps, 0));
    if (spd > 4.6 || (isSprinting && spd > 2.5)) {
      // Sprinting builds noticeable oxygenDebt over ~4-8 s
      const sprintGain = isSprinting ? 0.14 : 0.09;
      this.oxygenDebt = diminishAdd(this.oxygenDebt, sprintGain * dt);
    } else if (spd > 0.6) {
      // Walking builds minimal debt slowly
      this.oxygenDebt = clamp(this.oxygenDebt + 0.012 * dt, 0, 1);
    } else if (!this.isHoldingBreath && safeFinite(leanStrain, 0) < 0.05) {
      // Standing still recovers (faster when calm, slower when panicked)
      const o2HalfLife = lerp(8.0, 12.0, this.baselineStress) / rec;
      this.oxygenDebt *= Math.exp((-LN2 / o2HalfLife) * dt);
      if (this.oxygenDebt < 0.001) this.oxygenDebt = 0;
    }

    // Chapter 4 corner-peek balance strain trickle (+0.025/s * |leanVal|)
    const lStrain = clamp(safeFinite(leanStrain, 0), 0, 1);
    if (lStrain > 0.02) {
      this.oxygenDebt = clamp(this.oxygenDebt + 0.025 * lStrain * dt, 0, 1);
    }

    // 5. Emergent heart rate (asymmetric fast attack 0.35 s, sluggish release 6.5 s)
    const targetBpm = clamp(
      BPM_BASE + this.baselineStress * 58 + this.acuteSpike * 32 + this.oxygenDebt * 42,
      BPM_MIN,
      BPM_MAX,
    );
    const bpmTau = targetBpm > this.bpm ? BPM_ATTACK_TAU : BPM_RELEASE_TAU / Math.sqrt(rec);
    this.bpm = clamp(this.bpm + (targetBpm - this.bpm) * (1 - Math.exp(-dt / bpmTau)), BPM_MIN, BPM_MAX);

    // 6. Real lub-dub cardiac phase progression
    this.beatPhase = (this.beatPhase + (this.bpm / 60) * dt) % 1.0;
    const rawPulse = evaluateLubDubPulse(this.beatPhase, this.bpm);
    const beatGate = smoothstep(76, 165, this.bpm);
    const holdBoost = this.isHoldingBreath ? 1.25 : 1.0;
    this.beatPulse = rawPulse * beatGate;

    // 7. Continuous dynamic respiratory cycle (NO hard phase resets!)
    const targetExertion = clamp(
      this.baselineStress * 0.75 + this.acuteSpike * 0.4 + this.oxygenDebt * 0.95,
      0,
      1,
    );
    this.smoothedExertion += (targetExertion - this.smoothedExertion) * (1 - Math.exp(-dt * 2.2));
    const targetBreathRate = lerp(13.0, 39.0, this.smoothedExertion);
    this.breathRateBpm += (targetBreathRate - this.breathRateBpm) * (1 - Math.exp(-dt * 2.6));

    const jitteredRateHz = (this.breathRateBpm / 60) * (1 + this.cycleJitter);
    this.breathPhase += jitteredRateHz * dt;
    if (this.breathPhase >= 1.0) {
      this.breathPhase -= 1.0;
      this.cycleIndex += 1;
      const jitterAmp = lerp(0.06, 0.14, this.smoothedExertion);
      this.cycleJitter = noise1D(this.cycleIndex * 1.91, this.seedCycleJitter) * jitterAmp;
      this.isSighCycle = this.sighPending;
      this.sighPending = false;
    }

    const wave = evaluateBreathWave(this.breathPhase, this.smoothedExertion, this.isSighCycle);
    // Smoothly damp respiratory heave to ~14% while holding breath; boost 1.45x on gasp rebound!
    const targetBreathAmp = this.isHoldingBreath ? 0.14 : this.gaspTimer > 0 ? 1.45 : 1.0;
    this.breathAmpSmoothed += (targetBreathAmp - this.breathAmpSmoothed) * (1 - Math.exp(-dt * 7.5));
    this.rawBreathValue = wave * this.breathAmpSmoothed;

    const bScale = clamp(safeFinite(this.config.breathHeaveScale, 1.0), 0, 2.0);
    const e = this.smoothedExertion;
    const bVal = this.rawBreathValue;
    this.motion.breathPosY = bVal * lerp(0.008, 0.028, e) * bScale;
    this.motion.breathPosZ = -bVal * lerp(0.005, 0.015, e) * bScale;
    this.motion.breathRotX = bVal * lerp(0.65, 2.2, e) * DEG2RAD * bScale;
    this.motion.breathRotZ =
      bVal *
      noise1D(this.time * 0.45, this.seedBreathRoll) *
      lerp(0.25, 0.9, e) *
      DEG2RAD *
      bScale;

    // 8. Sub-second startle / concussion brace micro-flinch spring (~0.14 s)
    const flinchAcc = -this.flinchPos * 420 - this.flinchVel * 32;
    this.flinchVel += flinchAcc * dt;
    this.flinchPos = clamp(this.flinchPos + this.flinchVel * dt, -0.02, 0.045);

    // 9. Neuromuscular tremor (seeded 1D smooth Hermite noise, strictly capped!)
    const tScale = clamp(safeFinite(this.config.tremorScale, 1.0), 0, 2.0);
    const gaspTremor = this.gaspTimer > 0 ? 0.35 * (this.gaspTimer / GASP_REBOUND_DURATION) : 0;
    const fineDrive = clamp(
      this.baselineStress * 0.65 + this.acuteSpike * 0.7 + this.burstPauseRebound + gaspTremor,
      0,
      1.35,
    );
    const fatigueBase = clamp(this.oxygenDebt * 0.8 + this.baselineStress * 0.35, 0, 1);
    // Holding breath tightens slow grip drift (~40% remaining)
    const fatigueDrive = fatigueBase * (this.isHoldingBreath ? 0.40 : 1.0);

    const fineP = noise1D(this.time * 6.4, this.seedFineP);
    const fineY = noise1D(this.time * 5.8, this.seedFineY);
    const fineR = noise1D(this.time * 7.2, this.seedFineR);
    const fineT = noise1D(this.time * 6.7, this.seedFineT);
    const fatP = noise1D(this.time * 1.15, this.seedFatigueP);
    const fatY = noise1D(this.time * 0.88, this.seedFatigueY);

    const tremPitch = clamp(
      (fineP * fineDrive * 0.14 + fatP * fatigueDrive * 0.11) * DEG2RAD * tScale,
      -MAX_TREMOR_PITCH,
      MAX_TREMOR_PITCH,
    );
    const tremYaw = clamp(
      (fineY * fineDrive * 0.13 + fatY * fatigueDrive * 0.11) * DEG2RAD * tScale,
      -MAX_TREMOR_YAW,
      MAX_TREMOR_YAW,
    );
    const tremRoll = clamp(
      (fineR * fineDrive * 0.16) * DEG2RAD * tScale,
      -MAX_TREMOR_ROLL,
      MAX_TREMOR_ROLL,
    );
    const tremTrans = clamp(fineT * fineDrive * MAX_TREMOR_TRANS * tScale, -MAX_TREMOR_TRANS, MAX_TREMOR_TRANS);

    // 10. Heartbeat lub-dub micro-kick on ExternalHooksNode
    const hScale = clamp(safeFinite(this.config.heartbeatPulseScale, 1.0), 0, 2.0);
    const bp = this.beatPulse * holdBoost * hScale;
    const beatPitch = clamp(bp * MAX_BEAT_PITCH, 0, MAX_BEAT_PITCH * 1.25);
    const beatRoll = clamp(bp * 0.55 * MAX_BEAT_ROLL, 0, MAX_BEAT_ROLL * 1.25);
    const beatTrans = clamp(bp * MAX_BEAT_TRANS, 0, MAX_BEAT_TRANS * 1.25);

    this.motion.hookPosX = tremTrans * 0.7;
    this.motion.hookPosY = tremTrans + beatTrans - this.flinchPos * 0.18;
    this.motion.hookPosZ = beatTrans * 0.7 + this.flinchPos * 0.14;
    // Downward startle hunch (-X pitch) during concussion flinch
    this.motion.hookRotX = tremPitch + beatPitch - this.flinchPos * 0.9;
    this.motion.hookRotY = tremYaw;
    this.motion.hookRotZ = tremRoll + beatRoll;

    // 11. Subtle Chapter 2 neutral-dark optics coupling (strictly NO red blood border!)
    const optScale = clamp(safeFinite(this.config.stressOpticsScale, 1.0), 0, 2.0);
    const stressOpt = clamp(this.baselineStress * 0.72 + this.acuteSpike * 0.45 + this.oxygenDebt * 0.25, 0, 1);
    this.motion.stressVignetteBoost = clamp((stressOpt * 0.21 + this.beatPulse * 0.05) * optScale, 0, 0.30);
    this.motion.stressDesatBoost = clamp(stressOpt * 0.18 * optScale, 0, 0.26);
    this.motion.stressContrastBoost = clamp(stressOpt * 0.08 * optScale, 0, 0.12);
    this.motion.stressGrainBoost = clamp((stressOpt * 0.18 + this.beatPulse * 0.12) * optScale, 0, 0.36);

    const tremorMag = clamp(Math.hypot(fineDrive * 0.55, fatigueDrive * 0.45), 0, 1);
    this.syncSnapshot(tremorMag);
  }

  private syncSnapshot(tremorMag: number): void {
    const label: PhysiologyPhaseLabel = this.gaspTimer > 0
      ? 'Gasp'
      : this.isHoldingBreath
        ? 'Holding'
        : this.baselineStress > 0.68 || this.bpm >= 145
          ? 'Peak'
          : this.baselineStress > 0.28 || this.acuteSpike > 0.22 || this.oxygenDebt > 0.32
            ? 'Tense'
            : 'Calm';

    const s = this._snapshot;
    s.bpm = this.bpm;
    s.acuteSpike = this.acuteSpike;
    s.baselineStress = this.baselineStress;
    s.oxygenDebt = this.oxygenDebt;
    s.breathRateBpm = this.breathRateBpm;
    s.breathPhase = this.breathPhase;
    s.breathValue = this.rawBreathValue;
    s.beatPulse = this.beatPulse;
    s.isHoldingBreath = this.isHoldingBreath;
    s.holdBreathReserve = this.holdBreathReserve;
    s.isGaspingRebound = this.gaspTimer > 0;
    s.phaseLabel = label;
    s.tremorMagnitude = tremorMag;
    s.weaponTremorScale = clamp(this.baselineStress * 0.7 + this.acuteSpike * 0.6 + this.burstPauseRebound, 0, 1);
    s.gripSwayScale = clamp(this.oxygenDebt * 0.85 + this.baselineStress * 0.35, 0, 1) * (this.isHoldingBreath ? 0.4 : 1.0);
    s.recoilInstabilityFactor = clamp(this.baselineStress * 0.55 + this.oxygenDebt * 0.5 + this.acuteSpike * 0.3, 0, 1);
    s.reloadFumbleFactor = clamp(this.baselineStress * 0.65 + this.acuteSpike * 0.55, 0, 1);
  }

  public getSnapshot(): PhysiologySnapshot {
    return this._snapshot;
  }
}
