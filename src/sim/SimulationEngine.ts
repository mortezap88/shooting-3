import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import {
  DEFAULT_SIM_PARAMS,
  FIXED_DT,
  GRP_CORPSE,
  GRP_FLOOR,
  GRP_LIVE,
  MAX_CASINGS,
  MAX_FRAME_DT,
  MIN_SPAWN_CLEARANCE,
  TARGET_SPAWN_Z,
  WORLD_HALF_X,
  WORLD_MAX_Z,
  WORLD_MIN_Z,
  type DiscreteHudState,
  type FireMode,
  type GameMode,
  type SimParams,
} from './config';
import {
  BodycamChestRig,
  type BodycamMountConfig,
  type BodycamTelemetry,
} from '../camera/bodycamRig';
import {
  BodycamOpticsPipeline,
  CH2_FAR,
  CH2_NEAR,
  type Ch2OpticsConfig,
  type Ch2OpticsTelemetry,
} from '../camera/bodycamOptics';
import {
  PhysiologySystem,
  type Ch3PhysiologyConfig,
  type PhysiologySnapshot,
} from '../player/physiologySystem';
import {
  LocomotionSystem,
  type Ch4LocomotionConfig,
  type LocomotionSnapshot,
} from '../player/locomotionSystem';
import { ProceduralAudio } from './audio';
import { DebugOverlay } from './debug';
import { PhysicsWorld } from './physics';
import { SimPools } from './pools';
import { RagdollEntity, type RagdollSegment } from './ragdoll';
import { WeaponController } from './weapon';
import { type Ptr9ctRig } from '../three/buildPtr9ct';
import { createRifleMaterials, type RifleMaterials } from '../three/materials';
import {
  DEFAULT_CH5_RIG_CONFIG,
  MAX_DROPPED_MAGS,
  POSTURE_NEUTRAL_ALERT,
  WeaponActionMachine,
  computeMagWitnessLevel,
  evaluateTargetCarryPose,
  type Ch5RigConfig,
  type WeaponActionState,
} from '../weapon/ch5RigLogic';
import { FirstPersonArmsRig } from '../weapon/fpArmsRig';
import {
  CH5_WEAPON_SCALE,
  buildArticulatedWeaponRig,
  type ArticulatedWeaponRig,
} from '../weapon/weaponRig';
import {
  FreeAimController,
  type Ch6FreeAimConfig,
  type FreeAimTelemetry,
} from '../weapon/freeAimController';
import {
  RecoilSystem,
  computeAdsMaxRecoilZ,
  type Ch7RecoilConfig,
  type Ch7RecoilTelemetry,
  type RecoilPresetId,
  type ShotScatterPoint,
} from '../weapon/recoilSystem';
import {
  BallisticsPool,
  CH8_CALIBER_PROFILES,
  computeKeRatio,
  evaluateFloorRicochet,
  evaluatePenetration,
  type BallisticProjectile,
  type Ch8Config,
  type Ch8Telemetry,
} from '../weapon/ballistics';
import { MuzzleVfxSystem } from '../weapon/muzzleVfx';
import type { RagdollIntegrityTelemetry } from './ragdollIntegrity';
import { disposeTargetAssetCache } from '../target/targetBuilder';
import {
  DEFAULT_CH9_TARGET_CONFIG,
  type Ch9TargetConfig,
  type Ch9Telemetry,
  type TargetLifeInputs,
} from '../target/targetLife';
import {
  DEFAULT_CH10_CONFIG,
  type Ch10HitReactionConfig,
  type Ch10Telemetry,
  type TestHitZone,
} from '../target/hitReactions';
import {
  DEFAULT_CH11_CONFIG,
  type Ch11DeathConfig,
  type Ch11Telemetry,
  type DeathProfileId,
} from '../target/deathProfiles';
import {
  DEFAULT_CH12_CONFIG,
  type Ch12BloodConfig,
  type Ch12Telemetry,
} from '../target/bloodMath';
import { BloodSystem, type WoundBoneRef } from '../target/bloodSystem';
import type { Ch13MicConfig, Ch13Telemetry } from '../audio/bodycamAudioMath';
import type { Ch14FoleyConfig, Ch14Telemetry } from '../audio/weaponFoleyMath';

export interface FastHudFrame {
  distance: number;
  ammo: number;
  maxAmmo: number;
  isReloading: boolean;
  isAiming: boolean;
  spread: number;
  exposureFlare: number;
  hitMarkerActive: boolean;
  hitMarkerHeadshot: boolean;
  hitPartLabel: string;
  hitPartOpacity: number;
  targetHp: number;
  targetAlive: boolean;
}

export interface Ch5Telemetry {
  actionState: WeaponActionState;
  boltState: 'Closed' | 'LockedOpen';
  triggerFinger: 'Safe' | 'OnTrigger';
  droppedMags: number;
  maxDroppedMags: number;
}

export interface SimulationCallbacks {
  onDiscreteState: (state: DiscreteHudState) => void;
  onFastHud: (frame: FastHudFrame) => void;
  onTelemetry?: (t: BodycamTelemetry) => void;
  onOpticsTelemetry?: (t: Ch2OpticsTelemetry) => void;
  onPhysiologyTelemetry?: (s: PhysiologySnapshot) => void;
  onLocomotionTelemetry?: (s: LocomotionSnapshot) => void;
  onCh5Telemetry?: (t: Ch5Telemetry) => void;
  onFreeAimTelemetry?: (t: FreeAimTelemetry) => void;
  onRecoilTelemetry?: (t: Ch7RecoilTelemetry, scatter: ShotScatterPoint[]) => void;
  onBallisticsTelemetry?: (t: Ch8Telemetry) => void;
  onRagdollIntegrityTelemetry?: (t: RagdollIntegrityTelemetry) => void;
  onCh9Telemetry?: (t: Ch9Telemetry) => void;
  onCh10Telemetry?: (t: Ch10Telemetry) => void;
  onCh11Telemetry?: (t: Ch11Telemetry) => void;
  onCh12Telemetry?: (t: Ch12Telemetry) => void;
  onCh13Telemetry?: (t: Ch13Telemetry) => void;
  onCh14Telemetry?: (t: Ch14Telemetry) => void;
  onContextChange?: (lost: boolean) => void;
  onRequestPause: () => void;
}

const GRAVITY_JUMP_SPEED = 4.6;

/**
 * Decoupled master simulation engine running 100% outside React state.
 * Owns Three.js renderer/scene, cannon-es 120Hz physics world, articulated ragdolls,
 * deterministic object pools, weapon controller, procedural Web Audio, and debug wireframes.
 */
