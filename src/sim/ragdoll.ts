import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import {
  BODY_PART_LABELS,
  BODY_PART_SIDE,
  DYNAMIC_ANGULAR_DAMPING,
  DYNAMIC_LINEAR_DAMPING,
  GRP_CORPSE,
  GRP_FLOOR,
  GRP_LIVE,
  MAX_HANDOFF_SPEED,
  PART_DAMAGE,
  SEGMENT_MASS,
  type BodyPart,
  type BodySide,
} from './config';
import type { PhysicsWorld } from './physics';
import {
  DEFAULT_RAGDOLL_INTEGRITY_CONFIG,
  clampGroundedCorpseImpulse,
  computeCorpseDamping,
  computeCorpseImpulseMagnitude,
  computeEffectiveHitPoint,
  decayCorpseHitHeat,
  projectSocketPair,
  type Vec3Mut,
} from './ragdollIntegrity';
import {
  attachTargetBoneVisuals,
  buildTargetDimensions,
  getSharedInvisibleHitMaterial,
  getSharedUnitBoxGeometry,
  type TargetDimensions,
  type TargetVisualHandles,
} from '../target/targetBuilder';
import {
  DEFAULT_CH9_TARGET_CONFIG,
  TargetLifeController,
  computeFootGroundingShift,
  type Ch9TargetConfig,
  type TargetLifeInputs,
} from '../target/targetLife';
import {
  DEFAULT_CH10_CONFIG,
  HitReactionController,
  solveTwoBoneIK,
  type Ch10HitReactionConfig,
  type TwoBoneIKResult,
} from '../target/hitReactions';
import {
  CH10_LEG_DISABLE_THRESHOLD,
  CH10_PELVIS_COLLAPSE_THRESHOLD,
} from '../target/hitReactions';
import {
  CH11_MAX_HEAD_TORQUE_NM,
  CH11_SETTLED_ANGULAR_DAMPING,
  CH11_SETTLED_LINEAR_DAMPING,
  DEFAULT_CH11_CONFIG,
  DeathProfileController,
  classifyDeathProfile,
  computeCalibratedLethalImpulse,
  type Ch11DeathConfig,
  type DeathProfileId,
  type GroundImpactZone,
} from '../target/deathProfiles';
import type { RecoilPresetId } from '../weapon/recoilSystem';

export interface BoneColliderUserData {
  bodyPart: BodyPart;
  side: BodySide;
  boneRef: THREE.Group;
  entityId: number;
  isHead: boolean;
  isLeg: boolean;
  isArm: boolean;
}

export interface RagdollSegment {
  part: BodyPart;
  side: BodySide;
  body: CANNON.Body;
  bone: THREE.Group; // un-parented directly under ragdoll.root!
  colliderMesh: THREE.Mesh;
  halfExtents: [number, number, number];
  restPos: THREE.Vector3;
  prevPos: THREE.Vector3;
  kinVel: THREE.Vector3; // finite-difference velocity clamped <= 2.5 m/s
}

export interface JointLink {
  partA: BodyPart;
  partB: BodyPart;
  bodyA: CANNON.Body;
  bodyB: CANNON.Body;
  worldSocketOffsetFromA: THREE.Vector3; // local offset on A when standing in rest pose
  kind: 'cone' | 'hinge';
  pivotA: CANNON.Vec3;
  pivotB: CANNON.Vec3;
  axisA: [number, number, number];
  axisB: [number, number, number];
  maxAngle?: number;
  maxTwist?: number;
  hingeMinRad?: number;
  hingeMaxRad?: number;
}

export interface JointDebugInfo {
  bodyA: CANNON.Body;
  pivotA: CANNON.Vec3;
  kind: 'cone' | 'hinge';
}

export interface HitResult {
  part: BodyPart;
  side: BodySide;
  label: string;
  damage: number;
  headshot: boolean;
  killed: boolean;
  wasAlive: boolean;
  newHp: number;
  blockedDoubleKill: boolean;
}

export interface CorpseBundle {
  bodies: CANNON.Body[];
  constraints: CANNON.Constraint[];
  collideHandlers: Array<{ body: CANNON.Body; handler: (e: unknown) => void }>;
  jointPairs: JointLink[];
}

interface PendingLethalImpulse {
  part: BodyPart;
  hitWorldPoint: THREE.Vector3;
  dir: THREE.Vector3;
  impulseMag: number;
  headTorqueScale: number;
  profileId: DeathProfileId;
  shotDirLocalX: number;
  skipPostMortem: boolean;
  calibratedLethal: boolean;
}

// (Target palettes, shared geometries, and materials now live inside TargetAssetCache in src/target/targetBuilder.ts)

// Reusable scratch objects (zero per-frame allocations)
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qInvA = new THREE.Quaternion();
const _qRel = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();
const _qTwistInv = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _qClamp = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vRel = new THREE.Vector3();
const _vSep = new THREE.Vector3();
const _vPos = new THREE.Vector3();
const _cWorldA = new CANNON.Vec3();
const _cWorldB = new CANNON.Vec3();
const _cLocalA = new CANNON.Vec3();
const _cLocalB = new CANNON.Vec3();
const _cSocket = new CANNON.Vec3();
const _cAxisX = new THREE.Vector3(1, 0, 0);
const _effPt: Vec3Mut = { x: 0, y: 0, z: 0 };
const _impOut: Vec3Mut = { x: 0, y: 0, z: 0 };
const _comPt: Vec3Mut = { x: 0, y: 0, z: 0 };
const _rawPt: Vec3Mut = { x: 0, y: 0, z: 0 };
void _cWorldA;
void _cWorldB;
void _vSep;

// Reusable scratch vectors for Ch.9 FK pose & exact foot-plane grounding (zero GC)
const _qRoot = new THREE.Quaternion();
const _qLocal = new THREE.Quaternion();
const _eulerTmp = new THREE.Euler(0, 0, 0, 'YXZ');
const _vOff = new THREE.Vector3();
const _vJoint = new THREE.Vector3();
const _vSole = new THREE.Vector3();
const _defaultLifeInputs: TargetLifeInputs = {
  rootX: 0,
  rootZ: -18,
  headWorldX: 0,
  headWorldY: 1.66,
  headWorldZ: -18,
  chestWorldX: 0,
  chestWorldY: 1.32,
  chestWorldZ: -18,
  playerX: 0,
  playerY: 1.60,
  playerZ: 0,
  barrelRayOriginX: 0,
  barrelRayOriginY: 1.50,
  barrelRayOriginZ: 0,
  barrelRayDirX: 0,
  barrelRayDirY: 0,
  barrelRayDirZ: -1,
  laserActive: false,
  playerHasGun: true,
};
const _axisY = new THREE.Vector3(0, 1, 0);
const _basisX = new THREE.Vector3();
const _basisY = new THREE.Vector3();
const _basisZ = new THREE.Vector3();
const _mRot = new THREE.Matrix4();
const _vFwd = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vAnkle = new THREE.Vector3();
const _vKnee = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _vHandTarget = new THREE.Vector3();
const _qGuardU = new THREE.Quaternion();
const _qGuardF = new THREE.Quaternion();
const _vGuardUPos = new THREE.Vector3();
const _vGuardFPos = new THREE.Vector3();
const _qBootInv = new THREE.Quaternion();
const _qBootFlat = new THREE.Quaternion();
const _ikResult: TwoBoneIKResult = { midX: 0, midY: 0, midZ: 0, endX: 0, endY: 0, endZ: 0, dist: 0 };
const _ch11ImpOut = { x: 0, y: 0, z: 0 };
const _qTremor = new THREE.Quaternion();
const _vAxisFwd = new THREE.Vector3(0, 0, 1);
const _vAxisSide = new THREE.Vector3(1, 0, 0);
const _vAxisUp = new THREE.Vector3(0, 1, 0);
const _vLocalAxis = new THREE.Vector3();
const _vTorsoFwd = new THREE.Vector3();
const _vTorsoUp = new THREE.Vector3();
const _vHeadFwd = new THREE.Vector3();
const _vWorldSide = new THREE.Vector3();

function applyRelativeHingeBiasTorque(
  bodyA: CANNON.Body,
  bodyB: CANNON.Body,
  targetAngleRad: number,
  maxTorqueNm: number,
  invertSign: boolean,
): void {
  if (Math.abs(maxTorqueNm) < 1e-4) return;
  _qA.set(bodyA.quaternion.x, bodyA.quaternion.y, bodyA.quaternion.z, bodyA.quaternion.w);
  _qB.set(bodyB.quaternion.x, bodyB.quaternion.y, bodyB.quaternion.z, bodyB.quaternion.w);
  _qInvA.copy(_qA).invert();
  _qRel.copy(_qInvA).multiply(_qB);
  _qTwist.set(_qRel.x, 0, 0, _qRel.w);
  if (_qTwist.lengthSq() < 1e-8) return;
  _qTwist.normalize();
  let angle = 2 * Math.atan2(_qTwist.x, _qTwist.w);
  if (angle > Math.PI) angle -= Math.PI * 2;
  if (angle < -Math.PI) angle += Math.PI * 2;

  const target = invertSign ? -targetAngleRad : targetAngleRad;
  const err = target - angle;
  // Smooth PD pull toward asymmetric flexion target (strictly clamped <= maxTorqueNm!)
  const mag = Math.max(-Math.abs(maxTorqueNm), Math.min(Math.abs(maxTorqueNm), err * Math.abs(maxTorqueNm) * 1.4));
  _vLocalAxis.copy(_vAxisSide).applyQuaternion(_qA);
  bodyB.torque.x += _vLocalAxis.x * mag;
  bodyB.torque.y += _vLocalAxis.y * mag;
  bodyB.torque.z += _vLocalAxis.z * mag;
  bodyA.torque.x -= _vLocalAxis.x * mag * 0.45;
  bodyA.torque.y -= _vLocalAxis.y * mag * 0.45;
  bodyA.torque.z -= _vLocalAxis.z * mag * 0.45;
}

/**
 * Aligns a bone whose local -Y runs from `start` toward `end`, with local +Z steered toward `fwdHint`.
 * Zero heap allocations and guarded against collinear degenerate cross products.
 */
