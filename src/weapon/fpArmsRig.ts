import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { GRP_CASING, GRP_FLOOR } from '../sim/config';
import type { PhysicsWorld } from '../sim/physics';
import {
  ARM_FORE_LEN,
  ARM_UPPER_LEN,
  HAND_DIMENSIONS,
  LEFT_ELBOW_POLE,
  LEFT_SHOULDER_BASE,
  MAX_DROPPED_MAGS,
  RIGHT_ELBOW_POLE,
  RIGHT_GRIP_BASE,
  RIGHT_SHOULDER_BASE,
  SUPPORT_HAND_POSES,
  computeRightIndexFinger,
  evalQuadBezier,
  getThumbSideSign,
  lerpHandPose,
  solveTwoBoneIK,
  type FingerCurl,
  type HandPose,
  type Mat3Basis,
  type SupportHandPoseId,
  type TwoBoneIKResult,
  type Vec3,
} from './ch5RigLogic';
import type { ArticulatedWeaponRig } from './weaponRig';

interface ArticulatedFinger {
  proximal: THREE.Group;
  middle: THREE.Group;
  distal: THREE.Group;
}

interface ArticulatedThumb {
  base: THREE.Group;
  distal: THREE.Group;
}

interface ArticulatedHand {
  root: THREE.Group;
  side: 'right' | 'left';
  index: ArticulatedFinger;
  middle: ArticulatedFinger;
  ring: ArticulatedFinger;
  pinky: ArticulatedFinger;
  thumb: ArticulatedThumb;
  thumbTipMarker: THREE.Object3D;
}

interface ArticulatedArm {
  side: 'right' | 'left';
  upperMesh: THREE.Group;
  foreMesh: THREE.Group;
  tailMesh: THREE.Mesh; // seamlessly connects scapular protraction back to body shoulder
  shoulderCap: THREE.Mesh;
  elbowCap: THREE.Mesh;
  wristCap: THREE.Mesh;
  hand: ArticulatedHand;
}

interface DroppedMagEntry {
  active: boolean;
  body: CANNON.Body;
  mesh: THREE.Group;
}

// Reusable scratch math objects (zero per-frame GC allocations!)
const _mat4 = new THREE.Matrix4();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qHand = new THREE.Quaternion();
const _basisX = new THREE.Vector3();
const _basisY = new THREE.Vector3();
const _basisZ = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);

function applyBasisToObject(obj: THREE.Object3D, b: Mat3Basis): void {
  _mat4.makeBasis(
    _basisX.set(b.rx, b.ry, b.rz),
    _basisY.set(b.ux, b.uy, b.uz),
    _basisZ.set(b.fx, b.fy, b.fz),
  );
  obj.quaternion.setFromRotationMatrix(_mat4);
}

function buildHandRotationQuat(
  localNegZDir: THREE.Vector3,
  localNegYHint: THREE.Vector3,
  outQuat: THREE.Quaternion,
): void {
  // Local +Z points opposite finger forward direction
  _basisZ.copy(localNegZDir).negate().normalize();
  if (_basisZ.lengthSq() < 1e-4) _basisZ.set(0, 0, 1);
  // Local +Y points opposite palm normal
  _basisY.copy(localNegYHint).negate();
  _basisY.addScaledVector(_basisZ, -_basisY.dot(_basisZ));
  if (_basisY.lengthSq() < 1e-4) _basisY.set(0, 1, 0);
  _basisY.normalize();
  // Local +X = Y x Z
  _basisX.crossVectors(_basisY, _basisZ).normalize();
  _basisY.crossVectors(_basisZ, _basisX).normalize();
  _mat4.makeBasis(_basisX, _basisY, _basisZ);
  outQuat.setFromRotationMatrix(_mat4);
}

function makeRoundedPalmGeo(): THREE.ExtrudeGeometry {
  const hw = HAND_DIMENSIONS.palmWidth * 0.5;
  const hl = HAND_DIMENSIONS.palmLength;
  const s = new THREE.Shape();
  s.moveTo(-hw * 0.82, 0);
  s.lineTo(hw * 0.82, 0);
  s.quadraticCurveTo(hw * 1.02, hl * 0.25, hw, hl * 0.72);
  s.quadraticCurveTo(hw * 0.96, hl * 1.02, hw * 0.72, hl);
  s.lineTo(-hw * 0.72, hl);
  s.quadraticCurveTo(-hw * 0.96, hl * 1.02, -hw, hl * 0.72);
  s.quadraticCurveTo(-hw * 1.02, hl * 0.25, -hw * 0.82, 0);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: HAND_DIMENSIONS.palmThickness - 0.008,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 10,
  });
  // Orient so wrist sits at (0,0,0), fingers go forward along -Z, palm faces -Y
  geo.translate(0, 0, -(HAND_DIMENSIONS.palmThickness - 0.008) * 0.5);
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

const GLOVE_BASE_COLORS = {
  sleeve: new THREE.Color(0x323834), // Olive-charcoal slate fabric cloth
  cuff: new THREE.Color(0x3e434c), // Slightly lighter cuff seam collar
  glove: new THREE.Color(0x262930), // Matte charcoal tactical glove body & fingers
  glovePad: new THREE.Color(0x3e434c), // Semi-gloss knuckle armor, grip pads & cuff strap
  watchCase: new THREE.Color(0x4e555e), // Anodized dark-steel watch bezel
  watchDial: new THREE.Color(0x2c353a), // Muted slate watch face ring
};

