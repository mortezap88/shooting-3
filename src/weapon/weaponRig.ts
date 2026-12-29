import * as THREE from 'three';
import {
  PTR_REAR_ENDCAP_MAX_X,
  PTR_REAR_SIGHT_X,
  PTR_SIGHT_LINE_Y,
  PTR_STOCK_COLLAPSE_TRAVEL,
  buildPtr9ct,
  type Ptr9ctRig,
} from '../three/buildPtr9ct';
import type { RifleMaterials } from '../three/materials';
import { BOLT_MAX_STROKE } from '../three/firingPhysics';
import type { MagWitnessLevel } from './ch5RigLogic';

/** True 1:1 meter scale matching 0.65m PTR 9CT SBR (total length 6.67 * 0.098 ≈ 0.654m) */
export const CH5_WEAPON_SCALE = 0.098;

export interface WeaponRigSockets {
  muzzle: THREE.Object3D;
  ejectionPort: THREE.Object3D;
  sightLine: THREE.Object3D;
  rightGrip: THREE.Object3D;
  leftHandguard: THREE.Object3D;
  leftMag: THREE.Object3D;
  chargingHandle: THREE.Object3D;
  shoulderButt: THREE.Object3D;
}

export interface ArticulatedWeaponRig {
  root: THREE.Group;
  baseRig: Ptr9ctRig;
  magazineMesh: THREE.Group;
  magTopRoundMesh: THREE.Mesh;
  boltCarrierMesh: THREE.Group;
  chamberRoundMesh: THREE.Mesh;
  chargingHandleMesh: THREE.Group;
  triggerMesh: THREE.Group;
  fireSelectorMesh: THREE.Group;
  buttpadGroup: THREE.Group;
  rearCapProbe: THREE.Object3D;
  buttpadFrontProbe: THREE.Object3D;
  buttpadBackProbe: THREE.Object3D;
  sockets: WeaponRigSockets;
  magRestPos: THREE.Vector3;
  magVisualCenterLocal: THREE.Vector3; // relative to magGroup origin in rifle-local units
  boltBaseX: number;
  chargingHandleBaseX: number;
  chargingHandleBaseRotX: number;
  sightHeightMeters: number;
  sightZOffsetMeters: number;
  rearCapDistBehindSight: number;
  combatZeroAngleRad: number;
  setStockCollapse: (collapse: number) => void;
  setRearApertureWidth: (widthScale: number) => void;
  createDroppedMagVisual: () => THREE.Group;
  applyMechanicalState: (state: {
    boltStroke: number;
    chargingHandlePull: number;
    chargingHandleLockUp: number;
    triggerPull: number;
    selectorAngleZ: number;
    magOffsetX: number;
    magOffsetY: number;
    magOffsetZ: number;
    magVisible: boolean;
    magHasTopRound: boolean;
    magWitnessLevel?: MagWitnessLevel;
    chamberRoundVisible: boolean;
  }) => void;
  dispose: () => void;
}

/** Utility: curved magazine profile for cloned dropped physics magazines */
function buildCurvedMagProfile(innerR: number, outerR: number, aStart: number, aEnd: number): THREE.Shape {
  const s = new THREE.Shape();
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const a = aStart + ((aEnd - aStart) * i) / steps;
    const x = Math.cos(a) * outerR;
    const y = Math.sin(a) * outerR;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  for (let i = steps; i >= 0; i--) {
    const a = aStart + ((aEnd - aStart) * i) / steps;
    s.lineTo(Math.cos(a) * innerR, Math.sin(a) * innerR);
  }
  s.closePath();
  return s;
}

