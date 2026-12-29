import * as THREE from 'three';
import { CH8_CALIBER_PROFILES, CH8_MAX_ARC_HISTORY, CH8_MAX_ARC_POINTS, type BallisticArcRecord } from './ballistics';
import type { RecoilPresetId } from './recoilSystem';

const MAX_SMOKE = 96;
const MAX_SPARKS = 64;
const MAX_CHIPS = 64;
const MAX_TRACER_GLINTS = 8;

interface SmokeParticle {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  size: number;
  grow: number;
  baseAlpha: number;
  buoyancy: number;
  drag: number;
  rot: number;
  rotVel: number;
  curlPhase: number;
  colorHex: number;
}

interface SparkParticle {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
}

interface ChipParticle {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  size: number;
}

interface TracerGlint {
  active: boolean;
  age: number;
  maxAge: number;
  line: THREE.Line;
  geo: THREE.BufferGeometry;
}

const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _look = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _camQuat = new THREE.Quaternion();
const _zSpin = new THREE.Quaternion();
const _zAxis = new THREE.Vector3(0, 0, 1);
const _color = new THREE.Color();
const _zeroMat = new THREE.Matrix4().compose(
  new THREE.Vector3(0, -100, 0),
  new THREE.Quaternion(),
  new THREE.Vector3(0, 0, 0),
);

/**
 * Generates a sharp, high-velocity directional supersonic muzzle jet texture.
 * Narrow incandescent root at the barrel crown flaring briefly and tapering into
 * asymmetric jagged forward-swept plasma streaks — reads violently on bright white!
 */