function createTacticalGloveMaterials(): {
  sleeve: THREE.MeshStandardMaterial;
  cuff: THREE.MeshStandardMaterial;
  glove: THREE.MeshStandardMaterial;
  glovePad: THREE.MeshStandardMaterial;
  watchCase: THREE.MeshStandardMaterial;
  watchDial: THREE.MeshStandardMaterial;
  list: THREE.Material[];
} {
  // Tier 1: Olive-charcoal slate sleeve fabric (cloth vs glove separation!)
  const sleeve = new THREE.MeshStandardMaterial({
    color: GLOVE_BASE_COLORS.sleeve.clone(),
    metalness: 0.0,
    roughness: 0.92,
  });
  // Cuff seam collar catches soft edge highlight separating sleeve from glove
  const cuff = new THREE.MeshStandardMaterial({
    color: GLOVE_BASE_COLORS.cuff.clone(),
    metalness: 0.12,
    roughness: 0.48,
  });
  // Tier 2: Matte charcoal tactical glove body & fingers
  const glove = new THREE.MeshStandardMaterial({
    color: GLOVE_BASE_COLORS.glove.clone(),
    metalness: 0.05,
    roughness: 0.78,
  });
  // Tier 3: Knuckle armor / grip pads / wrist closure catching soft rim highlights
  const glovePad = new THREE.MeshStandardMaterial({
    color: GLOVE_BASE_COLORS.glovePad.clone(),
    metalness: 0.12,
    roughness: 0.44,
  });
  // Tier 4: Anodized dark-steel wristwatch bezel & muted slate face ring
  const watchCase = new THREE.MeshStandardMaterial({
    color: GLOVE_BASE_COLORS.watchCase.clone(),
    metalness: 0.60,
    roughness: 0.34,
  });
  const watchDial = new THREE.MeshStandardMaterial({
    color: GLOVE_BASE_COLORS.watchDial.clone(),
    metalness: 0.25,
    roughness: 0.22,
  });
  return {
    sleeve,
    cuff,
    glove,
    glovePad,
    watchCase,
    watchDial,
    list: [sleeve, cuff, glove, glovePad, watchCase, watchDial],
  };
}

/**
 * Builds a single articulated mirror-correct hand following exact local convention:
 * - Wrist at (0,0,0), fingers forward along -Z, palm facing -Y, curl rotates around X < 0.
 * - Right hand: thumb on -X (inner), pinky on +X (outer).
 * - Left hand (TRUE MIRROR): thumb on +X (inner), pinky on -X (outer).
 */
function buildSculptedHand(
  side: 'right' | 'left',
  mats: ReturnType<typeof createTacticalGloveMaterials>,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
): ArticulatedHand {
  const thumbSign = getThumbSideSign(side); // -1 for right, +1 for left!
  const root = new THREE.Group();
  root.name = side === 'right' ? 'RightHandMesh' : 'LeftHandMesh';

  // Sculpted beveled tactical glove palm
  const palmMesh = new THREE.Mesh(trackGeo(makeRoundedPalmGeo()), mats.glove);
  palmMesh.position.set(0, 0.001, 0);
  root.add(palmMesh);

  // Subtle dorsal knuckle armor pad on back of hand (+Y)
  const knucklePad = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.072, 0.009, 0.022)),
    mats.glovePad,
  );
  knucklePad.position.set(0, 0.015, -0.068);
  root.add(knucklePad);

  // Wrist strap closure
  const strap = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.032, 0.035, 0.024, 14)),
    mats.glovePad,
  );
  strap.rotation.x = Math.PI * 0.5;
  strap.scale.set(1.22, 1.0, 0.78);
  strap.position.set(0, 0.001, 0.006);
  root.add(strap);

  const buildFinger = (
    name: string,
    xOffset: number,
    zOffset: number,
    rBase: number,
    lens: [number, number, number],
  ): ArticulatedFinger => {
    const prox = new THREE.Group();
    prox.name = `${name}_prox`;
    prox.position.set(xOffset, 0.001, zOffset);

    const makeSeg = (len: number, r0: number, r1: number): THREE.Mesh => {
      const geo = trackGeo(new THREE.CylinderGeometry(r1, r0, len, 10));
      geo.rotateX(-Math.PI * 0.5);
      geo.translate(0, 0, -len * 0.5);
      return new THREE.Mesh(geo, mats.glove);
    };

    const jointGeo = trackGeo(new THREE.SphereGeometry(rBase * 0.96, 8, 8));

    prox.add(makeSeg(lens[0], rBase, rBase * 0.88));
    prox.add(new THREE.Mesh(jointGeo, mats.glovePad));

    const mid = new THREE.Group();
    mid.name = `${name}_mid`;
    mid.position.set(0, 0, -lens[0]);
    mid.add(makeSeg(lens[1], rBase * 0.86, rBase * 0.76));
    mid.add(new THREE.Mesh(trackGeo(new THREE.SphereGeometry(rBase * 0.84, 8, 8)), mats.glove));
    prox.add(mid);

    const dist = new THREE.Group();
    dist.name = `${name}_dist`;
    dist.position.set(0, 0, -lens[1]);
    dist.add(makeSeg(lens[2], rBase * 0.75, rBase * 0.62));
    const tip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(rBase * 0.62, 8, 8)), mats.glovePad);
    tip.position.set(0, 0, -lens[2]);
    dist.add(tip);
    mid.add(dist);

    root.add(prox);
    return { proximal: prox, middle: mid, distal: dist };
  };

  // Staggered realistic lengths (Middle > Ring ≈ Index > Pinky), tight ~2mm spacing!
  // Right hand: thumbSign=-1 -> index -0.029, middle -0.0095, ring +0.0095, pinky +0.029
  // Left hand:  thumbSign=+1 -> index +0.029, middle +0.0095, ring -0.0095, pinky -0.029 (TRUE MIRROR!)
  const index = buildFinger(`${side}_index`, thumbSign * 0.029, -0.080, 0.0086, [0.036, 0.023, 0.017]);
  const middle = buildFinger(`${side}_middle`, thumbSign * 0.0095, -0.083, 0.0090, [0.041, 0.026, 0.018]);
  const ring = buildFinger(`${side}_ring`, thumbSign * -0.0095, -0.081, 0.0085, [0.037, 0.023, 0.017]);
  const pinky = buildFinger(`${side}_pinky`, thumbSign * -0.0285, -0.075, 0.0074, [0.029, 0.018, 0.014]);

  // Opposed 2-phalanx thumb placed strictly on medial thumbSign side!
  const thumbBase = new THREE.Group();
  thumbBase.name = `${side}_thumb_base`;
  thumbBase.position.set(thumbSign * 0.041, -0.003, -0.028);

  const thumbSeg1Geo = trackGeo(new THREE.CylinderGeometry(0.0098, 0.0112, 0.034, 10));
  thumbSeg1Geo.rotateX(-Math.PI * 0.5);
  thumbSeg1Geo.translate(0, 0, -0.017);
  thumbBase.add(new THREE.Mesh(thumbSeg1Geo, mats.glove));
  thumbBase.add(new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.011, 8, 8)), mats.glove));

  const thumbDist = new THREE.Group();
  thumbDist.name = `${side}_thumb_dist`;
  thumbDist.position.set(0, 0, -0.034);
  const thumbSeg2Geo = trackGeo(new THREE.CylinderGeometry(0.0078, 0.0094, 0.025, 10));
  thumbSeg2Geo.rotateX(-Math.PI * 0.5);
  thumbSeg2Geo.translate(0, 0, -0.0125);
  thumbDist.add(new THREE.Mesh(thumbSeg2Geo, mats.glove));
  const thumbTipCap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.008, 8, 8)), mats.glovePad);
  thumbTipCap.position.set(0, 0, -0.025);
  thumbDist.add(thumbTipCap);

  const thumbTipMarker = new THREE.Object3D();
  thumbTipMarker.position.set(0, 0, -0.028);
  thumbDist.add(thumbTipMarker);

  thumbBase.add(thumbDist);
  root.add(thumbBase);

  return {
    root,
    side,
    index,
    middle,
    ring,
    pinky,
    thumb: { base: thumbBase, distal: thumbDist },
    thumbTipMarker,
  };
}