/** Single cached CanvasTexture for diegetic SEMI (white dot) / AUTO (red burst lines) receiver plate */
function buildSelectorPictogramTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Transparent decal plate so it blends cleanly onto receiver steel without box seam
  ctx.clearRect(0, 0, size, size);

  // Subtle recessed dark halo ring around selector arc
  const cx = size * 0.5;
  const cy = size * 0.5;
  ctx.strokeStyle = 'rgba(10, 12, 16, 0.72)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, 88, Math.PI * 0.62, Math.PI * 1.28);
  ctx.stroke();

  // SEMI — single crisp recessed white dot (pointing left-horizontal along lever throw ~ -0.06 rad)
  ctx.save();
  ctx.translate(cx - 90, cy + 4);
  ctx.fillStyle = '#0c0e12';
  ctx.beginPath();
  ctx.arc(0, 0, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f5f7fa';
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // AUTO — three crisp recessed red burst lines / rounds (aligned ~45° lower-left, lever throw ~ -0.785 rad)
  ctx.save();
  ctx.translate(cx - 64, cy + 68);
  ctx.rotate(-Math.PI * 0.25);
  ctx.fillStyle = '#0c0e12';
  ctx.beginPath();
  ctx.roundRect(-28, -28, 56, 56, 8);
  ctx.fill();
  ctx.fillStyle = '#e03131';
  for (let i = -1; i <= 1; i++) {
    const oy = i * 15;
    ctx.beginPath();
    ctx.roundRect(-20, oy - 4.5, 32, 9, 3);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(11, oy - 4.5);
    ctx.lineTo(22, oy);
    ctx.lineTo(11, oy + 4.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Chapter 5: Watertight, fully articulated HK/PTR 9CT SBR weapon rig.
 * Reuses the existing silhouette & procedural textures from `buildPtr9ct.ts` while:
 * 1) Sealing the rear receiver endcap & thickening CS1 stock struts/buttpad (zero hollow look)
 * 2) Building a solid dark enclosed chamber cavity behind the ejection port (zero white void on Press-Check!)
 * 3) Naming & exposing MagazineMesh (+ brass top round), BoltCarrierMesh (+ brass chamber round),
 *    ChargingHandleMesh (slotted cocking tube + rear lock notch), TriggerMesh, FireSelectorMesh
 * 4) Attaching all 8 standardized local Transform Sockets as single source of truth for Hands + Ch.6/7/8
 */
