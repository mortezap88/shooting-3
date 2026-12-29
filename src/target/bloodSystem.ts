import * as THREE from 'three';
import type { BodyPart } from '../sim/config';
import {
  BLOOD_DECAL_BASE_Y,
  BLOOD_DECAL_STEP_Y,
  BLOOD_DROP_DRAG,
  BLOOD_MIST_DRAG,
  BLOOD_POOL_BASE_Y,
  BLOOD_POOL_STEP_Y,
  BLOOD_SMEAR_BASE_Y,
  BLOOD_SMEAR_STEP_Y,
  BLOOD_STREAK_DRAG,
  DEFAULT_CH12_CONFIG,
  MAX_BLOOD_DECALS,
  MAX_BLOOD_DROPS,
  MAX_BLOOD_MIST,
  MAX_BLOOD_POOLS_CH12,
  MAX_BLOOD_SMEARS,
  MAX_BLOOD_STREAKS,
  MAX_POOLS_PER_CORPSE,
  MAX_WOUNDS_PER_TARGET,
  OXBLOOD_LINEAR,
  clamp,
  classifyDecalImpact,
  computeCoagulationAgeFactor,
  computePoolRadiusM,
  computeStreakStretchRatio,
  computeWoundBurstSpec,
  getAnatomicalPressure,
  getRingFloorY,
  projectDownhillTangent,
  type Ch12BloodConfig,
  type Ch12Telemetry,
} from './bloodMath';

export interface BallisticWoundEvent {
  entityId: number;
  boneGroup: THREE.Group;
  boneWorldVel?: THREE.Vector3;
  hitWorldPos: THREE.Vector3;
  hitWorldNormal: THREE.Vector3;
  bulletDir: THREE.Vector3;
  impactVel: number;
  keRatio: number;
  bodyPart: BodyPart;
  isExit: boolean;
  isAlive: boolean;
}

export interface WoundBoneRef {
  entityId: number;
  boneGroup: THREE.Group;
  bodyPart: BodyPart;
  isAlive: boolean;
  speed: number;
  horizSpeed: number;
  posY: number;
  posX: number;
  posZ: number;
  velX: number;
  velZ: number;
  velLen: number;
}

interface MistParticle {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  startScale: number;
  endScale: number;
  rot: number;
  peakOpacity: number;
  deox: number;
}

interface StreakParticle {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  width: number;
  deox: number;
  isHeavyDrop: boolean;
}

interface DecalSlot {
  active: boolean;
  age: number;
  opacity: number;
  tileIndex: number;
}

interface SmearSlot {
  active: boolean;
  age: number;
  opacity: number;
}

interface WoundSlot {
  active: boolean;
  entityId: number;
  boneGroup: THREE.Group | null;
  bodyPart: BodyPart;
  isExit: boolean;
  aliveWhenHit: boolean;
  age: number;
  dripLength: number; // 0..1.0 normalized downward trickle
  dripDirX: number;
  dripDirY: number;
  localNormal: THREE.Vector3;
  localPos: THREE.Vector3;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

interface PoolSlot {
  active: boolean;
  entityId: number;
  boneGroup: THREE.Group | null;
  bodyPart: BodyPart;
  age: number;
  maxRadiusM: number;
  seed: number;
  x: number;
  z: number;
  curRadius: number;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

interface BoneSmearState {
  lastX: number;
  lastZ: number;
  cooldown: number;
}

// Pre-allocated pool capacity across max active + live corpses (zero runtime GC!)
const MAX_TOTAL_WOUNDS = 72; // 6 targets × 12 wounds each

// Module-scope scratch math objects (ZERO per-frame / per-shot allocations!)
const _mat4 = new THREE.Matrix4();
const _invNormalMat = new THREE.Matrix3();
const _quat = new THREE.Quaternion();
const _quatZ = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _basisX = new THREE.Vector3();
const _basisY = new THREE.Vector3();
const _basisZ = new THREE.Vector3();
const _worldDown = new THREE.Vector3(0, -1, 0);
const _localDown = new THREE.Vector3();
const _localNorm = new THREE.Vector3();
const _localPos = new THREE.Vector3();
const _fallbackX = new THREE.Vector3(1, 0, 0);
const _worldZ = new THREE.Vector3(0, 0, 1);
const _camPos = new THREE.Vector3();
const _basisMat = new THREE.Matrix4();
const _zeroMat = new THREE.Matrix4().compose(
  new THREE.Vector3(0, -200, 0),
  new THREE.Quaternion(),
  new THREE.Vector3(0, 0, 0),
);
const _tmpBoneVel = new THREE.Vector3();
const _surfaceRay = new THREE.Raycaster();
const _surfaceRayOrigin = new THREE.Vector3();
const _surfaceRayDir = new THREE.Vector3();
const _surfaceTargets: THREE.Object3D[] = [];
const _surfaceHits: THREE.Intersection[] = [];
const _tmpLightPos = new THREE.Vector3(0, 1.5, 0);
const _tmpLightColor = new THREE.Color(0xffbe6b);

// Deterministic PRNG for repeatable organic textures & varied shots
function makeSeededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function safeNormalizeInto(v: THREE.Vector3, out: THREE.Vector3, fx: number, fy: number, fz: number): THREE.Vector3 {
  const lenSq = v.lengthSq();
  if (lenSq > 1e-8 && Number.isFinite(lenSq)) {
    return out.copy(v).multiplyScalar(1 / Math.sqrt(lenSq));
  }
  return out.set(fx, fy, fz);
}

function safeCrossNormalizeInto(
  a: THREE.Vector3,
  b: THREE.Vector3,
  out: THREE.Vector3,
  fallback: THREE.Vector3,
): THREE.Vector3 {
  out.crossVectors(a, b);
  const lenSq = out.lengthSq();
  if (lenSq > 1e-8 && Number.isFinite(lenSq)) {
    return out.multiplyScalar(1 / Math.sqrt(lenSq));
  }
  out.crossVectors(fallback, b);
  const l2 = out.lengthSq();
  if (l2 > 1e-8 && Number.isFinite(l2)) {
    return out.multiplyScalar(1 / Math.sqrt(l2));
  }
  return out.set(1, 0, 0);
}

function generateRandomConeDir(
  axis: THREE.Vector3,
  halfAngleRad: number,
  out: THREE.Vector3,
  rng: () => number,
): THREE.Vector3 {
  // Build orthonormal tangent frame around `axis`
  const f = Math.abs(axis.y) < 0.9 ? _fallbackX.set(0, 1, 0) : _fallbackX.set(1, 0, 0);
  safeCrossNormalizeInto(axis, f, _basisX, _worldZ);
  _basisY.crossVectors(_basisX, axis);
  const u = rng();
  const cosMax = Math.cos(halfAngleRad);
  const cosTheta = 1 - u * (1 - cosMax);
  const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
  const phi = rng() * Math.PI * 2;
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  out.set(
    axis.x * cosTheta + (_basisX.x * cp + _basisY.x * sp) * sinTheta,
    axis.y * cosTheta + (_basisX.y * cp + _basisY.y * sp) * sinTheta,
    axis.z * cosTheta + (_basisX.z * cp + _basisY.z * sp) * sinTheta,
  );
  return safeNormalizeInto(out, out, axis.x, axis.y, axis.z);
}

/**
 * Generates a single 128×128 fractal-noise radial aerosol mist alpha mask ONCE at startup.
 * Linear mask (NoColorSpace) so exact linear oxblood tinting happens inside GLSL with zero sRGB error!
 */
function createMistMaskTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const rng = makeSeededRand(12041);

  // Build small seamless value grid for smooth multi-octave wispy turbulence
  const gridN = 16;
  const g1 = new Float32Array(gridN * gridN);
  for (let i = 0; i < g1.length; i++) g1[i] = rng();
  const sample = (u: number, v: number, freq: number): number => {
    const x = u * freq;
    const y = v * freq;
    const ix = Math.floor(x) % gridN;
    const iy = Math.floor(y) % gridN;
    const ix1 = (ix + 1) % gridN;
    const iy1 = (iy + 1) % gridN;
    const fx = x - Math.floor(x);
    const fy = y - Math.floor(y);
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = g1[iy * gridN + ix];
    const b = g1[iy * gridN + ix1];
    const c = g1[iy1 * gridN + ix];
    const d = g1[iy1 * gridN + ix1];
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  };

  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const u = x / size;
      const r = Math.hypot(nx, ny);
      const radial = Math.max(0, 1 - r);
      const fbm = sample(u, v, 3) * 0.55 + sample(u, v, 7) * 0.30 + sample(u, v, 13) * 0.15;
      const alpha = Math.pow(radial, 1.55) * (0.48 + 0.85 * fbm);
      const byte = Math.max(0, Math.min(255, Math.round(alpha * 255)));
      const idx = (y * size + x) * 4;
      data[idx] = byte; // coverage
      data[idx + 1] = Math.round(Math.min(1, fbm) * 255); // density modulation
      data[idx + 2] = 255;
      data[idx + 3] = byte;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates ONE cached 1024×1024 4×4 ground decal atlas (16 unique organic silhouettes):
 * - Tiles 0–3: round / scalloped near-vertical drips
 * - Tiles 4–7: elongated teardrop & satellite-spine droplets (travel axis = +V / bottom-to-top)
 * - Tiles 8–11: twin-tail streaks & angled linear splatters
 * - Tiles 12–15: directional fan bursts & jagged smears
 * Channel R = fluid depth/thickness (0..1), Channel A = sharp irregular mask.
 */
function createDecalAtlasTexture(): THREE.CanvasTexture {
  const size = 1024;
  const cell = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const drawOrganicBlob = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    pts: number,
    rng: () => number,
    jagged = 0.22,
    alpha = 1.0,
  ) => {
    const p1 = rng() * 6.28;
    const p2 = rng() * 6.28;
    const p3 = rng() * 6.28;
    const p4 = rng() * 6.28;
    ctx.beginPath();
    for (let i = 0; i <= pts; i++) {
      const a = (i / pts) * Math.PI * 2;
      const w =
        1.0 +
        jagged * 0.55 * Math.sin(a * 2 + p1) +
        jagged * 0.45 * Math.cos(a * 3 + p2) +
        jagged * 0.35 * Math.sin(a * 5 + p3) +
        jagged * 0.22 * Math.cos(a * 9 + p4);
      const x = cx + Math.cos(a) * rx * w;
      const y = cy + Math.sin(a) * ry * w;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, Math.max(rx, ry) * 1.15);
    g.addColorStop(0.0, `rgba(255,255,255,${alpha.toFixed(2)})`);
    g.addColorStop(0.62, `rgba(180,180,180,${(alpha * 0.96).toFixed(2)})`);
    g.addColorStop(0.88, `rgba(70,70,70,${(alpha * 0.88).toFixed(2)})`);
    g.addColorStop(1.0, `rgba(25,25,25,0.0)`);
    ctx.fillStyle = g;
    ctx.fill();
  };

