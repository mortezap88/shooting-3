import * as THREE from 'three';
import type { RifleMaterials } from './materials';
import { MAX_CASINGS, MAX_SMOKE, MUZZLE_ORIGIN } from './firingPhysics';

export const PTR_REAR_SIGHT_X = 0.87;
export const PTR_FRONT_SIGHT_X = -2.67;
export const PTR_SIGHT_LINE_Y = 0.740;
export const PTR_REAR_APERTURE_BASE_INNER_R = 0.068;
export const PTR_REAR_APERTURE_WALL = 0.034;
export const PTR_REAR_ENDCAP_MAX_X = 1.38;
export const PTR_STOCK_COLLAPSE_TRAVEL = 1.48;

export interface Ptr9ctRig {
  root: THREE.Group;
  riflePivot: THREE.Group;
  boltCarrier: THREE.Group;
  triggerShoe: THREE.Group;
  selectorLever: THREE.Group;
  magGroup: THREE.Group;
  stockSlide: THREE.Group;
  buttpadGroup: THREE.Group;
  rearCapGroup: THREE.Group;
  rearApertureGroup: THREE.Group;
  muzzleFlashGroup: THREE.Group;
  muzzleFlashMats: THREE.MeshBasicMaterial[];
  muzzleLight: THREE.PointLight;
  casings: THREE.Mesh[];
  smokeMeshes: THREE.Mesh[];
  smokeMats: THREE.MeshBasicMaterial[];
  setRearApertureWidth: (widthScale: number) => void;
  dispose: () => void;
}

/** Utility: create rounded rectangle THREE.Shape or Path */
function roundedRectPath<T extends THREE.Path>(
  target: T,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): T {
  const rad = Math.min(r, Math.abs(w) * 0.45, Math.abs(h) * 0.45);
  target.moveTo(x + rad, y);
  target.lineTo(x + w - rad, y);
  target.quadraticCurveTo(x + w, y, x + w, y + rad);
  target.lineTo(x + w, y + h - rad);
  target.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  target.lineTo(x + rad, y + h);
  target.quadraticCurveTo(x, y + h, x, y + h - rad);
  target.lineTo(x, y + rad);
  target.quadraticCurveTo(x, y, x + rad, y);
  return target;
}

/** Utility: angled parallelogram vent hole for signature PTR HG3M diagonal rear vents */
function angledSlotPath(cx: number, cy: number, w: number, h: number, skew: number): THREE.Path {
  const p = new THREE.Path();
  const hw = w * 0.5;
  const hh = h * 0.5;
  p.moveTo(cx - hw - skew, cy - hh);
  p.lineTo(cx + hw - skew, cy - hh);
  p.lineTo(cx + hw + skew, cy + hh);
  p.lineTo(cx - hw + skew, cy + hh);
  p.closePath();
  return p;
}