function applyFingerCurl(f: ArticulatedFinger, c: FingerCurl): void {
  f.proximal.rotation.set(c.proximal, 0, c.splayZ);
  f.middle.rotation.set(c.middle, 0, 0);
  f.distal.rotation.set(c.distal, 0, 0);
}

function applyHandPose(hand: ArticulatedHand, pose: HandPose): void {
  const thumbSign = getThumbSideSign(hand.side);
  applyFingerCurl(hand.index, pose.index);
  applyFingerCurl(hand.middle, pose.middle);
  applyFingerCurl(hand.ring, pose.ring);
  applyFingerCurl(hand.pinky, pose.pinky);
  // Mirror thumb inward yaw naturally based on hand side!
  hand.thumb.base.rotation.set(
    pose.thumb.baseX,
    thumbSign * Math.abs(pose.thumb.baseY) * -1, // tilts forward/medially across palm!
    thumbSign * 0.36,
  );
  hand.thumb.distal.rotation.set(pose.thumb.distalX, 0, 0);
}

function buildArmRig(
  side: 'right' | 'left',
  mats: ReturnType<typeof createTacticalGloveMaterials>,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
): ArticulatedArm {
  // Upper arm sleeve (length ARM_UPPER_LEN = 0.28m along local +Y, ovalized tapered cylinder)
  const upperMesh = new THREE.Group();
  upperMesh.name = side === 'right' ? 'RightUpperArm' : 'LeftUpperArm';
  const upperGeo = trackGeo(new THREE.CylinderGeometry(0.044, 0.056, ARM_UPPER_LEN, 14));
  upperGeo.scale(0.92, 1.0, 1.12);
  upperGeo.translate(0, ARM_UPPER_LEN * 0.5, 0);
  upperMesh.add(new THREE.Mesh(upperGeo, mats.sleeve));

  // Forearm sleeve (length ARM_FORE_LEN = 0.26m along local +Y, tapers toward cuff!)
  const foreMesh = new THREE.Group();
  foreMesh.name = side === 'right' ? 'RightForeArm' : 'LeftForeArm';
  const foreGeo = trackGeo(new THREE.CylinderGeometry(0.033, 0.044, ARM_FORE_LEN - 0.018, 14));
  foreGeo.scale(0.94, 1.0, 1.08);
  foreGeo.translate(0, (ARM_FORE_LEN - 0.018) * 0.5, 0);
  foreMesh.add(new THREE.Mesh(foreGeo, mats.sleeve));

  // Rolled fabric cuff seam collar right before wrist glove!
  const cuffGeo = trackGeo(new THREE.CylinderGeometry(0.0355, 0.0375, 0.026, 14));
  cuffGeo.scale(0.95, 1.0, 1.10);
  const cuffMesh = new THREE.Mesh(cuffGeo, mats.cuff);
  cuffMesh.position.set(0, ARM_FORE_LEN - 0.026, 0);
  foreMesh.add(cuffMesh);

  // Subtle low-profile dark tactical wristwatch on LEFT wrist!
  if (side === 'left') {
    const watchGroup = new THREE.Group();
    watchGroup.name = 'TacticalWristwatch';
    const band = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.0345, 0.0345, 0.016, 14)),
      mats.glovePad,
    );
    band.scale.set(0.98, 1.0, 1.14);
    watchGroup.add(band);

    const caseBody = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.014, 0.028, 0.030)),
      mats.watchCase,
    );
    caseBody.position.set(-0.033, 0, 0);
    watchGroup.add(caseBody);

    const dial = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.004, 0.022, 0.024)),
      mats.watchDial,
    );
    dial.position.set(-0.039, 0, 0);
    watchGroup.add(dial);

    watchGroup.position.set(0, ARM_FORE_LEN - 0.044, 0);
    foreMesh.add(watchGroup);
  }

  // Scapular tail sleeve seamlessly bridging body shoulder to protracted IK shoulder
  const tailGeo = trackGeo(new THREE.CylinderGeometry(0.056, 0.062, 1.0, 12));
  tailGeo.scale(0.92, 1.0, 1.12);
  tailGeo.translate(0, 0.5, 0);
  const tailMesh = new THREE.Mesh(tailGeo, mats.sleeve);
  tailMesh.visible = false;

  // Sphere joint caps so zero floating gaps ever appear at shoulder / elbow / wrist
  const shoulderCap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.054, 12, 10)), mats.sleeve);
  const elbowCap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.044, 12, 10)), mats.sleeve);
  const wristCap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.031, 10, 8)), mats.glovePad);

  const hand = buildSculptedHand(side, mats, trackGeo);

  return { side, upperMesh, foreMesh, tailMesh, shoulderCap, elbowCap, wristCap, hand };
}

