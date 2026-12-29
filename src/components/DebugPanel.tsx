import { useState, type RefObject } from 'react';
import type { BodycamMountConfig } from '../camera/bodycamRig';
import type { Ch2OpticsConfig, OpticsQuality } from '../camera/bodycamOptics';
import type { Ch3PhysiologyConfig } from '../player/physiologySystem';
import type { Ch4LocomotionConfig } from '../player/locomotionSystem';
import type { Ch5RigConfig } from '../weapon/ch5RigLogic';
import type { Ch6FreeAimConfig } from '../weapon/freeAimController';
import type { Ch7RecoilConfig, RecoilPresetId } from '../weapon/recoilSystem';
import type { Ch8Config } from '../weapon/ballistics';
import type { Ch9TargetConfig, ForceAwarenessMode } from '../target/targetLife';
import type { Ch10HitReactionConfig, TestHitZone } from '../target/hitReactions';
import type { Ch11DeathConfig, DeathProfileId } from '../target/deathProfiles';
import type { Ch12BloodConfig } from '../target/bloodMath';
import type { Ch13MicConfig } from '../audio/bodycamAudioMath';
import type { Ch14FoleyConfig } from '../audio/weaponFoleyMath';
import type { SimParams, HudPreset } from '../sim/config';

export interface Ch1TelemetryRefs {
  ypr: RefObject<HTMLSpanElement | null>;
  angVel: RefObject<HTMLSpanElement | null>;
  breath: RefObject<HTMLSpanElement | null>;
  mountPos: RefObject<HTMLSpanElement | null>;
}

export interface Ch2TelemetryRefs {
  focusDist: RefObject<HTMLSpanElement | null>;
  exposureGain: RefObject<HTMLSpanElement | null>;
  frameMs: RefObject<HTMLSpanElement | null>;
  rtFormat: RefObject<HTMLSpanElement | null>;
}

export interface Ch3TelemetryRefs {
  bpm: RefObject<HTMLSpanElement | null>;
  acute: RefObject<HTMLSpanElement | null>;
  baseline: RefObject<HTMLSpanElement | null>;
  o2Debt: RefObject<HTMLSpanElement | null>;
  breathRate: RefObject<HTMLSpanElement | null>;
  holdReserve: RefObject<HTMLSpanElement | null>;
  tremor: RefObject<HTMLSpanElement | null>;
  phase: RefObject<HTMLSpanElement | null>;
}

export interface Ch4TelemetryRefs {
  speed: RefObject<HTMLSpanElement | null>;
  stance: RefObject<HTMLSpanElement | null>;
  stridePhase: RefObject<HTMLSpanElement | null>;
  leanDeg: RefObject<HTMLSpanElement | null>;
  balanceStrain: RefObject<HTMLSpanElement | null>;
}

export interface Ch5TelemetryRefs {
  actionState: RefObject<HTMLSpanElement | null>;
  boltState: RefObject<HTMLSpanElement | null>;
  triggerFinger: RefObject<HTMLSpanElement | null>;
  droppedMags: RefObject<HTMLSpanElement | null>;
}

export interface Ch6TelemetryRefs {
  freeYawPitch: RefObject<HTMLSpanElement | null>;
  ellipseR: RefObject<HTMLSpanElement | null>;
  adsPct: RefObject<HTMLSpanElement | null>;
  fovOffset: RefObject<HTMLSpanElement | null>;
  sweepRoll: RefObject<HTMLSpanElement | null>;
  bodyTransfer: RefObject<HTMLSpanElement | null>;
  rearCapCamZ: RefObject<HTMLSpanElement | null>;
  buttpadCamZ: RefObject<HTMLSpanElement | null>;
}

export interface Ch7TelemetryRefs {
  fireHeat: RefObject<HTMLSpanElement | null>;
  burstCount: RefObject<HTMLSpanElement | null>;
  stanceMult: RefObject<HTMLSpanElement | null>;
  boltPhase: RefObject<HTMLSpanElement | null>;
  lastKick: RefObject<HTMLSpanElement | null>;
  scatterSvg: RefObject<SVGSVGElement | null>;
}

export interface Ch8TelemetryRefs {
  activeProj: RefObject<HTMLSpanElement | null>;
  activeSmokeSparks: RefObject<HTMLSpanElement | null>;
  restingCasings: RefObject<HTMLSpanElement | null>;
  lastImpact: RefObject<HTMLSpanElement | null>;
  impactVelKe: RefObject<HTMLSpanElement | null>;
}

export interface RagdollIntegrityTelemetryRefs {
  maxJointError: RefObject<HTMLSpanElement | null>;
  socketClamps: RefObject<HTMLSpanElement | null>;
  blockedDoubleKills: RefObject<HTMLSpanElement | null>;
  corpsePool: RefObject<HTMLSpanElement | null>;
}

export interface Ch9TelemetryRefs {
  archetype: RefObject<HTMLSpanElement | null>;
  awareness: RefObject<HTMLSpanElement | null>;
  buildScale: RefObject<HTMLSpanElement | null>;
  breathBpm: RefObject<HTMLSpanElement | null>;
  threat: RefObject<HTMLSpanElement | null>;
}

export interface Ch10TelemetryRefs {
  stagger: RefObject<HTMLSpanElement | null>;
  injury: RefObject<HTMLSpanElement | null>;
  legs: RefObject<HTMLSpanElement | null>;
  stance: RefObject<HTMLSpanElement | null>;
  woundZone: RefObject<HTMLSpanElement | null>;
}

export interface Ch11TelemetryRefs {
  profile: RefObject<HTMLSpanElement | null>;
  muscleTone: RefObject<HTMLSpanElement | null>;
  fallSide: RefObject<HTMLSpanElement | null>;
  postMortemTimer: RefObject<HTMLSpanElement | null>;
  maxJointErr: RefObject<HTMLSpanElement | null>;
}

export interface Ch12TelemetryRefs {
  mistStreaks: RefObject<HTMLSpanElement | null>;
  groundDecals: RefObject<HTMLSpanElement | null>;
  dragSmears: RefObject<HTMLSpanElement | null>;
  activePools: RefObject<HTMLSpanElement | null>;
  localWounds: RefObject<HTMLSpanElement | null>;
}

export interface Ch13TelemetryRefs {
  agcGainDb: RefObject<HTMLSpanElement | null>;
  muffleHz: RefObject<HTMLSpanElement | null>;
  activeGunVoices: RefObject<HTMLSpanElement | null>;
  clipPeak: RefObject<HTMLSpanElement | null>;
}

export interface Ch14TelemetryRefs {
  casingPings: RefObject<HTMLSpanElement | null>;
  magClatters: RefObject<HTMLSpanElement | null>;
  foleyVoices: RefObject<HTMLSpanElement | null>;
}

export type Ch14PreviewKind =
  | 'brass'
  | 'mag'
  | 'tacReload'
  | 'hkSlap'
  | 'dryClick'
  | 'pressCheck';

interface DebugPanelProps {
  open: boolean;
  params: SimParams;
  ch1Config: BodycamMountConfig;
  ch1TelemetryRefs: Ch1TelemetryRefs;
  ch2Config: Ch2OpticsConfig;
  ch2TelemetryRefs: Ch2TelemetryRefs;
  ch3Config: Ch3PhysiologyConfig;
  ch3TelemetryRefs: Ch3TelemetryRefs;
  ch4Config: Ch4LocomotionConfig;
  ch4TelemetryRefs: Ch4TelemetryRefs;
  ch5Config: Ch5RigConfig;
  ch5TelemetryRefs: Ch5TelemetryRefs;
  ch6Config: Ch6FreeAimConfig;
  ch6TelemetryRefs: Ch6TelemetryRefs;
  ch7Config: Ch7RecoilConfig;
  ch7TelemetryRefs: Ch7TelemetryRefs;
  ch8Config: Ch8Config;
  ch8TelemetryRefs: Ch8TelemetryRefs;
  ch9Config: Ch9TargetConfig;
  ch9TelemetryRefs: Ch9TelemetryRefs;
  ch10Config: Ch10HitReactionConfig;
  ch10TelemetryRefs: Ch10TelemetryRefs;
  ch11Config: Ch11DeathConfig;
  ch11TelemetryRefs: Ch11TelemetryRefs;
  ch12Config: Ch12BloodConfig;
  ch12TelemetryRefs: Ch12TelemetryRefs;
  ch13Config: Ch13MicConfig;
  ch13TelemetryRefs: Ch13TelemetryRefs;
  ch14Config: Ch14FoleyConfig;
  ch14TelemetryRefs: Ch14TelemetryRefs;
  ragdollIntegrityRefs: RagdollIntegrityTelemetryRefs;
  corpseCount: number;
  onChange: (partial: Partial<SimParams>) => void;
  onCh1Change: (partial: Partial<BodycamMountConfig>) => void;
  onCh1Reset: () => void;
  onCh2Change: (partial: Partial<Ch2OpticsConfig>) => void;
  onCh2Reset: () => void;
  onCh3Change: (partial: Partial<Ch3PhysiologyConfig>) => void;
  onCh3Reset: () => void;
  onCh4Change: (partial: Partial<Ch4LocomotionConfig>) => void;
  onCh4Reset: () => void;
  onCh5Change: (partial: Partial<Ch5RigConfig>) => void;
  onCh5Reset: () => void;
  onCh5TacticalReload: () => void;
  onCh5EmptyReload: () => void;
  onCh5PressCheck: () => void;
  onCh5MagCheck: () => void;
  onCh5ToggleBoltLock: () => void;
  onCh5ClearDroppedMags: () => void;
  onCh6Change: (partial: Partial<Ch6FreeAimConfig>) => void;
  onCh6Reset: () => void;
  onCh7Change: (partial: Partial<Ch7RecoilConfig>) => void;
  onCh7Preset: (preset: RecoilPresetId) => void;
  onCh7Reset: () => void;
  onCh8Change: (partial: Partial<Ch8Config>) => void;
  onCh8Reset: () => void;
  onCh9Change: (partial: Partial<Ch9TargetConfig>) => void;
  onCh9Reset: () => void;
  onCh9Startle: () => void;
  onCh10Change: (partial: Partial<Ch10HitReactionConfig>) => void;
  onCh10Reset: () => void;
  onCh10TestHit: (zone: TestHitZone) => void;
  onCh11Change: (partial: Partial<Ch11DeathConfig>) => void;
  onCh11Reset: () => void;
  onCh11TestKill: (profile: DeathProfileId) => void;
  onCh12Change: (partial: Partial<Ch12BloodConfig>) => void;
  onCh12Reset: () => void;
  onCh12ClearBlood: () => void;
  onCh12SpawnTestPool: () => void;
  onCh13Change: (partial: Partial<Ch13MicConfig>) => void;
  onCh13Reset: () => void;
  onCh13TestShot: (caliber: RecoilPresetId) => void;
  onCh13TestBurst: () => void;
  onCh14Change: (partial: Partial<Ch14FoleyConfig>) => void;
  onCh14Reset: () => void;
  onCh14Preview: (kind: Ch14PreviewKind) => void;
  onStartleSpike: () => void;
  onMaxAdrenaline: () => void;
  onExhaust: () => void;
  onCalmReset: () => void;
  onTestFlashDip: () => void;
  onStepFrame: () => void;
  onSpawnTarget: () => void;
  onClearPools: () => void;
  onRolloverBurstTest: () => void;
  onClose: () => void;
}

