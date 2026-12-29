import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, RotateCcw, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  DebugPanel,
  type Ch1TelemetryRefs,
  type Ch2TelemetryRefs,
  type Ch3TelemetryRefs,
  type Ch4TelemetryRefs,
  type Ch5TelemetryRefs,
  type Ch6TelemetryRefs,
  type Ch7TelemetryRefs,
  type Ch8TelemetryRefs,
  type Ch9TelemetryRefs,
  type Ch10TelemetryRefs,
  type Ch11TelemetryRefs,
  type Ch12TelemetryRefs,
  type Ch13TelemetryRefs,
  type Ch14PreviewKind,
  type Ch14TelemetryRefs,
  type RagdollIntegrityTelemetryRefs,
} from './components/DebugPanel';
import {
  DEFAULT_CH1_MOUNT_CONFIG,
  type BodycamMountConfig,
  type BodycamTelemetry,
} from './camera/bodycamRig';
import {
  DEFAULT_CH2_OPTICS_CONFIG,
  type Ch2OpticsConfig,
  type Ch2OpticsTelemetry,
} from './camera/bodycamOptics';
import {
  DEFAULT_CH3_PHYSIOLOGY_CONFIG,
  type Ch3PhysiologyConfig,
  type PhysiologySnapshot,
} from './player/physiologySystem';
import {
  DEFAULT_CH4_LOCOMOTION_CONFIG,
  type Ch4LocomotionConfig,
  type LocomotionSnapshot,
} from './player/locomotionSystem';
import {
  DEFAULT_CH5_RIG_CONFIG,
  type Ch5RigConfig,
} from './weapon/ch5RigLogic';
import {
  DEFAULT_CH6_FREE_AIM_CONFIG,
  type Ch6FreeAimConfig,
  type FreeAimTelemetry,
} from './weapon/freeAimController';
import {
  DEFAULT_CH7_RECOIL_CONFIG,
  type Ch7RecoilConfig,
  type Ch7RecoilTelemetry,
  type RecoilPresetId,
  type ShotScatterPoint,
} from './weapon/recoilSystem';
import {
  DEFAULT_CH8_CONFIG,
  type Ch8Config,
  type Ch8Telemetry,
} from './weapon/ballistics';
import { SimulationEngine, type Ch5Telemetry, type FastHudFrame } from './sim/SimulationEngine';
import type { RagdollIntegrityTelemetry } from './sim/ragdollIntegrity';
import {
  DEFAULT_CH9_TARGET_CONFIG,
  type Ch9TargetConfig,
  type Ch9Telemetry,
} from './target/targetLife';
import {
  DEFAULT_CH10_CONFIG,
  type Ch10HitReactionConfig,
  type Ch10Telemetry,
  type TestHitZone,
} from './target/hitReactions';
import {
  DEFAULT_CH11_CONFIG,
  type Ch11DeathConfig,
  type Ch11Telemetry,
  type DeathProfileId,
} from './target/deathProfiles';
import {
  DEFAULT_CH12_CONFIG,
  type Ch12BloodConfig,
  type Ch12Telemetry,
} from './target/bloodMath';
import {
  DEFAULT_CH13_CONFIG,
  type Ch13MicConfig,
  type Ch13Telemetry,
} from './audio/bodycamAudioMath';
import {
  DEFAULT_CH14_CONFIG,
  type Ch14FoleyConfig,
  type Ch14Telemetry,
} from './audio/weaponFoleyMath';
import {
  DEFAULT_SIM_PARAMS,
  MAX_AMMO,
  type DiscreteHudState,
  type GameMode,
  type HudPreset,
  type SimParams,
} from './sim/config';

const INITIAL_DISCRETE: DiscreteHudState = {
  mode: 'title',
  ammo: MAX_AMMO,
  maxAmmo: MAX_AMMO,
  isReloading: false,
  fireMode: 'semi',
  shots: 0,
  hits: 0,
  kills: 0,
  headshots: 0,
  targetHp: 100,
  targetAlive: true,
  corpseCount: 0,
  muted: false,
  debugOpen: false,
  showHitLabels: false,
  bodycamMode: true,
  opticsEnabled: true,
  showCrosshair: false,
  showLaser: false,
  hudPreset: 'zero',
  bodycamStamp: false,
  bodycamStampOpacity: 0.85,
  lastHitPart: null,
  lastHitHeadshot: false,
};