function alignBoneSegment(
  start: THREE.Vector3,
  end: THREE.Vector3,
  fwdHint: THREE.Vector3,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion,
): void {
  outPos.addVectors(start, end).multiplyScalar(0.5);
  _basisY.subVectors(start, end);
  if (_basisY.lengthSq() < 1e-8) {
    outQuat.identity();
    return;
  }
  _basisY.normalize();
  _basisX.crossVectors(_basisY, fwdHint);
  if (_basisX.lengthSq() < 1e-6) {
    // Fallback axis if segment is collinear with forward hint
    _basisX.set(1, 0, 0).cross(_basisY);
    if (_basisX.lengthSq() < 1e-6) _basisX.set(0, 0, 1).cross(_basisY);
  }
  _basisX.normalize();
  _basisZ.crossVectors(_basisX, _basisY).normalize();
  _mRot.makeBasis(_basisX, _basisY, _basisZ);
  outQuat.setFromRotationMatrix(_mRot);
}

/**
 * Custom per-substep angular clamp for cannon-es HingeConstraint (which lacks .setLimits()).
 * Clamps relative flexion angle strictly to [minRad, maxRad] AND zeroes outward angular velocity.
 */
function clampHingeAngle(
  bodyA: CANNON.Body,
  bodyB: CANNON.Body,
  minRad: number,
  maxRad: number,
): void {
  _qA.set(bodyA.quaternion.x, bodyA.quaternion.y, bodyA.quaternion.z, bodyA.quaternion.w);
  _qB.set(bodyB.quaternion.x, bodyB.quaternion.y, bodyB.quaternion.z, bodyB.quaternion.w);
  _qInvA.copy(_qA).invert();
  _qRel.copy(_qInvA).multiply(_qB);

  const dot = _qRel.x; // local axis is (1, 0, 0)
  _qTwist.set(dot, 0, 0, _qRel.w);
  if (_qTwist.lengthSq() < 1e-8) return;
  _qTwist.normalize();

  let angle = 2 * Math.atan2(_qTwist.x, _qTwist.w);
  if (angle > Math.PI) angle -= Math.PI * 2;
  if (angle < -Math.PI) angle += Math.PI * 2;

  let clamped = angle;
  if (angle < minRad) clamped = minRad;
  else if (angle > maxRad) clamped = maxRad;
  if (clamped === angle) return;

  _qTwistInv.copy(_qTwist).invert();
  _qSwing.copy(_qRel).multiply(_qTwistInv);
  _qClamp.setFromAxisAngle(_cAxisX, clamped);
  _qRel.copy(_qSwing).multiply(_qClamp);
  _qB.copy(_qA).multiply(_qRel).normalize();
  bodyB.quaternion.set(_qB.x, _qB.y, _qB.z, _qB.w);

  // Zero outward relative angular velocity along world hinge axis
  _axis.copy(_cAxisX).applyQuaternion(_qA);
  _vA.set(bodyA.angularVelocity.x, bodyA.angularVelocity.y, bodyA.angularVelocity.z);
  _vB.set(bodyB.angularVelocity.x, bodyB.angularVelocity.y, bodyB.angularVelocity.z);
  _vRel.copy(_vB).sub(_vA);
  const wAlong = _vRel.dot(_axis);
  if ((angle < minRad && wAlong < 0) || (angle > maxRad && wAlong > 0)) {
    bodyB.angularVelocity.x -= _axis.x * wAlong;
    bodyB.angularVelocity.y -= _axis.y * wAlong;
    bodyB.angularVelocity.z -= _axis.z * wAlong;
  }
}

export class RagdollEntity {
  public readonly id: number;
  public readonly root: THREE.Group;
  public readonly segments: Map<BodyPart, RagdollSegment> = new Map();
  public readonly segmentList: RagdollSegment[] = [];
  public readonly hitMeshes: THREE.Mesh[] = [];
  public readonly jointLinks: JointLink[] = [];
  public readonly jointDebugs: JointDebugInfo[] = [];

  public hp = 100;
  public maxHp = 100;
  public alive = true;
  public state: 'alive' | 'dead' = 'alive';
  public deathTransitionDone = false;
  public pendingDeathTransition = false;
  public isSleeping = false;
  public sleepStableTimer = 0;
  public age = 0;
  public deathTime = 0;
  public poolStarted = false;
  public poolId = -1;
  public recentHitHeat = 0;
  public maxJointErrorM = 0;
  public socketClampsCount = 0;
  public blockedDoubleKills = 0;

  // World-space local wound anchors attached strictly to exact struck bones
  public readonly woundNodes: { bone: THREE.Group; localPos: THREE.Vector3; part: BodyPart }[] = [];

  // Self-contained corpse physics bundle for atomic verified teardown
  public readonly bundle: CorpseBundle = {
    bodies: [],
    constraints: [],
    collideHandlers: [],
    jointPairs: this.jointLinks,
  };

  // Ch.10 single source of truth for ALL alive non-lethal hit reactions, stepping, kneeling & pain posture
  public readonly hitReactions: HitReactionController;

  // Ch.11 lethal collapse profile, clamped PD fall bias & post-mortem micro-detail controller
  public readonly deathProfile: DeathProfileController;
  private readonly settledBones = new Set<BodyPart>();
  private activeCh11Config: Ch11DeathConfig = DEFAULT_CH11_CONFIG;

  public readonly life: TargetLifeController;
  public readonly dims: TargetDimensions;
  public readonly visualHandles: TargetVisualHandles;

  private readonly physics: PhysicsWorld;
  private readonly constraints: CANNON.Constraint[] = [];
  public readonly originX: number;
  public readonly originZ: number;
  private jointDamping: number;
  private corpseGroundDamping: number = DEFAULT_RAGDOLL_INTEGRITY_CONFIG.corpseGroundDamping;
  private pendingLethalImpulse: PendingLethalImpulse | null = null;
  private readonly pendingPostMortemImpulses: Array<{
    part: BodyPart;
    hitWorldPoint: THREE.Vector3;
    dir: THREE.Vector3;
    mag: number;
    headTorqueScale: number;
  }> = [];
  private disposed = false;

  // Hierarchical kinematic bone pose buffers (zero-alloc)
  private readonly posePos = new Map<BodyPart, THREE.Vector3>();
  private readonly poseQuat = new Map<BodyPart, THREE.Quaternion>();

  constructor(
    id: number,
    physics: PhysicsWorld,
    originX: number,
    originZ: number,
    paletteIdx: number,
    jointDamping: number,
  ) {
    this.id = id;
    this.physics = physics;
    this.originX = originX;
    this.originZ = originZ;
    this.jointDamping = jointDamping;

    this.root = new THREE.Group();
    this.life = new TargetLifeController(id);
    this.dims = buildTargetDimensions(this.life.profile.buildScale);
    this.hitReactions = new HitReactionController(
      originX,
      originZ,
      id * 7.13 + 3.1,
      this.dims.hipX,
      this.life.facingYaw,
    );
    this.deathProfile = new DeathProfileController(id);
    const hitGeo = getSharedUnitBoxGeometry();
    const invisibleHitMat = getSharedInvisibleHitMaterial();
    const boneMap = new Map<BodyPart, THREE.Group>();

    const makeSeg = (part: BodyPart): RagdollSegment => {
      const side = BODY_PART_SIDE[part];
      const h = this.dims.halfExtents[part];
      const rest = this.dims.restPos[part];
      const wx = originX + rest[0];
      const wy = rest[1];
      const wz = originZ + rest[2];

      // START IN KINEMATIC MODE (mass=0, GRP_LIVE, zero gravity wobble while alive!)
      const body = new CANNON.Body({
        mass: 0,
        type: CANNON.Body.KINEMATIC,
        material: physics.ragdollMaterial,
        position: new CANNON.Vec3(wx, wy, wz),
        linearDamping: DYNAMIC_LINEAR_DAMPING,
        angularDamping: jointDamping,
        collisionFilterGroup: GRP_LIVE,
        collisionFilterMask: GRP_FLOOR,
      });
      body.addShape(new CANNON.Box(new CANNON.Vec3(h[0], h[1], h[2])));
      physics.world.addBody(body);
      this.bundle.bodies.push(body);
      physics.registerBodyAudio(body, part === 'head' ? 'head_floor' : 'torso_floor');

      // Single bone group directly at scene root level (origin = physics body CoM!)
      const bone = new THREE.Group();
      bone.position.set(wx, wy, wz);
      this.root.add(bone);
      boneMap.set(part, bone);

      // Single dimension table: shared unit box scaled to 2*halfExtents matches CANNON.Box EXACTLY!
      const colliderMesh = new THREE.Mesh(hitGeo, invisibleHitMat);
      colliderMesh.scale.set(h[0] * 2, h[1] * 2, h[2] * 2);

      const tag: BoneColliderUserData = {
        bodyPart: part,
        side,
        boneRef: bone,
        entityId: id,
        isHead: part === 'head',
        isLeg: part === 'thighL' || part === 'thighR' || part === 'shinL' || part === 'shinR',
        isArm: part === 'upperArmL' || part === 'upperArmR' || part === 'forearmL' || part === 'forearmR',
      };
      colliderMesh.userData = tag;
      bone.add(colliderMesh);
      this.hitMeshes.push(colliderMesh);

      this.posePos.set(part, new THREE.Vector3(wx, wy, wz));
      this.poseQuat.set(part, new THREE.Quaternion());

      const seg: RagdollSegment = {
        part,
        side,
        body,
        bone,
        colliderMesh,
        halfExtents: h,
        restPos: new THREE.Vector3(rest[0], rest[1], rest[2]),
        prevPos: new THREE.Vector3(wx, wy, wz),
        kinVel: new THREE.Vector3(),
      };
      this.segments.set(part, seg);
      this.segmentList.push(seg);
      return seg;
    };

    const orderedParts: BodyPart[] = [
      'pelvis', 'torso', 'head',
      'upperArmL', 'upperArmR', 'forearmL', 'forearmR',
      'thighL', 'thighR', 'shinL', 'shinR',
    ];
    for (const p of orderedParts) {
      makeSeg(p);
    }

    // Attach cached sculpted procedural anatomy visuals (zero GPU allocations per spawn!)
    const effectivePalIdx = (paletteIdx >= 0 ? paletteIdx : this.life.profile.paletteIndex);
    this.visualHandles = attachTargetBoneVisuals(boneMap, this.dims, effectivePalIdx);

    // Populate rest joint debug anchors from single-source scaled sockets!
    for (const j of this.dims.jointSockets) {
      const segA = this.segments.get(j.partA)!;
      const segB = this.segments.get(j.partB)!;
      const socketVec = new THREE.Vector3(...j.socketRest);
      const offA = socketVec.clone().sub(segA.restPos);
      const offB = socketVec.clone().sub(segB.restPos);
      const pA = new CANNON.Vec3(offA.x, offA.y, offA.z);
      const pB = new CANNON.Vec3(offB.x, offB.y, offB.z);
      this.jointLinks.push({
        partA: j.partA,
        partB: j.partB,
        bodyA: segA.body,
        bodyB: segB.body,
        worldSocketOffsetFromA: offA,
        kind: j.kind,
        pivotA: pA,
        pivotB: pB,
        axisA: j.axisA,
        axisB: j.axisB,
        maxAngle: j.maxAngle,
        maxTwist: j.maxTwist,
        hingeMinRad: j.hingeMinRad,
        hingeMaxRad: j.hingeMaxRad,
      });
      this.jointDebugs.push({ bodyA: segA.body, pivotA: pA, kind: j.kind });
    }

    // Snap initial kinematic pose cleanly grounded on y = 0
    this.updateKinematicPose(0, 0);
  }

