import type { RecoilPresetId } from '../weapon/recoilSystem';
import type { BodycamAudioBus } from './bodycamAudio';
import { clamp, safeExpTarget } from './bodycamAudioMath';
import {
  DEFAULT_CH14_CONFIG,
  HANDLING_RATTLE_COOLDOWN_S,
  MAX_CASING_PINGS,
  MAX_FOLEY_VOICES,
  MAX_MAG_CLATTERS,
  computeCasingBouncePlan,
  computeMagBouncePlan,
  computeMagCheckBrassSpec,
  type Ch14FoleyConfig,
  type Ch14Telemetry,
  type WeaponFoleyPhaseEvent,
} from './weaponFoleyMath';

type VoicePoolKind = 'casing' | 'mag' | 'action';

interface ActiveFoleyVoice {
  pool: VoicePoolKind;
  outGain: GainNode;
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  remaining: number;
  cleaned: boolean;
}

/**
 * Chapter 14 Standalone Mechanical Weapon Foley & Brass Realism Engine.
 * Reuses Chapter 13's single shared white/pink noise buffers and routes ALL output
 * strictly into `bus.worldFoleyBus` (zero external audio files, zero new ConvolverNodes,
 * zero setTimeout scheduling, strict voice caps + safe >= 0.0001 ramps).
 */
export class WeaponFoleyEngine {
  private readonly bus: BodycamAudioBus;
  private config: Ch14FoleyConfig = { ...DEFAULT_CH14_CONFIG };

  private readonly casingVoices: ActiveFoleyVoice[] = [];
  private readonly magVoices: ActiveFoleyVoice[] = [];
  private readonly actionVoices: ActiveFoleyVoice[] = [];
  private readonly evictingVoices: ActiveFoleyVoice[] = [];

  private droppedVoices = 0;
  private lastRattleTimeSec = -10;
  private createdNodes = 0;
  private disconnectedNodes = 0;

  constructor(bus: BodycamAudioBus) {
    this.bus = bus;
  }

  public getConfig(): Ch14FoleyConfig {
    return { ...this.config };
  }

  public setConfig(partial: Partial<Ch14FoleyConfig>): void {
    this.config = { ...this.config, ...partial };
    if (!this.config.enabled) {
      this.cancelActiveActionFoley();
    }
  }

  public resetConfig(): Ch14FoleyConfig {
    this.config = { ...DEFAULT_CH14_CONFIG };
    return { ...this.config };
  }

  private getReady(
    allowUnlock = false,
  ): {
    ctx: AudioContext;
    foleyBus: GainNode;
    white: AudioBuffer;
    pink: AudioBuffer;
  } | null {
    if (!this.config.enabled) return null;
    if (allowUnlock) {
      this.bus.unlock();
    }
    const ctx = this.bus.getContext();
    if (!ctx || ctx.state !== 'running') return null;
    const foleyBus = this.bus.worldFoleyBus;
    const white = this.bus.whiteNoiseBuffer;
    const pink = this.bus.pinkNoiseBuffer;
    if (!foleyBus || !white || !pink) return null;
    return { ctx, foleyBus, white, pink };
  }

  private getPoolList(pool: VoicePoolKind): ActiveFoleyVoice[] {
    return pool === 'casing' ? this.casingVoices : pool === 'mag' ? this.magVoices : this.actionVoices;
  }

  private getPoolCap(pool: VoicePoolKind): number {
    return pool === 'casing' ? MAX_CASING_PINGS : pool === 'mag' ? MAX_MAG_CLATTERS : MAX_FOLEY_VOICES;
  }

  private evictVoice(voice: ActiveFoleyVoice, now: number, countAsDropped: boolean): void {
    if (voice.cleaned) return;
    const list = this.getPoolList(voice.pool);
    const idx = list.indexOf(voice);
    if (idx >= 0) list.splice(idx, 1);
    if (!this.evictingVoices.includes(voice)) {
      this.evictingVoices.push(voice);
    }
    if (countAsDropped) {
      this.droppedVoices += 1;
    }
    try {
      const g = voice.outGain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(safeExpTarget(g.value), now);
      g.linearRampToValueAtTime(0.0001, now + 0.006);
      const stopAt = now + 0.008;
      for (let i = 0; i < voice.sources.length; i++) {
        try {
          voice.sources[i].stop(stopAt);
        } catch {
          // Source may already be stopped
        }
      }
    } catch {
      this.cleanupVoice(voice);
    }
  }