export function DebugPanel({
  open,
  params,
  ch1Config,
  ch1TelemetryRefs,
  ch2Config,
  ch2TelemetryRefs,
  ch3Config,
  ch3TelemetryRefs,
  ch4Config,
  ch4TelemetryRefs,
  ch5Config,
  ch5TelemetryRefs,
  ch6Config,
  ch6TelemetryRefs,
  ch7Config,
  ch7TelemetryRefs,
  ch8Config,
  ch8TelemetryRefs,
  ch9Config,
  ch9TelemetryRefs,
  ch10Config,
  ch10TelemetryRefs,
  ch11Config,
  ch11TelemetryRefs,
  ch12Config,
  ch12TelemetryRefs,
  ch13Config,
  ch13TelemetryRefs,
  ch14Config,
  ch14TelemetryRefs,
  ragdollIntegrityRefs,
  corpseCount,
  onChange,
  onCh1Change,
  onCh1Reset,
  onCh2Change,
  onCh2Reset,
  onCh3Change,
  onCh3Reset,
  onCh4Change,
  onCh4Reset,
  onCh5Change,
  onCh5Reset,
  onCh5TacticalReload,
  onCh5EmptyReload,
  onCh5PressCheck,
  onCh5MagCheck,
  onCh5ToggleBoltLock,
  onCh5ClearDroppedMags,
  onCh6Change,
  onCh6Reset,
  onCh7Change,
  onCh7Preset,
  onCh7Reset,
  onCh8Change,
  onCh8Reset,
  onCh9Change,
  onCh9Reset,
  onCh9Startle,
  onCh10Change,
  onCh10Reset,
  onCh10TestHit,
  onCh11Change,
  onCh11Reset,
  onCh11TestKill,
  onCh12Change,
  onCh12Reset,
  onCh12ClearBlood,
  onCh12SpawnTestPool,
  onCh13Change,
  onCh13Reset,
  onCh13TestShot,
  onCh13TestBurst,
  onCh14Change,
  onCh14Reset,
  onCh14Preview,
  onStartleSpike,
  onMaxAdrenaline,
  onExhaust,
  onCalmReset,
  onTestFlashDip,
  onStepFrame,
  onSpawnTarget,
  onClearPools,
  onRolloverBurstTest,
  onClose,
}: DebugPanelProps) {
  const [ch18Open, setCh18Open] = useState(false);
  const [ch14Open, setCh14Open] = useState(true);
  const [ch13Open, setCh13Open] = useState(false);
  const [ch12Open, setCh12Open] = useState(false);
  const [ch11Open, setCh11Open] = useState(false);
  const [ch10Open, setCh10Open] = useState(false);
  const [ch9Open, setCh9Open] = useState(false);
  const [ch8Open, setCh8Open] = useState(false);
  const [ch7Open, setCh7Open] = useState(false);
  const [ch6Open, setCh6Open] = useState(false);
  const [ch5Open, setCh5Open] = useState(false);
  const [ch4Open, setCh4Open] = useState(false);
  const [ch3Open, setCh3Open] = useState(false);
  const [ch2Open, setCh2Open] = useState(false);
  const [ch1Open, setCh1Open] = useState(false);

  if (!open) return null;

  return (
    <aside
      aria-label="Physics debug panel"
      onWheel={(e) => e.stopPropagation()}
      className="pointer-events-auto fixed top-16 right-6 z-40 w-[280px] max-h-[calc(100vh-152px)] overflow-y-auto rounded-lg border border-neutral-300 bg-white/95 p-3.5 pb-4 text-neutral-900 shadow-lg text-xs"
    >
      <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-neutral-200">
        <span className="font-mono-tech font-semibold uppercase tracking-wider text-[11px]">
          Physics Debug (Tab)
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close debug panel"
          className="px-1.5 py-0.5 text-[10px] font-mono-tech uppercase rounded border border-neutral-300 hover:bg-neutral-100 cursor-pointer"
        >
          Close
        </button>
      </div>

      {/* Chapter 18: Stability & Health placeholder (not wired yet) */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh18Open((v) => !v)}
          aria-expanded={ch18Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer"
        >
          <span>Ch.18 Stability &amp; Health</span>
          <span className="text-neutral-400">{ch18Open ? '−' : '+'}</span>
        </button>
        {ch18Open && (
          <div className="mt-1.5 rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1.5 text-[10px] text-neutral-600">
            Memory &amp; stress-test telemetry not wired yet. Runtime error boundary active.
          </div>
        )}
      </div>

      {/* Chapter 17: HUD Preset & Optional Bodycam Stamp */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200 space-y-1.5">
        <div className="text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800">
          Ch.17 Diegetic HUD
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: 'zero', label: 'Zero-HUD' },
              { id: 'minimal', label: 'Minimal' },
              { id: 'lab', label: 'Lab' },
            ] as Array<{ id: HudPreset; label: string }>
          ).map((preset) => {
            const active = params.hudPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() => onChange({ hudPreset: preset.id })}
                className={`py-1 px-1 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  active
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-pressed={params.bodycamStamp}
          onClick={() => onChange({ bodycamStamp: !params.bodycamStamp })}
          className={`w-full py-1 px-2 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
            params.bodycamStamp
              ? 'bg-neutral-900 text-white border-neutral-900'
              : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
          }`}
        >
          Bodycam Stamp: {params.bodycamStamp ? 'ON' : 'OFF'}
        </button>
        <SliderRow
          id="dbg-ch17-stamp-opacity"
          label="Stamp Opacity"
          value={params.bodycamStampOpacity}
          min={0.2}
          max={1.0}
          step={0.05}
          format={(v) => v.toFixed(2)}
          onChange={(v) => onChange({ bodycamStampOpacity: v })}
        />
      </div>

      {/* Collapsible Chapter 14: Mechanical Weapon Foley & Brass Realism */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh14Open((v) => !v)}
          aria-expanded={ch14Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.14 Weapon &amp; Brass Foley</span>
          <span className="text-neutral-400">{ch14Open ? '−' : '+'}</span>
        </button>

        {ch14Open && (
          <div className="space-y-1.5">
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-3 gap-x-1.5">
              <div className="flex flex-col">
                <span className="text-[9px] text-neutral-500">Casing</span>
                <span ref={ch14TelemetryRefs.casingPings} className="font-semibold text-neutral-900 tabular-nums">0/4</span>
              </div>
              <div className="flex flex-col">
                <span className="text-[9px] text-neutral-500">Mag</span>
                <span ref={ch14TelemetryRefs.magClatters} className="font-semibold text-neutral-900 tabular-nums">0/2</span>
              </div>
              <div className="flex flex-col">
                <span className="text-[9px] text-neutral-500">Foley</span>
                <span ref={ch14TelemetryRefs.foleyVoices} className="font-semibold text-neutral-900 tabular-nums">0/6</span>
              </div>
            </div>

            <button
              type="button"
              aria-pressed={ch14Config.enabled}
              onClick={() => onCh14Change({ enabled: !ch14Config.enabled })}
              className={`w-full py-1 px-2 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                ch14Config.enabled
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Weapon &amp; Brass Foley: {ch14Config.enabled ? 'ON' : 'OFF'}
            </button>

            <SliderRow
              id="dbg-ch14-brass-lvl"
              label="Brass Tumble Level"
              value={ch14Config.brassTumbleLevel}
              min={0}
              max={2}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh14Change({ brassTumbleLevel: v })}
            />
            <SliderRow
              id="dbg-ch14-action-lvl"
              label="Action / Reload Level"
              value={ch14Config.actionReloadLevel}
              min={0}
              max={2}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh14Change({ actionReloadLevel: v })}
            />
            <SliderRow
              id="dbg-ch14-rattle-lvl"
              label="Handling Rattle Level"
              value={ch14Config.handlingRattleLevel}
              min={0}
              max={2}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh14Change({ handlingRattleLevel: v })}
            />
            <SliderRow
              id="dbg-ch14-brass-pitch"
              label="Brass Pitch Scale"
              value={ch14Config.brassPitchScale}
              min={0.6}
              max={1.4}
              step={0.02}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh14Change({ brassPitchScale: v })}
            />

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => onCh14Preview('brass')}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 whitespace-nowrap cursor-pointer"
              >
                Brass Tumble
              </button>
              <button
                type="button"
                onClick={() => onCh14Preview('mag')}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 whitespace-nowrap cursor-pointer"
              >
                Empty Mag Drop
              </button>
              <button
                type="button"
                onClick={() => onCh14Preview('tacReload')}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 whitespace-nowrap cursor-pointer"
              >
                Tac Reload
              </button>
              <button
                type="button"
                onClick={() => onCh14Preview('hkSlap')}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 whitespace-nowrap cursor-pointer"
              >
                HK Slap
              </button>
              <button
                type="button"
                onClick={() => onCh14Preview('dryClick')}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 whitespace-nowrap cursor-pointer"
              >
                Dry Click
              </button>
              <button
                type="button"
                onClick={() => onCh14Preview('pressCheck')}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 whitespace-nowrap cursor-pointer"
              >
                Press-Check
              </button>
            </div>

            <button
              type="button"
              onClick={onCh14Reset}
              className="w-full py-1 px-2 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium text-neutral-700 cursor-pointer"
            >
              Reset Ch.14
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 13: Clipped Bodycam Microphone Acoustics */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh13Open((v) => !v)}
          aria-expanded={ch13Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.13 Bodycam Microphone</span>
          <span className="text-neutral-400">{ch13Open ? '−' : '+'}</span>
        </button>

        {ch13Open && (
          <div className="space-y-1.5">
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-2 gap-y-0.5">
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">AGC Gain</span>
                <span ref={ch13TelemetryRefs.agcGainDb} className="font-semibold text-neutral-900 tabular-nums">0.0 dB</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Muffle</span>
                <span ref={ch13TelemetryRefs.muffleHz} className="tabular-nums">11500 Hz</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Voices</span>
                <span ref={ch13TelemetryRefs.activeGunVoices} className="font-semibold text-neutral-900 tabular-nums">0/4</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Clip Peak</span>
                <span ref={ch13TelemetryRefs.clipPeak} className="font-semibold text-neutral-900 tabular-nums">0.00</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-1">
              <button
                type="button"
                aria-pressed={ch13Config.bodycamDspEnabled}
                onClick={() => onCh13Change({ bodycamDspEnabled: !ch13Config.bodycamDspEnabled })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch13Config.bodycamDspEnabled
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Bodycam Mic DSP: {ch13Config.bodycamDspEnabled ? 'ON' : 'OFF'}
              </button>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  aria-pressed={ch13Config.agcEnabled}
                  onClick={() => onCh13Change({ agcEnabled: !ch13Config.agcEnabled })}
                  className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                    ch13Config.agcEnabled
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                  }`}
                >
                  AGC: {ch13Config.agcEnabled ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  aria-pressed={ch13Config.noiseFloorEnabled}
                  onClick={() => onCh13Change({ noiseFloorEnabled: !ch13Config.noiseFloorEnabled })}
                  className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                    ch13Config.noiseFloorEnabled
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                  }`}
                >
                  Noise Floor: {ch13Config.noiseFloorEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <SliderRow
              id="dbg-ch13-clip-drive"
              label="Clip Drive"
              value={ch13Config.clipDrive}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh13Change({ clipDrive: v })}
            />
            <SliderRow
              id="dbg-ch13-agc-duck"
              label="AGC Duck Depth"
              value={ch13Config.agcDuckDb}
              min={0}
              max={20}
              step={0.5}
              format={(v) => `${v.toFixed(1)} dB`}
              onChange={(v) => onCh13Change({ agcDuckDb: v })}
            />
            <SliderRow
              id="dbg-ch13-agc-release"
              label="AGC Release"
              value={ch13Config.agcReleaseSec}
              min={0.2}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}s`}
              onChange={(v) => onCh13Change({ agcReleaseSec: v })}
            />
            <SliderRow
              id="dbg-ch13-muffle"
              label="Muffle Low-Pass"
              value={ch13Config.muffleCutoffHz}
              min={1500}
              max={10000}
              step={100}
              format={(v) => `${(v / 1000).toFixed(1)} kHz`}
              onChange={(v) => onCh13Change({ muffleCutoffHz: v })}
            />
            <SliderRow
              id="dbg-ch13-reverb-wet"
              label="Reverb Tail Wet"
              value={ch13Config.reverbTailWet}
              min={0.0}
              max={1.5}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh13Change({ reverbTailWet: v })}
            />
            <SliderRow
              id="dbg-ch13-gunshot-level"
              label="Gunshot Level"
              value={ch13Config.gunshotLevel}
              min={0.2}
              max={1.5}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh13Change({ gunshotLevel: v })}
            />
            <SliderRow
              id="dbg-ch13-noise-floor"
              label="Noise Floor Level"
              value={ch13Config.noiseFloorLevel}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh13Change({ noiseFloorLevel: v })}
            />

            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={() => onCh13TestShot('mp5')}
                className="py-1 px-1 rounded border border-neutral-300 bg-white text-neutral-800 text-[10px] font-medium hover:bg-neutral-100 cursor-pointer"
              >
                9×19 Shot
              </button>
              <button
                type="button"
                onClick={onCh13TestBurst}
                className="py-1 px-1 rounded border border-neutral-300 bg-white text-neutral-800 text-[10px] font-medium hover:bg-neutral-100 cursor-pointer"
              >
                5-Rd Burst
              </button>
              <button
                type="button"
                onClick={() => onCh13TestShot('762')}
                className="py-1 px-1 rounded border border-neutral-300 bg-white text-neutral-800 text-[10px] font-medium hover:bg-neutral-100 cursor-pointer"
              >
                7.62 Blast
              </button>
            </div>
            <button
              type="button"
              onClick={onCh13Reset}
              className="w-full py-1 px-2 rounded border border-neutral-300 bg-white text-neutral-700 text-[10px] font-medium hover:bg-neutral-100 cursor-pointer"
            >
              Reset Ch.13
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 12: Wound Dynamics, Blood Fluidity & Gore Physics */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh12Open((v) => !v)}
          aria-expanded={ch12Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.12 Wounds &amp; Blood Physics</span>
          <span className="text-neutral-400">{ch12Open ? '−' : '+'}</span>
        </button>

        {ch12Open && (
          <div className="space-y-1.5">
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-2 gap-y-0.5">
              <div className="flex justify-between gap-1 whitespace-nowrap col-span-2">
                <span className="text-neutral-500">Mist / Streaks</span>
                <span ref={ch12TelemetryRefs.mistStreaks} className="font-semibold text-neutral-900 tabular-nums">0 / 0</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Decals</span>
                <span ref={ch12TelemetryRefs.groundDecals} className="font-semibold text-neutral-900 tabular-nums">0/180</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Smears</span>
                <span ref={ch12TelemetryRefs.dragSmears} className="tabular-nums">0/40</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Pools</span>
                <span ref={ch12TelemetryRefs.activePools} className="font-semibold text-neutral-900 tabular-nums">0/8</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Wounds</span>
                <span ref={ch12TelemetryRefs.localWounds} className="tabular-nums">0</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-1">
              <button
                type="button"
                aria-pressed={ch12Config.mistAndStreaksEnabled}
                onClick={() => onCh12Change({ mistAndStreaksEnabled: !ch12Config.mistAndStreaksEnabled })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch12Config.mistAndStreaksEnabled
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Mist &amp; Stretched Spray: {ch12Config.mistAndStreaksEnabled ? 'ON' : 'OFF'}
              </button>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  aria-pressed={ch12Config.entryExitAsymmetryEnabled}
                  onClick={() => onCh12Change({ entryExitAsymmetryEnabled: !ch12Config.entryExitAsymmetryEnabled })}
                  className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                    ch12Config.entryExitAsymmetryEnabled
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                  }`}
                >
                  Entry/Exit: {ch12Config.entryExitAsymmetryEnabled ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  aria-pressed={ch12Config.dynamicSoakAndDripsEnabled}
                  onClick={() => onCh12Change({ dynamicSoakAndDripsEnabled: !ch12Config.dynamicSoakAndDripsEnabled })}
                  className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                    ch12Config.dynamicSoakAndDripsEnabled
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                  }`}
                >
                  Soak &amp; Drips: {ch12Config.dynamicSoakAndDripsEnabled ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  aria-pressed={ch12Config.liquidPoolsEnabled}
                  onClick={() => onCh12Change({ liquidPoolsEnabled: !ch12Config.liquidPoolsEnabled })}
                  className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                    ch12Config.liquidPoolsEnabled
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                  }`}
                >
                  Liquid Pools: {ch12Config.liquidPoolsEnabled ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  aria-pressed={ch12Config.dragSmearsEnabled}
                  onClick={() => onCh12Change({ dragSmearsEnabled: !ch12Config.dragSmearsEnabled })}
                  className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                    ch12Config.dragSmearsEnabled
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                  }`}
                >
                  Drag Smears: {ch12Config.dragSmearsEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <SliderRow
              id="dbg-ch12-mist-density"
              label="Mist Density"
              value={ch12Config.mistDensity}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh12Change({ mistDensity: v })}
            />
            <SliderRow
              id="dbg-ch12-spray-vel"
              label="Spray Velocity"
              value={ch12Config.sprayVelocity}
              min={0.4}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh12Change({ sprayVelocity: v })}
            />
            <SliderRow
              id="dbg-ch12-absorption"
              label="Absorption Darkness"
              value={ch12Config.absorptionDarkness}
              min={0.5}
              max={1.5}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh12Change({ absorptionDarkness: v })}
            />
            <SliderRow
              id="dbg-ch12-pool-growth"
              label="Pool Growth Rate"
              value={ch12Config.poolGrowthRate}
              min={0.2}
              max={2.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh12Change({ poolGrowthRate: v })}
            />
            <SliderRow
              id="dbg-ch12-pool-gloss"
              label="Pool Wet Gloss"
              value={ch12Config.poolWetGloss}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh12Change({ poolWetGloss: v })}
            />
            <SliderRow
              id="dbg-ch12-pm-spray"
              label="Post-Mortem Spray"
              value={ch12Config.postMortemSprayRatio}
              min={0.05}
              max={0.8}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onCh12Change({ postMortemSprayRatio: v })}
            />

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={onCh12ClearBlood}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white text-neutral-800 text-[10px] font-medium hover:bg-neutral-100 cursor-pointer"
              >
                Clear Blood &amp; Pools
              </button>
              <button
                type="button"
                onClick={onCh12SpawnTestPool}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white text-neutral-800 text-[10px] font-medium hover:bg-neutral-100 cursor-pointer"
              >
                Spawn Test Pool
              </button>
            </div>
            <button
              type="button"
              onClick={onCh12Reset}
              className="w-full py-1 px-2 rounded border border-neutral-300 bg-white text-neutral-700 text-[10px] font-medium hover:bg-neutral-100 cursor-pointer"
            >
              Reset Ch.12
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 11: Lethal Collapse, Ragdoll Physics & Resting Realism */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh11Open((v) => !v)}
          aria-expanded={ch11Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.11 Lethal Collapse &amp; Rest</span>
          <span className="text-neutral-400">{ch11Open ? '−' : '+'}</span>
        </button>

        {ch11Open && (
          <div className="space-y-1.5">
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-2 gap-y-0.5">
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Profile</span>
                <span ref={ch11TelemetryRefs.profile} className="font-semibold text-neutral-900 uppercase">none</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Tone</span>
                <span ref={ch11TelemetryRefs.muscleTone} className="font-semibold text-neutral-900 tabular-nums">1.00</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Fall Side</span>
                <span ref={ch11TelemetryRefs.fallSide} className="tabular-nums">—</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">PM Timer</span>
                <span ref={ch11TelemetryRefs.postMortemTimer} className="tabular-nums">0.00s</span>
              </div>
              <div className="flex justify-between gap-1 col-span-2 whitespace-nowrap">
                <span className="text-neutral-500">Max Joint Err</span>
                <span ref={ch11TelemetryRefs.maxJointErr} className="font-semibold text-neutral-900 tabular-nums">0.00 cm</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-1">
              <button
                type="button"
                aria-pressed={ch11Config.deathProfilesEnabled}
                onClick={() => onCh11Change({ deathProfilesEnabled: !ch11Config.deathProfilesEnabled })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch11Config.deathProfilesEnabled
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Death Profiles: {ch11Config.deathProfilesEnabled ? 'ON' : 'OFF'}
              </button>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  aria-pressed={ch11Config.asymmetricFallBiasEnabled}
                  onClick={() => onCh11Change({ asymmetricFallBiasEnabled: !ch11Config.asymmetricFallBiasEnabled })}
                  className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                    ch11Config.asymmetricFallBiasEnabled
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                  }`}
                >
                  Asym Bias: {ch11Config.asymmetricFallBiasEnabled ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  aria-pressed={ch11Config.postMortemDetailEnabled}
                  onClick={() => onCh11Change({ postMortemDetailEnabled: !ch11Config.postMortemDetailEnabled })}
                  className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                    ch11Config.postMortemDetailEnabled
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                  }`}
                >
                  PM Detail: {ch11Config.postMortemDetailEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <SliderRow
              id="dbg-ch11-impulse"
              label="Lethal Drop Impulse"
              value={ch11Config.lethalDropImpulseScale}
              min={0.3}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh11Change({ lethalDropImpulseScale: v })}
            />
            <SliderRow
              id="dbg-ch11-thoracic-decay"
              label="Thoracic Decay Time"
              value={ch11Config.thoracicDecayTime}
              min={0.2}
              max={1.8}
              step={0.05}
              format={(v) => `${v.toFixed(2)}s`}
              onChange={(v) => onCh11Change({ thoracicDecayTime: v })}
            />
            <SliderRow
              id="dbg-ch11-limb-curl"
              label="Fall Limb Curl Bias"
              value={ch11Config.fallLimbCurlBias}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh11Change({ fallLimbCurlBias: v })}
            />
            <SliderRow
              id="dbg-ch11-tremor"
              label="Post-Mortem Tremor"
              value={ch11Config.postMortemTremorScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh11Change({ postMortemTremorScale: v })}
            />

            <div className="space-y-1 pt-0.5">
              <div className="text-[9px] font-mono-tech uppercase tracking-wider text-neutral-500">
                1-Click Collapse Tests
              </div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => onCh11TestKill('cns')}
                  className="py-1 px-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 cursor-pointer"
                >
                  Kill: CNS (Head)
                </button>
                <button
                  type="button"
                  onClick={() => onCh11TestKill('spinal')}
                  className="py-1 px-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 cursor-pointer"
                >
                  Kill: Spinal
                </button>
                <button
                  type="button"
                  onClick={() => onCh11TestKill('thoracic')}
                  className="py-1 px-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 cursor-pointer"
                >
                  Kill: Thoracic
                </button>
                <button
                  type="button"
                  onClick={onSpawnTarget}
                  className="py-1 px-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[9.5px] font-medium text-neutral-800 cursor-pointer"
                >
                  Reset &amp; Spawn
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={onCh11Reset}
              className="w-full py-1 px-2 rounded border border-neutral-300 bg-neutral-50 hover:bg-neutral-100 text-[9.5px] font-mono-tech uppercase tracking-wider text-neutral-700 cursor-pointer"
            >
              Reset Ch.11
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 10: Hit Reactions, Stumble Stepping & Balance */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh10Open((v) => !v)}
          aria-expanded={ch10Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.10 Hit Reactions &amp; Balance</span>
          <span className="text-neutral-400">{ch10Open ? '−' : '+'}</span>
        </button>

        {ch10Open && (
          <div className="space-y-1.5">
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-2 gap-y-0.5">
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Stagger</span>
                <span ref={ch10TelemetryRefs.stagger} className="font-semibold text-neutral-900">0.00</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Injury</span>
                <span ref={ch10TelemetryRefs.injury} className="font-semibold text-neutral-900">0.00</span>
              </div>
              <div className="flex justify-between gap-1 whitespace-nowrap">
                <span className="text-neutral-500">Legs</span>
                <span ref={ch10TelemetryRefs.legs} className="tabular-nums">1.00/1.00</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Stance</span>
                <span ref={ch10TelemetryRefs.stance} className="font-semibold text-neutral-900 capitalize">standing</span>
              </div>
              <div className="flex justify-between gap-1 col-span-2">
                <span className="text-neutral-500">Wound Zone</span>
                <span ref={ch10TelemetryRefs.woundZone} className="font-semibold text-neutral-900 capitalize">none</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                aria-pressed={ch10Config.localizedHitPhysics}
                onClick={() => onCh10Change({ localizedHitPhysics: !ch10Config.localizedHitPhysics })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch10Config.localizedHitPhysics
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Localized Hit: {ch10Config.localizedHitPhysics ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                aria-pressed={ch10Config.stumbleStepping}
                onClick={() => onCh10Change({ stumbleStepping: !ch10Config.stumbleStepping })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch10Config.stumbleStepping
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Stumble Step: {ch10Config.stumbleStepping ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                aria-pressed={ch10Config.unilateralLegKneel}
                onClick={() => onCh10Change({ unilateralLegKneel: !ch10Config.unilateralLegKneel })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch10Config.unilateralLegKneel
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Leg Kneel: {ch10Config.unilateralLegKneel ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                aria-pressed={ch10Config.painPostureAndGuard}
                onClick={() => onCh10Change({ painPostureAndGuard: !ch10Config.painPostureAndGuard })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch10Config.painPostureAndGuard
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Pain &amp; Guard: {ch10Config.painPostureAndGuard ? 'ON' : 'OFF'}
              </button>
            </div>

            <button
              type="button"
              aria-pressed={ch10Config.showCapturePoint}
              onClick={() => onCh10Change({ showCapturePoint: !ch10Config.showCapturePoint })}
              className={`w-full py-1 px-2 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                ch10Config.showCapturePoint
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Show Capture Point / CoM
            </button>

            <SliderRow
              id="dbg-ch10-stagger-sens"
              label="Stagger Sensitivity"
              value={ch10Config.staggerSensitivity}
              min={0.3}
              max={2.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh10Change({ staggerSensitivity: v })}
            />
            <SliderRow
              id="dbg-ch10-torso-twist"
              label="Torso Twist Scale"
              value={ch10Config.torsoTwistScale}
              min={0.3}
              max={2.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh10Change({ torsoTwistScale: v })}
            />
            <SliderRow
              id="dbg-ch10-step-dist"
              label="Stumble Step Distance"
              value={ch10Config.stumbleStepDist}
              min={0.15}
              max={0.60}
              step={0.01}
              format={(v) => `${v.toFixed(2)} m`}
              onChange={(v) => onCh10Change({ stumbleStepDist: v })}
            />
            <SliderRow
              id="dbg-ch10-pain-blend"
              label="Pain Posture Blend"
              value={ch10Config.painPostureBlend}
              min={0.0}
              max={1.5}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh10Change({ painPostureBlend: v })}
            />

            <div className="space-y-1 pt-0.5">
              <div className="text-[10px] text-neutral-600 font-medium">1-Click Zone Tests</div>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={() => onCh10TestHit('chest')}
                  className="py-1 px-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium text-neutral-800 cursor-pointer"
                >
                  Test: Chest
                </button>
                <button
                  type="button"
                  onClick={() => onCh10TestHit('shoulderL')}
                  className="py-1 px-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium text-neutral-800 cursor-pointer"
                >
                  Test: L-Shldr
                </button>
                <button
                  type="button"
                  onClick={() => onCh10TestHit('armR')}
                  className="py-1 px-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium text-neutral-800 cursor-pointer"
                >
                  Test: R-Arm
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => onCh10TestHit('kneeL')}
                  className="py-1 px-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium text-neutral-800 cursor-pointer"
                >
                  Test: L-Knee
                </button>
                <button
                  type="button"
                  onClick={() => onCh10TestHit('abdomen')}
                  className="py-1 px-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium text-neutral-800 cursor-pointer"
                >
                  Test: Abdomen
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={onCh10Reset}
              className="w-full py-1 px-2 rounded border border-neutral-300 bg-neutral-50 hover:bg-neutral-100 text-[10px] font-mono-tech uppercase text-neutral-600 cursor-pointer"
            >
              Reset Ch.10
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 9: Target Life, Anatomy & Situational Awareness */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh9Open((v) => !v)}
          aria-expanded={ch9Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.9 Target Life &amp; Anatomy</span>
          <span className="text-neutral-400">{ch9Open ? '−' : '+'}</span>
        </button>

        {ch9Open && (
          <div className="space-y-1.5">
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-2 gap-y-0.5">
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Archetype</span>
                <span ref={ch9TelemetryRefs.archetype} className="font-semibold text-neutral-900 capitalize">casual</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Aware</span>
                <span ref={ch9TelemetryRefs.awareness} className="font-semibold text-neutral-900 capitalize">casual</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Scale</span>
                <span ref={ch9TelemetryRefs.buildScale}>1.00</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Breath</span>
                <span ref={ch9TelemetryRefs.breathBpm}>14 br/m</span>
              </div>
              <div className="flex justify-between gap-1 col-span-2">
                <span className="text-neutral-500">Threat (0–1)</span>
                <span ref={ch9TelemetryRefs.threat}>0.00</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                aria-pressed={ch9Config.awarenessAi}
                onClick={() => onCh9Change({ awarenessAi: !ch9Config.awarenessAi })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch9Config.awarenessAi
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Awareness AI: {ch9Config.awarenessAi ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                aria-pressed={ch9Config.contrappostoEnabled}
                onClick={() => onCh9Change({ contrappostoEnabled: !ch9Config.contrappostoEnabled })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch9Config.contrappostoEnabled
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Contrapposto: {ch9Config.contrappostoEnabled ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                aria-pressed={ch9Config.closeRangeGuard}
                onClick={() => onCh9Change({ closeRangeGuard: !ch9Config.closeRangeGuard })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch9Config.closeRangeGuard
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Hand Guard: {ch9Config.closeRangeGuard ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                aria-pressed={ch9Config.showGazeRay}
                onClick={() => onCh9Change({ showGazeRay: !ch9Config.showGazeRay })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch9Config.showGazeRay
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Show Gaze Ray
              </button>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] text-neutral-600 font-medium">Force Awareness</div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'casual', label: 'Casual' },
                    { id: 'alert', label: 'Alert' },
                    { id: 'threatened', label: 'Threat' },
                  ] as Array<{ id: ForceAwarenessMode; label: string }>
                ).map((mode) => {
                  const active = ch9Config.forceAwareness === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onCh9Change({ forceAwareness: mode.id })}
                      className={`py-1 px-1 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                        active
                          ? 'bg-neutral-900 text-white border-neutral-900'
                          : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <SliderRow
              id="dbg-ch9-breathing-scale"
              label="Breathing Scale"
              value={ch9Config.breathingScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh9Change({ breathingScale: v })}
            />

            <div className="grid grid-cols-2 gap-1 pt-0.5">
              <button
                type="button"
                onClick={onSpawnTarget}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium text-neutral-800 cursor-pointer"
              >
                Spawn Random
              </button>
              <button
                type="button"
                onClick={onCh9Startle}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium text-neutral-800 cursor-pointer"
              >
                Startle Flinch
              </button>
            </div>
            <button
              type="button"
              onClick={onCh9Reset}
              className="w-full py-1 px-2 rounded border border-neutral-300 bg-neutral-50 hover:bg-neutral-100 text-[10px] font-mono-tech uppercase text-neutral-600 cursor-pointer"
            >
              Reset Ch.9
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 8: Weapon Ballistics, Muzzle VFX & Brass Ejection */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh8Open((v) => !v)}
          aria-expanded={ch8Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.8 Ballistics &amp; VFX</span>
          <span className="text-neutral-400">{ch8Open ? '−' : '+'}</span>
        </button>

        {ch8Open && (
          <div className="space-y-1.5">
            {/* Throttled ~10Hz Live Telemetry (direct DOM refs — zero per-frame React state!) */}
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-2 gap-y-0.5">
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Projs</span>
                <span ref={ch8TelemetryRefs.activeProj} className="font-semibold text-neutral-900">0</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Smk/Spk</span>
                <span ref={ch8TelemetryRefs.activeSmokeSparks}>0/0</span>
              </div>
              <div className="flex justify-between gap-1 col-span-2">
                <span className="text-neutral-500">Resting Casings</span>
                <span ref={ch8TelemetryRefs.restingCasings}>0/50</span>
              </div>
              <div className="flex justify-between gap-1 col-span-2">
                <span className="text-neutral-500">Last Impact</span>
                <span ref={ch8TelemetryRefs.lastImpact} className="font-semibold text-neutral-900">—</span>
              </div>
              <div className="flex justify-between gap-1 col-span-2">
                <span className="text-neutral-500">Vel / KE</span>
                <span ref={ch8TelemetryRefs.impactVelKe}>0 m/s · 0%</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  { key: 'showTracerGlint', label: 'Tracer Glint' },
                  { key: 'showSmokeAndSparks', label: 'Smoke/Sparks' },
                  { key: 'showBallisticArcs', label: 'Ballistic Arcs' },
                  { key: 'enablePenetration', label: 'Penetration' },
                  { key: 'enableRicochets', label: 'Floor Grazing Ricochets (<18°)', wide: true },
                ] as const
              ).map((item) => {
                const active = ch8Config[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onCh8Change({ [item.key]: !active })}
                    className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                      'wide' in item && item.wide ? 'col-span-2' : ''
                    } ${
                      active
                        ? 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                    }`}
                  >
                    {item.label}: {active ? 'ON' : 'OFF'}
                  </button>
                );
              })}
            </div>

            <SliderRow
              id="ch8-flash"
              label="Muzzle Flash Intensity"
              value={ch8Config.muzzleFlashIntensity}
              min={0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh8Change({ muzzleFlashIntensity: v })}
            />
            <SliderRow
              id="ch8-smoke"
              label="Smoke Opacity / Density"
              value={ch8Config.smokeDensity}
              min={0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh8Change({ smokeDensity: v })}
            />
            <SliderRow
              id="ch8-eject"
              label="Casing Ejection Force"
              value={ch8Config.casingEjectionForce}
              min={0.5}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh8Change({ casingEjectionForce: v })}
            />
            <SliderRow
              id="ch8-casing-scale"
              label="Casing Scale"
              value={ch8Config.casingScale}
              min={0.7}
              max={1.8}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh8Change({ casingScale: v })}
            />
            <SliderRow
              id="ch8-brass-brightness"
              label="Brass Brightness / Tarnish"
              value={ch8Config.brassBrightness}
              min={0.4}
              max={1.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh8Change({ brassBrightness: v })}
            />
            <SliderRow
              id="ch8-drop"
              label="Bullet Drag / Drop"
              value={ch8Config.bulletDropScale}
              min={0.2}
              max={2.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh8Change({ bulletDropScale: v })}
            />

            <button
              type="button"
              onClick={onCh8Reset}
              className="w-full py-1 px-2 rounded border border-neutral-300 bg-neutral-50 hover:bg-neutral-100 text-[10px] font-mono-tech uppercase tracking-wider cursor-pointer"
            >
              Reset Ch.8 Defaults
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 7: Three-Stage Chaotic Recoil & Handling Instability */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh7Open((v) => !v)}
          aria-expanded={ch7Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.7 Chaotic Recoil</span>
          <span className="text-neutral-400">{ch7Open ? '−' : '+'}</span>
        </button>

        {ch7Open && (
          <div className="space-y-1.5">
            <button
              type="button"
              aria-pressed={ch7Config.enabled}
              onClick={() => onCh7Change({ enabled: !ch7Config.enabled })}
              className={`w-full py-1 px-2 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                ch7Config.enabled
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Ch.7 Chaotic Recoil: {ch7Config.enabled ? 'ON' : 'OFF (Baseline)'}
            </button>

            {/* 1-Click Weapon Feel Presets */}
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'mp5', label: '9×19 MP5' },
                  { id: '556', label: '5.56 Heavy' },
                  { id: '762', label: '7.62 Violent' },
                ] as const
              ).map((p) => {
                const active = ch7Config.preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onCh7Preset(p.id)}
                    className={`py-1 px-1 rounded border text-[9.5px] font-medium leading-tight cursor-pointer ${
                      active
                        ? 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            {/* Throttled ~10Hz Live Telemetry (direct DOM refs — zero per-frame React state!) */}
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-2.5 gap-y-0.5">
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Heat</span>
                <span ref={ch7TelemetryRefs.fireHeat} className="font-semibold text-neutral-900">0.00</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Burst</span>
                <span ref={ch7TelemetryRefs.burstCount}>0</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Stance</span>
                <span ref={ch7TelemetryRefs.stanceMult}>1.00×</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Bolt</span>
                <span ref={ch7TelemetryRefs.boltPhase} className="font-semibold text-neutral-900">Closed</span>
              </div>
              <div className="flex justify-between gap-1 col-span-2">
                <span className="text-neutral-500">Last Kick P/Y/R</span>
                <span ref={ch7TelemetryRefs.lastKick}>0.0 / 0.0 / 0.0°</span>
              </div>
            </div>

            {/* Mini SVG Scatter Plot of last 10 shot kick vectors (yaw, pitch) */}
            <div className="rounded bg-neutral-50 border border-neutral-200 p-1">
              <div className="flex items-center justify-between text-[9px] font-mono-tech text-neutral-500 px-0.5 mb-0.5">
                <span>Kick Scatter (Last 10)</span>
                <span>Yaw × Pitch</span>
              </div>
              <svg
                ref={ch7TelemetryRefs.scatterSvg}
                viewBox="-6 -9 12 10"
                className="w-full h-[64px] bg-white rounded border border-neutral-200/80"
                aria-label="Last 10 recoil kick scatter plot"
              >
                <line x1="-6" y1="0" x2="6" y2="0" stroke="#e5e5e5" strokeWidth="0.08" />
                <line x1="0" y1="-9" x2="0" y2="1" stroke="#e5e5e5" strokeWidth="0.08" />
                <g data-scatter-points="true" />
              </svg>
            </div>

            <SliderRow
              id="dbg-ch7-kick"
              label="Weapon Kick Scale"
              value={ch7Config.weaponKickScale}
              min={0.2}
              max={2.4}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh7Change({ weaponKickScale: v })}
            />
            <SliderRow
              id="dbg-ch7-twist"
              label="Wrist Twist Variance"
              value={ch7Config.wristTwistVariance}
              min={0.0}
              max={2.4}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh7Change({ wristTwistVariance: v })}
            />
            <SliderRow
              id="dbg-ch7-delay"
              label="Camera Delay"
              value={ch7Config.cameraDelayMs}
              min={0}
              max={60}
              step={1}
              format={(v) => `${Math.round(v)} ms`}
              onChange={(v) => onCh7Change({ cameraDelayMs: v })}
            />
            <SliderRow
              id="dbg-ch7-camshock"
              label="Camera Shock Scale"
              value={ch7Config.cameraShockScale}
              min={0.0}
              max={2.4}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh7Change({ cameraShockScale: v })}
            />
            <SliderRow
              id="dbg-ch7-fov"
              label="FOV Punch"
              value={ch7Config.fovPunchDeg}
              min={0.0}
              max={3.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)}°`}
              onChange={(v) => onCh7Change({ fovPunchDeg: v })}
            />
            <SliderRow
              id="dbg-ch7-ramp"
              label="Full-Auto Instability Ramp"
              value={ch7Config.instabilityRamp}
              min={0.0}
              max={2.4}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh7Change({ instabilityRamp: v })}
            />
            <SliderRow
              id="dbg-ch7-boltdip"
              label="Bolt Return Dip"
              value={ch7Config.boltReturnDipScale}
              min={0.0}
              max={2.4}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh7Change({ boltReturnDipScale: v })}
            />
            <SliderRow
              id="dbg-ch7-climb"
              label="Persistent Climb Ratio"
              value={ch7Config.persistentClimbRatio}
              min={0.0}
              max={0.85}
              step={0.02}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onCh7Change({ persistentClimbRatio: v })}
            />
            <SliderRow
              id="dbg-ch7-reldip"
              label="Release Over-Comp Dip"
              value={ch7Config.releaseDipScale}
              min={0.0}
              max={2.4}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh7Change({ releaseDipScale: v })}
            />

            <button
              type="button"
              onClick={onCh7Reset}
              className="w-full py-1 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[10px] font-medium uppercase tracking-wide cursor-pointer"
            >
              Reset Ch.7 Defaults
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 6: Free-Aim Coupling & Close-to-Lens ADS */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh6Open((v) => !v)}
          aria-expanded={ch6Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.6 Free-Aim &amp; ADS</span>
          <span className="text-neutral-400">{ch6Open ? '−' : '+'}</span>
        </button>

        {ch6Open && (
          <div className="space-y-1.5">
            <button
              type="button"
              aria-pressed={ch6Config.enabled}
              onClick={() => onCh6Change({ enabled: !ch6Config.enabled })}
              className={`w-full py-1 px-2 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                ch6Config.enabled
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Free-Aim Coupling: {ch6Config.enabled ? 'ON' : 'OFF (Rigid)'}
            </button>

            {/* Throttled ~10Hz Live Telemetry (direct DOM refs — zero per-frame React state!) */}
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-2.5 gap-y-0.5">
              <div className="flex justify-between gap-1 col-span-2">
                <span className="text-neutral-500">Free Y / P</span>
                <span ref={ch6TelemetryRefs.freeYawPitch} className="font-semibold text-neutral-900">0.0° / 0.0°</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Ellipse R</span>
                <span ref={ch6TelemetryRefs.ellipseR}>0.00</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">ADS</span>
                <span ref={ch6TelemetryRefs.adsPct}>0%</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">FOV Off</span>
                <span ref={ch6TelemetryRefs.fovOffset}>0.0°</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Sweep Roll</span>
                <span ref={ch6TelemetryRefs.sweepRoll}>0.0°</span>
              </div>
              <div className="flex justify-between gap-1 col-span-2">
                <span className="text-neutral-500">Body Transfer</span>
                <span ref={ch6TelemetryRefs.bodyTransfer}>16%</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">RearCap Z</span>
                <span ref={ch6TelemetryRefs.rearCapCamZ} className="font-semibold text-neutral-900">—</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Buttpad Z</span>
                <span ref={ch6TelemetryRefs.buttpadCamZ} className="font-semibold text-neutral-900">—</span>
              </div>
            </div>

            <SliderRow
              id="dbg-ch6-hip-yaw"
              label="Hip Deadzone Yaw"
              value={ch6Config.hipDeadzoneYawDeg}
              min={2.0}
              max={16.0}
              step={0.5}
              format={(v) => `${v.toFixed(1)}°`}
              onChange={(v) => onCh6Change({ hipDeadzoneYawDeg: v })}
            />
            <SliderRow
              id="dbg-ch6-hip-pitch"
              label="Hip Deadzone Pitch"
              value={ch6Config.hipDeadzonePitchDeg}
              min={2.0}
              max={12.0}
              step={0.5}
              format={(v) => `${v.toFixed(1)}°`}
              onChange={(v) => onCh6Change({ hipDeadzonePitchDeg: v })}
            />
            <SliderRow
              id="dbg-ch6-ads-yaw"
              label="ADS Deadzone Yaw"
              value={ch6Config.adsDeadzoneYawDeg}
              min={0.5}
              max={6.0}
              step={0.2}
              format={(v) => `${v.toFixed(1)}°`}
              onChange={(v) => onCh6Change({ adsDeadzoneYawDeg: v })}
            />
            <SliderRow
              id="dbg-ch6-ads-pitch"
              label="ADS Deadzone Pitch"
              value={ch6Config.adsDeadzonePitchDeg}
              min={0.5}
              max={5.0}
              step={0.2}
              format={(v) => `${v.toFixed(1)}°`}
              onChange={(v) => onCh6Change({ adsDeadzonePitchDeg: v })}
            />
            <SliderRow
              id="dbg-ch6-inertia"
              label="Inertia / Lag Scale"
              value={ch6Config.inertiaScale}
              min={0.2}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh6Change({ inertiaScale: v })}
            />
            <SliderRow
              id="dbg-ch6-relief"
              label="ADS Eye Relief (Z)"
              value={ch6Config.adsReliefDist}
              min={0.09}
              max={0.28}
              step={0.005}
              format={(v) => `${v.toFixed(3)} m`}
              onChange={(v) => onCh6Change({ adsReliefDist: v })}
            />
            <SliderRow
              id="dbg-ch6-elevation"
              label="ADS Sight Elevation (Y)"
              value={ch6Config.adsSightOffsetY}
              min={-0.03}
              max={0.03}
              step={0.002}
              format={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(3)} m`}
              onChange={(v) => onCh6Change({ adsSightOffsetY: v })}
            />
            <SliderRow
              id="dbg-ch6-cant"
              label="ADS Subtle Cant (°)"
              value={ch6Config.adsCantRollDeg}
              min={-8.0}
              max={2.0}
              step={0.5}
              format={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}°`}
              onChange={(v) => onCh6Change({ adsCantRollDeg: v })}
            />
            <SliderRow
              id="dbg-ch6-stock-collapse"
              label="Stock Collapse"
              value={ch6Config.stockCollapse}
              min={0.0}
              max={1.0}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onCh6Change({ stockCollapse: v })}
            />
            <SliderRow
              id="dbg-ch6-rear-aperture"
              label="Rear Aperture Width"
              value={ch6Config.rearApertureWidth}
              min={0.8}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh6Change({ rearApertureWidth: v })}
            />
            <SliderRow
              id="dbg-ch6-ads-dof"
              label="ADS Near DoF Scale"
              value={ch6Config.adsNearDofScale}
              min={0.3}
              max={1.2}
              step={0.02}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh6Change({ adsNearDofScale: v })}
            />
            <SliderRow
              id="dbg-ch6-fov"
              label="ADS FOV Offset"
              value={ch6Config.adsFovOffsetDeg}
              min={-16.0}
              max={0.0}
              step={0.5}
              format={(v) => `${v.toFixed(1)}°`}
              onChange={(v) => onCh6Change({ adsFovOffsetDeg: v })}
            />

            <button
              type="button"
              onClick={onCh6Reset}
              className="w-full py-1 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[10px] font-medium uppercase tracking-wide cursor-pointer"
            >
              Reset Ch.6 Defaults
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 5: First-Person Arms, Hands & Articulated Rig */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh5Open((v) => !v)}
          aria-expanded={ch5Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.5 Arms, Hands &amp; Rig</span>
          <span className="text-neutral-400">{ch5Open ? '−' : '+'}</span>
        </button>

        {ch5Open && (
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                aria-pressed={ch5Config.showArms}
                onClick={() => onCh5Change({ showArms: !ch5Config.showArms })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch5Config.showArms
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                Show Arms &amp; Hands
              </button>
              <button
                type="button"
                aria-pressed={ch5Config.showGizmos}
                onClick={() => onCh5Change({ showGizmos: !ch5Config.showGizmos })}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  ch5Config.showGizmos
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                IK &amp; Socket Gizmos
              </button>
            </div>

            {/* Throttled ~10Hz Live Telemetry (direct DOM refs — zero per-frame React state!) */}
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 space-y-0.5">
              <div className="flex justify-between gap-2">
                <span className="text-neutral-500">Action</span>
                <span ref={ch5TelemetryRefs.actionState} className="font-semibold text-neutral-900">none</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-neutral-500">Bolt</span>
                <span ref={ch5TelemetryRefs.boltState}>Closed</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-neutral-500">Trigger Finger</span>
                <span ref={ch5TelemetryRefs.triggerFinger}>Safe</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-neutral-500">Dropped Mags</span>
                <span ref={ch5TelemetryRefs.droppedMags}>0/8</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={onCh5TacticalReload}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
              >
                Tactical Reload
              </button>
              <button
                type="button"
                onClick={onCh5EmptyReload}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
              >
                Empty (HK Slap)
              </button>
              <button
                type="button"
                onClick={onCh5PressCheck}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
              >
                Press-Check (V)
              </button>
              <button
                type="button"
                onClick={onCh5MagCheck}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
              >
                Mag Check (M)
              </button>
              <button
                type="button"
                onClick={onCh5ToggleBoltLock}
                className="col-span-2 py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
              >
                Toggle Bolt Lock
              </button>
            </div>
            <button
              type="button"
              onClick={onCh5ClearDroppedMags}
              className="w-full py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
            >
              Clear Dropped Mags
            </button>

            <SliderRow
              id="dbg-ch5-shoulder"
              label="Shoulder Width"
              value={ch5Config.shoulderWidthScale}
              min={0.7}
              max={1.4}
              step={0.02}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh5Change({ shoulderWidthScale: v })}
            />
            <SliderRow
              id="dbg-ch5-offset"
              label="Weapon Carry Offset Scale"
              value={ch5Config.carryOffsetScale}
              min={0.6}
              max={1.4}
              step={0.02}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh5Change({ carryOffsetScale: v })}
            />
            <SliderRow
              id="dbg-ch5-sprint-cant"
              label="Sprint Low-Ready Cant"
              value={ch5Config.sprintCantScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh5Change({ sprintCantScale: v })}
            />
            <SliderRow
              id="dbg-ch5-fumble"
              label="Ch.3 Tremor / Fumble Scale"
              value={ch5Config.physFumbleScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh5Change({ physFumbleScale: v })}
            />
            <SliderRow
              id="dbg-ch5-glove-lift"
              label="Glove / Sleeve Lift"
              value={ch5Config.gloveSleeveLift}
              min={0.5}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh5Change({ gloveSleeveLift: v })}
            />
            <SliderRow
              id="dbg-ch5-floor-bounce"
              label="Floor Bounce Fill"
              value={ch5Config.floorBounceFill}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh5Change({ floorBounceFill: v })}
            />
            <SliderRow
              id="dbg-ch5-reload-lift"
              label="Reload Height Lift (Y)"
              value={ch5Config.reloadHeightLiftY}
              min={0.0}
              max={0.12}
              step={0.005}
              format={(v) => `${v.toFixed(3)} m`}
              onChange={(v) => onCh5Change({ reloadHeightLiftY: v })}
            />
            <SliderRow
              id="dbg-ch5-reload-shift"
              label="Reload Center Shift (-X)"
              value={ch5Config.reloadCenterShiftX}
              min={0.0}
              max={0.10}
              step={0.005}
              format={(v) => `${v.toFixed(3)} m`}
              onChange={(v) => onCh5Change({ reloadCenterShiftX: v })}
            />
            <SliderRow
              id="dbg-ch5-slap-punch"
              label="HK Slap Punch Scale"
              value={ch5Config.hkSlapPunchScale}
              min={0.4}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh5Change({ hkSlapPunchScale: v })}
            />

            <button
              type="button"
              onClick={onCh5Reset}
              className="w-full py-1 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[10px] font-medium uppercase tracking-wide cursor-pointer"
            >
              Reset Ch.5 Defaults
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 4: Player Locomotion & Body Weight */}
      <div className="mb-2.5 pb-2 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh4Open((v) => !v)}
          aria-expanded={ch4Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.4 Locomotion &amp; Weight</span>
          <span className="text-neutral-400">{ch4Open ? '−' : '+'}</span>
        </button>

        {ch4Open && (
          <div className="space-y-1.5">
            <button
              type="button"
              aria-pressed={ch4Config.enabled}
              onClick={() => onCh4Change({ enabled: !ch4Config.enabled })}
              className={`w-full py-1 px-2 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                ch4Config.enabled
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Weighted Locomotion: {ch4Config.enabled ? 'ON' : 'OFF (Arcade Flat)'}
            </button>

            {/* Throttled ~10Hz Live Telemetry (direct DOM refs — zero per-frame React state!) */}
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-3.5 gap-y-0.5">
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Speed</span>
                <span ref={ch4TelemetryRefs.speed}>0.00 m/s</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Stance</span>
                <span ref={ch4TelemetryRefs.stance} className="font-semibold text-neutral-900">Stand</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Phase</span>
                <span ref={ch4TelemetryRefs.stridePhase}>0.00</span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="text-neutral-500">Lean</span>
                <span ref={ch4TelemetryRefs.leanDeg}>0.0°</span>
              </div>
              <div className="flex justify-between col-span-2">
                <span className="text-neutral-500">Balance Strain</span>
                <span ref={ch4TelemetryRefs.balanceStrain}>0.00</span>
              </div>
            </div>

            <SliderRow
              id="dbg-ch4-walk"
              label="Walk Speed"
              value={ch4Config.walkSpeed}
              min={1.0}
              max={3.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)} m/s`}
              onChange={(v) => onCh4Change({ walkSpeed: v })}
            />
            <SliderRow
              id="dbg-ch4-sprint"
              label="Sprint Speed"
              value={ch4Config.sprintSpeed}
              min={3.2}
              max={6.8}
              step={0.05}
              format={(v) => `${v.toFixed(2)} m/s`}
              onChange={(v) => onCh4Change({ sprintSpeed: v })}
            />
            <SliderRow
              id="dbg-ch4-weight"
              label="Accel / Decel Weight"
              value={ch4Config.accelDecelWeight}
              min={0.3}
              max={2.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh4Change({ accelDecelWeight: v })}
            />
            <SliderRow
              id="dbg-ch4-heel"
              label="Heel-Strike Shock"
              value={ch4Config.heelStrikeShock}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh4Change({ heelStrikeShock: v })}
            />
            <SliderRow
              id="dbg-ch4-sway"
              label="Figure-8 Sway"
              value={ch4Config.figure8Sway}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh4Change({ figure8Sway: v })}
            />
            <SliderRow
              id="dbg-ch4-dip"
              label="Stopping Dip"
              value={ch4Config.stoppingDip}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh4Change({ stoppingDip: v })}
            />
            <SliderRow
              id="dbg-ch4-bank"
              label="Strafe Bank"
              value={ch4Config.strafeBank}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh4Change({ strafeBank: v })}
            />
            <SliderRow
              id="dbg-ch4-lean"
              label="Lean Arc & Roll"
              value={ch4Config.leanArcRoll}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh4Change({ leanArcRoll: v })}
            />
            <SliderRow
              id="dbg-ch4-strain"
              label="Peek Unbalance Strain"
              value={ch4Config.peekUnbalanceStrain}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh4Change({ peekUnbalanceStrain: v })}
            />

            <button
              type="button"
              onClick={onCh4Reset}
              className="w-full py-1 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[10px] font-medium uppercase tracking-wide cursor-pointer"
            >
              Reset Ch.4 Defaults
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 3: Stress, Adrenaline & Physiology System */}
      <div className="mb-3 pb-2.5 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh3Open((v) => !v)}
          aria-expanded={ch3Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.3 Stress &amp; Physiology</span>
          <span className="text-neutral-400">{ch3Open ? '−' : '+'}</span>
        </button>

        {ch3Open && (
          <div className="space-y-2">
            <button
              type="button"
              aria-pressed={ch3Config.enabled}
              onClick={() => onCh3Change({ enabled: !ch3Config.enabled })}
              className={`w-full py-1.5 px-2 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                ch3Config.enabled
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Physiology System: {ch3Config.enabled ? 'ON' : 'OFF (Ch.1 Calm)'}
            </button>

            {/* Throttled ~10Hz Live Telemetry (direct DOM refs — zero per-frame React state!) */}
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1.5 font-mono-tech text-[10px] leading-snug text-neutral-700 grid grid-cols-2 gap-x-2 gap-y-0.5">
              <div className="flex justify-between">
                <span className="text-neutral-500">BPM</span>
                <span ref={ch3TelemetryRefs.bpm}>66</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">State</span>
                <span ref={ch3TelemetryRefs.phase} className="font-semibold text-neutral-900">Calm</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Acute</span>
                <span ref={ch3TelemetryRefs.acute}>0.00</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Base</span>
                <span ref={ch3TelemetryRefs.baseline}>0.00</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">O₂ Debt</span>
                <span ref={ch3TelemetryRefs.o2Debt}>0.00</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Breath</span>
                <span ref={ch3TelemetryRefs.breathRate}>13/m</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Hold</span>
                <span ref={ch3TelemetryRefs.holdReserve}>100%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Tremor</span>
                <span ref={ch3TelemetryRefs.tremor}>0.00</span>
              </div>
            </div>

            {/* Action buttons */}
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={onStartleSpike}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
              >
                +Startle Spike
              </button>
              <button
                type="button"
                onClick={onMaxAdrenaline}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
              >
                Max Adrenaline
              </button>
              <button
                type="button"
                onClick={onExhaust}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
              >
                Exhaust (O₂)
              </button>
              <button
                type="button"
                onClick={onCalmReset}
                className="py-1 px-1.5 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[10px] font-medium cursor-pointer"
              >
                Calm Reset
              </button>
            </div>

            {/* 6 Sliders */}
            <SliderRow
              id="dbg-ch3-sens"
              label="Stress Sensitivity"
              value={ch3Config.stressSensitivity}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh3Change({ stressSensitivity: v })}
            />
            <SliderRow
              id="dbg-ch3-breath"
              label="Breath Heave Scale"
              value={ch3Config.breathHeaveScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh3Change({ breathHeaveScale: v })}
            />
            <SliderRow
              id="dbg-ch3-tremor"
              label="Tremor Scale"
              value={ch3Config.tremorScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh3Change({ tremorScale: v })}
            />
            <SliderRow
              id="dbg-ch3-pulse"
              label="Heartbeat Pulse Scale"
              value={ch3Config.heartbeatPulseScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh3Change({ heartbeatPulseScale: v })}
            />
            <SliderRow
              id="dbg-ch3-optics"
              label="Stress Optics Scale"
              value={ch3Config.stressOpticsScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh3Change({ stressOpticsScale: v })}
            />
            <SliderRow
              id="dbg-ch3-recovery"
              label="Recovery Speed"
              value={ch3Config.recoverySpeed}
              min={0.3}
              max={3.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh3Change({ recoverySpeed: v })}
            />

            <button
              type="button"
              onClick={onCh3Reset}
              className="w-full py-1 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[10px] font-medium uppercase tracking-wide cursor-pointer"
            >
              Reset Ch.3 Defaults
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Chapter 2: Bodycam Optics, Sensor & Post-Process Physics */}
      <div className="mb-3 pb-2.5 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh2Open((v) => !v)}
          aria-expanded={ch2Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.2 Bodycam Optics</span>
          <span className="text-neutral-400">{ch2Open ? '−' : '+'}</span>
        </button>

        {ch2Open && (
          <div className="space-y-2">
            {/* Instant A/B Compare Toggle */}
            <button
              type="button"
              aria-pressed={ch2Config.enabled}
              onClick={() => onCh2Change({ enabled: !ch2Config.enabled })}
              className={`w-full py-1.5 px-2 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                ch2Config.enabled
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Bodycam Optics: {ch2Config.enabled ? 'ON (3-Pass)' : 'OFF (Raw WebGL)'}
            </button>

            {/* Quality Preset */}
            <div>
              <div className="text-[10px] text-neutral-500 mb-1">Quality Preset</div>
              <div className="grid grid-cols-2 gap-1">
                {(['full', 'lite'] as OpticsQuality[]).map((q) => {
                  const active = ch2Config.quality === q;
                  return (
                    <button
                      key={q}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onCh2Change({ quality: q })}
                      className={`py-1 rounded border text-[10px] font-medium uppercase cursor-pointer ${
                        active
                          ? 'bg-neutral-900 text-white border-neutral-900'
                          : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                      }`}
                    >
                      {q === 'full' ? 'Full' : 'Lite'}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Throttled ~10Hz Live Optics Telemetry (direct DOM refs — zero React per-frame state!) */}
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1.5 font-mono-tech text-[10px] leading-snug text-neutral-700">
              <div className="flex justify-between">
                <span className="text-neutral-500">Focus Dist</span>
                <span ref={ch2TelemetryRefs.focusDist}>18.0 m</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Exposure</span>
                <span ref={ch2TelemetryRefs.exposureGain}>1.00×</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Frame MS</span>
                <span ref={ch2TelemetryRefs.frameMs}>0.0 ms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">RT Format</span>
                <span ref={ch2TelemetryRefs.rtFormat}>HalfFloat</span>
              </div>
            </div>

            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={onTestFlashDip}
                className="flex-1 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-medium cursor-pointer"
              >
                Test Flash Dip
              </button>
              <button
                type="button"
                onClick={onCh2Reset}
                className="flex-1 py-1 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[10px] font-medium cursor-pointer"
              >
                Reset Ch.2
              </button>
            </div>

            {/* 13 Optics Sliders */}
            <SliderRow
              id="dbg-ch2-fov"
              label="Wide FOV"
              value={ch2Config.fov}
              min={72}
              max={102}
              step={1}
              format={(v) => `${Math.round(v)}°`}
              onChange={(v) => onCh2Change({ fov: v })}
            />
            <SliderRow
              id="dbg-ch2-k1"
              label="Barrel Distortion (k1)"
              value={ch2Config.k1}
              min={0.0}
              max={0.65}
              step={0.01}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh2Change({ k1: v })}
            />
            <SliderRow
              id="dbg-ch2-zoom"
              label="UV Zoom Crop"
              value={ch2Config.uvZoom}
              min={0.65}
              max={1.05}
              step={0.01}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh2Change({ uvZoom: v })}
            />
            <SliderRow
              id="dbg-ch2-bezel"
              label="Bezel Mask Tightness"
              value={ch2Config.bezelTightness}
              min={0.0}
              max={1.0}
              step={0.02}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh2Change({ bezelTightness: v })}
            />
            <SliderRow
              id="dbg-ch2-rim"
              label="Bezel Rim Bleed"
              value={ch2Config.bezelRimBleed}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh2Change({ bezelRimBleed: v })}
            />
            <SliderRow
              id="dbg-ch2-ca"
              label="Chromatic Aberration"
              value={ch2Config.chromaticAberration}
              min={0.0}
              max={2.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh2Change({ chromaticAberration: v })}
            />
            <SliderRow
              id="dbg-ch2-dof"
              label="DoF Near Blur"
              value={ch2Config.dofBlur}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh2Change({ dofBlur: v })}
            />
            <SliderRow
              id="dbg-ch2-mb-deadzone"
              label="MB Deadzone"
              value={ch2Config.motionBlurDeadzone}
              min={0.0005}
              max={0.012}
              step={0.0005}
              format={(v) => v.toFixed(4)}
              onChange={(v) => onCh2Change({ motionBlurDeadzone: v })}
            />
            <SliderRow
              id="dbg-ch2-mb"
              label="Motion Blur Shutter"
              value={ch2Config.motionBlur}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh2Change({ motionBlur: v })}
            />
            <SliderRow
              id="dbg-ch2-rs"
              label="Rolling Shutter Skew"
              value={ch2Config.rollingShutter}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh2Change({ rollingShutter: v })}
            />
            <SliderRow
              id="dbg-ch2-ae"
              label="Auto-Exposure Strength"
              value={ch2Config.autoExposure}
              min={0.0}
              max={1.5}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh2Change({ autoExposure: v })}
            />
            <SliderRow
              id="dbg-ch2-bloom"
              label="Bloom / Halation"
              value={ch2Config.bloomHalation}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh2Change({ bloomHalation: v })}
            />
            <SliderRow
              id="dbg-ch2-grain"
              label="ISO Grain"
              value={ch2Config.isoGrain}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => onCh2Change({ isoGrain: v })}
            />
            <SliderRow
              id="dbg-ch2-sharpen"
              label="ISP Sharpen"
              value={ch2Config.ispSharpen}
              min={0.0}
              max={1.0}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => onCh2Change({ ispSharpen: v })}
            />
          </div>
        )}
      </div>

      {/* Collapsible Chapter 1: Chest-Mounted Camera Rig */}
      <div className="mb-3 pb-2.5 border-b border-neutral-200">
        <button
          type="button"
          onClick={() => setCh1Open((v) => !v)}
          aria-expanded={ch1Open}
          className="w-full flex items-center justify-between text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800 cursor-pointer mb-1.5"
        >
          <span>Ch.1 Bodycam Mount</span>
          <span className="text-neutral-400">{ch1Open ? '−' : '+'}</span>
        </button>

        {ch1Open && (
          <div className="space-y-2">
            {/* Instant A/B Compare Toggle */}
            <button
              type="button"
              aria-pressed={ch1Config.enabled}
              onClick={() => onCh1Change({ enabled: !ch1Config.enabled })}
              className={`w-full py-1.5 px-2 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                ch1Config.enabled
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
              }`}
            >
              Bodycam Mount: {ch1Config.enabled ? 'ON (Chest)' : 'OFF (1.68m FPS)'}
            </button>

            {/* Mount Side Selector */}
            <div>
              <div className="text-[10px] text-neutral-500 mb-1">Mount Side</div>
              <div className="grid grid-cols-3 gap-1">
                {[
                  { label: 'Left', x: -0.06 },
                  { label: 'Center', x: 0.0 },
                  { label: 'Right', x: 0.06 },
                ].map((opt) => {
                  const active = Math.abs(ch1Config.mountX - opt.x) < 0.005;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onCh1Change({ mountX: opt.x })}
                      className={`py-1 rounded border text-[10px] font-medium cursor-pointer ${
                        active
                          ? 'bg-neutral-900 text-white border-neutral-900'
                          : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Throttled ~10Hz Live Telemetry (direct DOM refs — zero React per-frame state!) */}
            <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1.5 font-mono-tech text-[10px] leading-snug text-neutral-700">
              <div className="flex justify-between">
                <span className="text-neutral-500">Y/P/R</span>
                <span ref={ch1TelemetryRefs.ypr}>0.0 / 0.0 / -1.4°</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">AngVel</span>
                <span ref={ch1TelemetryRefs.angVel}>0.0 °/s</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Breath</span>
                <span ref={ch1TelemetryRefs.breath}>0.00</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Mount</span>
                <span ref={ch1TelemetryRefs.mountPos}>-0.06, 1.36, -0.18</span>
              </div>
            </div>

            {/* Chapter 1 Mount & Spring Sliders */}
            <SliderRow
              id="dbg-ch1-height"
              label="Mount Height (Y)"
              value={ch1Config.mountY}
              min={1.15}
              max={1.65}
              step={0.01}
              format={(v) => `${v.toFixed(2)} m`}
              onChange={(v) => onCh1Change({ mountY: v })}
            />
            <SliderRow
              id="dbg-ch1-arc"
              label="Forward Spine Arc (-Z)"
              value={ch1Config.mountZ}
              min={0.0}
              max={0.32}
              step={0.01}
              format={(v) => `-${v.toFixed(2)} m`}
              onChange={(v) => onCh1Change({ mountZ: v })}
            />
            <SliderRow
              id="dbg-ch1-cant"
              label="Static Strap Cant"
              value={ch1Config.staticStrapCantDeg}
              min={-4.0}
              max={4.0}
              step={0.1}
              format={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}°`}
              onChange={(v) => onCh1Change({ staticStrapCantDeg: v })}
            />
            <SliderRow
              id="dbg-ch1-bank"
              label="Turn Roll Banking"
              value={ch1Config.rollBankScale}
              min={0.0}
              max={2.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)}x`}
              onChange={(v) => onCh1Change({ rollBankScale: v })}
            />
            <SliderRow
              id="dbg-ch1-twist"
              label="Pitch-Coupled Twist"
              value={ch1Config.pitchTwistScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}x`}
              onChange={(v) => onCh1Change({ pitchTwistScale: v })}
            />
            <SliderRow
              id="dbg-ch1-inertia"
              label="Inertia / Lag"
              value={ch1Config.inertiaScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}x`}
              onChange={(v) => onCh1Change({ inertiaScale: v })}
            />
            <SliderRow
              id="dbg-ch1-slop"
              label="Stop-Rebound Slop"
              value={ch1Config.stopSlopScale}
              min={0.0}
              max={2.0}
              step={0.05}
              format={(v) => `${v.toFixed(2)}x`}
              onChange={(v) => onCh1Change({ stopSlopScale: v })}
            />
            <SliderRow
              id="dbg-ch1-drift"
              label="Idle Drift / Breathing"
              value={ch1Config.idleDriftScale}
              min={0.0}
              max={2.5}
              step={0.05}
              format={(v) => `${v.toFixed(2)}x`}
              onChange={(v) => onCh1Change({ idleDriftScale: v })}
            />

            <button
              type="button"
              onClick={onCh1Reset}
              className="w-full py-1 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[10px] font-medium uppercase tracking-wide cursor-pointer"
            >
              Reset Ch.1 Defaults
            </button>
          </div>
        )}
      </div>

      {/* Time Scale + Step Frame */}
      <div className="mb-3">
        <div className="flex items-center justify-between mb-1">
          <label htmlFor="dbg-timescale" className="text-[11px] text-neutral-600">
            Time Scale
          </label>
          <span className="font-mono-tech text-[11px]">{params.timeScale.toFixed(2)}x</span>
        </div>
        <input
          id="dbg-timescale"
          type="range"
          min={0.05}
          max={1.0}
          step={0.05}
          value={params.timeScale}
          onChange={(e) => onChange({ timeScale: parseFloat(e.target.value) })}
          className="w-full accent-neutral-900"
        />
        <div className="flex gap-1.5 mt-1.5">
          <button
            type="button"
            onClick={() => onChange({ physicsPaused: !params.physicsPaused })}
            className={`flex-1 py-1 rounded border text-[11px] font-medium cursor-pointer ${
              params.physicsPaused
                ? 'bg-[#b91c1c] text-white border-[#b91c1c]'
                : 'bg-neutral-100 text-neutral-800 border-neutral-300 hover:bg-neutral-200'
            }`}
          >
            {params.physicsPaused ? 'Resume Sim' : 'Freeze Sim'}
          </button>
          <button
            type="button"
            onClick={onStepFrame}
            className="flex-1 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[11px] font-medium cursor-pointer"
          >
            Step 1/120s
          </button>
        </div>
      </div>

      {/* Optics & Sighting Toggles */}
      <div className="mb-3 pt-2 border-t border-neutral-200">
        <div className="text-[10px] font-mono-tech uppercase tracking-wider text-neutral-500 mb-1.5">
          Optics &amp; Sighting
        </div>
        <div className="grid grid-cols-3 gap-1.5 mb-2">
          {[
            { key: 'opticsEnabled', label: 'Optics' },
            { key: 'showCrosshair', label: 'Crosshair' },
            { key: 'showLaser', label: 'Laser' },
          ].map(({ key, label }) => {
            const active = Boolean(params[key as keyof SimParams]);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => onChange({ [key]: !active } as Partial<SimParams>)}
                className={`py-1 px-1.5 rounded border text-[10px] font-medium cursor-pointer ${
                  active
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <SliderRow
          id="dbg-fov"
          label="Bodycam FOV"
          value={ch2Config.fov}
          min={72}
          max={102}
          step={1}
          format={(v) => `${Math.round(v)}°`}
          onChange={(v) => onCh2Change({ fov: v })}
        />
      </div>

      {/* Wireframe Overlays */}
      <div className="mb-3 pt-2 border-t border-neutral-200">
        <div className="text-[10px] font-mono-tech uppercase tracking-wider text-neutral-500 mb-1.5">
          Wireframe Overlays
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {[
            { key: 'showHitboxes', label: 'Hitboxes' },
            { key: 'showJoints', label: 'Joints' },
            { key: 'showCom', label: 'CoM' },
            { key: 'showRays', label: 'Last 5 Rays' },
            { key: 'showHitLabels', label: 'Hit Labels' },
          ].map(({ key, label }) => {
            const active = Boolean(params[key as keyof SimParams]);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => onChange({ [key]: !active } as Partial<SimParams>)}
                className={`py-1 px-2 rounded border text-[11px] font-medium cursor-pointer ${
                  active
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-100'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live Physics Sliders */}
      <div className="space-y-2 pt-2 border-t border-neutral-200 mb-3">
        <SliderRow
          id="dbg-gravity"
          label="Gravity"
          value={params.gravity}
          min={-20}
          max={-1}
          step={0.1}
          format={(v) => `${v.toFixed(1)} m/s²`}
          onChange={(v) => onChange({ gravity: v })}
        />
        <SliderRow
          id="dbg-impulse"
          label="Bullet Impulse"
          value={params.bulletImpulse}
          min={4}
          max={45}
          step={0.5}
          format={(v) => `${v.toFixed(1)} N·s`}
          onChange={(v) => onChange({ bulletImpulse: v })}
        />
        <SliderRow
          id="dbg-corpse-impulse"
          label="Corpse Impulse Scale"
          value={params.corpseImpulseScale}
          min={0.05}
          max={1.0}
          step={0.01}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => onChange({ corpseImpulseScale: v })}
        />
        <SliderRow
          id="dbg-head-torque"
          label="Head Torque Scale"
          value={params.headTorqueScale}
          min={0.2}
          max={1.5}
          step={0.05}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => onChange({ headTorqueScale: v })}
        />
        <SliderRow
          id="dbg-corpse-ground-damping"
          label="Corpse Ground Damping"
          value={params.corpseGroundDamping}
          min={0.2}
          max={1.0}
          step={0.02}
          format={(v) => v.toFixed(2)}
          onChange={(v) => onChange({ corpseGroundDamping: v })}
        />
        <SliderRow
          id="dbg-damping"
          label="Joint Damping"
          value={params.jointDamping}
          min={0.1}
          max={0.9}
          step={0.02}
          format={(v) => v.toFixed(2)}
          onChange={(v) => onChange({ jointDamping: v })}
        />
        <SliderRow
          id="dbg-decay"
          label="Muscle Decay Time"
          value={params.muscleDecayTime}
          min={0.2}
          max={1.0}
          step={0.02}
          format={(v) => `${v.toFixed(2)}s`}
          onChange={(v) => onChange({ muscleDecayTime: v })}
        />
        <SliderRow
          id="dbg-recoil"
          label="Recoil Strength"
          value={params.recoilStrength}
          min={0}
          max={2.0}
          step={0.05}
          format={(v) => `${v.toFixed(2)}x`}
          onChange={(v) => onChange({ recoilStrength: v })}
        />
      </div>

      {/* Testing Actions */}
      <div className="pt-2 border-t border-neutral-200 space-y-1.5">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ keepCorpses: !params.keepCorpses })}
            className={`flex-1 py-1 rounded border text-[11px] font-medium cursor-pointer ${
              params.keepCorpses
                ? 'bg-neutral-900 text-white border-neutral-900'
                : 'bg-white text-neutral-700 border-neutral-300'
            }`}
          >
            Corpses: {params.keepCorpses ? `ON (${corpseCount})` : 'OFF'}
          </button>
          <button
            type="button"
            onClick={() => onChange({ fireMode: params.fireMode === 'semi' ? 'auto' : 'semi' })}
            className="flex-1 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[11px] font-medium uppercase cursor-pointer"
          >
            Mode: {params.fireMode}
          </button>
        </div>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={onSpawnTarget}
            className="flex-1 py-1 rounded border border-neutral-300 bg-neutral-100 hover:bg-neutral-200 text-[11px] font-medium cursor-pointer"
          >
            Spawn Target
          </button>
          <button
            type="button"
            onClick={onClearPools}
            className="flex-1 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[11px] font-medium cursor-pointer"
          >
            Clear Pools
          </button>
        </div>

        {/* Fix Ch.2 Ragdoll Integrity Monitor */}
        <div className="pt-2 mt-2 border-t border-neutral-200 space-y-1.5">
          <div className="text-[10px] font-mono-tech font-semibold uppercase tracking-wider text-neutral-800">
            Fix Ch.2 Ragdoll Integrity
          </div>
          <div className="rounded bg-neutral-100/90 border border-neutral-200 px-2 py-1 font-mono-tech text-[10px] leading-snug text-neutral-700 space-y-0.5">
            <div className="flex justify-between gap-1">
              <span className="text-neutral-500">Max Joint Error</span>
              <span ref={ragdollIntegrityRefs.maxJointError} className="font-semibold text-neutral-900">0.00 cm</span>
            </div>
            <div className="flex justify-between gap-1">
              <span className="text-neutral-500">Socket Clamps</span>
              <span ref={ragdollIntegrityRefs.socketClamps}>0</span>
            </div>
            <div className="flex justify-between gap-1">
              <span className="text-neutral-500">Blocked Double-Kills</span>
              <span ref={ragdollIntegrityRefs.blockedDoubleKills}>0</span>
            </div>
            <div className="flex justify-between gap-1">
              <span className="text-neutral-500">Corpse Pool</span>
              <span ref={ragdollIntegrityRefs.corpsePool}>0 / 5</span>
            </div>
          </div>
          <button
            id="dbg-rollover-burst-test"
            type="button"
            onClick={onRolloverBurstTest}
            className="w-full py-1 px-2 rounded border border-neutral-900 bg-neutral-900 hover:bg-neutral-800 text-white text-[10px] font-medium uppercase tracking-wide cursor-pointer transition-colors"
          >
            Kill &amp; Rollover Burst Test (×7)
          </button>
        </div>
      </div>
    </aside>
  );
}

function SliderRow({
  id,
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between mb-0.5">
        <label htmlFor={id} className="text-[11px] text-neutral-600">
          {label}
        </label>
        <span className="font-mono-tech text-[11px]">{format(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full accent-neutral-900"
      />
    </div>
  );
}
