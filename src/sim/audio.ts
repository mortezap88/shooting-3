import { BodycamAudioBus, type GunshotSynthParams } from '../audio/bodycamAudio';
import type { Ch13MicConfig, Ch13Telemetry } from '../audio/bodycamAudioMath';
import { WeaponFoleyEngine } from '../audio/weaponFoley';
import type {
  Ch14FoleyConfig,
  Ch14Telemetry,
  WeaponFoleyPhaseEvent,
} from '../audio/weaponFoleyMath';
import type { RecoilPresetId } from '../weapon/recoilSystem';

/**
 * Self-contained procedural Web Audio API synthesizer.
 * Chapter 13 routes ALL gunfire through BodycamAudioBus (6-layer sample-accurate clipped MEMS mic).
 * Chapter 14 routes ALL mechanical weapon foley, reloads, dry-fire, selector, dropped mags, and
 * non-musical brass casing tumbles through WeaponFoleyEngine into `worldFoleyBus`.
 * Existing non-weapon foley (limb thuds, flesh hits, footsteps — Ch.15/16) also routes cleanly
 * into `worldFoleyBus` so everything receives gunfire AGC ducking & ear-pressure muffling.
 */
const MAX_ACTIVE_VOICES = 28;
const MAX_THUD_VOICES = 3;

export class ProceduralAudio {
  public readonly bus = new BodycamAudioBus();
  public readonly foley = new WeaponFoleyEngine(this.bus);
  private activeVoices = 0;
  private activeThuds = 0;

  public unlock(): void {
    this.bus.unlock();
  }

  public setMuted(muted: boolean): void {
    this.bus.setMuted(muted);
  }

  public isMuted(): boolean {
    return this.bus.isMuted();
  }

  public setPaused(paused: boolean): void {
    if (paused) {
      this.foley.cancelActiveActionFoley();
    }
    this.bus.setPaused(paused);
  }

  // ---- Chapter 13 API ----

  public setCh13Config(partial: Partial<Ch13MicConfig>): void {
    this.bus.setConfig(partial);
  }

  public resetCh13Config(): Ch13MicConfig {
    return this.bus.resetConfig();
  }

  public getCh13Config(): Ch13MicConfig {
    return this.bus.getConfig();
  }

  public getCh13Telemetry(): Ch13Telemetry {
    return this.bus.getTelemetry();
  }

  public playTestShot(caliber: RecoilPresetId): void {
    this.bus.unlock();
    this.bus.playGunshot({
      caliber,
      isEmptyLastRound: false,
      isAuto: false,
      burstHeat: 0,
    });
  }

  public playTestBurst(caliber: RecoilPresetId = 'mp5'): void {
    this.bus.playTestBurst(caliber);
  }

  // ---- Chapter 14 API ----

  public setCh14Config(partial: Partial<Ch14FoleyConfig>): void {
    this.foley.setConfig(partial);
  }

  public resetCh14Config(): Ch14FoleyConfig {
    return this.foley.resetConfig();
  }

  public getCh14Config(): Ch14FoleyConfig {
    return this.foley.getConfig();
  }

  public getCh14Telemetry(): Ch14Telemetry {
    return this.foley.getTelemetry();
  }

  public cancelActiveActionFoley(): void {
    this.foley.cancelActiveActionFoley();
  }

  public onReloadEvent(ev: WeaponFoleyPhaseEvent, ammo = 0): void {
    this.foley.onReloadEvent(ev, { ammo });
  }

  public playCasingBounce(
    impactSpeed: number,
    bounceIndex = 0,
    caliber: RecoilPresetId = 'mp5',
  ): void {
    this.foley.playCasingBounce(impactSpeed, bounceIndex, caliber);
  }

  public playMagBounce(impactSpeed: number, bounceIndex = 0): void {
    this.foley.playMagBounce(impactSpeed, bounceIndex);
  }

  public playDryFire(): void {
    this.foley.playDryFire();
  }

