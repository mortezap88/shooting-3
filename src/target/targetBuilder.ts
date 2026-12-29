import * as THREE from 'three';
import type { BodyPart } from '../sim/config';

export interface TargetJointSocketDef {
  partA: BodyPart;
  partB: BodyPart;
  socketRest: [number, number, number];
  kind: 'cone' | 'hinge';
  axisA: [number, number, number];
  axisB: [number, number, number];
  maxAngle?: number;
  maxTwist?: number;
  hingeMinRad?: number;
  hingeMaxRad?: number;
}

export interface TargetDimensions {
  buildScale: number;
  heightM: number;
  halfExtents: Record<BodyPart, [number, number, number]>;
  restPos: Record<BodyPart, [number, number, number]>;
  jointSockets: TargetJointSocketDef[];
  // Exact single-source FK offsets (already scaled by buildScale)
  spineOffsetFromPelvisY: number;
  torsoOffsetFromSpineY: number;
  neckOffsetFromTorsoY: number;
  headOffsetFromNeckY: number;
  shoulderX: number;
  shoulderY: number;
  upperArmHalfY: number;
  forearmHalfY: number;
  hipX: number;
  hipY: number;
  thighHalfY: number;
  shinHalfY: number;
  bootSoleBottomLocalY: number;
  bootSoleFrontZ: number;
  bootSoleBackZ: number;
}

export interface TargetVisualHandles {
  visualRoots: Map<BodyPart, THREE.Group>;
  leftEyePivot: THREE.Group | null;
  rightEyePivot: THREE.Group | null;
  leftLid: THREE.Mesh | null;
  rightLid: THREE.Mesh | null;
  ribcageMesh: THREE.Mesh | null;
  neckColumnMesh: THREE.Mesh | null;
  bootPivotL: THREE.Group | null;
  bootPivotR: THREE.Group | null;
  paletteIndex: number;
}

export interface TargetPaletteSpec {
  name: string;
  shirt: number;
  pants: number;
  skin: number;
  hair: number;
  bootLeather: number;
  bootSoleRim: number;
}

// 4-tier non-crushed matte PBR palettes (zero #000 pants/boots crush!)
export const TARGET_PALETTES: TargetPaletteSpec[] = [
  {
    name: 'Navy / Slate',
    shirt: 0x455870, // steel slate blue
    pants: 0x595d64, // lifted stone grey
    skin: 0xd6ae93,
    hair: 0x2b221a,
    bootLeather: 0x343942,
    bootSoleRim: 0x585f6a,
  },
  {
    name: 'Olive / Khaki',
    shirt: 0x566147, // sage olive drab
    pants: 0x6a6452, // warm khaki
    skin: 0xc49578,
    hair: 0x211a15,
    bootLeather: 0x343942,
    bootSoleRim: 0x585f6a,
  },
  {
    name: 'Charcoal / Denim',
    shirt: 0x636870, // heather grey
    pants: 0x414e5f, // slate denim
    skin: 0xe3bfa6,
    hair: 0x3d2f22,
    bootLeather: 0x343942,
    bootSoleRim: 0x585f6a,
  },
  {
    name: 'Earth / Slate',
    shirt: 0x6c5643, // warm clay brown
    pants: 0x4e524a, // olive-slate
    skin: 0xa4775c,
    hair: 0x1d1815,
    bootLeather: 0x343942,
    bootSoleRim: 0x585f6a,
  },
];

// Base unit half-extents (matches existing cannon-es torso/limb proportions cleanly)
const BASE_HALF_EXTENTS: Record<BodyPart, [number, number, number]> = {
  pelvis: [0.162, 0.09, 0.106],
  torso: [0.188, 0.24, 0.118],
  head: [0.082, 0.112, 0.094],
  upperArmL: [0.052, 0.14, 0.052],
  upperArmR: [0.052, 0.14, 0.052],
  forearmL: [0.044, 0.15, 0.044],
  forearmR: [0.044, 0.15, 0.044],
  thighL: [0.074, 0.22, 0.078],
  thighR: [0.074, 0.22, 0.078],
  shinL: [0.058, 0.24, 0.064],
  shinR: [0.058, 0.24, 0.064],
};

// Base anatomical rest centers (shin bottom: 0.24 - 0.24 = 0.000 m exact ground!)
const BASE_REST_POS: Record<BodyPart, [number, number, number]> = {
  pelvis: [0, 0.97, 0],
  torso: [0, 1.30, 0],
  head: [0, 1.66, 0],
  upperArmL: [0.242, 1.34, 0],
  upperArmR: [-0.242, 1.34, 0],
  forearmL: [0.242, 1.05, 0],
  forearmR: [-0.242, 1.05, 0],
  thighL: [0.105, 0.70, 0],
  thighR: [-0.105, 0.70, 0],
  shinL: [0.105, 0.24, 0],
  shinR: [-0.105, 0.24, 0],
};