/**
 * Chapter 5 First-Person Arms, Hands, Dropped Magazines & Debug Gizmos Rig.
 * Mounted inside `ViewmodelRoot` attached directly to `PerspectiveCamera` at true 1:1 scale
 * so Chapter 2's DepthTexture near-field DoF blurs wrists/receiver optically!
 */
export class FirstPersonArmsRig {
  public readonly group = new THREE.Group();
  public readonly rightArm: ArticulatedArm;
  public readonly leftArm: ArticulatedArm;

  private readonly gizmoGroup = new THREE.Group();
  private readonly gizmoDots: Record<string, THREE.Mesh> = {};
  private readonly gizmoRightLine: THREE.Line;
  private readonly gizmoLeftLine: THREE.Line;
  private readonly gizmoRightLineGeo: THREE.BufferGeometry;
  private readonly gizmoLeftLineGeo: THREE.BufferGeometry;

  private readonly mats: ReturnType<typeof createTacticalGloveMaterials>;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly extraMats: THREE.Material[] = [];

  // Smoothly blended support-hand pose
  private currentSupportPose: HandPose = lerpHandPose(
    SUPPORT_HAND_POSES.GripHandguard,
    SUPPORT_HAND_POSES.GripHandguard,
    0,
  );
  private triggerReadyBlend = 0;

  // Fixed ring buffer of dropped empty magazines in cannon-es physics (MAX_DROPPED_MAGS = 8)
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;
  private readonly magMaterial: CANNON.Material;
  private readonly droppedMags: DroppedMagEntry[] = [];
  private droppedMagCursor = 0;
  private droppedMagCount = 0;

  // Last IK diagnostics (read by gizmos & unit verification)
  public lastRightIK: TwoBoneIKResult | null = null;
  public lastLeftIK: TwoBoneIKResult | null = null;

  constructor(
    scene: THREE.Scene,
    physics: PhysicsWorld,
    weaponRig: ArticulatedWeaponRig,
  ) {
    this.scene = scene;
    this.physics = physics;
    this.group.name = 'FPArmsGroup';

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geos.push(g);
      return g;
    };
    this.mats = createTacticalGloveMaterials();

    this.rightArm = buildArmRig('right', this.mats, trackGeo);
    this.leftArm = buildArmRig('left', this.mats, trackGeo);

    for (const arm of [this.rightArm, this.leftArm]) {
      this.group.add(arm.tailMesh);
      this.group.add(arm.upperMesh);
      this.group.add(arm.foreMesh);
      this.group.add(arm.shoulderCap);
      this.group.add(arm.elbowCap);
      this.group.add(arm.wristCap);
      this.group.add(arm.hand.root);
    }

    // Build IK & Socket Gizmos (hidden unless toggled in Tab Debug)
    this.gizmoGroup.name = 'IKSocketGizmos';
    this.gizmoGroup.visible = false;
    this.gizmoGroup.renderOrder = 998;
    const dotGeo = trackGeo(new THREE.SphereGeometry(0.011, 8, 6));
    const addDot = (name: string, color: number) => {
      const m = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
      this.extraMats.push(m);
      const mesh = new THREE.Mesh(dotGeo, m);
      mesh.renderOrder = 999;
      this.gizmoGroup.add(mesh);
      this.gizmoDots[name] = mesh;
    };
    addDot('rShoulder', 0x06b6d4);
    addDot('rElbow', 0xfacc15);
    addDot('rWrist', 0x22c55e);
    addDot('rThumb', 0xf472b6);
    addDot('lShoulder', 0x06b6d4);
    addDot('lElbow', 0xfacc15);
    addDot('lWrist', 0x22c55e);
    addDot('lThumb', 0xf472b6);
    addDot('sRightGrip', 0xf97316);
    addDot('sLeftHg', 0x84cc16);
    addDot('sLeftMag', 0x3b82f6);
    addDot('sCharging', 0xd946ef);
    addDot('sMuzzle', 0xef4444);
    addDot('sEject', 0xf59e0b);