  private cleanupVoice(voice: ActiveFoleyVoice): void {
    if (voice.cleaned) return;
    voice.cleaned = true;
    const list = this.getPoolList(voice.pool);
    const idx = list.indexOf(voice);
    if (idx >= 0) list.splice(idx, 1);
    const eIdx = this.evictingVoices.indexOf(voice);
    if (eIdx >= 0) this.evictingVoices.splice(eIdx, 1);
    try {
      voice.outGain.disconnect();
    } catch {
      // Ignore
    }
    for (let i = 0; i < voice.nodes.length; i++) {
      try {
        voice.nodes[i].disconnect();
        this.disconnectedNodes += 1;
      } catch {
        // Ignore
      }
    }
    voice.nodes.length = 0;
    voice.sources.length = 0;
  }

  private createVoice(ctx: AudioContext, foleyBus: GainNode, pool: VoicePoolKind, startTime: number): ActiveFoleyVoice {
    const list = this.getPoolList(pool);
    const cap = this.getPoolCap(pool);
    while (list.length >= cap) {
      this.evictVoice(list[0], Math.max(ctx.currentTime, startTime), true);
    }

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(1.0, startTime);
    outGain.connect(foleyBus);

    const voice: ActiveFoleyVoice = {
      pool,
      outGain,
      sources: [],
      nodes: [outGain],
      remaining: 0,
      cleaned: false,
    };
    list.push(voice);
    return voice;
  }

  private trackSource(
    voice: ActiveFoleyVoice,
    src: AudioScheduledSourceNode,
    ephemeral: AudioNode[],
  ): void {
    voice.sources.push(src);
    voice.nodes.push(src);
    for (let i = 0; i < ephemeral.length; i++) {
      voice.nodes.push(ephemeral[i]);
    }
    this.createdNodes += 1 + ephemeral.length;
    voice.remaining += 1;

    src.onended = () => {
      voice.remaining = Math.max(0, voice.remaining - 1);
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
      for (let i = 0; i < ephemeral.length; i++) {
        try {
          ephemeral[i].disconnect();
        } catch {
          // Ignore
        }
      }
      if (voice.remaining <= 0) {
        this.cleanupVoice(voice);
      }
    };
  }

  /** Immediately fades & stops pending mechanical action voices (cancel V/M, Pause, Reset). */
  public cancelActiveActionFoley(): void {
    const ctx = this.bus.getContext();
    const now = ctx ? ctx.currentTime : 0;
    while (this.actionVoices.length > 0) {
      if (ctx && ctx.state === 'running') {
        this.evictVoice(this.actionVoices[0], now, false);
      } else {
        this.cleanupVoice(this.actionVoices[0]);
      }
    }
  }