const BASE_JOINT_SOCKETS: TargetJointSocketDef[] = [
  { partA: 'pelvis', partB: 'torso', socketRest: [0, 1.06, 0], kind: 'cone', axisA: [0, 1, 0], axisB: [0, 1, 0], maxAngle: 0.42, maxTwist: 0.4 },
  // Fix Ch.2 preserved invariant: neck pivot strictly at TOP of raised neck column / base of skull (0.035m above torso top 1.54!)
  { partA: 'torso', partB: 'head', socketRest: [0, 1.575, 0], kind: 'cone', axisA: [0, 1, 0], axisB: [0, 1, 0], maxAngle: 0.45, maxTwist: 0.58 },
  { partA: 'torso', partB: 'upperArmL', socketRest: [0.242, 1.48, 0], kind: 'cone', axisA: [0.16, -0.96, 0.22], axisB: [0, -1, 0], maxAngle: 1.05, maxTwist: 0.7 },
  { partA: 'torso', partB: 'upperArmR', socketRest: [-0.242, 1.48, 0], kind: 'cone', axisA: [-0.16, -0.96, 0.22], axisB: [0, -1, 0], maxAngle: 1.05, maxTwist: 0.7 },
  { partA: 'upperArmL', partB: 'forearmL', socketRest: [0.242, 1.20, 0], kind: 'hinge', axisA: [1, 0, 0], axisB: [1, 0, 0], hingeMinRad: (-135 * Math.PI) / 180, hingeMaxRad: 0 },
  { partA: 'upperArmR', partB: 'forearmR', socketRest: [-0.242, 1.20, 0], kind: 'hinge', axisA: [1, 0, 0], axisB: [1, 0, 0], hingeMinRad: (-135 * Math.PI) / 180, hingeMaxRad: 0 },
  { partA: 'pelvis', partB: 'thighL', socketRest: [0.105, 0.92, 0], kind: 'cone', axisA: [0, -0.98, 0.18], axisB: [0, -1, 0], maxAngle: 0.9, maxTwist: 0.4 },
  { partA: 'pelvis', partB: 'thighR', socketRest: [-0.105, 0.92, 0], kind: 'cone', axisA: [0, -0.98, 0.18], axisB: [0, -1, 0], maxAngle: 0.9, maxTwist: 0.4 },
  { partA: 'thighL', partB: 'shinL', socketRest: [0.105, 0.48, 0], kind: 'hinge', axisA: [1, 0, 0], axisB: [1, 0, 0], hingeMinRad: 0, hingeMaxRad: (135 * Math.PI) / 180 },
  { partA: 'thighR', partB: 'shinR', socketRest: [-0.105, 0.48, 0], kind: 'hinge', axisA: [1, 0, 0], axisB: [1, 0, 0], hingeMinRad: 0, hingeMaxRad: (135 * Math.PI) / 180 },
];

/**
 * Single source of truth deriving BOTH visual scale and cannon-es half-extents + joint sockets.
 */
export function buildTargetDimensions(rawBuildScale = 1.0): TargetDimensions {
  const s = Math.max(0.92, Math.min(1.08, Number.isFinite(rawBuildScale) ? rawBuildScale : 1.0));
  const halfExtents = {} as Record<BodyPart, [number, number, number]>;
  const restPos = {} as Record<BodyPart, [number, number, number]>;

  (Object.keys(BASE_HALF_EXTENTS) as BodyPart[]).forEach((part) => {
    const h = BASE_HALF_EXTENTS[part];
    const r = BASE_REST_POS[part];
    halfExtents[part] = [h[0] * s, h[1] * s, h[2] * s];
    restPos[part] = [r[0] * s, r[1] * s, r[2] * s];
  });

  const jointSockets: TargetJointSocketDef[] = BASE_JOINT_SOCKETS.map((j) => ({
    ...j,
    socketRest: [j.socketRest[0] * s, j.socketRest[1] * s, j.socketRest[2] * s],
  }));

  return {
    buildScale: s,
    heightM: 1.8 * s,
    halfExtents,
    restPos,
    jointSockets,
    spineOffsetFromPelvisY: 0.09 * s,
    torsoOffsetFromSpineY: 0.24 * s,
    neckOffsetFromTorsoY: 0.275 * s,
    headOffsetFromNeckY: 0.085 * s,
    shoulderX: 0.242 * s,
    shoulderY: 0.18 * s,
    upperArmHalfY: 0.14 * s,
    forearmHalfY: 0.15 * s,
    hipX: 0.105 * s,
    hipY: -0.05 * s,
    thighHalfY: 0.22 * s,
    shinHalfY: 0.24 * s,
    bootSoleBottomLocalY: -0.24 * s,
    bootSoleFrontZ: 0.135 * s,
    bootSoleBackZ: -0.068 * s,
  };
}