export default function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SimulationEngine | null>(null);

  // Direct DOM refs updated straight from the RAF loop (zero React re-renders per frame/shot!)
  const crosshairRef = useRef<HTMLDivElement | null>(null);
  const topTickRef = useRef<HTMLSpanElement | null>(null);
  const bottomTickRef = useRef<HTMLSpanElement | null>(null);
  const leftTickRef = useRef<HTMLSpanElement | null>(null);
  const rightTickRef = useRef<HTMLSpanElement | null>(null);
  const hitMarkerRef = useRef<HTMLDivElement | null>(null);
  const hitMarkerSvgRef = useRef<SVGSVGElement | null>(null);
  const partLabelRef = useRef<HTMLDivElement | null>(null);
  const distanceRef = useRef<HTMLDivElement | null>(null);
  const ammoValueRef = useRef<HTMLDivElement | null>(null);
  const ammoSubRef = useRef<HTMLDivElement | null>(null);
  const hpFillRef = useRef<HTMLDivElement | null>(null);
  const hpLabelRef = useRef<HTMLDivElement | null>(null);
  const hintRef = useRef<HTMLParagraphElement | null>(null);
  const flareRef = useRef<HTMLDivElement | null>(null);
  const stampRef = useRef<HTMLDivElement | null>(null);
  const telYprRef = useRef<HTMLSpanElement | null>(null);
  const telAngVelRef = useRef<HTMLSpanElement | null>(null);
  const telBreathRef = useRef<HTMLSpanElement | null>(null);
  const telMountPosRef = useRef<HTMLSpanElement | null>(null);
  const ch1TelemetryRefs = useMemo<Ch1TelemetryRefs>(
    () => ({
      ypr: telYprRef,
      angVel: telAngVelRef,
      breath: telBreathRef,
      mountPos: telMountPosRef,
    }),
    [],
  );

  const telFocusDistRef = useRef<HTMLSpanElement | null>(null);
  const telExpGainRef = useRef<HTMLSpanElement | null>(null);
  const telFrameMsRef = useRef<HTMLSpanElement | null>(null);
  const telRtFormatRef = useRef<HTMLSpanElement | null>(null);
  const ch2TelemetryRefs = useMemo<Ch2TelemetryRefs>(
    () => ({
      focusDist: telFocusDistRef,
      exposureGain: telExpGainRef,
      frameMs: telFrameMsRef,
      rtFormat: telRtFormatRef,
    }),
    [],
  );

  const telBpmRef = useRef<HTMLSpanElement | null>(null);
  const telAcuteRef = useRef<HTMLSpanElement | null>(null);
  const telBaseRef = useRef<HTMLSpanElement | null>(null);
  const telO2Ref = useRef<HTMLSpanElement | null>(null);
  const telBreathRateRef = useRef<HTMLSpanElement | null>(null);
  const telHoldRef = useRef<HTMLSpanElement | null>(null);
  const telTremorRef = useRef<HTMLSpanElement | null>(null);
  const telPhaseRef = useRef<HTMLSpanElement | null>(null);
  const ch3TelemetryRefs = useMemo<Ch3TelemetryRefs>(
    () => ({
      bpm: telBpmRef,
      acute: telAcuteRef,
      baseline: telBaseRef,
      o2Debt: telO2Ref,
      breathRate: telBreathRateRef,
      holdReserve: telHoldRef,
      tremor: telTremorRef,
      phase: telPhaseRef,
    }),
    [],
  );

  const telSpeedRef = useRef<HTMLSpanElement | null>(null);
  const telStanceRef = useRef<HTMLSpanElement | null>(null);
  const telStridePhaseRef = useRef<HTMLSpanElement | null>(null);
  const telLeanDegRef = useRef<HTMLSpanElement | null>(null);
  const telStrainRef = useRef<HTMLSpanElement | null>(null);
  const ch4TelemetryRefs = useMemo<Ch4TelemetryRefs>(
    () => ({
      speed: telSpeedRef,
      stance: telStanceRef,
      stridePhase: telStridePhaseRef,
      leanDeg: telLeanDegRef,
      balanceStrain: telStrainRef,
    }),
    [],
  );

  const telActionStateRef = useRef<HTMLSpanElement | null>(null);
  const telBoltStateRef = useRef<HTMLSpanElement | null>(null);
  const telTriggerFingerRef = useRef<HTMLSpanElement | null>(null);
  const telDroppedMagsRef = useRef<HTMLSpanElement | null>(null);
  const ch5TelemetryRefs = useMemo<Ch5TelemetryRefs>(
    () => ({
      actionState: telActionStateRef,
      boltState: telBoltStateRef,
      triggerFinger: telTriggerFingerRef,
      droppedMags: telDroppedMagsRef,
    }),
    [],
  );

  const telFreeYawPitchRef = useRef<HTMLSpanElement | null>(null);
  const telEllipseRRef = useRef<HTMLSpanElement | null>(null);
  const telAdsPctRef = useRef<HTMLSpanElement | null>(null);
  const telFovOffsetRef = useRef<HTMLSpanElement | null>(null);
  const telSweepRollRef = useRef<HTMLSpanElement | null>(null);
  const telBodyTransferRef = useRef<HTMLSpanElement | null>(null);
  const telRearCapCamZRef = useRef<HTMLSpanElement | null>(null);
  const telButtpadCamZRef = useRef<HTMLSpanElement | null>(null);
  const ch6TelemetryRefs = useMemo<Ch6TelemetryRefs>(
    () => ({
      freeYawPitch: telFreeYawPitchRef,
      ellipseR: telEllipseRRef,
      adsPct: telAdsPctRef,
      fovOffset: telFovOffsetRef,
      sweepRoll: telSweepRollRef,
      bodyTransfer: telBodyTransferRef,
      rearCapCamZ: telRearCapCamZRef,
      buttpadCamZ: telButtpadCamZRef,
    }),
    [],
  );

  const telFireHeatRef = useRef<HTMLSpanElement | null>(null);
  const telBurstCountRef = useRef<HTMLSpanElement | null>(null);
  const telStanceMultRef = useRef<HTMLSpanElement | null>(null);
  const telBoltPhaseRef = useRef<HTMLSpanElement | null>(null);
  const telLastKickRef = useRef<HTMLSpanElement | null>(null);
  const telScatterSvgRef = useRef<SVGSVGElement | null>(null);
  const ch7TelemetryRefs = useMemo<Ch7TelemetryRefs>(
    () => ({
      fireHeat: telFireHeatRef,
      burstCount: telBurstCountRef,
      stanceMult: telStanceMultRef,
      boltPhase: telBoltPhaseRef,
      lastKick: telLastKickRef,
      scatterSvg: telScatterSvgRef,
    }),
    [],
  );

  const telActiveProjRef = useRef<HTMLSpanElement | null>(null);
  const telActiveSmokeSparksRef = useRef<HTMLSpanElement | null>(null);
  const telRestingCasingsRef = useRef<HTMLSpanElement | null>(null);
  const telLastImpactRef = useRef<HTMLSpanElement | null>(null);
  const telImpactVelKeRef = useRef<HTMLSpanElement | null>(null);
  const ch8TelemetryRefs = useMemo<Ch8TelemetryRefs>(
    () => ({
      activeProj: telActiveProjRef,
      activeSmokeSparks: telActiveSmokeSparksRef,
      restingCasings: telRestingCasingsRef,
      lastImpact: telLastImpactRef,
      impactVelKe: telImpactVelKeRef,
    }),
    [],
  );

  const telMaxJointErrorRef = useRef<HTMLSpanElement | null>(null);
  const telSocketClampsRef = useRef<HTMLSpanElement | null>(null);
  const telBlockedDoubleKillsRef = useRef<HTMLSpanElement | null>(null);
  const telCorpsePoolRef = useRef<HTMLSpanElement | null>(null);
  const ragdollIntegrityRefs = useMemo<RagdollIntegrityTelemetryRefs>(
    () => ({
      maxJointError: telMaxJointErrorRef,
      socketClamps: telSocketClampsRef,
      blockedDoubleKills: telBlockedDoubleKillsRef,
      corpsePool: telCorpsePoolRef,
    }),
    [],
  );

  const telCh9ArchetypeRef = useRef<HTMLSpanElement | null>(null);
  const telCh9AwarenessRef = useRef<HTMLSpanElement | null>(null);
  const telCh9BuildScaleRef = useRef<HTMLSpanElement | null>(null);
  const telCh9BreathBpmRef = useRef<HTMLSpanElement | null>(null);
  const telCh9ThreatRef = useRef<HTMLSpanElement | null>(null);
  const ch9TelemetryRefs = useMemo<Ch9TelemetryRefs>(
    () => ({
      archetype: telCh9ArchetypeRef,
      awareness: telCh9AwarenessRef,
      buildScale: telCh9BuildScaleRef,
      breathBpm: telCh9BreathBpmRef,
      threat: telCh9ThreatRef,
    }),
    [],
  );

  const telCh10StaggerRef = useRef<HTMLSpanElement | null>(null);
  const telCh10InjuryRef = useRef<HTMLSpanElement | null>(null);
  const telCh10LegsRef = useRef<HTMLSpanElement | null>(null);
  const telCh10StanceRef = useRef<HTMLSpanElement | null>(null);
  const telCh10WoundZoneRef = useRef<HTMLSpanElement | null>(null);
  const ch10TelemetryRefs = useMemo<Ch10TelemetryRefs>(
    () => ({
      stagger: telCh10StaggerRef,
      injury: telCh10InjuryRef,
      legs: telCh10LegsRef,
      stance: telCh10StanceRef,
      woundZone: telCh10WoundZoneRef,
    }),
    [],
  );
  const telCh11ProfileRef = useRef<HTMLSpanElement | null>(null);
  const telCh11ToneRef = useRef<HTMLSpanElement | null>(null);
  const telCh11FallSideRef = useRef<HTMLSpanElement | null>(null);
  const telCh11PmTimerRef = useRef<HTMLSpanElement | null>(null);
  const telCh11JointErrRef = useRef<HTMLSpanElement | null>(null);
  const ch11TelemetryRefs = useMemo<Ch11TelemetryRefs>(
    () => ({
      profile: telCh11ProfileRef,
      muscleTone: telCh11ToneRef,
      fallSide: telCh11FallSideRef,
      postMortemTimer: telCh11PmTimerRef,
      maxJointErr: telCh11JointErrRef,
    }),
    [],
  );
  const telCh12MistStreaksRef = useRef<HTMLSpanElement | null>(null);
  const telCh12DecalsRef = useRef<HTMLSpanElement | null>(null);
  const telCh12SmearsRef = useRef<HTMLSpanElement | null>(null);
  const telCh12PoolsRef = useRef<HTMLSpanElement | null>(null);
  const telCh12WoundsRef = useRef<HTMLSpanElement | null>(null);
  const ch12TelemetryRefs = useMemo<Ch12TelemetryRefs>(
    () => ({
      mistStreaks: telCh12MistStreaksRef,
      groundDecals: telCh12DecalsRef,
      dragSmears: telCh12SmearsRef,
      activePools: telCh12PoolsRef,
      localWounds: telCh12WoundsRef,
    }),
    [],
  );
  const telCh13AgcGainRef = useRef<HTMLSpanElement | null>(null);
  const telCh13MuffleRef = useRef<HTMLSpanElement | null>(null);
  const telCh13VoicesRef = useRef<HTMLSpanElement | null>(null);
  const telCh13PeakRef = useRef<HTMLSpanElement | null>(null);
  const ch13TelemetryRefs = useMemo<Ch13TelemetryRefs>(
    () => ({
      agcGainDb: telCh13AgcGainRef,
      muffleHz: telCh13MuffleRef,
      activeGunVoices: telCh13VoicesRef,
      clipPeak: telCh13PeakRef,
    }),
    [],
  );
  const telCh14CasingRef = useRef<HTMLSpanElement | null>(null);
  const telCh14MagRef = useRef<HTMLSpanElement | null>(null);
  const telCh14FoleyRef = useRef<HTMLSpanElement | null>(null);
  const ch14TelemetryRefs = useMemo<Ch14TelemetryRefs>(
    () => ({
      casingPings: telCh14CasingRef,
      magClatters: telCh14MagRef,
      foleyVoices: telCh14FoleyRef,
    }),
    [],
  );

  const initialMode: GameMode =
    typeof window !== 'undefined' && window.location.search.includes('autostart=1')
      ? 'playing'
      : 'title';

  const [hud, setHud] = useState<DiscreteHudState>({ ...INITIAL_DISCRETE, mode: initialMode });
  const [params, setParams] = useState<SimParams>({ ...DEFAULT_SIM_PARAMS });
  const [ch1Config, setCh1Config] = useState<BodycamMountConfig>({ ...DEFAULT_CH1_MOUNT_CONFIG });
  const [ch2Config, setCh2Config] = useState<Ch2OpticsConfig>({ ...DEFAULT_CH2_OPTICS_CONFIG });
  const [ch3Config, setCh3Config] = useState<Ch3PhysiologyConfig>({ ...DEFAULT_CH3_PHYSIOLOGY_CONFIG });
  const [ch4Config, setCh4Config] = useState<Ch4LocomotionConfig>({ ...DEFAULT_CH4_LOCOMOTION_CONFIG });
  const [ch5Config, setCh5Config] = useState<Ch5RigConfig>({ ...DEFAULT_CH5_RIG_CONFIG });
  const [ch6Config, setCh6Config] = useState<Ch6FreeAimConfig>({ ...DEFAULT_CH6_FREE_AIM_CONFIG });
  const [ch7Config, setCh7Config] = useState<Ch7RecoilConfig>({ ...DEFAULT_CH7_RECOIL_CONFIG });
  const [ch8Config, setCh8Config] = useState<Ch8Config>({ ...DEFAULT_CH8_CONFIG });
  const [ch9Config, setCh9Config] = useState<Ch9TargetConfig>({ ...DEFAULT_CH9_TARGET_CONFIG });
  const [ch10Config, setCh10Config] = useState<Ch10HitReactionConfig>({ ...DEFAULT_CH10_CONFIG });
  const [ch11Config, setCh11Config] = useState<Ch11DeathConfig>({ ...DEFAULT_CH11_CONFIG });
  const [ch12Config, setCh12Config] = useState<Ch12BloodConfig>({ ...DEFAULT_CH12_CONFIG });
  const [ch13Config, setCh13Config] = useState<Ch13MicConfig>({ ...DEFAULT_CH13_CONFIG });
  const [ch14Config, setCh14Config] = useState<Ch14FoleyConfig>({ ...DEFAULT_CH14_CONFIG });
  const [showKeybindPeek, setShowKeybindPeek] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const applyFastHud = useCallback((f: FastHudFrame) => {
    const gap = Math.round(6 + f.spread * 18);
    if (crosshairRef.current) {
      crosshairRef.current.style.opacity = f.isAiming ? '0' : '1';
    }
    if (topTickRef.current) topTickRef.current.style.top = `${-(gap + 6)}px`;
    if (bottomTickRef.current) bottomTickRef.current.style.top = `${gap}px`;
    if (leftTickRef.current) leftTickRef.current.style.left = `${-(gap + 6)}px`;
    if (rightTickRef.current) rightTickRef.current.style.left = `${gap}px`;

    if (hitMarkerRef.current) {
      hitMarkerRef.current.style.opacity = f.hitMarkerActive ? '1' : '0';
    }
    if (hitMarkerSvgRef.current) {
      hitMarkerSvgRef.current.setAttribute('stroke-width', f.hitMarkerHeadshot ? '2.8' : '2.2');
    }

    if (partLabelRef.current) {
      partLabelRef.current.textContent = f.hitPartLabel;
      partLabelRef.current.style.opacity = String(f.hitPartOpacity);
      partLabelRef.current.style.color = f.hitMarkerHeadshot ? '#b91c1c' : '#404040';
      partLabelRef.current.style.fontWeight = f.hitMarkerHeadshot ? '600' : '400';
    }

    if (distanceRef.current) {
      distanceRef.current.textContent = `${f.distance}m`;
    }
    if (ammoValueRef.current) {
      ammoValueRef.current.textContent = f.isReloading ? 'RLD' : String(f.ammo);
      ammoValueRef.current.style.color = f.isReloading
        ? '#a3a3a3'
        : f.ammo <= 5
          ? '#b91c1c'
          : '#171717';
    }
    if (ammoSubRef.current) {
      ammoSubRef.current.textContent =
        f.ammo === 0 && !f.isReloading ? 'PRESS R TO RELOAD' : '9×19MM MAG';
    }
    if (hpFillRef.current) {
      hpFillRef.current.style.width = `${Math.max(0, Math.min(100, f.targetHp))}%`;
    }
    if (hpLabelRef.current) {
      hpLabelRef.current.textContent = f.targetAlive ? `${f.targetHp} HP` : 'DOWN';
    }
    if (hintRef.current) {
      hintRef.current.style.opacity = f.isAiming ? '0.2' : '0.85';
    }
    if (flareRef.current) {
      flareRef.current.style.opacity = f.exposureFlare > 0.01 ? String((f.exposureFlare * 0.16).toFixed(3)) : '0';
    }
  }, []);

  const applyCh1Telemetry = useCallback((t: BodycamTelemetry) => {
    if (telYprRef.current) {
      telYprRef.current.textContent = `${t.yawDeg.toFixed(1)} / ${t.pitchDeg.toFixed(1)} / ${t.rollDeg.toFixed(1)}°`;
    }
    if (telAngVelRef.current) {
      telAngVelRef.current.textContent = `${t.angVelDeg.toFixed(1)} °/s`;
    }
    if (telBreathRef.current) {
      telBreathRef.current.textContent = t.breath.toFixed(2);
    }
    if (telMountPosRef.current) {
      telMountPosRef.current.textContent = `${t.mountX.toFixed(2)}, ${t.mountY.toFixed(2)}, ${t.mountZ.toFixed(2)}`;
    }
  }, []);

  const applyCh2Telemetry = useCallback((t: Ch2OpticsTelemetry) => {
    if (telFocusDistRef.current) {
      telFocusDistRef.current.textContent = `${t.focusDist.toFixed(1)} m`;
    }
    if (telExpGainRef.current) {
      telExpGainRef.current.textContent = `${t.exposureGain.toFixed(2)}×`;
    }
    if (telFrameMsRef.current) {
      telFrameMsRef.current.textContent = `${t.frameMs.toFixed(1)} ms`;
    }
    if (telRtFormatRef.current) {
      telRtFormatRef.current.textContent = t.rtFormat;
    }
  }, []);

  const applyCh3Telemetry = useCallback((s: PhysiologySnapshot) => {
    if (telBpmRef.current) telBpmRef.current.textContent = `${Math.round(s.bpm)}`;
    if (telAcuteRef.current) telAcuteRef.current.textContent = s.acuteSpike.toFixed(2);
    if (telBaseRef.current) telBaseRef.current.textContent = s.baselineStress.toFixed(2);
    if (telO2Ref.current) telO2Ref.current.textContent = s.oxygenDebt.toFixed(2);
    if (telBreathRateRef.current) telBreathRateRef.current.textContent = `${Math.round(s.breathRateBpm)}/m`;
    if (telHoldRef.current) telHoldRef.current.textContent = `${Math.round(s.holdBreathReserve * 100)}%`;
    if (telTremorRef.current) telTremorRef.current.textContent = s.tremorMagnitude.toFixed(2);
    if (telPhaseRef.current) telPhaseRef.current.textContent = s.phaseLabel;
  }, []);

  const applyCh4Telemetry = useCallback((s: LocomotionSnapshot) => {
    if (telSpeedRef.current) telSpeedRef.current.textContent = `${s.speedMps.toFixed(2)} m/s`;
    if (telStanceRef.current) telStanceRef.current.textContent = s.stanceLabel;
    if (telStridePhaseRef.current) telStridePhaseRef.current.textContent = s.stridePhase.toFixed(2);
    if (telLeanDegRef.current) {
      const deg = s.leanValue * 13.5;
      telLeanDegRef.current.textContent = `${deg >= 0 ? '+' : ''}${deg.toFixed(1)}°`;
    }
    if (telStrainRef.current) telStrainRef.current.textContent = s.balanceStrain.toFixed(2);
  }, []);

  const applyCh5Telemetry = useCallback((t: Ch5Telemetry) => {
    if (telActionStateRef.current) telActionStateRef.current.textContent = t.actionState;
    if (telBoltStateRef.current) telBoltStateRef.current.textContent = t.boltState;
    if (telTriggerFingerRef.current) telTriggerFingerRef.current.textContent = t.triggerFinger;
    if (telDroppedMagsRef.current) telDroppedMagsRef.current.textContent = `${t.droppedMags}/${t.maxDroppedMags}`;
  }, []);

  const applyCh6Telemetry = useCallback((t: FreeAimTelemetry) => {
    if (telFreeYawPitchRef.current) {
      telFreeYawPitchRef.current.textContent = `${t.freeYawDeg.toFixed(1)}° / ${t.freePitchDeg.toFixed(1)}°`;
    }
    if (telEllipseRRef.current) {
      telEllipseRRef.current.textContent = t.ellipseRadius.toFixed(2);
    }
    if (telAdsPctRef.current) {
      telAdsPctRef.current.textContent = `${Math.round(t.adsFactor * 100)}%`;
    }
    if (telFovOffsetRef.current) {
      telFovOffsetRef.current.textContent = `${t.adsFovOffsetDeg.toFixed(1)}°`;
    }
    if (telSweepRollRef.current) {
      telSweepRollRef.current.textContent = `${t.weaponRollDeg.toFixed(1)}°`;
    }
    if (telBodyTransferRef.current) {
      telBodyTransferRef.current.textContent = `${Math.round(t.bodyTransferRatio * 100)}%`;
    }
    if (telRearCapCamZRef.current) {
      telRearCapCamZRef.current.textContent = `${t.rearCapCamZ >= 0 ? '+' : ''}${t.rearCapCamZ.toFixed(3)} m`;
    }
    if (telButtpadCamZRef.current) {
      telButtpadCamZRef.current.textContent = `${t.buttpadCamZ >= 0 ? '+' : ''}${t.buttpadCamZ.toFixed(3)} m`;
    }
  }, []);

  const applyCh7Telemetry = useCallback((t: Ch7RecoilTelemetry, scatter: ShotScatterPoint[]) => {
    if (telFireHeatRef.current) telFireHeatRef.current.textContent = t.fireHeat.toFixed(2);
    if (telBurstCountRef.current) telBurstCountRef.current.textContent = String(t.burstCount);
    if (telStanceMultRef.current) telStanceMultRef.current.textContent = `${t.stanceMult.toFixed(2)}×`;
    if (telBoltPhaseRef.current) telBoltPhaseRef.current.textContent = t.boltPhase;
    if (telLastKickRef.current) {
      telLastKickRef.current.textContent = `${t.lastKickPitchDeg.toFixed(1)} / ${t.lastKickYawDeg.toFixed(1)} / ${t.lastKickRollDeg.toFixed(1)}°`;
    }
    const svg = telScatterSvgRef.current;
    if (svg) {
      const grp = svg.querySelector('g[data-scatter-points]');
      if (grp) {
        const ns = 'http://www.w3.org/2000/svg';
        while (grp.firstChild) grp.removeChild(grp.firstChild);
        for (let i = 0; i < scatter.length; i++) {
          const p = scatter[i];
          const cx = Math.max(-5.6, Math.min(5.6, -p.yawDeg));
          const cy = Math.max(-8.6, Math.min(0.6, -p.pitchDeg));
          const c = document.createElementNS(ns, 'circle');
          c.setAttribute('cx', cx.toFixed(2));
          c.setAttribute('cy', cy.toFixed(2));
          const isLatest = i === scatter.length - 1;
          c.setAttribute('r', isLatest ? '0.42' : '0.28');
          c.setAttribute('fill', isLatest ? '#b91c1c' : `rgba(23,23,23,${(0.32 + p.heat * 0.58).toFixed(2)})`);
          grp.appendChild(c);
        }
      }
    }
  }, []);

  const applyCh8Telemetry = useCallback((t: Ch8Telemetry) => {
    if (telActiveProjRef.current) telActiveProjRef.current.textContent = String(t.activeProjectiles);
    if (telActiveSmokeSparksRef.current) {
      telActiveSmokeSparksRef.current.textContent = `${t.activeSmoke}/${t.activeSparks}`;
    }
    if (telRestingCasingsRef.current) {
      telRestingCasingsRef.current.textContent = `${t.restingCasings}/${t.maxCasings}`;
    }
    if (telLastImpactRef.current) {
      telLastImpactRef.current.textContent =
        t.lastImpactKind === 'None' ? '—' : `${t.lastImpactKind} (${t.lastImpactLabel})`;
    }
    if (telImpactVelKeRef.current) {
      telImpactVelKeRef.current.textContent = `${Math.round(t.lastImpactVelMps)} m/s · ${t.lastImpactKePct}%`;
    }
  }, []);

  const applyRagdollIntegrityTelemetry = useCallback((t: RagdollIntegrityTelemetry) => {
    if (telMaxJointErrorRef.current) {
      telMaxJointErrorRef.current.textContent = `${t.maxJointErrorCm.toFixed(2)} cm`;
    }
    if (telSocketClampsRef.current) {
      telSocketClampsRef.current.textContent = String(t.socketClampsCount);
    }
    if (telBlockedDoubleKillsRef.current) {
      telBlockedDoubleKillsRef.current.textContent = String(t.blockedDoubleKills);
    }
    if (telCorpsePoolRef.current) {
      telCorpsePoolRef.current.textContent = `${t.activeCorpses} / ${t.maxCorpses}`;
    }
  }, []);

  const applyCh9Telemetry = useCallback((t: Ch9Telemetry) => {
    if (telCh9ArchetypeRef.current) telCh9ArchetypeRef.current.textContent = t.archetype;
    if (telCh9AwarenessRef.current) telCh9AwarenessRef.current.textContent = t.awareness;
    if (telCh9BuildScaleRef.current) telCh9BuildScaleRef.current.textContent = t.buildScale.toFixed(3);
    if (telCh9BreathBpmRef.current) {
      telCh9BreathBpmRef.current.textContent = `${Math.round(t.breathBpm)} br/m`;
    }
    if (telCh9ThreatRef.current) telCh9ThreatRef.current.textContent = t.threat.toFixed(2);
  }, []);

  const applyCh10Telemetry = useCallback((t: Ch10Telemetry) => {
    if (telCh10StaggerRef.current) telCh10StaggerRef.current.textContent = t.staggerLoad.toFixed(2);
    if (telCh10InjuryRef.current) telCh10InjuryRef.current.textContent = t.injurySeverity.toFixed(2);
    if (telCh10LegsRef.current) {
      telCh10LegsRef.current.textContent = `${t.legIntegrityL.toFixed(2)} / ${t.legIntegrityR.toFixed(2)}`;
    }
    if (telCh10StanceRef.current) telCh10StanceRef.current.textContent = t.stanceMode;
    if (telCh10WoundZoneRef.current) telCh10WoundZoneRef.current.textContent = t.primaryWoundZone;
  }, []);

  const applyCh11Telemetry = useCallback((t: Ch11Telemetry) => {
    if (telCh11ProfileRef.current) telCh11ProfileRef.current.textContent = t.lastProfile;
    if (telCh11ToneRef.current) telCh11ToneRef.current.textContent = t.muscleTone.toFixed(2);
    if (telCh11FallSideRef.current) {
      telCh11FallSideRef.current.textContent = t.fallSide === 1 ? 'L (+)' : t.fallSide === -1 ? 'R (−)' : '—';
    }
    if (telCh11PmTimerRef.current) telCh11PmTimerRef.current.textContent = `${t.postMortemTimer.toFixed(2)}s`;
    if (telCh11JointErrRef.current) telCh11JointErrRef.current.textContent = `${t.maxJointErrorCm.toFixed(2)} cm`;
  }, []);

  const applyCh12Telemetry = useCallback((t: Ch12Telemetry) => {
    if (telCh12MistStreaksRef.current) {
      telCh12MistStreaksRef.current.textContent = `${t.activeMist} / ${t.activeStreaks}`;
    }
    if (telCh12DecalsRef.current) {
      telCh12DecalsRef.current.textContent = `${t.groundDecals}/${t.maxDecals}`;
    }
    if (telCh12SmearsRef.current) {
      telCh12SmearsRef.current.textContent = `${t.dragSmears}/${t.maxSmears}`;
    }
    if (telCh12PoolsRef.current) {
      telCh12PoolsRef.current.textContent = `${t.activePools}/${t.maxPools}`;
    }
    if (telCh12WoundsRef.current) {
      telCh12WoundsRef.current.textContent = `${t.localWounds}`;
    }
  }, []);

  const applyCh13Telemetry = useCallback((t: Ch13Telemetry) => {
    if (telCh13AgcGainRef.current) {
      telCh13AgcGainRef.current.textContent = `${t.agcGainDb.toFixed(1)} dB`;
    }
    if (telCh13MuffleRef.current) {
      telCh13MuffleRef.current.textContent = `${Math.round(t.muffleCutoffHz)} Hz`;
    }
    if (telCh13VoicesRef.current) {
      telCh13VoicesRef.current.textContent = `${t.activeGunVoices}/${t.maxGunVoices}`;
    }
    if (telCh13PeakRef.current) {
      telCh13PeakRef.current.textContent = t.clipPeak.toFixed(2);
    }
  }, []);

  const applyCh14Telemetry = useCallback((t: Ch14Telemetry) => {
    if (telCh14CasingRef.current) {
      telCh14CasingRef.current.textContent = `${t.casingPings}/${t.maxCasingPings}`;
    }
    if (telCh14MagRef.current) {
      telCh14MagRef.current.textContent = `${t.magClatters}/${t.maxMagClatters}`;
    }
    if (telCh14FoleyRef.current) {
      telCh14FoleyRef.current.textContent = `${t.foleyVoices}/${t.maxFoleyVoices}`;
    }
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let disposed = false;

    const engine = new SimulationEngine(el, initialMode, {
      onDiscreteState: (state) => {
        if (disposed) return;
        setHud(state);
        document.body.dataset.state = state.mode;
      },
      onFastHud: applyFastHud,
      onTelemetry: applyCh1Telemetry,
      onOpticsTelemetry: applyCh2Telemetry,
      onPhysiologyTelemetry: applyCh3Telemetry,
      onLocomotionTelemetry: applyCh4Telemetry,
      onCh5Telemetry: applyCh5Telemetry,
      onFreeAimTelemetry: applyCh6Telemetry,
      onRecoilTelemetry: applyCh7Telemetry,
      onBallisticsTelemetry: applyCh8Telemetry,
      onRagdollIntegrityTelemetry: applyRagdollIntegrityTelemetry,
      onCh9Telemetry: applyCh9Telemetry,
      onCh10Telemetry: applyCh10Telemetry,
      onCh11Telemetry: applyCh11Telemetry,
      onCh12Telemetry: applyCh12Telemetry,
      onCh13Telemetry: applyCh13Telemetry,
      onCh14Telemetry: applyCh14Telemetry,
      onContextChange: (lost) => {
        if (!disposed) setContextLost(lost);
      },
      onRequestPause: () => {
        if (!disposed) engineRef.current?.setMode('paused');
      },
    });
    engineRef.current = engine;
    document.body.dataset.state = initialMode;

    // Expose read-only state hook for automated physics verification (no debug UI clutter)
    (window as unknown as Record<string, unknown>).__SIM_ENGINE__ = engine;

    return () => {
      disposed = true;
      engine.dispose();
      engineRef.current = null;
      delete (window as unknown as Record<string, unknown>).__SIM_ENGINE__;
    };
    // Mount once strictly outside React state lifecycle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 1 Hz direct-DOM Bodycam Stamp clock (zero React re-renders per second!)
  useEffect(() => {
    if (!hud.bodycamStamp) return;
    const formatStamp = () => {
      if (!stampRef.current) return;
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const dateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      stampRef.current.textContent = `REC\u00A0\u00A0${dateStr}\u00A0\u00A0${timeStr}\u00A0\u00A0CAM-04`;
    };
    formatStamp();
    const id = window.setInterval(formatStamp, 1000);
    return () => window.clearInterval(id);
  }, [hud.bodycamStamp, hud.mode]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleStart = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    engineRef.current?.setMode('playing');
    engineRef.current?.requestLock();
  }, []);

  const handlePause = useCallback(() => {
    engineRef.current?.setMode('paused');
    engineRef.current?.exitLock();
  }, []);

  const handleResume = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    engineRef.current?.setMode('playing');
    engineRef.current?.requestLock();
  }, []);

  const handleReset = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.resetRange();
    if (hud.mode === 'paused') {
      eng.setMode('playing');
      eng.requestLock();
    }
  }, [hud.mode]);

  const handleToggleMute = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.setMuted(!eng.audio.isMuted());
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, []);

  const handleOpenDebugFromPause = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.setMode('playing');
    eng.setDebugOpen(true);
  }, []);

  const handleParamsChange = useCallback((partial: Partial<SimParams>) => {
    setParams((prev) => {
      const next = { ...prev, ...partial };
      engineRef.current?.updateParams(partial);
      return next;
    });
  }, []);

  const handleCh1Change = useCallback((partial: Partial<BodycamMountConfig>) => {
    engineRef.current?.setCh1Config(partial);
    setCh1Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh1Reset = useCallback(() => {
    const next = engineRef.current?.resetCh1Config() ?? { ...DEFAULT_CH1_MOUNT_CONFIG };
    setCh1Config(next);
  }, []);

  const handleCh2Change = useCallback((partial: Partial<Ch2OpticsConfig>) => {
    engineRef.current?.setCh2Config(partial);
    setCh2Config((prev) => ({ ...prev, ...partial }));
    if (partial.fov !== undefined) {
      setParams((prev) => (prev.bodycamFov === partial.fov ? prev : { ...prev, bodycamFov: partial.fov! }));
    }
  }, []);

  const handleCh2Reset = useCallback(() => {
    const next = engineRef.current?.resetCh2Config() ?? { ...DEFAULT_CH2_OPTICS_CONFIG };
    setCh2Config(next);
    setParams((prev) => (prev.bodycamFov === next.fov ? prev : { ...prev, bodycamFov: next.fov }));
  }, []);

  const handleTestFlashDip = useCallback(() => {
    engineRef.current?.triggerFlashDip(1.0);
  }, []);

  const handleCh3Change = useCallback((partial: Partial<Ch3PhysiologyConfig>) => {
    engineRef.current?.setCh3Config(partial);
    setCh3Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh3Reset = useCallback(() => {
    const next = engineRef.current?.resetCh3Config() ?? { ...DEFAULT_CH3_PHYSIOLOGY_CONFIG };
    setCh3Config(next);
  }, []);

  const handleStartleSpike = useCallback(() => {
    engineRef.current?.triggerStartleSpike();
  }, []);

  const handleMaxAdrenaline = useCallback(() => {
    engineRef.current?.setMaxAdrenaline();
  }, []);

  const handleExhaust = useCallback(() => {
    engineRef.current?.setExhausted();
  }, []);

  const handleCalmReset = useCallback(() => {
    engineRef.current?.calmResetPhysiology();
  }, []);

  const handleCh4Change = useCallback((partial: Partial<Ch4LocomotionConfig>) => {
    engineRef.current?.setCh4Config(partial);
    setCh4Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh4Reset = useCallback(() => {
    const next = engineRef.current?.resetCh4Config() ?? { ...DEFAULT_CH4_LOCOMOTION_CONFIG };
    setCh4Config(next);
  }, []);

  const handleCh5Change = useCallback((partial: Partial<Ch5RigConfig>) => {
    engineRef.current?.setCh5Config(partial);
    setCh5Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh5Reset = useCallback(() => {
    const next = engineRef.current?.resetCh5Config() ?? { ...DEFAULT_CH5_RIG_CONFIG };
    setCh5Config(next);
  }, []);

  const handleCh5TacticalReload = useCallback(() => {
    engineRef.current?.testCh5TacticalReload();
  }, []);

  const handleCh5EmptyReload = useCallback(() => {
    engineRef.current?.testCh5EmptyReload();
  }, []);

  const handleCh5PressCheck = useCallback(() => {
    engineRef.current?.testCh5PressCheck();
  }, []);

  const handleCh5MagCheck = useCallback(() => {
    engineRef.current?.testCh5MagCheck();
  }, []);

  const handleCh5ToggleBoltLock = useCallback(() => {
    engineRef.current?.toggleCh5BoltLock();
  }, []);

  const handleCh5ClearDroppedMags = useCallback(() => {
    engineRef.current?.clearDroppedMags();
  }, []);

  const handleCh6Change = useCallback((partial: Partial<Ch6FreeAimConfig>) => {
    engineRef.current?.setCh6Config(partial);
    setCh6Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh6Reset = useCallback(() => {
    const next = engineRef.current?.resetCh6Config() ?? { ...DEFAULT_CH6_FREE_AIM_CONFIG };
    setCh6Config(next);
  }, []);

  const handleCh7Change = useCallback((partial: Partial<Ch7RecoilConfig>) => {
    engineRef.current?.setCh7Config(partial);
    setCh7Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh7Preset = useCallback((preset: RecoilPresetId) => {
    const next = engineRef.current?.applyCh7Preset(preset);
    if (next) setCh7Config(next);
  }, []);

  const handleCh7Reset = useCallback(() => {
    const next = engineRef.current?.resetCh7Config() ?? { ...DEFAULT_CH7_RECOIL_CONFIG };
    setCh7Config(next);
  }, []);

  const handleCh8Change = useCallback((partial: Partial<Ch8Config>) => {
    engineRef.current?.setCh8Config(partial);
    setCh8Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh8Reset = useCallback(() => {
    const next = engineRef.current?.resetCh8Config() ?? { ...DEFAULT_CH8_CONFIG };
    setCh8Config(next);
  }, []);

  const handleCh9Change = useCallback((partial: Partial<Ch9TargetConfig>) => {
    engineRef.current?.setCh9Config(partial);
    setCh9Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh9Reset = useCallback(() => {
    const next = engineRef.current?.resetCh9Config() ?? { ...DEFAULT_CH9_TARGET_CONFIG };
    setCh9Config(next);
  }, []);

  const handleCh9Startle = useCallback(() => {
    engineRef.current?.triggerCh9Startle();
  }, []);

  const handleCh10Change = useCallback((partial: Partial<Ch10HitReactionConfig>) => {
    engineRef.current?.setCh10Config(partial);
    setCh10Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh10Reset = useCallback(() => {
    const next = engineRef.current?.resetCh10Config() ?? { ...DEFAULT_CH10_CONFIG };
    setCh10Config(next);
  }, []);

  const handleCh10TestHit = useCallback((zone: TestHitZone) => {
    engineRef.current?.triggerCh10TestHit(zone);
  }, []);

  const handleCh11Change = useCallback((partial: Partial<Ch11DeathConfig>) => {
    engineRef.current?.setCh11Config(partial);
    setCh11Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh11Reset = useCallback(() => {
    const next = engineRef.current?.resetCh11Config() ?? { ...DEFAULT_CH11_CONFIG };
    setCh11Config(next);
  }, []);

  const handleCh11TestKill = useCallback((profile: DeathProfileId) => {
    engineRef.current?.triggerCh11TestKill(profile);
  }, []);

  const handleCh12Change = useCallback((partial: Partial<Ch12BloodConfig>) => {
    engineRef.current?.setCh12Config(partial);
    setCh12Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh12Reset = useCallback(() => {
    const next = engineRef.current?.resetCh12Config() ?? { ...DEFAULT_CH12_CONFIG };
    setCh12Config(next);
  }, []);

  const handleCh12ClearBlood = useCallback(() => {
    engineRef.current?.clearBloodAndPools();
  }, []);

  const handleCh12SpawnTestPool = useCallback(() => {
    engineRef.current?.spawnTestBloodPool();
  }, []);

  const handleCh13Change = useCallback((partial: Partial<Ch13MicConfig>) => {
    engineRef.current?.setCh13Config(partial);
    setCh13Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh13Reset = useCallback(() => {
    const next = engineRef.current?.resetCh13Config() ?? { ...DEFAULT_CH13_CONFIG };
    setCh13Config(next);
  }, []);

  const handleCh13TestShot = useCallback((caliber: RecoilPresetId) => {
    engineRef.current?.triggerCh13TestShot(caliber);
  }, []);

  const handleCh13TestBurst = useCallback(() => {
    engineRef.current?.triggerCh13TestBurst();
  }, []);

  const handleCh14Change = useCallback((partial: Partial<Ch14FoleyConfig>) => {
    engineRef.current?.setCh14Config(partial);
    setCh14Config((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleCh14Reset = useCallback(() => {
    const next = engineRef.current?.resetCh14Config() ?? { ...DEFAULT_CH14_CONFIG };
    setCh14Config(next);
  }, []);

  const handleCh14Preview = useCallback((kind: Ch14PreviewKind) => {
    engineRef.current?.triggerCh14Preview(kind);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (hud.mode === 'title') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          handleStart();
        }
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (hud.debugOpen) {
          engineRef.current?.setDebugOpen(false);
          return;
        }
        if (hud.mode === 'playing') {
          e.preventDefault();
          setShowKeybindPeek(false);
          handlePause();
        } else if (hud.mode === 'paused') {
          e.preventDefault();
          handleResume();
        }
      } else if (e.code === 'KeyH' && hud.mode === 'playing' && !e.repeat) {
        setShowKeybindPeek((v) => !v);
      } else if (e.code === 'KeyT' && hud.mode === 'playing') {
        handleReset();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hud.mode, hud.debugOpen, handleStart, handlePause, handleResume, handleReset]);

  const killLabel = hud.kills === 1 ? 'KILL' : 'KILLS';
  const headshotLabel = hud.headshots === 1 ? 'HEADSHOT' : 'HEADSHOTS';
  const accuracyPct = hud.shots > 0 ? Math.round((hud.hits / hud.shots) * 100) : 0;
  const isLabHud = hud.hudPreset === 'lab';
  const isMinimalHud = hud.hudPreset === 'minimal';

  return (
    <ErrorBoundary onRestart={() => window.location.reload()}>
      <main
        className="relative w-screen h-screen overflow-hidden bg-[#f4f5f7] select-none"
        data-mode={hud.mode}
        data-hud-preset={hud.hudPreset}
        data-bodycam-stamp={hud.bodycamStamp ? 'on' : 'off'}
        data-ammo={hud.ammo}
        data-shots={hud.shots}
        data-hits={hud.hits}
        data-kills={hud.kills}
        data-headshots={hud.headshots}
        data-target-hp={hud.targetHp}
        data-fire-mode={hud.fireMode}
        data-corpses={hud.corpseCount}
        data-last-part={hud.lastHitPart ?? ''}
      >
        {/* Full-viewport decoupled 3D WebGL mount */}
        <div ref={containerRef} className="w-full h-full" />

        {/* Legacy CSS vignette/grain removed: Chapter 2 WebGL2 optical pipeline renders authentic lens vignette, bezel & temporal ISO grain natively */}
        <div
          ref={flareRef}
          className="pointer-events-none fixed inset-0 z-[6] bg-amber-100"
          style={{ opacity: 0 }}
          aria-hidden="true"
        />

        {/* Optional Axon-style Bodycam Recording Stamp (OFF by default — safe inside fisheye bezel curve) */}
        {hud.mode === 'playing' && hud.bodycamStamp && (
          <div
            data-testid="bodycam-stamp"
            className="pointer-events-none fixed z-10 inline-flex items-center gap-[5px] font-mono-tech uppercase select-none whitespace-nowrap"
            style={{
              top: 'max(24px, 3.2vh)',
              right: 'max(34px, 3.2vw)',
              background: 'rgba(10, 12, 14, 0.56)',
              padding: '3px 7px',
              borderRadius: '2px',
              color: 'rgba(235, 240, 242, 0.88)',
              fontSize: '10.5px',
              lineHeight: 1.2,
              letterSpacing: '0.06em',
              filter: 'blur(0.25px)',
              opacity: hud.bodycamStampOpacity,
            }}
            aria-hidden="true"
          >
            <span
              className="rec-dot-pulse inline-block rounded-full shrink-0"
              style={{
                width: '5px',
                height: '5px',
                backgroundColor: '#c9382f',
              }}
            />
            <span ref={stampRef}>REC{'\u00A0\u00A0'}2026-01-01{'\u00A0\u00A0'}00:00:00{'\u00A0\u00A0'}CAM-04</span>
          </div>
        )}

        {/* Lab-only center hipfire crosshair (never shown in Zero-HUD or Minimal!) */}
        {hud.mode === 'playing' && isLabHud && hud.showCrosshair && (
          <div
            ref={crosshairRef}
            className="pointer-events-none fixed left-1/2 top-1/2 z-10 transition-opacity duration-100"
            style={{ width: 0, height: 0 }}
            aria-hidden="true"
          >
            <span
              className="absolute rounded-full bg-neutral-900/60"
              style={{ width: 2, height: 2, left: -1, top: -1 }}
            />
            <span
              ref={topTickRef}
              className="absolute bg-neutral-900/65"
              style={{ width: 2, height: 6, left: -1, top: -12 }}
            />
            <span
              ref={bottomTickRef}
              className="absolute bg-neutral-900/65"
              style={{ width: 2, height: 6, left: -1, top: 6 }}
            />
            <span
              ref={leftTickRef}
              className="absolute bg-neutral-900/65"
              style={{ width: 6, height: 2, left: -12, top: -1 }}
            />
            <span
              ref={rightTickRef}
              className="absolute bg-neutral-900/65"
              style={{ width: 6, height: 2, left: 6, top: -1 }}
            />
          </div>
        )}

        {/* Lab-only hit confirmation tick & fleeting anatomical hit label (zero arcade markers in Zero-HUD/Minimal!) */}
        {hud.mode === 'playing' && isLabHud && hud.showHitLabels && (
          <>
            <div
              ref={hitMarkerRef}
              className="pointer-events-none fixed left-1/2 top-1/2 z-10"
              style={{ width: 0, height: 0, opacity: 0 }}
              aria-hidden="true"
            >
              <svg
                ref={hitMarkerSvgRef}
                className="absolute text-[#b91c1c]"
                style={{ width: 24, height: 24, left: -12, top: -12 }}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.2}
              >
                <path d="M5 5l4.5 4.5M19 5l-4.5 4.5M5 19l4.5-4.5M19 19l-4.5-4.5" />
              </svg>
            </div>
            <div
              ref={partLabelRef}
              className="pointer-events-none fixed left-1/2 top-1/2 z-10 font-mono-tech text-[10px] tracking-widest uppercase"
              style={{ marginLeft: 18, marginTop: -8, opacity: 0 }}
              aria-hidden="true"
            />
          </>
        )}

        {/* PLAYING HUD — Preset-gated (Zero-HUD Bodycam default renders ZERO arcade overlays!) */}
        {hud.mode === 'playing' && (isLabHud || isMinimalHud) && (
          <div className="pointer-events-none fixed inset-0 z-10">
            {/* Top-left telemetry (Lab preset ONLY) */}
            {isLabHud && (
              <div className="fixed top-4 left-5 flex items-end gap-5 text-neutral-900">
                <div>
                  <div ref={distanceRef} className="font-mono-tech text-2xl font-medium leading-none">
                    18m
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500 mt-1">
                    Distance
                  </div>
                </div>
                <div>
                  <div className="font-mono-tech text-2xl font-medium leading-none">
                    {hud.kills}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500 mt-1">
                    Kills
                  </div>
                </div>
                <div className="pb-0.5">
                  <div className="w-24 h-1.5 bg-neutral-300/80 rounded-full overflow-hidden">
                    <div ref={hpFillRef} className="h-full bg-[#b91c1c]" style={{ width: '100%' }} />
                  </div>
                  <div
                    ref={hpLabelRef}
                    className="text-[10px] font-mono-tech uppercase tracking-wider text-neutral-500 mt-1.5 leading-none"
                  >
                    100 HP
                  </div>
                </div>
              </div>
            )}

            {/* Bottom-right magazine counter & fire mode (Minimal + Lab ONLY) */}
            <div className="fixed bottom-6 right-8 text-right">
              <div className="flex items-baseline justify-end gap-1">
                <div
                  ref={ammoValueRef}
                  className={`font-mono-tech leading-none ${
                    isMinimalHud ? 'text-xl text-neutral-900/75' : 'text-3xl font-medium text-neutral-900'
                  }`}
                >
                  {hud.ammo}
                </div>
                <span className={`font-mono-tech ${isMinimalHud ? 'text-xs text-neutral-500/75' : 'text-base text-neutral-400'}`}>
                  / {hud.maxAmmo}
                </span>
              </div>
              <div className="flex items-center justify-end gap-2 mt-1">
                <span className="font-mono-tech text-[10px] uppercase tracking-wider px-1.5 py-0.5 bg-neutral-900/10 text-neutral-700">
                  {hud.fireMode}
                </span>
                {isLabHud && (
                  <span ref={ammoSubRef} className="text-[10px] uppercase tracking-wider text-neutral-500">
                    9×19MM MAG
                  </span>
                )}
              </div>
            </div>

            {/* Bottom-left control legend (Lab preset ONLY) */}
            {isLabHud && (
              <p
                ref={hintRef}
                className="fixed bottom-4 left-5 max-w-[78vw] whitespace-nowrap truncate text-[11px] text-neutral-500 transition-opacity duration-150 hidden sm:block"
              >
                WASD Move · Q/E Lean · Z Crouch · Shift Sprint · C Breath · RMB Aim · LMB Fire · B Mode · R Reload · V Chamber · M Mag · H Keys · Tab Debug · Esc Pause
              </p>
            )}
          </div>
        )}

        {/* KeyH temporary translucent keybind peek card */}
        {hud.mode === 'playing' && showKeybindPeek && (
          <div
            data-testid="keybind-peek"
            className="pointer-events-none fixed bottom-7 left-8 z-20 w-[260px] border border-neutral-800/30 bg-neutral-950/70 p-3 text-neutral-100"
          >
            <div className="flex items-center justify-between border-b border-white/15 pb-1.5 mb-2 font-mono-tech text-[9.5px] uppercase tracking-[0.18em] text-neutral-300">
              <span>Controls</span>
              <span className="text-neutral-400">H to Hide</span>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono-tech text-[10px] text-neutral-200">
              <span className="text-neutral-400">WASD</span><span>Move</span>
              <span className="text-neutral-400">Shift / Z</span><span>Sprint / Crouch</span>
              <span className="text-neutral-400">Q / E</span><span>Lean L / R</span>
              <span className="text-neutral-400">C</span><span>Hold Breath</span>
              <span className="text-neutral-400">LMB / RMB</span><span>Fire / Aim</span>
              <span className="text-neutral-400">R / B</span><span>Reload / Mode</span>
              <span className="text-neutral-400">V / M</span><span>Chamber / Mag</span>
              <span className="text-neutral-400">Tab / Esc</span><span>Lab / Pause</span>
            </div>
          </div>
        )}

        {/* Collapsible Physics Debug Lab (opened via Tab or Esc Pause -> Open Debug Lab) */}
        <DebugPanel
          open={hud.debugOpen}
          params={{ ...params, fireMode: hud.fireMode }}
          ch1Config={ch1Config}
          ch1TelemetryRefs={ch1TelemetryRefs}
          ch2Config={ch2Config}
          ch2TelemetryRefs={ch2TelemetryRefs}
          ch3Config={ch3Config}
          ch3TelemetryRefs={ch3TelemetryRefs}
          ch4Config={ch4Config}
          ch4TelemetryRefs={ch4TelemetryRefs}
          ch5Config={ch5Config}
          ch5TelemetryRefs={ch5TelemetryRefs}
          ch6Config={ch6Config}
          ch6TelemetryRefs={ch6TelemetryRefs}
          ch7Config={ch7Config}
          ch7TelemetryRefs={ch7TelemetryRefs}
          ch8Config={ch8Config}
          ch8TelemetryRefs={ch8TelemetryRefs}
          ch9Config={ch9Config}
          ch9TelemetryRefs={ch9TelemetryRefs}
          ch10Config={ch10Config}
          ch10TelemetryRefs={ch10TelemetryRefs}
          ch11Config={ch11Config}
          ch11TelemetryRefs={ch11TelemetryRefs}
          ch12Config={ch12Config}
          ch12TelemetryRefs={ch12TelemetryRefs}
          ch13Config={ch13Config}
          ch13TelemetryRefs={ch13TelemetryRefs}
          ch14Config={ch14Config}
          ch14TelemetryRefs={ch14TelemetryRefs}
          ragdollIntegrityRefs={ragdollIntegrityRefs}
          corpseCount={hud.corpseCount}
          onChange={handleParamsChange}
          onCh1Change={handleCh1Change}
          onCh1Reset={handleCh1Reset}
          onCh2Change={handleCh2Change}
          onCh2Reset={handleCh2Reset}
          onCh3Change={handleCh3Change}
          onCh3Reset={handleCh3Reset}
          onCh4Change={handleCh4Change}
          onCh4Reset={handleCh4Reset}
          onCh5Change={handleCh5Change}
          onCh5Reset={handleCh5Reset}
          onCh5TacticalReload={handleCh5TacticalReload}
          onCh5EmptyReload={handleCh5EmptyReload}
          onCh5PressCheck={handleCh5PressCheck}
          onCh5MagCheck={handleCh5MagCheck}
          onCh5ToggleBoltLock={handleCh5ToggleBoltLock}
          onCh5ClearDroppedMags={handleCh5ClearDroppedMags}
          onCh6Change={handleCh6Change}
          onCh6Reset={handleCh6Reset}
          onCh7Change={handleCh7Change}
          onCh7Preset={handleCh7Preset}
          onCh7Reset={handleCh7Reset}
          onCh8Change={handleCh8Change}
          onCh8Reset={handleCh8Reset}
          onCh9Change={handleCh9Change}
          onCh9Reset={handleCh9Reset}
          onCh9Startle={handleCh9Startle}
          onCh10Change={handleCh10Change}
          onCh10Reset={handleCh10Reset}
          onCh10TestHit={handleCh10TestHit}
          onCh11Change={handleCh11Change}
          onCh11Reset={handleCh11Reset}
          onCh11TestKill={handleCh11TestKill}
          onCh12Change={handleCh12Change}
          onCh12Reset={handleCh12Reset}
          onCh12ClearBlood={handleCh12ClearBlood}
          onCh12SpawnTestPool={handleCh12SpawnTestPool}
          onCh13Change={handleCh13Change}
          onCh13Reset={handleCh13Reset}
          onCh13TestShot={handleCh13TestShot}
          onCh13TestBurst={handleCh13TestBurst}
          onCh14Change={handleCh14Change}
          onCh14Reset={handleCh14Reset}
          onCh14Preview={handleCh14Preview}
          onStartleSpike={handleStartleSpike}
          onMaxAdrenaline={handleMaxAdrenaline}
          onExhaust={handleExhaust}
          onCalmReset={handleCalmReset}
          onTestFlashDip={handleTestFlashDip}
          onStepFrame={() => engineRef.current?.stepOneFrame()}
          onSpawnTarget={() => engineRef.current?.spawnTarget()}
          onClearPools={() => engineRef.current?.clearFloorAndPools()}
          onRolloverBurstTest={() => engineRef.current?.runRolloverBurstTest()}
          onClose={() => engineRef.current?.setDebugOpen(false)}
        />

        {/* TITLE OVERLAY */}
        {hud.mode === 'title' && (
          <div className="fixed inset-0 z-20 flex flex-col justify-between p-8 sm:p-12 pointer-events-none">
            <div className="flex flex-col gap-1">
              <h1 className="font-display text-5xl sm:text-6xl font-bold tracking-tight text-neutral-900 leading-none">
                PTR 9CT SBR
              </h1>
              <p className="text-sm text-neutral-500 tracking-wide">
                White Range
                <span className="mx-1.5 opacity-50" aria-hidden="true">·</span>
                18m Target
              </p>
            </div>

            <div className="flex flex-col items-start gap-4">
              <button
                type="button"
                data-start="true"
                onClick={handleStart}
                className="pointer-events-auto px-7 py-3 bg-neutral-900 hover:bg-neutral-800 text-white font-display text-xl font-semibold tracking-wider leading-none transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
              >
                Enter Range
              </button>
              <p className="text-xs text-neutral-500">
                H Controls · M Mag Check · V Press-Check · Esc Pause
              </p>
            </div>
          </div>
        )}

        {/* REIMAGINED MONOCHROME ESC PAUSE MENU */}
        {hud.mode === 'paused' && (
          <div className="fixed inset-0 z-30 flex items-center justify-center bg-neutral-950/60 p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Paused"
              className="w-[460px] max-w-[94vw] max-h-[92vh] overflow-y-auto bg-neutral-950 border border-neutral-800 p-6 shadow-2xl text-neutral-100"
            >
              <div className="flex items-baseline justify-between border-b border-neutral-800 pb-3">
                <h2 className="font-display text-3xl font-bold tracking-tight leading-none text-white">
                  Paused
                </h2>
                <span className="font-mono-tech text-[10px] uppercase tracking-[0.2em] text-neutral-500">
                  Esc Resume
                </span>
              </div>

              {/* Session Stats */}
              <div className="grid grid-cols-4 gap-2 my-4 py-3 border-b border-neutral-800 text-center">
                <div>
                  <div className="font-mono-tech text-xl font-medium text-white">{hud.shots}</div>
                  <div className="text-[9.5px] text-neutral-500 uppercase tracking-wider mt-0.5">
                    {hud.shots === 1 ? 'Shot' : 'Shots'}
                  </div>
                </div>
                <div>
                  <div className="font-mono-tech text-xl font-medium text-white">{hud.kills}</div>
                  <div className="text-[9.5px] text-neutral-500 uppercase tracking-wider mt-0.5">
                    {killLabel}
                  </div>
                </div>
                <div>
                  <div className="font-mono-tech text-xl font-medium text-white">{hud.headshots}</div>
                  <div className="text-[9.5px] text-neutral-500 uppercase tracking-wider mt-0.5">
                    {headshotLabel}
                  </div>
                </div>
                <div>
                  <div className="font-mono-tech text-xl font-medium text-white">{accuracyPct}%</div>
                  <div className="text-[9.5px] text-neutral-500 uppercase tracking-wider mt-0.5">
                    Accuracy
                  </div>
                </div>
              </div>

              {/* Display Selectors: HUD Preset + Optional Bodycam Stamp */}
              <div className="space-y-2.5 pb-4 mb-4 border-b border-neutral-800">
                <div>
                  <div className="font-mono-tech text-[9.5px] uppercase tracking-[0.18em] text-neutral-400 mb-1.5">
                    HUD Preset
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'zero', label: 'Zero-HUD Bodycam' },
                        { id: 'minimal', label: 'Minimal' },
                        { id: 'lab', label: 'Lab' },
                      ] as Array<{ id: HudPreset; label: string }>
                    ).map((item) => {
                      const active = hud.hudPreset === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleParamsChange({ hudPreset: item.id })}
                          className={`py-1.5 px-2 border text-[10px] font-mono-tech uppercase tracking-wider transition-colors cursor-pointer ${
                            active
                              ? 'border-white bg-white text-neutral-950 font-semibold'
                              : 'border-neutral-800 bg-neutral-900 text-neutral-300 hover:border-neutral-600 hover:text-white'
                          }`}
                        >
                          {item.id === 'zero' ? 'Zero-HUD' : item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-mono-tech text-[9.5px] uppercase tracking-[0.18em] text-neutral-400">
                    Bodycam Stamp
                  </span>
                  <button
                    type="button"
                    aria-pressed={hud.bodycamStamp}
                    onClick={() => handleParamsChange({ bodycamStamp: !hud.bodycamStamp })}
                    className={`px-3 py-1 border font-mono-tech text-[10px] uppercase tracking-wider transition-colors cursor-pointer ${
                      hud.bodycamStamp
                        ? 'border-white bg-white text-neutral-950 font-semibold'
                        : 'border-neutral-800 bg-neutral-900 text-neutral-400 hover:border-neutral-600 hover:text-white'
                    }`}
                  >
                    {hud.bodycamStamp ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              {/* Actions */}
              <div className="space-y-2 mb-4 pb-4 border-b border-neutral-800">
                <button
                  type="button"
                  onClick={handleResume}
                  className="w-full py-2.5 bg-white hover:bg-neutral-200 text-neutral-950 font-mono-tech text-xs font-semibold uppercase tracking-[0.18em] transition-colors cursor-pointer"
                >
                  Resume
                </button>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="flex items-center justify-center gap-1.5 py-2 border border-neutral-800 bg-neutral-900 hover:border-neutral-600 text-neutral-200 text-[11px] font-mono-tech uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Range
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                    className="flex items-center justify-center gap-1.5 py-2 border border-neutral-800 bg-neutral-900 hover:border-neutral-600 text-neutral-200 text-[11px] font-mono-tech uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    {hud.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    {hud.muted ? 'Unmute' : 'Mute Audio'}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleFullscreen}
                    className="flex items-center justify-center gap-1.5 py-2 border border-neutral-800 bg-neutral-900 hover:border-neutral-600 text-neutral-200 text-[11px] font-mono-tech uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                    {isFullscreen ? 'Exit Full' : 'Fullscreen'}
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenDebugFromPause}
                    className="flex items-center justify-center gap-1.5 py-2 border border-neutral-800 bg-neutral-900 hover:border-neutral-600 text-neutral-200 text-[11px] font-mono-tech uppercase tracking-wider transition-colors cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Debug Lab (Tab)
                  </button>
                </div>
              </div>

              {/* Controls Reference Legend */}
              <div>
                <div className="font-mono-tech text-[9.5px] uppercase tracking-[0.18em] text-neutral-400 mb-2">
                  Controls Reference
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tech text-[10px] text-neutral-300">
                  <div className="flex justify-between"><span className="text-neutral-500">WASD</span><span>Move</span></div>
                  <div className="flex justify-between"><span className="text-neutral-500">Shift / Z</span><span>Sprint / Crouch</span></div>
                  <div className="flex justify-between"><span className="text-neutral-500">Q / E</span><span>Lean L / R</span></div>
                  <div className="flex justify-between"><span className="text-neutral-500">C</span><span>Hold Breath</span></div>
                  <div className="flex justify-between"><span className="text-neutral-500">LMB / RMB</span><span>Fire / Aim</span></div>
                  <div className="flex justify-between"><span className="text-neutral-500">R / B</span><span>Reload / Selector</span></div>
                  <div className="flex justify-between"><span className="text-neutral-500">V</span><span>Press-Check</span></div>
                  <div className="flex justify-between"><span className="text-neutral-500">M</span><span>Mag Check</span></div>
                  <div className="flex justify-between"><span className="text-neutral-500">H</span><span>Keybind Peek</span></div>
                  <div className="flex justify-between"><span className="text-neutral-500">Tab / Esc</span><span>Debug Lab / Pause</span></div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Chapter 18: WebGL Context Loss Recovery Overlay */}
        {contextLost && (
          <div
            role="status"
            className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/90 p-6 text-neutral-100"
          >
            <div className="w-full max-w-sm border border-neutral-800 bg-neutral-900 p-5 text-center shadow-2xl">
              <p className="font-mono-tech text-xs uppercase tracking-[0.12em] text-neutral-200">
                Graphics context interrupted — recovering...
              </p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-4 border border-neutral-200 bg-white px-4 py-1.5 font-mono-tech text-[11px] font-semibold uppercase tracking-[0.16em] text-neutral-950 hover:bg-neutral-200 transition-colors cursor-pointer"
              >
                Restart
              </button>
            </div>
          </div>
        )}
      </main>
    </ErrorBoundary>
  );
}