  public playTriggerReset(): void {
    this.foley.playTriggerReset();
  }

  public playSelectorFlip(mode: 'semi' | 'auto'): void {
    this.foley.playSelectorFlip(mode);
  }

  public playHandlingRattle(intensity: number): void {
    this.foley.playHandlingRattle(intensity);
  }

  public playRecoilSpringShimmer(delaySec = 0.14): void {
    this.foley.playRecoilSpringShimmer(delaySec);
  }

  public previewCh14BrassTumble(caliber: RecoilPresetId = 'mp5'): void {
    this.foley.previewBrassTumble(caliber);
  }

  public previewCh14EmptyMagDrop(): void {
    this.foley.previewEmptyMagDrop();
  }

  public previewCh14TacReload(): void {
    this.foley.previewTacReload();
  }

  public previewCh14HkSlap(): void {
    this.foley.previewHkSlap();
  }

  public previewCh14DryClick(): void {
    this.foley.previewDryClick();
  }

  public previewCh14PressCheck(): void {
    this.foley.previewPressCheck();
  }

  // ---- Shared legacy foley helper (Ch.15 / Ch.16 remain untouched) ----

  private ensureFoleyReady(): { ctx: AudioContext; foleyBus: GainNode; noise: AudioBuffer } | null {
    if (this.activeVoices >= MAX_ACTIVE_VOICES) return null;
    const ctx = this.bus.ensureReady();
    const foleyBus = this.bus.worldFoleyBus;
    const noise = this.bus.whiteNoiseBuffer;
    if (!ctx || !foleyBus || !noise) return null;
    return { ctx, foleyBus, noise };
  }

