import type { RecoilPresetId } from '../weapon/recoilSystem';
import {
  CALIBER_ACOUSTIC_PROFILES,
  DEFAULT_CH13_CONFIG,
  MAX_GUNSHOT_VOICES,
  MIC_EQ_BITE_DB,
  MIC_EQ_BITE_HZ,
  MIC_EQ_BITE_Q,
  MIC_EQ_HP_HZ,
  MIC_EQ_LP_HZ,
  MIC_EQ_WARM_DB,
  MIC_EQ_WARM_HZ,
  MIC_EQ_WARM_Q,
  MIC_WAVESHAPER_LENGTH,
  WORLD_MUFFLE_OPEN_HZ,
  buildAsymmetricClipCurve,
  clamp,
  computeAgcDuckPlan,
  computeNoiseFloorGain,
  generateBayReverbIrChannels,
  generatePinkNoiseData,
  generateWhiteNoiseData,
  linearToDb,
  safeExpTarget,
  type Ch13MicConfig,
  type Ch13Telemetry,
} from './bodycamAudioMath';

export interface GunshotSynthParams {
  caliber: RecoilPresetId;
  isEmptyLastRound: boolean;
  isAuto: boolean;
  burstHeat: number; // 0..1 from Ch.7 fireHeat
  startOffsetSec?: number; // sample-accurate Web Audio clock offset (default 0)
}

interface ActiveGunVoice {
  id: number;
  outGain: GainNode;
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  remaining: number;
  cleaned: boolean;
}

/**
 * Master Chapter 13 Bodycam Microphone DSP Bus & 6-layer sample-accurate gunshot synthesizer.
 * Creates ONE permanent shared signal chain per AudioContext (zero per-shot shared node leaks,
 * zero external audio files, zero setTimeout audio scheduling).
 */
export class BodycamAudioBus {
  private ctx: AudioContext | null = null;
  private config: Ch13MicConfig = { ...DEFAULT_CH13_CONFIG };
  private muted = false;
  private paused = false;

  // Permanent shared buffers (created once!)
  public whiteNoiseBuffer: AudioBuffer | null = null;
  public pinkNoiseBuffer: AudioBuffer | null = null;

  // Permanent shared DSP bus nodes
  public gunshotBus: GainNode | null = null;
  public reverbSend: GainNode | null = null;
  public worldFoleyBus: GainNode | null = null;
  public bodyBus: GainNode | null = null;

  private sharedConvolver: ConvolverNode | null = null;
  private reverbDuckGain: GainNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private worldMuffleLPF: BiquadFilterNode | null = null;
  private worldAgcGain: GainNode | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;
  private noiseHP: BiquadFilterNode | null = null;
  private noiseLP: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private micEqHP: BiquadFilterNode | null = null;
  private micEqWarm: BiquadFilterNode | null = null;
  private micEqBite: BiquadFilterNode | null = null;
  private micEqLP: BiquadFilterNode | null = null;
  private waveShaper: WaveShaperNode | null = null;
  private peakAnalyser: AnalyserNode | null = null;
  private safetyLimiter: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;

  // Pre-allocated peak meter buffer (zero GC allocations!)
  private readonly analyserBuf = new Float32Array(256);
  private readonly activeGunVoices: ActiveGunVoice[] = [];
  private readonly evictingVoices: ActiveGunVoice[] = [];
  private nextVoiceId = 1;
  private lastCurveDrive = -1;
  private lastCurveEnabled = true;

  // Lightweight analytical AGC / muffle mirror for smooth 8 Hz telemetry even in headless Chromium
  private envAgcGain = 1.0;
  private envMuffleHz = WORLD_MUFFLE_OPEN_HZ;
  private envHoldRemaining = 0;
  private envAgcReleaseSec = 0.65;
  private envMuffleReleaseSec = 0.6;
  private lastUpdatePerfMs = 0;
  private peakDecay = 0;
  private lastStatsCreated = 0;
  private lastStatsDisconnected = 0;