// -----------------------------------------------------------------------------
// Shared Procedural Asset Cache (ZERO allocations inside spawnTarget!)
// -----------------------------------------------------------------------------

interface PaletteMaterials {
  shirt: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  hair: THREE.MeshStandardMaterial;
  bootLeather: THREE.MeshStandardMaterial;
  bootSoleRim: THREE.MeshStandardMaterial;
}

interface TargetAssetCache {
  palettes: PaletteMaterials[];
  beltMat: THREE.MeshStandardMaterial;
  buckleMat: THREE.MeshStandardMaterial;
  eyeDarkMat: THREE.MeshStandardMaterial;
  eyeScleraMat: THREE.MeshStandardMaterial;
  mouthMat: THREE.MeshStandardMaterial;
  invisibleHitMat: THREE.MeshBasicMaterial;
  // Shared hit-collider unit box (scaled per bone)
  unitBoxGeo: THREE.BoxGeometry;
  // Pelvis
  pelvisShellGeo: THREE.LatheGeometry;
  abdomenBridgeGeo: THREE.CylinderGeometry;
  beltStrapGeo: THREE.CylinderGeometry;
  beltBuckleGeo: THREE.BoxGeometry;
  hipCapGeo: THREE.SphereGeometry;
  // Torso & Neck
  torsoRibGeo: THREE.LatheGeometry;
  chestPlateGeo: THREE.SphereGeometry;
  shoulderSlopeGeo: THREE.SphereGeometry;
  collarGeo: THREE.CylinderGeometry;
  neckColumnGeo: THREE.CylinderGeometry;
  // Head & Face
  skullGeo: THREE.SphereGeometry;
  jawGeo: THREE.SphereGeometry;
  neckSocketCapGeo: THREE.SphereGeometry;
  hairCapGeo: THREE.SphereGeometry;
  browGeo: THREE.BoxGeometry;
  noseGeo: THREE.ConeGeometry;
  mouthGeo: THREE.BoxGeometry;
  earGeo: THREE.SphereGeometry;
  eyeScleraGeo: THREE.SphereGeometry;
  eyePupilGeo: THREE.SphereGeometry;
  eyelidFlapGeo: THREE.SphereGeometry;
  // Arms & Hands
  upperArmGeo: THREE.LatheGeometry;
  deltoidCapGeo: THREE.SphereGeometry;
  elbowCapGeo: THREE.SphereGeometry;
  sleeveCuffGeo: THREE.CylinderGeometry;
  forearmSkinGeo: THREE.CylinderGeometry;
  wristCollarGeo: THREE.SphereGeometry;
  palmGeo: THREE.BoxGeometry;
  thumbGeo: THREE.CylinderGeometry;
  fingerSegGeo: THREE.CylinderGeometry;
  // Legs & Multi-part Boots
  thighGeo: THREE.LatheGeometry;
  hipTopCapGeo: THREE.SphereGeometry;
  kneeCapGeo: THREE.SphereGeometry;
  shinGeo: THREE.LatheGeometry;
  ankleCollarGeo: THREE.CylinderGeometry;
  bootAnkleGeo: THREE.CylinderGeometry;
  bootHeelGeo: THREE.BoxGeometry;
  bootMidSoleGeo: THREE.BoxGeometry;
  bootToeGeo: THREE.SphereGeometry;
  bootSoleRimGeo: THREE.BoxGeometry;
}

let cachedAssets: TargetAssetCache | null = null;

function buildLatheProfile(points: Array<[number, number]>, segments = 16): THREE.LatheGeometry {
  const vecs = points.map(([r, y]) => new THREE.Vector2(Math.max(0.002, r), y));
  const geo = new THREE.LatheGeometry(vecs, segments);
  geo.computeVertexNormals();
  return geo;
}