export class SimulationEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: SimulationCallbacks;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly rifleMats: RifleMaterials;
  private readonly viewmodelRoot: THREE.Group;
  private readonly weaponRig: ArticulatedWeaponRig;
  private readonly rig: Ptr9ctRig;
  private readonly weaponPivot: THREE.Group;
  private readonly freeAimPivot: THREE.Group;
  private readonly fpArms: FirstPersonArmsRig;
  public readonly ch5Actions = new WeaponActionMachine();
  private ch5Config: Ch5RigConfig = { ...DEFAULT_CH5_RIG_CONFIG };
  private ch9Config: Ch9TargetConfig = { ...DEFAULT_CH9_TARGET_CONFIG };
  private ch10Config: Ch10HitReactionConfig = { ...DEFAULT_CH10_CONFIG };
  private ch11Config: Ch11DeathConfig = { ...DEFAULT_CH11_CONFIG };
  private ch12Config: Ch12BloodConfig = { ...DEFAULT_CH12_CONFIG };
  private lastCorpseEntityId = -1;
  private readonly hemiLight: THREE.HemisphereLight;
  public readonly freeAim = new FreeAimController();
  public readonly recoil = new RecoilSystem();
  public readonly ballistics = new BallisticsPool();
  public readonly vfx: MuzzleVfxSystem;
  private wantAds = false;
  private prevWantAds = false;
  private prevLowReadyRattle = false;
  private prevLeanSide = 0;
  private firedSemiSinceTriggerDown = false;
  private readonly bodyToBone = new Map<number, { entity: RagdollEntity; seg: RagdollSegment }>();
  private readonly _ch9Inputs: TargetLifeInputs = {
    rootX: 0,
    rootZ: 0,
    headWorldX: 0,
    headWorldY: 1.65,
    headWorldZ: 0,
    chestWorldX: 0,
    chestWorldY: 1.25,
    chestWorldZ: 0,
    playerX: 0,
    playerY: 1.48,
    playerZ: 0,
    barrelRayOriginX: 0,
    barrelRayOriginY: 1.35,
    barrelRayOriginZ: 0,
    barrelRayDirX: 0,
    barrelRayDirY: 0,
    barrelRayDirZ: -1,
    laserActive: false,
    playerHasGun: true,
  };

  public readonly physics: PhysicsWorld;
  public readonly pools: SimPools;
  public readonly blood: BloodSystem;
  public readonly audio: ProceduralAudio;
  public readonly weapon: WeaponController;
  public readonly chestRig: BodycamChestRig;
  public readonly optics: BodycamOpticsPipeline;
  public readonly physiology: PhysiologySystem;
  public readonly locomotion: LocomotionSystem;
  public readonly debug: DebugOverlay;

  public params: SimParams = { ...DEFAULT_SIM_PARAMS };
  private mode: GameMode = 'title';
  private debugOpen = false;

  // Ch.5 damped carry posture & impulse state
  private timeSinceFireOrAim = 99;
  private selectorThumbNudge = 0;
  private ch5Clock = 0;
  private lastTriggerReady = false;
  private carryPosX = POSTURE_NEUTRAL_ALERT.posX;
  private carryPosY = POSTURE_NEUTRAL_ALERT.posY;
  private carryPosZ = POSTURE_NEUTRAL_ALERT.posZ;
  private carryRotX = POSTURE_NEUTRAL_ALERT.rotX;
  private carryRotY = POSTURE_NEUTRAL_ALERT.rotY;
  private carryRotZ = POSTURE_NEUTRAL_ALERT.rotZ;
  private impPosY = 0;
  private impPosZ = 0;
  private impRotX = 0;
  private impRotZ = 0;

  private readonly entities: RagdollEntity[] = [];
  private activeTarget: RagdollEntity | null = null;
  private nextEntityId = 1;
  private respawnTimer = -1;
  private pendingPruneCap: number | null = null;
  private retiredSocketClamps = 0;
  private retiredBlockedDoubleKills = 0;
  private inPhysicsSubStep = false;

  // Player kinematics: y = 0 on ground (chest height & upright locomotion offsets come from rig hierarchy!)
  private readonly playerPos = new THREE.Vector3(0, 0, 0);
  private readonly playerVel = new THREE.Vector3();
  private onGround = true;
  private exposureFlare = 0;
  private prevPhysYaw = 0;
  private lastClampedDt = 1 / 60;
  private telemetryTimer = 0;

  // Input state
  private readonly keys = new Set<string>();
  private pointerLocked = false;
  private skipMouseMovesAfterLock = 0;
  private fireLockGuardUntil = 0;
  private contextLostPaused = false;

  // Stats pushed only on discrete events (zero per-frame React setState!)
  private shots = 0;
  private hits = 0;
  private kills = 0;
  private headshots = 0;
  private lastHitPart: string | null = null;
  private lastHitHeadshot = false;
  private lastHitAge = 99;
  private hitMarkerTimer = 0;

  // Loop management
  private readonly isSoftwareGl: boolean;
  private rafId = 0;
  private softwareTimer = 0;
  private disposed = false;
  private lastPerfTime = 0;
  private lastDiscreteEmit = '';

  // Raycast helpers (zero per-frame allocations)
  private readonly raycaster = new THREE.Raycaster();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly _rayDir = new THREE.Vector3();
  private readonly _raySegVec = new THREE.Vector3();
  private readonly _hitFloorPt = new THREE.Vector3();
  private readonly _floorNorm = new THREE.Vector3(0, 1, 0);
  private readonly _muzzleWorld = new THREE.Vector3();
  private readonly _muzzleQuat = new THREE.Quaternion();
  private readonly _barrelFwd = new THREE.Vector3();
  private readonly _ejectWorld = new THREE.Vector3();
  private readonly _camWorld = new THREE.Vector3();
  private readonly _camQuat = new THREE.Quaternion();
  private readonly _camRight = new THREE.Vector3();
  private readonly _camUp = new THREE.Vector3();
  private readonly _camFwd = new THREE.Vector3();
  private readonly _woundWorld = new THREE.Vector3();
  private readonly _safeAnchor = new THREE.Vector3();
  private readonly _exitPoint = new THREE.Vector3();
  private readonly _boneVel = new THREE.Vector3();
  private readonly _hitPoint = new THREE.Vector3();
  private readonly _woundBoneRefs: WoundBoneRef[] = [];
  private readonly _woundBoneRefPool: WoundBoneRef[] = [];
  private readonly _seenWoundBones = new Set<number>();
  private readonly _hitNormal = new THREE.Vector3();
  private readonly _reflectDir = new THREE.Vector3();
  private readonly _probeA = new THREE.Vector3();
  private readonly _probeB = new THREE.Vector3();
  private readonly _probeC = new THREE.Vector3();
  private rearCapCamZ = -0.35;
  private buttpadCamZ = -0.10;
  private readonly _rayFrom = new CANNON.Vec3();
  private readonly _rayTo = new CANNON.Vec3();
  private readonly _rayResult = new CANNON.RaycastResult();
  private readonly _rayOptions = {
    collisionFilterMask: GRP_FLOOR | GRP_LIVE | GRP_CORPSE,
    skipBackfaces: true,
  };
  private readonly _onHotCasingVaporBound: (pos: THREE.Vector3) => void;

  // Bound event listeners for clean teardown
  private readonly onResizeBound: () => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: (e: MouseEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onPointerLockChangeBound: () => void;
  private readonly onWindowBlurBound: () => void;
  private readonly onVisibilityChangeBound: () => void;
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer = 0;

  // Floor & visual disposables
  private readonly floorGeo: THREE.PlaneGeometry;
  private readonly floorMat: THREE.MeshStandardMaterial;
  private readonly gridTex: THREE.CanvasTexture;
  private readonly laserDotGeo: THREE.SphereGeometry;
  private readonly laserDotMat: THREE.MeshBasicMaterial;
  private readonly laserDot: THREE.Mesh;
  private readonly gazeRayGeo: THREE.BufferGeometry;
  private readonly gazeRayMat: THREE.LineBasicMaterial;
  private readonly gazeRayLine: THREE.Line;
  private readonly _gazePositions = new Float32Array(6);
  private readonly _gazeHeadPos = new THREE.Vector3();
  private readonly _gazeHeadQuat = new THREE.Quaternion();
  private readonly _gazeDir = new THREE.Vector3();
  // Ch.10 pre-allocated Capture Point / CoM debug visual (zero per-frame allocs!)
  private readonly captureLineGeo: THREE.BufferGeometry;
  private readonly captureLineMat: THREE.LineBasicMaterial;
  private readonly captureLine: THREE.Line;
  private readonly _capturePositions = new Float32Array(6);
  private readonly captureRingGeo: THREE.RingGeometry;
  private readonly captureRingMat: THREE.MeshBasicMaterial;
  private readonly captureRing: THREE.Mesh;
  private readonly comDiscGeo: THREE.CircleGeometry;
  private readonly comDiscMat: THREE.MeshBasicMaterial;
  private readonly comDisc: THREE.Mesh;
  private readonly _testHitPt = new THREE.Vector3();
  private readonly _testRayDir = new THREE.Vector3();

  constructor(container: HTMLElement, initialMode: GameMode, callbacks: SimulationCallbacks) {
    this.container = container;
    this.mode = initialMode;
    this.callbacks = callbacks;

    // 1. Renderer setup with software WebGL detection (SwiftShader compatibility)
    const canvas = document.createElement('canvas');
    canvas.setAttribute('data-testid', 'range-canvas');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const glProbe = canvas.getContext('webgl2') || canvas.getContext('webgl');
    let rendererStr = '';
    if (glProbe) {
      const ext = glProbe.getExtension('WEBGL_debug_renderer_info');
      rendererStr = ext ? String(glProbe.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    }
    this.isSoftwareGl = /swiftshader|llvmpipe|software/i.test(rendererStr);

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isSoftwareGl ? 1 : 2));
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = !this.isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = renderer;

    // 2. Clean minimal white test range scene (Phase 1 scope — no art props)
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf4f5f7);
    scene.fog = new THREE.Fog(0xf4f5f7, 34, 88);
    this.scene = scene;

    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    const camera = new THREE.PerspectiveCamera(this.params.bodycamFov, aspect, CH2_NEAR, CH2_FAR);
    camera.rotation.order = 'YXZ';
    this.camera = camera;

    // Exact Chapter 1 8-node gimbal-free chest-mounted bodycam rig
    this.chestRig = new BodycamChestRig(camera, {
      enabled: this.params.bodycamMode,
    });
    scene.add(this.chestRig.playerBodyRoot);

    // Chapter 2 lean 3-pass WebGL2 Bodycam Optics & Post-Process Pipeline
    this.optics = new BodycamOpticsPipeline(
      renderer,
      scene,
      camera,
      this.isSoftwareGl,
      { enabled: this.params.opticsEnabled },
      (lost) => {
        this.contextLostPaused = lost;
        if (lost) {
          this.clearHeldInputState();
        } else {
          this.physics.resetAccumulator();
          this.lastPerfTime = performance.now();
        }
        this.callbacks.onContextChange?.(lost);
      },
    );
    if (this.optics.config.enabled) {
      camera.fov = this.optics.config.fov;
      camera.updateProjectionMatrix();
    }

    // Chapter 3 Stress, Adrenaline & Physiology System (single source of truth for breathing!)
    this.physiology = new PhysiologySystem();

    // Chapter 4 Weighted Player Locomotion & Body Weight System (single source of truth for footsteps!)
    this.locomotion = new LocomotionSystem();
    this.locomotion.setFootstepListener((_foot, intensity) => {
      this.audio.playFootstep(this.locomotion.isSprinting || intensity > 0.78);
    });

    // Permanent soft white-floor bounce HemisphereLight (no shadows, never toggled mid-frame!)
    // Kills dead #000 crush on underside of gloves, cuffs, weapon rails, and legs while preserving shadows.
    this.hemiLight = new THREE.HemisphereLight(0xf0f3f7, 0xd0d4da, this.ch5Config.floorBounceFill);
    scene.add(this.hemiLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.55);
    dirLight.position.set(12, 22, 14);
    if (!this.isSoftwareGl) {
      dirLight.castShadow = true;
      dirLight.shadow.mapSize.set(1024, 1024);
      dirLight.shadow.camera.near = 2;
      dirLight.shadow.camera.far = 65;
      dirLight.shadow.camera.left = -22;
      dirLight.shadow.camera.right = 22;
      dirLight.shadow.camera.top = 22;
      dirLight.shadow.camera.bottom = -22;
      dirLight.shadow.bias = -0.0005;
    }
    scene.add(dirLight);

    const rim = new THREE.DirectionalLight(0xf3f6fb, 0.95);
    rim.position.set(-10, 8, -16);
    scene.add(rim);

    // Subtle gridded white test range floor so depth, velocity & gravity drop read clearly
    this.gridTex = this.createFloorGridTex();
    this.floorGeo = new THREE.PlaneGeometry(140, 140);
    this.floorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.gridTex,
      roughness: 0.94,
      metalness: 0.0,
    });
    const floor = new THREE.Mesh(this.floorGeo, this.floorMat);
    floor.rotation.x = -Math.PI * 0.5;
    floor.receiveShadow = !this.isSoftwareGl;
    scene.add(floor);

    // 3. Core simulation subsystems
    this.physics = new PhysicsWorld(this.params.gravity);
    this.audio = new ProceduralAudio();
    this.pools = new SimPools(scene, this.physics);
    this.blood = new BloodSystem(scene);
    this.weapon = new WeaponController();
    this.debug = new DebugOverlay(scene);

    // Optional subtle low-opacity barrel-aligned laser dot (toggled in Tab Debug)
    this.laserDotGeo = new THREE.SphereGeometry(0.014, 8, 6);
    this.laserDotMat = new THREE.MeshBasicMaterial({
      color: 0xff2222,
      transparent: true,
      opacity: 0.68,
      depthTest: false,
    });
    this.laserDot = new THREE.Mesh(this.laserDotGeo, this.laserDotMat);
    this.laserDot.renderOrder = 999;
    this.laserDot.visible = false;
    scene.add(this.laserDot);

    this.gazeRayGeo = new THREE.BufferGeometry();
    this.gazeRayGeo.setAttribute('position', new THREE.BufferAttribute(this._gazePositions, 3));
    this.gazeRayMat = new THREE.LineBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
    });
    this.gazeRayLine = new THREE.Line(this.gazeRayGeo, this.gazeRayMat);
    this.gazeRayLine.renderOrder = 998;
    this.gazeRayLine.frustumCulled = false;
    this.gazeRayLine.visible = false;
    scene.add(this.gazeRayLine);

    this.captureLineGeo = new THREE.BufferGeometry();
    this.captureLineGeo.setAttribute('position', new THREE.BufferAttribute(this._capturePositions, 3));
    this.captureLineMat = new THREE.LineBasicMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.captureLine = new THREE.Line(this.captureLineGeo, this.captureLineMat);
    this.captureLine.renderOrder = 997;
    this.captureLine.frustumCulled = false;
    this.captureLine.visible = false;
    scene.add(this.captureLine);

    this.captureRingGeo = new THREE.RingGeometry(0.055, 0.085, 20);
    this.captureRingGeo.rotateX(-Math.PI * 0.5);
    this.captureRingMat = new THREE.MeshBasicMaterial({
      color: 0xd97706,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.captureRing = new THREE.Mesh(this.captureRingGeo, this.captureRingMat);
    this.captureRing.renderOrder = 997;
    this.captureRing.visible = false;
    scene.add(this.captureRing);

    this.comDiscGeo = new THREE.CircleGeometry(0.048, 16);
    this.comDiscGeo.rotateX(-Math.PI * 0.5);
    this.comDiscMat = new THREE.MeshBasicMaterial({
      color: 0x16a34a,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
    });
    this.comDisc = new THREE.Mesh(this.comDiscGeo, this.comDiscMat);
    this.comDisc.renderOrder = 997;
    this.comDisc.visible = false;
    scene.add(this.comDisc);

    // Route physics collide foley strictly gated by per-kind impact thresholds & debounces
    this.physics.setContactListener((ev) => {
      if (ev.kind === 'casing_floor') {
        this.audio.playCasingBounce(
          ev.impactSpeed,
          ev.bounceIndex,
          this.pools.getCasingCaliberByBodyId(ev.bodyId),
        );
      } else if (ev.kind === 'mag_floor') {
        this.audio.playMagBounce(ev.impactSpeed, ev.bounceIndex);
      } else if (ev.kind === 'head_floor') {
        this.audio.playHeadFloorKnock(ev.impactSpeed);
      } else {
        this.audio.playLimbFloorThud(ev.impactSpeed);
      }
    });

    // 4. Mount true 1:1 articulated PTR 9CT SBR weapon rig & shoulder-anchored IK arms inside ViewmodelRoot
    //    (Attached directly to PerspectiveCamera — NO clearDepth() so Ch.2 DepthTexture near-field DoF blurs optically!)
    this.rifleMats = createRifleMaterials(
      this.isSoftwareGl ? 1 : Math.min(8, this.renderer.capabilities.getMaxAnisotropy()),
    );
    this.weaponRig = buildArticulatedWeaponRig(this.rifleMats, this.isSoftwareGl);
    this.rig = this.weaponRig.baseRig;

    for (const m of this.rig.muzzleFlashMats) {
      m.blending = THREE.AdditiveBlending;
      m.depthWrite = false;
      m.transparent = true;
    }
    this.rig.muzzleFlashGroup.visible = false;
    this.rig.muzzleLight.intensity = 0;

    const viewmodelRoot = new THREE.Group();
    viewmodelRoot.name = 'ViewmodelRoot';
    camera.add(viewmodelRoot);
    this.viewmodelRoot = viewmodelRoot;

    const weaponPivot = new THREE.Group();
    weaponPivot.name = 'WeaponPivot';
    // Shoulder-pocket pivot anchor so free-aim swings naturally around the rear buttstock (zero IK over-extension!)
    const freeAimPivot = new THREE.Group();
    freeAimPivot.name = 'FreeAimShoulderPivot';
    freeAimPivot.position.set(0, -0.0245, 0.3);
    freeAimPivot.rotation.order = 'YXZ';
    this.weaponRig.root.position.set(0, 0.0245, -0.3);
    freeAimPivot.add(this.weaponRig.root);
    weaponPivot.add(freeAimPivot);
    weaponPivot.position.set(
      POSTURE_NEUTRAL_ALERT.posX,
      POSTURE_NEUTRAL_ALERT.posY,
      POSTURE_NEUTRAL_ALERT.posZ,
    );
    weaponPivot.rotation.order = 'YXZ';
    weaponPivot.rotation.set(
      POSTURE_NEUTRAL_ALERT.rotX,
      POSTURE_NEUTRAL_ALERT.rotY,
      POSTURE_NEUTRAL_ALERT.rotZ,
    );
    viewmodelRoot.add(weaponPivot);
    this.weaponPivot = weaponPivot;
    this.freeAimPivot = freeAimPivot;

    this.fpArms = new FirstPersonArmsRig(scene, this.physics, this.weaponRig);
    viewmodelRoot.add(this.fpArms.group);

    // Chapter 8: Single permanent PointLight + crossed NormalBlending flame blades + instanced smoke/sparks/chips
    this.vfx = new MuzzleVfxSystem(this.scene, this.weaponRig.sockets.muzzle, CH5_WEAPON_SCALE);
    this._onHotCasingVaporBound = (pos: THREE.Vector3) => {
      this.vfx.spawnCasingVapor(
        pos,
        this.ballistics.config.showSmokeAndSparks,
        this.ballistics.config.smokeDensity,
      );
    };

    // 5. Spawn first standing target at 18m facing shooter (+Z)
    this.spawnTarget(0, TARGET_SPAWN_Z);

    // 6. Bind DOM listeners
    this.onResizeBound = this.scheduleDebouncedResize.bind(this);
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseDownBound = this.handleMouseDown.bind(this);
    this.onMouseUpBound = this.handleMouseUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onContextMenuBound = (e: MouseEvent) => e.preventDefault();
    this.onPointerLockChangeBound = this.handlePointerLockChange.bind(this);
    this.onWindowBlurBound = () => {
      this.clearHeldInputState();
    };
    this.onVisibilityChangeBound = () => {
      if (document.hidden) {
        this.clearHeldInputState();
      } else {
        this.lastPerfTime = performance.now();
      }
    };

    window.addEventListener('resize', this.onResizeBound);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.onResizeBound);
      this.resizeObserver.observe(container);
    }
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    canvas.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    canvas.addEventListener('contextmenu', this.onContextMenuBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.addEventListener('blur', this.onWindowBlurBound);
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);

    this.emitDiscrete(true);
    this.lastPerfTime = performance.now();
    this.scheduleNextFrame();
  }

  private clearHeldInputState(): void {
    this.keys.clear();
    this.wantAds = false;
    this.prevWantAds = false;
    this.prevLowReadyRattle = false;
    this.prevLeanSide = 0;
    this.firedSemiSinceTriggerDown = false;
    this.weapon.setTrigger(false);
    this.weapon.setAiming(false);
    if (this.ch5Actions.cancelInspectActions()) {
      this.audio.cancelActiveActionFoley();
    }
  }

  private createFloorGridTex(): THREE.CanvasTexture {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f4f5f7';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(20, 24, 30, 0.055)';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(70, 70);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public setMode(next: GameMode): void {
    const wasPausedOrTitle = this.mode !== 'playing';
    this.mode = next;
    if (next !== 'playing') {
      this.clearHeldInputState();
    }
    if (next === 'playing' && wasPausedOrTitle) {
      this.optics.resetHistory();
    }
    this.audio.setPaused(next === 'paused');
    this.emitDiscrete(true);
  }

  public setDebugOpen(open: boolean): void {
    this.debugOpen = open;
    if (open) {
      this.exitLock();
      this.weapon.setTrigger(false);
    }
    this.emitDiscrete(true);
  }

  public toggleDebugPanel(): void {
    this.setDebugOpen(!this.debugOpen);
  }

  public updateParams(partial: Partial<SimParams>): void {
    this.params = { ...this.params, ...partial };
    if (partial.gravity !== undefined) {
      this.physics.setGravity(this.params.gravity);
    }
    if (partial.jointDamping !== undefined) {
      for (let i = 0; i < this.entities.length; i++) {
        this.entities[i].setJointDamping(this.params.jointDamping);
      }
    }
    if (partial.corpseGroundDamping !== undefined) {
      for (let i = 0; i < this.entities.length; i++) {
        this.entities[i].setCorpseGroundDamping(this.params.corpseGroundDamping);
      }
    }
    if (partial.fireMode !== undefined) {
      this.weapon.setFireMode(this.params.fireMode);
      this.ch5Actions.triggerSelectorFlip(this.params.fireMode === 'auto');
      this.audio.playSelectorFlip(this.params.fireMode);
      this.selectorThumbNudge = 1.0;
    }
    if (partial.bodycamMode !== undefined) {
      this.chestRig.setConfig({ enabled: partial.bodycamMode });
    }
    if (partial.opticsEnabled !== undefined) {
      this.optics.setConfig({ enabled: partial.opticsEnabled });
    }
    if (partial.bodycamFov !== undefined) {
      this.optics.setConfig({ fov: partial.bodycamFov });
    }
    if (partial.keepCorpses === false) {
      this.pruneCorpses(0);
    } else if (partial.maxCorpses !== undefined) {
      this.pruneCorpses(this.params.maxCorpses);
    }
    this.emitDiscrete(true);
  }

  public setCh1Config(partial: Partial<BodycamMountConfig>): void {
    this.chestRig.setConfig(partial);
    if (partial.enabled !== undefined && this.params.bodycamMode !== partial.enabled) {
      this.params.bodycamMode = partial.enabled;
      this.emitDiscrete(true);
    }
  }

  public resetCh1Config(): BodycamMountConfig {
    this.chestRig.resetConfigDefaults();
    this.params.bodycamMode = this.chestRig.config.enabled;
    this.emitDiscrete(true);
    return { ...this.chestRig.config };
  }

  public getCh1Config(): BodycamMountConfig {
    return this.chestRig.config;
  }

  public setCh2Config(partial: Partial<Ch2OpticsConfig>): void {
    this.optics.setConfig(partial);
    let dirty = false;
    if (partial.enabled !== undefined && this.params.opticsEnabled !== partial.enabled) {
      this.params.opticsEnabled = partial.enabled;
      dirty = true;
    }
    if (partial.fov !== undefined && this.params.bodycamFov !== partial.fov) {
      this.params.bodycamFov = partial.fov;
      dirty = true;
    }
    if (dirty) this.emitDiscrete(true);
  }

  public resetCh2Config(): Ch2OpticsConfig {
    this.optics.resetConfigDefaults();
    this.params.opticsEnabled = this.optics.config.enabled;
    this.params.bodycamFov = this.optics.config.fov;
    this.emitDiscrete(true);
    return { ...this.optics.config };
  }

  public getCh2Config(): Ch2OpticsConfig {
    return this.optics.config;
  }

  public triggerFlashDip(strength = 1.0): void {
    this.optics.triggerFlashExposureDip(strength);
  }

  public setCh3Config(partial: Partial<Ch3PhysiologyConfig>): void {
    this.physiology.setConfig(partial);
    if (partial.enabled === false) {
      this.chestRig.setExternalBreathOverride(false);
      this.chestRig.externalHooksNode.position.set(0, 0, 0);
      this.chestRig.externalHooksNode.rotation.set(0, 0, 0);
      this.optics.setStressUniforms(0, 0, 0, 0);
    }
  }

  public resetCh3Config(): Ch3PhysiologyConfig {
    this.physiology.resetConfigDefaults();
    return { ...this.physiology.config };
  }

  public getCh3Config(): Ch3PhysiologyConfig {
    return this.physiology.config;
  }

  public triggerStartleSpike(): void {
    this.physiology.triggerStartleSpike();
  }

  public setMaxAdrenaline(): void {
    this.physiology.setMaxAdrenaline();
  }

  public setExhausted(): void {
    this.physiology.setExhausted();
  }

  public calmResetPhysiology(): void {
    this.physiology.reset();
    this.optics.setStressUniforms(0, 0, 0, 0);
  }

  public setCh4Config(partial: Partial<Ch4LocomotionConfig>): void {
    this.locomotion.setConfig(partial);
  }

  public resetCh4Config(): Ch4LocomotionConfig {
    this.locomotion.resetConfigDefaults();
    return { ...this.locomotion.config };
  }

  public getCh4Config(): Ch4LocomotionConfig {
    return this.locomotion.config;
  }

  public setCh5Config(partial: Partial<Ch5RigConfig>): void {
    this.ch5Config = { ...this.ch5Config, ...partial };
    this.hemiLight.intensity = Math.max(0, Math.min(2.0, this.ch5Config.floorBounceFill));
    this.fpArms.setGloveSleeveLift(this.ch5Config.gloveSleeveLift);
  }

  public resetCh5Config(): Ch5RigConfig {
    this.ch5Config = { ...DEFAULT_CH5_RIG_CONFIG };
    this.hemiLight.intensity = this.ch5Config.floorBounceFill;
    this.fpArms.setGloveSleeveLift(this.ch5Config.gloveSleeveLift);
    return { ...this.ch5Config };
  }

  public getCh5Config(): Ch5RigConfig {
    return { ...this.ch5Config };
  }

  public testCh5TacticalReload(): void {
    const physSnap = this.physiology.getSnapshot();
    this.weapon.setAiming(false);
    this.recoil.flush(this.ch5Actions.boltLockedOpen);
    this.ch5Actions.forceStartAction('reload_tactical', physSnap.baselineStress, this.ch5Config.physFumbleScale);
    this.weapon.isReloading = true;
    this.physiology.onReloadStart();
    this.emitDiscrete(true);
  }

  public testCh5EmptyReload(): void {
    const physSnap = this.physiology.getSnapshot();
    this.weapon.setAiming(false);
    this.weapon.ammo = 0;
    this.recoil.flush(true);
    this.ch5Actions.onAmmoChanged(0);
    this.ch5Actions.forceStartAction('reload_empty', physSnap.baselineStress, this.ch5Config.physFumbleScale);
    this.weapon.isReloading = true;
    this.physiology.onReloadStart();
    this.emitDiscrete(true);
  }

  public testCh5PressCheck(): void {
    if (this.ch5Actions.state === 'none') {
      this.ch5Actions.startPressCheck();
    } else if (this.ch5Actions.state === 'press_check') {
      this.ch5Actions.cancelPressCheck();
    }
  }

  public testCh5MagCheck(): void {
    if (this.ch5Actions.state === 'none') {
      this.ch5Actions.startMagCheck();
    } else if (this.ch5Actions.state === 'mag_check') {
      this.ch5Actions.cancelMagCheck();
    }
  }

  public toggleCh5BoltLock(): boolean {
    const locked = this.ch5Actions.toggleBoltLock();
    return locked;
  }

  public clearDroppedMags(): void {
    this.fpArms.clearDroppedMags();
  }

  public getCh5Telemetry(): Ch5Telemetry {
    return {
      actionState: this.ch5Actions.state,
      boltState: this.ch5Actions.boltLockedOpen ? 'LockedOpen' : 'Closed',
      triggerFinger: this.lastTriggerReady ? 'OnTrigger' : 'Safe',
      droppedMags: this.fpArms.getDroppedMagCount(),
      maxDroppedMags: MAX_DROPPED_MAGS,
    };
  }

  public setCh6Config(partial: Partial<Ch6FreeAimConfig>): void {
    this.freeAim.setConfig(partial);
    this.weaponRig.setStockCollapse(this.freeAim.config.stockCollapse);
    this.weaponRig.setRearApertureWidth(this.freeAim.config.rearApertureWidth);
  }

  public resetCh6Config(): Ch6FreeAimConfig {
    this.freeAim.resetConfigDefaults();
    this.weaponRig.setStockCollapse(this.freeAim.config.stockCollapse);
    this.weaponRig.setRearApertureWidth(this.freeAim.config.rearApertureWidth);
    return { ...this.freeAim.config };
  }

  public getCh6Config(): Ch6FreeAimConfig {
    return this.freeAim.config;
  }

  public getCh6Telemetry(): FreeAimTelemetry {
    const t = this.freeAim.getTelemetry();
    t.rearCapCamZ = this.rearCapCamZ;
    t.buttpadCamZ = this.buttpadCamZ;
    return t;
  }

  public setCh7Config(partial: Partial<Ch7RecoilConfig>): void {
    this.recoil.setConfig(partial);
  }

  public applyCh7Preset(preset: RecoilPresetId): Ch7RecoilConfig {
    return this.recoil.applyPreset(preset);
  }

  public resetCh7Config(): Ch7RecoilConfig {
    return this.recoil.resetConfigDefaults();
  }

  public getCh7Config(): Ch7RecoilConfig {
    return this.recoil.config;
  }

  public getCh7Telemetry(): Ch7RecoilTelemetry {
    return this.recoil.getTelemetry();
  }

  public getCh7ScatterPoints(): ShotScatterPoint[] {
    return this.recoil.getScatterPoints();
  }

  public setCh8Config(partial: Partial<Ch8Config>): void {
    this.ballistics.setConfig(partial);
    this.pools.setBrassBrightness(this.ballistics.config.brassBrightness);
  }

  public resetCh8Config(): Ch8Config {
    const next = this.ballistics.resetConfigDefaults();
    this.pools.setBrassBrightness(next.brassBrightness);
    return next;
  }

  public getCh8Config(): Ch8Config {
    return this.ballistics.config;
  }

  public getCh8Telemetry(): Ch8Telemetry {
    const counts = this.vfx.getCounts();
    return {
      activeProjectiles: this.ballistics.countActive(),
      activeSmoke: counts.smoke,
      activeSparks: counts.sparks,
      restingCasings: this.pools.getRestingCasingCount(),
      maxCasings: MAX_CASINGS,
      lastImpactKind: this.ballistics.lastImpactKind,
      lastImpactLabel: this.ballistics.lastImpactLabel,
      lastImpactVelMps: this.ballistics.lastImpactVelMps,
      lastImpactKePct: this.ballistics.lastImpactKePct,
    };
  }

  public getRagdollIntegrityTelemetry(): RagdollIntegrityTelemetry {
    let maxJointErrorM = 0;
    let socketClamps = this.retiredSocketClamps;
    let blockedDouble = this.retiredBlockedDoubleKills;
    let activeCorpses = 0;
    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i];
      if (!e.alive) {
        activeCorpses += 1;
        if (e.maxJointErrorM > maxJointErrorM) maxJointErrorM = e.maxJointErrorM;
      }
      socketClamps += e.socketClampsCount;
      blockedDouble += e.blockedDoubleKills;
    }
    return {
      maxJointErrorCm: maxJointErrorM * 100,
      socketClampsCount: socketClamps,
      blockedDoubleKills: blockedDouble,
      activeCorpses,
      maxCorpses: this.params.maxCorpses,
    };
  }

  public setCh9Config(partial: Partial<Ch9TargetConfig>): void {
    this.ch9Config = { ...this.ch9Config, ...partial };
    if (!this.ch9Config.showGazeRay) {
      this.gazeRayLine.visible = false;
    }
    this.callbacks.onCh9Telemetry?.(this.getCh9Telemetry());
  }

  public resetCh9Config(): Ch9TargetConfig {
    this.ch9Config = { ...DEFAULT_CH9_TARGET_CONFIG };
    this.gazeRayLine.visible = false;
    this.callbacks.onCh9Telemetry?.(this.getCh9Telemetry());
    return { ...this.ch9Config };
  }

  public getCh9Config(): Ch9TargetConfig {
    return { ...this.ch9Config };
  }

  public triggerCh9Startle(): void {
    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i];
      if (e.alive) e.life.triggerStartle(1.0);
    }
    this.callbacks.onCh9Telemetry?.(this.getCh9Telemetry());
  }

  private getPrimaryAliveEntity(): RagdollEntity | null {
    if (this.activeTarget && this.activeTarget.alive) return this.activeTarget;
    for (let i = this.entities.length - 1; i >= 0; i--) {
      if (this.entities[i].alive) return this.entities[i];
    }
    return null;
  }

  public getCh9Telemetry(): Ch9Telemetry {
    const t = this.getPrimaryAliveEntity();
    let liveCount = 0;
    for (let i = 0; i < this.entities.length; i++) {
      if (this.entities[i].alive) liveCount += 1;
    }
    return {
      archetype: t ? t.life.profile.archetype : 'casual',
      awareness: t ? t.life.awareness : 'casual',
      buildScale: t ? t.life.profile.buildScale : 1.0,
      breathBpm: t ? t.life.out.breathBpm : 0,
      threat: t ? t.life.threat : 0,
      liveCount,
      geomCount: this.renderer.info.memory.geometries,
      texCount: this.renderer.info.memory.textures,
    };
  }

  public setCh10Config(partial: Partial<Ch10HitReactionConfig>): void {
    this.ch10Config = { ...this.ch10Config, ...partial };
    if (!this.ch10Config.showCapturePoint) {
      this.captureLine.visible = false;
      this.captureRing.visible = false;
      this.comDisc.visible = false;
    }
    this.callbacks.onCh10Telemetry?.(this.getCh10Telemetry());
  }

  public resetCh10Config(): Ch10HitReactionConfig {
    this.ch10Config = { ...DEFAULT_CH10_CONFIG };
    this.captureLine.visible = false;
    this.captureRing.visible = false;
    this.comDisc.visible = false;
    this.callbacks.onCh10Telemetry?.(this.getCh10Telemetry());
    return { ...this.ch10Config };
  }

  public getCh10Config(): Ch10HitReactionConfig {
    return { ...this.ch10Config };
  }

  public getCh10Telemetry(): Ch10Telemetry {
    const t = this.getPrimaryAliveEntity();
    if (!t) {
      return {
        staggerLoad: 0,
        injurySeverity: 0,
        legIntegrityL: 0,
        legIntegrityR: 0,
        pelvisIntegrity: 0,
        stanceMode: 'standing',
        primaryWoundZone: 'none',
      };
    }
    return t.hitReactions.getTelemetry();
  }

  /**
   * 1-Click non-lethal directional zone test button handler for Ch.10 inspection (great at 0.15x slow-mo!).
   */
  public triggerCh10TestHit(zone: TestHitZone): void {
    let target = this.getPrimaryAliveEntity();
    if (!target) {
      this.spawnTarget();
      target = this.getPrimaryAliveEntity();
    }
    if (!target) return;

    const hr = target.hitReactions;
    const facing = target.life.facingYaw;
    // Shoot from the player's general front-to-back direction relative to the target
    const fwdX = Math.sin(facing);
    const fwdZ = Math.cos(facing);
    const leftX = Math.cos(facing);
    const leftZ = -Math.sin(facing);
    // Bullet travels INTO target's front (-facing forward)
    this._testRayDir.set(-fwdX, -0.04, -fwdZ).normalize();

    let part: import('./config').BodyPart = 'torso';
    let offsetLeft = 0;
    let offsetUp = 0;
    let offsetFwd = 0.11;
    let keRatio = 0.96;

    if (zone === 'chest') {
      part = 'torso';
      offsetLeft = 0;
      offsetUp = 0.08;
      offsetFwd = target.dims.halfExtents.torso[2];
    } else if (zone === 'shoulderL') {
      part = 'torso';
      offsetLeft = 0.16;
      offsetUp = 0.15;
      offsetFwd = target.dims.halfExtents.torso[2];
    } else if (zone === 'armR') {
      part = 'forearmR';
      offsetLeft = 0;
      offsetUp = 0;
      offsetFwd = 0.04;
      keRatio = 0.92;
    } else if (zone === 'kneeL') {
      part = 'thighL';
      offsetLeft = 0;
      offsetUp = -0.14;
      offsetFwd = 0.07;
      keRatio = 0.95;
    } else if (zone === 'abdomen') {
      part = 'torso';
      offsetLeft = 0;
      offsetUp = -0.16;
      offsetFwd = target.dims.halfExtents.torso[2];
    }

    const seg = target.segments.get(part)!;
    this._testHitPt.set(
      seg.body.position.x + leftX * offsetLeft + fwdX * offsetFwd,
      seg.body.position.y + offsetUp,
      seg.body.position.z + leftZ * offsetLeft + fwdZ * offsetFwd,
    );

    const res = target.applyBallisticHit(
      part,
      this._testHitPt,
      this._testRayDir,
      this.params.bulletImpulse * keRatio,
      this.params.muscleDecayTime,
      this.params.corpseImpulseScale,
      {
        headTorqueScale: this.params.headTorqueScale,
        corpseGroundDamping: this.params.corpseGroundDamping,
        deferTransition: false,
        keRatio,
        ch10Config: this.ch10Config,
        nonLethalTest: true,
      },
    );

    // Fire Ch.12 blood wound reaction on 1-click non-lethal test shots so soak/drips ride Ch.10 kneels!
    this._hitNormal.set(fwdX, 0.04, fwdZ).normalize();
    this._boneVel.copy(seg.kinVel);
    const localWound = this.blood.onBallisticWound({
      entityId: target.id,
      boneGroup: seg.bone,
      boneWorldVel: this._boneVel,
      hitWorldPos: this._testHitPt,
      hitWorldNormal: this._hitNormal,
      bulletDir: this._testRayDir,
      impactVel: 380,
      keRatio,
      bodyPart: part,
      isExit: false,
      isAlive: true,
    });
    target.recordWoundNode(seg.bone, localWound, part);

    this.audio.playFleshHit(false);
    this.lastHitPart = res.label;
    this.lastHitHeadshot = false;
    this.lastHitAge = 0;
    this.hitMarkerTimer = 0.16;
    void hr;
    this.callbacks.onCh10Telemetry?.(this.getCh10Telemetry());
    this.callbacks.onCh9Telemetry?.(this.getCh9Telemetry());
    this.callbacks.onCh12Telemetry?.(this.getCh12Telemetry());
    this.emitDiscrete(true);
  }

  public setCh11Config(partial: Partial<Ch11DeathConfig>): void {
    this.ch11Config = { ...this.ch11Config, ...partial };
    this.callbacks.onCh11Telemetry?.(this.getCh11Telemetry());
  }

  public resetCh11Config(): Ch11DeathConfig {
    this.ch11Config = { ...DEFAULT_CH11_CONFIG };
    this.callbacks.onCh11Telemetry?.(this.getCh11Telemetry());
    return { ...this.ch11Config };
  }

  public getCh11Config(): Ch11DeathConfig {
    return { ...this.ch11Config };
  }

  public getCh11Telemetry(): Ch11Telemetry {
    let target: RagdollEntity | null = null;
    if (this.lastCorpseEntityId >= 0) {
      target = this.entities.find((e) => e.id === this.lastCorpseEntityId && !e.alive) ?? null;
    }
    if (!target) {
      for (let i = this.entities.length - 1; i >= 0; i--) {
        if (!this.entities[i].alive) {
          target = this.entities[i];
          break;
        }
      }
    }
    if (!target) {
      return {
        lastProfile: 'none',
        muscleTone: 1.0,
        fallSide: 0,
        postMortemTimer: 0,
        maxJointErrorCm: 0,
      };
    }
    return target.deathProfile.getTelemetry(target.maxJointErrorM);
  }

  /**
   * 1-Click lethal collapse test button handler for Ch.11 inspection (great at 0.15x slow-mo!).
   */
  public triggerCh11TestKill(profile: DeathProfileId): void {
    let target = this.getPrimaryAliveEntity();
    if (!target) {
      this.spawnTarget();
      target = this.getPrimaryAliveEntity();
    }
    if (!target) return;

    const facing = target.life.facingYaw;
    const fwdX = Math.sin(facing);
    const fwdZ = Math.cos(facing);
    this._testRayDir.set(-fwdX, -0.05, -fwdZ).normalize();

    let part: import('./config').BodyPart = 'torso';
    let offsetFwd = target.dims.halfExtents.torso[2];
    if (profile === 'cns') {
      part = 'head';
      offsetFwd = 0.08;
    } else if (profile === 'spinal') {
      part = 'pelvis';
      offsetFwd = target.dims.halfExtents.pelvis[2];
    }

    const seg = target.segments.get(part)!;
    this._testHitPt.set(
      seg.body.position.x + fwdX * offsetFwd,
      seg.body.position.y + (profile === 'thoracic' ? 0.06 : 0),
      seg.body.position.z + fwdZ * offsetFwd,
    );
    // Force lethal damage cleanly for 1-click profile inspection (preserves Ch.10 kneeling pose too!)
    target.hp = 1;
    const res = target.applyBallisticHit(
      part,
      this._testHitPt,
      this._testRayDir,
      this.params.bulletImpulse,
      this.params.muscleDecayTime,
      this.params.corpseImpulseScale,
      {
        headTorqueScale: this.params.headTorqueScale,
        corpseGroundDamping: this.params.corpseGroundDamping,
        deferTransition: false,
        keRatio: 1.0,
        ch10Config: this.ch10Config,
        ch11Config: this.ch11Config,
        preset: this.recoil.config.preset,
        forcedDeathProfile: profile,
      },
    );
    if (res.killed) {
      this.lastCorpseEntityId = target.id;
      this.kills += 1;
      if (res.headshot) this.headshots += 1;
      if (target === this.activeTarget) {
        this.activeTarget = null;
        this.respawnTimer = 2.6;
      }
      this.pruneCorpses(this.params.maxCorpses);
    }
    // Emit realistic Ch.12 entry + exit spray on 1-click lethal profile tests
    this._hitNormal.set(fwdX, 0.05, fwdZ).normalize();
    this._boneVel.copy(seg.kinVel);
    const entryLocal = this.blood.onBallisticWound({
      entityId: target.id,
      boneGroup: seg.bone,
      boneWorldVel: this._boneVel,
      hitWorldPos: this._testHitPt,
      hitWorldNormal: this._hitNormal,
      bulletDir: this._testRayDir,
      impactVel: 420,
      keRatio: 1.0,
      bodyPart: part,
      isExit: false,
      isAlive: true,
    });
    target.recordWoundNode(seg.bone, entryLocal, part);
    if (profile === 'cns' || profile === 'thoracic') {
      this._exitPoint.copy(this._testHitPt).addScaledVector(this._testRayDir, Math.max(0.1, seg.halfExtents[2] * 2.1));
      const exitLocal = this.blood.onBallisticWound({
        entityId: target.id,
        boneGroup: seg.bone,
        boneWorldVel: this._boneVel,
        hitWorldPos: this._exitPoint,
        hitWorldNormal: this._testRayDir,
        bulletDir: this._testRayDir,
        impactVel: 310,
        keRatio: 0.72,
        bodyPart: part,
        isExit: true,
        isAlive: true,
      });
      target.recordWoundNode(seg.bone, exitLocal, part);
    }

    this.audio.playFleshHit(res.headshot);
    this.callbacks.onCh11Telemetry?.(this.getCh11Telemetry());
    this.callbacks.onCh12Telemetry?.(this.getCh12Telemetry());
    this.callbacks.onRagdollIntegrityTelemetry?.(this.getRagdollIntegrityTelemetry());
    this.emitDiscrete(true);
  }

  public setCh12Config(partial: Partial<Ch12BloodConfig>): void {
    this.ch12Config = { ...this.ch12Config, ...partial };
    this.blood.setConfig(this.ch12Config);
    this.callbacks.onCh12Telemetry?.(this.getCh12Telemetry());
  }

  public resetCh12Config(): Ch12BloodConfig {
    this.ch12Config = this.blood.resetConfig();
    this.callbacks.onCh12Telemetry?.(this.getCh12Telemetry());
    return { ...this.ch12Config };
  }

  public getCh12Config(): Ch12BloodConfig {
    return this.blood.getConfig();
  }

  public getCh12Telemetry(): Ch12Telemetry {
    return this.blood.getTelemetry();
  }

  public setCh13Config(partial: Partial<Ch13MicConfig>): void {
    this.audio.unlock();
    this.audio.setCh13Config(partial);
    this.callbacks.onCh13Telemetry?.(this.audio.getCh13Telemetry());
  }

  public resetCh13Config(): Ch13MicConfig {
    const next = this.audio.resetCh13Config();
    this.callbacks.onCh13Telemetry?.(this.audio.getCh13Telemetry());
    return next;
  }

  public getCh13Config(): Ch13MicConfig {
    return this.audio.getCh13Config();
  }

  public getCh13Telemetry(): Ch13Telemetry {
    return this.audio.getCh13Telemetry();
  }

  public triggerCh13TestShot(caliber: RecoilPresetId): void {
    this.audio.playTestShot(caliber);
    this.callbacks.onCh13Telemetry?.(this.audio.getCh13Telemetry());
  }

  public triggerCh13TestBurst(): void {
    this.audio.playTestBurst(this.recoil.config.preset);
    this.callbacks.onCh13Telemetry?.(this.audio.getCh13Telemetry());
  }

  public setCh14Config(partial: Partial<Ch14FoleyConfig>): void {
    this.audio.setCh14Config(partial);
    this.callbacks.onCh14Telemetry?.(this.audio.getCh14Telemetry());
  }

  public resetCh14Config(): Ch14FoleyConfig {
    const next = this.audio.resetCh14Config();
    this.callbacks.onCh14Telemetry?.(this.audio.getCh14Telemetry());
    return next;
  }

  public getCh14Config(): Ch14FoleyConfig {
    return this.audio.getCh14Config();
  }

  public getCh14Telemetry(): Ch14Telemetry {
    return this.audio.getCh14Telemetry();
  }

  public triggerCh14Preview(
    kind: 'brass' | 'mag' | 'tacReload' | 'hkSlap' | 'dryClick' | 'pressCheck',
  ): void {
    if (kind === 'brass') {
      this.audio.previewCh14BrassTumble(this.recoil.config.preset);
    } else if (kind === 'mag') {
      this.audio.previewCh14EmptyMagDrop();
    } else if (kind === 'tacReload') {
      this.audio.previewCh14TacReload();
    } else if (kind === 'hkSlap') {
      this.audio.previewCh14HkSlap();
    } else if (kind === 'dryClick') {
      this.audio.previewCh14DryClick();
    } else {
      this.audio.previewCh14PressCheck();
    }
    this.callbacks.onCh14Telemetry?.(this.audio.getCh14Telemetry());
  }

  public clearBloodAndPools(): void {
    this.blood.clearAll();
    for (let i = 0; i < this.entities.length; i++) {
      this.entities[i].poolStarted = false;
      this.entities[i].poolId = -1;
      this.entities[i].woundNodes.length = 0;
    }
    this.callbacks.onCh12Telemetry?.(this.getCh12Telemetry());
  }

  public spawnTestBloodPool(): number {
    this.camera.getWorldPosition(this._camWorld);
    this.camera.getWorldDirection(this._camFwd);
    let hx = this._camFwd.x;
    let hz = this._camFwd.z;
    const hlen = Math.hypot(hx, hz);
    if (hlen < 1e-4) {
      hx = 0;
      hz = -1;
    } else {
      hx /= hlen;
      hz /= hlen;
    }
    const px = Math.max(-WORLD_HALF_X + 1, Math.min(WORLD_HALF_X - 1, this._camWorld.x + hx * 2.2));
    const pz = Math.max(WORLD_MIN_Z + 1, Math.min(WORLD_MAX_Z - 1, this._camWorld.z + hz * 2.2));
    const id = this.blood.spawnTestPool(px, pz);
    this.callbacks.onCh12Telemetry?.(this.getCh12Telemetry());
    return id;
  }

  private fillWoundBoneRefs(): WoundBoneRef[] {
    const out = this._woundBoneRefs;
    out.length = 0;
    this._seenWoundBones.clear();
    let poolIdx = 0;
    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i];
      const wn = e.woundNodes;
      for (let j = 0; j < wn.length; j++) {
        const node = wn[j];
        const key = node.bone.id;
        if (this._seenWoundBones.has(key)) continue;
        this._seenWoundBones.add(key);
        const seg = e.segments.get(node.part);
        if (!seg) continue;
        const bx = seg.body.position.x;
        const by = seg.body.position.y;
        const bz = seg.body.position.z;
        const vx = e.alive ? seg.kinVel.x : seg.body.velocity.x;
        const vy = e.alive ? seg.kinVel.y : seg.body.velocity.y;
        const vz = e.alive ? seg.kinVel.z : seg.body.velocity.z;
        const horizSpeed = Math.hypot(vx, vz);
        const speed = Math.hypot(vx, vy, vz);
        let ref = this._woundBoneRefPool[poolIdx];
        if (!ref) {
          ref = {
            entityId: e.id,
            boneGroup: node.bone,
            bodyPart: node.part,
            isAlive: e.alive,
            speed,
            horizSpeed,
            posY: by,
            posX: bx,
            posZ: bz,
            velX: vx,
            velZ: vz,
            velLen: horizSpeed,
          };
          this._woundBoneRefPool.push(ref);
        } else {
          ref.entityId = e.id;
          ref.boneGroup = node.bone;
          ref.bodyPart = node.part;
          ref.isAlive = e.alive;
          ref.speed = speed;
          ref.horizSpeed = horizSpeed;
          ref.posY = by;
          ref.posX = bx;
          ref.posZ = bz;
          ref.velX = vx;
          ref.velZ = vz;
          ref.velLen = horizSpeed;
        }
        out.push(ref);
        poolIdx += 1;
      }
    }
    return out;
  }

  private updateCapturePointDebug(): void {
    if (!this.ch10Config.showCapturePoint || this.mode !== 'playing') {
      this.captureLine.visible = false;
      this.captureRing.visible = false;
      this.comDisc.visible = false;
      return;
    }
    const target = this.getPrimaryAliveEntity();
    if (!target) {
      this.captureLine.visible = false;
      this.captureRing.visible = false;
      this.comDisc.visible = false;
      return;
    }
    const hr = target.hitReactions.out;
    const pos = this._capturePositions;
    pos[0] = hr.comWorldX;
    pos[1] = 0.018;
    pos[2] = hr.comWorldZ;
    pos[3] = hr.capturePointX;
    pos[4] = 0.018;
    pos[5] = hr.capturePointZ;
    const attr = this.captureLineGeo.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
    this.captureLine.visible = true;

    this.captureRing.position.set(hr.capturePointX, 0.016, hr.capturePointZ);
    this.captureRing.visible = true;

    this.comDisc.position.set(hr.comWorldX, 0.015, hr.comWorldZ);
    this.comDisc.visible = true;
  }

  private fillCh9InputsForEntity(e: RagdollEntity): TargetLifeInputs {
    const head = e.segments.get('head');
    const torso = e.segments.get('torso');
    const inp = this._ch9Inputs;
    inp.rootX = e.hitReactions.rootX;
    inp.rootZ = e.hitReactions.rootZ;
    inp.headWorldX = head ? head.body.position.x : e.hitReactions.rootX;
    inp.headWorldY = head ? head.body.position.y : e.dims.restPos.head[1];
    inp.headWorldZ = head ? head.body.position.z : e.hitReactions.rootZ;
    inp.chestWorldX = torso ? torso.body.position.x : e.hitReactions.rootX;
    inp.chestWorldY = torso ? torso.body.position.y : e.dims.restPos.torso[1];
    inp.chestWorldZ = torso ? torso.body.position.z : e.hitReactions.rootZ;
    inp.playerX = this._camWorld.x;
    inp.playerY = this._camWorld.y;
    inp.playerZ = this._camWorld.z;
    inp.barrelRayOriginX = this._muzzleWorld.x;
    inp.barrelRayOriginY = this._muzzleWorld.y;
    inp.barrelRayOriginZ = this._muzzleWorld.z;
    inp.barrelRayDirX = this._barrelFwd.x;
    inp.barrelRayDirY = this._barrelFwd.y;
    inp.barrelRayDirZ = this._barrelFwd.z;
    inp.laserActive = this.params.showLaser;
    inp.playerHasGun = true;
    return inp;
  }

  private updateGazeRay(): void {
    if (!this.ch9Config.showGazeRay || this.mode !== 'playing') {
      this.gazeRayLine.visible = false;
      return;
    }
    const target = this.getPrimaryAliveEntity();
    const headSeg = target?.segments.get('head');
    if (!target || !headSeg) {
      this.gazeRayLine.visible = false;
      return;
    }
    headSeg.bone.getWorldPosition(this._gazeHeadPos);
    headSeg.bone.getWorldQuaternion(this._gazeHeadQuat);
    // Target local forward axis is +Z
    this._gazeDir.set(0, 0, 1).applyQuaternion(this._gazeHeadQuat).normalize();
    const pos = this._gazePositions;
    pos[0] = this._gazeHeadPos.x;
    pos[1] = this._gazeHeadPos.y + 0.025;
    pos[2] = this._gazeHeadPos.z;
    pos[3] = pos[0] + this._gazeDir.x * 2.5;
    pos[4] = pos[1] + this._gazeDir.y * 2.5;
    pos[5] = pos[2] + this._gazeDir.z * 2.5;
    const attr = this.gazeRayGeo.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
    this.gazeRayLine.visible = true;
  }

  /**
   * Fix Ch.2 stress test: rapidly spawns & kills 7 targets straight past MAX_CORPSES = 5
   * using real deferred atomic transitions, slot teardowns, and double-hit guard verification.
   */
  public runRolloverBurstTest(): void {
    const dir = new THREE.Vector3(0, -0.05, -1).normalize();
    for (let i = 0; i < 7; i++) {
      const slotX = ((i % 5) - 2) * 1.55;
      const slotZ = TARGET_SPAWN_Z - Math.floor(i / 5) * 2.2;
      this.spawnTarget(slotX, slotZ);
      const t = this.activeTarget;
      if (!t) continue;
      const headPos = t.segments.get('head')!.body.position;
      const hitPt = new THREE.Vector3(headPos.x, headPos.y, headPos.z + 0.08);
      const res1 = t.applyBallisticHit(
        'head',
        hitPt,
        dir,
        this.params.bulletImpulse,
        this.params.muscleDecayTime,
        this.params.corpseImpulseScale,
        {
          headTorqueScale: this.params.headTorqueScale,
          corpseGroundDamping: this.params.corpseGroundDamping,
          deferTransition: true,
          ch11Config: this.ch11Config,
          preset: this.recoil.config.preset,
          skipPostMortem: true, // keep automated stress/burst sleeping fast!
        },
      );
      const headSeg = t.segments.get('head')!;
      const headWound = this.blood.onBallisticWound({
        entityId: t.id,
        boneGroup: headSeg.bone,
        boneWorldVel: headSeg.kinVel,
        hitWorldPos: hitPt,
        hitWorldNormal: this._hitNormal.set(0, 0, 1),
        bulletDir: dir,
        impactVel: 420,
        keRatio: 1.0,
        bodyPart: 'head',
        isExit: false,
        isAlive: true,
      });
      t.recordWoundNode(headSeg.bone, headWound, 'head');
      if (res1.killed) {
        this.lastCorpseEntityId = t.id;
        this.kills += 1;
        this.headshots += 1;
      }
      // Simulate same-frame penetrating second bone hit to verify one-shot guard blocks double-kill!
      const torsoPos = t.segments.get('torso')!.body.position;
      t.applyBallisticHit(
        'torso',
        new THREE.Vector3(torsoPos.x, torsoPos.y, torsoPos.z + 0.1),
        dir,
        this.params.bulletImpulse * 0.7,
        this.params.muscleDecayTime,
        this.params.corpseImpulseScale,
        {
          headTorqueScale: this.params.headTorqueScale,
          corpseGroundDamping: this.params.corpseGroundDamping,
          deferTransition: true,
          ch11Config: this.ch11Config,
          preset: this.recoil.config.preset,
          skipPostMortem: true,
        },
      );
      this.flushPendingLifecycleOps();
      // Step 2 physics ticks between kills so slot rollover overlaps live falling dynamics!
      for (let s = 0; s < 2; s++) {
        this.physics.stepOnce(
          (dt) => {
            this.flushPendingLifecycleOps();
            for (let k = 0; k < this.entities.length; k++) {
              const ek = this.entities[k];
              if (ek.alive) {
                ek.updateKinematicPose(
                  dt,
                  this.physics.getSimTime(),
                  undefined,
                  this.ch9Config,
                  this.ch10Config,
                  false,
                );
              } else {
                ek.preSubStepDynamic(dt, this.ch11Config, false);
              }
            }
          },
          (dt) => {
            for (let k = 0; k < this.entities.length; k++) {
              this.entities[k].postSubStepDynamic(dt);
            }
          },
        );
      }
    }
    this.flushPendingLifecycleOps();
    if (!this.entities.some((e) => e.alive)) {
      this.spawnTarget();
    }
    this.callbacks.onRagdollIntegrityTelemetry?.(this.getRagdollIntegrityTelemetry());
    this.emitDiscrete(true);
  }

  private flushPendingLifecycleOps(): void {
    // Execute pending death transitions & post-mortem impulses strictly between world.step() calls
    let anyTransitioned = false;
    for (let i = 0; i < this.entities.length; i++) {
      const hadPending = this.entities[i].pendingDeathTransition;
      this.entities[i].flushPendingDeathTransition();
      if (hadPending) anyTransitioned = true;
    }
    if (this.pendingPruneCap !== null) {
      const cap = this.pendingPruneCap;
      this.pendingPruneCap = null;
      this.executePruneCorpses(cap);
    } else if (anyTransitioned) {
      this.executePruneCorpses(this.params.keepCorpses ? this.params.maxCorpses : 0);
    }
  }

  public stepOneFrame(): void {
    this.audio.unlock();
    const simTime = this.physics.getSimTime();
    this.flushPendingLifecycleOps();
    this.physics.stepOnce(
      (dt) => {
        this.inPhysicsSubStep = true;
        this.flushPendingLifecycleOps();
        for (let i = 0; i < this.entities.length; i++) {
          const ei = this.entities[i];
          if (ei.alive) {
            ei.updateKinematicPose(
              dt,
              simTime,
              this.fillCh9InputsForEntity(ei),
              this.ch9Config,
              this.ch10Config,
              false,
            );
          } else {
            ei.preSubStepDynamic(dt, this.ch11Config, false);
          }
        }
      },
      (dt) => {
        for (let i = 0; i < this.entities.length; i++) {
          this.entities[i].postSubStepDynamic(dt);
        }
        this.stepProjectiles(dt);
        this.inPhysicsSubStep = false;
      },
    );
    this.flushPendingLifecycleOps();
    this.pools.update(FIXED_DT, this.params.gravity, this._onHotCasingVaporBound);
    this.blood.syncMuzzleLight(this.vfx.muzzlePointLight);
    this.blood.update(FIXED_DT, this.params.gravity, this.camera, this.fillWoundBoneRefs());
    this.vfx.update(
      FIXED_DT,
      false,
      this.camera,
      this.recoil.fireHeat,
      this.recoil.timeSinceShot,
      this.ballistics.config.showSmokeAndSparks,
      this.ballistics.config.smokeDensity,
    );
    this.vfx.syncDebugArcs(this.ballistics.arcs, this.ballistics.config.showBallisticArcs);
    this.fpArms.syncDroppedMags();
    for (let i = 0; i < this.entities.length; i++) {
      this.entities[i].syncVisuals();
    }
    this.updateCapturePointDebug();
    this.debug.update(this.entities, this.params);
  }

  public setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
    this.emitDiscrete(true);
  }

  public requestLock(): void {
    this.audio.unlock();
    if (this.debugOpen) return;
    try {
      const p = this.renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      // Headless browsers without gesture lock fall back gracefully
    }
  }

  public exitLock(): void {
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore
      }
    }
  }

  /** Finds a safe spawn XZ coordinate at least 1.3m clear of existing corpses/targets */
  private findSafeSpawnXZ(preferredX?: number, preferredZ = TARGET_SPAWN_Z): { x: number; z: number } {
    if (preferredX !== undefined) {
      return { x: preferredX, z: preferredZ };
    }
    const candidateSlots: Array<[number, number]> = [
      [0, TARGET_SPAWN_Z],
      [1.8, TARGET_SPAWN_Z],
      [-1.8, TARGET_SPAWN_Z],
      [3.4, TARGET_SPAWN_Z],
      [-3.4, TARGET_SPAWN_Z],
      [0.9, TARGET_SPAWN_Z - 2.2],
      [-0.9, TARGET_SPAWN_Z - 2.2],
      [2.6, TARGET_SPAWN_Z - 2.4],
      [-2.6, TARGET_SPAWN_Z - 2.4],
      [0, TARGET_SPAWN_Z - 4.0],
    ];
    for (const [cx, cz] of candidateSlots) {
      let clear = true;
      for (const e of this.entities) {
        const pos = e.getXZ();
        if (Math.hypot(cx - pos.x, cz - pos.z) < MIN_SPAWN_CLEARANCE) {
          clear = false;
          break;
        }
      }
      if (clear) return { x: cx, z: cz };
    }
    // Fallback ring offset if crowded
    const angle = (this.nextEntityId * 2.15) % (Math.PI * 2);
    return {
      x: Math.cos(angle) * 4.5,
      z: TARGET_SPAWN_Z - 2.0 + Math.sin(angle) * 2.5,
    };
  }

  public spawnTarget(x?: number, z = TARGET_SPAWN_Z): void {
    // Enforce corpse cap or remove dead targets if keepCorpses is OFF
    if (!this.params.keepCorpses) {
      this.pruneCorpses(0);
    } else {
      this.pruneCorpses(this.params.maxCorpses);
    }

    const pos = this.findSafeSpawnXZ(x, z);
    const id = this.nextEntityId++;
    const ragdoll = new RagdollEntity(id, this.physics, pos.x, pos.z, id - 1, this.params.jointDamping);
    ragdoll.setCorpseGroundDamping(this.params.corpseGroundDamping);
    ragdoll.syncVisuals(); // Guaranteed grounded at y = 0 on frame 0!
    this.scene.add(ragdoll.root);
    this.entities.push(ragdoll);
    for (let i = 0; i < ragdoll.segmentList.length; i++) {
      const seg = ragdoll.segmentList[i];
      this.bodyToBone.set(seg.body.id, { entity: ragdoll, seg });
    }
    this.activeTarget = ragdoll;
    this.respawnTimer = -1;
    this.emitDiscrete(true);
  }

  private unregisterEntityBodies(e: RagdollEntity): void {
    for (let i = 0; i < e.segmentList.length; i++) {
      this.bodyToBone.delete(e.segmentList[i].body.id);
    }
  }

  private pruneCorpses(maxKeep: number): void {
    if (this.inPhysicsSubStep) {
      this.pendingPruneCap =
        this.pendingPruneCap === null ? maxKeep : Math.min(this.pendingPruneCap, maxKeep);
      return;
    }
    this.executePruneCorpses(maxKeep);
  }

  private executePruneCorpses(maxKeep: number): void {
    const dead = this.entities.filter((e) => !e.alive);
    let toRemove = dead.length - maxKeep;
    for (let i = 0; i < this.entities.length && toRemove > 0; i++) {
      const e = this.entities[i];
      if (!e.alive) {
        this.retiredSocketClamps += e.socketClampsCount;
        this.retiredBlockedDoubleKills += e.blockedDoubleKills;
        this.blood.releaseEntityWounds(e.id);
        this.unregisterEntityBodies(e);
        this.scene.remove(e.root);
        e.dispose();
        this.entities.splice(i, 1);
        i -= 1;
        toRemove -= 1;
      }
    }
  }

  /** Resets corpses, blood decals/pools, bullet holes, wound decals, rays, projectiles, VFX, AND brass casings cleanly together! */
  public clearFloorAndPools(): void {
    this.pools.clearAll();
    this.blood.clearAll();
    this.ballistics.clear();
    this.vfx.clearAll();
    this.fpArms.clearDroppedMags();
    this.debug.clearRays();
    this.physics.clearCooldowns();
    for (let i = this.entities.length - 1; i >= 0; i--) {
      const e = this.entities[i];
      if (!e.alive) {
        this.unregisterEntityBodies(e);
        this.scene.remove(e.root);
        e.dispose();
        this.entities.splice(i, 1);
      } else {
        e.poolStarted = false;
        e.poolId = -1;
        e.woundNodes.length = 0;
      }
    }
    if (!this.entities.some((e) => e.alive)) {
      this.spawnTarget(0, TARGET_SPAWN_Z);
    }
    this.emitDiscrete(true);
  }

  public resetRange(): void {
    this.clearFloorAndPools();
    for (let i = 0; i < this.entities.length; i++) {
      this.unregisterEntityBodies(this.entities[i]);
      this.scene.remove(this.entities[i].root);
      this.entities[i].dispose();
    }
    this.entities.length = 0;
    this.bodyToBone.clear();
    this.activeTarget = null;
    this.respawnTimer = -1;
    this.pendingPruneCap = null;
    this.retiredSocketClamps = 0;
    this.retiredBlockedDoubleKills = 0;

    this.playerPos.set(0, 0, 0);
    this.playerVel.set(0, 0, 0);
    this.onGround = true;
    this.exposureFlare = 0;
    this.laserDot.visible = false;

    this.locomotion.reset();
    this.chestRig.setBodyPosition(0, 0, 0);
    this.chestRig.resetState();
    this.prevPhysYaw = 0;
    this.optics.resetHistory();
    this.optics.setStressUniforms(0, 0, 0, 0);
    this.physiology.reset();
    this.weapon.reset();
    this.wantAds = false;
    this.freeAim.reset();
    this.recoil.reset();
    this.freeAimPivot.position.set(0, -0.0245, 0.3);
    this.freeAimPivot.rotation.set(0, 0, 0);
    this.ch5Actions.reset();
    this.audio.cancelActiveActionFoley();
    this.fpArms.clearDroppedMags();
    this.timeSinceFireOrAim = 99;
    this.selectorThumbNudge = 0;
    this.carryPosX = POSTURE_NEUTRAL_ALERT.posX;
    this.carryPosY = POSTURE_NEUTRAL_ALERT.posY;
    this.carryPosZ = POSTURE_NEUTRAL_ALERT.posZ;
    this.carryRotX = POSTURE_NEUTRAL_ALERT.rotX;
    this.carryRotY = POSTURE_NEUTRAL_ALERT.rotY;
    this.carryRotZ = POSTURE_NEUTRAL_ALERT.rotZ;
    this.impPosY = 0;
    this.impPosZ = 0;
    this.impRotX = 0;
    this.impRotZ = 0;
    this.physics.resetAccumulator();
    this.physics.clearCooldowns();

    this.shots = 0;
    this.hits = 0;
    this.kills = 0;
    this.headshots = 0;
    this.lastHitPart = null;
    this.lastHitHeadshot = false;
    this.lastHitAge = 99;
    this.hitMarkerTimer = 0;

    this.spawnTarget(0, TARGET_SPAWN_Z);
    this.emitDiscrete(true);
  }

  private scheduleDebouncedResize(): void {
    if (this.disposed) return;
    if (this.resizeTimer) {
      window.clearTimeout(this.resizeTimer);
    }
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = 0;
      this.handleResize();
    }, 100);
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (w < 2 || h < 2) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.optics.resize(w, h);
  }

  private handlePointerLockChange(): void {
    const locked = document.pointerLockElement === this.renderer.domElement;
    this.pointerLocked = locked;
    if (locked) {
      // Strictly discard first 2 mousemove spikes AND block firing for 60ms after lock acquisition!
      this.skipMouseMovesAfterLock = 2;
      this.fireLockGuardUntil = performance.now() + 60;
      this.weapon.setTrigger(false);
    } else if (this.mode === 'playing' && !this.debugOpen) {
      this.clearHeldInputState();
      this.callbacks.onRequestPause();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Tab' || e.code === 'F1') {
      e.preventDefault();
      if (this.mode !== 'title') {
        this.toggleDebugPanel();
      }
      return;
    }
    if (this.mode !== 'playing') return;

    if (e.code === 'KeyZ') {
      if (!e.repeat) {
        this.locomotion.toggleCrouch();
      }
      return;
    }

    if (
      e.code === 'KeyW' ||
      e.code === 'KeyA' ||
      e.code === 'KeyS' ||
      e.code === 'KeyD' ||
      e.code === 'KeyQ' ||
      e.code === 'KeyE' ||
      e.code === 'KeyC' ||
      e.code === 'ShiftLeft' ||
      e.code === 'ShiftRight' ||
      e.code === 'Space'
    ) {
      this.keys.add(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        if (this.ch5Actions.cancelInspectActions()) {
          this.audio.cancelActiveActionFoley();
        }
      }
      if (e.code === 'Space' || e.code === 'KeyC') e.preventDefault();
    } else if (e.code === 'KeyR') {
      if (this.ch5Actions.cancelInspectActions()) {
        this.audio.cancelActiveActionFoley();
      }
      const physSnap = this.physiology.getSnapshot();
      const started = this.ch5Actions.startReload(
        this.weapon.ammo,
        this.weapon.maxAmmo,
        physSnap.baselineStress,
        this.ch5Config.physFumbleScale,
      );
      if (started) {
        this.weapon.setAiming(false);
        this.recoil.flush(this.ch5Actions.boltLockedOpen);
        this.weapon.isReloading = true;
        this.physiology.onReloadStart();
        this.emitDiscrete(true);
      }
    } else if (e.code === 'KeyV') {
      if (!e.repeat) {
        if (this.ch5Actions.state === 'press_check') {
          this.ch5Actions.cancelPressCheck();
          this.audio.cancelActiveActionFoley();
        } else {
          this.ch5Actions.startPressCheck();
        }
      }
    } else if (e.code === 'KeyM') {
      if (!e.repeat) {
        if (this.ch5Actions.state === 'mag_check') {
          this.ch5Actions.cancelMagCheck();
          this.audio.cancelActiveActionFoley();
        } else {
          this.ch5Actions.startMagCheck();
        }
      }
    } else if (e.code === 'KeyB') {
      const nextMode: FireMode = this.weapon.toggleFireMode();
      this.params.fireMode = nextMode;
      this.ch5Actions.triggerSelectorFlip(nextMode === 'auto');
      this.audio.playSelectorFlip(nextMode);
      this.selectorThumbNudge = 1.0;
      this.emitDiscrete(true);
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handleMouseDown(e: MouseEvent): void {
    if (this.mode !== 'playing') return;
    this.audio.unlock();
    if (e.button === 0) {
      // Swallow pointer-lock acquisition click completely so clicking into the game never shoots a round!
      if (!this.pointerLocked && !this.debugOpen) {
        this.requestLock();
        return;
      }
      if (performance.now() < this.fireLockGuardUntil) {
        return;
      }
      if (this.weapon.ammo > 0) {
        if (this.ch5Actions.cancelInspectActions()) {
          this.audio.cancelActiveActionFoley();
        }
      }
      this.weapon.setTrigger(true);
    } else if (e.button === 2) {
      this.wantAds = true;
      if (this.ch5Actions.cancelInspectActions()) {
        this.audio.cancelActiveActionFoley();
      }
      this.weapon.setAiming(true);
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 0) {
      if (this.firedSemiSinceTriggerDown) {
        this.firedSemiSinceTriggerDown = false;
        this.audio.playTriggerReset();
      }
      this.weapon.setTrigger(false);
    } else if (e.button === 2) {
      this.wantAds = false;
      this.weapon.setAiming(false);
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    if (this.mode !== 'playing' || !this.pointerLocked) return;
    if (this.skipMouseMovesAfterLock > 0) {
      this.skipMouseMovesAfterLock -= 1;
      return;
    }
    // Spike clamp guard against browser pointer-lock glitches (<= 350 px per event)
    const dx = Math.max(-350, Math.min(350, e.movementX));
    const dy = Math.max(-350, Math.min(350, e.movementY));
    const sens = this.weapon.adsBlend > 0.5 ? 0.00145 : 0.00235;
    // Single-source mouse routing: deltas enter FreeAimController FIRST (never double-applied to bodycamRig!)
    this.freeAim.feedMouseDelta(-dx * sens, -dy * sens, this.lastClampedDt);
    if (!this.freeAim.config.enabled) {
      this.weapon.feedLookInput(dx, dy);
    }
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.softwareTimer = window.setTimeout(() => {
        this.rafId = requestAnimationFrame(() => this.tick());
      }, 65);
    } else {
      this.rafId = requestAnimationFrame(() => this.tick());
    }
  }

  private tick(): void {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = Math.max(0.001, (now - this.lastPerfTime) * 0.001);
    this.lastPerfTime = now;

    // Strictly clamp raw frame delta so tab switches or pauses never explode joints!
    const clampedDt = Math.min(rawDt, MAX_FRAME_DT);
    this.lastClampedDt = clampedDt;

    if (this.mode === 'playing') {
      const scaledDt = this.params.physicsPaused ? 0 : clampedDt * this.params.timeScale;

      this.updatePlayerMovement(clampedDt);
      this.updateWeaponAndCamera(clampedDt, scaledDt);

      // Locked 120Hz fixed-timestep accumulator (rawDt clamped <= 0.05, multiplied by timeScale BEFORE accumulating)
      if (!this.params.physicsPaused && scaledDt > 0) {
        this.camera.getWorldPosition(this._camWorld);
        this.readWorldBarrelRay();
        this.flushPendingLifecycleOps();
        this.physics.advance(
          scaledDt,
          (subDt) => {
            this.inPhysicsSubStep = true;
            this.flushPendingLifecycleOps();
            const simTime = this.physics.getSimTime();
            for (let i = 0; i < this.entities.length; i++) {
              const e = this.entities[i];
              if (e.alive) {
                e.updateKinematicPose(
                  subDt,
                  simTime,
                  this.fillCh9InputsForEntity(e),
                  this.ch9Config,
                  this.ch10Config,
                  this.params.physicsPaused,
                );
              } else {
                e.preSubStepDynamic(subDt, this.ch11Config, this.params.physicsPaused);
              }
            }
          },
          (subDt) => {
            for (let i = 0; i < this.entities.length; i++) {
              this.entities[i].postSubStepDynamic(subDt);
            }
            this.stepProjectiles(subDt);
            this.inPhysicsSubStep = false;
          },
        );
        this.flushPendingLifecycleOps();
        this.pools.update(scaledDt, this.params.gravity, this._onHotCasingVaporBound);
        this.blood.syncMuzzleLight(this.vfx.muzzlePointLight);
        this.blood.update(scaledDt, this.params.gravity, this.camera, this.fillWoundBoneRefs());
        this.vfx.update(
          scaledDt,
          false,
          this.camera,
          this.recoil.fireHeat,
          this.recoil.timeSinceShot,
          this.ballistics.config.showSmokeAndSparks,
          this.ballistics.config.smokeDensity,
        );
        this.fpArms.syncDroppedMags();
        this.updateBloodPoolsAndRespawn(scaledDt);
      }
      this.vfx.syncDebugArcs(this.ballistics.arcs, this.ballistics.config.showBallisticArcs);

      for (let i = 0; i < this.entities.length; i++) {
        this.entities[i].syncVisuals();
      }
      this.updateGazeRay();
      this.updateCapturePointDebug();
      this.debug.update(this.entities, this.params);
      this.pushFastHud();

      // Throttled ~8-10 Hz telemetry push ONLY while Debug panel is open (zero React per-frame state!)
      if (
        this.debugOpen &&
        (this.callbacks.onTelemetry ||
          this.callbacks.onOpticsTelemetry ||
          this.callbacks.onPhysiologyTelemetry ||
          this.callbacks.onLocomotionTelemetry ||
          this.callbacks.onCh5Telemetry ||
          this.callbacks.onFreeAimTelemetry ||
          this.callbacks.onRecoilTelemetry ||
          this.callbacks.onBallisticsTelemetry ||
          this.callbacks.onRagdollIntegrityTelemetry ||
          this.callbacks.onCh9Telemetry ||
          this.callbacks.onCh10Telemetry ||
          this.callbacks.onCh11Telemetry ||
          this.callbacks.onCh12Telemetry ||
          this.callbacks.onCh13Telemetry ||
          this.callbacks.onCh14Telemetry)
      ) {
        this.telemetryTimer += clampedDt;
        if (this.telemetryTimer >= 0.12) {
          this.telemetryTimer = 0;
          this.callbacks.onTelemetry?.(this.chestRig.getTelemetry());
          this.callbacks.onOpticsTelemetry?.(this.optics.getTelemetry());
          this.callbacks.onPhysiologyTelemetry?.(this.physiology.getSnapshot());
          this.callbacks.onLocomotionTelemetry?.(this.locomotion.getSnapshot());
          this.callbacks.onCh5Telemetry?.(this.getCh5Telemetry());
          this.callbacks.onFreeAimTelemetry?.(this.getCh6Telemetry());
          this.callbacks.onRecoilTelemetry?.(this.recoil.getTelemetry(), this.recoil.getScatterPoints());
          this.callbacks.onBallisticsTelemetry?.(this.getCh8Telemetry());
          this.callbacks.onRagdollIntegrityTelemetry?.(this.getRagdollIntegrityTelemetry());
          this.callbacks.onCh9Telemetry?.(this.getCh9Telemetry());
          this.callbacks.onCh10Telemetry?.(this.getCh10Telemetry());
          this.callbacks.onCh11Telemetry?.(this.getCh11Telemetry());
          this.callbacks.onCh12Telemetry?.(this.getCh12Telemetry());
          this.callbacks.onCh13Telemetry?.(this.audio.getCh13Telemetry());
          this.callbacks.onCh14Telemetry?.(this.audio.getCh14Telemetry());
        }
      }
    } else if (this.mode === 'title') {
      // Clean kinematic idle breathing on title screen (zero wobble!)
      const simTime = this.physics.getSimTime();
      this.camera.getWorldPosition(this._camWorld);
      this.readWorldBarrelRay();
      this.physics.advance(
        clampedDt,
        (subDt) => {
          for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            e.updateKinematicPose(
              subDt,
              simTime,
              e.alive ? this.fillCh9InputsForEntity(e) : undefined,
              this.ch9Config,
              this.ch10Config,
              false,
            );
          }
        },
        (subDt) => {
          for (let i = 0; i < this.entities.length; i++) {
            this.entities[i].postSubStepDynamic(subDt);
          }
        },
      );
      for (let i = 0; i < this.entities.length; i++) {
        this.entities[i].syncVisuals();
      }
      this.updateWeaponAndCamera(clampedDt, 0);
    }

    if (this.hitMarkerTimer > 0) this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - clampedDt);
    this.lastHitAge += clampedDt;

    const simPaused = this.contextLostPaused || (this.mode === 'playing' && this.params.physicsPaused);
    if (this.optics.config.enabled && !this.contextLostPaused) {
      this.updateOpticsFocusDistance();
    }
    this.blood.syncMuzzleLight(this.vfx.muzzlePointLight);
    this.optics.render(clampedDt, simPaused);
    this.scheduleNextFrame();
  }

  /** Lightweight center-screen raycast for hyperfocal DoF autofocus hunting spring. */
  private updateOpticsFocusDistance(): void {
    this.camera.getWorldPosition(this._camWorld);
    this.camera.getWorldDirection(this._camFwd).normalize();
    let bestDist = 36.0;

    const allHitMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < this.entities.length; i++) {
      const hm = this.entities[i].hitMeshes;
      for (let j = 0; j < hm.length; j++) allHitMeshes.push(hm[j]);
    }
    if (allHitMeshes.length > 0) {
      this.raycaster.set(this._camWorld, this._camFwd);
      this.raycaster.near = 0.05;
      this.raycaster.far = bestDist;
      const hits = this.raycaster.intersectObjects(allHitMeshes, false);
      if (hits.length > 0 && hits[0].distance < bestDist) {
        bestDist = hits[0].distance;
      }
    }
    const ray = new THREE.Ray(this._camWorld, this._camFwd);
    if (ray.intersectPlane(this.floorPlane, this._hitFloorPt)) {
      const d = this._camWorld.distanceTo(this._hitFloorPt);
      if (d > 0.05 && d < bestDist) {
        bestDist = d;
      }
    }
    this.optics.setFocusTarget(bestDist);
  }

  private updatePlayerMovement(dt: number): void {
    const simPaused = this.mode === 'playing' && this.params.physicsPaused;
    let moveX = 0;
    let moveZ = 0;
    if (this.keys.has('KeyD')) moveX += 1;
    if (this.keys.has('KeyA')) moveX -= 1;
    if (this.keys.has('KeyW')) moveZ -= 1; // forward = -Z
    if (this.keys.has('KeyS')) moveZ += 1; // back = +Z

    const leanInput = (this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0);
    // Sprint/Reload guard: pressing R temporarily drops Sprint until reload completes!
    const shiftHeld =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
      !this.ch5Actions.isReloading();

    // Derive horizontal movement basis STRICTLY from SpineYawNode flattened to y = 0!
    const moveYaw = this.chestRig.getMovementYaw();
    const locoScale = simPaused ? 0 : this.params.timeScale;

    const sprintRequested = shiftHeld && moveZ < -0.1;

    this.locomotion.update(dt, locoScale, {
      moveX,
      moveZ,
      shiftHeld,
      isAiming: this.weapon.isAiming && !sprintRequested,
      leanInput,
      moveYaw,
      onGround: this.onGround,
      paused: simPaused,
    });

    const locoOut = this.locomotion.output;
    this.playerVel.x = locoOut.worldVelX;
    this.playerVel.z = locoOut.worldVelZ;

    if (!simPaused) {
      if (this.keys.has('Space') && this.onGround) {
        this.playerVel.y = GRAVITY_JUMP_SPEED;
        this.onGround = false;
      }
      const moveDt = dt * this.params.timeScale;
      this.playerVel.y += this.params.gravity * moveDt;
      this.playerPos.addScaledVector(this.playerVel, moveDt);
      if (this.playerPos.y <= 0) {
        this.playerPos.y = 0;
        this.playerVel.y = 0;
        this.onGround = true;
      }
    }

    // Clamp player inside white test range bounds
    this.playerPos.x = Math.max(-WORLD_HALF_X, Math.min(WORLD_HALF_X, this.playerPos.x));
    this.playerPos.z = Math.max(WORLD_MIN_Z, Math.min(WORLD_MAX_Z, this.playerPos.z));

    // PlayerBodyRoot sits strictly on ground (y = 0 when grounded; jump height >= 0)
    this.chestRig.setBodyPosition(this.playerPos.x, this.playerPos.y, this.playerPos.z);

    // Upright world-Y locomotion translations strictly in LocomotionOffsetNode (safe at -70° pitch!)
    this.chestRig.setLocomotionOffset(locoOut.offsetX, locoOut.offsetY, locoOut.offsetZ);
    this.chestRig.setTurnAgilityFactor(locoOut.turnAgilityFactor);

    // Feed local strafe velocity to clamped weapon sway
    const sinY = Math.sin(moveYaw);
    const cosY = Math.cos(moveYaw);
    const localRightVel = cosY * this.playerVel.x - sinY * this.playerVel.z;
    const localFwdVel = -sinY * this.playerVel.x - cosY * this.playerVel.z;
    this.weapon.feedStrafeInput(localRightVel, localFwdVel);
  }

  private updateWeaponAndCamera(clampedDt: number, scaledDt: number): void {
    const horizSpeed = this.locomotion.speedMps;
    const isMoving = horizSpeed > 0.35;
    const simPaused = this.mode === 'playing' && this.params.physicsPaused;
    const stepDt = this.mode === 'playing' ? (simPaused ? 0 : Math.min(clampedDt, scaledDt || clampedDt)) : clampedDt;
    if (!simPaused) {
      this.ch5Clock += stepDt;
    }

    // Keep WeaponController synced with Ch.5 reload state (Ch.5 action machine drives timing & HK slap!)
    this.weapon.isReloading = this.ch5Actions.isReloading();
    const events = this.weapon.step(stepDt, isMoving);

    // Step Ch.5 action state machine (Tactical Reload, Empty Reload + HK Slap, Press-Check)
    const ch5Ev = this.ch5Actions.step(stepDt, simPaused, this.ch5Config.hkSlapPunchScale);
    if (ch5Ev.dropEmptyMag) {
      this.camera.getWorldQuaternion(this._camQuat);
      this.fpArms.spawnDroppedMag(this.weaponRig, this._camQuat, this.playerVel);
    }
    if (ch5Ev.refillAmmo) {
      this.weapon.ammo = this.weapon.maxAmmo;
      this.ch5Actions.onAmmoChanged(this.weapon.ammo);
      this.emitDiscrete(true);
    }
    if (ch5Ev.foleyEvents.length > 0 && !simPaused) {
      for (let i = 0; i < ch5Ev.foleyEvents.length; i++) {
        this.audio.onReloadEvent(ch5Ev.foleyEvents[i], this.weapon.ammo);
      }
    }
    if (ch5Ev.actionComplete) {
      this.weapon.isReloading = false;
      this.emitDiscrete(true);
    }

    // Consume palm-tap & HK-slap mechanical impulses into damped weapon springs
    const imp = this.ch5Actions.consumeImpulses();
    if (imp.y !== 0 || imp.z !== 0 || imp.pitch !== 0 || imp.roll !== 0) {
      this.impPosY += imp.y;
      this.impPosZ += imp.z;
      this.impRotX += imp.pitch;
      this.impRotZ += imp.roll;
    }
    const impDecay = Math.exp(-18 * stepDt);
    this.impPosY *= impDecay;
    this.impPosZ *= impDecay;
    this.impRotX *= impDecay;
    this.impRotZ *= impDecay;
    if (this.selectorThumbNudge > 0) {
      this.selectorThumbNudge = Math.max(0, this.selectorThumbNudge - stepDt * 5.2);
    }

    if (events.dryFired) {
      // Strictly NO muzzle flash, smoke, casing, bullet, light spike, exposure dip, or recoil!
      this.weapon.triggerPull = 0.85;
      this.audio.playDryFire();
      this.physiology.onDryFire();
    }

    // Flush legacy drift; route it ONLY when Ch.7 is disabled (zero double-climbing!)
    const drift = this.weapon.consumeUnrecoveredDrift();
    if (!this.recoil.config.enabled && (drift.dPitch !== 0 || drift.dYaw !== 0)) {
      this.chestRig.addRecoilDrift(drift.dPitch, drift.dYaw);
    }

    // Step Ch.7 Three-Stage Chaotic Recoil solver (fixed 120Hz symplectic Euler, frozen when paused)
    const isPlaying = this.mode === 'playing';
    this.recoil.step(clampedDt, isPlaying ? (simPaused ? 0 : this.params.timeScale) : 1.0, simPaused);
    if (this.recoil.config.enabled) {
      const climb = this.recoil.consumePersistentClimb();
      if (climb.pitch !== 0 || climb.yaw !== 0) {
        this.chestRig.addTargetDelta(climb.yaw, climb.pitch, clampedDt);
      }
    }

    // Update Chapter 3 Stress, Adrenaline & Physiology System (single source of truth for breathing!)
    // Shift hold-breath stays restricted strictly to stationary (speedMps < 0.25) + RMB (plus KeyC anytime).
    const wantHoldBreath =
      this.mode === 'playing' &&
      !simPaused &&
      (this.keys.has('KeyC') ||
        (this.keys.has('ShiftLeft') && horizSpeed < 0.25 && this.weapon.isAiming));
    const physScale = this.mode === 'playing' ? this.params.timeScale : 1.0;
    const locoOut = this.locomotion.output;
    this.physiology.update(
      clampedDt,
      physScale,
      this.mode === 'playing' ? horizSpeed : 0,
      this.mode === 'playing' && this.locomotion.isSprinting,
      wantHoldBreath,
      simPaused,
      this.mode === 'playing' ? locoOut.leanStrain : 0,
    );

    // Combine Chapter 3 micro-motion, Chapter 4 locomotion rotations, AND Chapter 7 delayed bodycam shock cleanly in ExternalHooksNode!
    const locoRotX = this.mode === 'playing' ? locoOut.rotPitch : 0;
    const locoRotY = this.mode === 'playing' ? locoOut.rotYaw : 0;
    const locoRotZ = this.mode === 'playing' ? locoOut.rotRoll : 0;
    const shockRotX = this.recoil.config.enabled ? this.recoil.camShockPitch : 0;
    const shockRotY = this.recoil.config.enabled ? this.recoil.camShockYaw : 0;
    const shockRotZ = this.recoil.config.enabled ? this.recoil.camShockRoll : 0;

    if (this.physiology.config.enabled) {
      const m = this.physiology.motion;
      this.chestRig.setExternalBreathOverride(true, m.breathPosY, m.breathPosZ, m.breathRotX, m.breathRotZ);
      this.chestRig.externalHooksNode.position.set(m.hookPosX, m.hookPosY, m.hookPosZ);
      this.chestRig.externalHooksNode.rotation.set(
        m.hookRotX + locoRotX + shockRotX,
        m.hookRotY + locoRotY + shockRotY,
        m.hookRotZ + locoRotZ + shockRotZ,
      );
      this.optics.setStressUniforms(
        m.stressVignetteBoost,
        m.stressDesatBoost,
        m.stressContrastBoost,
        m.stressGrainBoost,
      );
    } else {
      this.chestRig.setExternalBreathOverride(false);
      this.chestRig.externalHooksNode.position.set(0, 0, 0);
      this.chestRig.externalHooksNode.rotation.set(locoRotX + shockRotX, locoRotY + shockRotY, locoRotZ + shockRotZ);
      this.optics.setStressUniforms(0, 0, 0, 0);
    }

    // Step Ch.6 Free-Aim Coupling & ADS curve (before bodycamRig.update so conservation-law recentering flows smoothly!)
    const physSnapForAim = this.physiology.getSnapshot();
    const isReloadingNow = this.ch5Actions.isReloading();
    const isInspectNow = this.ch5Actions.state === 'press_check' || this.ch5Actions.state === 'mag_check';
    const isSprintingNow = isPlaying && this.locomotion.isSprinting;
    this.freeAim.step(clampedDt, isPlaying ? (simPaused ? 0 : this.params.timeScale) : 1.0, {
      wantAds: isPlaying && this.wantAds,
      isReloading: isReloadingNow,
      isPressCheck: isInspectNow,
      isSprinting: isSprintingNow,
      baselineStress: physSnapForAim.baselineStress,
      oxygenDebt: physSnapForAim.oxygenDebt,
      paused: simPaused,
    });
    const bodyDelta = this.freeAim.consumeBodyDelta();
    if (bodyDelta.yaw !== 0 || bodyDelta.pitch !== 0) {
      this.chestRig.addTargetDelta(bodyDelta.yaw, bodyDelta.pitch, clampedDt);
    }

    // Keep WeaponController aiming/adsBlend aligned with Ch.6 priority arbitration
    const adsAllowed = !isReloadingNow && !isInspectNow && !isSprintingNow;
    this.weapon.setAiming(isPlaying && this.wantAds && adsAllowed);
    if (this.freeAim.config.enabled) {
      this.weapon.adsBlend = Math.max(0, Math.min(1, this.freeAim.adsFactor));
    }

    // Update Chapter 1 9-node chest-mounted bodycam rig (fixed 120Hz symplectic Euler!)
    const rigScale = this.mode === 'playing' ? (simPaused ? 0 : this.params.timeScale) : 1.0;
    this.chestRig.update(clampedDt, rigScale);

    // Notify Chapter 3 of violent whip camera angular accelerations (400 ms cooldown inside)
    if (this.mode === 'playing' && !simPaused) {
      this.physiology.onCameraWhipAccel(this.chestRig.getYawAccelSmoothed());
    }

    // Feed signed horizontal yaw velocity to Chapter 2 CMOS rolling-shutter skew
    const yawVel = clampedDt > 0.0005 ? (this.chestRig.physYaw - this.prevPhysYaw) / clampedDt : 0;
    this.prevPhysYaw = this.chestRig.physYaw;
    this.optics.setYawVelocity(yawVel);

    // Decay subtle muzzle-flash exposure flare (legacy HUD field kept muted when Ch.2 shader runs)
    if (this.exposureFlare > 0) {
      this.exposureFlare = Math.max(0, this.exposureFlare - clampedDt * 10.5);
    }

    const locoSnap = this.locomotion.getSnapshot();
    const sprintActive = this.mode === 'playing' ? locoSnap.sprintFactor * (this.weapon.isAiming ? 0 : 1) : 0;
    const leanActive = this.mode === 'playing' ? locoSnap.leanValue : 0;

    // Quiet Ch.14 handling rattles on sharp transitions (cooldown >= 260 ms enforced inside!)
    if (this.mode === 'playing' && !simPaused) {
      const adsNow = this.wantAds && !this.ch5Actions.isReloading();
      if (adsNow && !this.prevWantAds) {
        this.audio.playHandlingRattle(0.75);
      }
      this.prevWantAds = adsNow;

      const lowReadyNow = sprintActive > 0.55;
      if (lowReadyNow && !this.prevLowReadyRattle) {
        this.audio.playHandlingRattle(0.85);
      }
      this.prevLowReadyRattle = lowReadyNow;

      const leanSide = leanActive > 0.35 ? 1 : leanActive < -0.35 ? -1 : 0;
      if (leanSide !== 0 && this.prevLeanSide !== 0 && leanSide !== this.prevLeanSide) {
        this.audio.playHandlingRattle(0.65);
      }
      if (leanSide !== 0) {
        this.prevLeanSide = leanSide;
      } else if (Math.abs(leanActive) < 0.12) {
        this.prevLeanSide = 0;
      }
    }

    // Single-place FOV composition inside bodycamOptics (never overwrites Ch.2 slider or Ch.6 ADS offset!)
    const ch6FovOff = this.freeAim.config.enabled
      ? this.freeAim.adsFovOffsetDeg
      : this.weapon.getCurrentFov(this.params.bodycamFov) - this.params.bodycamFov;
    const ch7FovPunch = this.recoil.config.enabled ? this.recoil.fovPunchDeg : 0;
    this.optics.setFovOffsets(ch6FovOff, ch7FovPunch, this.params.bodycamFov);

    // Track active shouldered ready window (~2.5s calm decay to Neutral Alert!)
    if (this.weapon.isAiming || this.weapon.triggerHeld) {
      this.timeSinceFireOrAim = 0;
    } else if (!simPaused) {
      this.timeSinceFireOrAim += stepDt;
    }

    // Read Ch.3 physiology tremor / sway / fumble scalars
    const physSnap = this.physiology.getSnapshot();
    const fumbleScale = this.ch5Config.physFumbleScale;
    const tremorMag = physSnap.weaponTremorScale * fumbleScale;
    const swayMag = physSnap.gripSwayScale * fumbleScale;
    const wristJitterX =
      Math.sin(this.ch5Clock * 17.3) * 0.0022 * tremorMag +
      Math.sin(this.ch5Clock * 1.45) * 0.0018 * swayMag;
    const wristJitterY =
      Math.cos(this.ch5Clock * 21.7) * 0.0020 * tremorMag +
      Math.cos(this.ch5Clock * 1.92) * 0.0015 * swayMag;

    // Evaluate Ch.5 5-posture damped carry blend driven by Ch.4 locomotion snapshot
    const targetCarry = evaluateTargetCarryPose({
      sprintFactor: this.mode === 'playing' ? sprintActive : 0,
      crouchFactor: this.mode === 'playing' ? locoSnap.crouchFactor : 0,
      leanValue: leanActive,
      isAiming: this.weapon.isAiming,
      adsBlend: this.weapon.adsBlend,
      timeSinceFireOrAim: this.timeSinceFireOrAim,
      stridePhase: locoSnap.stridePhase,
      speedMps: this.mode === 'playing' ? horizSpeed : 0,
      carryOffsetScale: this.ch5Config.carryOffsetScale,
      sprintCantScale: this.ch5Config.sprintCantScale,
    });

    const carryLerp = 1 - Math.exp(-11.5 * Math.max(0.001, clampedDt));
    this.carryPosX += (targetCarry.pose.posX - this.carryPosX) * carryLerp;
    this.carryPosY += (targetCarry.pose.posY - this.carryPosY) * carryLerp;
    this.carryPosZ += (targetCarry.pose.posZ - this.carryPosZ) * carryLerp;
    this.carryRotX += (targetCarry.pose.rotX - this.carryRotX) * carryLerp;
    this.carryRotY += (targetCarry.pose.rotY - this.carryRotY) * carryLerp;
    this.carryRotZ += (targetCarry.pose.rotZ - this.carryRotZ) * carryLerp;

    // Evaluate Ch.5 multi-stage action pose (Reload / Empty Reload HK Slap / Press-Check)
    const actionEval = this.ch5Actions.evaluate(
      this.weapon.ammo,
      physSnap.reloadFumbleFactor,
      fumbleScale,
      {
        reloadHeightLiftY: this.ch5Config.reloadHeightLiftY,
        reloadCenterShiftX: this.ch5Config.reloadCenterShiftX,
      },
    );

    const a = this.weapon.adsBlend;
    const freeAimOn = this.freeAim.config.enabled;
    const ch7On = this.recoil.config.enabled;

    // Sync stock collapse & rear aperture geometry (no-op unless slider changed)
    this.weaponRig.setStockCollapse(this.freeAim.config.stockCollapse);
    this.weaponRig.setRearApertureWidth(this.freeAim.config.rearApertureWidth);

    // Feed dynamic ADS linear +Z kickback limit so sealed rear cap never slices camera.near!
    const maxAdsRecZ = computeAdsMaxRecoilZ(
      this.freeAim.config.adsReliefDist,
      this.weaponRig.rearCapDistBehindSight,
      CH2_NEAR,
      0.025,
    );
    this.recoil.setAdsLinearZLimit(maxAdsRecZ, a);

    // Dynamic ADS alignment directly from SightLineSocket's local coordinates inside weaponRig.root!
    const adsCantRad = freeAimOn ? this.freeAim.config.adsCantRollDeg * (Math.PI / 180) * a : 0;
    const adsElevY = freeAimOn ? this.freeAim.config.adsSightOffsetY : 0.0;
    const sightHeight = this.weaponRig.sightHeightMeters;
    const sightZOffset = this.weaponRig.sightZOffsetMeters;
    // Pin SightLineSocket strictly onto (0, adsSightOffsetY, -adsReliefDist) even under cheek-weld cant!
    const adsX = freeAimOn ? sightHeight * Math.sin(adsCantRad) : 0.0;
    const adsY = (freeAimOn ? adsElevY - sightHeight * Math.cos(adsCantRad) : -sightHeight);
    const adsZ = (freeAimOn ? -this.freeAim.config.adsReliefDist : -0.18) - sightZOffset;
    const swayScale = (freeAimOn ? 0.22 : 1.0) * (1 - a * 0.85);
    const arcDropY = freeAimOn ? this.freeAim.adsArcDropY : 0;

    // Feed optional Ch.2 ADS near-DoF scaling so rear ring softens while front post stays razor crisp!
    this.optics.setAdsNearDof(a, this.freeAim.config.adsNearDofScale);

    // Zero legacy weapon recoil when Ch.7 is active (single source of truth -> zero double-kick!)
    const legGunZ = ch7On ? 0 : this.weapon.gunZ * 0.095;
    const legGunP = ch7On ? 0 : this.weapon.gunPitch * 0.12;
    const legGunY = ch7On ? 0 : this.weapon.gunYaw * 0.09;
    const legGunR = ch7On ? 0 : this.weapon.gunRoll * 0.14;

    this.weaponPivot.position.set(
      this.carryPosX + (adsX - this.carryPosX) * a + this.weapon.sway.offsetX * swayScale + actionEval.weaponPosOffset.x + wristJitterX * 0.65,
      this.carryPosY + (adsY - this.carryPosY) * a + this.weapon.sway.offsetY * swayScale + actionEval.weaponPosOffset.y + this.impPosY + wristJitterY * 0.65 + arcDropY,
      this.carryPosZ + (adsZ - this.carryPosZ) * a + legGunZ + actionEval.weaponPosOffset.z + this.impPosZ,
    );
    this.weaponPivot.rotation.order = 'YXZ';
    this.weaponPivot.rotation.set(
      this.carryRotX * (1 - a) + legGunP + this.weapon.sway.pitch * swayScale + actionEval.weaponRotOffset.x + this.impRotX,
      this.carryRotY * (1 - a) + legGunY + this.weapon.sway.yaw * swayScale + actionEval.weaponRotOffset.y,
      this.carryRotZ * (1 - a) + legGunR + this.weapon.sway.roll * swayScale + actionEval.weaponRotOffset.z + this.impRotZ + adsCantRad,
    );

    // Stage 1: Hinge BOTH Ch.6 free-aim AND Ch.7 6-DoF chaotic recoil strictly around rear ShoulderButtSocket pivot!
    const recX = ch7On ? this.recoil.weaponPosX : 0;
    const recY = ch7On ? this.recoil.weaponPosY : 0;
    const rawRecZ = ch7On ? this.recoil.weaponPosZ + this.recoil.boltRattleZ : 0;
    const recZ = a > 0.05 ? rawRecZ + (Math.min(rawRecZ, maxAdsRecZ) - rawRecZ) * a : rawRecZ;
    this.freeAimPivot.position.set(recX, -0.0245 + recY, 0.3 + recZ);
    this.freeAimPivot.rotation.set(
      this.freeAim.weaponPitch + (ch7On ? this.recoil.weaponPitch : 0),
      this.freeAim.weaponYaw + (ch7On ? this.recoil.weaponYaw : 0),
      this.freeAim.sweepRoll + (freeAimOn ? this.freeAim.adsArcRoll : 0) + (ch7On ? this.recoil.weaponRoll : 0),
    );

    // Drive articulated moving sub-meshes (Ch.7 two-beat bolt cycle synced cleanly with Ch.5 empty bolt-lock!)
    const useCh7Bolt = ch7On && !isReloadingNow && !isInspectNow;
    const effectiveBoltStroke =
      useCh7Bolt && (this.recoil.boltPhase !== 'Closed' || !this.ch5Actions.boltLockedOpen)
        ? this.recoil.boltStroke
        : actionEval.boltOverride !== null
          ? actionEval.boltOverride
          : this.weapon.boltStroke;
    this.weaponRig.applyMechanicalState({
      boltStroke: effectiveBoltStroke,
      chargingHandlePull: actionEval.chargingHandlePull,
      chargingHandleLockUp: actionEval.chargingHandleLockUp,
      triggerPull: this.weapon.triggerPull,
      selectorAngleZ: this.ch5Actions.selectorCurrentAngle,
      magOffsetX: actionEval.magOffset.x,
      magOffsetY: actionEval.magOffset.y,
      magOffsetZ: actionEval.magOffset.z,
      magVisible: actionEval.magVisible,
      magHasTopRound: actionEval.magHasTopRound,
      magWitnessLevel: computeMagWitnessLevel(this.weapon.ammo, this.weapon.maxAmmo),
      chamberRoundVisible: actionEval.chamberRoundVisible,
    });

    // Legacy muzzle puffball/light kept permanently disabled — Ch.8 MuzzleVfxSystem owns all blast/light/smoke!
    this.rig.muzzleFlashGroup.visible = false;
    this.rig.muzzleLight.intensity = 0;

    // Refresh full hierarchy world matrices BEFORE measuring Cam-Z clearance & updating IK hands!
    this.chestRig.playerBodyRoot.updateMatrixWorld(true);

    // Measure camera-space Z of RearReceiverCap & Buttpad for Tab Debug readout + behind-lens safety!
    this.weaponRig.rearCapProbe.getWorldPosition(this._probeA);
    this.camera.worldToLocal(this._probeA);
    this.rearCapCamZ = this._probeA.z;

    this.weaponRig.buttpadFrontProbe.getWorldPosition(this._probeB);
    this.camera.worldToLocal(this._probeB);
    this.weaponRig.buttpadBackProbe.getWorldPosition(this._probeC);
    this.camera.worldToLocal(this._probeC);
    this.buttpadCamZ = this._probeC.z;

    // Safely hide STRICTLY the Buttpad mesh once its camera-space Z passes behind -0.01 m
    // (NEVER hide receiver or rear sight!)
    const buttpadBehindLens = this._probeB.z > -0.01 || (a > 0.2 && this._probeC.z > -0.01 && this._probeB.z > -CH2_NEAR - 0.004);
    this.weaponRig.buttpadGroup.visible = !buttpadBehindLens;

    // Trigger finger discipline: SAFE straight outside guard when idle/sprinting/reloading/press-checking!
    const triggerReadyTarget =
      !actionEval.forceTriggerSafe &&
      !this.ch5Actions.isReloading() &&
      sprintActive < 0.3 &&
      (this.weapon.isAiming || this.weapon.adsBlend > 0.25 || this.timeSinceFireOrAim < 2.2 || this.weapon.triggerHeld);
    this.lastTriggerReady = triggerReadyTarget;

    this.fpArms.update({
      viewmodelRoot: this.viewmodelRoot,
      weaponRig: this.weaponRig,
      weaponPivot: this.freeAimPivot,
      dt: clampedDt,
      showArms: this.ch5Config.showArms,
      showGizmos: this.ch5Config.showGizmos,
      shoulderWidthScale: this.ch5Config.shoulderWidthScale,
      triggerReadyTarget,
      triggerPull: this.weapon.triggerPull,
      selectorThumbNudge: this.selectorThumbNudge,
      leftSocketBlend: actionEval.leftHandSocketBlend,
      supportPose: actionEval.supportPose,
      wristJitterX,
      wristJitterY,
      adsFactor: a,
      slapPhase: actionEval.slapPhase,
    });

    // Authentic 780 RPM cyclic AUTO fire accumulator (capped max 2 shots/frame!) & SEMI trigger gate
    const canShootNow =
      isPlaying &&
      !simPaused &&
      !isReloadingNow &&
      !isInspectNow &&
      performance.now() >= this.fireLockGuardUntil &&
      this.weapon.ammo > 0;
    const isAuto = this.weapon.fireMode === 'auto';
    if (ch7On && isAuto) {
      const autoShots = this.recoil.consumeFireRequests(stepDt, this.weapon.triggerHeld, true, canShootNow);
      for (let i = 0; i < autoShots; i++) {
        if (this.weapon.ammo <= 0) break;
        this.weapon.cooldown = 0;
        this.fireOnce(isMoving);
      }
    } else {
      // Keep trigger-release over-compensation dip tracking accurate even in SEMI/bypass modes
      this.recoil.consumeFireRequests(stepDt, this.weapon.triggerHeld, false, canShootNow);
      if (canShootNow && this.weapon.canFireNow()) {
        this.fireOnce(isMoving);
      }
    }

    this.updateLaserDot();
  }

  private readWorldBarrelRay(): void {
    this.weaponRig.sockets.muzzle.getWorldPosition(this._muzzleWorld);
    this.weaponRig.sockets.muzzle.getWorldQuaternion(this._muzzleQuat);
    // Socket-local -Z points strictly downrange (sockets.muzzle.rotation.y = +PI/2; never use getWorldDirection()!)
    this._barrelFwd.set(0, 0, -1).applyQuaternion(this._muzzleQuat).normalize();
  }

  private updateLaserDot(): void {
    if (!this.params.showLaser || this.mode !== 'playing') {
      this.laserDot.visible = false;
      return;
    }
    this.readWorldBarrelRay();
    const maxDist = 45;
    let bestDist = maxDist;

    const allHitMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < this.entities.length; i++) {
      const hm = this.entities[i].hitMeshes;
      for (let j = 0; j < hm.length; j++) allHitMeshes.push(hm[j]);
    }
    if (allHitMeshes.length > 0) {
      this.raycaster.set(this._muzzleWorld, this._barrelFwd);
      this.raycaster.near = 0.05;
      this.raycaster.far = maxDist;
      const hits = this.raycaster.intersectObjects(allHitMeshes, false);
      if (hits.length > 0 && hits[0].distance < bestDist) {
        bestDist = hits[0].distance;
      }
    }

    const ray = new THREE.Ray(this._muzzleWorld, this._barrelFwd);
    if (ray.intersectPlane(this.floorPlane, this._hitFloorPt)) {
      const d = this._muzzleWorld.distanceTo(this._hitFloorPt);
      if (d > 0.05 && d < bestDist) {
        bestDist = d;
      }
    }

    this.laserDot.position.copy(this._muzzleWorld).addScaledVector(this._barrelFwd, Math.max(0.25, bestDist - 0.01));
    this.laserDot.visible = true;
  }

  private fireOnce(isMoving: boolean): void {
    this.chestRig.playerBodyRoot.updateMatrixWorld(true);
    this.readWorldBarrelRay();

    const ch7On = this.recoil.config.enabled;
    const caliber = this.recoil.config.preset;
    const prof = CH8_CALIBER_PROFILES[caliber];
    // True Single Source of Truth: bullets fire strictly from actual world barrel tip + forward vector!
    // When Ch.7 is ON, physical recoil strictly determines dispersion (zero fake spread cone!).
    const fired = this.weapon.fireShot(
      this._muzzleWorld,
      this._barrelFwd,
      this.params.recoilStrength,
      isMoving,
      ch7On,
    );
    if (!fired) return;

    this.shots += 1;
    this.timeSinceFireOrAim = 0;
    this.ch5Actions.onAmmoChanged(this.weapon.ammo);

    if (ch7On) {
      const locoSnap = this.locomotion.getSnapshot();
      const physSnap = this.physiology.getSnapshot();
      this.recoil.triggerShot(
        {
          isAuto: this.weapon.fireMode === 'auto',
          adsFactor: this.freeAim.config.enabled ? this.freeAim.adsFactor : this.weapon.adsBlend,
          crouchFactor: locoSnap.crouchFactor,
          speedMps: locoSnap.speedMps,
          leanAbs: Math.abs(locoSnap.leanValue),
          recoilInstabilityFactor: physSnap.recoilInstabilityFactor,
          isHoldingBreath: physSnap.isHoldingBreath,
          isCanted: Math.abs(this.freeAim.config.adsCantRollDeg) >= 18,
          isCqbRetracted: false,
        },
        this.weapon.ammo,
      );
    }

    this.audio.playGunshot({
      caliber: this.recoil.config.preset,
      isEmptyLastRound: this.weapon.ammo === 0,
      isAuto: this.weapon.fireMode === 'auto',
      burstHeat: this.recoil.fireHeat,
    });
    if (this.weapon.ammo === 0) {
      this.audio.onReloadEvent('boltLockback', 0);
    } else if (this.weapon.fireMode === 'semi') {
      this.firedSemiSinceTriggerDown = true;
      this.audio.playRecoilSpringShimmer(0.14);
    }
    this.exposureFlare = 1.0;
    // SINGLE call to Ch.2 exposure dip per round!
    this.optics.triggerFlashExposureDip(1.0);
    this.physiology.onShotFired(this.weapon.fireMode === 'auto');

    // Ch.9: Nearby gunfire (< 12 m) triggers startle flinch & blink reflex on living targets
    if (this.ch9Config.awarenessAi) {
      for (let i = 0; i < this.entities.length; i++) {
        const e = this.entities[i];
        if (!e.alive) continue;
        const dx = e.hitReactions.rootX - this._muzzleWorld.x;
        const dz = e.hitReactions.rootZ - this._muzzleWorld.z;
        if (dx * dx + dz * dz < 144) {
          e.life.triggerStartle(1.0);
        }
      }
    }

    // Point-blank safety: segment 0 sweeps from behind muzzle through barrel tip so barrel-in-chest never misses!
    this._safeAnchor.copy(this._muzzleWorld).addScaledVector(fired.rayDir, -0.45);
    if (this._safeAnchor.y < 0.08) this._safeAnchor.y = 0.08;
    this.ballistics.spawnShot(this._muzzleWorld, fired.rayDir, caliber, this._safeAnchor);

    // Eject realistic scaled brushed-brass casing using WORLD camera basis + player velocity!
    this.weaponRig.sockets.ejectionPort.getWorldPosition(this._ejectWorld);
    this.camera.getWorldQuaternion(this._camQuat);
    this._camRight.set(1, 0, 0).applyQuaternion(this._camQuat);
    this._camUp.set(0, 1, 0).applyQuaternion(this._camQuat);
    this.camera.getWorldDirection(this._camFwd).normalize();

    const ch8Cfg = this.ballistics.config;
    this.pools.spawnCasing(
      this._ejectWorld,
      this._camRight,
      this._camUp,
      this._camFwd,
      this.playerVel,
      ch8Cfg.casingEjectionForce,
      ch8Cfg.casingScale * prof.casingLengthScale,
      ch8Cfg.casingScale * prof.casingRadiusScale,
      this.weapon.fireMode === 'auto',
      caliber,
    );

    // Chapter 8 high-energy muzzle blast, permanent PointLight spike, slate-grey smoke & powder sparks
    this.vfx.triggerShot(
      this._muzzleWorld,
      fired.rayDir,
      this._ejectWorld,
      this._camRight,
      caliber,
      ch8Cfg.muzzleFlashIntensity,
      ch8Cfg.showSmokeAndSparks,
      ch8Cfg.smokeDensity,
    );

    // Ultra-faint supersonic tracer glint ONLY when toggled ON in Tab Debug
    if (ch8Cfg.showTracerGlint) {
      this._hitPoint.copy(this._muzzleWorld).addScaledVector(fired.rayDir, 24);
      this.vfx.spawnTracerGlint(this._muzzleWorld, this._hitPoint);
    }

    this.emitDiscrete(false);
  }

  /**
   * Anti-tunneling swept physical projectile step using cannon-es `world.raycastClosest`.
   * ALWAYS calls `this._rayResult.reset()` before every raycast so stale hits never leak!
   */
  private stepProjectiles(dt: number): void {
    const projs = this.ballistics.projectiles;
    for (let i = 0; i < projs.length; i++) {
      const proj = projs[i];
      if (!proj.active) continue;

      const alive = this.ballistics.integrateOne(proj, dt, this.params.gravity);
      if (!alive) continue;

      this._rayFrom.set(proj.prevPosX, proj.prevPosY, proj.prevPosZ);
      this._rayTo.set(proj.posX, proj.posY, proj.posZ);
      this._raySegVec.set(
        proj.posX - proj.prevPosX,
        proj.posY - proj.prevPosY,
        proj.posZ - proj.prevPosZ,
      );
      const segLen = this._raySegVec.length();
      if (segLen < 1e-4) continue;
      this._rayDir.copy(this._raySegVec).divideScalar(segLen);

      this._rayResult.reset();
      const hitFound = this.physics.world.raycastClosest(
        this._rayFrom,
        this._rayTo,
        this._rayOptions,
        this._rayResult,
      );

      if (!hitFound || !this._rayResult.body) continue;

      // Skip exact same bone on penetration exit round
      if (proj.ignoreBodyId >= 0 && this._rayResult.body.id === proj.ignoreBodyId) {
        continue;
      }

      const speedSq = proj.velX * proj.velX + proj.velY * proj.velY + proj.velZ * proj.velZ;
      const speed = Math.sqrt(speedSq);
      const keRatio = computeKeRatio(speedSq, proj.muzzleVel);

      this._hitPoint.set(
        this._rayResult.hitPointWorld.x,
        this._rayResult.hitPointWorld.y,
        this._rayResult.hitPointWorld.z,
      );
      this._hitNormal.set(
        this._rayResult.hitNormalWorld.x,
        this._rayResult.hitNormalWorld.y,
        this._rayResult.hitNormalWorld.z,
      );
      if (this._hitNormal.lengthSq() < 0.01) this._hitNormal.copy(this._rayDir).negate();
      else this._hitNormal.normalize();

      this.ballistics.appendArcPoint(proj.arcSlot, this._hitPoint.x, this._hitPoint.y, this._hitPoint.z);

      if (this._rayResult.body === this.physics.groundBody || this._hitPoint.y <= 0.015) {
        this.resolveFloorHit(proj, this._hitPoint, this._hitNormal, this._rayDir, speed, keRatio);
        proj.active = false;
        continue;
      }

      const mapping = this.bodyToBone.get(this._rayResult.body.id);
      if (mapping) {
        this.resolveBodyHit(proj, mapping.entity, mapping.seg, this._hitPoint, this._hitNormal, this._rayDir, speed, keRatio);
        proj.active = false;
      }
    }
  }

  private resolveBodyHit(
    proj: BallisticProjectile,
    entity: RagdollEntity,
    seg: RagdollSegment,
    hitPoint: THREE.Vector3,
    normal: THREE.Vector3,
    rayDir: THREE.Vector3,
    speed: number,
    keRatio: number,
  ): void {
    const prevPos = this._safeAnchor.set(proj.prevPosX, proj.prevPosY, proj.prevPosZ);
    const scaledImpulse = this.params.bulletImpulse * keRatio;

    // Apply calibrated directional momentum with deferred atomic transition guard (zero mid-substep mutation!)
    const res = entity.applyBallisticHit(
      seg.part,
      hitPoint,
      rayDir,
      scaledImpulse,
      this.params.muscleDecayTime,
      this.params.corpseImpulseScale,
      {
        headTorqueScale: this.params.headTorqueScale,
        corpseGroundDamping: this.params.corpseGroundDamping,
        deferTransition: this.inPhysicsSubStep,
        keRatio,
        ch10Config: this.ch10Config,
        ch11Config: this.ch11Config,
        preset: proj.caliber,
      },
    );

    // Ch.12 bone-locked entry wound + directional spray (inherits moving bone velocity!)
    if (res.wasAlive) {
      this._boneVel.copy(seg.kinVel);
    } else {
      this._boneVel.set(seg.body.velocity.x, seg.body.velocity.y, seg.body.velocity.z);
    }
    const localWound = this.blood.onBallisticWound({
      entityId: entity.id,
      boneGroup: seg.bone,
      boneWorldVel: this._boneVel,
      hitWorldPos: hitPoint,
      hitWorldNormal: normal,
      bulletDir: rayDir,
      impactVel: speed,
      keRatio,
      bodyPart: seg.part,
      isExit: false,
      isAlive: res.wasAlive,
    });
    entity.recordWoundNode(seg.bone, localWound, seg.part);
    this.audio.playFleshHit(res.headshot);
    this.debug.recordRay(prevPos, hitPoint, normal, true);

    // Soft-target limb penetration OR high-energy 5.56/7.62 torso over-penetration!
    const pen = evaluatePenetration(
      proj.caliber,
      seg.part,
      keRatio,
      proj.penetrationCount,
      this.ballistics.config.enablePenetration,
      this.ballistics.rand(),
    );
    if (pen.penetrate) {
      // Dedicated far-side exit wound + fast elongated forward exit fan
      const exitDepth = Math.max(0.08, seg.halfExtents[2] * (seg.part === 'head' || seg.part === 'torso' || seg.part === 'pelvis' ? 2.1 : 2.0));
      this._exitPoint.copy(hitPoint).addScaledVector(rayDir, exitDepth);
      const exitLocal = this.blood.onBallisticWound({
        entityId: entity.id,
        boneGroup: seg.bone,
        boneWorldVel: this._boneVel,
        hitWorldPos: this._exitPoint,
        hitWorldNormal: rayDir,
        bulletDir: rayDir,
        impactVel: speed * pen.velRetain,
        keRatio: keRatio * pen.velRetain * pen.velRetain,
        bodyPart: seg.part,
        isExit: true,
        isAlive: res.wasAlive,
      });
      entity.recordWoundNode(seg.bone, exitLocal, seg.part);

      this.ballistics.spawnPenetration(proj, hitPoint, rayDir, pen.velRetain, seg.body.id);
      this.ballistics.recordImpact('Penetrate', res.label, speed, keRatio);
    } else {
      this.ballistics.recordImpact('Part', res.label, speed, keRatio);
    }

    if (res.wasAlive) {
      this.hits += 1;
      if (res.killed) {
        this.lastCorpseEntityId = entity.id;
        this.kills += 1;
        if (res.headshot) this.headshots += 1;
        this.camera.getWorldPosition(this._camWorld);
        const killDist = this._camWorld.distanceTo(hitPoint);
        this.physiology.onKill(killDist);
        if (entity === this.activeTarget) {
          this.respawnTimer = 2.2;
        }
      }
    }

    this.lastHitPart = res.label;
    this.lastHitHeadshot = res.headshot;
    this.lastHitAge = 0;
    this.hitMarkerTimer = 0.16;
    this.emitDiscrete(true);
  }

  private resolveFloorHit(
    proj: BallisticProjectile,
    point: THREE.Vector3,
    normal: THREE.Vector3,
    rayDir: THREE.Vector3,
    speed: number,
    keRatio: number,
  ): void {
    const prevPos = this._safeAnchor.set(proj.prevPosX, proj.prevPosY, proj.prevPosZ);
    const rc = evaluateFloorRicochet(
      rayDir.x,
      rayDir.y,
      rayDir.z,
      normal.x,
      normal.y,
      normal.z,
      keRatio,
      this.ballistics.randSigned(),
      this.ballistics.randSigned(),
      this.ballistics.rand(),
    );
    const willRicochet =
      this.ballistics.config.enableRicochets && !proj.isRicochet && proj.ricochetCount < 1 && rc.ricochet;

    this._reflectDir.set(rc.reflectX, rc.reflectY, rc.reflectZ);
    this.pools.spawnBulletHole(point, this._floorNorm);
    this.vfx.spawnFloorImpact(
      point,
      this._floorNorm,
      this._reflectDir,
      willRicochet,
      this.ballistics.config.showSmokeAndSparks,
      this.ballistics.config.smokeDensity,
    );
    this.audio.playFloorBulletHit(willRicochet);
    this.debug.recordRay(prevPos, point, this._floorNorm, false);

    if (willRicochet) {
      this.ballistics.spawnRicochet(proj, point, this._reflectDir, rc.speedRetain);
      this.ballistics.recordImpact('Ricochet', `${Math.round(rc.angleDeg)}°`, speed, keRatio);
    } else {
      this.ballistics.recordImpact('Floor', `${Math.round(rc.angleDeg)}°`, speed, keRatio);
    }
  }

  private updateBloodPoolsAndRespawn(dt: number): void {
    // Liquid blood pool anchoring & viscous growth now run strictly inside BloodSystem.update()
    if (this.respawnTimer >= 0) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        this.respawnTimer = -1;
        this.spawnTarget();
      }
    }
  }

  private getTargetDistance(): number {
    const t = this.activeTarget;
    if (!t) return 18;
    const pelvis = t.segments.get('pelvis')!.body;
    this.camera.getWorldPosition(this._camWorld);
    return Math.round(Math.hypot(pelvis.position.x - this._camWorld.x, pelvis.position.z - this._camWorld.z));
  }

  private pushFastHud(): void {
    const op =
      this.params.showHitLabels && this.lastHitPart && this.lastHitAge < 0.75
        ? this.lastHitAge < 0.35
          ? 0.95
          : Math.max(0, (0.75 - this.lastHitAge) / 0.4)
        : 0;

    this.callbacks.onFastHud({
      distance: this.getTargetDistance(),
      ammo: this.weapon.ammo,
      maxAmmo: this.weapon.maxAmmo,
      isReloading: this.weapon.isReloading,
      isAiming: this.weapon.isAiming,
      spread: this.weapon.spread,
      exposureFlare: 0,
      hitMarkerActive: this.hitMarkerTimer > 0,
      hitMarkerHeadshot: this.lastHitHeadshot,
      hitPartLabel: this.params.showHitLabels ? (this.lastHitPart ?? '') : '',
      hitPartOpacity: op,
      targetHp: this.activeTarget ? this.activeTarget.hp : 0,
      targetAlive: this.activeTarget ? this.activeTarget.alive : false,
    });
  }

  private emitDiscrete(force: boolean): void {
    const corpseCount = this.entities.filter((e) => !e.alive).length;
    const state: DiscreteHudState = {
      mode: this.mode,
      ammo: this.weapon.ammo,
      maxAmmo: this.weapon.maxAmmo,
      isReloading: this.weapon.isReloading,
      fireMode: this.weapon.fireMode,
      shots: this.shots,
      hits: this.hits,
      kills: this.kills,
      headshots: this.headshots,
      targetHp: this.activeTarget ? this.activeTarget.hp : 0,
      targetAlive: this.activeTarget ? this.activeTarget.alive : false,
      corpseCount,
      muted: this.audio.isMuted(),
      debugOpen: this.debugOpen,
      showHitLabels: this.params.showHitLabels,
      bodycamMode: this.params.bodycamMode,
      opticsEnabled: this.params.opticsEnabled,
      showCrosshair: this.params.showCrosshair,
      showLaser: this.params.showLaser,
      hudPreset: this.params.hudPreset,
      bodycamStamp: this.params.bodycamStamp,
      bodycamStampOpacity: this.params.bodycamStampOpacity,
      lastHitPart: this.lastHitPart,
      lastHitHeadshot: this.lastHitHeadshot,
    };
    const key = `${state.mode}|${state.ammo}|${state.isReloading}|${state.fireMode}|${state.shots}|${state.hits}|${state.kills}|${state.headshots}|${state.targetHp}|${state.corpseCount}|${state.muted}|${state.debugOpen}|${state.showHitLabels}|${state.bodycamMode}|${state.opticsEnabled}|${state.showCrosshair}|${state.showLaser}|${state.hudPreset}|${state.bodycamStamp}|${state.bodycamStampOpacity.toFixed(2)}`;
    if (!force && key === this.lastDiscreteEmit) return;
    this.lastDiscreteEmit = key;
    this.callbacks.onDiscreteState(state);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.softwareTimer);
    if (this.resizeTimer) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = 0;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    this.renderer.domElement.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenuBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.removeEventListener('blur', this.onWindowBlurBound);
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);

    for (let i = 0; i < this.entities.length; i++) {
      this.scene.remove(this.entities[i].root);
      this.entities[i].dispose();
    }
    this.entities.length = 0;
    this.scene.remove(this.laserDot);
    this.scene.remove(this.gazeRayLine);
    this.scene.remove(this.captureLine);
    this.scene.remove(this.captureRing);
    this.scene.remove(this.comDisc);

    this.pools.dispose();
    this.blood.dispose();
    this.vfx.dispose();
    this.debug.dispose();
    this.optics.dispose();
    this.fpArms.dispose();
    this.weaponRig.dispose();
    this.rifleMats.dispose();
    disposeTargetAssetCache();
    this.floorGeo.dispose();
    this.floorMat.dispose();
    this.gridTex.dispose();
    this.laserDotGeo.dispose();
    this.laserDotMat.dispose();
    this.gazeRayGeo.dispose();
    this.gazeRayMat.dispose();
    this.captureLineGeo.dispose();
    this.captureLineMat.dispose();
    this.captureRingGeo.dispose();
    this.captureRingMat.dispose();
    this.comDiscGeo.dispose();
    this.comDiscMat.dispose();
    this.physics.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