  public getContext(): AudioContext | null {
    return this.ctx;
  }

  public getConfig(): Ch13MicConfig {
    return { ...this.config };
  }

  public unlock(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      this.initContext();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume().catch(() => {});
      } catch {
        // Ignore autoplay restrictions
      }
    }
    return this.ctx;
  }

  public ensureReady(): AudioContext | null {
    if (this.muted || this.paused || typeof window === 'undefined') return null;
    const ctx = this.unlock();
    if (!ctx || !this.masterGain) return null;
    return ctx;
  }

  private initContext(): void {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const sr = ctx.sampleRate;

      // 1. Shared 2.0s mono white-noise buffer
      const nLen = sr * 2;
      const whiteBuf = ctx.createBuffer(1, nLen, sr);
      whiteBuf.getChannelData(0).set(generateWhiteNoiseData(nLen, 1301));
      this.whiteNoiseBuffer = whiteBuf;

      // 2. Shared 2.0s mono pink-noise buffer (Paul Kellet 7-term, normalized [-0.85, +0.85])
      const pinkBuf = ctx.createBuffer(1, nLen, sr);
      pinkBuf.getChannelData(0).set(generatePinkNoiseData(nLen, 1307));
      this.pinkNoiseBuffer = pinkBuf;

      // 3. Shared ~1.05s neutral bay convolver impulse response
      const [irL, irR] = generateBayReverbIrChannels(sr, 1.05, 1319);
      const irBuf = ctx.createBuffer(2, irL.length, sr);
      irBuf.getChannelData(0).set(irL);
      irBuf.getChannelData(1).set(irR);

      // Build permanent signal chain:
      // [GunshotVoices] -> gunshotBus ───────────────────────────────────────┐
      // [GunshotTail]   -> reverbSend -> sharedConvolver -> reverbDuck -> reverbWet ┼─> [Mic EQ] -> [WaveShaper 2x] -> [Peak Analyser] -> [Safety Limiter] -> [Master Gain] -> dest
      // [Existing Foley] -> worldFoleyBus ─┐                                 │
      // [Future Ch.16]   -> bodyBus       ─┼─> [worldMuffleLPF] -> [worldAgcGain] ─┘
      // [Looping Pink Noise] -> noiseHP -> noiseLP -> noiseGain -> [worldAgcGain]

      const gunshotBus = ctx.createGain();
      gunshotBus.gain.value = this.config.gunshotLevel;

      const reverbSend = ctx.createGain();
      reverbSend.gain.value = 1.0;
      const sharedConvolver = ctx.createConvolver();
      sharedConvolver.buffer = irBuf;
      const reverbDuckGain = ctx.createGain();
      reverbDuckGain.gain.value = 1.0;
      const reverbWetGain = ctx.createGain();
      reverbWetGain.gain.value = this.config.reverbTailWet;

      const worldFoleyBus = ctx.createGain();
      worldFoleyBus.gain.value = 1.0;
      const bodyBus = ctx.createGain();
      bodyBus.gain.value = 1.0;

      const worldMuffleLPF = ctx.createBiquadFilter();
      worldMuffleLPF.type = 'lowpass';
      worldMuffleLPF.frequency.value = WORLD_MUFFLE_OPEN_HZ;
      worldMuffleLPF.Q.value = 0.7;

      const worldAgcGain = ctx.createGain();
      worldAgcGain.gain.value = 1.0;

      // Single persistent looping pink-noise self-noise floor routed into worldAgcGain
      const noiseSource = ctx.createBufferSource();
      noiseSource.buffer = pinkBuf;
      noiseSource.loop = true;
      const noiseHP = ctx.createBiquadFilter();
      noiseHP.type = 'highpass';
      noiseHP.frequency.value = 180;
      const noiseLP = ctx.createBiquadFilter();
      noiseLP.type = 'lowpass';
      noiseLP.frequency.value = 5500;
      const noiseGain = ctx.createGain();
      noiseGain.gain.value = this.muted || this.paused ? 0 : computeNoiseFloorGain(this.config);

      // Realistic 3-band MEMS Mic EQ (HP 68 Hz -> 290 Hz +2.5 dB -> 3.1 kHz +2.0 dB -> LP 10.8 kHz)
      const micEqHP = ctx.createBiquadFilter();
      micEqHP.type = 'highpass';
      micEqHP.frequency.value = MIC_EQ_HP_HZ;
      const micEqWarm = ctx.createBiquadFilter();
      micEqWarm.type = 'peaking';
      micEqWarm.frequency.value = MIC_EQ_WARM_HZ;
      micEqWarm.Q.value = MIC_EQ_WARM_Q;
      micEqWarm.gain.value = MIC_EQ_WARM_DB;
      const micEqBite = ctx.createBiquadFilter();
      micEqBite.type = 'peaking';
      micEqBite.frequency.value = MIC_EQ_BITE_HZ;
      micEqBite.Q.value = MIC_EQ_BITE_Q;
      micEqBite.gain.value = MIC_EQ_BITE_DB;
      const micEqLP = ctx.createBiquadFilter();
      micEqLP.type = 'lowpass';
      micEqLP.frequency.value = MIC_EQ_LP_HZ;

      // Asymmetric WaveShaper 2x oversampled capsule saturation
      const waveShaper = ctx.createWaveShaper();
      waveShaper.oversample = '2x';

      // Shared Peak Analyser (zero GC!)
      const peakAnalyser = ctx.createAnalyser();
      peakAnalyser.fftSize = 256;
      peakAnalyser.smoothingTimeConstant = 0.25;

      // Shared brickwall safety limiter (threshold -4, knee 4, ratio 16, attack 0.002, release 0.08)
      const safetyLimiter = ctx.createDynamicsCompressor();
      safetyLimiter.threshold.value = -4;
      safetyLimiter.knee.value = 4;
      safetyLimiter.ratio.value = 16;
      safetyLimiter.attack.value = 0.002;
      safetyLimiter.release.value = 0.08;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.muted || this.paused ? 0 : 0.92;

      // Connect graph
      gunshotBus.connect(micEqHP);
      reverbSend.connect(sharedConvolver);
      sharedConvolver.connect(reverbDuckGain);
      reverbDuckGain.connect(reverbWetGain);
      reverbWetGain.connect(micEqHP);

      worldFoleyBus.connect(worldMuffleLPF);
      bodyBus.connect(worldMuffleLPF);
      worldMuffleLPF.connect(worldAgcGain);
      worldAgcGain.connect(micEqHP);

      noiseSource.connect(noiseHP);
      noiseHP.connect(noiseLP);
      noiseLP.connect(noiseGain);
      noiseGain.connect(worldAgcGain);
      noiseSource.start(0);

      micEqHP.connect(micEqWarm);
      micEqWarm.connect(micEqBite);
      micEqBite.connect(micEqLP);
      micEqLP.connect(waveShaper);
      waveShaper.connect(peakAnalyser);
      peakAnalyser.connect(safetyLimiter);
      safetyLimiter.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.ctx = ctx;
      this.gunshotBus = gunshotBus;
      this.reverbSend = reverbSend;
      this.sharedConvolver = sharedConvolver;
      this.reverbDuckGain = reverbDuckGain;
      this.reverbWetGain = reverbWetGain;
      this.worldFoleyBus = worldFoleyBus;
      this.bodyBus = bodyBus;
      this.worldMuffleLPF = worldMuffleLPF;
      this.worldAgcGain = worldAgcGain;
      this.noiseSource = noiseSource;
      this.noiseHP = noiseHP;
      this.noiseLP = noiseLP;
      this.noiseGain = noiseGain;
      this.micEqHP = micEqHP;
      this.micEqWarm = micEqWarm;
      this.micEqBite = micEqBite;
      this.micEqLP = micEqLP;
      this.waveShaper = waveShaper;
      this.peakAnalyser = peakAnalyser;
      this.safetyLimiter = safetyLimiter;
      this.masterGain = masterGain;

      this.lastUpdatePerfMs = typeof performance !== 'undefined' ? performance.now() : 0;
      this.applyDspSettings();
    } catch {
      this.dispose();
    }
  }

  public setConfig(partial: Partial<Ch13MicConfig>): void {
    this.config = { ...this.config, ...partial };
    this.applyDspSettings();
  }

  public resetConfig(): Ch13MicConfig {
    this.config = { ...DEFAULT_CH13_CONFIG };
    this.applyDspSettings();
    return { ...this.config };
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncMasterAndNoiseFade();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.syncMasterAndNoiseFade();
  }

  private syncMasterAndNoiseFade(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const silent = this.muted || this.paused;
    if (this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(silent ? 0 : 0.92, now, 0.015);
    }
    if (this.noiseGain) {
      const target = silent ? 0 : computeNoiseFloorGain(this.config);
      this.noiseGain.gain.cancelScheduledValues(now);
      this.noiseGain.gain.setTargetAtTime(target, now, 0.015);
    }
  }

  private applyDspSettings(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const dsp = this.config.bodycamDspEnabled;

    // Rebuild WaveShaper curve ONLY when clipDrive or bypass changes!
    if (
      this.waveShaper &&
      (this.lastCurveDrive !== this.config.clipDrive || this.lastCurveEnabled !== dsp)
    ) {
      this.lastCurveDrive = this.config.clipDrive;
      this.lastCurveEnabled = dsp;
      const curve = buildAsymmetricClipCurve(this.config.clipDrive, dsp, MIC_WAVESHAPER_LENGTH);
      this.waveShaper.curve = curve as Float32Array<ArrayBuffer>;
    }

    if (this.micEqHP && this.micEqWarm && this.micEqBite && this.micEqLP) {
      this.micEqHP.frequency.setTargetAtTime(dsp ? MIC_EQ_HP_HZ : 18, now, 0.02);
      this.micEqWarm.gain.setTargetAtTime(dsp ? MIC_EQ_WARM_DB : 0, now, 0.02);
      this.micEqBite.gain.setTargetAtTime(dsp ? MIC_EQ_BITE_DB : 0, now, 0.02);
      this.micEqLP.frequency.setTargetAtTime(dsp ? MIC_EQ_LP_HZ : 19500, now, 0.02);
    }

    if (this.gunshotBus) {
      this.gunshotBus.gain.setTargetAtTime(clamp(this.config.gunshotLevel, 0.2, 1.5), now, 0.015);
    }
    if (this.reverbWetGain) {
      this.reverbWetGain.gain.setTargetAtTime(clamp(this.config.reverbTailWet, 0, 1.5), now, 0.015);
    }
    if (this.noiseGain) {
      const target = this.muted || this.paused ? 0 : computeNoiseFloorGain(this.config);
      this.noiseGain.gain.setTargetAtTime(target, now, 0.015);
    }

    if (!dsp || !this.config.agcEnabled) {
      this.envAgcGain = 1.0;
      this.envMuffleHz = WORLD_MUFFLE_OPEN_HZ;
      this.envHoldRemaining = 0;
      if (this.worldAgcGain) {
        this.worldAgcGain.gain.cancelScheduledValues(now);
        this.worldAgcGain.gain.setTargetAtTime(1.0, now, 0.02);
      }
      if (this.worldMuffleLPF) {
        this.worldMuffleLPF.frequency.cancelScheduledValues(now);
        this.worldMuffleLPF.frequency.setTargetAtTime(WORLD_MUFFLE_OPEN_HZ, now, 0.02);
      }
      if (this.reverbDuckGain) {
        this.reverbDuckGain.gain.cancelScheduledValues(now);
        this.reverbDuckGain.gain.setTargetAtTime(1.0, now, 0.02);
      }
    }
  }

  /**
   * Triggers fast AGC pumping & ear-pressure low-pass muffle on blast.
   * Schedules strictly safe exponential ramps (>= 0.0001).
   */
  public triggerAgcDuck(
    caliber: RecoilPresetId,
    burstHeat: number,
    isAuto: boolean,
    startTimeSec?: number,
  ): number {
    const plan = computeAgcDuckPlan(this.config, caliber, burstHeat, isAuto);
    if (!this.ctx || !this.config.bodycamDspEnabled || !this.config.agcEnabled) {
      return plan.preClipHeatGain;
    }

    const t0 = startTimeSec ?? this.ctx.currentTime;
    const attackEnd = t0 + 0.006;
    const holdEnd = attackEnd + plan.holdSec;

    if (this.worldAgcGain) {
      const g = this.worldAgcGain.gain;
      g.cancelScheduledValues(t0);
      g.setValueAtTime(safeExpTarget(g.value), t0);
      g.exponentialRampToValueAtTime(safeExpTarget(plan.duckGain), attackEnd);
      g.setValueAtTime(safeExpTarget(plan.duckGain), holdEnd);
      g.exponentialRampToValueAtTime(1.0, holdEnd + plan.releaseSec);
    }

    if (this.worldMuffleLPF) {
      const f = this.worldMuffleLPF.frequency;
      f.cancelScheduledValues(t0);
      f.setValueAtTime(clamp(f.value, 500, WORLD_MUFFLE_OPEN_HZ), t0);
      f.exponentialRampToValueAtTime(safeExpTarget(plan.muffleHz), attackEnd);
      f.setValueAtTime(safeExpTarget(plan.muffleHz), holdEnd);
      f.exponentialRampToValueAtTime(WORLD_MUFFLE_OPEN_HZ, holdEnd + plan.muffleReleaseSec);
    }

    if (this.reverbDuckGain) {
      const r = this.reverbDuckGain.gain;
      r.cancelScheduledValues(t0);
      r.setValueAtTime(safeExpTarget(r.value), t0);
      r.exponentialRampToValueAtTime(safeExpTarget(plan.reverbDuckGain), attackEnd);
      r.exponentialRampToValueAtTime(1.0, holdEnd + plan.releaseSec * 0.65);
    }

    // Update telemetry mirror
    if ((startTimeSec ?? this.ctx.currentTime) <= this.ctx.currentTime + 0.025) {
      this.envAgcGain = Math.min(this.envAgcGain, plan.duckGain);
      this.envMuffleHz = Math.min(this.envMuffleHz, plan.muffleHz);
      this.envHoldRemaining = Math.max(this.envHoldRemaining, plan.holdSec);
      this.envAgcReleaseSec = plan.releaseSec;
      this.envMuffleReleaseSec = plan.muffleReleaseSec;
    }

    return plan.preClipHeatGain;
  }

  private evictOldestGunVoice(now: number): void {
    if (this.activeGunVoices.length === 0) return;
    const old = this.activeGunVoices.shift()!;
    if (old.cleaned) return;
    this.evictingVoices.push(old);
    try {
      old.outGain.gain.cancelScheduledValues(now);
      old.outGain.gain.setValueAtTime(Math.max(0.0001, old.outGain.gain.value), now);
      old.outGain.gain.linearRampToValueAtTime(0.0001, now + 0.008);
      const stopAt = now + 0.01;
      for (let i = 0; i < old.sources.length; i++) {
        try {
          old.sources[i].stop(stopAt);
        } catch {
          // Source may not have started or already finished
        }
      }
    } catch {
      this.cleanupVoice(old);
    }
  }

  private cleanupVoice(voice: ActiveGunVoice): void {
    if (voice.cleaned) return;
    voice.cleaned = true;
    const idx = this.activeGunVoices.indexOf(voice);
    if (idx >= 0) this.activeGunVoices.splice(idx, 1);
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
        this.lastStatsDisconnected += 1;
      } catch {
        // Ignore
      }
    }
    voice.nodes.length = 0;
    voice.sources.length = 0;
  }

  /**
   * 6-layer sample-accurate procedural gunshot synthesis (zero setTimeout!).
   * Enforces strict maxGunshotVoices = 4 and disconnects all ephemeral nodes in onended.
   */
  public playGunshot(params: GunshotSynthParams): void {
    const ctx = this.ensureReady();
    if (!ctx || !this.whiteNoiseBuffer || !this.pinkNoiseBuffer || !this.gunshotBus || !this.reverbSend) {
      return;
    }

    const now = ctx.currentTime + Math.max(0, params.startOffsetSec ?? 0);
    // Strict maxGunshotVoices = 4 with 8 ms fade eviction on oldest
    while (this.activeGunVoices.length >= MAX_GUNSHOT_VOICES) {
      this.evictOldestGunVoice(now);
    }

    const prof = CALIBER_ACOUSTIC_PROFILES[params.caliber];
    const pitchR = 0.96 + Math.random() * 0.08; // ±4%
    const filterR = 0.92 + Math.random() * 0.16; // ±8%
    const gainDb = (Math.random() * 2 - 1) * 1.5; // ±1.5 dB
    const gainR = Math.pow(10, gainDb / 20);
    const heatGain = this.triggerAgcDuck(params.caliber, params.burstHeat, params.isAuto, now);
    const shotPreGain = prof.preClipGain * heatGain * gainR * (this.config.bodycamDspEnabled ? 1.0 + Math.max(0, prof.clipDriveMult - 1.0) * 0.28 : 0.72);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(1.0, now);
    outGain.connect(this.gunshotBus);

    const voice: ActiveGunVoice = {
      id: this.nextVoiceId++,
      outGain,
      sources: [],
      nodes: [outGain],
      remaining: 0,
      cleaned: false,
    };
    this.activeGunVoices.push(voice);

    const track = (src: AudioScheduledSourceNode, ephemeralNodes: AudioNode[]) => {
      voice.sources.push(src);
      voice.nodes.push(src);
      for (let i = 0; i < ephemeralNodes.length; i++) {
        voice.nodes.push(ephemeralNodes[i]);
      }
      this.lastStatsCreated += 1 + ephemeralNodes.length;
      voice.remaining += 1;
      src.onended = () => {
        voice.remaining = Math.max(0, voice.remaining - 1);
        try {
          src.disconnect();
        } catch {
          // Ignore
        }
        for (let i = 0; i < ephemeralNodes.length; i++) {
          try {
            ephemeralNodes[i].disconnect();
          } catch {
            // Ignore
          }
        }
        if (voice.remaining <= 0) {
          this.cleanupVoice(voice);
        }
      };
    };

    // Layer 1: Detonation Crack (0 -> 14 ms)
    {
      const src = ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;
      src.playbackRate.value = pitchR;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = Math.max(800, prof.crackFreqHz * filterR);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(1.18 * shotPreGain, now + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + prof.crackDecaySec + 0.012);
      src.connect(hp);
      hp.connect(g);
      g.connect(outGain);
      track(src, [hp, g]);
      src.start(now, Math.random() * 1.4, prof.crackDecaySec + 0.02);
    }

    // Layer 2: Chest / Vest Pressure Thump (0 -> 68+ ms)
    {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(prof.thumpStartHz * pitchR, now);
      osc.frequency.exponentialRampToValueAtTime(safeExpTarget(prof.thumpEndHz * pitchR), now + prof.thumpDecaySec);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(prof.thumpGain * shotPreGain, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, now + prof.thumpDecaySec + 0.022);
      osc.connect(g);
      g.connect(outGain);
      track(osc, [g]);
      osc.start(now);
      osc.stop(now + prof.thumpDecaySec + 0.03);
    }

    // Layer 3: Supersonic High-Mid Snap (0 -> 36 ms)
    {
      const src = ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;
      src.playbackRate.value = pitchR;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = prof.snapFreqHz * filterR;
      bp.Q.value = prof.snapQ;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(prof.snapGain * shotPreGain, now + 0.0014);
      g.gain.exponentialRampToValueAtTime(0.0001, now + prof.snapDecaySec);
      src.connect(bp);
      bp.connect(g);
      g.connect(outGain);
      track(src, [bp, g]);
      src.start(now, Math.random() * 1.4, prof.snapDecaySec + 0.01);
    }

    // Layer 4: Two-Beat Mechanical Bolt Cycle (synced to Ch.7; SKIP forward clack on empty last round!)
    {
      const slamT = now + prof.boltSlamDelaySec;
      const src = ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = prof.boltSlamFreqHz * filterR;
      bp.Q.value = 5.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, slamT);
      g.gain.linearRampToValueAtTime(prof.boltSlamGain * gainR, slamT + 0.0015);
      g.gain.exponentialRampToValueAtTime(0.0001, slamT + 0.024);
      src.connect(bp);
      bp.connect(g);
      g.connect(outGain);
      track(src, [bp, g]);
      src.start(slamT, Math.random() * 1.2, 0.032);
    }
    if (!params.isEmptyLastRound) {
      const retT = now + prof.boltReturnDelaySec;
      const src = ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = prof.boltReturnFreqHz * filterR;
      bp.Q.value = 5.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, retT);
      g.gain.linearRampToValueAtTime(prof.boltReturnGain * gainR, retT + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0001, retT + 0.022);
      src.connect(bp);
      bp.connect(g);
      g.connect(outGain);
      track(src, [bp, g]);
      src.start(retT, Math.random() * 1.2, 0.03);
    }

    // Layer 5 & 6: Pressurized Blast Decay Tail (15 -> 380 ms) + Shared Reverb Send
    {
      const tailT = now + 0.015;
      const src = ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      src.playbackRate.value = 0.92 + Math.random() * 0.16;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(prof.tailStartHz * filterR, tailT);
      lp.frequency.exponentialRampToValueAtTime(safeExpTarget(prof.tailEndHz), tailT + prof.tailDecaySec);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, tailT);
      g.gain.linearRampToValueAtTime(prof.tailGain * shotPreGain * 0.72, tailT + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, tailT + prof.tailDecaySec);
      const revTap = ctx.createGain();
      revTap.gain.value = prof.reverbSendGain * gainR;
      src.connect(lp);
      lp.connect(g);
      g.connect(outGain);
      g.connect(revTap);
      revTap.connect(this.reverbSend);
      track(src, [lp, g, revTap]);
      src.start(tailT, Math.random() * 0.8, prof.tailDecaySec + 0.03);
    }

    // Mirror crisp immediate peak hit for telemetry responsiveness
    this.peakDecay = Math.max(
      this.peakDecay,
      clamp((this.config.bodycamDspEnabled ? 0.88 : 0.62) * prof.clipDriveMult * 0.85, 0.35, 1.0),
    );
  }

  /**
   * Sample-accurate 5-round burst scheduled strictly on Web Audio clock (ZERO setTimeout!).
   */
  public playTestBurst(caliber: RecoilPresetId = 'mp5'): void {
    const ctx = this.unlock();
    if (!ctx) return;
    const spacing = 0.088;
    for (let i = 0; i < 5; i++) {
      this.playGunshot({
        caliber,
        isEmptyLastRound: i === 4,
        isAuto: true,
        burstHeat: i / 4,
        startOffsetSec: i * spacing,
      });
    }
  }

  public getTelemetry(): Ch13Telemetry {
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : 0;
    const dt = this.lastUpdatePerfMs > 0 ? clamp((nowPerf - this.lastUpdatePerfMs) / 1000, 0, 0.25) : 0;
    this.lastUpdatePerfMs = nowPerf;

    if (dt > 0) {
      if (this.envHoldRemaining > 0) {
        this.envHoldRemaining = Math.max(0, this.envHoldRemaining - dt);
      } else {
        const agcRate = 3.2 / Math.max(0.2, this.envAgcReleaseSec);
        this.envAgcGain += (1.0 - this.envAgcGain) * (1 - Math.exp(-agcRate * dt));
        const mufRate = 3.0 / Math.max(0.2, this.envMuffleReleaseSec);
        this.envMuffleHz += (WORLD_MUFFLE_OPEN_HZ - this.envMuffleHz) * (1 - Math.exp(-mufRate * dt));
      }
      this.peakDecay *= Math.exp(-dt * 7.5);
    }

    let livePeak = 0;
    if (this.peakAnalyser) {
      this.peakAnalyser.getFloatTimeDomainData(this.analyserBuf);
      for (let i = 0; i < this.analyserBuf.length; i++) {
        const a = Math.abs(this.analyserBuf[i]);
        if (a > livePeak) livePeak = a;
      }
    }
    const clipPeak = clamp(Math.max(livePeak, this.peakDecay), 0, 1);

    const agcLin = this.config.bodycamDspEnabled && this.config.agcEnabled ? this.envAgcGain : 1.0;
    const muffleHz =
      this.config.bodycamDspEnabled && this.config.agcEnabled
        ? Math.round(clamp(this.envMuffleHz, 500, WORLD_MUFFLE_OPEN_HZ))
        : WORLD_MUFFLE_OPEN_HZ;

    return {
      agcGainDb: linearToDb(agcLin),
      muffleCutoffHz: muffleHz,
      activeGunVoices: this.activeGunVoices.length,
      maxGunVoices: MAX_GUNSHOT_VOICES,
      clipPeak,
    };
  }

  public getDebugStats(): {
    initialized: boolean;
    activeGunVoices: number;
    createdNodes: number;
    disconnectedNodes: number;
    sampleRate: number;
  } {
    return {
      initialized: this.ctx !== null,
      activeGunVoices: this.activeGunVoices.length,
      createdNodes: this.lastStatsCreated,
      disconnectedNodes: this.lastStatsDisconnected,
      sampleRate: this.ctx?.sampleRate ?? 0,
    };
  }

  public dispose(): void {
    while (this.activeGunVoices.length > 0) {
      this.cleanupVoice(this.activeGunVoices[0]);
    }
    while (this.evictingVoices.length > 0) {
      this.cleanupVoice(this.evictingVoices[0]);
    }
    if (this.noiseSource) {
      try {
        this.noiseSource.stop();
        this.noiseSource.disconnect();
      } catch {
        // Ignore
      }
      this.noiseSource = null;
    }
    const nodes: Array<AudioNode | null> = [
      this.gunshotBus,
      this.reverbSend,
      this.sharedConvolver,
      this.reverbDuckGain,
      this.reverbWetGain,
      this.worldFoleyBus,
      this.bodyBus,
      this.worldMuffleLPF,
      this.worldAgcGain,
      this.noiseHP,
      this.noiseLP,
      this.noiseGain,
      this.micEqHP,
      this.micEqWarm,
      this.micEqBite,
      this.micEqLP,
      this.waveShaper,
      this.peakAnalyser,
      this.safetyLimiter,
      this.masterGain,
    ];
    for (let i = 0; i < nodes.length; i++) {
      try {
        nodes[i]?.disconnect();
      } catch {
        // Ignore
      }
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      try {
        if (ctx.state !== 'closed') {
          void ctx.close().catch(() => {});
        }
      } catch {
        // Ignore already-closed AudioContext
      }
    }
    this.gunshotBus = null;
    this.reverbSend = null;
    this.sharedConvolver = null;
    this.reverbDuckGain = null;
    this.reverbWetGain = null;
    this.worldFoleyBus = null;
    this.bodyBus = null;
    this.worldMuffleLPF = null;
    this.worldAgcGain = null;
    this.noiseHP = null;
    this.noiseLP = null;
    this.noiseGain = null;
    this.micEqHP = null;
    this.micEqWarm = null;
    this.micEqBite = null;
    this.micEqLP = null;
    this.waveShaper = null;
    this.peakAnalyser = null;
    this.safetyLimiter = null;
    this.masterGain = null;
    this.whiteNoiseBuffer = null;
    this.pinkNoiseBuffer = null;
  }
}