function getOrCreateAssetCache(): TargetAssetCache {
  if (cachedAssets) return cachedAssets;

  const palettes: PaletteMaterials[] = TARGET_PALETTES.map((p) => ({
    shirt: new THREE.MeshStandardMaterial({ color: p.shirt, roughness: 0.90, metalness: 0.0 }),
    pants: new THREE.MeshStandardMaterial({ color: p.pants, roughness: 0.92, metalness: 0.0 }),
    skin: new THREE.MeshStandardMaterial({ color: p.skin, roughness: 0.62, metalness: 0.02 }),
    hair: new THREE.MeshStandardMaterial({ color: p.hair, roughness: 0.86, metalness: 0.02 }),
    bootLeather: new THREE.MeshStandardMaterial({ color: p.bootLeather, roughness: 0.72, metalness: 0.05 }),
    bootSoleRim: new THREE.MeshStandardMaterial({ color: p.bootSoleRim, roughness: 0.82, metalness: 0.02 }),
  }));

  // Sculpted V-taper torso ribcage profile (centered at y = 0, fuller upper chest/lats to bridge smoothly to arms)
  const torsoRibGeo = buildLatheProfile(
    [
      [0.112, -0.24],
      [0.128, -0.18],
      [0.146, -0.08],
      [0.172, 0.04],
      [0.194, 0.14],
      [0.178, 0.21],
      [0.105, 0.248],
      [0.070, 0.256],
    ],
    18,
  );
  torsoRibGeo.scale(1.16, 1.0, 0.72);

  // Pelvis tapered shell (waist cinch down to hip width)
  const pelvisShellGeo = buildLatheProfile(
    [
      [0.122, -0.095],
      [0.154, -0.045],
      [0.162, 0.02],
      [0.148, 0.078],
      [0.136, 0.105],
    ],
    16,
  );
  pelvisShellGeo.scale(1.14, 1.0, 0.73);

  // Athletic upper arm bicep taper (centered at y = 0, length ~0.28 m)
  const upperArmGeo = buildLatheProfile(
    [
      [0.048, -0.14],
      [0.054, -0.07],
      [0.062, 0.03],
      [0.068, 0.10],
      [0.060, 0.14],
    ],
    14,
  );

  // Thigh quad taper (centered at y = 0, length ~0.44 m)
  const thighGeo = buildLatheProfile(
    [
      [0.065, -0.22],
      [0.072, -0.12],
      [0.082, 0.02],
      [0.090, 0.14],
      [0.086, 0.22],
    ],
    14,
  );
  thighGeo.scale(0.98, 1.0, 1.05);

  // Curved calf shin taper (upper at +0.24 down to ankle at -0.175)
  const shinGeo = buildLatheProfile(
    [
      [0.046, -0.175],
      [0.052, -0.10],
      [0.066, 0.02],
      [0.072, 0.10],
      [0.066, 0.19],
      [0.062, 0.24],
    ],
    14,
  );
  shinGeo.scale(0.96, 1.0, 1.08);

  // Contoured hair cap fitted to natural skull
  const hairCapGeo = new THREE.SphereGeometry(0.106, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.56);
  hairCapGeo.scale(0.87, 1.12, 0.96);

  // Skin-toned curved upper eyelid flap (sits +0.002 m proud of sclera sphere!)
  const eyelidFlapGeo = new THREE.SphereGeometry(0.0144, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58);

  const neckColumnGeo = new THREE.CylinderGeometry(0.055, 0.072, 0.130, 14);
  const noseGeo = new THREE.ConeGeometry(0.012, 0.036, 6);
  noseGeo.rotateX(Math.PI * 0.56);

  cachedAssets = {
    palettes,
    beltMat: new THREE.MeshStandardMaterial({ color: 0x242220, roughness: 0.70, metalness: 0.06 }),
    buckleMat: new THREE.MeshStandardMaterial({ color: 0x828994, roughness: 0.34, metalness: 0.72 }),
    eyeDarkMat: new THREE.MeshStandardMaterial({ color: 0x15191e, roughness: 0.16, metalness: 0.05 }),
    eyeScleraMat: new THREE.MeshStandardMaterial({ color: 0xdedbd5, roughness: 0.40, metalness: 0.0 }),
    mouthMat: new THREE.MeshStandardMaterial({ color: 0x8f6256, roughness: 0.78, metalness: 0.0 }),
    invisibleHitMat: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    unitBoxGeo: new THREE.BoxGeometry(1, 1, 1),
    pelvisShellGeo,
    abdomenBridgeGeo: new THREE.CylinderGeometry(0.128, 0.134, 0.085, 14),
    beltStrapGeo: new THREE.CylinderGeometry(0.145, 0.150, 0.044, 16),
    beltBuckleGeo: new THREE.BoxGeometry(0.050, 0.046, 0.022),
    hipCapGeo: new THREE.SphereGeometry(0.086, 12, 10),
    torsoRibGeo,
    chestPlateGeo: new THREE.SphereGeometry(0.145, 14, 10),
    shoulderSlopeGeo: new THREE.SphereGeometry(0.088, 14, 12),
    collarGeo: new THREE.CylinderGeometry(0.078, 0.102, 0.040, 14),
    neckColumnGeo,
    skullGeo: new THREE.SphereGeometry(0.102, 18, 16),
    jawGeo: new THREE.SphereGeometry(0.054, 14, 10),
    neckSocketCapGeo: new THREE.SphereGeometry(0.062, 12, 10),
    hairCapGeo,
    browGeo: new THREE.BoxGeometry(0.100, 0.014, 0.032),
    noseGeo,
    mouthGeo: new THREE.BoxGeometry(0.042, 0.008, 0.012),
    earGeo: new THREE.SphereGeometry(0.019, 8, 8),
    eyeScleraGeo: new THREE.SphereGeometry(0.0122, 10, 8),
    eyePupilGeo: new THREE.SphereGeometry(0.0068, 8, 6),
    eyelidFlapGeo,
    upperArmGeo,
    deltoidCapGeo: new THREE.SphereGeometry(0.068, 14, 12),
    elbowCapGeo: new THREE.SphereGeometry(0.055, 12, 10),
    sleeveCuffGeo: new THREE.CylinderGeometry(0.055, 0.060, 0.128, 12),
    forearmSkinGeo: new THREE.CylinderGeometry(0.038, 0.050, 0.155, 12),
    wristCollarGeo: new THREE.SphereGeometry(0.038, 10, 8),
    palmGeo: new THREE.BoxGeometry(0.060, 0.066, 0.034),
    thumbGeo: new THREE.CylinderGeometry(0.0095, 0.0115, 0.044, 6),
    fingerSegGeo: new THREE.CylinderGeometry(0.0068, 0.0082, 0.048, 6),
    thighGeo,
    hipTopCapGeo: new THREE.SphereGeometry(0.086, 12, 10),
    kneeCapGeo: new THREE.SphereGeometry(0.066, 12, 10),
    shinGeo,
    ankleCollarGeo: new THREE.CylinderGeometry(0.049, 0.053, 0.058, 12),
    bootAnkleGeo: new THREE.CylinderGeometry(0.050, 0.056, 0.090, 12),
    bootHeelGeo: new THREE.BoxGeometry(0.092, 0.054, 0.082),
    bootMidSoleGeo: new THREE.BoxGeometry(0.098, 0.048, 0.136),
    bootToeGeo: new THREE.SphereGeometry(0.051, 12, 10),
    bootSoleRimGeo: new THREE.BoxGeometry(0.102, 0.020, 0.216),
  };

  return cachedAssets;
}