    this.gizmoRightLineGeo = trackGeo(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]),
    );
    this.gizmoLeftLineGeo = trackGeo(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]),
    );
    const lineMatR = new THREE.LineBasicMaterial({ color: 0x0ea5e9, depthTest: false, transparent: true, opacity: 0.9 });
    const lineMatL = new THREE.LineBasicMaterial({ color: 0x22c55e, depthTest: false, transparent: true, opacity: 0.9 });
    this.extraMats.push(lineMatR, lineMatL);
    this.gizmoRightLine = new THREE.Line(this.gizmoRightLineGeo, lineMatR);
    this.gizmoLeftLine = new THREE.Line(this.gizmoLeftLineGeo, lineMatL);
    this.gizmoRightLine.renderOrder = 998;
    this.gizmoLeftLine.renderOrder = 998;
    this.gizmoGroup.add(this.gizmoRightLine, this.gizmoLeftLine);
    this.group.add(this.gizmoGroup);

    // Pre-allocate fixed ring buffer of MAX_DROPPED_MAGS = 8 physics magazines!
    this.magMaterial = new CANNON.Material('droppedMag');
    physics.world.addContactMaterial(
      new CANNON.ContactMaterial(physics.groundMaterial, this.magMaterial, {
        friction: 0.65,
        restitution: 0.22,
        contactEquationStiffness: 4e6,
        contactEquationRelaxation: 4,
      }),
    );

    const magBoxShape = new CANNON.Box(new CANNON.Vec3(0.022, 0.088, 0.032));
    for (let i = 0; i < MAX_DROPPED_MAGS; i++) {
      const body = new CANNON.Body({
        mass: 0.22, // 0.22 kg empty steel MP5 curved magazine
        material: this.magMaterial,
        shape: magBoxShape,
        collisionFilterGroup: GRP_CASING, // NEVER launches corpses or live targets!
        collisionFilterMask: GRP_FLOOR,
        linearDamping: 0.14,
        angularDamping: 0.35,
      });
      body.position.set(0, -100, 0);

      const mesh = weaponRig.createDroppedMagVisual();
      mesh.visible = false;
      scene.add(mesh);

      this.droppedMags.push({ active: false, body, mesh });
    }
  }

  public getDroppedMagCount(): number {
    return this.droppedMagCount;
  }

  public spawnDroppedMag(
    weaponRig: ArticulatedWeaponRig,
    cameraQuat: THREE.Quaternion,
    playerVel: THREE.Vector3,
  ): void {
    const idx = this.droppedMagCursor;
    this.droppedMagCursor = (this.droppedMagCursor + 1) % MAX_DROPPED_MAGS;
    const entry = this.droppedMags[idx];

    if (!entry.active) {
      this.physics.world.addBody(entry.body);
      this.physics.registerBodyAudio(entry.body, 'mag_floor');
      entry.active = true;
      this.droppedMagCount = Math.min(MAX_DROPPED_MAGS, this.droppedMagCount + 1);
    }
    this.physics.resetMagBounces(entry.body);

    // Compute exact WORLD position of the magazine visual center (not group origin!)
    weaponRig.magazineMesh.updateWorldMatrix(true, false);
    _vA.copy(weaponRig.magVisualCenterLocal).applyMatrix4(weaponRig.magazineMesh.matrixWorld);
    // dropMagGeo already bakes rotateY(-PI/2), so align to freeAimPivot (parent), not weaponRig.root!
    if (weaponRig.root.parent) {
      weaponRig.root.parent.getWorldQuaternion(_qA);
    } else {
      _qA.copy(cameraQuat);
    }

    const b = entry.body;
    b.wakeUp();
    b.position.set(_vA.x, Math.max(0.25, _vA.y), _vA.z);
    b.quaternion.set(_qA.x, _qA.y, _qA.z, _qA.w);

    // Crisp downward / slightly-forward drop so empty mag reads cleanly without whipping past left lens edge
    _vB.set(-0.14, -0.68, -0.22).applyQuaternion(cameraQuat);
    b.velocity.set(playerVel.x + _vB.x, playerVel.y + _vB.y, playerVel.z + _vB.z);
    b.angularVelocity.set(
      (Math.random() - 0.5) * 3.8,
      (Math.random() - 0.5) * 2.6,
      2.6 + Math.random() * 2.0,
    );

    entry.mesh.visible = true;
    entry.mesh.position.set(b.position.x, b.position.y, b.position.z);
    entry.mesh.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
  }

  public syncDroppedMags(): void {
    for (let i = 0; i < MAX_DROPPED_MAGS; i++) {
      const e = this.droppedMags[i];
      if (!e.active) continue;
      const b = e.body;
      if (b.position.y < 0.025) {
        b.position.y = 0.025;
        if (b.velocity.y < 0) b.velocity.y *= -0.18;
      }
      e.mesh.position.set(b.position.x, b.position.y, b.position.z);
      e.mesh.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    }
  }

  public clearDroppedMags(): void {
    for (let i = 0; i < MAX_DROPPED_MAGS; i++) {
      const e = this.droppedMags[i];
      if (e.active) {
        this.physics.unregisterBodyAudio(e.body);
        this.physics.world.removeBody(e.body);
        e.active = false;
      }
      e.body.position.set(0, -100, 0);
      e.mesh.visible = false;
    }
    this.droppedMagCount = 0;
    this.droppedMagCursor = 0;
  }

  /**
   * Converts a weapon socket position directly into `ViewmodelRoot` local space every frame
   * so hands NEVER slip off the weapon during bobbing, turning, recoil, or cant!
   */
  private socketToLocal(
    viewmodelRoot: THREE.Object3D,
    socket: THREE.Object3D,
    out: THREE.Vector3,
  ): Vec3 {
    socket.getWorldPosition(out);
    viewmodelRoot.worldToLocal(out);
    return { x: out.x, y: out.y, z: out.z };
  }

  private applyArmTransform(arm: ArticulatedArm, baseShoulder: Vec3, ik: TwoBoneIKResult): void {
    arm.shoulderCap.position.set(ik.shoulder.x, ik.shoulder.y, ik.shoulder.z);
    arm.elbowCap.position.set(ik.elbow.x, ik.elbow.y, ik.elbow.z);
    arm.wristCap.position.set(ik.wrist.x, ik.wrist.y, ik.wrist.z);

    arm.upperMesh.position.set(ik.shoulder.x, ik.shoulder.y, ik.shoulder.z);
    applyBasisToObject(arm.upperMesh, ik.upperBasis);

    arm.foreMesh.position.set(ik.elbow.x, ik.elbow.y, ik.elbow.z);
    applyBasisToObject(arm.foreMesh, ik.foreBasis);

    // Bridge sleeve smoothly back to off-screen base shoulder whenever scapular protraction engages!
    const distTail = Math.hypot(
      ik.shoulder.x - baseShoulder.x,
      ik.shoulder.y - baseShoulder.y,
      ik.shoulder.z - baseShoulder.z,
    );
    if (distTail > 0.004) {
      arm.tailMesh.visible = true;
      arm.tailMesh.position.set(baseShoulder.x, baseShoulder.y, baseShoulder.z);
      _vC.set(
        ik.shoulder.x - baseShoulder.x,
        ik.shoulder.y - baseShoulder.y,
        ik.shoulder.z - baseShoulder.z,
      ).normalize();
      arm.tailMesh.quaternion.setFromUnitVectors(_yAxis, _vC);
      arm.tailMesh.scale.set(1, distTail + 0.02, 1);
    } else {
      arm.tailMesh.visible = false;
    }
  }

  private lastLiftApplied = -1;

  public setGloveSleeveLift(liftRaw: number): void {
    const lift = Math.max(0.5, Math.min(2.0, Number.isFinite(liftRaw) ? liftRaw : 1.0));
    if (Math.abs(lift - this.lastLiftApplied) < 0.001) return;
    this.lastLiftApplied = lift;
    this.mats.sleeve.color.copy(GLOVE_BASE_COLORS.sleeve).multiplyScalar(lift);
    this.mats.cuff.color.copy(GLOVE_BASE_COLORS.cuff).multiplyScalar(lift);
    this.mats.glove.color.copy(GLOVE_BASE_COLORS.glove).multiplyScalar(lift);
    this.mats.glovePad.color.copy(GLOVE_BASE_COLORS.glovePad).multiplyScalar(lift);
    this.mats.watchCase.color.copy(GLOVE_BASE_COLORS.watchCase).multiplyScalar(lift);
    this.mats.watchDial.color.copy(GLOVE_BASE_COLORS.watchDial).multiplyScalar(lift);
  }

  public update(opts: {
    viewmodelRoot: THREE.Object3D;
    weaponRig: ArticulatedWeaponRig;
    weaponPivot: THREE.Object3D;
    dt: number;
    showArms: boolean;
    showGizmos: boolean;
    shoulderWidthScale: number;
    triggerReadyTarget: boolean;
    triggerPull: number;
    selectorThumbNudge: number; // 0..1 when toggling B fire selector
    leftSocketBlend: { targetSocket: 'handguard' | 'mag' | 'charging' | 'off_bottom'; weight: number };
    supportPose: SupportHandPoseId;
    wristJitterX: number;
    wristJitterY: number;
    adsFactor?: number;
    slapPhase?: 'none' | 'approach' | 'hover' | 'slap';
  }): void {
    this.group.visible = opts.showArms;
    this.gizmoGroup.visible = opts.showGizmos && opts.showArms;
    if (!opts.showArms) return;

    const dt = Math.min(0.05, Math.max(0.001, opts.dt));
    const vm = opts.viewmodelRoot;
    const wr = opts.weaponRig;

    // Ensure full weapon world matrices are fresh before converting sockets -> ViewmodelRoot local!
    vm.updateMatrixWorld(true);

    // 1. Read exact live socket positions in ViewmodelRoot space (ZERO-SLIP!)
    const sRightGrip = this.socketToLocal(vm, wr.sockets.rightGrip, _vA);
    const sLeftHg = this.socketToLocal(vm, wr.sockets.leftHandguard, _vA);
    const sLeftMag = this.socketToLocal(vm, wr.sockets.leftMag, _vA);
    const sCharging = this.socketToLocal(vm, wr.sockets.chargingHandle, _vA);

    // Subtle right/left weapon pivot quaternion in ViewmodelRoot space
    opts.weaponPivot.getWorldQuaternion(_qA);
    vm.getWorldQuaternion(_qB).invert().multiply(_qA);

    // 2. RIGHT HAND: zero-slip locked to RightGripSocket + trigger discipline!
    // Slightly offset wrist backward (+Z) and right (+X) relative to palm wrap center
    _vB.set(0.018, -0.022, 0.048).applyQuaternion(_qB);
    const rightWristTarget: Vec3 = {
      x: sRightGrip.x + _vB.x + opts.wristJitterX * 0.5,
      y: sRightGrip.y + _vB.y + opts.wristJitterY * 0.5,
      z: sRightGrip.z + _vB.z,
    };
    const adsBlend = Math.max(0, Math.min(1, opts.adsFactor ?? 0));
    // Gently pull shoulders aft during close-to-lens ADS so elbows never collapse or kink
    const shoulderZOffset = adsBlend * 0.07; // z: +0.16 -> +0.23 m
    const rShoulder: Vec3 = {
      x: RIGHT_SHOULDER_BASE.x * opts.shoulderWidthScale,
      y: RIGHT_SHOULDER_BASE.y,
      z: RIGHT_SHOULDER_BASE.z + shoulderZOffset,
    };
    const rIK = solveTwoBoneIK(
      rShoulder,
      rightWristTarget,
      RIGHT_ELBOW_POLE,
      ARM_UPPER_LEN,
      ARM_FORE_LEN,
      0.16,
    );
    this.lastRightIK = rIK;
    this.applyArmTransform(this.rightArm, rShoulder, rIK);

    // Right hand orientation: fingers forward (-Z), palm inward left (-X), thumb UP (+Y -> local -X)!
    _vA.set(0.0, 0.14, -0.99).applyQuaternion(_qB); // fingers forward
    _vB.set(-0.98, 0.14, 0.0).applyQuaternion(_qB); // palm faces inward left onto grip
    buildHandRotationQuat(_vA, _vB, _qHand);
    if (opts.selectorThumbNudge > 0.001) {
      // Subtle wrist roll as right thumb nudges FireSelectorMesh on B toggle!
      _qA.setFromAxisAngle(_vA.set(0, 0, -1).applyQuaternion(_qB), opts.selectorThumbNudge * 0.12);
      _qHand.premultiply(_qA);
    }
    this.rightArm.hand.root.position.set(rIK.wrist.x, rIK.wrist.y, rIK.wrist.z);
    this.rightArm.hand.root.quaternion.copy(_qHand);

    // Trigger discipline: smoothly blend right index finger between SAFE frame and TriggerMesh!
    const readyTgt = opts.triggerReadyTarget ? 1 : 0;
    this.triggerReadyBlend += (readyTgt - this.triggerReadyBlend) * (1 - Math.exp(-16 * dt));
    const rPose: HandPose = {
      index: computeRightIndexFinger(this.triggerReadyBlend, opts.triggerPull),
      middle: RIGHT_GRIP_BASE.middle,
      ring: RIGHT_GRIP_BASE.ring,
      pinky: RIGHT_GRIP_BASE.pinky,
      thumb: {
        baseX: RIGHT_GRIP_BASE.thumb.baseX - opts.selectorThumbNudge * 0.35,
        baseY: RIGHT_GRIP_BASE.thumb.baseY + opts.selectorThumbNudge * 0.32,
        distalX: RIGHT_GRIP_BASE.thumb.distalX - opts.selectorThumbNudge * 0.25,
      },
    };
    applyHandPose(this.rightArm.hand, rPose);

    // 3. LEFT HAND: exact zero-slip handguard locking OR curved Bezier clearance arc travel!
    const hgWristOffset = _vB.set(-0.044, -0.056, 0.040).applyQuaternion(_qB);
    const hgWrist: Vec3 = {
      x: sLeftHg.x + hgWristOffset.x,
      y: sLeftHg.y + hgWristOffset.y,
      z: sLeftHg.z + hgWristOffset.z,
    };

    let targetLeftWrist: Vec3 = hgWrist;
    let handFwdDir = _vA.set(0.68, 0.32, -0.66).applyQuaternion(_qB);
    let handPalmDir = _vC.set(0.54, 0.84, 0.04).applyQuaternion(_qB);

    const b = opts.leftSocketBlend;
    if (b.targetSocket === 'mag') {
      const magWristOffset = _vB.set(-0.056, -0.012, 0.044).applyQuaternion(_qB);
      const magWrist: Vec3 = {
        x: sLeftMag.x + magWristOffset.x,
        y: sLeftMag.y + magWristOffset.y,
        z: sLeftMag.z + magWristOffset.z,
      };
      // Outward-left downward clearance Bezier arc so hand NEVER clips straight through metal!
      const ctrl: Vec3 = {
        x: Math.min(hgWrist.x, magWrist.x) - 0.085,
        y: Math.min(hgWrist.y, magWrist.y) - 0.045,
        z: (hgWrist.z + magWrist.z) * 0.5 + 0.03,
      };
      targetLeftWrist = evalQuadBezier(hgWrist, ctrl, magWrist, b.weight);
      if (b.weight > 0.3) {
        handFwdDir = _vA.set(0.92, 0.10, -0.38).applyQuaternion(_qB);
        handPalmDir = _vC.set(0.96, 0.25, 0.12).applyQuaternion(_qB);
      }
    } else if (b.targetSocket === 'off_bottom') {
      targetLeftWrist = {
        x: sLeftMag.x - 0.085,
        y: -0.44,
        z: -0.22,
      };
      handFwdDir = _vA.set(0.85, 0.22, -0.45).applyQuaternion(_qB);
      handPalmDir = _vC.set(0.92, 0.35, 0.10).applyQuaternion(_qB);
    } else if (b.targetSocket === 'charging') {
      const slapPhase = opts.slapPhase ?? 'none';
      // Offset left open palm cleanly above handle during hover, then slam down & forward across ChargingHandleMesh!
      const ox = slapPhase === 'hover' ? -0.072 : slapPhase === 'slap' ? -0.048 : -0.058;
      const oy = slapPhase === 'hover' ? 0.048 : slapPhase === 'slap' ? -0.016 : 0.012;
      const oz = slapPhase === 'hover' ? 0.050 : slapPhase === 'slap' ? 0.018 : 0.046;
      const chWristOffset = _vB.set(ox, oy, oz).applyQuaternion(_qB);
      const chWrist: Vec3 = {
        x: sCharging.x + chWristOffset.x,
        y: sCharging.y + chWristOffset.y,
        z: sCharging.z + chWristOffset.z,
      };
      // Outward-left high arc around handguard & receiver to ChargingHandleSocket!
      const ctrl: Vec3 = {
        x: chWrist.x - 0.12,
        y: chWrist.y + 0.068,
        z: (hgWrist.z + chWrist.z) * 0.5 + 0.025,
      };
      targetLeftWrist = evalQuadBezier(hgWrist, ctrl, chWrist, b.weight);
      if (b.weight > 0.24) {
        handFwdDir = _vA.set(0.86, slapPhase === 'hover' ? -0.20 : -0.34, -0.38).applyQuaternion(_qB);
        handPalmDir = _vC.set(0.88, slapPhase === 'hover' ? -0.45 : -0.36, 0.14).applyQuaternion(_qB);
      }
    }

    targetLeftWrist.x += opts.wristJitterX;
    targetLeftWrist.y += opts.wristJitterY;

    const lShoulder: Vec3 = {
      x: LEFT_SHOULDER_BASE.x * opts.shoulderWidthScale,
      y: LEFT_SHOULDER_BASE.y,
      z: LEFT_SHOULDER_BASE.z + shoulderZOffset * 0.65,
    };
    const lIK = solveTwoBoneIK(
      lShoulder,
      targetLeftWrist,
      LEFT_ELBOW_POLE,
      ARM_UPPER_LEN,
      ARM_FORE_LEN,
      0.34, // smooth scapular protraction keeps handguard 100% locked with zero gap!
    );
    this.lastLeftIK = lIK;
    this.applyArmTransform(this.leftArm, lShoulder, lIK);

    buildHandRotationQuat(handFwdDir, handPalmDir, _qHand);
    this.leftArm.hand.root.position.set(lIK.wrist.x, lIK.wrist.y, lIK.wrist.z);
    this.leftArm.hand.root.quaternion.copy(_qHand);

    // Smoothly blend support-hand finger curls between presets
    const tgtPose = SUPPORT_HAND_POSES[opts.supportPose];
    this.currentSupportPose = lerpHandPose(this.currentSupportPose, tgtPose, 1 - Math.exp(-15 * dt));
    applyHandPose(this.leftArm.hand, this.currentSupportPose);

    // 4. Update IK & Socket Gizmos if toggled ON
    if (this.gizmoGroup.visible) {
      this.gizmoDots.rShoulder.position.set(rIK.shoulder.x, rIK.shoulder.y, rIK.shoulder.z);
      this.gizmoDots.rElbow.position.set(rIK.elbow.x, rIK.elbow.y, rIK.elbow.z);
      this.gizmoDots.rWrist.position.set(rIK.wrist.x, rIK.wrist.y, rIK.wrist.z);

      this.gizmoDots.lShoulder.position.set(lIK.shoulder.x, lIK.shoulder.y, lIK.shoulder.z);
      this.gizmoDots.lElbow.position.set(lIK.elbow.x, lIK.elbow.y, lIK.elbow.z);
      this.gizmoDots.lWrist.position.set(lIK.wrist.x, lIK.wrist.y, lIK.wrist.z);

      this.rightArm.hand.thumbTipMarker.getWorldPosition(_vA);
      vm.worldToLocal(_vA);
      this.gizmoDots.rThumb.position.copy(_vA);

      this.leftArm.hand.thumbTipMarker.getWorldPosition(_vA);
      vm.worldToLocal(_vA);
      this.gizmoDots.lThumb.position.copy(_vA);

      const sMuzzle = this.socketToLocal(vm, wr.sockets.muzzle, _vA);
      const sEject = this.socketToLocal(vm, wr.sockets.ejectionPort, _vA);
      this.gizmoDots.sRightGrip.position.set(sRightGrip.x, sRightGrip.y, sRightGrip.z);
      this.gizmoDots.sLeftHg.position.set(sLeftHg.x, sLeftHg.y, sLeftHg.z);
      this.gizmoDots.sLeftMag.position.set(sLeftMag.x, sLeftMag.y, sLeftMag.z);
      this.gizmoDots.sCharging.position.set(sCharging.x, sCharging.y, sCharging.z);
      this.gizmoDots.sMuzzle.position.set(sMuzzle.x, sMuzzle.y, sMuzzle.z);
      this.gizmoDots.sEject.position.set(sEject.x, sEject.y, sEject.z);

      const rPos = this.gizmoRightLineGeo.getAttribute('position') as THREE.BufferAttribute;
      rPos.setXYZ(0, rIK.shoulder.x, rIK.shoulder.y, rIK.shoulder.z);
      rPos.setXYZ(1, rIK.elbow.x, rIK.elbow.y, rIK.elbow.z);
      rPos.setXYZ(2, rIK.wrist.x, rIK.wrist.y, rIK.wrist.z);
      rPos.needsUpdate = true;

      const lPos = this.gizmoLeftLineGeo.getAttribute('position') as THREE.BufferAttribute;
      lPos.setXYZ(0, lIK.shoulder.x, lIK.shoulder.y, lIK.shoulder.z);
      lPos.setXYZ(1, lIK.elbow.x, lIK.elbow.y, lIK.elbow.z);
      lPos.setXYZ(2, lIK.wrist.x, lIK.wrist.y, lIK.wrist.z);
      lPos.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.clearDroppedMags();
    for (const e of this.droppedMags) {
      this.scene.remove(e.mesh);
    }
    this.geos.forEach((g) => g.dispose());
    this.mats.list.forEach((m) => m.dispose());
    this.extraMats.forEach((m) => m.dispose());
  }
}