export function buildArticulatedWeaponRig(
  mats: RifleMaterials,
  isSoftwareGl: boolean,
): ArticulatedWeaponRig {
  const baseRig = buildPtr9ct(mats, isSoftwareGl);
  const extraGeos: THREE.BufferGeometry[] = [];
  const extraMats: THREE.Material[] = [];
  const extraTextures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    extraGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    extraMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    extraTextures.push(t);
    return t;
  };

  // Distinct matte chamber steel + copper bullet jacket materials (crisp matte vs semi-gloss)
  const chamberSteelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0b0c0e,
      metalness: 0.45,
      roughness: 0.88,
    }),
  );
  const copperJacketMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xc27741,
      metalness: 0.92,
      roughness: 0.24,
      clearcoat: 0.2,
      envMapIntensity: 1.4,
    }),
  );
  const parkerizedSolidMat = mats.receiverSteel;

  // Hide legacy built-in casings & smoke (replaced by unified SimPools)
  for (const c of baseRig.casings) c.visible = false;
  for (const s of baseRig.smokeMeshes) s.visible = false;
  baseRig.muzzleFlashGroup.visible = false;
  baseRig.muzzleLight.intensity = 0;

  const rp = baseRig.riflePivot;

  // ---------------------------------------------------------------------------
  // 1. WATERTIGHT CHAMBER ENCLOSURE & REAR RECEIVER ENDCAP SEAL
  //    (Guarantees zero white background void during extreme cant / Press-Check!)
  // ---------------------------------------------------------------------------
  const chamberGroup = new THREE.Group();
  chamberGroup.name = 'ChamberEnclosure';

  // Solid dark backing wall directly behind ejection port inside left receiver shell
  const backingWall = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.92, 0.34, 0.14)),
    chamberSteelMat,
  );
  backingWall.position.set(0.30, 0.155, -0.02);
  chamberGroup.add(backingWall);

  // Chamber top ceiling slab sealing between upper tube and top rail
  const chamberRoof = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.84, 0.08, 0.26)),
    chamberSteelMat,
  );
  chamberRoof.position.set(0.30, 0.285, -0.04);
  chamberGroup.add(chamberRoof);

  // Chamber bottom floor / feed tray above magazine well
  const chamberFloor = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.84, 0.09, 0.26)),
    chamberSteelMat,
  );
  chamberFloor.position.set(0.30, 0.015, -0.04);
  chamberGroup.add(chamberFloor);

  // Front trunnion barrel breech bulkhead closing front of port
  const chamberFront = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.16, 0.36, 0.30)),
    chamberSteelMat,
  );
  chamberFront.position.set(-0.08, 0.155, -0.02);
  chamberGroup.add(chamberFront);

  // Rear port bulkhead
  const chamberRear = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.16, 0.36, 0.30)),
    chamberSteelMat,
  );
  chamberRear.position.set(0.72, 0.155, -0.02);
  chamberGroup.add(chamberRear);

  // Solid domed rear receiver endcap plug closing upperTube completely!
  const rearDomeSeal = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.194, 0.194, 0.16, 24)),
    parkerizedSolidMat,
  );
  rearDomeSeal.rotation.z = Math.PI * 0.5;
  rearDomeSeal.position.set(1.06, 0.255, 0);
  chamberGroup.add(rearDomeSeal);

  // Solid backplate slab sealing rear end of receiver housing completely
  const rearBackPlate = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.14, 0.78, 0.42)),
    mats.anodizedAluminum,
  );
  rearBackPlate.position.set(1.12, -0.03, 0);
  chamberGroup.add(rearBackPlate);

  // Lower receiver solid inner spine closing gap behind trigger housing / magwell
  const magwellInnerFloor = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.58, 0.10, 0.32)),
    chamberSteelMat,
  );
  magwellInnerFloor.position.set(-0.50, -0.18, 0);
  chamberGroup.add(magwellInnerFloor);

  // Gleaming 9x19mm brass round seated in chamber (visible when bolt pulls back during Press-Check!)
  const chamberRoundMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.044, 0.046, 0.21, 12)),
    mats.brassCasing,
  );
  chamberRoundMesh.name = 'ChamberRoundMesh';
  chamberRoundMesh.rotation.z = Math.PI * 0.5;
  chamberRoundMesh.position.set(0.06, 0.155, -0.115);
  const chamberRim = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.048, 0.048, 0.018, 12)),
    mats.brassCasing,
  );
  chamberRim.position.set(0, -0.10, 0);
  chamberRoundMesh.add(chamberRim);
  const chamberTip = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.044, 10, 8)),
    copperJacketMat,
  );
  chamberTip.scale.set(1.0, 1.5, 1.0);
  chamberTip.position.set(0, 0.12, 0);
  chamberRoundMesh.add(chamberTip);
  chamberGroup.add(chamberRoundMesh);

  rp.add(chamberGroup);

  // Stock struts & sleek curved MP5A3-style buttpad are built directly inside `buildPtr9ct.ts`
  // with true drop-at-comb below the receiver spine (no oversized reinforcement brick!).

  // ---------------------------------------------------------------------------
  // 2. NAMED MOVING SUB-MESHES
  // ---------------------------------------------------------------------------
  const magazineMesh = baseRig.magGroup;
  magazineMesh.name = 'MagazineMesh';

  // Gleaming brass top cartridge tucked cleanly inside the magazine feed lips!
  const magTopRoundMesh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.048, 0.048, 0.22, 12)),
    mats.brassCasing,
  );
  magTopRoundMesh.name = 'MagTopRoundMesh';
  magTopRoundMesh.rotation.z = Math.PI * 0.5 - 0.05;
  magTopRoundMesh.position.set(-0.49, -0.34, 0);
  const magTopTip = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.046, 10, 8)),
    copperJacketMat,
  );
  magTopTip.scale.set(1.0, 1.6, 1.0);
  magTopTip.position.set(0, 0.13, 0);
  magTopRoundMesh.add(magTopTip);
  magazineMesh.add(magTopRoundMesh);

  // ---------------------------------------------------------------------------
  // 2b. DIEGETIC MAGAZINE WITNESS SLOT STRIP (Ch.17: real stacked brass tiers)
  //     Mounted along curved left flank (+Z) & rear spine (outer R = 3.125)
  //     so tilting the rifle via KeyM Mag Check reads exact round tier visually!
  // ---------------------------------------------------------------------------
  const magWitnessFrameMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x111317,
      metalness: 0.72,
      roughness: 0.56,
    }),
  );
  const magWitnessWindowMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x262420,
      metalness: 0.1,
      roughness: 0.18,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }),
  );
  const magWitnessRoundMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb5934c,
      metalness: 0.85,
      roughness: 0.30,
      emissive: 0x332408,
      emissiveIntensity: 0.32,
    }),
  );
  const magWitnessEmptyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a1c20,
      metalness: 0.3,
      roughness: 0.85,
    }),
  );
  const magWitnessPivotX = -3.38;
  const magWitnessPivotY = -0.34;
  const magWitnessSideR = 2.90;
  const magWitnessSpineR = 3.144; // cleanly outside beveled magCore (3.12 + 0.014 = 3.134)
  const magWitnessGroup = new THREE.Group();
  magWitnessGroup.name = 'MagWitnessStrip';
  const sideBarGeo = trackGeo(new THREE.BoxGeometry(0.19, 0.064, 0.016));
  const spineBarGeo = trackGeo(new THREE.BoxGeometry(0.024, 0.064, 0.14));
  const frameBackGeo = trackGeo(new THREE.BoxGeometry(0.25, 0.118, 0.012));
  const glassPaneGeo = trackGeo(new THREE.BoxGeometry(0.22, 0.106, 0.008));

  const sideRoundBars: THREE.Mesh[] = [];
  const spineRoundBars: THREE.Mesh[] = [];
  const WITNESS_BAR_COUNT = 8;
  for (let i = 0; i < WITNESS_BAR_COUNT; i++) {
    // Bottom (index 0 = low rounds) -> Top (index 7 = full 30 rounds), clear of heel decal at -0.535
    const u = i / (WITNESS_BAR_COUNT - 1);
    const angle = -0.46 + u * 0.36; // curved along magazine arc (-0.46 .. -0.10)
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // Left-flank dark recess slot segment (cleanly outside magRib max Z = +0.168)
    const slotBack = new THREE.Mesh(frameBackGeo, magWitnessFrameMat);
    slotBack.position.set(
      magWitnessPivotX + cosA * magWitnessSideR,
      magWitnessPivotY + sinA * magWitnessSideR,
      0.172,
    );
    slotBack.rotation.z = angle;
    magWitnessGroup.add(slotBack);

    // Left-flank brass stacked round indicator bar (switched brass vs dark cavity)
    const bar = new THREE.Mesh(sideBarGeo, magWitnessRoundMat);
    bar.position.set(
      magWitnessPivotX + cosA * magWitnessSideR,
      magWitnessPivotY + sinA * magWitnessSideR,
      0.181,
    );
    bar.rotation.z = angle;
    magWitnessGroup.add(bar);
    sideRoundBars.push(bar);

    // Thin smoked translucent window pane over brass bar
    const pane = new THREE.Mesh(glassPaneGeo, magWitnessWindowMat);
    pane.position.set(
      magWitnessPivotX + cosA * magWitnessSideR,
      magWitnessPivotY + sinA * magWitnessSideR,
      0.192,
    );
    pane.rotation.z = angle;
    magWitnessGroup.add(pane);

    // Curved rear-spine brass witness notch
    const sBar = new THREE.Mesh(spineBarGeo, magWitnessRoundMat);
    sBar.position.set(
      magWitnessPivotX + cosA * magWitnessSpineR,
      magWitnessPivotY + sinA * magWitnessSpineR,
      0.0,
    );
    sBar.rotation.z = angle;
    magWitnessGroup.add(sBar);
    spineRoundBars.push(sBar);
  }
  magazineMesh.add(magWitnessGroup);

  // Bolt carrier inside ejection port
  const boltCarrierMesh = baseRig.boltCarrier;
  boltCarrierMesh.name = 'BoltCarrierMesh';
  const boltBaseX = 0.0;

  // Trigger shoe
  const triggerMesh = baseRig.triggerShoe;
  triggerMesh.name = 'TriggerMesh';

  // Fire selector lever
  const fireSelectorMesh = baseRig.selectorLever;
  fireSelectorMesh.name = 'FireSelectorMesh';

  // Push thumb paddle slightly outward (+Z = 0.201) so pictogram plate sits cleanly behind lever
  if (fireSelectorMesh.children[1]) {
    fireSelectorMesh.children[1].position.z = 0.201;
  }

  // Diegetic recessed SEMI (white dot) / AUTO (red burst lines) pictogram plate on left flank
  const selectorTex = buildSelectorPictogramTexture();
  if (selectorTex) {
    trackTex(selectorTex);
    const selPlateMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: selectorTex,
        transparent: true,
        roughness: 0.65,
        metalness: 0.15,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    const selPlate = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(0.42, 0.42)),
      selPlateMat,
    );
    selPlate.name = 'FireSelectorPictogramPlate';
    selPlate.position.set(0.68, -0.46, 0.195);
    rp.add(selPlate);
  }

  // Separate named ChargingHandleMesh riding cleanly along cocking tube slot
  // Hide the static baked handle inside buildPtr9ct by replacing it cleanly!
  // We find the handleGroup inside riflePivot by checking children with a knob rotated on X.
  let legacyHandle: THREE.Object3D | null = null;
  for (const ch of rp.children) {
    if (
      ch instanceof THREE.Group &&
      Math.abs(ch.position.x - -1.96) < 0.05 &&
      Math.abs(ch.position.y - 0.30) < 0.05
    ) {
      legacyHandle = ch;
      break;
    }
  }
  if (legacyHandle) {
    legacyHandle.visible = false;
  }

  // Add rear angled HK lock notch decal on left side of cocking tube (+Z)
  const rearLockNotch = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.15, 0.068, 0.032)),
    mats.darkRecess,
  );
  rearLockNotch.position.set(-1.30, 0.355, 0.106);
  rearLockNotch.rotation.z = 0.68;
  rp.add(rearLockNotch);

  // Articulated ChargingHandleMesh (rides in slot, locks rearward & rotated UP when ammo === 0!)
  const chargingHandleMesh = new THREE.Group();
  chargingHandleMesh.name = 'ChargingHandleMesh';
  const chargingHandleBaseX = -1.96;
  const chargingHandleBaseRotX = -0.32;
  chargingHandleMesh.position.set(chargingHandleBaseX, 0.30, 0.105);
  chargingHandleMesh.rotation.x = chargingHandleBaseRotX;

  const handleStem = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.034, 0.038, 0.19, 14)),
    mats.stockStrutSteel,
  );
  handleStem.rotation.x = Math.PI * 0.5;
  handleStem.position.z = 0.095;
  chargingHandleMesh.add(handleStem);

  const knobGeo = trackGeo(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.072, 0.0),
        new THREE.Vector2(0.088, 0.020),
        new THREE.Vector2(0.088, 0.135),
        new THREE.Vector2(0.068, 0.165),
        new THREE.Vector2(0.0, 0.17),
      ],
      18,
    ),
  );
  const handleKnob = new THREE.Mesh(knobGeo, mats.chargingKnob);
  handleKnob.rotation.x = Math.PI * 0.5;
  handleKnob.position.z = 0.16;
  chargingHandleMesh.add(handleKnob);

  rp.add(chargingHandleMesh);


  // ---------------------------------------------------------------------------
  // 3. STANDARDIZED LOCAL TRANSFORM SOCKETS (Single Source of Truth!)
  // ---------------------------------------------------------------------------
  const makeSocket = (name: string, x: number, y: number, z: number, parent: THREE.Object3D = baseRig.root) => {
    const s = new THREE.Object3D();
    s.name = name;
    s.position.set(x, y, z);
    parent.add(s);
    return s;
  };

  const sockets: WeaponRigSockets = {
    muzzle: makeSocket('MuzzleSocket', -3.34, 0.0, 0.0),
    ejectionPort: makeSocket('EjectionPortSocket', 0.28, 0.16, -0.22),
    sightLine: makeSocket('SightLineSocket', PTR_REAR_SIGHT_X, PTR_SIGHT_LINE_Y, 0.0),
    rightGrip: makeSocket('RightGripSocket', 1.02, -0.96, 0.02),
    leftHandguard: makeSocket('LeftHandguardSocket', -1.26, -0.20, 0.14),
    leftMag: makeSocket('LeftMagSocket', -0.62, -1.26, 0.08, magazineMesh),
    chargingHandle: makeSocket('ChargingHandleSocket', 0.0, 0.02, 0.25, chargingHandleMesh),
    shoulderButt: makeSocket('ShoulderButtSocket', 3.26, -0.45, 0.0, baseRig.stockSlide),
  };

  // Measure actual geometry bounds for dynamic ADS alignment, recoil clamp & buttpad clearance
  baseRig.rearCapGroup.updateMatrixWorld(true);
  const rearCapBox = new THREE.Box3().setFromObject(baseRig.rearCapGroup);
  const rearCapMaxX = Number.isFinite(rearCapBox.max.x) ? rearCapBox.max.x : PTR_REAR_ENDCAP_MAX_X;
  const rearCapDistBehindSight = Math.max(0.02, (rearCapMaxX - PTR_REAR_SIGHT_X) * CH5_WEAPON_SCALE);

  baseRig.buttpadGroup.updateMatrixWorld(true);
  const buttpadBox = new THREE.Box3().setFromObject(baseRig.buttpadGroup);
  const buttpadFrontX = Number.isFinite(buttpadBox.min.x) ? buttpadBox.min.x : 3.04;
  const buttpadBackX = Number.isFinite(buttpadBox.max.x) ? buttpadBox.max.x : 3.31;

  const rearCapProbe = makeSocket('RearCapProbe', rearCapMaxX, 0.20, 0.0, baseRig.root);
  const buttpadFrontProbe = makeSocket('ButtpadFrontProbe', buttpadFrontX, -0.45, 0.0, baseRig.stockSlide);
  const buttpadBackProbe = makeSocket('ButtpadBackProbe', buttpadBackX, -0.45, 0.0, baseRig.stockSlide);

  const sightHeightMeters = PTR_SIGHT_LINE_Y * CH5_WEAPON_SCALE;
  const sightZOffsetMeters = PTR_REAR_SIGHT_X * CH5_WEAPON_SCALE;
  // Authentic ~20 m combat zero angle (subtle upward bore tilt so rounds hit straight on front post tip!)
  const combatZeroAngleRad = Math.atan2(sightHeightMeters, 20.0);

  // Align socket local -Z strictly forward along rifle-local -X (barrel downrange axis!)
  // so `new THREE.Vector3(0, 0, -1).applyQuaternion(socket.getWorldQuaternion(q))` is exact.
  sockets.muzzle.rotation.order = 'YXZ';
  sockets.muzzle.rotation.set(combatZeroAngleRad, Math.PI * 0.5, 0);
  sockets.sightLine.rotation.order = 'YXZ';
  sockets.sightLine.rotation.y = Math.PI * 0.5;

  const setStockCollapse = (collapse: number) => {
    const c = Math.max(0, Math.min(1, Number.isFinite(collapse) ? collapse : 0));
    baseRig.stockSlide.position.x = -c * PTR_STOCK_COLLAPSE_TRAVEL;
  };

  // Orient root so barrel (-X local) points straight down ViewmodelRoot -Z!
  baseRig.root.scale.setScalar(CH5_WEAPON_SCALE);
  baseRig.root.rotation.y = -Math.PI * 0.5;

  const magRestPos = magazineMesh.position.clone();
  const magVisualCenterLocal = new THREE.Vector3(-0.62, -1.22, 0.0);

  // Reusable visual factory for dropped empty magazines in cannon-es physics!
  const dropMagProfile = buildCurvedMagProfile(2.68, 3.12, -0.02, -0.60);
  const dropMagGeo = trackGeo(
    new THREE.ExtrudeGeometry(dropMagProfile, {
      depth: 0.255,
      bevelEnabled: true,
      bevelThickness: 0.020,
      bevelSize: 0.012,
      bevelSegments: 2,
    }),
  );
  // Center geometry around (0,0,0) in true meter scale for accurate physics tumbling CoM!
  dropMagGeo.translate(-3.38 - magVisualCenterLocal.x, -0.34 - magVisualCenterLocal.y, -0.1275);
  dropMagGeo.scale(CH5_WEAPON_SCALE, CH5_WEAPON_SCALE, CH5_WEAPON_SCALE);
  dropMagGeo.rotateY(-Math.PI * 0.5);

  const dropBaseGeo = trackGeo(
    new THREE.BoxGeometry(0.325 * CH5_WEAPON_SCALE, 0.072 * CH5_WEAPON_SCALE, 0.49 * CH5_WEAPON_SCALE),
  );
  const dropFeedLipGeo = trackGeo(
    new THREE.BoxGeometry(0.20 * CH5_WEAPON_SCALE, 0.055 * CH5_WEAPON_SCALE, 0.38 * CH5_WEAPON_SCALE),
  );

  const createDroppedMagVisual = (): THREE.Group => {
    const grp = new THREE.Group();
    grp.name = 'DroppedMagVisual';
    const body = new THREE.Mesh(dropMagGeo, mats.magSteel);
    body.castShadow = !isSoftwareGl;
    body.receiveShadow = !isSoftwareGl;
    grp.add(body);

    const bpR = 2.90;
    const bpLocalX = -3.38 + Math.cos(-0.60) * bpR - magVisualCenterLocal.x;
    const bpLocalY = -0.34 + Math.sin(-0.60) * bpR - magVisualCenterLocal.y;
    const plate = new THREE.Mesh(dropBaseGeo, mats.receiverSteel);
    // Position baseplate cleanly at bottom end of centered curved mag (rotateY(-pi/2) maps rifle +X -> +Z)
    plate.position.set(0, bpLocalY * CH5_WEAPON_SCALE, bpLocalX * CH5_WEAPON_SCALE);
    plate.rotation.x = 0.60;
    grp.add(plate);

    // Dark hollow feed-lip cavity at top (explicitly NO brass top round on empty dropped mag!)
    const topLocalX = -3.38 + Math.cos(-0.02) * bpR - magVisualCenterLocal.x;
    const topLocalY = -0.34 + Math.sin(-0.02) * bpR - magVisualCenterLocal.y;
    const hollowTop = new THREE.Mesh(dropFeedLipGeo, mats.darkRecess);
    hollowTop.position.set(0, topLocalY * CH5_WEAPON_SCALE, topLocalX * CH5_WEAPON_SCALE);
    hollowTop.rotation.x = 0.02;
    grp.add(hollowTop);
    return grp;
  };

  return {
    root: baseRig.root,
    baseRig,
    magazineMesh,
    magTopRoundMesh,
    boltCarrierMesh,
    chamberRoundMesh,
    chargingHandleMesh,
    triggerMesh,
    fireSelectorMesh,
    buttpadGroup: baseRig.buttpadGroup,
    rearCapProbe,
    buttpadFrontProbe,
    buttpadBackProbe,
    sockets,
    magRestPos,
    magVisualCenterLocal,
    boltBaseX,
    chargingHandleBaseX,
    chargingHandleBaseRotX,
    sightHeightMeters,
    sightZOffsetMeters,
    rearCapDistBehindSight,
    combatZeroAngleRad,
    setStockCollapse,
    setRearApertureWidth: baseRig.setRearApertureWidth,
    createDroppedMagVisual,
    applyMechanicalState: (s) => {
      boltCarrierMesh.position.x = boltBaseX + s.boltStroke * BOLT_MAX_STROKE;
      // Charging handle rides back along slot (-1.96 -> -1.30) and rotates UP into angled lock notch when empty!
      chargingHandleMesh.position.x = chargingHandleBaseX + s.chargingHandlePull * 0.66;
      chargingHandleMesh.rotation.x = chargingHandleBaseRotX - s.chargingHandleLockUp * 0.72;
      triggerMesh.rotation.z = s.triggerPull * 0.28;
      fireSelectorMesh.rotation.z = s.selectorAngleZ;
      magazineMesh.visible = s.magVisible;
      magazineMesh.position.set(
        magRestPos.x + s.magOffsetX,
        magRestPos.y + s.magOffsetY,
        magRestPos.z + s.magOffsetZ,
      );
      magTopRoundMesh.visible = s.magVisible && s.magHasTopRound;
      chamberRoundMesh.visible = s.chamberRoundVisible;

      // Update diegetic magazine witness strip brass levels (0..4 -> 0, 2, 4, 6, 8 lit rounds)
      const tier = s.magWitnessLevel ?? (s.magHasTopRound ? 4 : 0);
      const litBars = tier * 2;
      for (let i = 0; i < sideRoundBars.length; i++) {
        const m = i < litBars ? magWitnessRoundMat : magWitnessEmptyMat;
        if (sideRoundBars[i].material !== m) sideRoundBars[i].material = m;
        if (spineRoundBars[i].material !== m) spineRoundBars[i].material = m;
      }
    },
    dispose: () => {
      baseRig.dispose();
      extraGeos.forEach((g) => g.dispose());
      extraMats.forEach((m) => m.dispose());
      extraTextures.forEach((t) => t.dispose());
    },
  };
}