export function getSharedInvisibleHitMaterial(): THREE.MeshBasicMaterial {
  return getOrCreateAssetCache().invisibleHitMat;
}

export function getSharedUnitBoxGeometry(): THREE.BoxGeometry {
  return getOrCreateAssetCache().unitBoxGeo;
}

/**
 * Disposes ALL cached target geometries & materials cleanly on full app teardown.
 * Strictly zero leaks across infinite target spawns!
 */
export function disposeTargetAssetCache(): void {
  if (!cachedAssets) return;
  const c = cachedAssets;
  cachedAssets = null;

  for (const p of c.palettes) {
    p.shirt.dispose();
    p.pants.dispose();
    p.skin.dispose();
    p.hair.dispose();
    p.bootLeather.dispose();
    p.bootSoleRim.dispose();
  }
  c.beltMat.dispose();
  c.buckleMat.dispose();
  c.eyeDarkMat.dispose();
  c.eyeScleraMat.dispose();
  c.mouthMat.dispose();
  c.invisibleHitMat.dispose();

  c.unitBoxGeo.dispose();
  c.pelvisShellGeo.dispose();
  c.abdomenBridgeGeo.dispose();
  c.beltStrapGeo.dispose();
  c.beltBuckleGeo.dispose();
  c.hipCapGeo.dispose();
  c.torsoRibGeo.dispose();
  c.chestPlateGeo.dispose();
  c.shoulderSlopeGeo.dispose();
  c.collarGeo.dispose();
  c.neckColumnGeo.dispose();
  c.skullGeo.dispose();
  c.jawGeo.dispose();
  c.neckSocketCapGeo.dispose();
  c.hairCapGeo.dispose();
  c.browGeo.dispose();
  c.noseGeo.dispose();
  c.mouthGeo.dispose();
  c.earGeo.dispose();
  c.eyeScleraGeo.dispose();
  c.eyePupilGeo.dispose();
  c.eyelidFlapGeo.dispose();
  c.upperArmGeo.dispose();
  c.deltoidCapGeo.dispose();
  c.elbowCapGeo.dispose();
  c.sleeveCuffGeo.dispose();
  c.forearmSkinGeo.dispose();
  c.wristCollarGeo.dispose();
  c.palmGeo.dispose();
  c.thumbGeo.dispose();
  c.fingerSegGeo.dispose();
  c.thighGeo.dispose();
  c.hipTopCapGeo.dispose();
  c.kneeCapGeo.dispose();
  c.shinGeo.dispose();
  c.ankleCollarGeo.dispose();
  c.bootAnkleGeo.dispose();
  c.bootHeelGeo.dispose();
  c.bootMidSoleGeo.dispose();
  c.bootToeGeo.dispose();
  c.bootSoleRimGeo.dispose();
}