  for (let tile = 0; tile < 16; tile++) {
    const col = tile % 4;
    const row = Math.floor(tile / 4);
    const ox = col * cell;
    const oy = row * cell;
    const cx = ox + cell * 0.5;
    const cy = oy + cell * 0.5;
    const rng = makeSeededRand(9100 + tile * 137);

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox + 2, oy + 2, cell - 4, cell - 4);
    ctx.clip();

    if (tile < 4) {
      // Tiles 0..3: round drips & scalloped edge splatters
      const baseR = 54 + rng() * 14;
      drawOrganicBlob(cx, cy, baseR, baseR * (0.9 + rng() * 0.16), 36, rng, tile % 2 === 0 ? 0.18 : 0.34, 1.0);
      const spines = 6 + Math.floor(rng() * 8);
      for (let s = 0; s < spines; s++) {
        const ang = (s / spines) * Math.PI * 2 + (rng() - 0.5) * 0.45;
        const dist = baseR * (1.05 + rng() * 0.48);
        const sr = 3.5 + rng() * 7.5;
        drawOrganicBlob(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, sr, sr * (0.9 + rng() * 0.5), 14, rng, 0.25, 0.92);
      }
    } else if (tile < 8) {
      // Tiles 4..7: elongated teardrop & satellite-spine droplets (head near -Y, tapered tail toward +Y -> maps downrange)
      const headY = oy + 68 + rng() * 14;
      const headRx = 26 + rng() * 10;
      const headRy = 34 + rng() * 12;
      drawOrganicBlob(cx, headY, headRx, headRy, 28, rng, 0.2, 1.0);
      // Tapered spine tail
      const tailLen = 115 + rng() * 35;
      const segs = 12;
      for (let i = 1; i <= segs; i++) {
        const t = i / segs;
        const w = headRx * (1 - t * 0.84) * (0.65 + rng() * 0.4);
        const sx = cx + (rng() - 0.5) * 6 * t;
        const sy = headY + t * tailLen;
        drawOrganicBlob(sx, sy, Math.max(3, w), 10 + rng() * 8, 14, rng, 0.22, 0.95 - t * 0.25);
      }
      // Fine forward satellite specks
      const satCount = 7 + Math.floor(rng() * 6);
      for (let s = 0; s < satCount; s++) {
        const sx = cx + (rng() - 0.5) * (42 + s * 6);
        const sy = headY + 45 + rng() * 135;
        const sr = 2.2 + rng() * 5.2;
        drawOrganicBlob(sx, sy, sr * 0.65, sr * (1.4 + rng() * 1.1), 10, rng, 0.2, 0.85);
      }
    } else if (tile < 12) {
      // Tiles 8..11: twin-tail streaks & angled linear splatters
      const spread = 14 + rng() * 10;
      for (let k = 0; k < 2; k++) {
        const sign = k === 0 ? -1 : 1;
        const startX = cx + sign * (4 + rng() * spread * 0.4);
        const startY = oy + 46 + rng() * 26;
        for (let i = 0; i < 14; i++) {
          const t = i / 13;
          const x = startX + sign * t * spread + (rng() - 0.5) * 8;
          const y = startY + t * (162 + rng() * 18);
          const rx = (11 - t * 7.5) * (0.8 + rng() * 0.45);
          drawOrganicBlob(x, y, Math.max(2.5, rx), Math.max(5, rx * 1.75), 12, rng, 0.24, 0.92 - t * 0.2);
        }
      }
      for (let s = 0; s < 10; s++) {
        const sx = cx + (rng() - 0.5) * 76;
        const sy = oy + 40 + rng() * 186;
        drawOrganicBlob(sx, sy, 2.2 + rng() * 4, 4.5 + rng() * 10, 10, rng, 0.18, 0.82);
      }
    } else {
      // Tiles 12..15: directional fan bursts & jagged smears
      const rays = 5 + Math.floor(rng() * 4);
      for (let r = 0; r < rays; r++) {
        const ang = (r / (rays - 1) - 0.5) * 0.95 + (rng() - 0.5) * 0.18;
        const len = 115 + rng() * 75;
        const startX = cx + (rng() - 0.5) * 18;
        const startY = oy + 50 + rng() * 16;
        for (let i = 0; i < 11; i++) {
          const t = i / 10;
          const px = startX + Math.sin(ang) * t * len;
          const py = startY + Math.cos(ang) * t * len;
          const rw = (12 - t * 8.2) * (0.7 + rng() * 0.5);
          drawOrganicBlob(px, py, Math.max(2.2, rw), Math.max(5, rw * 1.8), 12, rng, 0.28, 0.95 - t * 0.25);
        }
      }
      drawOrganicBlob(cx, oy + 56, 22 + rng() * 8, 28 + rng() * 10, 22, rng, 0.34, 0.98);
    }

    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace; // Linear mask! Color comes strictly from OXBLOOD_LINEAR in GLSL!
  tex.flipY = false; // Exact row/col mapping (row 0 = top -> v 0..0.25)
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// =============================================================================
// GLSL ES 1.00 SHADERS (strictly portable, NO dFdx/dFdy, NO isnan, Linear RGB!)
// =============================================================================

const NOISE_GLSL = /* glsl */ `
float ch12Hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float ch12Noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = ch12Hash21(i);
  float b = ch12Hash21(i + vec2(1.0, 0.0));
  float c = ch12Hash21(i + vec2(0.0, 1.0));
  float d = ch12Hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float ch12Fbm4(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += amp * ch12Noise(p);
    p = rot * p * 2.07 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return v;
}

vec3 ch12Sanitize(vec3 c) {
  return clamp(c, vec3(0.0), vec3(6.0));
}
`;

// Tier 1: Pressurized Micro-Mist billboard ShaderMaterial
const MIST_VERT = /* glsl */ `
attribute float aOpacity;
attribute float aDeox;
varying vec2 vUv;
varying float vOpacity;
varying float vDeox;
void main() {
  vUv = uv;
  vOpacity = aOpacity;
  vDeox = aDeox;
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MIST_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMask;
uniform float uDarkness;
varying vec2 vUv;
varying float vOpacity;
varying float vDeox;
void main() {
  vec4 m = texture2D(uMask, vUv);
  float a = m.a * vOpacity;
  if (a < 0.004) discard;
  vec3 thinRuby = vec3(0.205, 0.0036, 0.0056);
  vec3 midBurg = vec3(0.043, 0.0012, 0.0021);
  vec3 dried = vec3(0.022, 0.0027, 0.0018);
  vec3 col = mix(thinRuby, midBurg, clamp(m.g * 0.95 + 0.15, 0.0, 1.0));
  // Post-mortem deoxygenated darkening (~0.7x luminance, browner shift)
  col = mix(col, dried * 0.72, clamp(vDeox * 0.78, 0.0, 1.0));
  col *= (1.0 - vDeox * 0.30);
  col /= max(uDarkness, 0.5);
  gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(4.0)), clamp(a, 0.0, 0.85));
}
`;

// Tier 2 & 3: Velocity-stretched fluid spray ribbons & fine heavy drops
const STREAK_VERT = /* glsl */ `
attribute float aOpacity;
attribute float aDeox;
varying vec2 vUv;
varying float vOpacity;
varying float vDeox;
void main() {
  vUv = uv;
  vOpacity = aOpacity;
  vDeox = aDeox;
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STREAK_FRAG = /* glsl */ `
precision highp float;
uniform float uDarkness;
varying vec2 vUv;
varying float vOpacity;
varying float vDeox;
void main() {
  // Tapered teardrop fluid ribbon: rounded forward head (v=1), razor-fine tail (v=0)
  float x = (vUv.x - 0.5) * 2.0;
  float y = vUv.y;
  float widthProfile = mix(0.28, 1.0, smoothstep(0.0, 0.82, y)) * smoothstep(1.0, 0.86, y);
  float crossMask = smoothstep(max(0.04, widthProfile), max(0.0, widthProfile - 0.28), abs(x));
  float lenMask = smoothstep(0.0, 0.18, y) * smoothstep(1.0, 0.90, y);
  float alpha = crossMask * lenMask * vOpacity;
  if (alpha < 0.01) discard;

  vec3 deepOx = vec3(0.0085, 0.0006, 0.0009);
  vec3 midBurg = vec3(0.043, 0.0012, 0.0021);
  vec3 rubyRim = vec3(0.205, 0.0036, 0.0056);
  float edge = clamp(abs(x) / max(widthProfile, 0.08), 0.0, 1.0);
  vec3 col = mix(deepOx, midBurg, 0.45 + 0.35 * (1.0 - y));
  col = mix(col, rubyRim, pow(max(edge, 1e-5), 2.2) * 0.55);
  col = mix(col, vec3(0.022, 0.0027, 0.0018) * 0.72, vDeox * 0.65);
  col /= max(uDarkness, 0.5);
  gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(4.0)), clamp(alpha, 0.0, 0.96));
}
`;

// 4×4 Ground Decal Atlas ShaderMaterial (single draw-call InstancedMesh!)
const DECAL_VERT = /* glsl */ `
attribute float aTileIndex;
attribute float aOpacity;
attribute float aAge;
varying vec2 vAtlasUv;
varying float vOpacity;
varying float vAge;
void main() {
  float idx = floor(clamp(aTileIndex, 0.0, 15.0) + 0.5);
  float col = mod(idx, 4.0);
  float row = floor(idx / 4.0);
  // Inset slightly inside cell to prevent bilinear bleed across neighbors
  vec2 insetUv = clamp(uv, vec2(0.015), vec2(0.985));
  vAtlasUv = (insetUv + vec2(col, row)) * 0.25;
  vOpacity = aOpacity;
  vAge = aAge;
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DECAL_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uAtlas;
uniform float uDarkness;
varying vec2 vAtlasUv;
varying float vOpacity;
varying float vAge;
void main() {
  vec4 s = texture2D(uAtlas, vAtlasUv);
  float a = smoothstep(0.18, 0.52, s.a) * vOpacity;
  if (a < 0.01) discard;
  float depth = s.r;
  vec3 deepOx = vec3(0.0085, 0.0006, 0.0009);
  vec3 midBurg = vec3(0.043, 0.0012, 0.0021);
  vec3 thinRuby = vec3(0.205, 0.0036, 0.0056);
  vec3 driedEdge = vec3(0.022, 0.0027, 0.0018);

  vec3 col = mix(thinRuby, midBurg, smoothstep(0.18, 0.58, depth));
  col = mix(col, deepOx, smoothstep(0.55, 0.94, depth));
  float dryMix = smoothstep(20.0, 55.0, vAge) * (1.0 - depth * 0.45);
  col = mix(col, driedEdge, dryMix * 0.85);
  col /= max(uDarkness, 0.5);
  gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(4.0)), clamp(a, 0.0, 0.95));
}
`;

// Wet Drag Smear ShaderMaterial (single draw-call InstancedMesh at y=0.003)
const SMEAR_VERT = /* glsl */ `
attribute float aOpacity;
attribute float aAge;
varying vec2 vUv;
varying float vOpacity;
varying float vAge;
void main() {
  vUv = uv;
  vOpacity = aOpacity;
  vAge = aAge;
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SMEAR_FRAG = /* glsl */ `
precision highp float;
uniform float uDarkness;
varying vec2 vUv;
varying float vOpacity;
varying float vAge;
${NOISE_GLSL}
void main() {
  float x = (vUv.x - 0.5) * 2.0;
  float streak = ch12Noise(vec2(vUv.x * 9.0, vUv.y * 2.2));
  float crossMask = smoothstep(1.0, 0.25, abs(x)) * (0.45 + 0.55 * streak);
  float lenMask = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
  float alpha = crossMask * lenMask * vOpacity;
  if (alpha < 0.008) discard;
  vec3 col = mix(vec3(0.043, 0.0012, 0.0021), vec3(0.011, 0.0012, 0.0016), clamp(streak, 0.0, 1.0));
  col = mix(col, vec3(0.022, 0.0027, 0.0018), smoothstep(20.0, 50.0, vAge) * 0.75);
  col /= max(uDarkness, 0.5);
  gl_FragColor = vec4(ch12Sanitize(col), clamp(alpha, 0.0, 0.62));
}
`;

// Bone-Locked Surface Wound Shader (core jagged tear + time-grown soak ring + gravity drip trickle!)
const WOUND_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize((modelMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WOUND_FRAG = /* glsl */ `
precision highp float;
uniform float uAge;
uniform float uSeed;
uniform float uIsExit;
uniform float uAliveAtHit;
uniform float uSoakRate;
uniform float uDripLen;
uniform vec2 uDripDir;
uniform float uDarkness;
uniform float uGloss;
uniform vec3 uMuzzleLightPos;
uniform vec3 uMuzzleLightColor;
uniform float uMuzzleLightIntensity;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
${NOISE_GLSL}
void main() {
  vec2 p = (vUv - 0.5) * 2.0; // -1..1
  vec2 wp = p * 2.6 + vec2(uSeed * 13.7, uSeed * 7.3);
  vec2 warp = vec2(ch12Fbm4(wp), ch12Fbm4(wp + vec2(5.2, 1.3))) - 0.5;
  vec2 q = p + warp * 0.24;

  // 1. Core jagged trauma tear (entry ~1.2–2.2cm, exit ~2.6–4.8cm scaled inside quad)
  float tearRadius = mix(0.16, 0.29, uIsExit);
  float tearDist = length(q * vec2(1.0, 0.88)) - warp.x * 0.08;
  float tearMask = smoothstep(tearRadius + 0.04, tearRadius - 0.03, tearDist);

  // 2. Time-grown asymmetric wet fabric/skin soak ring (3..18s, slows down post-mortem!)
  float flowFactor = mix(0.45, 1.0, uAliveAtHit) * uSoakRate;
  float soakT = clamp(uAge * flowFactor / 16.0, 0.0, 1.0);
  float soakRadius = mix(tearRadius * 1.35, mix(0.56, 0.78, uIsExit), 1.0 - pow(max(1.0 - soakT, 1e-5), 2.1));
  float soakField = soakRadius - length(q * vec2(1.0, 0.96)) + warp.y * 0.14;
  float soakMask = smoothstep(-0.04, 0.06, soakField);

  // 3. Downhill gravity drip trickle projected strictly in local tangent plane!
  float dLen = max(0.0, uDripLen) * 0.82;
  vec2 dir = normalize(length(uDripDir) > 1e-4 ? uDripDir : vec2(0.0, -1.0));
  vec2 perp = vec2(-dir.y, dir.x);
  float along = dot(p, dir);
  float across = dot(p, perp);
  float dripWidth = mix(0.055, 0.022, clamp(along / max(dLen, 0.05), 0.0, 1.0));
  float wob = (ch12Noise(vec2(along * 8.0, uSeed * 9.0)) - 0.5) * 0.035;
  float dripMask = smoothstep(dripWidth, dripWidth * 0.35, abs(across - wob))
    * smoothstep(0.02, 0.12, along)
    * smoothstep(dLen + 0.04, dLen - 0.06, along)
    * step(0.015, dLen);

  float combined = max(soakMask, dripMask * 0.92);
  if (combined < 0.01 && tearMask < 0.01) discard;

  vec3 coreCol = vec3(0.0045, 0.0004, 0.0006); // #120304 deep trauma tear
  vec3 soakCol = vec3(0.011, 0.0012, 0.0016); // dark soaked oxblood fabric
  vec3 rimCol = vec3(0.043, 0.0012, 0.0021);
  vec3 dryCol = vec3(0.022, 0.0027, 0.0018);

  vec3 col = mix(rimCol, soakCol, smoothstep(-0.01, 0.14, soakField));
  col = mix(col, soakCol * 0.82, dripMask * (1.0 - tearMask));
  col = mix(col, dryCol, smoothstep(22.0, 52.0, uAge) * 0.55);
  col = mix(col, coreCol, tearMask);
  col /= max(uDarkness, 0.5);

  // Subtle wet specular sheen across soaked area & drip bead (low roughness!)
  vec3 V = normalize(cameraPosition - vWorldPos + vec3(1e-5));
  vec3 N = normalize(vWorldNormal + vec3(0.0, 1e-5, 0.0));
  vec3 Lkey = normalize(vec3(0.45, 0.82, 0.35));
  vec3 Hkey = normalize(Lkey + V + vec3(1e-5));
  float wetSpec = pow(max(dot(N, Hkey), 0.0), 48.0) * 0.30 * uGloss * (soakMask + dripMask);
  // Live muzzle flash glint on wet chest/head wounds
  vec3 toMuz = uMuzzleLightPos - vWorldPos;
  float muzDist = max(length(toMuz), 0.25);
  vec3 Lmuz = toMuz / muzDist;
  vec3 Hmuz = normalize(Lmuz + V + vec3(1e-5));
  float muzSpec = pow(max(dot(N, Hmuz), 0.0), 56.0) * uMuzzleLightIntensity * 0.45 * uGloss / (1.0 + muzDist * muzDist * 0.22);
  col += vec3(0.95, 0.96, 1.0) * wetSpec + uMuzzleLightColor * muzSpec;

  float alpha = clamp(max(tearMask * 0.99, max(soakMask * 0.93, dripMask * 0.90)), 0.0, 0.98);
  gl_FragColor = vec4(ch12Sanitize(col), alpha);
}
`;

// GLSL ES 1.00 Liquid Floor Pool Shader (domain-warped FBM, tight meniscus lip, Beer-Lambert depth, finite-diff normals, live muzzle glint!)
const POOL_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const POOL_FRAG = /* glsl */ `
precision highp float;
uniform float uSeed;
uniform float uAge;
uniform float uDarkness;
uniform float uGloss;
uniform vec3 uMuzzleLightPos;
uniform vec3 uMuzzleLightColor;
uniform float uMuzzleLightIntensity;
varying vec2 vUv;
varying vec3 vWorldPos;
${NOISE_GLSL}

float evalPoolField(vec2 p, float seed) {
  vec2 sp = p * 2.1 + vec2(seed * 19.3, seed * 31.7);
  vec2 warp = vec2(
    ch12Fbm4(sp + vec2(1.7, 9.2)),
    ch12Fbm4(sp + vec2(8.3, 2.8))
  ) - 0.5;
  vec2 q = p + warp * 0.42;
  float lobeNoise = ch12Fbm4(q * 2.6 + vec2(seed * 7.1, -seed * 4.9)) - 0.5;
  float microRipple = (ch12Noise(q * 11.0 + vec2(seed * 3.7)) - 0.5) * 0.035;
  return 1.0 - length(q * vec2(1.0, 0.94)) + lobeNoise * 0.32 + microRipple;
}

void main() {
  vec2 p = (vUv - 0.5) * 2.08;
  float edge = 0.24;
  float hC = evalPoolField(p, uSeed);
  // Crisp surface-tension meniscus lip (zero fuzzy airbrush!)
  float alpha = smoothstep(edge - 0.014, edge + 0.008, hC);
  if (alpha < 0.005) discard;

  float depth = smoothstep(edge, edge + 0.24, hC);
  float thickBody = smoothstep(edge + 0.20, edge + 0.62, hC);

  // Finite-difference wet heightfield normal (NO dFdx/dFdy WebGL1 risk!)
  float eps = 0.008;
  float hX = evalPoolField(p + vec2(eps, 0.0), uSeed);
  float hY = evalPoolField(p + vec2(0.0, eps), uSeed);
  // Build raised rounded meniscus lip profile so curved rim catches razor-sharp highlights!
  float rimC = smoothstep(edge - 0.005, edge + 0.055, hC);
  float rimX = smoothstep(edge - 0.005, edge + 0.055, hX);
  float rimY = smoothstep(edge - 0.005, edge + 0.055, hY);
  float dHdx = ((rimX - rimC) * 0.055 + (hX - hC) * 0.006) / eps;
  float dHdz = ((rimY - rimC) * 0.055 + (hY - hC) * 0.006) / eps;
  vec3 rawN = vec3(-dHdx, 1.0, -dHdz);
  float nLen = length(rawN);
  vec3 N = nLen > 1e-4 ? rawN / nLen : vec3(0.0, 1.0, 0.0);

  // Calibrated LINEAR RGB Beer-Lambert absorption gradient (deep oxblood -> mid burgundy -> ruby rim)
  vec3 deepOx = vec3(0.0085, 0.0006, 0.0009);
  vec3 midBurg = vec3(0.043, 0.0012, 0.0021);
  vec3 thinRuby = vec3(0.205, 0.0036, 0.0056);
  vec3 driedEdge = vec3(0.022, 0.0027, 0.0018);

  vec3 col = mix(thinRuby, midBurg, smoothstep(0.0, 0.42, depth));
  col = mix(col, deepOx, smoothstep(0.32, 0.88, depth + thickBody * 0.25));
  // Subtle coagulation edge darkening over 28–55s
  float coagT = clamp((uAge - 28.0) / 27.0, 0.0, 1.0);
  float outerBand = 1.0 - smoothstep(0.02, 0.55, depth);
  col = mix(col, driedEdge, coagT * (0.35 + 0.65 * outerBand));
  col /= max(uDarkness, 0.5);

  // View vector & crisp GGX/Blinn-Phong wet specular sheen (roughness ≈ 0.05–0.08!)
  vec3 rawV = cameraPosition - vWorldPos;
  float vLen = length(rawV);
  vec3 V = vLen > 1e-4 ? rawV / vLen : vec3(0.0, 1.0, 0.0);
  float fresnel = 0.04 + 0.96 * pow(max(1.0 - max(dot(N, V), 0.0), 1e-5), 5.0);
  float dryGlossFade = 1.0 - coagT * 0.45;

  // 1. Overhead sky/key light crisp tight wet gleam (never washes flat center pale grey!)
  vec3 Lkey = normalize(vec3(0.38, 0.84, 0.38));
  vec3 Hkey = normalize(Lkey + V + vec3(1e-5));
  float specKey = pow(max(dot(N, Hkey), 0.0), 260.0) * 0.85;
  vec3 Lfill = normalize(vec3(-0.42, 0.72, -0.55));
  vec3 Hfill = normalize(Lfill + V + vec3(1e-5));
  float specFill = pow(max(dot(N, Hfill), 0.0), 240.0) * 0.14;
  float envSheen = fresnel * 0.055 * (0.4 + 0.6 * (1.0 - depth));
  col += vec3(0.92, 0.95, 1.0) * (specKey + specFill + envSheen) * uGloss * dryGlossFade;

  // 2. Live Ch.8 muzzlePointLight crisp amber specular glint across curved wet meniscus lip!
  // Blood absorbs diffuse light heavily (Beer-Lambert) — keep diffuse tiny so interior stays deep oxblood!
  vec3 toMuz = uMuzzleLightPos - vWorldPos;
  float muzDist = max(length(toMuz), 0.25);
  vec3 Lmuz = toMuz / muzDist;
  vec3 Hmuz = normalize(Lmuz + V + vec3(1e-5));
  float ndhM = max(dot(N, Hmuz), 0.0);
  float muzAtten = 1.0 / (1.0 + muzDist * muzDist * 0.48);
  float muzRim = (0.35 + 1.15 * (1.0 - depth));
  float muzSpec = pow(ndhM, 180.0) * clamp(uMuzzleLightIntensity, 0.0, 10.0) * 0.58 * muzRim * uGloss * muzAtten;
  float muzDiff = max(dot(N, Lmuz), 0.0) * clamp(uMuzzleLightIntensity, 0.0, 10.0) * 0.008 * muzAtten;
  col += uMuzzleLightColor * (muzSpec + muzDiff);

  // Subtle meniscus rim darkening contact shadow
  float finalAlpha = clamp(alpha * mix(0.90, 0.99, depth), 0.0, 0.995);
  gl_FragColor = vec4(ch12Sanitize(col), finalAlpha);
}
`;

export class BloodSystem {
  private readonly scene: THREE.Scene;
  private config: Ch12BloodConfig = { ...DEFAULT_CH12_CONFIG };
  private rng = makeSeededRand(20261212);

  // Tier 1: Mist aerosol cloud (InstancedMesh, MAX = 180)
  private readonly mistTex: THREE.CanvasTexture;
  private readonly mistGeo: THREE.PlaneGeometry;
  private readonly mistMat: THREE.ShaderMaterial;
  private readonly mistMesh: THREE.InstancedMesh;
  private readonly mistOpacities: Float32Array;
  private readonly mistDeox: Float32Array;
  private readonly mistOpacityAttr: THREE.InstancedBufferAttribute;
  private readonly mistDeoxAttr: THREE.InstancedBufferAttribute;
  private readonly mistPool: MistParticle[] = [];
  private mistCursor = 0;

  // Tier 2: Velocity-stretched fluid spray ribbons (InstancedMesh, MAX = 260)
  // Tier 3: Sparse heavy drops (InstancedMesh, MAX = 90)
  private readonly streakGeo: THREE.PlaneGeometry;
  private readonly streakMat: THREE.ShaderMaterial;
  private readonly streakMesh: THREE.InstancedMesh;
  private readonly streakOpacities: Float32Array;
  private readonly streakDeox: Float32Array;
  private readonly streakOpacityAttr: THREE.InstancedBufferAttribute;
  private readonly streakDeoxAttr: THREE.InstancedBufferAttribute;
  private readonly streakPool: StreakParticle[] = [];
  private streakCursor = 0;

  private readonly dropMesh: THREE.InstancedMesh;
  private readonly dropOpacities: Float32Array;
  private readonly dropDeox: Float32Array;
  private readonly dropOpacityAttr: THREE.InstancedBufferAttribute;
  private readonly dropDeoxAttr: THREE.InstancedBufferAttribute;
  private readonly dropPool: StreakParticle[] = [];
  private dropCursor = 0;

  // 4×4 Procedural Ground Decal Atlas (single draw-call InstancedMesh, MAX = 180)
  private readonly decalAtlas: THREE.CanvasTexture;
  private readonly decalGeo: THREE.PlaneGeometry;
  private readonly decalMat: THREE.ShaderMaterial;
  private readonly decalMesh: THREE.InstancedMesh;
  private readonly decalTiles: Float32Array;
  private readonly decalOpacities: Float32Array;
  private readonly decalAges: Float32Array;
  private readonly decalTileAttr: THREE.InstancedBufferAttribute;
  private readonly decalOpacityAttr: THREE.InstancedBufferAttribute;
  private readonly decalAgeAttr: THREE.InstancedBufferAttribute;
  private readonly decals: DecalSlot[] = [];
  private decalCursor = 0;

  // Wet Drag Smears (single draw-call InstancedMesh, MAX = 40)
  private readonly smearGeo: THREE.PlaneGeometry;
  private readonly smearMat: THREE.ShaderMaterial;
  private readonly smearMesh: THREE.InstancedMesh;
  private readonly smearOpacities: Float32Array;
  private readonly smearAges: Float32Array;
  private readonly smearOpacityAttr: THREE.InstancedBufferAttribute;
  private readonly smearAgeAttr: THREE.InstancedBufferAttribute;
  private readonly smears: SmearSlot[] = [];
  private smearCursor = 0;
  private readonly boneSmearMap = new Map<number, BoneSmearState>();

  // Bone-locked Surface Wounds (pre-allocated pool of 72 reusable meshes!)
  private readonly woundGeo: THREE.PlaneGeometry;
  private readonly wounds: WoundSlot[] = [];
  private woundCursor = 0;

  // GLSL ES 1.00 Liquid Floor Pools (MAX = 8, up to 2 per corpse!)
  private readonly poolGeo: THREE.PlaneGeometry;
  private readonly pools: PoolSlot[] = [];
  private poolCursor = 0;

  // Live muzzle light uniform mirror (updated every frame from Ch.8 MuzzleVfxSystem)
  private muzzleLightPos = new THREE.Vector3(0, 1.5, 0);
  private muzzleLightColor = new THREE.Color(0xffbe6b);
  private muzzleLightIntensity = 0;

  // Cached telemetry counts
  private lastActiveMist = 0;
  private lastActiveStreaks = 0;
  private lastActiveDrops = 0;
  private totalDecalsUsed = 0;
  private totalSmearsUsed = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // 1. Tier 1 Mist (128×128 linear fractal mask)
    this.mistTex = createMistMaskTexture();
    this.mistGeo = new THREE.PlaneGeometry(1, 1);
    this.mistOpacities = new Float32Array(MAX_BLOOD_MIST);
    this.mistDeox = new Float32Array(MAX_BLOOD_MIST);
    this.mistOpacityAttr = new THREE.InstancedBufferAttribute(this.mistOpacities, 1);
    this.mistDeoxAttr = new THREE.InstancedBufferAttribute(this.mistDeox, 1);
    this.mistOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    this.mistDeoxAttr.setUsage(THREE.DynamicDrawUsage);
    this.mistGeo.setAttribute('aOpacity', this.mistOpacityAttr);
    this.mistGeo.setAttribute('aDeox', this.mistDeoxAttr);
    this.mistMat = new THREE.ShaderMaterial({
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      uniforms: {
        uMask: { value: this.mistTex },
        uDarkness: { value: this.config.absorptionDarkness },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.mistMesh = new THREE.InstancedMesh(this.mistGeo, this.mistMat, MAX_BLOOD_MIST);
    this.mistMesh.frustumCulled = false;
    this.mistMesh.renderOrder = 22;
    this.mistMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_BLOOD_MIST; i++) {
      this.mistMesh.setMatrixAt(i, _zeroMat);
      this.mistPool.push({
        active: false, age: 0, maxAge: 0.3, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        startScale: 0.04, endScale: 0.35, rot: 0, peakOpacity: 0.4, deox: 0,
      });
    }
    this.mistMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.mistMesh);

    // 2. Tier 2 Velocity-Stretched Spray Jets
    this.streakGeo = new THREE.PlaneGeometry(1, 1);
    this.streakOpacities = new Float32Array(MAX_BLOOD_STREAKS);
    this.streakDeox = new Float32Array(MAX_BLOOD_STREAKS);
    this.streakOpacityAttr = new THREE.InstancedBufferAttribute(this.streakOpacities, 1);
    this.streakDeoxAttr = new THREE.InstancedBufferAttribute(this.streakDeox, 1);
    this.streakOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    this.streakDeoxAttr.setUsage(THREE.DynamicDrawUsage);
    this.streakGeo.setAttribute('aOpacity', this.streakOpacityAttr);
    this.streakGeo.setAttribute('aDeox', this.streakDeoxAttr);
    this.streakMat = new THREE.ShaderMaterial({
      vertexShader: STREAK_VERT,
      fragmentShader: STREAK_FRAG,
      uniforms: {
        uDarkness: { value: this.config.absorptionDarkness },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.streakMesh = new THREE.InstancedMesh(this.streakGeo, this.streakMat, MAX_BLOOD_STREAKS);
    this.streakMesh.frustumCulled = false;
    this.streakMesh.renderOrder = 21;
    this.streakMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_BLOOD_STREAKS; i++) {
      this.streakMesh.setMatrixAt(i, _zeroMat);
      this.streakPool.push({
        active: false, age: 0, maxAge: 1.0, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        width: 0.005, deox: 0, isHeavyDrop: false,
      });
    }
    this.streakMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.streakMesh);

    // 3. Tier 3 Sparse Heavy Droplets (tiny dark 2.5–5.5 mm fluid drops, sharing ribbon shader!)
    const dropGeo = new THREE.PlaneGeometry(1, 1);
    this.dropOpacities = new Float32Array(MAX_BLOOD_DROPS);
    this.dropDeox = new Float32Array(MAX_BLOOD_DROPS);
    this.dropOpacityAttr = new THREE.InstancedBufferAttribute(this.dropOpacities, 1);
    this.dropDeoxAttr = new THREE.InstancedBufferAttribute(this.dropDeox, 1);
    this.dropOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    this.dropDeoxAttr.setUsage(THREE.DynamicDrawUsage);
    dropGeo.setAttribute('aOpacity', this.dropOpacityAttr);
    dropGeo.setAttribute('aDeox', this.dropDeoxAttr);
    this.dropMesh = new THREE.InstancedMesh(dropGeo, this.streakMat, MAX_BLOOD_DROPS);
    this.dropMesh.frustumCulled = false;
    this.dropMesh.renderOrder = 21;
    this.dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_BLOOD_DROPS; i++) {
      this.dropMesh.setMatrixAt(i, _zeroMat);
      this.dropPool.push({
        active: false, age: 0, maxAge: 1.2, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        width: 0.0038, deox: 0, isHeavyDrop: true,
      });
    }
    this.dropMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.dropMesh);

    // 4. 4×4 Procedural Ground Decal Atlas (single draw-call InstancedMesh!)
    this.decalAtlas = createDecalAtlasTexture();
    this.decalGeo = new THREE.PlaneGeometry(1, 1);
    this.decalGeo.rotateX(-Math.PI * 0.5); // Lies strictly flat in XZ plane, length along +Z!
    this.decalTiles = new Float32Array(MAX_BLOOD_DECALS);
    this.decalOpacities = new Float32Array(MAX_BLOOD_DECALS);
    this.decalAges = new Float32Array(MAX_BLOOD_DECALS);
    this.decalTileAttr = new THREE.InstancedBufferAttribute(this.decalTiles, 1);
    this.decalOpacityAttr = new THREE.InstancedBufferAttribute(this.decalOpacities, 1);
    this.decalAgeAttr = new THREE.InstancedBufferAttribute(this.decalAges, 1);
    this.decalTileAttr.setUsage(THREE.DynamicDrawUsage);
    this.decalOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    this.decalAgeAttr.setUsage(THREE.DynamicDrawUsage);
    this.decalGeo.setAttribute('aTileIndex', this.decalTileAttr);
    this.decalGeo.setAttribute('aOpacity', this.decalOpacityAttr);
    this.decalGeo.setAttribute('aAge', this.decalAgeAttr);
    this.decalMat = new THREE.ShaderMaterial({
      vertexShader: DECAL_VERT,
      fragmentShader: DECAL_FRAG,
      uniforms: {
        uAtlas: { value: this.decalAtlas },
        uDarkness: { value: this.config.absorptionDarkness },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.decalMesh = new THREE.InstancedMesh(this.decalGeo, this.decalMat, MAX_BLOOD_DECALS);
    this.decalMesh.frustumCulled = false;
    this.decalMesh.renderOrder = 2;
    this.decalMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_BLOOD_DECALS; i++) {
      this.decalMesh.setMatrixAt(i, _zeroMat);
      this.decals.push({ active: false, age: 0, opacity: 0, tileIndex: 0 });
    }
    this.decalMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.decalMesh);

    // 5. Wet Drag Smears (single draw-call InstancedMesh at y = 0.003)
    this.smearGeo = new THREE.PlaneGeometry(1, 1);
    this.smearGeo.rotateX(-Math.PI * 0.5);
    this.smearOpacities = new Float32Array(MAX_BLOOD_SMEARS);
    this.smearAges = new Float32Array(MAX_BLOOD_SMEARS);
    this.smearOpacityAttr = new THREE.InstancedBufferAttribute(this.smearOpacities, 1);
    this.smearAgeAttr = new THREE.InstancedBufferAttribute(this.smearAges, 1);
    this.smearOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    this.smearAgeAttr.setUsage(THREE.DynamicDrawUsage);
    this.smearGeo.setAttribute('aOpacity', this.smearOpacityAttr);
    this.smearGeo.setAttribute('aAge', this.smearAgeAttr);
    this.smearMat = new THREE.ShaderMaterial({
      vertexShader: SMEAR_VERT,
      fragmentShader: SMEAR_FRAG,
      uniforms: {
        uDarkness: { value: this.config.absorptionDarkness },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.smearMesh = new THREE.InstancedMesh(this.smearGeo, this.smearMat, MAX_BLOOD_SMEARS);
    this.smearMesh.frustumCulled = false;
    this.smearMesh.renderOrder = 3;
    this.smearMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_BLOOD_SMEARS; i++) {
      this.smearMesh.setMatrixAt(i, _zeroMat);
      this.smears.push({ active: false, age: 0, opacity: 0 });
    }
    this.smearMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.smearMesh);

    // 6. Bone-Locked Surface Wounds (72 pre-allocated reusable meshes, zero per-shot alloc!)
    this.woundGeo = new THREE.PlaneGeometry(0.165, 0.165);
    for (let i = 0; i < MAX_TOTAL_WOUNDS; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: WOUND_VERT,
        fragmentShader: WOUND_FRAG,
        uniforms: {
          uAge: { value: 0 },
          uSeed: { value: (i * 0.6180339) % 1 },
          uIsExit: { value: 0 },
          uAliveAtHit: { value: 1 },
          uSoakRate: { value: 1.0 },
          uDripLen: { value: 0 },
          uDripDir: { value: new THREE.Vector2(0, -1) },
          uDarkness: { value: this.config.absorptionDarkness },
          uGloss: { value: this.config.poolWetGloss },
          uMuzzleLightPos: { value: this.muzzleLightPos },
          uMuzzleLightColor: { value: this.muzzleLightColor },
          uMuzzleLightIntensity: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(this.woundGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 8;
      this.wounds.push({
        active: false,
        entityId: -1,
        boneGroup: null,
        bodyPart: 'torso',
        isExit: false,
        aliveWhenHit: true,
        age: 0,
        dripLength: 0,
        dripDirX: 0,
        dripDirY: -1,
        localNormal: new THREE.Vector3(0, 0, 1),
        localPos: new THREE.Vector3(),
        mesh,
        mat,
      });
    }

    // 7. GLSL ES 1.00 Liquid Floor Pools (8 pre-allocated slots, zero per-corpse alloc!)
    this.poolGeo = new THREE.PlaneGeometry(1, 1);
    this.poolGeo.rotateX(-Math.PI * 0.5);
    for (let i = 0; i < MAX_BLOOD_POOLS_CH12; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: POOL_VERT,
        fragmentShader: POOL_FRAG,
        uniforms: {
          uSeed: { value: i * 1.73 + 0.37 },
          uAge: { value: 0 },
          uDarkness: { value: this.config.absorptionDarkness },
          uGloss: { value: this.config.poolWetGloss },
          uMuzzleLightPos: { value: this.muzzleLightPos },
          uMuzzleLightColor: { value: this.muzzleLightColor },
          uMuzzleLightIntensity: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      const mesh = new THREE.Mesh(this.poolGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 4 + i * 0.01;
      mesh.position.set(0, getRingFloorY(BLOOD_POOL_BASE_Y, i, BLOOD_POOL_STEP_Y), 0);
      scene.add(mesh);
      this.pools.push({
        active: false,
        entityId: -1,
        boneGroup: null,
        bodyPart: 'torso',
        age: 0,
        maxRadiusM: 0.55,
        seed: i * 1.73 + 0.37,
        x: 0,
        z: 0,
        curRadius: 0.045,
        mesh,
        mat,
      });
    }
  }

  public setConfig(partial: Partial<Ch12BloodConfig>): void {
    this.config = { ...this.config, ...partial };
    this.mistMat.uniforms.uDarkness.value = this.config.absorptionDarkness;
    this.streakMat.uniforms.uDarkness.value = this.config.absorptionDarkness;
    this.decalMat.uniforms.uDarkness.value = this.config.absorptionDarkness;
    this.smearMat.uniforms.uDarkness.value = this.config.absorptionDarkness;
    for (let i = 0; i < this.wounds.length; i++) {
      this.wounds[i].mat.uniforms.uDarkness.value = this.config.absorptionDarkness;
      this.wounds[i].mat.uniforms.uGloss.value = this.config.poolWetGloss;
    }
    for (let i = 0; i < this.pools.length; i++) {
      this.pools[i].mat.uniforms.uDarkness.value = this.config.absorptionDarkness;
      this.pools[i].mat.uniforms.uGloss.value = this.config.poolWetGloss;
    }
  }

  public getConfig(): Ch12BloodConfig {
    return { ...this.config };
  }

  public resetConfig(): Ch12BloodConfig {
    this.setConfig(DEFAULT_CH12_CONFIG);
    return this.getConfig();
  }

  public syncMuzzleLight(light: THREE.PointLight): void {
    if (light.intensity > 0.001) {
      light.getWorldPosition(this.muzzleLightPos);
      this.muzzleLightColor.copy(light.color);
      this.muzzleLightIntensity = Math.min(8.0, light.intensity);
    } else {
      this.muzzleLightIntensity = 0;
    }
    for (let i = 0; i < this.pools.length; i++) {
      const u = this.pools[i].mat.uniforms;
      u.uMuzzleLightPos.value.copy(this.muzzleLightPos);
      u.uMuzzleLightColor.value.copy(this.muzzleLightColor);
      u.uMuzzleLightIntensity.value = this.muzzleLightIntensity;
    }
    for (let i = 0; i < this.wounds.length; i++) {
      if (!this.wounds[i].active) continue;
      const u = this.wounds[i].mat.uniforms;
      u.uMuzzleLightPos.value.copy(this.muzzleLightPos);
      u.uMuzzleLightColor.value.copy(this.muzzleLightColor);
      u.uMuzzleLightIntensity.value = this.muzzleLightIntensity;
    }
  }

  /**
   * Unified directional wound entry / exit emitter wired straight to Ch.8 ballistics!
   */
  public onBallisticWound(ev: BallisticWoundEvent): THREE.Vector3 {
    const spec = computeWoundBurstSpec(
      ev.bodyPart,
      ev.isExit,
      ev.isAlive,
      ev.keRatio,
      this.config,
    );
    const boneVel = ev.boneWorldVel ?? _tmpBoneVel.set(0, 0, 0);
    const deox = spec.deoxygenated ? 1.0 : 0.0;

    // 1. Attach bone-locked soaked wound decal (always reused from pre-allocated pool!)
    const localPos = this.spawnBoneWound(
      ev.entityId,
      ev.boneGroup,
      ev.hitWorldPos,
      ev.hitWorldNormal,
      ev.bodyPart,
      ev.isExit,
      ev.isAlive,
    );

    // Cone central direction: exit follows bulletDir forward, entry splashes back along outward normal
    if (ev.isExit) {
      safeNormalizeInto(ev.bulletDir, _dir, 0, 0, -1);
    } else {
      safeNormalizeInto(ev.hitWorldNormal, _dir, 0, 0, 1);
    }

    // 2. Tier 1: Pressurized Micro-Mist (inherits v_bone, rapid drag 8.5/s!)
    for (let i = 0; i < spec.mistCount; i++) {
      const m = this.mistPool[this.mistCursor];
      this.mistCursor = (this.mistCursor + 1) % MAX_BLOOD_MIST;
      generateRandomConeDir(_dir, spec.coneHalfAngleRad * 1.15, _fwd, this.rng);
      const spd = spec.mistSpeedMin + this.rng() * (spec.mistSpeedMax - spec.mistSpeedMin);
      m.active = true;
      m.age = 0;
      m.maxAge = 0.16 + this.rng() * 0.26;
      m.pos.copy(ev.hitWorldPos).addScaledVector(_dir, 0.015 + this.rng() * 0.04);
      m.vel.set(
        boneVel.x + _fwd.x * spd,
        boneVel.y + _fwd.y * spd + 0.18 * this.rng(),
        boneVel.z + _fwd.z * spd,
      );
      m.startScale = 0.04 + this.rng() * 0.025;
      m.endScale = spec.mistEndScaleMin + this.rng() * (spec.mistEndScaleMax - spec.mistEndScaleMin);
      m.rot = this.rng() * Math.PI * 2;
      m.peakOpacity = (ev.isExit ? 0.68 : 0.50) * clamp(this.config.mistDensity, 0.2, 1.5) * (ev.isAlive ? 1 : 0.72);
      m.deox = deox;
    }

    // 3. Tier 2: Velocity-Stretched Fluid Spray Jets
    for (let i = 0; i < spec.streakCount; i++) {
      const s = this.streakPool[this.streakCursor];
      this.streakCursor = (this.streakCursor + 1) % MAX_BLOOD_STREAKS;
      generateRandomConeDir(_dir, spec.coneHalfAngleRad, _fwd, this.rng);
      const spd = spec.speedMin + this.rng() * (spec.speedMax - spec.speedMin);
      s.active = true;
      s.age = 0;
      s.maxAge = ev.isExit ? 0.95 + this.rng() * 0.65 : 0.55 + this.rng() * 0.45;
      s.pos.copy(ev.hitWorldPos).addScaledVector(_dir, 0.01 + this.rng() * 0.02);
      s.vel.set(
        boneVel.x + _fwd.x * spd,
        boneVel.y + _fwd.y * spd + (ev.isExit ? 0.25 + this.rng() * 0.75 : 0.35 + this.rng() * 0.65),
        boneVel.z + _fwd.z * spd,
      );
      s.width = spec.streakWidthMin + this.rng() * (spec.streakWidthMax - spec.streakWidthMin);
      s.deox = deox;
      s.isHeavyDrop = false;
    }

    // 4. Tier 3: Sparse Heavy Droplets (tiny 2.5–5.5 mm diameter!)
    for (let i = 0; i < spec.dropCount; i++) {
      const d = this.dropPool[this.dropCursor];
      this.dropCursor = (this.dropCursor + 1) % MAX_BLOOD_DROPS;
      generateRandomConeDir(_dir, Math.min(0.65, spec.coneHalfAngleRad * 1.4), _fwd, this.rng);
      const spd = (ev.isExit ? 1.4 : 0.7) + this.rng() * (ev.isAlive ? 2.1 : 1.0);
      d.active = true;
      d.age = 0;
      d.maxAge = 0.85 + this.rng() * 0.65;
      d.pos.copy(ev.hitWorldPos);
      d.vel.set(
        boneVel.x * 0.5 + _fwd.x * spd,
        boneVel.y * 0.3 + _fwd.y * spd * 0.7 - 0.15,
        boneVel.z * 0.5 + _fwd.z * spd,
      );
      d.width = 0.0025 + this.rng() * 0.003; // strictly 2.5–5.5 mm!
      d.deox = deox;
      d.isHeavyDrop = true;
    }

    return localPos;
  }

  private spawnBoneWound(
    entityId: number,
    boneGroup: THREE.Group,
    worldPos: THREE.Vector3,
    worldNormal: THREE.Vector3,
    bodyPart: BodyPart,
    isExit: boolean,
    isAlive: boolean,
  ): THREE.Vector3 {
    // Enforce MAX_WOUNDS_PER_TARGET cleanly by recycling the oldest wound on this target first
    let entityCount = 0;
    let oldestSlot: WoundSlot | null = null;
    for (let i = 0; i < this.wounds.length; i++) {
      const w = this.wounds[i];
      if (w.active && w.entityId === entityId) {
        entityCount += 1;
        if (!oldestSlot || w.age > oldestSlot.age) oldestSlot = w;
      }
    }

    let slot: WoundSlot;
    if (entityCount >= MAX_WOUNDS_PER_TARGET && oldestSlot) {
      slot = oldestSlot;
    } else {
      slot = this.wounds[this.woundCursor];
      this.woundCursor = (this.woundCursor + 1) % this.wounds.length;
    }

    slot.mesh.parent?.remove(slot.mesh);
    boneGroup.updateWorldMatrix(true, true);

    // Snap wound quad onto the actual sculpted Ch.9 visual mesh (shirt/skin/pants), NOT the recessed physics collider box!
    let snapWorldX = worldPos.x;
    let snapWorldY = worldPos.y;
    let snapWorldZ = worldPos.z;
    let snapNormX = worldNormal.x;
    let snapNormY = worldNormal.y;
    let snapNormZ = worldNormal.z;

    _surfaceTargets.length = 0;
    boneGroup.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        obj.visible &&
        obj !== slot.mesh &&
        !(obj.userData && (obj.userData as { bodyPart?: string }).bodyPart) &&
        !(obj.material instanceof THREE.ShaderMaterial)
      ) {
        _surfaceTargets.push(obj);
      }
    });
    if (_surfaceTargets.length > 0) {
      safeNormalizeInto(worldNormal, _surfaceRayDir, 0, 0, isExit ? -1 : 1);
      _surfaceRayOrigin.copy(worldPos).addScaledVector(_surfaceRayDir, 0.22);
      _surfaceRayDir.negate();
      _surfaceRay.set(_surfaceRayOrigin, _surfaceRayDir);
      _surfaceRay.near = 0.0;
      _surfaceRay.far = 0.36;
      _surfaceHits.length = 0;
      _surfaceRay.intersectObjects(_surfaceTargets, false, _surfaceHits);
      if (_surfaceHits.length > 0) {
        const hit = _surfaceHits[0];
        snapWorldX = hit.point.x;
        snapWorldY = hit.point.y;
        snapWorldZ = hit.point.z;
        if (hit.face) {
          _invNormalMat.getNormalMatrix(hit.object.matrixWorld);
          _localNorm.copy(hit.face.normal).applyMatrix3(_invNormalMat).normalize();
          snapNormX = _localNorm.x;
          snapNormY = _localNorm.y;
          snapNormZ = _localNorm.z;
        }
      }
    }

    _localPos.set(snapWorldX, snapWorldY, snapWorldZ);
    boneGroup.worldToLocal(_localPos);
    _invNormalMat.getNormalMatrix(boneGroup.matrixWorld).invert();
    _localNorm.set(snapNormX, snapNormY, snapNormZ).applyMatrix3(_invNormalMat);
    if (_localNorm.lengthSq() < 0.01) _localNorm.set(0, 0, isExit ? -1 : 1);
    else _localNorm.normalize();

    slot.active = true;
    slot.entityId = entityId;
    slot.boneGroup = boneGroup;
    slot.bodyPart = bodyPart;
    slot.isExit = isExit;
    slot.aliveWhenHit = isAlive;
    slot.age = 0;
    slot.dripLength = 0;
    slot.dripDirX = 0;
    slot.dripDirY = -1;
    slot.localPos.copy(_localPos);
    slot.localNormal.copy(_localNorm);

    // Offset +0.0055 m outward along exact sculpted mesh normal (zero clipping, zero floating!)
    slot.mesh.position.copy(_localPos).addScaledVector(_localNorm, 0.0055);
    _quat.setFromUnitVectors(_worldZ, _localNorm);
    slot.mesh.quaternion.copy(_quat);
    _quatZ.setFromAxisAngle(_worldZ, this.rng() * Math.PI * 2);
    slot.mesh.quaternion.multiply(_quatZ);

    const anat = getAnatomicalPressure(bodyPart);
    const scale = (bodyPart === 'head' ? 0.72 : 1.0) * (isExit ? 1.25 : 0.96) * (0.9 + this.rng() * 0.25);
    slot.mesh.scale.set(scale, scale, 1);
    slot.mesh.visible = true;

    const u = slot.mat.uniforms;
    u.uAge.value = 0;
    u.uSeed.value = this.rng();
    u.uIsExit.value = isExit ? 1.0 : 0.0;
    u.uAliveAtHit.value = isAlive ? 1.0 : 0.0;
    u.uSoakRate.value = anat.soakGrowRate;
    u.uDripLen.value = 0;
    u.uDripDir.value.set(0, -1);
    boneGroup.add(slot.mesh);

    return _localPos.clone();
  }

  /**
   * Releases all bone-locked wound quads belonging to a recycled corpse (zero orphaned meshes!).
   */
  public releaseEntityWounds(entityId: number): void {
    for (let i = 0; i < this.wounds.length; i++) {
      const w = this.wounds[i];
      if (w.active && w.entityId === entityId) {
        w.mesh.parent?.remove(w.mesh);
        w.mesh.visible = false;
        w.active = false;
        w.boneGroup = null;
        w.entityId = -1;
      }
    }
    this.boneSmearMap.delete(entityId);
  }

  public stampFloorDecal(
    x: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    baseSizeM = 0.09,
    opacity = 0.92,
  ): void {
    const idx = this.decalCursor;
    this.decalCursor = (this.decalCursor + 1) % MAX_BLOOD_DECALS;
    const shape = classifyDecalImpact(vx, vy, vz, this.rng(), this.rng(), baseSizeM);
    const slot = this.decals[idx];
    slot.active = true;
    slot.age = 0;
    slot.opacity = opacity;
    slot.tileIndex = shape.tileIndex;

    _pos.set(x, getRingFloorY(BLOOD_DECAL_BASE_Y, idx, BLOOD_DECAL_STEP_Y), z);
    // PlaneGeometry.rotateX(-PI/2) + flipY=false puts canvas top (head) at +Z and tail at -Z;
    // adding PI flips elongated tails & satellite specks to point strictly downrange along (vx, vz)!
    const yaw = shape.tileIndex >= 4 ? shape.yawRad + Math.PI : shape.yawRad;
    _quat.setFromAxisAngle(_up.set(0, 1, 0), yaw);
    _scale.set(shape.baseSizeM, 1, shape.baseSizeM * shape.aspect);
    _mat4.compose(_pos, _quat, _scale);
    this.decalMesh.setMatrixAt(idx, _mat4);
    this.decalTiles[idx] = shape.tileIndex;
    this.decalOpacities[idx] = opacity;
    this.decalAges[idx] = 0;
    this.decalMesh.instanceMatrix.needsUpdate = true;
    this.decalTileAttr.needsUpdate = true;
    this.decalOpacityAttr.needsUpdate = true;
    this.decalAgeAttr.needsUpdate = true;
    this.totalDecalsUsed = Math.min(MAX_BLOOD_DECALS, this.totalDecalsUsed + 1);
  }

  private stampDragSmear(x: number, z: number, vx: number, vz: number, speed: number): void {
    const idx = this.smearCursor;
    this.smearCursor = (this.smearCursor + 1) % MAX_BLOOD_SMEARS;
    const slot = this.smears[idx];
    slot.active = true;
    slot.age = 0;
    slot.opacity = clamp(0.28 + speed * 0.14, 0.25, 0.56);
    _pos.set(x, getRingFloorY(BLOOD_SMEAR_BASE_Y, idx, BLOOD_SMEAR_STEP_Y), z);
    _quat.setFromAxisAngle(_up.set(0, 1, 0), Math.atan2(vx, vz));
    const width = 0.08 + this.rng() * 0.06;
    const len = 0.16 + Math.min(0.28, speed * 0.18);
    _scale.set(width, 1, len);
    _mat4.compose(_pos, _quat, _scale);
    this.smearMesh.setMatrixAt(idx, _mat4);
    this.smearOpacities[idx] = slot.opacity;
    this.smearAges[idx] = 0;
    this.smearMesh.instanceMatrix.needsUpdate = true;
    this.smearOpacityAttr.needsUpdate = true;
    this.smearAgeAttr.needsUpdate = true;
    this.totalSmearsUsed = Math.min(MAX_BLOOD_SMEARS, this.totalSmearsUsed + 1);
  }

  /**
   * Allocates a procedural GLSL liquid floor pool under a resting wound (or test button!).
   * Enforces MAX = 8 ring buffer and up to 2 pools per corpse.
   */
  public allocatePool(
    entityId: number,
    x: number,
    z: number,
    bodyPart: BodyPart,
    boneGroup: THREE.Group | null = null,
  ): number {
    if (!this.config.liquidPoolsEnabled) return -1;
    if (entityId >= 0) {
      let existing = 0;
      for (let i = 0; i < this.pools.length; i++) {
        if (this.pools[i].active && this.pools[i].entityId === entityId) existing += 1;
      }
      if (existing >= MAX_POOLS_PER_CORPSE) return -1;
    }

    const idx = this.poolCursor;
    this.poolCursor = (this.poolCursor + 1) % MAX_BLOOD_POOLS_CH12;
    const slot = this.pools[idx];
    const anat = getAnatomicalPressure(bodyPart);
    slot.active = true;
    slot.entityId = entityId;
    slot.boneGroup = boneGroup;
    slot.bodyPart = bodyPart;
    slot.age = 0;
    slot.maxRadiusM = anat.poolMaxRadiusM * (0.9 + this.rng() * 0.16);
    slot.seed = this.rng() * 100.0 + idx * 3.17;
    slot.x = x;
    slot.z = z;
    slot.curRadius = 0.045;
    slot.mesh.position.set(x, getRingFloorY(BLOOD_POOL_BASE_Y, idx, BLOOD_POOL_STEP_Y), z);
    slot.mesh.rotation.set(0, this.rng() * Math.PI * 2, 0);
    const d = slot.curRadius * 2.0;
    slot.mesh.scale.set(d, 1, d);
    slot.mesh.visible = true;
    slot.mat.uniforms.uSeed.value = slot.seed;
    slot.mat.uniforms.uAge.value = 0;
    return idx;
  }

  public spawnTestPool(x: number, z: number): number {
    const id = this.allocatePool(-1000 - Math.floor(this.rng() * 9000), x, z, 'torso', null);
    if (id >= 0) {
      // Pre-age slightly so immediate visual inspection shows crisp meniscus + Beer-Lambert depth!
      const p = this.pools[id];
      p.age = 4.5;
      p.curRadius = computePoolRadiusM(p.age, p.maxRadiusM, this.config.poolGrowthRate);
      const d = p.curRadius * 2.0;
      p.mesh.scale.set(d, 1, d);
      p.mat.uniforms.uAge.value = p.age;
    }
    return id;
  }

  public update(
    dt: number,
    gravity: number,
    camera: THREE.PerspectiveCamera,
    boneRefs: WoundBoneRef[],
  ): void {
    camera.getWorldPosition(_camPos);
    const safeNear = Math.max(0.08, camera.near + 0.08);
    const effDt = Math.max(0, Math.min(0.05, dt));

    // 1. Tier 1: Pressurized Micro-Mist (drag 8.5/s, point-blank safety, camera-facing!)
    let mistDirty = false;
    let activeMist = 0;
    for (let i = 0; i < MAX_BLOOD_MIST; i++) {
      const m = this.mistPool[i];
      if (!m.active) continue;
      mistDirty = true;
      m.age += effDt;
      if (m.age >= m.maxAge) {
        m.active = false;
        this.mistMesh.setMatrixAt(i, _zeroMat);
        this.mistOpacities[i] = 0;
        continue;
      }
      activeMist += 1;
      const drag = Math.exp(-BLOOD_MIST_DRAG * effDt);
      m.vel.multiplyScalar(drag);
      m.vel.y += gravity * 0.08 * effDt;
      m.pos.addScaledVector(m.vel, effDt);
      if (m.pos.y < 0.03) m.pos.y = 0.03;

      const t = m.age / m.maxAge;
      const scale = m.startScale + (m.endScale - m.startScale) * (1 - Math.pow(1 - t, 2.2));
      const fade = Math.sin(Math.min(1, t * 4.5) * Math.PI * 0.5) * (1 - t);
      const camDist = m.pos.distanceTo(_camPos);
      // Point-blank safety: fade out smoothly if closer than camera.near + 0.08 m!
      const nearFade = clamp((camDist - safeNear) / 0.35, 0, 1);

      safeNormalizeInto(_toCam.copy(_camPos).sub(m.pos), _toCam, 0, 0, 1);
      _quat.copy(camera.quaternion);
      _quatZ.setFromAxisAngle(_worldZ, m.rot);
      _quat.multiply(_quatZ);
      _scale.set(scale, scale, 1);
      _mat4.compose(m.pos, _quat, _scale);
      this.mistMesh.setMatrixAt(i, _mat4);
      this.mistOpacities[i] = m.peakOpacity * fade * nearFade;
      this.mistDeox[i] = m.deox;
    }
    if (mistDirty) {
      this.mistMesh.instanceMatrix.needsUpdate = true;
      this.mistOpacityAttr.needsUpdate = true;
      this.mistDeoxAttr.needsUpdate = true;
    }
    this.lastActiveMist = activeMist;

    // 2. Tier 2: Velocity-Stretched Spray Jets & Tier 3: Sparse Heavy Drops
    const updateStreakArray = (
      arr: StreakParticle[],
      mesh: THREE.InstancedMesh,
      opArr: Float32Array,
      deoxArr: Float32Array,
      opAttr: THREE.InstancedBufferAttribute,
      deoxAttr: THREE.InstancedBufferAttribute,
      dragK: number,
    ): number => {
      let dirty = false;
      let count = 0;
      for (let i = 0; i < arr.length; i++) {
        const s = arr[i];
        if (!s.active) continue;
        dirty = true;
        s.age += effDt;
        if (s.age >= s.maxAge) {
          s.active = false;
          mesh.setMatrixAt(i, _zeroMat);
          opArr[i] = 0;
          continue;
        }
        const drag = Math.exp(-dragK * effDt);
        s.vel.y += gravity * effDt;
        s.vel.multiplyScalar(drag);
        s.pos.addScaledVector(s.vel, effDt);

        if (s.pos.y <= 0.002) {
          // Stamp forensic angle-shaped directional decal right where jet/drop hits floor!
          this.stampFloorDecal(
            s.pos.x,
            s.pos.z,
            s.vel.x,
            s.vel.y,
            s.vel.z,
            s.isHeavyDrop ? 0.055 + s.width * 10 : 0.065 + s.width * 7,
            s.deox > 0.5 ? 0.85 : 0.93,
          );
          s.active = false;
          mesh.setMatrixAt(i, _zeroMat);
          opArr[i] = 0;
          continue;
        }

        count += 1;
        const spd = s.vel.length();
        // Exact RIGHT-HANDED camera-facing velocity ribbon basis (det = +1, stretches strictly along velocity!)
        safeNormalizeInto(_toCam.copy(_camPos).sub(s.pos), _toCam, 0, 0, 1);
        safeNormalizeInto(s.vel, _fwd, 0, -1, 0);
        safeCrossNormalizeInto(_fwd, _toCam, _right, _fallbackX.set(1, 0, 0));
        _up.crossVectors(_right, _fwd);
        const scaleX = s.width;
        const scaleY = s.isHeavyDrop
          ? s.width * clamp(1.0 + spd * 0.28, 1.2, 2.8)
          : s.width * computeStreakStretchRatio(spd) * 1.25;

        _basisMat.makeBasis(_right, _fwd, _up);
        _quat.setFromRotationMatrix(_basisMat);
        _scale.set(scaleX, scaleY, 1);
        _mat4.compose(s.pos, _quat, _scale);
        mesh.setMatrixAt(i, _mat4);
        opArr[i] = (1 - (s.age / s.maxAge) * 0.32) * (s.deox > 0.5 ? 0.86 : 0.97);
        deoxArr[i] = s.deox;
      }
      if (dirty) {
        mesh.instanceMatrix.needsUpdate = true;
        opAttr.needsUpdate = true;
        deoxAttr.needsUpdate = true;
      }
      return count;
    };

    this.lastActiveStreaks = updateStreakArray(
      this.streakPool,
      this.streakMesh,
      this.streakOpacities,
      this.streakDeox,
      this.streakOpacityAttr,
      this.streakDeoxAttr,
      BLOOD_STREAK_DRAG,
    );
    this.lastActiveDrops = updateStreakArray(
      this.dropPool,
      this.dropMesh,
      this.dropOpacities,
      this.dropDeox,
      this.dropOpacityAttr,
      this.dropDeoxAttr,
      BLOOD_DROP_DRAG,
    );

    // 3. Age floor decals & drag smears (subtle coagulation darkening over 25–55s!)
    if (this.totalDecalsUsed > 0 && effDt > 0) {
      let decalAgeDirty = false;
      for (let i = 0; i < MAX_BLOOD_DECALS; i++) {
        const d = this.decals[i];
        if (!d.active || d.age >= 60) continue;
        d.age += effDt;
        this.decalAges[i] = d.age;
        decalAgeDirty = true;
      }
      if (decalAgeDirty) this.decalAgeAttr.needsUpdate = true;
    }

    if (this.totalSmearsUsed > 0 && effDt > 0) {
      let smearAgeDirty = false;
      for (let i = 0; i < MAX_BLOOD_SMEARS; i++) {
        const s = this.smears[i];
        if (!s.active || s.age >= 60) continue;
        s.age += effDt;
        this.smearAges[i] = s.age;
        smearAgeDirty = true;
      }
      if (smearAgeDirty) this.smearAgeAttr.needsUpdate = true;
    }

    // 4. Update bone-locked wounds (dynamic soak growth + tangent-projected downhill gravity drips!)
    const soakOn = this.config.dynamicSoakAndDripsEnabled;
    for (let i = 0; i < this.wounds.length; i++) {
      const w = this.wounds[i];
      if (!w.active || !w.boneGroup) continue;
      if (soakOn && effDt > 0) w.age += effDt;

      // Project world -Y into bone's local frame, then onto surface tangent plane!
      w.boneGroup.updateWorldMatrix(true, false);
      _invNormalMat.getNormalMatrix(w.boneGroup.matrixWorld).invert();
      _localDown.copy(_worldDown).applyMatrix3(_invNormalMat).normalize();

      // Wound quad's local X (right) and Y (up) axes in bone frame
      _basisX.set(1, 0, 0).applyQuaternion(w.mesh.quaternion);
      _basisY.set(0, 1, 0).applyQuaternion(w.mesh.quaternion);
      const proj = projectDownhillTangent(
        _localDown.x, _localDown.y, _localDown.z,
        w.localNormal.x, w.localNormal.y, w.localNormal.z,
        _basisX.x, _basisX.y, _basisX.z,
        _basisY.x, _basisY.y, _basisY.z,
      );

      // Only stretch drip when surface is tilted vertically enough (never runs uphill when rolled sideways!)
      if (soakOn && proj.steepness > 0.35 && effDt > 0) {
        const dripRate = (w.aliveWhenHit ? 0.14 : 0.045) * proj.steepness;
        w.dripLength = Math.min(1.0, w.dripLength + dripRate * effDt);
        w.dripDirX = proj.dirU;
        w.dripDirY = proj.dirV;
      }

      const u = w.mat.uniforms;
      u.uAge.value = w.age;
      u.uDripLen.value = soakOn ? w.dripLength : 0;
      u.uDripDir.value.set(w.dripDirX, w.dripDirY);
    }

    // 5. Track wounded bones close to floor for wet drag smears & corpse liquid pool anchoring!
    if (boneRefs.length > 0 && effDt > 0) {
      for (let i = 0; i < boneRefs.length; i++) {
        const b = boneRefs[i];
        // Wet drag smears while wounded bone drags low across concrete
        if (this.config.dragSmearsEnabled && b.posY < 0.14 && b.horizSpeed > 0.35) {
          let st = this.boneSmearMap.get(b.entityId);
          if (!st) {
            st = { lastX: b.posX, lastZ: b.posZ, cooldown: 0 };
            this.boneSmearMap.set(b.entityId, st);
          }
          st.cooldown -= effDt;
          const dist = Math.hypot(b.posX - st.lastX, b.posZ - st.lastZ);
          if (st.cooldown <= 0 && dist > 0.07) {
            this.stampDragSmear(b.posX, b.posZ, b.velX, b.velZ, b.horizSpeed);
            st.lastX = b.posX;
            st.lastZ = b.posZ;
            st.cooldown = 0.08;
          }
        }

        // Trigger liquid pool anchor ONLY once bleeding wound bone slows low near floor (y < 0.30, speed < 0.35!)
        if (this.config.liquidPoolsEnabled && !b.isAlive && b.posY < 0.30 && b.speed < 0.35) {
          let hasSameBonePool = false;
          let entityPoolCount = 0;
          for (let p = 0; p < this.pools.length; p++) {
            const ps = this.pools[p];
            if (ps.active && ps.entityId === b.entityId) {
              entityPoolCount += 1;
              if (ps.boneGroup === b.boneGroup || Math.hypot(ps.x - b.posX, ps.z - b.posZ) < 0.36) {
                hasSameBonePool = true;
              }
            }
          }
          if (!hasSameBonePool && entityPoolCount < MAX_POOLS_PER_CORPSE) {
            this.allocatePool(b.entityId, b.posX, b.posZ, b.bodyPart, b.boneGroup);
          }
        }
      }
    }

    // 6. Grow active GLSL liquid pools smoothly with Beer-Lambert coagulation aging
    if (this.config.liquidPoolsEnabled) {
      for (let i = 0; i < this.pools.length; i++) {
        const p = this.pools[i];
        if (!p.active) continue;
        p.age += effDt;
        p.curRadius = computePoolRadiusM(p.age, p.maxRadiusM, this.config.poolGrowthRate);
        const d = p.curRadius * 2.0;
        p.mesh.scale.set(d, 1, d);
        p.mat.uniforms.uAge.value = p.age;
        void computeCoagulationAgeFactor(p.age);
      }
    }
  }

  public getTelemetry(): Ch12Telemetry {
    let activePools = 0;
    for (let i = 0; i < this.pools.length; i++) if (this.pools[i].active) activePools += 1;
    let localWounds = 0;
    for (let i = 0; i < this.wounds.length; i++) if (this.wounds[i].active) localWounds += 1;
    return {
      activeMist: this.lastActiveMist,
      activeStreaks: this.lastActiveStreaks,
      activeDrops: this.lastActiveDrops,
      groundDecals: this.totalDecalsUsed,
      maxDecals: MAX_BLOOD_DECALS,
      dragSmears: this.totalSmearsUsed,
      maxSmears: MAX_BLOOD_SMEARS,
      activePools,
      maxPools: MAX_BLOOD_POOLS_CH12,
      localWounds,
    };
  }

  public clearAll(): void {
    for (let i = 0; i < MAX_BLOOD_MIST; i++) {
      this.mistPool[i].active = false;
      this.mistOpacities[i] = 0;
      this.mistMesh.setMatrixAt(i, _zeroMat);
    }
    this.mistMesh.instanceMatrix.needsUpdate = true;
    this.mistOpacityAttr.needsUpdate = true;

    for (let i = 0; i < MAX_BLOOD_STREAKS; i++) {
      this.streakPool[i].active = false;
      this.streakOpacities[i] = 0;
      this.streakMesh.setMatrixAt(i, _zeroMat);
    }
    this.streakMesh.instanceMatrix.needsUpdate = true;
    this.streakOpacityAttr.needsUpdate = true;

    for (let i = 0; i < MAX_BLOOD_DROPS; i++) {
      this.dropPool[i].active = false;
      this.dropOpacities[i] = 0;
      this.dropMesh.setMatrixAt(i, _zeroMat);
    }
    this.dropMesh.instanceMatrix.needsUpdate = true;
    this.dropOpacityAttr.needsUpdate = true;

    for (let i = 0; i < MAX_BLOOD_DECALS; i++) {
      this.decals[i].active = false;
      this.decals[i].age = 0;
      this.decalOpacities[i] = 0;
      this.decalAges[i] = 0;
      this.decalMesh.setMatrixAt(i, _zeroMat);
    }
    this.decalMesh.instanceMatrix.needsUpdate = true;
    this.decalOpacityAttr.needsUpdate = true;
    this.decalAgeAttr.needsUpdate = true;
    this.decalCursor = 0;
    this.totalDecalsUsed = 0;

    for (let i = 0; i < MAX_BLOOD_SMEARS; i++) {
      this.smears[i].active = false;
      this.smears[i].age = 0;
      this.smearOpacities[i] = 0;
      this.smearAges[i] = 0;
      this.smearMesh.setMatrixAt(i, _zeroMat);
    }
    this.smearMesh.instanceMatrix.needsUpdate = true;
    this.smearOpacityAttr.needsUpdate = true;
    this.smearAgeAttr.needsUpdate = true;
    this.smearCursor = 0;
    this.totalSmearsUsed = 0;
    this.boneSmearMap.clear();

    for (let i = 0; i < this.wounds.length; i++) {
      const w = this.wounds[i];
      w.mesh.parent?.remove(w.mesh);
      w.mesh.visible = false;
      w.active = false;
      w.entityId = -1;
      w.boneGroup = null;
      w.age = 0;
      w.dripLength = 0;
    }
    this.woundCursor = 0;

    for (let i = 0; i < this.pools.length; i++) {
      const p = this.pools[i];
      p.active = false;
      p.entityId = -1;
      p.boneGroup = null;
      p.age = 0;
      p.mesh.visible = false;
    }
    this.poolCursor = 0;

    this.lastActiveMist = 0;
    this.lastActiveStreaks = 0;
    this.lastActiveDrops = 0;
  }

  public dispose(): void {
    this.clearAll();
    this.scene.remove(this.mistMesh);
    this.scene.remove(this.streakMesh);
    this.scene.remove(this.dropMesh);
    this.scene.remove(this.decalMesh);
    this.scene.remove(this.smearMesh);
    for (let i = 0; i < this.pools.length; i++) {
      this.scene.remove(this.pools[i].mesh);
      this.pools[i].mat.dispose();
    }
    for (let i = 0; i < this.wounds.length; i++) {
      this.wounds[i].mat.dispose();
    }
    this.mistTex.dispose();
    this.mistGeo.dispose();
    this.mistMat.dispose();
    this.streakGeo.dispose();
    this.streakMat.dispose();
    this.dropMesh.geometry.dispose();
    this.decalAtlas.dispose();
    this.decalGeo.dispose();
    this.decalMat.dispose();
    this.smearGeo.dispose();
    this.smearMat.dispose();
    this.woundGeo.dispose();
    this.poolGeo.dispose();
  }
}