  /** Helper: filtered noise burst connected into a voice's outGain. */
  private addNoiseBurst(
    ctx: AudioContext,
    voice: ActiveFoleyVoice,
    buffer: AudioBuffer,
    t0: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number | null,
    q: number,
    peakGain: number,
    attackSec: number,
    decaySec: number,
    playbackRate = 1.0,
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = playbackRate;

    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.Q.value = q;
    flt.frequency.setValueAtTime(safeExpTarget(freqStart), t0);
    if (freqEnd !== null && Math.abs(freqEnd - freqStart) > 1) {
      flt.frequency.exponentialRampToValueAtTime(safeExpTarget(freqEnd), t0 + decaySec);
    }

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), t0 + attackSec);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attackSec + decaySec);

    src.connect(flt);
    flt.connect(g);
    g.connect(voice.outGain);

    this.trackSource(voice, src, [flt, g]);
    const dur = attackSec + decaySec + 0.012;
    src.start(t0, Math.random() * 1.1, dur);
  }

  /** Helper: short damped oscillator partial connected into a voice's outGain. */
  private addDampedTone(
    ctx: AudioContext,
    voice: ActiveFoleyVoice,
    t0: number,
    type: OscillatorType,
    freqStart: number,
    freqEnd: number | null,
    peakGain: number,
    attackSec: number,
    decaySec: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(safeExpTarget(freqStart), t0);
    if (freqEnd !== null && Math.abs(freqEnd - freqStart) > 1) {
      osc.frequency.exponentialRampToValueAtTime(safeExpTarget(freqEnd), t0 + decaySec);
    }

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), t0 + attackSec);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attackSec + decaySec);

    osc.connect(g);
    g.connect(voice.outGain);

    this.trackSource(voice, osc, [g]);
    osc.start(t0);
    osc.stop(t0 + attackSec + decaySec + 0.01);
  }

  /**
   * Non-musical 4-mode cylinder brass casing tumble on concrete (18–62 ms ultra-dry decay,
   * grit scratch, and dual-edge rim+mouth micro-double-tap on bounce 0).
   */
  public playCasingBounce(
    impactSpeed: number,
    bounceIndex = 0,
    caliber: RecoilPresetId = 'mp5',
    startOffsetSec = 0,
    allowUnlock = false,
  ): void {
    const r = this.getReady(allowUnlock);
    if (!r) return;
    const plan = computeCasingBouncePlan(impactSpeed, bounceIndex, caliber, this.config);
    if (!plan) return;

    const { ctx, foleyBus, white } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    const voice = this.createVoice(ctx, foleyBus, 'casing', t0);

    // 4-mode inharmonic cylinder cluster
    for (let i = 0; i < plan.modes.length; i++) {
      const m = plan.modes[i];
      this.addDampedTone(ctx, voice, t0, 'sine', m.freqHz, null, m.gain, 0.0008, m.decaySec);
    }

    // Ultra-short 3–6 ms high-passed grit scratch
    this.addNoiseBurst(
      ctx,
      voice,
      white,
      t0,
      'highpass',
      plan.gritFreqHz,
      null,
      0.9,
      plan.gritGain,
      0.0005,
      plan.gritDecaySec,
    );

    // Dual-edge "Rim + Mouth" micro-double-tap strictly on bounceIndex === 0 (4–11 ms later)
    if (plan.rimTapDelaySec !== null) {
      const tRim = t0 + plan.rimTapDelaySec;
      this.addNoiseBurst(
        ctx,
        voice,
        white,
        tRim,
        'bandpass',
        clamp(plan.gritFreqHz * plan.rimTapPitchShift, 3800, 11500),
        null,
        2.2,
        plan.rimTapGain,
        0.0005,
        plan.gritDecaySec * 1.1,
      );
      this.addDampedTone(
        ctx,
        voice,
        tRim,
        'sine',
        clamp(plan.modes[0].freqHz * plan.rimTapPitchShift, 2200, 12000),
        null,
        plan.modes[0].gain * 0.42,
        0.0006,
        Math.max(0.014, plan.modes[0].decaySec * 0.55),
      );
    }
  }

  /**
   * Dropped empty steel/polymer magazine floor clatter (~200 g hollow curved shell + follower rattle).
   */
  public playMagBounce(
    impactSpeed: number,
    bounceIndex = 0,
    startOffsetSec = 0,
    allowUnlock = false,
  ): void {
    const r = this.getReady(allowUnlock);
    if (!r) return;
    const plan = computeMagBouncePlan(impactSpeed, bounceIndex, this.config);
    if (!plan) return;

    const { ctx, foleyBus, white } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    const voice = this.createVoice(ctx, foleyBus, 'mag', t0);

    // Low hollow body mode (~360 Hz, Q 4.5, ~55 ms)
    this.addNoiseBurst(
      ctx,
      voice,
      white,
      t0,
      'bandpass',
      plan.lowFreqHz,
      null,
      plan.lowQ,
      plan.lowGain,
      0.0018,
      plan.lowDecaySec,
    );
    // Upper body mode (~1180 Hz, Q 5.0, ~42 ms)
    this.addNoiseBurst(
      ctx,
      voice,
      white,
      t0,
      'bandpass',
      plan.highFreqHz,
      null,
      plan.highQ,
      plan.highGain,
      0.0012,
      plan.highDecaySec,
    );
    // Hard polymer/steel slap attack (12 ms)
    this.addNoiseBurst(
      ctx,
      voice,
      white,
      t0,
      'bandpass',
      plan.slapFreqHz,
      null,
      1.6,
      plan.slapGain,
      0.0008,
      plan.slapDecaySec,
    );

    // Faint follower spring rattle on first firm hit
    if (plan.hasFollowerRattle) {
      this.addDampedTone(
        ctx,
        voice,
        t0 + 0.008,
        'triangle',
        plan.rattleFreqHz,
        plan.rattleFreqHz * 0.88,
        plan.rattleGain,
        0.002,
        plan.rattleDecaySec,
      );
      this.addNoiseBurst(
        ctx,
        voice,
        white,
        t0 + 0.012,
        'bandpass',
        plan.rattleFreqHz * 1.12,
        null,
        7.5,
        plan.rattleGain * 0.9,
        0.0015,
        plan.rattleDecaySec * 0.9,
      );
    }
  }

  /**
   * Animation-synced discrete weapon action & reload foley (driven strictly by Ch.5 phase crossings!).
   */
  public onReloadEvent(
    ev: WeaponFoleyPhaseEvent,
    opts?: { ammo?: number; startOffsetSec?: number; allowUnlock?: boolean },
  ): void {
    const startOffsetSec = opts?.startOffsetSec ?? 0;
    if (ev === 'pressPullBack' || ev === 'pressEaseForward') {
      this.playPressCheckEvent(ev, startOffsetSec, opts?.allowUnlock ?? false);
      return;
    }
    if (ev === 'magCheckTilt') {
      this.playMagCheckEvent(opts?.ammo ?? 0, startOffsetSec, opts?.allowUnlock ?? false);
      return;
    }

    const r = this.getReady(opts?.allowUnlock ?? false);
    if (!r) return;
    const lvl = clamp(this.config.actionReloadLevel, 0, 2);
    if (lvl <= 0.0001) return;

    const { ctx, foleyBus, white, pink } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    const p = 0.95 + Math.random() * 0.1;
    const voice = this.createVoice(ctx, foleyBus, 'action', t0);

    switch (ev) {
      case 'magRelease': {
        // Crisp metallic spring latch snick (1.8–3.8 kHz, 18 ms) + faint click
        this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 2650 * p, 3400 * p, 4.8, 0.24 * lvl, 0.001, 0.018);
        this.addNoiseBurst(ctx, voice, white, t0 + 0.01, 'bandpass', 1850 * p, null, 6.2, 0.12 * lvl, 0.0008, 0.012);
        break;
      }
      case 'magStrip': {
        // Downward polymer/steel friction scrape (1600 -> 680 Hz, ~110 ms) + subtle glove brush
        this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 1600 * p, 680 * p, 2.8, 0.14 * lvl, 0.012, 0.11);
        this.addNoiseBurst(ctx, voice, pink, t0 + 0.008, 'bandpass', 520 * p, 380 * p, 1.4, 0.09 * lvl, 0.018, 0.095);
        break;
      }
      case 'magInsertScrape': {
        // Rising magwell guide scrape (800 -> 1950 Hz, ~120 ms)
        this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 800 * p, 1950 * p, 3.0, 0.15 * lvl, 0.014, 0.12);
        break;
      }
      case 'magFumbleBump': {
        // Awkward dry polymer-on-steel tock-clack miss before the real seat
        this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 420 * p, 290 * p, 3.4, 0.22 * lvl, 0.002, 0.032);
        this.addNoiseBurst(ctx, voice, white, t0 + 0.018, 'bandpass', 2100 * p, null, 5.2, 0.18 * lvl, 0.001, 0.018);
        break;
      }
      case 'magLockClick': {
        // Two-stage sharp steel catch (0 ms lip hit + 18 ms crisp locking snap)
        this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 1120 * p, null, 3.6, 0.24 * lvl, 0.0015, 0.022);
        this.addNoiseBurst(ctx, voice, white, t0 + 0.018, 'bandpass', 2880 * p, 2100 * p, 5.4, 0.3 * lvl, 0.001, 0.024);
        break;
      }
      case 'magSeatTap': {
        // Muffled upward gloved-palm thump (130–240 Hz) + faint weapon shake tick
        this.addNoiseBurst(ctx, voice, pink, t0, 'bandpass', 185 * p, 130 * p, 1.8, 0.32 * lvl, 0.004, 0.055);
        this.addNoiseBurst(ctx, voice, white, t0 + 0.016, 'bandpass', 2400 * p, null, 4.5, 0.07 * lvl, 0.001, 0.014);
        break;
      }
      case 'hkSlapPalm': {
        // Sharp gloved-hand SLAP (650–2200 Hz noise + 180 Hz damped palm thud) + detent tick (+10 ms)
        this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 1420 * p, 950 * p, 1.5, 0.36 * lvl, 0.001, 0.036);
        this.addNoiseBurst(ctx, voice, pink, t0, 'lowpass', 210 * p, 140 * p, 1.0, 0.32 * lvl, 0.002, 0.048);
        this.addNoiseBurst(ctx, voice, white, t0 + 0.01, 'bandpass', 3200 * p, null, 5.8, 0.16 * lvl, 0.0008, 0.014);
        break;
      }
      case 'hkBoltSlam': {
        // Heavy two-stage stamped-steel KA-CHUNKK! + subtle internal recoil-spring ring (-30 dBFS, ~120 ms)
        this.addNoiseBurst(ctx, voice, pink, t0, 'bandpass', 235 * p, 148 * p, 2.2, 0.42 * lvl, 0.002, 0.068);
        this.addNoiseBurst(ctx, voice, white, t0 + 0.004, 'bandpass', 2150 * p, 1550 * p, 4.4, 0.36 * lvl, 0.001, 0.042);
        this.addNoiseBurst(ctx, voice, white, t0 + 0.028, 'bandpass', 2950 * p, null, 5.2, 0.24 * lvl, 0.001, 0.026);
        // Subtle recoil-spring shimmer (~1.4–2.1 kHz, narrow Q, -30 dBFS = ~0.031)
        this.addDampedTone(ctx, voice, t0 + 0.018, 'sine', (1550 + Math.random() * 480) * p, null, 0.032 * lvl, 0.006, 0.12);
        break;
      }
      case 'boltLockback': {
        // Tiny high steel catch tick as bolt locks open rearward on empty last round
        this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 3450 * p, 2600 * p, 6.2, 0.16 * lvl, 0.0008, 0.016);
        break;
      }
    }
  }

  /** Exposed mechanical steel hammer CLICK-tick when firing on an empty chamber. */
  public playDryFire(startOffsetSec = 0, allowUnlock = false): void {
    const r = this.getReady(allowUnlock);
    if (!r) return;
    const lvl = clamp(this.config.actionReloadLevel, 0, 2);
    if (lvl <= 0.0001) return;

    const { ctx, foleyBus, white } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    const p = 0.96 + Math.random() * 0.08;
    const voice = this.createVoice(ctx, foleyBus, 'action', t0);

    this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 3450 * p, 2400 * p, 5.2, 0.34 * lvl, 0.0008, 0.014);
    this.addNoiseBurst(ctx, voice, white, t0 + 0.008, 'bandpass', 4600 * p, null, 6.8, 0.18 * lvl, 0.0006, 0.01);
  }

  /** Faint crisp trigger-sear reset tick on SEMI trigger release. */
  public playTriggerReset(startOffsetSec = 0, allowUnlock = false): void {
    const r = this.getReady(allowUnlock);
    if (!r) return;
    const lvl = clamp(this.config.actionReloadLevel, 0, 2);
    if (lvl <= 0.0001) return;

    const { ctx, foleyBus, white } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    const p = 0.96 + Math.random() * 0.08;
    const voice = this.createVoice(ctx, foleyBus, 'action', t0);

    this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 3950 * p, null, 6.5, 0.11 * lvl, 0.0006, 0.01);
  }

  /** Asymmetric fire-selector detent flip (heavier chunk into AUTO, crisp snick into SEMI). */
  public playSelectorFlip(mode: 'semi' | 'auto', startOffsetSec = 0, allowUnlock = false): void {
    const r = this.getReady(allowUnlock);
    if (!r) return;
    const lvl = clamp(this.config.actionReloadLevel, 0, 2);
    if (lvl <= 0.0001) return;

    const { ctx, foleyBus, white } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    const p = 0.96 + Math.random() * 0.08;
    const voice = this.createVoice(ctx, foleyBus, 'action', t0);

    if (mode === 'auto') {
      // Heavier lower chunk
      this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 1420 * p, 980 * p, 4.2, 0.25 * lvl, 0.001, 0.022);
      this.addNoiseBurst(ctx, voice, white, t0 + 0.009, 'bandpass', 2400 * p, null, 5.5, 0.14 * lvl, 0.0008, 0.014);
    } else {
      // Crisp tight snick
      this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 2850 * p, null, 6.0, 0.21 * lvl, 0.0008, 0.014);
    }
  }

  /** Chamber press-check (KeyV) phase-triggered foley — gentler than HK slap. */
  public playPressCheckEvent(
    ev: 'pressPullBack' | 'pressEaseForward',
    startOffsetSec = 0,
    allowUnlock = false,
  ): void {
    const r = this.getReady(allowUnlock);
    if (!r) return;
    const lvl = clamp(this.config.actionReloadLevel, 0, 2);
    if (lvl <= 0.0001) return;

    const { ctx, foleyBus, white, pink } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    const p = 0.95 + Math.random() * 0.1;
    const voice = this.createVoice(ctx, foleyBus, 'action', t0);

    if (ev === 'pressPullBack') {
      // Soft cloth brush + gritty steel charging-handle scrape (1.1–2.8 kHz, ~100 ms)
      this.addNoiseBurst(ctx, voice, pink, t0, 'bandpass', 480 * p, null, 1.5, 0.08 * lvl, 0.012, 0.09);
      this.addNoiseBurst(ctx, voice, white, t0 + 0.012, 'bandpass', 1280 * p, 2650 * p, 3.6, 0.17 * lvl, 0.01, 0.1);
    } else {
      // Controlled softer metallic cluck + faint spring shimmer
      this.addNoiseBurst(ctx, voice, white, t0, 'bandpass', 1850 * p, 1180 * p, 4.4, 0.16 * lvl, 0.002, 0.032);
      this.addDampedTone(ctx, voice, t0 + 0.012, 'sine', 1620 * p, null, 0.022 * lvl, 0.005, 0.095);
    }
  }

  /** Mag witness check (KeyM) — stacked brass whisper when loaded vs hollow plastic tick when empty. */
  public playMagCheckEvent(ammo: number, startOffsetSec = 0, allowUnlock = false): void {
    const r = this.getReady(allowUnlock);
    if (!r) return;
    const lvl = clamp(this.config.actionReloadLevel, 0, 2);
    if (lvl <= 0.0001) return;

    const { ctx, foleyBus, white, pink } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    const p = 0.95 + Math.random() * 0.1;
    const spec = computeMagCheckBrassSpec(ammo);
    const voice = this.createVoice(ctx, foleyBus, 'action', t0);

    // Matte polymer handling scrape
    this.addNoiseBurst(ctx, voice, pink, t0, 'bandpass', 720 * p, 520 * p, 2.2, spec.plasticTickGain * lvl, 0.008, 0.075);

    if (spec.hasBrass) {
      // Faint stacked-brass whisper/clink
      const bg = 0.038 * spec.brassLevel * lvl;
      this.addDampedTone(ctx, voice, t0 + 0.055, 'sine', spec.clinkFreqHz * p, null, bg, 0.002, 0.028);
      this.addDampedTone(ctx, voice, t0 + 0.068, 'sine', spec.clinkFreqHz * 1.38 * p, null, bg * 0.72, 0.002, 0.024);
      this.addNoiseBurst(ctx, voice, white, t0 + 0.052, 'highpass', 5200, null, 1.0, bg * 0.8, 0.001, 0.012);
    } else {
      // Hollow light plastic tick
      this.addNoiseBurst(ctx, voice, white, t0 + 0.04, 'bandpass', spec.clinkFreqHz * p, null, 4.8, spec.plasticTickGain * lvl, 0.0015, 0.022);
    }
  }

  /** Quiet sling-swivel micro-tick + muffled cloth brush on sharp handling transitions (>= 260 ms cooldown). */
  public playHandlingRattle(intensity: number, startOffsetSec = 0): void {
    const r = this.getReady(false);
    if (!r) return;
    const lvl = clamp(this.config.handlingRattleLevel, 0, 2);
    if (lvl <= 0.0001) return;

    const { ctx, foleyBus, white, pink } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    if (t0 - this.lastRattleTimeSec < HANDLING_RATTLE_COOLDOWN_S) return;
    this.lastRattleTimeSec = t0;

    const scale = clamp(intensity, 0.25, 1.0) * lvl;
    const p = 0.94 + Math.random() * 0.12;
    const voice = this.createVoice(ctx, foleyBus, 'action', t0);

    // Subtle -26 to -32 dBFS sling-swivel micro-tick + cloth brush
    this.addNoiseBurst(ctx, voice, pink, t0, 'bandpass', 420 * p, null, 1.3, 0.036 * scale, 0.008, 0.055);
    this.addNoiseBurst(ctx, voice, white, t0 + 0.012, 'highpass', 4400 * p, null, 1.2, 0.032 * scale, 0.001, 0.01);
  }

  /** Subtle internal recoil-spring ring (~120 ms, -30 dBFS) after calm SEMI shots once AGC clears. */
  public playRecoilSpringShimmer(startOffsetSec = 0.12): void {
    const r = this.getReady(false);
    if (!r) return;
    const lvl = clamp(this.config.actionReloadLevel, 0, 2);
    if (lvl <= 0.0001) return;

    const { ctx, foleyBus } = r;
    const t0 = ctx.currentTime + Math.max(0, startOffsetSec);
    const voice = this.createVoice(ctx, foleyBus, 'action', t0);
    const freq = 1450 + Math.random() * 620;
    this.addDampedTone(ctx, voice, t0, 'sine', freq, null, 0.03 * lvl, 0.006, 0.12);
  }

  // ---- Sample-accurate 1-click Debug Preview Helpers (ZERO setTimeout!) ----

  public previewBrassTumble(caliber: RecoilPresetId = 'mp5'): void {
    this.bus.unlock();
    this.playCasingBounce(2.6, 0, caliber, 0, true);
    this.playCasingBounce(1.55, 1, caliber, 0.135, true);
    this.playCasingBounce(0.75, 2, caliber, 0.24, true);
  }

  public previewEmptyMagDrop(): void {
    this.bus.unlock();
    this.playMagBounce(2.4, 0, 0, true);
    this.playMagBounce(1.3, 1, 0.185, true);
    this.playMagBounce(0.7, 2, 0.315, true);
  }

  public previewTacReload(): void {
    this.bus.unlock();
    this.onReloadEvent('magRelease', { startOffsetSec: 0, allowUnlock: true });
    this.onReloadEvent('magStrip', { startOffsetSec: 0.12, allowUnlock: true });
    this.onReloadEvent('magInsertScrape', { startOffsetSec: 0.56, allowUnlock: true });
    this.onReloadEvent('magLockClick', { startOffsetSec: 0.74, allowUnlock: true });
    this.onReloadEvent('magSeatTap', { startOffsetSec: 0.89, allowUnlock: true });
  }

  public previewHkSlap(): void {
    this.bus.unlock();
    this.onReloadEvent('hkSlapPalm', { startOffsetSec: 0, allowUnlock: true });
    this.onReloadEvent('hkBoltSlam', { startOffsetSec: 0.042, allowUnlock: true });
  }

  public previewDryClick(): void {
    this.bus.unlock();
    this.playDryFire(0, true);
    this.playTriggerReset(0.11, true);
  }

  public previewPressCheck(): void {
    this.bus.unlock();
    this.playPressCheckEvent('pressPullBack', 0, true);
    this.playPressCheckEvent('pressEaseForward', 0.48, true);
  }

  public getTelemetry(): Ch14Telemetry {
    return {
      casingPings: this.casingVoices.length,
      maxCasingPings: MAX_CASING_PINGS,
      magClatters: this.magVoices.length,
      maxMagClatters: MAX_MAG_CLATTERS,
      foleyVoices: this.actionVoices.length,
      maxFoleyVoices: MAX_FOLEY_VOICES,
      droppedVoices: this.droppedVoices,
    };
  }

  public getDebugStats(): {
    casingPings: number;
    magClatters: number;
    foleyVoices: number;
    droppedVoices: number;
    createdNodes: number;
    disconnectedNodes: number;
  } {
    return {
      casingPings: this.casingVoices.length,
      magClatters: this.magVoices.length,
      foleyVoices: this.actionVoices.length,
      droppedVoices: this.droppedVoices,
      createdNodes: this.createdNodes,
      disconnectedNodes: this.disconnectedNodes,
    };
  }

  public dispose(): void {
    while (this.casingVoices.length > 0) this.cleanupVoice(this.casingVoices[0]);
    while (this.magVoices.length > 0) this.cleanupVoice(this.magVoices[0]);
    while (this.actionVoices.length > 0) this.cleanupVoice(this.actionVoices[0]);
    while (this.evictingVoices.length > 0) this.cleanupVoice(this.evictingVoices[0]);
  }
}