function makeFlameBladeTexture(inner: boolean): THREE.CanvasTexture {
  const w = 256;
  const h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const cy = h * 0.5;

  // Helper: draws one jagged spear profile along +X (u=0 barrel crown -> u=1 tip)
  const drawSpear = (
    maxHalfH: number,
    lenFrac: number,
    seed: number,
    fill: CanvasGradient,
  ) => {
    const endX = Math.round(w * lenFrac);
    const steps = 28;
    ctx.beginPath();
    ctx.moveTo(0, cy - (inner ? 2.5 : 4.5));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = t * endX;
      // Tight spear envelope: quick blast expansion near crown (t~0.16), long sharp taper downrange
      const env = Math.pow(t, 0.28) * Math.pow(1 - t, 1.35) * 2.15;
      const jagged =
        0.72
        + 0.28 * Math.sin(t * 23.0 + seed)
        + 0.16 * Math.cos(t * 41.0 + seed * 1.9);
      const yOff = Math.max(0, env * maxHalfH * jagged);
      ctx.lineTo(x, cy - yOff);
    }
    ctx.lineTo(endX + 4, cy);
    for (let i = steps; i >= 1; i--) {
      const t = i / steps;
      const x = t * endX;
      const env = Math.pow(t, 0.28) * Math.pow(1 - t, 1.35) * 2.15;
      const jagged =
        0.72
        + 0.28 * Math.sin(t * 25.0 + seed + 2.1)
        + 0.16 * Math.cos(t * 39.0 + seed * 1.3);
      const yOff = Math.max(0, env * maxHalfH * jagged);
      ctx.lineTo(x, cy + yOff);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };

  if (inner) {
    const coreGrad = ctx.createLinearGradient(0, cy, w * 0.88, cy);
    coreGrad.addColorStop(0.0, 'rgba(255, 255, 248, 1.0)');
    coreGrad.addColorStop(0.28, 'rgba(255, 246, 178, 0.98)');
    coreGrad.addColorStop(0.68, 'rgba(255, 190, 58, 0.78)');
    coreGrad.addColorStop(1.0, 'rgba(255, 120, 20, 0.0)');
    drawSpear(h * 0.22, 0.92, 0.7, coreGrad);
  } else {
    // Deep burnt-amber/crimson shock skirt behind bright orange plasma core for high contrast on white
    const skirtGrad = ctx.createLinearGradient(0, cy, w, cy);
    skirtGrad.addColorStop(0.0, 'rgba(255, 165, 38, 0.96)');
    skirtGrad.addColorStop(0.22, 'rgba(232, 82, 12, 0.94)');
    skirtGrad.addColorStop(0.58, 'rgba(164, 34, 6, 0.80)');
    skirtGrad.addColorStop(0.88, 'rgba(84, 18, 6, 0.28)');
    skirtGrad.addColorStop(1.0, 'rgba(40, 8, 2, 0.0)');
    drawSpear(h * 0.34, 0.98, 1.4, skirtGrad);

    // Hotter tighter orange-gold inner streak layered inside the outer flame blade
    const hotGrad = ctx.createLinearGradient(0, cy, w * 0.72, cy);
    hotGrad.addColorStop(0.0, 'rgba(255, 242, 152, 0.96)');
    hotGrad.addColorStop(0.35, 'rgba(255, 172, 42, 0.92)');
    hotGrad.addColorStop(0.82, 'rgba(230, 84, 14, 0.35)');
    hotGrad.addColorStop(1.0, 'rgba(180, 40, 6, 0.0)');
    drawSpear(h * 0.20, 0.76, 3.1, hotGrad);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft radial fractal-noise cordite smoke texture (NormalBlending slate grey for crisp readability on white!).
 */
function makeFractalSmokeTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const ny = (y - half) / half;
      const r = Math.hypot(nx, ny);
      if (r >= 1.0) continue;

      // Cheap deterministic multi-octave harmonic turbulence
      const n1 = Math.sin(nx * 4.2 + 0.5) * Math.cos(ny * 4.5 - 0.8);
      const n2 = Math.sin(nx * 8.7 - ny * 7.3 + 1.4) * 0.5;
      const n3 = Math.cos(nx * 15.1 + ny * 13.7 - 2.1) * 0.25;
      const fbm = 0.5 + 0.5 * ((n1 + n2 + n3) / 1.75);
      const falloff = Math.pow(1 - r, 1.85);
      const alpha = Math.max(0, Math.min(1, falloff * (0.48 + fbm * 0.62)));

      const shade = Math.round(215 + fbm * 40);
      const idx = (y * size + x) * 4;
      data[idx] = shade;
      data[idx + 1] = shade;
      data[idx + 2] = shade;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Chapter 8 Zero-Stutter High-Energy Muzzle Blast, Cordite Smoke, Powder Sparks,
 * Floor Concrete Chips, Ultra-Faint Tracer Glints & Debug Ballistic Arc Lines.
 *
 * All GPU objects, textures, InstancedMeshes, and the SINGLE permanent muzzle PointLight
 * are allocated ONCE on boot (ZERO shader recompile stutters, ZERO per-shot heap allocations).
 */
export class MuzzleVfxSystem {
  private readonly scene: THREE.Scene;
  private readonly muzzleSocket: THREE.Object3D;
  private readonly invWeaponScale: number;

  // Permanent pre-allocated muzzle PointLight (never added/removed on shot!)
  public readonly muzzlePointLight: THREE.PointLight;
  private lightIntensity = 0;
  private lightDecayRate = 78;

  // Crossed directional flame blades at MuzzleSocket (scaled 1 / weaponScale into world meters!)
  public readonly flameGroup: THREE.Group;
  private readonly outerFlameTex: THREE.CanvasTexture;
  private readonly innerFlameTex: THREE.CanvasTexture;
  private readonly outerFlameMat: THREE.MeshBasicMaterial;
  private readonly innerFlameMat: THREE.MeshBasicMaterial;
  private readonly outerBlades: THREE.Mesh[] = [];
  private readonly innerBlades: THREE.Mesh[] = [];
  private flameTimer = 0;
  private flameDuration = 0.036;

  // NormalBlending medium-cool slate grey smoke (reads sharply against bright white range!)
  private readonly smokeTex: THREE.CanvasTexture;
  private readonly smokeGeo: THREE.PlaneGeometry;
  private readonly smokeMat: THREE.ShaderMaterial;
  private readonly smokeAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly smokeAlphas: Float32Array;
  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly smoke: SmokeParticle[] = [];
  private smokeCursor = 0;

  // Incandescent powder & ricochet floor sparks
  private readonly sparkGeo: THREE.BoxGeometry;
  private readonly sparkMat: THREE.MeshBasicMaterial;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkParticle[] = [];
  private sparkCursor = 0;

  // Dark concrete floor impact flecks
  private readonly chipGeo: THREE.BoxGeometry;
  private readonly chipMat: THREE.MeshBasicMaterial;
  private readonly chipMesh: THREE.InstancedMesh;
  private readonly chips: ChipParticle[] = [];
  private chipCursor = 0;

  // Optional razor-thin tracer glint (OFF by default!)
  private readonly tracerMat: THREE.LineBasicMaterial;
  private readonly tracers: TracerGlint[] = [];
  private tracerCursor = 0;

  // Debug ballistic arc polylines (last 5 shots color-coded by normal/ricochet/penetration)
  private readonly arcGroup: THREE.Group;
  private readonly arcLines: THREE.Line[] = [];
  private readonly arcGeos: THREE.BufferGeometry[] = [];
  private readonly arcMatNormal: THREE.LineBasicMaterial;
  private readonly arcMatRicochet: THREE.LineBasicMaterial;
  private readonly arcMatPenetration: THREE.LineBasicMaterial;

  // Post-burst lingering barrel smoke wisp state
  private wispTimer = 0;
  private wispCooldown = 0;
  private readonly _tmpPos = new THREE.Vector3();
  private readonly _tmpDir = new THREE.Vector3();

  constructor(scene: THREE.Scene, muzzleSocket: THREE.Object3D, weaponScale: number) {
    this.scene = scene;
    this.muzzleSocket = muzzleSocket;
    this.invWeaponScale = 1 / weaponScale;

    // 1. SINGLE permanent warm amber-white PointLight at MuzzleSocket (intensity = 0 at rest)
    this.muzzlePointLight = new THREE.PointLight(0xffbe6b, 0, 10, 2);
    this.muzzlePointLight.visible = true;
    this.muzzlePointLight.position.set(0, 0, -0.05 * this.invWeaponScale);
    muzzleSocket.add(this.muzzlePointLight);

    // 2. Multi-blade crossed directional flame jet pointing straight down -Z!
    this.flameGroup = new THREE.Group();
    this.flameGroup.name = 'Ch8MuzzleFlameGroup';
    this.flameGroup.visible = false;
    this.flameGroup.scale.setScalar(this.invWeaponScale);
    muzzleSocket.add(this.flameGroup);

    this.outerFlameTex = makeFlameBladeTexture(false);
    this.innerFlameTex = makeFlameBladeTexture(true);

    // Outer saturated orange/amber core uses NormalBlending so it burns visibly even on pure white!
    this.outerFlameMat = new THREE.MeshBasicMaterial({
      map: this.outerFlameTex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    // Sharp bright yellow-white inner supersonic jet
    this.innerFlameMat = new THREE.MeshBasicMaterial({
      map: this.innerFlameTex,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const outerGeo = new THREE.PlaneGeometry(0.32, 0.13);
    outerGeo.translate(0.165, 0, 0); // start right ahead of barrel crown, shoot downrange!
    outerGeo.rotateY(Math.PI * 0.5); // +X tip now points straight along -Z barrel axis!

    const innerGeo = new THREE.PlaneGeometry(0.24, 0.068);
    innerGeo.translate(0.125, 0, 0);
    innerGeo.rotateY(Math.PI * 0.5);

    const bladeRolls = [0, Math.PI * 0.5, Math.PI * 0.25, -Math.PI * 0.25];
    for (let i = 0; i < bladeRolls.length; i++) {
      const mOut = new THREE.Mesh(outerGeo, this.outerFlameMat);
      mOut.rotation.z = bladeRolls[i];
      this.flameGroup.add(mOut);
      this.outerBlades.push(mOut);

      if (i < 2) {
        const mIn = new THREE.Mesh(innerGeo, this.innerFlameMat);
        mIn.rotation.z = bladeRolls[i];
        this.flameGroup.add(mIn);
        this.innerBlades.push(mIn);
      }
    }

    // 3. InstancedMesh NormalBlending cordite smoke (true per-instance alpha fade!)
    this.smokeTex = makeFractalSmokeTexture();
    this.smokeGeo = new THREE.PlaneGeometry(1, 1);
    this.smokeAlphas = new Float32Array(MAX_SMOKE);
    this.smokeAlphaAttr = new THREE.InstancedBufferAttribute(this.smokeAlphas, 1);
    this.smokeAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeGeo.setAttribute('aAlpha', this.smokeAlphaAttr);

    this.smokeMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.smokeTex },
      },
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying vec2 vUv;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          #ifdef USE_INSTANCING_COLOR
            vColor = instanceColor;
          #else
            vColor = vec3(0.45, 0.47, 0.50);
          #endif
          vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          float alpha = tex.a * vAlpha;
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(vColor * tex.rgb, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });

    this.smokeMesh = new THREE.InstancedMesh(this.smokeGeo, this.smokeMat, MAX_SMOKE);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.renderOrder = 10;
    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smokeMesh.setMatrixAt(i, _zeroMat);
      this.smokeMesh.setColorAt(i, _color.setHex(0x5a5f66));
      this.smokeAlphas[i] = 0;
      this.smoke.push({
        active: false,
        age: 0,
        maxAge: 0.6,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        size: 0.12,
        grow: 0.45,
        baseAlpha: 0.3,
        buoyancy: 0.45,
        drag: 6.0,
        rot: 0,
        rotVel: 0,
        curlPhase: 0,
        colorHex: 0x5a5f66,
      });
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
    this.smokeAlphaAttr.needsUpdate = true;
    scene.add(this.smokeMesh);

    // 4. InstancedMesh incandescent powder & floor ricochet sparks
    this.sparkGeo = new THREE.BoxGeometry(0.0045, 0.0045, 0.055);
    this.sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffd268,
      transparent: true,
      opacity: 0.95,
      blending: THREE.NormalBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(this.sparkGeo, this.sparkMat, MAX_SPARKS);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkMesh.setMatrixAt(i, _zeroMat);
      this.sparks.push({
        active: false,
        age: 0,
        maxAge: 0.18,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scale: 1,
      });
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.sparkMesh);

    // 5. InstancedMesh dark concrete floor chips
    this.chipGeo = new THREE.BoxGeometry(0.016, 0.011, 0.018);
    this.chipMat = new THREE.MeshBasicMaterial({ color: 0x3b3f46 });
    this.chipMesh = new THREE.InstancedMesh(this.chipGeo, this.chipMat, MAX_CHIPS);
    this.chipMesh.frustumCulled = false;
    this.chipMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_CHIPS; i++) {
      this.chipMesh.setMatrixAt(i, _zeroMat);
      this.chips.push({
        active: false,
        age: 0,
        maxAge: 0.55,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        size: 1,
      });
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.chipMesh);

    // 6. Optional razor-thin supersonic tracer glint (OFF by default!)
    this.tracerMat = new THREE.LineBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    for (let i = 0; i < MAX_TRACER_GLINTS; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const line = new THREE.Line(geo, this.tracerMat);
      line.visible = false;
      line.frustumCulled = false;
      scene.add(line);
      this.tracers.push({ active: false, age: 0, maxAge: 0.018, line, geo });
    }

    // 7. Debug ballistic arc polylines (last 5 shots)
    this.arcGroup = new THREE.Group();
    this.arcGroup.renderOrder = 995;
    this.arcMatNormal = new THREE.LineBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0.85, depthTest: false });
    this.arcMatRicochet = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.92, depthTest: false });
    this.arcMatPenetration = new THREE.LineBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0.92, depthTest: false });
    for (let i = 0; i < CH8_MAX_ARC_HISTORY; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(CH8_MAX_ARC_POINTS * 3), 3));
      geo.setDrawRange(0, 0);
      const line = new THREE.Line(geo, this.arcMatNormal);
      line.visible = false;
      line.frustumCulled = false;
      this.arcGroup.add(line);
      this.arcGeos.push(geo);
      this.arcLines.push(line);
    }
    scene.add(this.arcGroup);
  }

  /**
   * Fires randomized directional muzzle blast, permanent PointLight spike,
   * 2–4 slate-grey cordite muzzle puffs, optional powder sparks, and 1–2 ejection-port vapor puffs.
   */
  public triggerShot(
    muzzleWorld: THREE.Vector3,
    barrelDir: THREE.Vector3,
    ejectWorld: THREE.Vector3,
    ejectRightDir: THREE.Vector3,
    caliber: RecoilPresetId,
    flashScaleSlider: number,
    smokeEnabled: boolean,
    smokeDensity: number,
  ): void {
    const prof = CH8_CALIBER_PROFILES[caliber];
    const intensityScale = Math.max(0, flashScaleSlider) * prof.flashScale;

    // Permanent PointLight spike (14–22 baseline scaled by preset & slider)
    const peakLight = (14 + Math.random() * 8) * intensityScale;
    this.lightIntensity = peakLight;
    this.muzzlePointLight.intensity = peakLight;
    this.lightDecayRate = 76 + Math.random() * 24; // decays smoothly over ~32–42ms

    // Multi-blade directional flame jet (28–45ms, never identical twice!)
    this.flameDuration = 0.028 + Math.random() * 0.017;
    this.flameTimer = this.flameDuration;
    this.flameGroup.visible = intensityScale > 0.02;
    this.flameGroup.rotation.z = Math.random() * Math.PI * 2;
    const s = (0.88 + Math.random() * 0.44) * Math.max(0.25, Math.sqrt(intensityScale));
    const stretch = 0.92 + Math.random() * 0.36;
    this.flameGroup.scale.set(
      this.invWeaponScale * s,
      this.invWeaponScale * s,
      this.invWeaponScale * s * stretch,
    );
    for (let i = 0; i < this.outerBlades.length; i++) {
      this.outerBlades[i].visible = i < 2 || Math.random() < 0.72;
    }
    for (let i = 0; i < this.innerBlades.length; i++) {
      this.innerBlades[i].visible = i === 0 || Math.random() < 0.85;
    }
    this.outerFlameMat.opacity = Math.min(0.95, 0.88 * Math.min(1.15, intensityScale));
    this.innerFlameMat.opacity = Math.min(1.0, 0.96 * Math.min(1.15, intensityScale));

    if (!smokeEnabled || smokeDensity <= 0.01) return;

    // 1. Muzzle Gas Blast: 2–4 slate-grey puffs launching forward (4–9 m/s) with strong drag & warm buoyancy
    const muzzlePuffs = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < muzzlePuffs; i++) {
      const spd = 4.0 + Math.random() * 5.0;
      const colorHex = Math.random() < 0.55 ? 0x5a5f66 : 0x727880;
      this.emitSmoke({
        pos: muzzleWorld,
        vx: barrelDir.x * spd + (Math.random() - 0.5) * 1.15,
        vy: barrelDir.y * spd + (Math.random() - 0.3) * 0.95,
        vz: barrelDir.z * spd + (Math.random() - 0.5) * 1.15,
        size: 0.10 + Math.random() * 0.09,
        grow: 0.42 + Math.random() * 0.35,
        alpha: Math.min(0.45, (0.24 + Math.random() * 0.18) * smokeDensity),
        maxAge: 0.65 + Math.random() * 0.45,
        buoyancy: 0.35 + Math.random() * 0.30,
        drag: 6.2 + Math.random() * 0.8,
        colorHex,
      });
    }

    // 2. Ejection-Port Vapor: 1–2 smaller tight puffs right out of EjectionPortSocket
    const portPuffs = 1 + (Math.random() < 0.65 ? 1 : 0);
    for (let i = 0; i < portPuffs; i++) {
      const rSpd = 0.85 + Math.random() * 0.95;
      this.emitSmoke({
        pos: ejectWorld,
        vx: ejectRightDir.x * rSpd + (Math.random() - 0.5) * 0.25,
        vy: ejectRightDir.y * rSpd + 0.35 + Math.random() * 0.35,
        vz: ejectRightDir.z * rSpd + (Math.random() - 0.5) * 0.25,
        size: 0.048 + Math.random() * 0.036,
        grow: 0.24 + Math.random() * 0.14,
        alpha: Math.min(0.42, (0.20 + Math.random() * 0.14) * smokeDensity),
        maxAge: 0.48 + Math.random() * 0.32,
        buoyancy: 0.42 + Math.random() * 0.22,
        drag: 5.5,
        colorHex: 0x6f757d,
      });
    }

    // 3. Incandescent powder sparks (~40% of shots -> 2–5 tiny fast glowing sparks)
    if (Math.random() < 0.42) {
      const sparkCount = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < sparkCount; i++) {
        const spd = 7.5 + Math.random() * 9.5;
        this.emitSpark(
          muzzleWorld,
          barrelDir.x * spd + (Math.random() - 0.5) * 3.8,
          barrelDir.y * spd + (Math.random() - 0.4) * 3.2,
          barrelDir.z * spd + (Math.random() - 0.5) * 3.8,
          0.12 + Math.random() * 0.16,
          0.75 + Math.random() * 0.7,
        );
      }
    }
  }

  /** Emits a delicate hot-brass vapor wisp off a freshly ejected casing during AUTO fire. */
  public spawnCasingVapor(pos: THREE.Vector3, smokeEnabled: boolean, smokeDensity: number): void {
    if (!smokeEnabled || smokeDensity <= 0.01) return;
    this.emitSmoke({
      pos,
      vx: (Math.random() - 0.5) * 0.12,
      vy: 0.22 + Math.random() * 0.18,
      vz: (Math.random() - 0.5) * 0.12,
      size: 0.032 + Math.random() * 0.018,
      grow: 0.14,
      alpha: Math.min(0.28, 0.16 * smokeDensity),
      maxAge: 0.35 + Math.random() * 0.2,
      buoyancy: 0.45,
      drag: 3.5,
      colorHex: 0x8a9096,
    });
  }

  /** Emits floor impact dust puff, concrete chip flecks, and optional amber ricochet spark shower. */
  public spawnFloorImpact(
    point: THREE.Vector3,
    normal: THREE.Vector3,
    reflectDir: THREE.Vector3,
    isRicochet: boolean,
    smokeEnabled: boolean,
    smokeDensity: number,
  ): void {
    if (smokeEnabled && smokeDensity > 0.01) {
      const puffs = 3 + Math.floor(Math.random() * 2);
      for (let i = 0; i < puffs; i++) {
        this.emitSmoke({
          pos: point,
          vx: reflectDir.x * (0.6 + Math.random() * 1.1) + (Math.random() - 0.5) * 0.85,
          vy: Math.max(0.25, normal.y * (0.6 + Math.random() * 1.0)),
          vz: reflectDir.z * (0.6 + Math.random() * 1.1) + (Math.random() - 0.5) * 0.85,
          size: 0.14 + Math.random() * 0.12,
          grow: 0.65,
          alpha: Math.min(0.42, (0.24 + Math.random() * 0.14) * smokeDensity),
          maxAge: 0.55 + Math.random() * 0.35,
          buoyancy: 0.32,
          drag: 3.8,
          colorHex: 0x6e737a,
        });
      }
    }

    // Dark concrete chip flecks on ALL floor hits
    const chipCount = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < chipCount; i++) {
      const c = this.chips[this.chipCursor];
      this.chipCursor = (this.chipCursor + 1) % MAX_CHIPS;
      c.active = true;
      c.age = 0;
      c.maxAge = 0.45 + Math.random() * 0.35;
      c.pos.set(point.x, Math.max(0.012, point.y + 0.012), point.z);
      c.vel.set(
        reflectDir.x * (0.8 + Math.random() * 1.6) + (Math.random() - 0.5) * 2.2,
        1.2 + Math.random() * 2.4,
        reflectDir.z * (0.8 + Math.random() * 1.6) + (Math.random() - 0.5) * 2.2,
      );
      c.rot.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      c.rotVel.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
      c.size = 0.65 + Math.random() * 0.85;
    }

    // Shower of amber sparks on grazing floor ricochet!
    if (isRicochet) {
      const sc = 8 + Math.floor(Math.random() * 5);
      for (let i = 0; i < sc; i++) {
        const spd = 4.5 + Math.random() * 6.5;
        this.emitSpark(
          point,
          reflectDir.x * spd + (Math.random() - 0.5) * 2.8,
          Math.max(0.4, reflectDir.y * spd) + Math.random() * 2.2,
          reflectDir.z * spd + (Math.random() - 0.5) * 2.8,
          0.16 + Math.random() * 0.16,
          0.85 + Math.random() * 0.75,
        );
      }
    }
  }

  /** Ultra-faint razor-thin supersonic tracer glint (18ms, OFF by default). */
  public spawnTracerGlint(start: THREE.Vector3, end: THREE.Vector3): void {
    if (start.distanceToSquared(end) < 0.04) return;
    const t = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACER_GLINTS;
    t.active = true;
    t.age = 0;
    t.maxAge = 0.018;
    const attr = t.geo.getAttribute('position') as THREE.BufferAttribute;
    attr.setXYZ(0, start.x, start.y, start.z);
    attr.setXYZ(1, end.x, end.y, end.z);
    attr.needsUpdate = true;
    t.line.visible = true;
  }

  private emitSmoke(cfg: {
    pos: THREE.Vector3;
    vx: number;
    vy: number;
    vz: number;
    size: number;
    grow: number;
    alpha: number;
    maxAge: number;
    buoyancy: number;
    drag: number;
    colorHex: number;
  }): void {
    const idx = this.smokeCursor;
    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;
    const p = this.smoke[idx];
    p.active = true;
    p.age = 0;
    p.maxAge = cfg.maxAge;
    p.pos.copy(cfg.pos);
    p.vel.set(cfg.vx, cfg.vy, cfg.vz);
    p.size = cfg.size;
    p.grow = cfg.grow;
    p.baseAlpha = cfg.alpha;
    p.buoyancy = cfg.buoyancy;
    p.drag = cfg.drag;
    p.rot = Math.random() * Math.PI * 2;
    p.rotVel = (Math.random() - 0.5) * 1.4;
    p.curlPhase = Math.random() * Math.PI * 2;
    p.colorHex = cfg.colorHex;
    this.smokeMesh.setColorAt(idx, _color.setHex(cfg.colorHex));
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
  }

  private emitSpark(xPos: THREE.Vector3, vx: number, vy: number, vz: number, maxAge: number, scale: number): void {
    const s = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
    s.active = true;
    s.age = 0;
    s.maxAge = maxAge;
    s.pos.copy(xPos);
    s.vel.set(vx, vy, vz);
    s.scale = scale;
  }

  public update(
    dt: number,
    paused: boolean,
    camera: THREE.Camera,
    fireHeat: number,
    timeSinceShot: number,
    smokeEnabled: boolean,
    smokeDensity: number,
  ): void {
    if (paused) return;

    // 1. Exponential muzzle PointLight decay (~32–42 ms)
    if (this.lightIntensity > 0) {
      this.lightIntensity *= Math.exp(-this.lightDecayRate * dt);
      if (this.lightIntensity < 0.08) this.lightIntensity = 0;
      this.muzzlePointLight.intensity = this.lightIntensity;
    }

    // 2. Flame blades timer
    if (this.flameTimer > 0) {
      this.flameTimer -= dt;
      if (this.flameTimer <= 0) {
        this.flameTimer = 0;
        this.flameGroup.visible = false;
      } else {
        const u = this.flameTimer / this.flameDuration;
        this.outerFlameMat.opacity = 0.92 * Math.pow(u, 0.7);
        this.innerFlameMat.opacity = 0.96 * Math.pow(u, 0.5);
      }
    }

    // 3. Post-burst lingering barrel smoke wisp (~1.5–2.8 s whenever fireHeat > 0.22!)
    if (smokeEnabled && smokeDensity > 0.01 && fireHeat > 0.22 && timeSinceShot > 0.14) {
      this.wispTimer = Math.max(this.wispTimer, 1.5 + fireHeat * 1.3);
    }
    if (this.wispTimer > 0) {
      this.wispTimer -= dt;
      this.wispCooldown -= dt;
      if (smokeEnabled && smokeDensity > 0.01 && this.wispCooldown <= 0) {
        this.wispCooldown = 0.14 + Math.random() * 0.10;
        this.muzzleSocket.getWorldPosition(this._tmpPos);
        this.muzzleSocket.getWorldDirection(this._tmpDir).negate();
        this.emitSmoke({
          pos: this._tmpPos,
          vx: this._tmpDir.x * 0.12 + (Math.random() - 0.5) * 0.08,
          vy: 0.34 + Math.random() * 0.22,
          vz: this._tmpDir.z * 0.12 + (Math.random() - 0.5) * 0.08,
          size: 0.042 + Math.random() * 0.025,
          grow: 0.22,
          alpha: Math.min(0.32, 0.22 * smokeDensity * Math.min(1, this.wispTimer / 0.8)),
          maxAge: 0.95 + Math.random() * 0.55,
          buoyancy: 0.52,
          drag: 2.2,
          colorHex: 0x7a8088,
        });
      }
    }

    // 4. Smoke particles (camera-facing billboarding + per-instance alpha fade!)
    camera.getWorldQuaternion(_camQuat);
    let smokeDirty = false;
    let alphaDirty = false;
    for (let i = 0; i < MAX_SMOKE; i++) {
      const p = this.smoke[i];
      if (!p.active) continue;
      smokeDirty = true;
      alphaDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.smokeAlphas[i] = 0;
        this.smokeMesh.setMatrixAt(i, _zeroMat);
        continue;
      }
      const dragMul = Math.exp(-p.drag * dt);
      p.vel.multiplyScalar(dragMul);
      p.vel.y += p.buoyancy * dt;
      // Gentle curl drift sideways
      const curl = Math.sin(p.age * 3.8 + p.curlPhase) * 0.28;
      p.pos.x += (p.vel.x + curl * 0.45) * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += (p.vel.z + Math.cos(p.age * 3.2 + p.curlPhase) * 0.12) * dt;
      p.size += p.grow * dt;
      p.rot += p.rotVel * dt;

      const u = p.age / p.maxAge;
      const fadeIn = Math.min(1, u / 0.10);
      const fadeOut = Math.pow(1 - u, 1.4);
      this.smokeAlphas[i] = p.baseAlpha * fadeIn * fadeOut;

      _zSpin.setFromAxisAngle(_zAxis, p.rot);
      _quat.copy(_camQuat).multiply(_zSpin);
      _scale.set(p.size, p.size, 1);
      _mat4.compose(p.pos, _quat, _scale);
      this.smokeMesh.setMatrixAt(i, _mat4);
    }
    if (smokeDirty) this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (alphaDirty) this.smokeAlphaAttr.needsUpdate = true;

    // 5. Incandescent sparks (gravity + floor bounce)
    let sparkDirty = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      sparkDirty = true;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.sparkMesh.setMatrixAt(i, _zeroMat);
        continue;
      }
      s.vel.y -= 9.81 * dt;
      s.vel.multiplyScalar(Math.exp(-2.4 * dt));
      s.pos.addScaledVector(s.vel, dt);
      if (s.pos.y < 0.006) {
        s.pos.y = 0.006;
        s.vel.y *= -0.45;
        s.vel.x *= 0.72;
        s.vel.z *= 0.72;
      }
      const fade = 1 - s.age / s.maxAge;
      _look.copy(s.pos).add(s.vel);
      _mat4.lookAt(s.pos, _look, _up);
      _quat.setFromRotationMatrix(_mat4);
      const stretch = Math.min(2.6, 0.7 + s.vel.length() * 0.14);
      _scale.set(s.scale * fade, s.scale * fade, s.scale * stretch);
      _mat4.compose(s.pos, _quat, _scale);
      this.sparkMesh.setMatrixAt(i, _mat4);
    }
    if (sparkDirty) this.sparkMesh.instanceMatrix.needsUpdate = true;

    // 6. Dark concrete floor chips
    let chipDirty = false;
    for (let i = 0; i < MAX_CHIPS; i++) {
      const c = this.chips[i];
      if (!c.active) continue;
      chipDirty = true;
      c.age += dt;
      if (c.age >= c.maxAge) {
        c.active = false;
        this.chipMesh.setMatrixAt(i, _zeroMat);
        continue;
      }
      c.vel.y -= 9.81 * dt;
      c.pos.addScaledVector(c.vel, dt);
      c.rot.x += c.rotVel.x * dt;
      c.rot.y += c.rotVel.y * dt;
      c.rot.z += c.rotVel.z * dt;
      if (c.pos.y < 0.008) {
        c.pos.y = 0.008;
        c.vel.y *= -0.32;
        c.vel.x *= 0.65;
        c.vel.z *= 0.65;
        c.rotVel.multiplyScalar(0.6);
      }
      const fade = Math.min(1, (1 - c.age / c.maxAge) * 2.5);
      _quat.setFromEuler(c.rot);
      _scale.setScalar(c.size * fade);
      _mat4.compose(c.pos, _quat, _scale);
      this.chipMesh.setMatrixAt(i, _mat4);
    }
    if (chipDirty) this.chipMesh.instanceMatrix.needsUpdate = true;

    // 7. Short-lived razor-thin tracer glints
    for (let i = 0; i < MAX_TRACER_GLINTS; i++) {
      const t = this.tracers[i];
      if (!t.active) continue;
      t.age += dt;
      if (t.age >= t.maxAge) {
        t.active = false;
        t.line.visible = false;
      }
    }
  }

  public syncDebugArcs(arcs: BallisticArcRecord[], show: boolean): void {
    this.arcGroup.visible = show;
    if (!show) return;
    for (let i = 0; i < CH8_MAX_ARC_HISTORY; i++) {
      const rec = arcs[i];
      const line = this.arcLines[i];
      if (!rec.active || rec.count < 2) {
        line.visible = false;
        continue;
      }
      line.material =
        rec.kind === 'ricochet'
          ? this.arcMatRicochet
          : rec.kind === 'penetration'
            ? this.arcMatPenetration
            : this.arcMatNormal;
      const geo = this.arcGeos[i];
      const attr = geo.getAttribute('position') as THREE.BufferAttribute;
      (attr.array as Float32Array).set(rec.points);
      attr.needsUpdate = true;
      geo.setDrawRange(0, rec.count);
      line.visible = true;
    }
  }

  public getCounts(): { smoke: number; sparks: number } {
    let sm = 0;
    let sp = 0;
    for (let i = 0; i < MAX_SMOKE; i++) if (this.smoke[i].active) sm += 1;
    for (let i = 0; i < MAX_SPARKS; i++) if (this.sparks[i].active) sp += 1;
    return { smoke: sm, sparks: sp };
  }

  public clearAll(): void {
    this.lightIntensity = 0;
    this.muzzlePointLight.intensity = 0;
    this.flameTimer = 0;
    this.flameGroup.visible = false;
    this.wispTimer = 0;
    this.wispCooldown = 0;

    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smoke[i].active = false;
      this.smokeAlphas[i] = 0;
      this.smokeMesh.setMatrixAt(i, _zeroMat);
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.smokeAlphaAttr.needsUpdate = true;

    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparks[i].active = false;
      this.sparkMesh.setMatrixAt(i, _zeroMat);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_CHIPS; i++) {
      this.chips[i].active = false;
      this.chipMesh.setMatrixAt(i, _zeroMat);
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_TRACER_GLINTS; i++) {
      this.tracers[i].active = false;
      this.tracers[i].line.visible = false;
    }

    for (let i = 0; i < CH8_MAX_ARC_HISTORY; i++) {
      this.arcLines[i].visible = false;
      this.arcGeos[i].setDrawRange(0, 0);
    }
  }

  public dispose(): void {
    this.clearAll();
    this.muzzleSocket.remove(this.muzzlePointLight);
    this.muzzleSocket.remove(this.flameGroup);
    this.scene.remove(this.smokeMesh);
    this.scene.remove(this.sparkMesh);
    this.scene.remove(this.chipMesh);
    this.scene.remove(this.arcGroup);
    this.outerFlameTex.dispose();
    this.innerFlameTex.dispose();
    this.outerFlameMat.dispose();
    this.innerFlameMat.dispose();
    this.smokeTex.dispose();
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.sparkGeo.dispose();
    this.sparkMat.dispose();
    this.chipGeo.dispose();
    this.chipMat.dispose();
    this.tracerMat.dispose();
    for (const t of this.tracers) {
      this.scene.remove(t.line);
      t.geo.dispose();
    }
    this.arcMatNormal.dispose();
    this.arcMatRicochet.dispose();
    this.arcMatPenetration.dispose();
    for (const g of this.arcGeos) g.dispose();
  }
}