  private trackVoice(node: AudioScheduledSourceNode, toDisconnect: AudioNode[], isThud = false): void {
    this.activeVoices += 1;
    if (isThud) this.activeThuds += 1;
    node.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      if (isThud) this.activeThuds = Math.max(0, this.activeThuds - 1);
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
      for (let i = 0; i < toDisconnect.length; i++) {
        try {
          toDisconnect[i].disconnect();
        } catch {
          // Ignore
        }
      }
    };
  }

  private randPitch(): number {
    return 0.97 + Math.random() * 0.06;
  }

  /**
   * Chapter 13 6-layer clipped bodycam gunshot (completely replaces legacy dry pop!).
   */
  public playGunshot(
    params: GunshotSynthParams = {
      caliber: 'mp5',
      isEmptyLastRound: false,
      isAuto: false,
      burstHeat: 0,
    },
  ): void {
    this.bus.playGunshot(params);
  }

  private playMetallicClick(
    ctx: AudioContext,
    foleyBus: GainNode,
    noise: AudioBuffer,
    startTime: number,
    volume: number,
    freq: number,
    decay: number,
  ): void {
    if (this.activeVoices >= MAX_ACTIVE_VOICES) return;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 6.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(volume, startTime + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + decay);
    src.connect(bp).connect(g).connect(foleyBus);
    this.trackVoice(src, [bp, g]);
    src.start(startTime, Math.random() * 0.6, decay + 0.01);
  }

  /** Velocity-scaled limb floor thud routed through worldFoleyBus (capped to max 3 concurrent thuds!) */
  public playLimbFloorThud(impactSpeed: number): void {
    const r = this.ensureFoleyReady();
    if (!r || this.activeThuds >= MAX_THUD_VOICES) return;
    const { ctx, foleyBus, noise } = r;
    const now = ctx.currentTime;
    const norm = Math.min(1, Math.max(0.1, (impactSpeed - 1.25) / 5.5));
    const p = this.randPitch();

    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.playbackRate.value = 0.62 * p;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = (155 + norm * 120) * p;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.22 + norm * 0.34, now + 0.009);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16 + norm * 0.11);
    src.connect(lp).connect(g).connect(foleyBus);
    this.trackVoice(src, [lp, g], true);
    src.start(now, Math.random() * 0.4, 0.28);
  }

  /** Muted bone-knock for head-to-floor physics contact routed through worldFoleyBus */
  public playHeadFloorKnock(impactSpeed: number): void {
    const r = this.ensureFoleyReady();
    if (!r || this.activeThuds >= MAX_THUD_VOICES) return;
    const { ctx, foleyBus, noise } = r;
    const now = ctx.currentTime;
    const norm = Math.min(1, Math.max(0.12, (impactSpeed - 1.25) / 5.0));
    const p = this.randPitch();

    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 260 * p;
    bp.Q.value = 2.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.2 + norm * 0.26, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);
    src.connect(bp).connect(g).connect(foleyBus);
    this.trackVoice(src, [bp, g], true);
    src.start(now, Math.random() * 0.4, 0.08);
  }

  /** Existing flesh hit foley routed through worldFoleyBus (rewritten in Ch.15) */
  public playFleshHit(isHeadshot: boolean): void {
    const r = this.ensureFoleyReady();
    if (!r) return;
    const { ctx, foleyBus, noise } = r;
    const now = ctx.currentTime + 0.012;
    const p = this.randPitch();

    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.playbackRate.value = p;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = isHeadshot ? 780 * p : 390 * p;
    bp.Q.value = isHeadshot ? 1.15 : 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(isHeadshot ? 0.52 : 0.4, now + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + (isHeadshot ? 0.055 : 0.048));
    src.connect(bp).connect(g).connect(foleyBus);
    this.trackVoice(src, [bp, g]);
    src.start(now, Math.random() * 0.5, 0.068);

    const punch = ctx.createBufferSource();
    punch.buffer = noise;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = isHeadshot ? 320 * p : 190 * p;
    const pg = ctx.createGain();
    pg.gain.setValueAtTime(0.0001, now);
    pg.gain.linearRampToValueAtTime(0.32, now + 0.001);
    pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
    punch.connect(lp).connect(pg).connect(foleyBus);
    this.trackVoice(punch, [lp, pg]);
    punch.start(now, Math.random() * 0.5, 0.042);

    if (isHeadshot) {
      this.playMetallicClick(ctx, foleyBus, noise, now, 0.26, 1380 * p, 0.024);
    }
  }

  /** Existing floor bullet impact routed through worldFoleyBus (rewritten in Ch.15) */
  public playFloorBulletHit(ricochet: boolean): void {
    const r = this.ensureFoleyReady();
    if (!r) return;
    const { ctx, foleyBus, noise } = r;
    const now = ctx.currentTime + 0.012;
    const p = this.randPitch();

    this.playMetallicClick(ctx, foleyBus, noise, now, 0.28, 2250 * p, 0.042);

    if (ricochet && this.activeVoices < MAX_ACTIVE_VOICES) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1650 * p, now);
      osc.frequency.exponentialRampToValueAtTime(620 * p, now + 0.16);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1150 * p;
      bp.Q.value = 4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.09, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      osc.connect(bp).connect(g).connect(foleyBus);
      this.trackVoice(osc, [bp, g]);
      osc.start(now);
      osc.stop(now + 0.2);
    }
  }

  /** Existing footstep foley routed through worldFoleyBus (rewritten in Ch.16) */
  public playFootstep(sprint: boolean): void {
    const r = this.ensureFoleyReady();
    if (!r) return;
    const { ctx, foleyBus, noise } = r;
    const now = ctx.currentTime;
    const p = this.randPitch();

    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.playbackRate.value = (sprint ? 0.92 : 0.72) * p;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = (sprint ? 310 : 210) * p;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(sprint ? 0.22 : 0.13, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    src.connect(lp).connect(g).connect(foleyBus);
    this.trackVoice(src, [lp, g]);
    src.start(now, Math.random() * 0.4, 0.1);
  }

  public dispose(): void {
    this.foley.dispose();
    this.bus.dispose();
    this.activeVoices = 0;
    this.activeThuds = 0;
  }
}