function buildHandGroup(assets: TargetAssetCache, skinMat: THREE.Material, sideSign: number): THREE.Group {
  const hand = new THREE.Group();
  hand.position.set(0, -0.072, 0.004);

  // Tapered palm facing medially toward body (slight natural palm roll)
  const palm = new THREE.Mesh(assets.palmGeo, skinMat);
  palm.scale.set(0.54, 1.0, 1.0); // thinner palm profile facing inward!
  palm.rotation.y = sideSign * 0.22;
  hand.add(palm);

  // Opposed thumb forward/inward
  const thumb = new THREE.Mesh(assets.thumbGeo, skinMat);
  thumb.position.set(-sideSign * 0.012, -0.006, 0.022);
  thumb.rotation.set(0.55, 0, sideSign * 0.42);
  hand.add(thumb);

  // 4 staggered softly half-curled fingers (never flat wooden paddles!)
  const fingerZOffsets = [0.014, 0.004, -0.006, -0.016];
  const fingerLengths = [0.92, 1.02, 0.96, 0.78];
  const fingerCurls = [0.34, 0.40, 0.46, 0.52];
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(assets.fingerSegGeo, skinMat);
    f.scale.set(1, fingerLengths[i], 1);
    f.position.set(-sideSign * 0.008, -0.044 - (i === 1 ? 0.003 : 0), fingerZOffsets[i]);
    f.rotation.set(0.08, 0, -sideSign * fingerCurls[i]);
    hand.add(f);
  }
  return hand;
}

/**
 * Attaches sculpted procedural visuals into each bone's single THREE.Group using
 * ONLY cached shared geometries and materials (0 new GPU allocations per spawn!).
 */