  public setJointDamping(damping: number): void {
    this.jointDamping = damping;
    if (!this.alive) {
      for (const seg of this.segmentList) {
        seg.body.angularDamping = damping;
      }
    }
  }

  public setCorpseGroundDamping(groundDamping: number): void {
    this.corpseGroundDamping = Math.max(0.2, Math.min(1.0, groundDamping));
  }

  public wakeAll(): void {
    this.isSleeping = false;
    this.sleepStableTimer = 0;
    for (const seg of this.segmentList) {
      seg.body.wakeUp();
    }
  }

  public getCenterOfMass(out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, 0);
    let totalMass = 0;
    for (const seg of this.segmentList) {
      const m = this.alive ? SEGMENT_MASS[seg.part] : seg.body.mass;
      totalMass += m;
      out.x += seg.body.position.x * m;
      out.y += seg.body.position.y * m;
      out.z += seg.body.position.z * m;
    }
    if (totalMass > 0) out.multiplyScalar(1 / totalMass);
    return out;
  }

  public getLowestWoundWorldPos(out: THREE.Vector3): boolean {
    if (this.woundNodes.length === 0) return false;
    let found = false;
    let minY = Infinity;
    for (const w of this.woundNodes) {
      _vPos.copy(w.localPos);
      w.bone.localToWorld(_vPos);
      if (_vPos.y < minY) {
        minY = _vPos.y;
        out.copy(_vPos);
        found = true;
      }
    }
    return found;
  }

  public recordWoundNode(bone: THREE.Group, localPos: THREE.Vector3, part: BodyPart = 'torso'): void {
    if (this.woundNodes.length >= 16) return;
    this.woundNodes.push({ bone, localPos: localPos.clone(), part });
  }

  /**
   * Computes hierarchical kinematic skeleton while ALIVE (Chapter 9 + Chapter 10):
   * - Single source of truth for non-lethal reactions: `this.hitReactions` (zero legacy flinch/squat!)
   * - 2-Bone Analytical Leg IK (forward-only knee pole, flat ankle sole counter-tilt!)
   * - Unilateral single-knee wounded kneel with adjusted safe grounding plane
   * - Outward 2-Bone Arm IK wound-guard (pushed +0.08 m outside chest surface normal!)
   * - Mandatory KINEMATIC body sync with `body.aabbNeedsUpdate = true` every fixed substep!
   */
  public updateKinematicPose(
    dt: number,
    simTime: number,
    lifeInputs?: TargetLifeInputs,
    ch9Config?: Ch9TargetConfig,
    ch10Config?: Ch10HitReactionConfig,
    simPaused = false,
  ): void {
    if (!this.alive) return;
    if (!simPaused) this.age += dt;

    const cfg9 = ch9Config ?? DEFAULT_CH9_TARGET_CONFIG;
    const cfg10 = ch10Config ?? DEFAULT_CH10_CONFIG;
    const d = this.dims;

    // Step Ch.10 hit reactions (frozen automatically while simPaused)
    const hrPrev = this.hitReactions.out;
    const ch10 = this.hitReactions.step(
      dt,
      1.0,
      simPaused,
      this.life.facingYaw,
      cfg10,
      d.restPos.pelvis[1] + hrPrev.pelvisDropY,
    );

    let inp = lifeInputs;
    if (!inp) {
      _defaultLifeInputs.rootX = ch10.rootX;
      _defaultLifeInputs.rootZ = ch10.rootZ;
      _defaultLifeInputs.headWorldX = ch10.rootX;
      _defaultLifeInputs.headWorldY = d.restPos.head[1] + ch10.pelvisDropY;
      _defaultLifeInputs.headWorldZ = ch10.rootZ;
      _defaultLifeInputs.chestWorldX = ch10.rootX;
      _defaultLifeInputs.chestWorldY = d.restPos.torso[1] + ch10.pelvisDropY;
      _defaultLifeInputs.chestWorldZ = ch10.rootZ;
      inp = _defaultLifeInputs;
    }
    inp.rootX = ch10.rootX;
    inp.rootZ = ch10.rootZ;
    inp.breathRateMult = ch10.breathRateMult;
    inp.breathAmpMult = ch10.breathAmpMult;
    inp.gazeTrackMult = ch10.gazeTrackMult;

    const life = this.life.step(simPaused ? 0 : dt, simTime, inp, cfg9);

    _qRoot.setFromAxisAngle(_axisY, life.facingYaw);
    _vFwd.set(0, 0, 1).applyQuaternion(_qRoot);

    // 1. Pelvis root (live shifted capture-point rootXZ + contrapposto + Ch.10 pain/kneel drop)
    const pelvisPos = this.posePos.get('pelvis')!;
    const pelvisQuat = this.poseQuat.get('pelvis')!;
    const localShiftX = life.pelvisShiftX + ch10.pelvisShiftLocalX;
    const localShiftZ = life.pelvisShiftZ + ch10.pelvisShiftLocalZ;
    _vOff.set(localShiftX, 0, localShiftZ).applyQuaternion(_qRoot);
    // Keep pelvis safely above kneel height (~0.50 m * buildScale) when kneeling on one knee
    const rawPelvisY = d.restPos.pelvis[1] + life.pelvisDropY * (1 - ch10.kneelBlend * 0.7) + ch10.pelvisDropY * d.buildScale;
    const pelvisY = Math.max(0.46 * d.buildScale, rawPelvisY);
    pelvisPos.set(ch10.rootX + _vOff.x, pelvisY, ch10.rootZ + _vOff.z);
    _eulerTmp.set(
      life.pelvisPitch + ch10.pelvisPitch,
      life.pelvisYaw + ch10.pelvisYaw,
      life.pelvisRoll + ch10.pelvisRoll,
      'YXZ',
    );
    _qLocal.setFromEuler(_eulerTmp);
    pelvisQuat.copy(_qRoot).multiply(_qLocal);

    // 2. Torso anchored cleanly at spine socket (hollow-chest / jackknife / asymmetric r x J torque + pain slouch)
    _vJoint.set(0, d.spineOffsetFromPelvisY, 0).applyQuaternion(pelvisQuat).add(pelvisPos);
    const torsoQuat = this.poseQuat.get('torso')!;
    _eulerTmp.set(
      life.torsoPitch + ch10.torsoPitch + ch10.tremorY,
      life.torsoYaw + ch10.torsoYaw + ch10.tremorX,
      life.torsoRoll + ch10.torsoRoll,
      'YXZ',
    );
    _qLocal.setFromEuler(_eulerTmp);
    torsoQuat.copy(pelvisQuat).multiply(_qLocal);
    const torsoPos = this.posePos.get('torso')!;
    _vOff.set(0, d.torsoOffsetFromSpineY, 0).applyQuaternion(torsoQuat);
    torsoPos.copy(_vJoint).add(_vOff);

    // 3. Head anchored strictly at TOP of neck column / base of skull (Fix Ch.2 anti-sinking clamps!)
    _vJoint.set(0, d.neckOffsetFromTorsoY, 0).applyQuaternion(torsoQuat).add(torsoPos);
    const headQuat = this.poseQuat.get('head')!;
    const clampedHeadPitch = Math.max(-0.42, Math.min(0.48, life.headPitch + ch10.headPitch));
    const clampedHeadYaw = Math.max(-0.88, Math.min(0.88, life.headYaw + ch10.headYaw + ch10.tremorX * 1.4));
    const clampedHeadRoll = Math.max(-0.40, Math.min(0.40, life.headRoll + ch10.headRoll));
    _eulerTmp.set(clampedHeadPitch, clampedHeadYaw, clampedHeadRoll, 'YXZ');
    _qLocal.setFromEuler(_eulerTmp);
    headQuat.copy(torsoQuat).multiply(_qLocal);
    const headPos = this.posePos.get('head')!;
    _vOff.set(0, d.headOffsetFromNeckY, 0).applyQuaternion(headQuat);
    headPos.copy(_vJoint).add(_vOff);

    // 4. Arms: FK base (Ch.9 + Ch.10 whip/pain droop) + optional Outward 2-Bone Wound-Guard Arm IK!
    const rawShoulderRise = (life.shoulderRiseY + ch10.shoulderHunch) * d.buildScale;
    const shoulderRise = Math.max(-0.008 * d.buildScale, Math.min(0.015 * d.buildScale, rawShoulderRise));
    const placeArm = (
      sideSign: number,
      uPart: BodyPart,
      fPart: BodyPart,
      armPitch: number,
      armRoll: number,
      elbowBend: number,
    ) => {
      _vJoint.set(sideSign * d.shoulderX, d.shoulderY + shoulderRise, 0)
        .applyQuaternion(torsoQuat)
        .add(torsoPos);
      const uQuat = this.poseQuat.get(uPart)!;
      _eulerTmp.set(armPitch, 0, armRoll, 'XYZ');
      _qLocal.setFromEuler(_eulerTmp);
      uQuat.copy(torsoQuat).multiply(_qLocal);
      const uPos = this.posePos.get(uPart)!;
      _vOff.set(0, -d.upperArmHalfY, 0).applyQuaternion(uQuat);
      uPos.copy(_vJoint).add(_vOff);

      const elbowPos = _vMid.set(0, -d.upperArmHalfY, 0).applyQuaternion(uQuat).add(uPos);
      const fQuat = this.poseQuat.get(fPart)!;
      const clampedElbow = Math.max(0.05, Math.min(2.2, elbowBend + Math.max(0, -armPitch * 0.25)));
      _eulerTmp.set(-clampedElbow, 0, -sideSign * 0.05, 'XYZ');
      _qLocal.setFromEuler(_eulerTmp);
      fQuat.copy(uQuat).multiply(_qLocal);
      const fPos = this.posePos.get(fPart)!;
      _vOff.set(0, -d.forearmHalfY, 0).applyQuaternion(fQuat);
      fPos.copy(elbowPos).add(_vOff);

      // Blend compact 2-Bone Arm IK for outward wound-guard hand (pushed +0.08 m outside chest surface!)
      if (ch10.guardArmSide === sideSign && ch10.guardWeight > 0.01) {
        _vHandTarget
          .set(
            ch10.guardLocalTargetX * d.buildScale,
            ch10.guardLocalTargetY * d.buildScale,
            ch10.guardLocalTargetZ * d.buildScale,
          )
          .applyQuaternion(torsoQuat)
          .add(torsoPos);
        // Downward-outward-forward elbow pole keeps forearm outside ribcage without tucking upward
        _vPole.set(sideSign * 0.85, -0.58, 0.10).applyQuaternion(torsoQuat);
        const L1 = d.upperArmHalfY * 2;
        const L2 = d.forearmHalfY * 2;
        solveTwoBoneIK(
          _vJoint.x, _vJoint.y, _vJoint.z,
          _vHandTarget.x, _vHandTarget.y, _vHandTarget.z,
          _vPole.x, _vPole.y, _vPole.z,
          L1, L2,
          _ikResult,
        );
        _vKnee.set(_ikResult.midX, _ikResult.midY, _ikResult.midZ);
        _vAnkle.set(_ikResult.endX, _ikResult.endY, _ikResult.endZ);
        alignBoneSegment(_vJoint, _vKnee, _vFwd, _vGuardUPos, _qGuardU);
        alignBoneSegment(_vKnee, _vAnkle, _vFwd, _vGuardFPos, _qGuardF);
        const w = ch10.guardWeight;
        uPos.lerp(_vGuardUPos, w);
        uQuat.slerp(_qGuardU, w);
        fPos.lerp(_vGuardFPos, w);
        fQuat.slerp(_qGuardF, w);
      }
    };
    placeArm(
      1, 'upperArmL', 'forearmL',
      life.armPitchL + ch10.armPitchL,
      life.armRollL + ch10.armRollL,
      life.elbowBendL + ch10.elbowBendL,
    );
    placeArm(
      -1, 'upperArmR', 'forearmR',
      life.armPitchR + ch10.armPitchR,
      life.armRollR + ch10.armRollR,
      life.elbowBendR + ch10.elbowBendR,
    );

    // 5. Legs: Ch.9 contrapposto FK when calm OR crash-proof 2-Bone Analytical Leg IK when stepping/buckling/kneeling!
    const buckleL = this.hitReactions.getLegBuckleRad('L');
    const buckleR = this.hitReactions.getLegBuckleRad('R');
    const useLegIK =
      ch10.stanceMode !== 'standing' ||
      ch10.kneelBlend > 0.005 ||
      buckleL > 0.015 ||
      buckleR > 0.015;

    const L1Leg = d.thighHalfY * 2;
    const L2Leg = d.shinHalfY * 2;
    // CRITICAL forward-only knee pole (+0.95 forward, +0.16 up — ZERO backward flamingo knees!)
    _vPole.set(0.95 * _vFwd.x, 0.16, 0.95 * _vFwd.z);

    let injuredKneeWorldY = Infinity;
    let healthySoleMinY = Infinity;

    const placeLeg = (
      sideSign: number,
      tPart: BodyPart,
      sPart: BodyPart,
      stanceThighPitch: number,
      stanceThighYaw: number,
      stanceThighRoll: number,
      stanceKneeFlex: number,
      targetFootX: number,
      targetFootY: number,
      targetFootZ: number,
      isPlanted: boolean,
      buckleRad: number,
      bootPivot: THREE.Group | null,
    ) => {
      _vJoint.set(sideSign * d.hipX, d.hipY, 0).applyQuaternion(pelvisQuat).add(pelvisPos);
      const tQuat = this.poseQuat.get(tPart)!;
      const sQuat = this.poseQuat.get(sPart)!;
      const tPos = this.posePos.get(tPart)!;
      const sPos = this.posePos.get(sPart)!;

      const isKneelingDownLeg = ch10.kneelSide === sideSign && ch10.kneelBlend > 0.005;

      if (isKneelingDownLeg) {
        // Explicit wounded single-knee kneel: knee rests cleanly at y ≈ 0.045..0.065 m,
        // shin extends horizontally backward along the ground with boot toes resting on floor!
        const kb = ch10.kneelBlend;
        // Blend thigh toward pointing straight down + slightly forward
        _eulerTmp.set(-0.08 * kb, sideSign * 0.06 * kb, -sideSign * 0.04 * kb, 'XYZ');
        _qLocal.setFromEuler(_eulerTmp);
        tQuat.copy(_qRoot).multiply(_qLocal);
        _vOff.set(0, -d.thighHalfY, 0).applyQuaternion(tQuat);
        tPos.copy(_vJoint).add(_vOff);
        // Compute knee joint position
        _vKnee.set(0, -d.thighHalfY, 0).applyQuaternion(tQuat).add(tPos);
        injuredKneeWorldY = _vKnee.y;

        // Shin bends sharply back horizontally along ground (~+84°..+92° backward X pitch!)
        const shinBendX = kb * (Math.PI * 0.49);
        _eulerTmp.set(shinBendX, 0, 0, 'XYZ');
        _qLocal.setFromEuler(_eulerTmp);
        sQuat.copy(_qRoot).multiply(_qLocal);
        _vOff.set(0, -d.shinHalfY, 0).applyQuaternion(sQuat);
        sPos.copy(_vKnee).add(_vOff);

        // Relax boot toes gently along ground plane (no shin stabbing floor)
        if (bootPivot) {
          bootPivot.rotation.set(kb * 0.35, 0, 0);
        }
        return;
      }

      if (useLegIK) {
        // Slightly raise target foot Y on buckled leg during unilateral standing limp
        const footY = Math.max(0, targetFootY + (buckleRad > 0.04 && ch10.kneelSide === 0 ? buckleRad * 0.0 : 0));
        _vAnkle.set(targetFootX, footY, targetFootZ);
        solveTwoBoneIK(
          _vJoint.x, _vJoint.y, _vJoint.z,
          _vAnkle.x, _vAnkle.y, _vAnkle.z,
          _vPole.x, _vPole.y, _vPole.z,
          L1Leg, L2Leg,
          _ikResult,
        );
        _vKnee.set(_ikResult.midX, _ikResult.midY, _ikResult.midZ);
        _vAnkle.set(_ikResult.endX, _ikResult.endY, _ikResult.endZ);

        // Subtle knee bend nudge if single leg buckled before reaching kneeling threshold
        if (buckleRad > 0.02 && ch10.kneelSide === 0) {
          _vKnee.addScaledVector(_vFwd, buckleRad * 0.12);
          _vKnee.y = Math.max(0.18, _vKnee.y - buckleRad * 0.05);
        }

        alignBoneSegment(_vJoint, _vKnee, _vFwd, tPos, tQuat);
        alignBoneSegment(_vKnee, _vAnkle, _vFwd, sPos, sQuat);

        // Counter-tilt ankle so planted boot soles sit 100% flat on y = 0.000 m!
        if (bootPivot) {
          if (isPlanted) {
            _qBootInv.copy(sQuat).invert();
            _qBootFlat.copy(_qBootInv).multiply(_qRoot);
            bootPivot.quaternion.copy(_qBootFlat);
          } else {
            // Slight natural plantarflexion during parabolic swing arc
            bootPivot.rotation.set(0.18, 0, 0);
          }
        }
      } else {
        // Clean Ch.9 contrapposto / guarded / tense leg posture
        _eulerTmp.set(stanceThighPitch - stanceKneeFlex * 0.45, stanceThighYaw, stanceThighRoll, 'YXZ');
        _qLocal.setFromEuler(_eulerTmp);
        tQuat.copy(_qRoot).multiply(_qLocal);
        _vOff.set(0, -d.thighHalfY, 0).applyQuaternion(tQuat);
        tPos.copy(_vJoint).add(_vOff);

        _vKnee.set(0, -d.thighHalfY, 0).applyQuaternion(tQuat).add(tPos);
        const shinPitch = Math.max(-0.08, Math.min(0.45, stanceKneeFlex * 0.48 + stanceThighPitch * 0.15));
        _eulerTmp.set(shinPitch, stanceThighYaw, stanceThighRoll * 0.25, 'YXZ');
        _qLocal.setFromEuler(_eulerTmp);
        sQuat.copy(_qRoot).multiply(_qLocal);
        _vOff.set(0, -d.shinHalfY, 0).applyQuaternion(sQuat);
        sPos.copy(_vKnee).add(_vOff);

        if (bootPivot) {
          bootPivot.quaternion.identity();
        }
        // Keep Ch.10 planted boot coordinates synced seamlessly with Ch.9 contrapposto stance!
        _vSole.set(0, d.bootSoleBottomLocalY, 0).applyQuaternion(sQuat).add(sPos);
        if (sideSign === 1) {
          this.hitReactions.footWorldLX = _vSole.x;
          this.hitReactions.footWorldLZ = _vSole.z;
        } else {
          this.hitReactions.footWorldRX = _vSole.x;
          this.hitReactions.footWorldRZ = _vSole.z;
        }
      }
    };

    placeLeg(
      1, 'thighL', 'shinL',
      life.thighPitchL, life.thighYawL, life.thighRollL, life.kneeFlexL,
      ch10.footWorldLX, ch10.footWorldLY, ch10.footWorldLZ,
      ch10.footPlantedL, buckleL, this.visualHandles.bootPivotL,
    );
    placeLeg(
      -1, 'thighR', 'shinR',
      life.thighPitchR, life.thighYawR, life.thighRollR, life.kneeFlexR,
      ch10.footWorldRX, ch10.footWorldRY, ch10.footWorldRZ,
      ch10.footPlantedR, buckleR, this.visualHandles.bootPivotR,
    );

    // 6. EXACT Grounding Plane Shift (y = 0.000 m):
    //    - Standing/Stepping: min(leftSoleY, rightSoleY)
    //    - Kneeling: min(healthySoleY, injuredKneeY - kneeRadius) so bent shin NEVER pierces y=0!
    const evalMinSoleY = (sPart: BodyPart): number => {
      const sp = this.posePos.get(sPart)!;
      const sq = this.poseQuat.get(sPart)!;
      const bootPivot = sPart === 'shinL' ? this.visualHandles.bootPivotL : this.visualHandles.bootPivotR;
      const hasFlatPivot = bootPivot && (sPart === 'shinL' ? ch10.footPlantedL : ch10.footPlantedR) && useLegIK;
      if (hasFlatPivot) {
        // Planted bootPivot is counter-tilted flat to _qRoot, so sole sits 0.068*s directly below ankle!
        _vSole.set(0, -0.172 * d.buildScale, 0).applyQuaternion(sq).add(sp);
        return _vSole.y - (0.240 - 0.172) * d.buildScale;
      }
      _vSole.set(0, d.bootSoleBottomLocalY, d.bootSoleFrontZ).applyQuaternion(sq).add(sp);
      const frontY = _vSole.y;
      _vSole.set(0, d.bootSoleBottomLocalY, d.bootSoleBackZ).applyQuaternion(sq).add(sp);
      return Math.min(frontY, _vSole.y);
    };

    let groundShift = 0;
    if (ch10.kneelSide !== 0 && ch10.kneelBlend > 0.05) {
      healthySoleMinY = ch10.kneelSide === 1 ? evalMinSoleY('shinR') : evalMinSoleY('shinL');
      const kneeBottomY = Number.isFinite(injuredKneeWorldY) ? injuredKneeWorldY - 0.066 * d.buildScale : healthySoleMinY;
      groundShift = computeFootGroundingShift(healthySoleMinY, kneeBottomY);
    } else {
      const leftMinY = evalMinSoleY('shinL');
      const rightMinY = evalMinSoleY('shinR');
      groundShift = computeFootGroundingShift(leftMinY, rightMinY);
    }
    for (const seg of this.segmentList) {
      this.posePos.get(seg.part)!.y += groundShift;
    }

    // 7. Apply zero-alloc micro-life visual handles (ribcage expansion, eye gaze, eyelid blink!)
    if (this.visualHandles.ribcageMesh) {
      const ex = life.chestExpand;
      this.visualHandles.ribcageMesh.scale.set(1 + ex * 0.65, 1 + ex * 0.35, 1 + ex * 1.15);
    }
    if (this.visualHandles.leftEyePivot) {
      this.visualHandles.leftEyePivot.rotation.set(life.eyePitch, life.eyeYaw, 0);
    }
    if (this.visualHandles.rightEyePivot) {
      this.visualHandles.rightEyePivot.rotation.set(life.eyePitch, life.eyeYaw, 0);
    }
    const lidRotX = -0.92 + life.blink * 1.00;
    if (this.visualHandles.leftLid) this.visualHandles.leftLid.rotation.x = lidRotX;
    if (this.visualHandles.rightLid) this.visualHandles.rightLid.rotation.x = lidRotX;

    // 8. MANDATORY KINEMATIC collider sync + `aabbNeedsUpdate = true` + clamped finite-difference handoff velocity!
    const invDt = !simPaused && dt > 1e-4 ? 1 / dt : 0;
    for (const seg of this.segmentList) {
      const p = this.posePos.get(seg.part)!;
      const q = this.poseQuat.get(seg.part)!;
      if (invDt > 0) {
        seg.kinVel.subVectors(p, seg.prevPos).multiplyScalar(invDt);
        const spd = seg.kinVel.length();
        if (spd > MAX_HANDOFF_SPEED) seg.kinVel.multiplyScalar(MAX_HANDOFF_SPEED / spd);
      } else {
        seg.kinVel.set(0, 0, 0);
      }
      seg.prevPos.copy(p);
      seg.body.position.set(p.x, p.y, p.z);
      seg.body.quaternion.set(q.x, q.y, q.z, q.w);
      seg.body.velocity.set(0, 0, 0);
      seg.body.angularVelocity.set(0, 0, 0);
      seg.body.aabbNeedsUpdate = true;
    }
  }

  /**
   * Executes queued KINEMATIC -> DYNAMIC death transition & pending post-mortem impulses
   * strictly BETWEEN `world.step()` substeps (never inside collide/raycast callbacks!).
   */
  public flushPendingDeathTransition(): void {
    if (this.disposed) return;

    if (this.pendingDeathTransition && !this.deathTransitionDone) {
      this.pendingDeathTransition = false;
      this.deathTransitionDone = true;
      this.transitionToDynamic();

      const pending = this.pendingLethalImpulse;
      this.pendingLethalImpulse = null;
      if (pending) {
        this.deathProfile.start(
          pending.profileId,
          this.age * 13.37 + pending.hitWorldPoint.x * 3.1,
          pending.shotDirLocalX,
          pending.skipPostMortem,
        );
        this.applyLethalImpulseInternal(
          pending.part,
          pending.hitWorldPoint,
          pending.dir,
          pending.impulseMag,
          pending.headTorqueScale,
          pending.calibratedLethal,
        );
      }
    }

    if (this.deathTransitionDone && this.pendingPostMortemImpulses.length > 0) {
      for (let i = 0; i < this.pendingPostMortemImpulses.length; i++) {
        const pm = this.pendingPostMortemImpulses[i];
        this.applyPostMortemImpulseInternal(pm.part, pm.hitWorldPoint, pm.dir, pm.mag, pm.headTorqueScale);
      }
      this.pendingPostMortemImpulses.length = 0;
    }
  }

  /**
   * Clean atomic KINEMATIC -> DYNAMIC transition at lethal hit:
   * - Guarded strictly one-way (NEVER rebuilds constraints or resets masses twice!)
   * - Sets body.type = DYNAMIC, body.mass = SEGMENT_MASS[part], calls body.updateMassProperties()!
   * - Zeroes forces/torques, seeds clamped finite-difference velocity (<= 2.2 m/s), wakes body
   * - Attaches ConeTwist & Hinge constraints using exact shared world socket points (0.000 error!)
   */
  private transitionToDynamic(): void {
    if (this.constraints.length > 0 || this.bundle.constraints.length > 0) {
      // Defensive idempotency guard: constraints already built for this corpse
      return;
    }

    // Reset ankle visual counter-tilt so dynamic corpse boots align strictly with shin colliders
    if (this.visualHandles.bootPivotL) this.visualHandles.bootPivotL.quaternion.identity();
    if (this.visualHandles.bootPivotR) this.visualHandles.bootPivotR.quaternion.identity();

    // 1. Convert all 11 bodies from KINEMATIC -> DYNAMIC cleanly (preserving exact posed world transforms!)
    for (const seg of this.segmentList) {
      const b = seg.body;
      b.type = CANNON.Body.DYNAMIC;
      b.mass = SEGMENT_MASS[seg.part];
      b.updateMassProperties(); // CRITICAL: recompute invMass so corpse does NOT freeze mid-air!
      b.linearDamping = DYNAMIC_LINEAR_DAMPING;
      b.angularDamping = Math.min(0.48, this.jointDamping);
      b.collisionFilterGroup = GRP_CORPSE;
      b.collisionFilterMask = GRP_FLOOR; // zero internal self-collision & zero corpse-stack explosions!
      b.force.set(0, 0, 0);
      b.torque.set(0, 0, 0);
      b.velocity.set(seg.kinVel.x, seg.kinVel.y, seg.kinVel.z);
      b.angularVelocity.set(0, 0, 0);
      b.aabbNeedsUpdate = true;
      b.wakeUp();
    }

    // 2. Attach constraints computed at handoff from exact shared world socket points (zero frame-0 gap!)
    for (const link of this.jointLinks) {
      _cLocalA.copy(link.pivotA);
      link.bodyA.pointToWorldFrame(_cLocalA, _cSocket);
      link.bodyA.pointToLocalFrame(_cSocket, _cLocalA);
      link.bodyB.pointToLocalFrame(_cSocket, _cLocalB);
      link.pivotA.copy(_cLocalA);
      link.pivotB.copy(_cLocalB);

      if (link.kind === 'cone') {
        const c = new CANNON.ConeTwistConstraint(link.bodyA, link.bodyB, {
          pivotA: _cLocalA.clone(),
          pivotB: _cLocalB.clone(),
          axisA: new CANNON.Vec3(...link.axisA).unit(),
          axisB: new CANNON.Vec3(...link.axisB).unit(),
          angle: link.maxAngle ?? 0.45,
          twistAngle: link.maxTwist ?? 0.58,
          maxForce: 1e6,
          collideConnected: false,
        });
        this.physics.world.addConstraint(c);
        this.constraints.push(c);
        this.bundle.constraints.push(c);
      } else {
        const c = new CANNON.HingeConstraint(link.bodyA, link.bodyB, {
          pivotA: _cLocalA.clone(),
          pivotB: _cLocalB.clone(),
          axisA: new CANNON.Vec3(1, 0, 0),
          axisB: new CANNON.Vec3(1, 0, 0),
          maxForce: 1e6,
          collideConnected: false,
        });
        this.physics.world.addConstraint(c);
        this.constraints.push(c);
        this.bundle.constraints.push(c);
      }
    }
  }

  private applyLethalImpulseInternal(
    part: BodyPart,
    hitWorldPoint: THREE.Vector3,
    dir: THREE.Vector3,
    impMag: number,
    headTorqueScale: number,
    calibratedLethal = false,
  ): void {
    const seg = this.segments.get(part)!;
    const isHead = part === 'head';
    const effMag = calibratedLethal
      ? impMag
      : (isHead ? impMag * headTorqueScale : impMag);

    _rawPt.x = hitWorldPoint.x;
    _rawPt.y = hitWorldPoint.y;
    _rawPt.z = hitWorldPoint.z;
    _comPt.x = seg.body.position.x;
    _comPt.y = seg.body.position.y;
    _comPt.z = seg.body.position.z;

    // On headshots, blend 65% toward skull CoM so edge shots whip back cleanly without vanishing inside torso!
    const blend = isHead ? 0.65 : 0.25;
    computeEffectiveHitPoint(_rawPt, _comPt, blend, _effPt);

    let ix = dir.x * effMag;
    let iy = dir.y * effMag;
    let iz = dir.z * effMag;
    const minDown = -0.30 * effMag;
    const maxUp = 0.08 * effMag;
    if (iy < minDown) iy = minDown;
    if (iy > maxUp) iy = maxUp;

    seg.body.applyImpulse(
      new CANNON.Vec3(ix, iy, iz),
      new CANNON.Vec3(_effPt.x, _effPt.y, _effPt.z),
    );

    const maxInitSpd = DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxStandingKillLinearSpeed;
    for (const s of this.segmentList) {
      if (s.body.velocity.y > 0.85) s.body.velocity.y = 0.85;
      const spd = s.body.velocity.length();
      if (spd > maxInitSpd) s.body.velocity.scale(maxInitSpd / spd, s.body.velocity);
    }
    if (isHead) {
      const headAng = seg.body.angularVelocity.length();
      const maxHeadAng = DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxHeadAngularSpeed;
      if (headAng > maxHeadAng) {
        seg.body.angularVelocity.scale(maxHeadAng / headAng, seg.body.angularVelocity);
      }
    }
  }

  private applyPostMortemImpulseInternal(
    part: BodyPart,
    hitWorldPoint: THREE.Vector3,
    dir: THREE.Vector3,
    corpseImpMag: number,
    headTorqueScale: number,
  ): void {
    const seg = this.segments.get(part)!;
    this.wakeAll();

    const isHead = part === 'head';
    const isLowOnFloor = seg.body.position.y < 0.40;
    const effMag = isHead ? corpseImpMag * Math.min(1.0, headTorqueScale + 0.15) : corpseImpMag;

    _rawPt.x = hitWorldPoint.x;
    _rawPt.y = hitWorldPoint.y;
    _rawPt.z = hitWorldPoint.z;
    _comPt.x = seg.body.position.x;
    _comPt.y = seg.body.position.y;
    _comPt.z = seg.body.position.z;

    // Kill the "rake handle" floor-leverage spin: blend 60% toward bone CoM (65% for head)!
    const comBlend = isHead ? 0.65 : isLowOnFloor ? 0.60 : 0.35;
    computeEffectiveHitPoint(_rawPt, _comPt, comBlend, _effPt);

    // Strictly clamp vertical impulse to [-0.35*mag, +0.04*mag] and bias momentum along ground plane!
    clampGroundedCorpseImpulse(dir.x, dir.y, dir.z, effMag, _impOut);

    seg.body.applyImpulse(
      new CANNON.Vec3(_impOut.x, _impOut.y, _impOut.z),
      new CANNON.Vec3(_effPt.x, _effPt.y, _effPt.z),
    );

    if (seg.body.velocity.y > 0.42) seg.body.velocity.y = 0.42;
    const maxSpd = DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxCorpseLinearSpeed;
    const spd = seg.body.velocity.length();
    if (spd > maxSpd) seg.body.velocity.scale(maxSpd / spd, seg.body.velocity);

    const maxAng = isHead
      ? DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxHeadAngularSpeed
      : DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxCorpseAngularSpeed;
    const ang = seg.body.angularVelocity.length();
    if (ang > maxAng) seg.body.angularVelocity.scale(maxAng / ang, seg.body.angularVelocity);
  }

  /**
   * Handles ballistic hit on ALIVE (randomized spring reaction or one-shot lethal KINEMATIC->DYNAMIC handoff)
   * AND DEAD corpses (clamped, CoM-blended, AUTO-heat-saturated realistic deadweight twitch!).
   *
   * When `deferTransition` is true (during SimulationEngine's fixed-timestep raycast phase),
   * constraint creation & corpse impulse execution are cleanly deferred until between `world.step()` substeps.
   */
  public applyBallisticHit(
    part: BodyPart,
    hitWorldPoint: THREE.Vector3,
    rayDir: THREE.Vector3,
    bulletImpulse: number,
    _muscleDecayTime: number,
    corpseImpulseScale = DEFAULT_RAGDOLL_INTEGRITY_CONFIG.corpseImpulseScale,
    options?: {
      headTorqueScale?: number;
      corpseGroundDamping?: number;
      deferTransition?: boolean;
      keRatio?: number;
      ch10Config?: Ch10HitReactionConfig;
      ch11Config?: Ch11DeathConfig;
      preset?: RecoilPresetId;
      nonLethalTest?: boolean;
      skipPostMortem?: boolean;
      forcedDeathProfile?: DeathProfileId;
    },
  ): HitResult {
    const seg = this.segments.get(part)!;
    const side = BODY_PART_SIDE[part];
    const headTorqueScale = options?.headTorqueScale ?? DEFAULT_RAGDOLL_INTEGRITY_CONFIG.headTorqueScale;
    const keRatio = options?.keRatio ?? 1.0;
    const ch10Cfg = options?.ch10Config ?? DEFAULT_CH10_CONFIG;
    const ch11Cfg = options?.ch11Config ?? DEFAULT_CH11_CONFIG;
    this.activeCh11Config = ch11Cfg;
    const preset: RecoilPresetId = options?.preset ?? 'mp5';
    const skipPM = options?.skipPostMortem === true;
    if (options?.corpseGroundDamping !== undefined) {
      this.setCorpseGroundDamping(options.corpseGroundDamping);
    }
    const defer = options?.deferTransition === true;

    const wasAlive = this.alive && this.state === 'alive' && !this.deathTransitionDone;
    const dmg = wasAlive ? (options?.nonLethalTest ? Math.min(18, PART_DAMAGE[part]) : PART_DAMAGE[part]) : 0;
    let headshot = false;
    let killed = false;
    let blockedDoubleKill = false;

    const dir = rayDir.clone().normalize();
    const shotLocalX = dir.x * Math.cos(this.life.facingYaw) - dir.z * Math.sin(this.life.facingYaw);

    let impulseScale = 1.0;
    if (part === 'head') impulseScale = 0.65;
    else if (part === 'torso') impulseScale = 1.05;
    else if (part === 'pelvis') impulseScale = 0.9;
    else if (part.includes('Arm')) impulseScale = 0.55;
    else impulseScale = 0.78;

    const queueOrRunDeath = (profileId: DeathProfileId, fallbackScale: number) => {
      const bothLegsDisabled =
        this.hitReactions.legIntegrityL <= CH10_LEG_DISABLE_THRESHOLD &&
        this.hitReactions.legIntegrityR <= CH10_LEG_DISABLE_THRESHOLD;
      const pelvisFailed = this.hitReactions.pelvisIntegrity <= CH10_PELVIS_COLLAPSE_THRESHOLD;
      const finalProfile = options?.forcedDeathProfile ?? classifyDeathProfile(part, bothLegsDisabled, pelvisFailed) ?? profileId;

      const useCalibrated = ch11Cfg.deathProfilesEnabled;
      let imp = bulletImpulse * impulseScale * fallbackScale;
      if (useCalibrated) {
        imp = computeCalibratedLethalImpulse(
          dir.x, dir.y, dir.z, part, preset, keRatio, ch11Cfg.lethalDropImpulseScale, _ch11ImpOut,
        );
      }

      if (defer) {
        this.pendingDeathTransition = true;
        this.pendingLethalImpulse = {
          part,
          hitWorldPoint: hitWorldPoint.clone(),
          dir: dir.clone(),
          impulseMag: imp,
          headTorqueScale,
          profileId: finalProfile,
          shotDirLocalX: shotLocalX,
          skipPostMortem: skipPM,
          calibratedLethal: useCalibrated,
        };
      } else {
        this.deathTransitionDone = true;
        this.transitionToDynamic();
        this.deathProfile.start(
          finalProfile,
          this.age * 13.37 + hitWorldPoint.x * 3.1,
          shotLocalX,
          skipPM,
        );
        this.applyLethalImpulseInternal(part, hitWorldPoint, dir, imp, headTorqueScale, useCalibrated);
      }
    };

    if (wasAlive) {
      const isLethalHead = part === 'head' && !options?.nonLethalTest;
      this.hp = isLethalHead ? 0 : Math.max(options?.nonLethalTest ? 1 : 0, this.hp - dmg);
      headshot = isLethalHead;

      if (this.hp <= 0 || headshot) {
        // Explicit one-way guard: state flips immediately so any second penetrating bone hit
        // in the same frame NEVER re-runs transitionToDynamic()!
        this.alive = false;
        this.state = 'dead';
        this.deathTime = 0;
        killed = true;
        queueOrRunDeath(headshot ? 'cns' : 'thoracic', 1.0);
      } else {
        // Single source of truth: delegate non-lethal hit reaction strictly to Ch.10 HitReactionController!
        const hr = this.hitReactions.applyHit(
          {
            part,
            hitWorldX: hitWorldPoint.x,
            hitWorldY: hitWorldPoint.y,
            hitWorldZ: hitWorldPoint.z,
            boneWorldX: seg.body.position.x,
            boneWorldY: seg.body.position.y,
            boneWorldZ: seg.body.position.z,
            rayDirX: dir.x,
            rayDirY: dir.y,
            rayDirZ: dir.z,
            keRatio,
            facingYaw: this.life.facingYaw,
            hipX: this.dims.hipX,
            thighL1: this.dims.thighHalfY * 2,
            shinL2: this.dims.shinHalfY * 2,
            isNonLethalHead: part === 'head' && options?.nonLethalTest === true,
          },
          ch10Cfg,
          this.dims.halfExtents.torso[2],
        );
        // Immediate reflex blink & startle threat spike via Ch.9
        this.life.triggerStartle(Math.min(1.2, 0.75 + hr.staggerAdded));

        // Structural Collapse Bypass: both legs disabled, pelvis failed, or critical overwhelm -> Fix Ch.2!
        if (hr.shouldCollapse && !options?.nonLethalTest) {
          this.alive = false;
          this.state = 'dead';
          this.hp = 0;
          this.deathTime = 0;
          killed = true;
          queueOrRunDeath('spinal', 0.85);
        }
      }
    } else {
      // One-way guard blocked a double lethal transition (e.g., penetration hitting 2nd bone same frame)!
      if (this.pendingDeathTransition || (this.deathTime < 0.05 && this.deathTransitionDone)) {
        blockedDoubleKill = true;
        this.blockedDoubleKills += 1;
      }

      // Cumulative AUTO hit saturation: +0.45 heat per hit, decays ~0.10s half-life
      const corpseImp = computeCorpseImpulseMagnitude(
        bulletImpulse,
        corpseImpulseScale,
        impulseScale,
        this.recentHitHeat,
      );
      this.recentHitHeat = Math.min(1.0, this.recentHitHeat + 0.45);

      if (defer || this.pendingDeathTransition) {
        if (this.pendingPostMortemImpulses.length < 8) {
          this.pendingPostMortemImpulses.push({
            part,
            hitWorldPoint: hitWorldPoint.clone(),
            dir: dir.clone(),
            mag: corpseImp,
            headTorqueScale,
          });
        }
      } else {
        this.applyPostMortemImpulseInternal(part, hitWorldPoint, dir, corpseImp, headTorqueScale);
      }
    }

    return {
      part,
      side,
      label: BODY_PART_LABELS[part],
      damage: dmg,
      headshot,
      killed,
      wasAlive,
      newHp: this.hp,
      blockedDoubleKill,
    };
  }

  /**
   * Called strictly BEFORE `world.step(FIXED_DT)` for DYNAMIC corpses:
   * Steps Chapter 11 death profile decay & applies strictly clamped anatomical PD fall-bias torques
   * (zero `setAngularVelocity` spikes, zero fighting Fix Ch.2 socket clamps!).
   */
  public preSubStepDynamic(dt: number, ch11Config?: Ch11DeathConfig, simPaused = false): void {
    if (this.alive || !this.deathTransitionDone || this.isSleeping) return;
    if (ch11Config) this.activeCh11Config = ch11Config;
    const fb = this.deathProfile.step(simPaused ? 0 : dt, this.activeCh11Config);
    if (simPaused) return;

    // 1. Asymmetric knee flexion bias (kills stiff plank legs & unlocks CNS headshots vertically!)
    const thighL = this.segments.get('thighL')!.body;
    const shinL = this.segments.get('shinL')!.body;
    const thighR = this.segments.get('thighR')!.body;
    const shinR = this.segments.get('shinR')!.body;
    if (fb.kneeTorqueL > 0.01) {
      applyRelativeHingeBiasTorque(thighL, shinL, fb.kneeTargetFlexL, fb.kneeTorqueL, false);
    }
    if (fb.kneeTorqueR > 0.01) {
      applyRelativeHingeBiasTorque(thighR, shinR, fb.kneeTargetFlexR, fb.kneeTorqueR, false);
    }

    // 1b. Post-impact slack leg release (kills upright tented A-frame bridge knees while keeping silhouettes varied!)
    if ((this.deathProfile.impactedPelvis || this.deathProfile.impactedTorso) && this.deathProfile.postMortemTimer < 1.30) {
      const flopEnv = 1 - this.deathProfile.postMortemTimer / 1.30;
      const elevL = Math.max(0, Math.min(1, (thighL.position.y - 0.145) / 0.10));
      const elevR = Math.max(0, Math.min(1, (thighR.position.y - 0.145) / 0.10));
      if (elevL > 0.04 || elevR > 0.04) {
        const side = this.deathProfile.dominantFallSide;
        const variant = Math.abs(this.id) % 3;
        const pelvis = this.segments.get('pelvis')!.body;
        _qA.set(pelvis.quaternion.x, pelvis.quaternion.y, pelvis.quaternion.z, pelvis.quaternion.w);
        _vTorsoUp.copy(_vAxisUp).applyQuaternion(_qA); // spine axis: rolls elevated bent legs cleanly sideways!

        // Always bias both thigh & shin asymmetrically so neither leg stalls in a symmetric 135° tent!
        const leadIsLeft = side > 0;
        const extL = variant === 0 ? (leadIsLeft ? 0.06 : 0.28) : variant === 1 ? (leadIsLeft ? 0.34 : 0.05) : (leadIsLeft ? 0.12 : 0.36);
        const extR = variant === 0 ? (leadIsLeft ? 0.28 : 0.06) : variant === 1 ? (leadIsLeft ? 0.05 : 0.34) : (leadIsLeft ? 0.36 : 0.12);
        const extTqL = (variant === 0 ? 18.0 : 19.5) * flopEnv * elevL;
        const extTqR = (variant === 0 ? 16.5 : 18.0) * flopEnv * elevR;
        if (elevL > 0.04) applyRelativeHingeBiasTorque(thighL, shinL, extL, extTqL, false);
        if (elevR > 0.04) applyRelativeHingeBiasTorque(thighR, shinR, extR, extTqR, false);

        const rollMagL = (variant === 0 ? 17.5 : variant === 1 ? 19.0 : 21.0) * flopEnv * elevL;
        const rollMagR = (variant === 0 ? 15.5 : variant === 1 ? 16.5 : 18.5) * flopEnv * elevR;
        const flopL = (variant === 0 ? 1.0 : side) * rollMagL;
        const flopR = (variant === 0 ? -0.85 : side) * rollMagR;

        thighL.torque.x += _vTorsoUp.x * flopL; thighL.torque.y += _vTorsoUp.y * flopL; thighL.torque.z += _vTorsoUp.z * flopL;
        thighR.torque.x += _vTorsoUp.x * flopR; thighR.torque.y += _vTorsoUp.y * flopR; thighR.torque.z += _vTorsoUp.z * flopR;
        shinL.torque.x += _vTorsoUp.x * flopL * 0.50; shinL.torque.y += _vTorsoUp.y * flopL * 0.50; shinL.torque.z += _vTorsoUp.z * flopL * 0.50;
        shinR.torque.x += _vTorsoUp.x * flopR * 0.50; shinR.torque.y += _vTorsoUp.y * flopR * 0.50; shinR.torque.z += _vTorsoUp.z * flopR * 0.50;
      }
    }

    // 2. Gentle inward elbow drape (eliminates wide snow-angel T-poses & overhead flips!)
    const uArmL = this.segments.get('upperArmL')!.body;
    const fArmL = this.segments.get('forearmL')!.body;
    const uArmR = this.segments.get('upperArmR')!.body;
    const fArmR = this.segments.get('forearmR')!.body;
    if (fb.elbowTorqueL > 0.01) {
      applyRelativeHingeBiasTorque(uArmL, fArmL, fb.elbowTargetFlexL, fb.elbowTorqueL, true);
    }
    if (fb.elbowTorqueR > 0.01) {
      applyRelativeHingeBiasTorque(uArmR, fArmR, fb.elbowTargetFlexR, fb.elbowTorqueR, true);
    }

    // 3. Mild inward shoulder drape toward ribcage
    const torso = this.segments.get('torso')!.body;
    if (fb.shoulderInwardBiasL > 0.01 || fb.shoulderInwardBiasR > 0.01) {
      _qA.set(torso.quaternion.x, torso.quaternion.y, torso.quaternion.z, torso.quaternion.w);
      _vTorsoFwd.copy(_vAxisFwd).applyQuaternion(_qA);
      uArmL.torque.x -= _vTorsoFwd.x * fb.shoulderInwardBiasL;
      uArmL.torque.y -= _vTorsoFwd.y * fb.shoulderInwardBiasL;
      uArmL.torque.z -= _vTorsoFwd.z * fb.shoulderInwardBiasL;
      uArmR.torque.x += _vTorsoFwd.x * fb.shoulderInwardBiasR;
      uArmR.torque.y += _vTorsoFwd.y * fb.shoulderInwardBiasR;
      uArmR.torque.z += _vTorsoFwd.z * fb.shoulderInwardBiasR;
    }

    // 4. Spine breath-knock clutch hunch & dominant fall-side twist
    if (Math.abs(fb.spineHunchBias) > 0.01 || Math.abs(fb.torsoSideTwistBias) > 0.01) {
      _qA.set(torso.quaternion.x, torso.quaternion.y, torso.quaternion.z, torso.quaternion.w);
      _vWorldSide.copy(_vAxisSide).applyQuaternion(_qA);
      _vTorsoUp.copy(_vAxisUp).applyQuaternion(_qA);
      torso.torque.x += _vWorldSide.x * fb.spineHunchBias + _vTorsoUp.x * fb.torsoSideTwistBias;
      torso.torque.y += _vWorldSide.y * fb.spineHunchBias + _vTorsoUp.y * fb.torsoSideTwistBias;
      torso.torque.z += _vWorldSide.z * fb.spineHunchBias + _vTorsoUp.z * fb.torsoSideTwistBias;
    }

    // 5. Subtle clamped cheek-rest head yaw bias toward gravity-down side
    if (fb.headBiasStrength > 0.02) {
      const head = this.segments.get('head')!.body;
      _qA.set(torso.quaternion.x, torso.quaternion.y, torso.quaternion.z, torso.quaternion.w);
      _qB.set(head.quaternion.x, head.quaternion.y, head.quaternion.z, head.quaternion.w);
      _vTorsoUp.copy(_vAxisUp).applyQuaternion(_qA);
      _vTorsoFwd.copy(_vAxisFwd).applyQuaternion(_qA);
      _vHeadFwd.copy(_vAxisFwd).applyQuaternion(_qB);
      _vRel.crossVectors(_vTorsoFwd, _vHeadFwd);
      const curYaw = _vRel.dot(_vTorsoUp);
      const yawErr = Math.max(-1.0, Math.min(1.0, fb.headRestYawTargetRad - curYaw));
      const tq = yawErr * CH11_MAX_HEAD_TORQUE_NM * fb.headBiasStrength;
      head.torque.x += _vTorsoUp.x * tq;
      head.torque.y += _vTorsoUp.y * tq;
      head.torque.z += _vTorsoUp.z * tq;
    }
  }

  /**
   * Called strictly after each 120Hz physics substep for DYNAMIC corpses:
   * 1. Decays per-corpse AUTO hit saturation heat (~0.10s half-life)
   * 2. Enforces true one-way elbow/knee flexion (0°..135°)
   * 3. Runs outward tree-ordered socket projection passes (MAX_GAP = 0.015 m, zero bounce!)
   * 4. Ch.11 heavy ground-impact transition (restitution 0.02, friction 0.88, damping 0.44/0.80) + hook
   * 5. Clamps linear/angular speeds & guards NaN/Infinity
   * 6. Atomic whole-corpse sleep watchdog ONLY when ALL bones low, slow, maxJointError < 0.03 m, AND post-mortem done/capped <= 3.5s!
   */
  public postSubStepDynamic(dt: number): void {
    if (this.alive) return;
    if (!this.deathTransitionDone) return;
    this.deathTime += dt;
    this.recentHitHeat = decayCorpseHitHeat(this.recentHitHeat, dt);

    // If marked sleeping, check whether ANY bone is airborne or separated
    if (this.isSleeping) {
      let wakeNeeded = false;
      for (const seg of this.segmentList) {
        if (seg.body.position.y - seg.halfExtents[1] > 0.15) {
          wakeNeeded = true;
          break;
        }
      }
      if (!wakeNeeded && this.maxJointErrorM >= DEFAULT_RAGDOLL_INTEGRITY_CONFIG.sleepMaxJointErrorM) {
        wakeNeeded = true;
      }
      if (wakeNeeded) this.wakeAll();
      else return;
    }

    // 1. Custom per-substep elbow/knee hinge angular clamps (0°..135° only!)
    for (const link of this.jointLinks) {
      if (link.kind === 'hinge' && link.hingeMinRad !== undefined && link.hingeMaxRad !== undefined) {
        clampHingeAngle(link.bodyA, link.bodyB, link.hingeMinRad, link.hingeMaxRad);
      }
    }

    // 2. Hard outward tree-order positional socket projection (5 passes, MAX_GAP = 0.015 m, zero bounce!)
    const passes = DEFAULT_RAGDOLL_INTEGRITY_CONFIG.socketProjectionPasses;
    const maxGap = DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxJointGapM;
    for (let pass = 0; pass < passes; pass++) {
      for (let i = 0; i < this.jointLinks.length; i++) {
        const link = this.jointLinks[i];
        const minYA = this.dims.halfExtents[link.partA][1] * 0.5;
        const minYB = this.dims.halfExtents[link.partB][1] * 0.5;
        link.bodyA.pointToWorldFrame(link.pivotA, _cWorldA);
        link.bodyB.pointToWorldFrame(link.pivotB, _cWorldB);
        const res = projectSocketPair(
          link.bodyA,
          link.bodyB,
          _cWorldA,
          _cWorldB,
          maxGap,
          minYA,
          minYB,
        );
        if (res.clamped && res.error - maxGap > 0.002) this.socketClampsCount += 1;
      }
    }
    // Measure true POST-projection residual socket separation
    let worstErr = 0;
    for (let i = 0; i < this.jointLinks.length; i++) {
      const link = this.jointLinks[i];
      link.bodyA.pointToWorldFrame(link.pivotA, _cWorldA);
      link.bodyB.pointToWorldFrame(link.pivotB, _cWorldB);
      const err = _cWorldA.distanceTo(_cWorldB);
      if (Number.isFinite(err) && err > worstErr) worstErr = err;
    }
    this.maxJointErrorM = worstErr;

    // 3. Per-bone heavy ground viscosity, speed clamps, floor safety & NaN/Infinity guard
    const maxLin =
      this.deathTime < 0.06
        ? DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxStandingKillLinearSpeed
        : DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxCorpseLinearSpeed;
    const maxAng = DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxCorpseAngularSpeed;
    const maxHeadAng = DEFAULT_RAGDOLL_INTEGRITY_CONFIG.maxHeadAngularSpeed;

    let allLowAndSlow = true;
    for (const seg of this.segmentList) {
      const b = seg.body;
      if (
        !Number.isFinite(b.position.x) || !Number.isFinite(b.position.y) || !Number.isFinite(b.position.z) ||
        !Number.isFinite(b.velocity.x) || !Number.isFinite(b.velocity.y) || !Number.isFinite(b.velocity.z)
      ) {
        b.position.set(this.originX + seg.restPos.x, Math.max(0.25, seg.restPos.y * 0.4), this.originZ + seg.restPos.z);
        b.velocity.set(0, 0, 0);
        b.angularVelocity.set(0, 0, 0);
        b.aabbNeedsUpdate = true;
      }

      // Floor safety clamp (thick box prevents tunneling, this is belt-and-suspenders)
      const minCenterY = seg.halfExtents[1] * 0.5;
      if (b.position.y < minCenterY) {
        b.position.y = minCenterY;
        if (b.velocity.y < 0) b.velocity.y = 0;
        b.aabbNeedsUpdate = true;
      }

      // Ch.11 heavy ground impact detection & event hook (Pelvis, Torso, Head, KneeL, KneeR)
      let impactZone: GroundImpactZone | null = null;
      if (seg.part === 'pelvis') impactZone = 'pelvis';
      else if (seg.part === 'torso') impactZone = 'torso';
      else if (seg.part === 'head') impactZone = 'head';
      else if (seg.part === 'thighL') impactZone = 'kneeL';
      else if (seg.part === 'thighR') impactZone = 'kneeR';
      if (impactZone) {
        const justImpacted = this.deathProfile.notifyBoneGroundContact(
          impactZone,
          seg.part,
          b.position.y,
          seg.halfExtents[1],
          b.velocity.y,
          b.position.x,
          b.position.y,
          b.position.z,
        );
        if (justImpacted) {
          this.settledBones.add(seg.part);
          b.material = this.physics.settledRagdollMaterial;
        }
      }

      // Grounded wet-flesh viscosity switch (vs crisp airborne drop!)
      const isGrounded = b.position.y <= seg.halfExtents[1] + 0.08 || this.settledBones.has(seg.part);
      if (this.settledBones.has(seg.part)) {
        b.linearDamping = CH11_SETTLED_LINEAR_DAMPING;
        b.angularDamping = Math.max(CH11_SETTLED_ANGULAR_DAMPING, this.corpseGroundDamping);
      } else {
        const damp = computeCorpseDamping(isGrounded, this.corpseGroundDamping);
        b.linearDamping = damp.linearDamping;
        b.angularDamping = damp.angularDamping;
      }

      const linSpd = b.velocity.length();
      if (linSpd > maxLin) {
        b.velocity.scale(maxLin / linSpd, b.velocity);
      }
      const angLimit = seg.part === 'head' ? maxHeadAng : maxAng;
      const angSpd = b.angularVelocity.length();
      if (angSpd > angLimit) {
        b.angularVelocity.scale(angLimit / angSpd, b.angularVelocity);
      }

      const lowestPt = b.position.y - seg.halfExtents[1];
      if (lowestPt > 0.12 || linSpd >= 0.15) {
        allLowAndSlow = false;
      }
    }

    // 4. Atomic whole-corpse sleep ONLY when ALL bones low, slow, maxJointError < 0.03 m, AND post-mortem done/capped <= 3.5s!
    const jointsCoherent = this.maxJointErrorM < DEFAULT_RAGDOLL_INTEGRITY_CONFIG.sleepMaxJointErrorM;
    const postMortemReady = !this.deathProfile.active || this.deathProfile.out.allowFinalSleep;
    if (allLowAndSlow && jointsCoherent && postMortemReady) {
      this.sleepStableTimer += dt;
      if (this.sleepStableTimer >= 0.6) {
        this.isSleeping = true;
        for (const seg of this.segmentList) {
          seg.body.velocity.set(0, 0, 0);
          seg.body.angularVelocity.set(0, 0, 0);
          seg.body.sleep();
        }
      }
    } else {
      this.sleepStableTimer = 0;
    }
  }

  public syncVisuals(): void {
    const pmActive = !this.alive && this.deathProfile.active;
    const fb = pmActive ? this.deathProfile.out : null;

    if (fb && this.visualHandles.ribcageMesh) {
      const ex = fb.exhaleRibScaleDrop;
      // Subtle 4–7 mm ribcage settle after death (zero physics explosion!)
      this.visualHandles.ribcageMesh.scale.set(1 - ex * 0.45, 1 - ex, 1 - ex * 0.85);
    }

    for (const seg of this.segmentList) {
      const b = seg.body;
      seg.bone.position.set(b.position.x, b.position.y, b.position.z);
      seg.bone.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      // Ultra-subtle damped distal limb micro-tremor (~0.5°–1.5° / 1–3 mm, fades cleanly to 0!)
      if (fb && fb.tremorPart === seg.part && Math.abs(fb.tremorOffsetRad) > 1e-5) {
        _qTremor.setFromAxisAngle(_vAxisSide, fb.tremorOffsetRad);
        seg.bone.quaternion.multiply(_qTremor);
        seg.bone.position.y += fb.tremorOffsetM;
      }
    }
  }

  public isRestingLow(): boolean {
    if (this.alive) return false;
    const torso = this.segments.get('torso')!;
    return torso.body.position.y < 0.7 && torso.body.velocity.length() < 0.6;
  }

  public getXZ(): { x: number; z: number } {
    const p = this.segments.get('pelvis')!.body.position;
    return { x: p.x, z: p.z };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pendingLethalImpulse = null;
    this.pendingPostMortemImpulses.length = 0;

    // Atomic teardown via self-contained CorpseBundle: handlers -> constraints -> bodies
    for (const entry of this.bundle.collideHandlers) {
      entry.body.removeEventListener('collide', entry.handler);
    }
    this.bundle.collideHandlers.length = 0;

    for (const c of this.bundle.constraints) {
      this.physics.world.removeConstraint(c);
    }
    this.bundle.constraints.length = 0;
    this.constraints.length = 0;

    for (const b of this.bundle.bodies) {
      this.physics.unregisterBodyAudio(b);
      this.physics.world.removeBody(b);
    }
    this.bundle.bodies.length = 0;

    // Shared target geometries & materials live in TargetAssetCache (zero per-spawn allocs/disposals!)
  }
}