export function buildPtr9ct(mats: RifleMaterials, isSoftwareGl: boolean): Ptr9ctRig {
  const geometries: THREE.BufferGeometry[] = [];
  const extraMats: THREE.Material[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const makeMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    castShadow = true,
    receiveShadow = true,
  ): THREE.Mesh => {
    track(geo);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = !isSoftwareGl && castShadow;
    m.receiveShadow = !isSoftwareGl && receiveShadow;
    return m;
  };

  const root = new THREE.Group();
  const riflePivot = new THREE.Group();
  root.add(riflePivot);

  // =========================================================================
  // 1. BARREL, 3-LUG SUPPRESSOR MOUNT & 1/2x28 THREAD PROTECTOR
  // =========================================================================
  const barrelGroup = new THREE.Group();
  // Main nitride barrel running from front trunnion (-0.82) to muzzle (-3.15)
  const mainBarrel = makeMesh(
    new THREE.CylinderGeometry(0.072, 0.078, 2.34, 24),
    mats.nitrideSteel,
  );
  mainBarrel.rotation.z = Math.PI * 0.5;
  mainBarrel.position.set(-1.98, 0, 0);
  barrelGroup.add(mainBarrel);

  // Barrel shoulder collar ahead of front sight tower
  const barrelStep = makeMesh(
    new THREE.CylinderGeometry(0.088, 0.088, 0.16, 20),
    mats.nitrideSteel,
  );
  barrelStep.rotation.z = Math.PI * 0.5;
  barrelStep.position.set(-2.86, 0, 0);
  barrelGroup.add(barrelStep);

  // 3-Lug suppressor mount base ring
  const triLugRing = makeMesh(
    new THREE.CylinderGeometry(0.095, 0.095, 0.19, 24),
    mats.nitrideSteel,
  );
  triLugRing.rotation.z = Math.PI * 0.5;
  triLugRing.position.set(-3.04, 0, 0);
  barrelGroup.add(triLugRing);

  // 3 Radial machined locking lugs at 120° intervals
  const lugGeo = new THREE.BoxGeometry(0.11, 0.048, 0.056);
  track(lugGeo);
  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI * 2) / 3 + Math.PI * 0.5;
    const lug = new THREE.Mesh(lugGeo, mats.nitrideSteel);
    lug.position.set(-3.055, Math.sin(angle) * 0.098, Math.cos(angle) * 0.098);
    lug.rotation.x = -angle;
    lug.castShadow = !isSoftwareGl;
    barrelGroup.add(lug);
  }

  // 1/2x28 knurled/chamfered thread protector cap
  const threadCapPoints = [
    new THREE.Vector2(0.042, 0.0),
    new THREE.Vector2(0.072, 0.0),
    new THREE.Vector2(0.090, 0.015),
    new THREE.Vector2(0.090, 0.172),
    new THREE.Vector2(0.076, 0.188),
    new THREE.Vector2(0.046, 0.188),
  ];
  const threadCap = makeMesh(new THREE.LatheGeometry(threadCapPoints, 24), mats.stockStrutSteel);
  threadCap.rotation.z = Math.PI * 0.5;
  threadCap.position.set(-3.135, 0, 0);
  barrelGroup.add(threadCap);

  // Subtle knurl bands on thread protector
  const knurlGeo = new THREE.CylinderGeometry(0.0915, 0.0915, 0.014, 16);
  track(knurlGeo);
  for (let i = 0; i < 5; i++) {
    const ring = new THREE.Mesh(knurlGeo, mats.nitrideSteel);
    ring.rotation.z = Math.PI * 0.5;
    ring.position.set(-3.185 - i * 0.025, 0, 0);
    barrelGroup.add(ring);
  }

  // Deep dark bore aperture
  const boreHole = makeMesh(
    new THREE.CylinderGeometry(0.044, 0.044, 0.12, 16),
    mats.darkRecess,
    false,
    false,
  );
  boreHole.rotation.z = Math.PI * 0.5;
  boreHole.position.set(-3.268, 0, 0);
  barrelGroup.add(boreHole);

  riflePivot.add(barrelGroup);

  // =========================================================================
  // 2. FRONT SIGHT TOWER / TRIPLE FRAME & HOODED POST
  // =========================================================================
  const fstGroup = new THREE.Group();
  fstGroup.position.set(-2.67, 0, 0);

  // Side silhouette spine of triple frame connecting bottom sling lug -> barrel -> cocking tube
  const fstSpineShape = new THREE.Shape();
  fstSpineShape.moveTo(-0.085, -0.17);
  fstSpineShape.lineTo(0.085, -0.17);
  fstSpineShape.lineTo(0.095, 0.06);
  fstSpineShape.lineTo(0.115, 0.24);
  fstSpineShape.lineTo(0.105, 0.42);
  fstSpineShape.lineTo(-0.075, 0.42);
  fstSpineShape.lineTo(-0.092, 0.24);
  fstSpineShape.lineTo(-0.095, 0.02);
  fstSpineShape.closePath();
  const fstSpine = makeMesh(
    new THREE.ExtrudeGeometry(fstSpineShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.016,
      bevelSegments: 2,
    }),
    mats.nitrideSteel,
  );
  fstSpine.position.z = -0.08;
  fstGroup.add(fstSpine);

  // Lower cylindrical barrel collar
  const fstBarrelRing = makeMesh(
    new THREE.CylinderGeometry(0.118, 0.118, 0.22, 22),
    mats.receiverSteel,
  );
  fstBarrelRing.rotation.z = Math.PI * 0.5;
  fstBarrelRing.position.set(0.0, 0.0, 0);
  fstGroup.add(fstBarrelRing);

  // Upper cocking tube cap housing & front cap plug
  const fstUpperRing = makeMesh(
    new THREE.CylinderGeometry(0.128, 0.128, 0.24, 22),
    mats.receiverSteel,
  );
  fstUpperRing.rotation.z = Math.PI * 0.5;
  fstUpperRing.position.set(0.01, 0.295, 0);
  fstGroup.add(fstUpperRing);

  // Recessed circular sling / bayonet cap on front face
  const capPlug = makeMesh(
    new THREE.CylinderGeometry(0.078, 0.084, 0.05, 18),
    mats.anodizedAluminum,
  );
  capPlug.rotation.z = Math.PI * 0.5;
  capPlug.position.set(-0.118, 0.295, 0);
  fstGroup.add(capPlug);

  // Lower sling loop eyelet (left & right pin boss)
  const slingRing = makeMesh(
    new THREE.CylinderGeometry(0.058, 0.058, 0.23, 14),
    mats.stockStrutSteel,
  );
  slingRing.rotation.x = Math.PI * 0.5;
  slingRing.position.set(0.0, -0.105, 0);
  fstGroup.add(slingRing);

  const slingPinHole = makeMesh(
    new THREE.CylinderGeometry(0.032, 0.032, 0.24, 12),
    mats.darkRecess,
    false,
    false,
  );
  slingPinHole.rotation.x = Math.PI * 0.5;
  slingPinHole.position.set(0.0, -0.105, 0);
  fstGroup.add(slingPinHole);

  // Protective hooded front sight ring (slim circular hood centered on elevated CQB sightline y=0.740)
  const hoodOuter = new THREE.Shape();
  hoodOuter.absarc(0, PTR_SIGHT_LINE_Y, 0.156, 0, Math.PI * 2, false);

  const hoodHole = new THREE.Path();
  hoodHole.absarc(0, PTR_SIGHT_LINE_Y, 0.128, 0, Math.PI * 2, true);
  hoodOuter.holes.push(hoodHole);

  const hoodMesh = makeMesh(
    new THREE.ExtrudeGeometry(hoodOuter, {
      depth: 0.128,
      bevelEnabled: true,
      bevelThickness: 0.009,
      bevelSize: 0.007,
      bevelSegments: 2,
      curveSegments: 32,
    }),
    mats.receiverSteel,
  );
  hoodMesh.rotation.y = Math.PI * 0.5;
  hoodMesh.position.set(-0.064, 0, 0);
  fstGroup.add(hoodMesh);

  // Slim vertical sight tower riser bridging hood bottom cleanly to upper cocking ring
  const hoodStem = makeMesh(new THREE.BoxGeometry(0.118, 0.195, 0.124), mats.receiverSteel);
  hoodStem.position.set(0, 0.502, 0);
  fstGroup.add(hoodStem);

  // Front sight base pedestal & sharp slender vertical post blade (flat top dead-center at y=PTR_SIGHT_LINE_Y)
  const postBase = makeMesh(new THREE.BoxGeometry(0.072, 0.056, 0.086), mats.nitrideSteel);
  postBase.position.set(0, 0.612, 0);
  fstGroup.add(postBase);

  const sightPost = makeMesh(new THREE.BoxGeometry(0.020, 0.112, 0.016), mats.nitrideSteel);
  sightPost.position.set(0, PTR_SIGHT_LINE_Y - 0.056, 0);
  fstGroup.add(sightPost);

  // Understated tiny muted off-white paint dot on shooter-facing (+X) tip of front post (no neon glow)
  const frontDotMat = new THREE.MeshStandardMaterial({
    color: 0xdcd9cf,
    roughness: 0.78,
    metalness: 0.02,
  });
  extraMats.push(frontDotMat);
  const postDot = makeMesh(
    new THREE.CylinderGeometry(0.0058, 0.0058, 0.005, 10),
    frontDotMat,
    false,
    false,
  );
  postDot.rotation.z = Math.PI * 0.5;
  postDot.position.set(0.0115, PTR_SIGHT_LINE_Y - 0.013, 0);
  fstGroup.add(postDot);

  riflePivot.add(fstGroup);

  // =========================================================================
  // 3. COCKING TUBE & LEFT-SIDE CHARGING HANDLE
  // =========================================================================
  const cockingTube = makeMesh(
    new THREE.CylinderGeometry(0.114, 0.118, 1.88, 22),
    mats.receiverSteel,
  );
  cockingTube.rotation.z = Math.PI * 0.5;
  cockingTube.position.set(-1.68, 0.295, 0);
  riflePivot.add(cockingTube);

  // Recessed charging slot groove along left (+Z) flank of cocking tube
  const cockingSlot = makeMesh(
    new THREE.BoxGeometry(1.42, 0.056, 0.025),
    mats.darkRecess,
    false,
    false,
  );
  cockingSlot.position.set(-1.66, 0.305, 0.106);
  riflePivot.add(cockingSlot);

  // Angled HK lock notch near front of cocking tube
  const lockNotch = makeMesh(
    new THREE.BoxGeometry(0.13, 0.058, 0.028),
    mats.darkRecess,
    false,
    false,
  );
  lockNotch.position.set(-2.31, 0.34, 0.105);
  lockNotch.rotation.z = 0.72;
  riflePivot.add(lockNotch);

  // Charging handle stem & rounded knurled knob protruding from left (+Z) side
  const handleGroup = new THREE.Group();
  handleGroup.position.set(-1.96, 0.30, 0.105);
  handleGroup.rotation.x = -0.35; // slight upward angle matching photo

  const handleStem = makeMesh(
    new THREE.CylinderGeometry(0.032, 0.036, 0.17, 14),
    mats.stockStrutSteel,
  );
  handleStem.rotation.x = Math.PI * 0.5;
  handleStem.position.z = 0.085;
  handleGroup.add(handleStem);

  const knobPoints = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.068, 0.0),
    new THREE.Vector2(0.082, 0.018),
    new THREE.Vector2(0.082, 0.13),
    new THREE.Vector2(0.064, 0.155),
    new THREE.Vector2(0.0, 0.16),
  ];
  const handleKnob = makeMesh(new THREE.LatheGeometry(knobPoints, 18), mats.chargingKnob);
  handleKnob.rotation.x = Math.PI * 0.5;
  handleKnob.position.z = 0.15;
  handleGroup.add(handleKnob);

  riflePivot.add(handleGroup);

  // =========================================================================
  // 4. PTR HG3M ANODIZED ALUMINUM M-LOK HANDGUARD (REAL CUT-THROUGH SLOTS!)
  // =========================================================================
  const hgGroup = new THREE.Group();

  // Side plate profile (extruded with genuine holes for M-LOK + diagonal gill vents!)
  const buildHandguardSidePlate = (zCenter: number) => {
    const s = new THREE.Shape();
    s.moveTo(-2.57, -0.235);
    s.lineTo(-0.82, -0.235);
    s.lineTo(-0.82, 0.215);
    s.lineTo(-0.98, 0.215);
    s.lineTo(-1.08, 0.165);
    s.lineTo(-2.46, 0.165);
    s.lineTo(-2.57, 0.125);
    s.closePath();

    // 2 signature elongated upper M-LOK slots
    s.holes.push(roundedRectPath(new THREE.Path(), -2.42, -0.025, 0.36, 0.11, 0.024));
    s.holes.push(roundedRectPath(new THREE.Path(), -1.96, -0.025, 0.36, 0.11, 0.024));

    // 2 signature PTR HG3M rear diagonal cooling gills
    s.holes.push(angledSlotPath(-1.46, 0.032, 0.068, 0.125, -0.028));
    s.holes.push(angledSlotPath(-1.31, 0.032, 0.068, 0.125, -0.028));

    // Bottom row of 8 crisp angled cooling slots along lower skirt
    for (let i = 0; i < 8; i++) {
      const cx = -2.35 + i * 0.155;
      s.holes.push(angledSlotPath(cx, -0.145, 0.082, 0.072, -0.016));
    }

    const plate = makeMesh(
      new THREE.ExtrudeGeometry(s, {
        depth: 0.056,
        bevelEnabled: true,
        bevelThickness: 0.014,
        bevelSize: 0.012,
        bevelSegments: 2,
      }),
      mats.anodizedAluminum,
    );
    plate.position.z = zCenter - 0.028;
    return plate;
  };

  hgGroup.add(buildHandguardSidePlate(0.186));
  hgGroup.add(buildHandguardSidePlate(-0.186));

  // Bottom chamfered M-LOK floor plate joining both side skirts with real M-LOK slots
  const hgBottomShape = new THREE.Shape();
  hgBottomShape.moveTo(-2.55, -0.185);
  hgBottomShape.lineTo(-0.82, -0.185);
  hgBottomShape.lineTo(-0.82, 0.185);
  hgBottomShape.lineTo(-2.55, 0.185);
  hgBottomShape.closePath();
  hgBottomShape.holes.push(roundedRectPath(new THREE.Path(), -2.36, -0.052, 0.34, 0.104, 0.022));
  hgBottomShape.holes.push(roundedRectPath(new THREE.Path(), -1.90, -0.052, 0.34, 0.104, 0.022));
  hgBottomShape.holes.push(roundedRectPath(new THREE.Path(), -1.44, -0.052, 0.34, 0.104, 0.022));

  const hgBottom = makeMesh(
    new THREE.ExtrudeGeometry(hgBottomShape, {
      depth: 0.052,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
    }),
    mats.anodizedAluminum,
  );
  hgBottom.rotation.x = Math.PI * 0.5;
  hgBottom.position.y = -0.20;
  hgGroup.add(hgBottom);

  // Subtle front bevel collar cap closing tip of handguard around barrel
  const hgFrontNose = makeMesh(
    new THREE.BoxGeometry(0.11, 0.30, 0.36),
    mats.anodizedAluminum,
  );
  hgFrontNose.position.set(-2.52, -0.06, 0);
  hgGroup.add(hgFrontNose);

  // Front handguard retaining push-pin bosses
  const hgPin = makeMesh(
    new THREE.CylinderGeometry(0.036, 0.036, 0.46, 16),
    mats.stockStrutSteel,
  );
  hgPin.rotation.x = Math.PI * 0.5;
  hgPin.position.set(-2.50, 0.095, 0);
  hgGroup.add(hgPin);

  // Rear handguard collar seam ring wrapping trunnion
  const hgRearCollar = makeMesh(
    new THREE.BoxGeometry(0.18, 0.45, 0.44),
    mats.anodizedAluminum,
  );
  hgRearCollar.position.set(-0.90, -0.01, 0);
  hgGroup.add(hgRearCollar);

  riflePivot.add(hgGroup);

  // =========================================================================
  // 5. STAMPED & WELDED STEEL UPPER RECEIVER, EJECTION PORT & BOLT CARRIER
  // =========================================================================
  const recGroup = new THREE.Group();

  // Upper rounded bolt track dome running cleanly from trunnion (-0.82) to endcap (+1.06)
  const upperTube = makeMesh(
    new THREE.CylinderGeometry(0.188, 0.188, 1.90, 28),
    mats.receiverSteel,
  );
  upperTube.rotation.z = Math.PI * 0.5;
  upperTube.position.set(0.12, 0.255, 0);
  recGroup.add(upperTube);

  // Flat top deck spine bridging upper dome cleanly underneath the welded Picatinny rail
  const recTopDeck = makeMesh(
    new THREE.BoxGeometry(1.88, 0.11, 0.26),
    mats.receiverSteel,
  );
  recTopDeck.position.set(0.12, 0.39, 0);
  recGroup.add(recTopDeck);

  // Solid left stamped receiver wall (+Z) with NO ejection port
  const leftWall = makeMesh(
    new THREE.BoxGeometry(1.86, 0.44, 0.19),
    mats.receiverSteel,
  );
  leftWall.position.set(0.12, 0.04, 0.095);
  recGroup.add(leftWall);

  // Right stamped receiver wall (-Z) split cleanly around the authentic ejection port cutout!
  // Ejection port opening: X = -0.02..+0.64, Y = +0.05..+0.27
  const rightFront = makeMesh(new THREE.BoxGeometry(0.82, 0.44, 0.19), mats.receiverSteel);
  rightFront.position.set(-0.42, 0.04, -0.095);
  recGroup.add(rightFront);

  const rightRear = makeMesh(new THREE.BoxGeometry(0.42, 0.44, 0.19), mats.receiverSteel);
  rightRear.position.set(0.84, 0.04, -0.095);
  recGroup.add(rightRear);

  const rightUnderPort = makeMesh(new THREE.BoxGeometry(0.66, 0.24, 0.19), mats.receiverSteel);
  rightUnderPort.position.set(0.30, -0.06, -0.095);
  recGroup.add(rightUnderPort);

  const rightOverPort = makeMesh(new THREE.BoxGeometry(0.66, 0.08, 0.14), mats.receiverSteel);
  rightOverPort.position.set(0.30, 0.26, -0.105);
  recGroup.add(rightOverPort);

  // Deep dark interior chamber behind ejection port
  const portCavity = makeMesh(
    new THREE.BoxGeometry(0.72, 0.24, 0.16),
    mats.darkRecess,
    false,
    false,
  );
  portCavity.position.set(0.30, 0.145, -0.065);
  recGroup.add(portCavity);

  // Subtle raised brass deflector lip immediately behind ejection port (-Z side)
  const deflector = makeMesh(new THREE.BoxGeometry(0.065, 0.22, 0.048), mats.receiverSteel);
  deflector.position.set(0.655, 0.14, -0.198);
  deflector.rotation.y = 0.28;
  recGroup.add(deflector);

  // Signature horizontal stamped receiver flutes/rail channels on BOTH flanks (+Z and -Z)
  for (const side of [1, -1]) {
    // Upper crisp shoulder molding
    const upperRail = makeMesh(new THREE.BoxGeometry(1.48, 0.045, 0.032), mats.receiverSteel);
    upperRail.position.set(0.28, 0.06, side * 0.198);
    recGroup.add(upperRail);

    // Lower crisp shoulder molding
    const lowerRail = makeMesh(new THREE.BoxGeometry(1.48, 0.052, 0.034), mats.receiverSteel);
    lowerRail.position.set(0.28, -0.105, side * 0.198);
    recGroup.add(lowerRail);

    // Recessed matte channel between the two flutes (where CS1 stock struts glide!)
    const fluteChannel = makeMesh(new THREE.BoxGeometry(1.76, 0.132, 0.016), mats.darkRecess);
    fluteChannel.position.set(0.14, -0.02, side * 0.188);
    recGroup.add(fluteChannel);

    // Front trunnion cylindrical weld collar & rivets
    const trunnionBoss = makeMesh(
      new THREE.CylinderGeometry(0.20, 0.20, 0.18, 24),
      mats.receiverSteel,
    );
    trunnionBoss.rotation.z = Math.PI * 0.5;
    trunnionBoss.position.set(-0.74, 0.255, 0);
    recGroup.add(trunnionBoss);

    // Twin stamped side dimple pins at front trunnion
    const pin1 = makeMesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.415, 12),
      mats.stockStrutSteel,
    );
    pin1.rotation.x = Math.PI * 0.5;
    pin1.position.set(-0.62, 0.01, 0);
    recGroup.add(pin1);

    const pin2 = makeMesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.415, 12),
      mats.stockStrutSteel,
    );
    pin2.rotation.x = Math.PI * 0.5;
    pin2.position.set(-0.46, -0.09, 0);
    recGroup.add(pin2);
  }

  // Reciprocating Machined Bolt Carrier visible right inside the ejection port (-Z)
  const boltCarrier = new THREE.Group();
  const boltBody = makeMesh(
    new THREE.CylinderGeometry(0.115, 0.115, 0.62, 20),
    mats.boltSteel,
    false,
    true,
  );
  boltBody.rotation.z = Math.PI * 0.5;
  boltBody.position.set(0.27, 0.155, -0.11);
  boltCarrier.add(boltBody);

  // Scalloped machined extractor cut on visible face of bolt carrier
  const extractorGroove = makeMesh(
    new THREE.BoxGeometry(0.32, 0.045, 0.032),
    mats.nitrideSteel,
    false,
    false,
  );
  extractorGroove.position.set(0.21, 0.155, -0.212);
  boltCarrier.add(extractorGroove);

  recGroup.add(boltCarrier);
  riflePivot.add(recGroup);

  // =========================================================================
  // 6. MAGAZINE WELL, LASER ENGRAVINGS & MAG RELEASE CONTROLS
  // =========================================================================
  const magwellGroup = new THREE.Group();

  const magwellShape = new THREE.Shape();
  magwellShape.moveTo(-0.80, -0.14);
  magwellShape.lineTo(-0.18, -0.14);
  magwellShape.lineTo(-0.20, -0.52);
  magwellShape.lineTo(-0.82, -0.45);
  magwellShape.closePath();

  const magwellBody = makeMesh(
    new THREE.ExtrudeGeometry(magwellShape, {
      depth: 0.36,
      bevelEnabled: true,
      bevelThickness: 0.022,
      bevelSize: 0.018,
      bevelSegments: 2,
    }),
    mats.receiverSteel,
  );
  magwellBody.position.z = -0.18;
  magwellGroup.add(magwellBody);

  // Flared magazine funnel lip at bottom of magwell
  const magLip = makeMesh(new THREE.BoxGeometry(0.68, 0.055, 0.43), mats.receiverSteel);
  magLip.position.set(-0.51, -0.485, 0);
  magLip.rotation.z = -0.11;
  magwellGroup.add(magLip);

  // Left-side laser marking: "Cal. 9mm x19"
  const leftMark = makeMesh(
    new THREE.PlaneGeometry(0.46, 0.115),
    mats.decalLeftMagwell,
    false,
    false,
  );
  leftMark.position.set(-0.48, -0.23, 0.205);
  magwellGroup.add(leftMark);

  // Right-side laser marking: "PTR 9 / PTR INDUSTRIES INC. / AYNOR, SC / USA"
  const rightMark = makeMesh(
    new THREE.PlaneGeometry(0.48, 0.24),
    mats.decalRightMagwell,
    false,
    false,
  );
  rightMark.position.set(-0.48, -0.32, -0.205);
  rightMark.rotation.y = Math.PI;
  magwellGroup.add(rightMark);

  // Paddle magazine release hanging straight down behind magwell
  const paddleRelease = makeMesh(new THREE.BoxGeometry(0.055, 0.24, 0.13), mats.stockStrutSteel);
  paddleRelease.position.set(-0.155, -0.44, 0);
  paddleRelease.rotation.z = -0.16;
  magwellGroup.add(paddleRelease);

  // Right-side push-button magazine release
  const magBtn = makeMesh(
    new THREE.CylinderGeometry(0.062, 0.062, 0.055, 16),
    mats.stockStrutSteel,
  );
  magBtn.rotation.x = Math.PI * 0.5;
  magBtn.position.set(-0.04, -0.34, -0.208);
  magwellGroup.add(magBtn);

  // Left-side magazine catch bar & pivot boss
  const catchBar = makeMesh(new THREE.BoxGeometry(0.18, 0.078, 0.036), mats.stockStrutSteel);
  catchBar.position.set(-0.11, -0.34, 0.212);
  magwellGroup.add(catchBar);

  // Front lower receiver takedown cross-pin
  const frontPin = makeMesh(
    new THREE.CylinderGeometry(0.038, 0.038, 0.435, 16),
    mats.stockStrutSteel,
  );
  frontPin.rotation.x = Math.PI * 0.5;
  frontPin.position.set(-0.055, -0.44, 0);
  magwellGroup.add(frontPin);

  riflePivot.add(magwellGroup);

  // =========================================================================
  // 7. WELDED 4.5" PICATINNY TOP OPTIC RAIL (11 MIL-STD-1913 SLOTS)
  // =========================================================================
  const railGroup = new THREE.Group();
  // T-rail cross-section extruded along X axis
  const railBase = makeMesh(new THREE.BoxGeometry(1.18, 0.048, 0.20), mats.nitrideSteel);
  railBase.position.set(0.12, 0.445, 0);
  railGroup.add(railBase);

  const railTopLip = makeMesh(new THREE.BoxGeometry(1.18, 0.022, 0.255), mats.nitrideSteel);
  railTopLip.position.set(0.12, 0.472, 0);
  railGroup.add(railTopLip);

  const toothGeo = new THREE.BoxGeometry(0.058, 0.042, 0.268);
  track(toothGeo);
  for (let i = 0; i < 11; i++) {
    const tooth = new THREE.Mesh(toothGeo, mats.receiverSteel);
    tooth.position.set(-0.42 + i * 0.108, 0.502, 0);
    tooth.castShadow = !isSoftwareGl;
    tooth.receiveShadow = !isSoftwareGl;
    railGroup.add(tooth);
  }
  riflePivot.add(railGroup);

  // =========================================================================
  // 8. ELEVATED OPEN CQB DIOPTER REAR SIGHT (Clear Window >= 14–18mm!)
  // =========================================================================
  const rearSightGroup = new THREE.Group();
  rearSightGroup.name = 'RearSight';
  rearSightGroup.position.set(PTR_REAR_SIGHT_X, 0.445, 0);

  // Low, clean stamped saddle base welded onto rear receiver spine
  const sightBase = makeMesh(new THREE.BoxGeometry(0.24, 0.072, 0.24), mats.receiverSteel);
  sightBase.position.set(0.0, 0.036, 0);
  rearSightGroup.add(sightBase);

  // Slim machined riser stem elevating aperture cleanly ~0.029 m above receiver spine
  // so Picatinny rail teeth & receiver body never crowd the sight window
  const turretOffsetY = PTR_SIGHT_LINE_Y - 0.445; // 0.295 units (~0.0289 m above spine)
  const riserStem = makeMesh(new THREE.BoxGeometry(0.11, 0.135, 0.105), mats.nitrideSteel);
  riserStem.position.set(0.0, 0.125, 0);
  rearSightGroup.add(riserStem);

  // Welded protective side lugs gripping the outer flanks of the aperture ring (zero gap!)
  const rearEarLeft = makeMesh(new THREE.BoxGeometry(0.064, 0.086, 0.026), mats.nitrideSteel);
  const rearEarRight = makeMesh(new THREE.BoxGeometry(0.064, 0.086, 0.026), mats.nitrideSteel);
  rearSightGroup.add(rearEarLeft, rearEarRight);

  // Machined support legs anchoring both side lugs solidly down into the saddle base
  const earLegGeo = new THREE.BoxGeometry(0.062, 1.0, 0.028);
  track(earLegGeo);
  const rearLegLeft = makeMesh(earLegGeo, mats.nitrideSteel);
  const rearLegRight = makeMesh(earLegGeo, mats.nitrideSteel);
  rearSightGroup.add(rearLegLeft, rearLegRight);

  // Generous open CQB diopter ring (wall ~0.0033 m, clear inner diameter ~0.018 m at default 1.35x)
  const rearApertureGroup = new THREE.Group();
  rearApertureGroup.name = 'RearApertureRing';
  rearApertureGroup.position.set(0.0, turretOffsetY, 0);

  const buildApertureRingGeo = (widthScale: number): THREE.ExtrudeGeometry => {
    const s = Math.max(0.8, Math.min(2.0, widthScale));
    const innerR = PTR_REAR_APERTURE_BASE_INNER_R * s;
    const outerR = innerR + PTR_REAR_APERTURE_WALL;
    const outerShape = new THREE.Shape();
    outerShape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
    outerShape.holes.push(hole);
    const geo = new THREE.ExtrudeGeometry(outerShape, {
      depth: 0.046,
      bevelEnabled: true,
      bevelThickness: 0.005,
      bevelSize: 0.004,
      bevelSegments: 2,
      curveSegments: 36,
    });
    geo.rotateY(Math.PI * 0.5);
    geo.translate(-0.023, 0, 0);
    return geo;
  };

  let currentApertureScale = 1.35;
  let currentApertureGeo = buildApertureRingGeo(currentApertureScale);
  const drumRing = new THREE.Mesh(currentApertureGeo, mats.nitrideSteel);
  drumRing.castShadow = !isSoftwareGl;
  drumRing.receiveShadow = !isSoftwareGl;
  rearApertureGroup.add(drumRing);

  // Minimal machined detent pips around outer perimeter of ring (keep silhouette sleek & open)
  const drumDetents: THREE.Mesh[] = [];
  const drumToothGeo = new THREE.BoxGeometry(0.048, 0.014, 0.016);
  track(drumToothGeo);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI * 2) / 6 + Math.PI / 6;
    const t = new THREE.Mesh(drumToothGeo, mats.stockStrutSteel);
    drumDetents.push(t);
    rearApertureGroup.add(t);
  }

  const updateApertureLayout = (widthScale: number) => {
    const s = Math.max(0.8, Math.min(2.0, widthScale));
    const innerR = PTR_REAR_APERTURE_BASE_INNER_R * s;
    const outerR = innerR + PTR_REAR_APERTURE_WALL;
    for (let i = 0; i < drumDetents.length; i++) {
      const a = (i * Math.PI * 2) / 6 + Math.PI / 6;
      drumDetents[i].position.set(0, Math.sin(a) * (outerR + 0.001), Math.cos(a) * (outerR + 0.001));
      drumDetents[i].rotation.x = -a;
    }
    // Embed side lugs directly into the ring's outer perimeter so zero gap can ever appear
    const earZ = outerR + 0.002;
    const earY = turretOffsetY - 0.012;
    rearEarLeft.position.set(0.0, earY, earZ);
    rearEarRight.position.set(0.0, earY, -earZ);

    // Anchor slanted support legs solidly between saddle base (z = ±0.095, y = 0.058) and each lug bottom
    const baseZ = 0.095;
    const baseY = 0.058;
    const topZ = earZ - 0.004;
    const topY = earY - 0.022;
    const dz = topZ - baseZ;
    const dy = topY - baseY;
    const legLen = Math.hypot(dz, dy) + 0.016;
    const legAngle = Math.atan2(dz, dy);

    rearLegLeft.scale.set(1, legLen, 1);
    rearLegLeft.position.set(0.0, (baseY + topY) * 0.5, (baseZ + topZ) * 0.5);
    rearLegLeft.rotation.x = legAngle;

    rearLegRight.scale.set(1, legLen, 1);
    rearLegRight.position.set(0.0, (baseY + topY) * 0.5, -(baseZ + topZ) * 0.5);
    rearLegRight.rotation.x = -legAngle;

    // Keep riser top seated right below bottom of ring (no gap, never enters hole)
    const ringBottomY = turretOffsetY - outerR;
    const stemBaseY = 0.068;
    const stemH = Math.max(0.03, ringBottomY - stemBaseY + 0.018);
    riserStem.scale.set(1, stemH / 0.135, 1);
    riserStem.position.y = stemBaseY + stemH * 0.5;
  };
  updateApertureLayout(currentApertureScale);

  const setRearApertureWidth = (widthScale: number) => {
    const clamped = Math.max(0.8, Math.min(2.0, widthScale));
    if (Math.abs(clamped - currentApertureScale) < 0.005) return;
    currentApertureScale = clamped;
    const nextGeo = buildApertureRingGeo(clamped);
    drumRing.geometry = nextGeo;
    currentApertureGeo.dispose();
    currentApertureGeo = nextGeo;
    updateApertureLayout(clamped);
  };

  rearSightGroup.add(rearApertureGroup);

  // Windage adjustment screw tucked neatly on right side (-Z) of base saddle
  const windScrew = makeMesh(
    new THREE.CylinderGeometry(0.036, 0.036, 0.044, 16),
    mats.stockStrutSteel,
  );
  windScrew.rotation.x = Math.PI * 0.5;
  windScrew.position.set(0.02, 0.042, -0.135);
  rearSightGroup.add(windScrew);

  riflePivot.add(rearSightGroup);

  // =========================================================================
  // 9. SEF POLYMER LOWER TRIGGER HOUSING, GUARD, TRIGGER, GRIP & SELECTOR
  // =========================================================================
  const lowerGroup = new THREE.Group();

  // Main upper housing + canted pistol grip extruded cleanly as one ergonomic silhouette
  const lowerShape = new THREE.Shape();
  lowerShape.moveTo(-0.14, -0.15);
  lowerShape.lineTo(1.24, -0.15);
  lowerShape.lineTo(1.24, -0.52);
  lowerShape.lineTo(1.06, -0.66);
  // Rear backstrap of pistol grip sweeping down & back
  lowerShape.lineTo(1.48, -1.46);
  lowerShape.quadraticCurveTo(1.50, -1.52, 1.44, -1.55);
  // Bottom heel/toe cap of pistol grip
  lowerShape.lineTo(0.99, -1.66);
  lowerShape.quadraticCurveTo(0.93, -1.67, 0.91, -1.60);
  // Front strap rising up to meet rear of trigger guard
  lowerShape.lineTo(0.68, -0.96);
  lowerShape.lineTo(0.64, -0.66);
  lowerShape.lineTo(-0.08, -0.60);
  lowerShape.quadraticCurveTo(-0.16, -0.56, -0.16, -0.44);
  lowerShape.closePath();

  const lowerBody = makeMesh(
    new THREE.ExtrudeGeometry(lowerShape, {
      depth: 0.30,
      bevelEnabled: true,
      bevelThickness: 0.042,
      bevelSize: 0.032,
      bevelSegments: 3,
      curveSegments: 16,
    }),
    mats.polymerGrip,
  );
  lowerBody.position.z = -0.15;
  lowerGroup.add(lowerBody);

  // Integrated polymer trigger guard loop
  const guardShape = new THREE.Shape();
  guardShape.moveTo(0.08, -0.55);
  guardShape.lineTo(0.70, -0.55);
  guardShape.lineTo(0.74, -0.92);
  guardShape.quadraticCurveTo(0.72, -1.03, 0.60, -1.03);
  guardShape.lineTo(0.26, -1.03);
  guardShape.quadraticCurveTo(0.14, -1.02, 0.10, -0.88);
  guardShape.closePath();

  const guardHole = new THREE.Path();
  guardHole.moveTo(0.18, -0.60);
  guardHole.lineTo(0.62, -0.60);
  guardHole.lineTo(0.64, -0.88);
  guardHole.quadraticCurveTo(0.63, -0.95, 0.56, -0.95);
  guardHole.lineTo(0.28, -0.95);
  guardHole.quadraticCurveTo(0.21, -0.94, 0.19, -0.86);
  guardHole.closePath();
  guardShape.holes.push(guardHole);

  const guardMesh = makeMesh(
    new THREE.ExtrudeGeometry(guardShape, {
      depth: 0.13,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.014,
      bevelSegments: 2,
    }),
    mats.polymerGrip,
  );
  guardMesh.position.z = -0.065;
  lowerGroup.add(guardMesh);

  // Curved steel trigger shoe (animated cleanly rearward on Fire)
  const triggerShoe = new THREE.Group();
  triggerShoe.position.set(0.41, -0.57, 0);
  const trigShape = new THREE.Shape();
  trigShape.moveTo(-0.02, 0.0);
  trigShape.lineTo(0.055, 0.0);
  trigShape.quadraticCurveTo(0.005, -0.17, 0.075, -0.34);
  trigShape.lineTo(0.018, -0.36);
  trigShape.quadraticCurveTo(-0.06, -0.18, -0.02, 0.0);
  const trigMesh = makeMesh(
    new THREE.ExtrudeGeometry(trigShape, {
      depth: 0.068,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    }),
    mats.stockStrutSteel,
  );
  trigMesh.position.z = -0.034;
  triggerShoe.add(trigMesh);
  lowerGroup.add(triggerShoe);

  // White "S" / Red "F" factory markings cleanly clear of CS1 endcap
  const leftSelDecal = makeMesh(
    new THREE.PlaneGeometry(0.29, 0.29),
    mats.decalLeftSelector,
    false,
    false,
  );
  leftSelDecal.position.set(0.77, -0.455, 0.194);
  lowerGroup.add(leftSelDecal);

  const rightSelDecal = makeMesh(
    new THREE.PlaneGeometry(0.29, 0.29),
    mats.decalRightSelector,
    false,
    false,
  );
  rightSelDecal.position.set(0.58, -0.455, -0.194);
  rightSelDecal.rotation.y = Math.PI;
  lowerGroup.add(rightSelDecal);

  // Safety/Fire teardrop selector lever (left side +Z) & slotted axle button (right side -Z)
  const selectorLever = new THREE.Group();
  selectorLever.position.set(0.68, -0.46, 0);

  const selAxle = makeMesh(
    new THREE.CylinderGeometry(0.072, 0.072, 0.425, 18),
    mats.stockStrutSteel,
  );
  selAxle.rotation.x = Math.PI * 0.5;
  selectorLever.add(selAxle);

  // Classic MP5/SEF contoured thumb paddle on left (+Z)
  const leverShape = new THREE.Shape();
  leverShape.absarc(0, 0, 0.088, Math.PI * 0.5, Math.PI * 1.5, false);
  leverShape.lineTo(0.23, -0.036);
  leverShape.quadraticCurveTo(0.27, 0.0, 0.23, 0.036);
  leverShape.closePath();

  const leverMesh = makeMesh(
    new THREE.ExtrudeGeometry(leverShape, {
      depth: 0.044,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.010,
      bevelSegments: 2,
    }),
    mats.polymerGrip,
  );
  leverMesh.position.z = 0.188;
  // Rotate forward-left pointing toward S/F
  leverMesh.rotation.z = Math.PI;
  selectorLever.add(leverMesh);

  // Right-side indicator notch ridge
  const rightSlot = makeMesh(new THREE.BoxGeometry(0.115, 0.022, 0.022), mats.nitrideSteel);
  rightSlot.position.set(-0.005, 0, -0.214);
  selectorLever.add(rightSlot);

  lowerGroup.add(selectorLever);
  riflePivot.add(lowerGroup);

  // =========================================================================
  // 10. CURVED 30-ROUND BLUED STEEL MAGAZINE (GLOSSY REFLECTIVE FINISH!)
  // =========================================================================
  const magGroup = new THREE.Group();

  // Arc center sits forward-left at (-2.78, -0.26) giving exact ~22° classic MP5 banana curve
  const buildCurvedMagProfile = (innerR: number, outerR: number, aStart: number, aEnd: number) => {
    const s = new THREE.Shape();
    const steps = 20;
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
  };

  const magPivotX = -3.38;
  const magPivotY = -0.34;
  const magArcStart = -0.02;
  const magArcEnd = -0.60;

  // Main curved steel magazine spine body
  const magCore = makeMesh(
    new THREE.ExtrudeGeometry(buildCurvedMagProfile(2.68, 3.12, magArcStart, magArcEnd), {
      depth: 0.255,
      bevelEnabled: true,
      bevelThickness: 0.022,
      bevelSize: 0.014,
      bevelSegments: 2,
    }),
    mats.magSteel,
  );
  magCore.position.set(magPivotX, magPivotY, -0.1275);
  magGroup.add(magCore);

  // Raised stamped longitudinal center rib panels on both flanks (catches twin glossy streaks!)
  const magRib = makeMesh(
    new THREE.ExtrudeGeometry(buildCurvedMagProfile(2.81, 3.03, magArcStart - 0.04, magArcEnd + 0.03), {
      depth: 0.312,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.008,
      bevelSegments: 2,
    }),
    mats.magSteel,
  );
  magRib.position.set(magPivotX, magPivotY, -0.156);
  magGroup.add(magRib);

  // Front thin stamped guide groove rib
  const magFrontRib = makeMesh(
    new THREE.ExtrudeGeometry(buildCurvedMagProfile(2.69, 2.755, magArcStart - 0.03, magArcEnd + 0.02), {
      depth: 0.30,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.006,
      bevelSegments: 2,
    }),
    mats.magSteel,
  );
  magFrontRib.position.set(magPivotX, magPivotY, -0.15);
  magGroup.add(magFrontRib);

  // Flared steel floorplate baseplate at bottom end of curve
  const basePlate = makeMesh(new THREE.BoxGeometry(0.49, 0.072, 0.325), mats.receiverSteel);
  const bpR = 2.90;
  basePlate.position.set(
    magPivotX + Math.cos(magArcEnd) * bpR,
    magPivotY + Math.sin(magArcEnd) * bpR,
    0,
  );
  basePlate.rotation.z = magArcEnd;
  magGroup.add(basePlate);

  // Subtle "9mm×19" marking near bottom-left side of magazine (cleanly offset off rib)
  const magHeelDecal = makeMesh(
    new THREE.PlaneGeometry(0.26, 0.13),
    mats.decalMagHeel,
    false,
    false,
  );
  magHeelDecal.position.set(
    magPivotX + Math.cos(magArcEnd + 0.065) * 2.91,
    magPivotY + Math.sin(magArcEnd + 0.065) * 2.91,
    0.174,
  );
  magHeelDecal.rotation.z = magArcEnd + 0.065;
  magGroup.add(magHeelDecal);

  riflePivot.add(magGroup);

  // =========================================================================
  // 11. SLEEK MP5A3-STYLE COLLAPSIBLE STOCK (COMPACT ENDCAP + DROP-AT-COMB)
  // =========================================================================
  // Compact watertight beveled rear receiver backplate tapered cleanly beneath rear sight base
  const endcapGroup = new THREE.Group();
  endcapGroup.name = 'RearReceiverCap';
  const endcapShape = new THREE.Shape();
  endcapShape.moveTo(1.04, -0.44);
  endcapShape.lineTo(1.27, -0.44);
  endcapShape.quadraticCurveTo(1.36, -0.42, 1.36, -0.28);
  endcapShape.lineTo(1.36, 0.22);
  endcapShape.quadraticCurveTo(1.34, 0.36, 1.18, 0.37);
  endcapShape.lineTo(1.04, 0.38);
  endcapShape.closePath();

  const endcapBody = makeMesh(
    new THREE.ExtrudeGeometry(endcapShape, {
      depth: 0.36,
      bevelEnabled: true,
      bevelThickness: 0.022,
      bevelSize: 0.018,
      bevelSegments: 3,
    }),
    mats.anodizedAluminum,
  );
  endcapBody.position.z = -0.18;
  endcapGroup.add(endcapBody);

  // Clean machined seam band across compact endcap
  const capSeam = makeMesh(new THREE.BoxGeometry(0.11, 0.68, 0.42), mats.anodizedAluminum);
  capSeam.position.set(1.21, -0.04, 0);
  endcapGroup.add(capSeam);

  // Lower rear takedown push-pin
  const rearPin = makeMesh(
    new THREE.CylinderGeometry(0.040, 0.040, 0.49, 16),
    mats.stockStrutSteel,
  );
  rearPin.rotation.x = Math.PI * 0.5;
  rearPin.position.set(1.19, -0.32, 0);
  endcapGroup.add(rearPin);

  // Underside latch release paddle tucked beneath cap
  const latchShape = new THREE.Shape();
  latchShape.moveTo(1.19, -0.42);
  latchShape.lineTo(1.35, -0.42);
  latchShape.quadraticCurveTo(1.36, -0.50, 1.30, -0.51);
  latchShape.lineTo(1.22, -0.49);
  latchShape.closePath();
  const latchPaddle = makeMesh(
    new THREE.ExtrudeGeometry(latchShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.010,
      bevelSegments: 2,
    }),
    mats.receiverSteel,
  );
  latchPaddle.position.z = -0.07;
  endcapGroup.add(latchPaddle);

  // Rear guide bar exit bosses aligned with lowered receiver channels (y = -0.065)
  for (const side of [1, -1]) {
    const guideBoss = makeMesh(new THREE.BoxGeometry(0.11, 0.165, 0.088), mats.stockStrutSteel);
    guideBoss.position.set(1.33, -0.065, side * 0.195);
    endcapGroup.add(guideBoss);
  }

  riflePivot.add(endcapGroup);

  // Sliding MP5A3-style collapsible stock assembly (moves forward -X when collapsed!)
  const stockSlide = new THREE.Group();
  stockSlide.name = 'StockSlide';

  // Twin solid machined steel guide rails dropped cleanly BELOW receiver spine & rear sight base
  for (const side of [1, -1]) {
    const strut = makeMesh(new THREE.BoxGeometry(1.94, 0.112, 0.048), mats.stockStrutSteel);
    strut.position.set(2.22, -0.065, side * 0.195);
    stockSlide.add(strut);

    // Subtle upper chamfer highlight edge on each steel rail
    const railEdge = makeMesh(new THREE.BoxGeometry(1.92, 0.016, 0.052), mats.receiverSteel);
    railEdge.position.set(2.22, -0.012, side * 0.195);
    stockSlide.add(railEdge);
  }

  // Sleek, narrow, curved MP5A3-style shoulder pad (drop-at-comb: top at y=-0.03, well below rear sight!)
  const buttpadGroup = new THREE.Group();
  buttpadGroup.name = 'Buttpad';

  // Slim machined aluminum/steel yoke bridge connecting twin struts down into curved shoulder pad
  const yokeShape = new THREE.Shape();
  yokeShape.moveTo(3.04, -0.03);
  yokeShape.lineTo(3.22, -0.05);
  yokeShape.quadraticCurveTo(3.27, -0.08, 3.25, -0.18);
  yokeShape.lineTo(3.16, -0.84);
  yokeShape.quadraticCurveTo(3.14, -0.92, 3.07, -0.90);
  yokeShape.lineTo(3.05, -0.78);
  yokeShape.quadraticCurveTo(3.10, -0.50, 3.09, -0.22);
  yokeShape.quadraticCurveTo(3.04, -0.14, 3.04, -0.03);
  yokeShape.closePath();

  const buttHead = makeMesh(
    new THREE.ExtrudeGeometry(yokeShape, {
      depth: 0.25,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.014,
      bevelSegments: 3,
      curveSegments: 16,
    }),
    mats.anodizedAluminum,
  );
  buttHead.position.z = -0.125;
  buttpadGroup.add(buttHead);

  // Slim curved rubber recoil pad (rounded top & bottom edges, width roughly matching receiver rails!)
  const padShape = new THREE.Shape();
  padShape.moveTo(3.20, -0.04);
  padShape.quadraticCurveTo(3.29, -0.05, 3.30, -0.14);
  padShape.quadraticCurveTo(3.31, -0.49, 3.24, -0.86);
  padShape.quadraticCurveTo(3.22, -0.94, 3.14, -0.93);
  padShape.quadraticCurveTo(3.11, -0.91, 3.12, -0.84);
  padShape.quadraticCurveTo(3.20, -0.49, 3.18, -0.14);
  padShape.quadraticCurveTo(3.17, -0.05, 3.20, -0.04);
  padShape.closePath();

  const buttpad = makeMesh(
    new THREE.ExtrudeGeometry(padShape, {
      depth: 0.26,
      bevelEnabled: true,
      bevelThickness: 0.016,
      bevelSize: 0.012,
      bevelSegments: 3,
      curveSegments: 16,
    }),
    mats.rubberButtpad,
  );
  buttpad.name = 'ButtpadRubber';
  buttpad.position.z = -0.13;
  buttpadGroup.add(buttpad);

  // Subtle horizontal grip ribs hugging the curved rear rubber face
  const ribGeo = new THREE.BoxGeometry(0.016, 0.026, 0.25);
  track(ribGeo);
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const y = -0.16 - t * 0.66;
    const curveX = 3.312 - t * t * 0.055;
    const rib = new THREE.Mesh(ribGeo, mats.polymerGrip);
    rib.position.set(curveX, y, 0);
    rib.rotation.z = -0.09;
    buttpadGroup.add(rib);
  }

  // Subtle recessed sling eyelet tucked on lower heel of curved yoke (clear of sightline)
  const qdRing = makeMesh(
    new THREE.CylinderGeometry(0.038, 0.038, 0.295, 14),
    mats.stockStrutSteel,
  );
  qdRing.rotation.x = Math.PI * 0.5;
  qdRing.position.set(3.14, -0.12, 0);
  buttpadGroup.add(qdRing);

  stockSlide.add(buttpadGroup);
  riflePivot.add(stockSlide);

  // =========================================================================
  // 12. VOLUMETRIC MUZZLE FLASH, DYNAMIC LIGHT, BRASS CASINGS & GUNSMOKE POOLS
  // =========================================================================
  const muzzleFlashGroup = new THREE.Group();
  muzzleFlashGroup.position.set(MUZZLE_ORIGIN[0] - 0.14, MUZZLE_ORIGIN[1], MUZZLE_ORIGIN[2]);
  muzzleFlashGroup.visible = false;

  const muzzleFlashMats: THREE.MeshBasicMaterial[] = [];
  const makeFlashPlane = (w: number, h: number, rotX: number, rotY: number, offsetX: number) => {
    const mat = new THREE.MeshBasicMaterial({
      map: mats.muzzleFlashTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    muzzleFlashMats.push(mat);
    const geo = new THREE.PlaneGeometry(w, h);
    track(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.x = offsetX;
    m.rotation.set(rotX, rotY, 0);
    muzzleFlashGroup.add(m);
  };
  // Horizontal flame plume (seen from left & right side views)
  makeFlashPlane(1.45, 0.85, 0, 0, -0.52);
  // Top-down flame plume
  makeFlashPlane(1.38, 0.82, Math.PI * 0.5, 0, -0.48);
  // Front-facing incandescent star burst (seen from 3/4 front angle)
  makeFlashPlane(0.95, 0.95, 0, Math.PI * 0.5, -0.06);

  riflePivot.add(muzzleFlashGroup);

  // Dynamic incandescent muzzle flash point light reflecting across barrel & steel receiver
  const muzzleLight = new THREE.PointLight(0xffa940, 0, 12, 1.8);
  muzzleLight.position.set(MUZZLE_ORIGIN[0] - 0.25, MUZZLE_ORIGIN[1] + 0.05, MUZZLE_ORIGIN[2]);
  riflePivot.add(muzzleLight);

  // Reusable spent 9x19mm brass shell casing pool
  const casingPoints = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.044, 0.0),
    new THREE.Vector2(0.044, 0.016),
    new THREE.Vector2(0.036, 0.022),
    new THREE.Vector2(0.044, 0.030),
    new THREE.Vector2(0.042, 0.172),
    new THREE.Vector2(0.035, 0.174),
    new THREE.Vector2(0.035, 0.12),
    new THREE.Vector2(0.0, 0.12),
  ];
  const sharedCasingGeo = track(new THREE.LatheGeometry(casingPoints, 12));
  const casings: THREE.Mesh[] = [];
  for (let i = 0; i < MAX_CASINGS; i++) {
    const c = new THREE.Mesh(sharedCasingGeo, mats.brassCasing);
    c.visible = false;
    c.castShadow = !isSoftwareGl;
    root.add(c);
    casings.push(c);
  }

  // Reusable gunsmoke wisp pool
  const sharedSmokeGeo = track(new THREE.PlaneGeometry(1, 1));
  const smokeMeshes: THREE.Mesh[] = [];
  const smokeMats: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < MAX_SMOKE; i++) {
    const sm = new THREE.MeshBasicMaterial({
      map: mats.smokeTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(sharedSmokeGeo, sm);
    m.visible = false;
    root.add(m);
    smokeMeshes.push(m);
    smokeMats.push(sm);
  }

  return {
    root,
    riflePivot,
    boltCarrier,
    triggerShoe,
    selectorLever,
    magGroup,
    stockSlide,
    buttpadGroup,
    rearCapGroup: endcapGroup,
    rearApertureGroup,
    muzzleFlashGroup,
    muzzleFlashMats,
    muzzleLight,
    casings,
    smokeMeshes,
    smokeMats,
    setRearApertureWidth,
    dispose: () => {
      currentApertureGeo.dispose();
      geometries.forEach((g) => g.dispose());
      extraMats.forEach((m) => m.dispose());
      muzzleFlashMats.forEach((m) => m.dispose());
      smokeMats.forEach((m) => m.dispose());
    },
  };
}