export function attachTargetBoneVisuals(
  boneMap: Map<BodyPart, THREE.Group>,
  dims: TargetDimensions,
  paletteIdx: number,
): TargetVisualHandles {
  const assets = getOrCreateAssetCache();
  const safePalIdx = ((paletteIdx % assets.palettes.length) + assets.palettes.length) % assets.palettes.length;
  const pal = assets.palettes[safePalIdx];
  const s = dims.buildScale;

  const visualRoots = new Map<BodyPart, THREE.Group>();
  let leftEyePivot: THREE.Group | null = null;
  let rightEyePivot: THREE.Group | null = null;
  let leftLid: THREE.Mesh | null = null;
  let rightLid: THREE.Mesh | null = null;
  let ribcageMesh: THREE.Mesh | null = null;
  let neckColumnMesh: THREE.Mesh | null = null;
  let bootPivotL: THREE.Group | null = null;
  let bootPivotR: THREE.Group | null = null;

  const makeVisRoot = (part: BodyPart): THREE.Group => {
    const v = new THREE.Group();
    v.scale.setScalar(s);
    const bone = boneMap.get(part)!;
    bone.add(v);
    visualRoots.set(part, v);
    return v;
  };

  // 1. PELVIS (tapered hips + abdomen cinch + matte leather belt + metallic buckle)
  {
    const v = makeVisRoot('pelvis');
    const shell = new THREE.Mesh(assets.pelvisShellGeo, pal.pants);
    shell.position.set(0, -0.002, 0);
    v.add(shell);

    const abd = new THREE.Mesh(assets.abdomenBridgeGeo, pal.shirt);
    abd.scale.set(1.06, 1.0, 0.72);
    abd.position.set(0, 0.095, 0.004);
    v.add(abd);

    const belt = new THREE.Mesh(assets.beltStrapGeo, assets.beltMat);
    belt.scale.set(1.12, 1.0, 0.76);
    belt.position.set(0, 0.056, 0.003);
    v.add(belt);

    const buckle = new THREE.Mesh(assets.beltBuckleGeo, assets.buckleMat);
    buckle.position.set(0, 0.056, 0.112);
    v.add(buckle);

    for (const side of [-1, 1]) {
      const hip = new THREE.Mesh(assets.hipCapGeo, pal.pants);
      hip.position.set(side * 0.105, -0.055, 0);
      v.add(hip);
    }
  }

  // 2. TORSO (V-taper ribcage + sloped clavicles/deltoids + collar + solid raised neck column!)
  {
    const v = makeVisRoot('torso');
    const rib = new THREE.Mesh(assets.torsoRibGeo, pal.shirt);
    rib.position.set(0, 0.0, 0);
    v.add(rib);
    ribcageMesh = rib;

    // Slight pectoral chest contour forward (+Z is target face forward!)
    const chest = new THREE.Mesh(assets.chestPlateGeo, pal.shirt);
    chest.scale.set(1.26, 0.80, 0.56);
    chest.position.set(0, 0.10, 0.042);
    v.add(chest);

    // Continuous sloped trapezius / clavicle bridge into rounded deltoids (zero boxy robot shelves!)
    for (const side of [-1, 1]) {
      const trap = new THREE.Mesh(assets.shoulderSlopeGeo, pal.shirt);
      trap.scale.set(1.52, 0.72, 0.96);
      trap.position.set(side * 0.145, 0.188, -0.002);
      trap.rotation.z = -side * 0.38;
      v.add(trap);

      const armpitFill = new THREE.Mesh(assets.deltoidCapGeo, pal.shirt);
      armpitFill.scale.set(1.15, 1.05, 1.0);
      armpitFill.position.set(side * 0.214, 0.128, 0.0);
      v.add(armpitFill);
    }

    const collar = new THREE.Mesh(assets.collarGeo, pal.shirt);
    collar.position.set(0, 0.246, 0.004);
    v.add(collar);

    // Solid raised neck column preserved strictly per Fix Ch.2 so head NEVER sinks inside chest!
    const neck = new THREE.Mesh(assets.neckColumnGeo, pal.skin);
    neck.position.set(0, 0.296, 0.004);
    v.add(neck);
    neckColumnMesh = neck;
  }

  // 3. HEAD (oval cranium, tapered chin/jaw, ears, nose, brow, lips, inset eyes + animated lids + hair cap)
  {
    const v = makeVisRoot('head');
    const skull = new THREE.Mesh(assets.skullGeo, pal.skin);
    skull.scale.set(0.87, 1.14, 0.96);
    skull.position.set(0, 0.015, 0.0);
    v.add(skull);

    // Cleanly tapered jawline & chin (no puffy wide cheeks)
    const jaw = new THREE.Mesh(assets.jawGeo, pal.skin);
    jaw.scale.set(0.78, 0.96, 0.98);
    jaw.position.set(0, -0.052, 0.022);
    v.add(jaw);

    // Solid neck socket cap matching neck cylinder (zero decapitation gap!)
    const neckCap = new THREE.Mesh(assets.neckSocketCapGeo, pal.skin);
    neckCap.position.set(0, -0.088, 0.0);
    v.add(neckCap);

    // Fitted hair cap framing forehead & temples
    const hair = new THREE.Mesh(assets.hairCapGeo, pal.hair);
    hair.position.set(0, 0.026, -0.008);
    hair.rotation.x = -0.22;
    v.add(hair);

    // Subtle brow ridge, nose bridge & neutral mouth facing +Z
    const brow = new THREE.Mesh(assets.browGeo, pal.skin);
    brow.position.set(0, 0.038, 0.085);
    v.add(brow);

    const nose = new THREE.Mesh(assets.noseGeo, pal.skin);
    nose.position.set(0, 0.002, 0.098);
    v.add(nose);

    const mouth = new THREE.Mesh(assets.mouthGeo, assets.mouthMat);
    mouth.position.set(0, -0.034, 0.084);
    v.add(mouth);

    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(assets.earGeo, pal.skin);
      ear.scale.set(0.55, 1.25, 0.85);
      ear.position.set(side * 0.089, 0.010, -0.004);
      v.add(ear);

      // Inset eye sclera + tracking pupil pivot
      const eyePivot = new THREE.Group();
      eyePivot.position.set(side * 0.030, 0.020, 0.083);
      const sclera = new THREE.Mesh(assets.eyeScleraGeo, assets.eyeScleraMat);
      eyePivot.add(sclera);
      const pupil = new THREE.Mesh(assets.eyePupilGeo, assets.eyeDarkMat);
      pupil.position.set(0, 0, 0.0084);
      eyePivot.add(pupil);
      v.add(eyePivot);

      // Skin-toned upper eyelid flap sitting +0.002 m proud of sclera sphere (zero Z-fighting!)
      const lid = new THREE.Mesh(assets.eyelidFlapGeo, pal.skin);
      lid.position.set(side * 0.030, 0.020, 0.083);
      lid.rotation.x = -0.92; // resting clearly open above iris/pupil!
      v.add(lid);

      if (side === 1) {
        leftEyePivot = eyePivot;
        leftLid = lid;
      } else {
        rightEyePivot = eyePivot;
        rightLid = lid;
      }
    }
  }

  // 4. UPPER ARMS (tapered deltoid tucked organically into shoulder slope -> bicep -> elbow cap)
  for (const part of ['upperArmL', 'upperArmR'] as BodyPart[]) {
    const sideSign = part === 'upperArmL' ? 1 : -1;
    const v = makeVisRoot(part);
    const arm = new THREE.Mesh(assets.upperArmGeo, pal.shirt);
    arm.position.set(-sideSign * 0.012, 0, 0);
    v.add(arm);

    const delt = new THREE.Mesh(assets.deltoidCapGeo, pal.shirt);
    delt.scale.set(1.12, 1.18, 1.05);
    delt.position.set(-sideSign * 0.016, 0.118, 0);
    v.add(delt);

    const elbow = new THREE.Mesh(assets.elbowCapGeo, pal.shirt);
    elbow.position.set(-sideSign * 0.012, -0.14, 0);
    v.add(elbow);
  }

  // 5. FOREARMS & ARTICULATED HANDS (aligned smoothly with tucked upper arm!)
  for (const part of ['forearmL', 'forearmR'] as BodyPart[]) {
    const sideSign = part === 'forearmL' ? 1 : -1;
    const v = makeVisRoot(part);
    v.position.x = -sideSign * 0.012;

    const elbow = new THREE.Mesh(assets.elbowCapGeo, pal.shirt);
    elbow.position.set(0, 0.148, 0);
    v.add(elbow);

    const cuff = new THREE.Mesh(assets.sleeveCuffGeo, pal.shirt);
    cuff.position.set(0, 0.09, 0);
    v.add(cuff);

    const arm = new THREE.Mesh(assets.forearmSkinGeo, pal.skin);
    arm.position.set(0, -0.01, 0);
    v.add(arm);

    const wrist = new THREE.Mesh(assets.wristCollarGeo, pal.skin);
    wrist.position.set(0, -0.068, 0.002);
    v.add(wrist);

    v.add(buildHandGroup(assets, pal.skin, sideSign));
  }

  // 6. THIGHS (tapered quad -> knee contour)
  for (const part of ['thighL', 'thighR'] as BodyPart[]) {
    const v = makeVisRoot(part);
    const quad = new THREE.Mesh(assets.thighGeo, pal.pants);
    v.add(quad);

    const hip = new THREE.Mesh(assets.hipTopCapGeo, pal.pants);
    hip.position.set(0, 0.215, 0);
    v.add(hip);

    const knee = new THREE.Mesh(assets.kneeCapGeo, pal.pants);
    knee.position.set(0, -0.22, 0.008);
    v.add(knee);
  }

  // 7. SHINS & MULTI-PART ANGLED BOOTS (curved calf + ankle collar + heel/mid-sole/toe/sole rim)
  for (const part of ['shinL', 'shinR'] as BodyPart[]) {
    const v = makeVisRoot(part);
    const calf = new THREE.Mesh(assets.shinGeo, pal.pants);
    v.add(calf);

    const knee = new THREE.Mesh(assets.kneeCapGeo, pal.pants);
    knee.position.set(0, 0.236, 0.006);
    v.add(knee);

    const ankleCuff = new THREE.Mesh(assets.ankleCollarGeo, pal.pants);
    ankleCuff.position.set(0, -0.145, 0);
    v.add(ankleCuff);

    // Multi-part matte leather boot pivoted at ankle (0, -0.172, 0) for exact flat-sole counter-tilt!
    const bootPivot = new THREE.Group();
    bootPivot.position.set(0, -0.172, 0);
    v.add(bootPivot);
    if (part === 'shinL') bootPivotL = bootPivot;
    else bootPivotR = bootPivot;

    const bootAnkle = new THREE.Mesh(assets.bootAnkleGeo, pal.bootLeather);
    bootAnkle.position.set(0, 0, 0.006);
    bootPivot.add(bootAnkle);

    const bootHeel = new THREE.Mesh(assets.bootHeelGeo, pal.bootLeather);
    bootHeel.position.set(0, -0.026, -0.025);
    bootPivot.add(bootHeel);

    const bootMid = new THREE.Mesh(assets.bootMidSoleGeo, pal.bootLeather);
    bootMid.position.set(0, -0.028, 0.044);
    bootPivot.add(bootMid);

    const bootToe = new THREE.Mesh(assets.bootToeGeo, pal.bootLeather);
    bootToe.scale.set(0.95, 0.62, 1.08);
    bootToe.position.set(0, -0.034, 0.094);
    bootPivot.add(bootToe);

    // Visibly distinct sole rim sitting strictly bottom-flush at y = -0.240 (-0.172 - 0.059 - 0.009)
    const soleRim = new THREE.Mesh(assets.bootSoleRimGeo, pal.bootSoleRim);
    soleRim.position.set(0, -0.059, 0.036);
    bootPivot.add(soleRim);
  }

  return {
    visualRoots,
    leftEyePivot,
    rightEyePivot,
    leftLid,
    rightLid,
    ribcageMesh,
    neckColumnMesh,
    bootPivotL,
    bootPivotR,
    paletteIndex: safePalIdx,
  };
}
