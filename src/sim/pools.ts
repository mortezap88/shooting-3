import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import {
  GRP_CASING,
  GRP_FLOOR,
  MAX_BULLET_HOLES,
  MAX_CASINGS,
  MAX_DUST,
  MAX_TRACERS,
} from './config';
import type { PhysicsWorld } from './physics';
import type { RecoilPresetId } from '../weapon/recoilSystem';

interface DustState {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
  grow: number;
}

interface TracerState {
  active: boolean;
  age: number;
  maxAge: number;
}

interface CasingEntry {
  active: boolean;
  body: CANNON.Body;
  age: number;
  settled: boolean;
  lengthScale: number;
  radiusScale: number;
  hotVaporLeft: number;
  vaporTimer: number;
  caliber: RecoilPresetId;
}

const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);
const _zeroMat = new THREE.Matrix4().compose(
  new THREE.Vector3(0, -100, 0),
  new THREE.Quaternion(),
  new THREE.Vector3(0, 0, 0),
);

function makeSoftPuffTex(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.55, 'rgba(235,235,235,0.35)');
  g.addColorStop(1, 'rgba(220,220,220,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Deterministic pre-allocated object pools & ring buffers.
 * ALL InstancedMesh pools explicitly set `frustumCulled = false` and `instanceMatrix.needsUpdate = true`.
 * Zero per-shot allocations & zero setTimeout-faked sounds.
 */
export class SimPools {
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;

  private readonly bulletHoleGeo: THREE.CircleGeometry;
  private readonly bulletHoleMat: THREE.MeshBasicMaterial;
  private readonly bulletHoles: THREE.Mesh[] = [];
  private bulletHoleCursor = 0;

  // True 9x19mm brass casings (radius 0.0049 m, length 0.0195 m) with darkened groove & hollow mouth
  private readonly casingGeo: THREE.LatheGeometry;
  private readonly casingMat: THREE.MeshStandardMaterial;
  private readonly casingBaseColor = new THREE.Color(0x9c8049);
  private lastBrassBrightness = -1;
  private readonly casingMesh: THREE.InstancedMesh;
  private readonly casings: CasingEntry[] = [];
  private readonly casingCaliberByBodyId = new Map<number, RecoilPresetId>();
  private casingCursor = 0;

  private readonly dustGeo: THREE.SphereGeometry;
  private readonly dustMat: THREE.MeshBasicMaterial;
  private readonly dustMesh: THREE.InstancedMesh;
  private readonly dust: DustState[] = [];
  private dustCursor = 0;
  private readonly dustColor = new THREE.Color();
  private readonly puffTex: THREE.CanvasTexture;

  private readonly tracerGeo: THREE.BoxGeometry;
  private readonly tracerMat: THREE.MeshBasicMaterial;
  private readonly tracers: THREE.Mesh[] = [];
  private readonly tracerStates: TracerState[] = [];
  private tracerCursor = 0;

  constructor(scene: THREE.Scene, physics: PhysicsWorld) {
    this.scene = scene;
    this.physics = physics;

    this.puffTex = makeSoftPuffTex();

    // 1. Floor bullet holes (120)
    this.bulletHoleGeo = new THREE.CircleGeometry(0.032, 10);
    this.bulletHoleMat = new THREE.MeshBasicMaterial({
      color: 0x2f333a,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    for (let i = 0; i < MAX_BULLET_HOLES; i++) {
      const m = new THREE.Mesh(this.bulletHoleGeo, this.bulletHoleMat);
      m.visible = false;
      scene.add(m);
      this.bulletHoles.push(m);
    }

    // 5. Realistic tarnished brushed bronze-brass 9x19mm casings (radius 0.0049 m, length 0.0195 m)
    this.casingGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, -0.00975),
        new THREE.Vector2(0.0047, -0.00975),
        new THREE.Vector2(0.0049, -0.00915), // beveled case head
        new THREE.Vector2(0.0049, -0.00795), // extractor rim
        new THREE.Vector2(0.0038, -0.00745), // darkened extractor groove
        new THREE.Vector2(0.0038, -0.00635),
        new THREE.Vector2(0.0049, -0.00565), // main case wall
        new THREE.Vector2(0.0047, 0.00925),
        new THREE.Vector2(0.0045, 0.00975), // hollow mouth lip
        new THREE.Vector2(0.0037, 0.00975),
        new THREE.Vector2(0.0037, 0.00350), // darkened inner mouth cavity
      ],
      12,
    );
    // Darken extractor groove & hollow mouth interior via vertex colors (zero extra draw calls!)
    const posAttr = this.casingGeo.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      const r = Math.hypot(posAttr.getX(i), posAttr.getZ(i));
      const y = posAttr.getY(i);
      let shade = 1.0;
      if (y > 0.0030 && r < 0.0041) {
        shade = 0.22; // deep dark hollow mouth cavity
      } else if (y > -0.0077 && y < -0.0061 && r < 0.0042) {
        shade = 0.42; // darkened extractor rim groove
      }
      colors[i * 3] = shade;
      colors[i * 3 + 1] = shade * 0.96;
      colors[i * 3 + 2] = shade * 0.88;
    }
    this.casingGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.casingGeo.rotateZ(Math.PI * 0.5); // cylinder axis aligns along local X

    this.casingMat = new THREE.MeshStandardMaterial({
      color: this.casingBaseColor.clone().multiplyScalar(0.85),
      metalness: 0.85,
      roughness: 0.36,
      vertexColors: true,
    });
    this.lastBrassBrightness = 0.85;
    this.casingMesh = new THREE.InstancedMesh(this.casingGeo, this.casingMat, MAX_CASINGS);
    this.casingMesh.frustumCulled = false;
    this.casingMesh.castShadow = true;
    this.casingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.casingMesh);

    for (let i = 0; i < MAX_CASINGS; i++) {
      const body = new CANNON.Body({
        mass: 0.008,
        material: physics.casingMaterial,
        shape: new CANNON.Box(new CANNON.Vec3(0.00975, 0.0049, 0.0049)),
        collisionFilterGroup: GRP_CASING,
        collisionFilterMask: GRP_FLOOR,
        linearDamping: 0.12,
        angularDamping: 0.28,
      });
      body.position.set(0, -100, 0);
      this.casingMesh.setMatrixAt(i, _zeroMat);
      this.casings.push({
        active: false,
        body,
        age: 0,
        settled: false,
        lengthScale: 1.0,
        radiusScale: 1.0,
        hotVaporLeft: 0,
        vaporTimer: 0,
        caliber: 'mp5',
      });
      this.casingCaliberByBodyId.set(body.id, 'mp5');
    }
    this.casingMesh.instanceMatrix.needsUpdate = true;

    // 7. Floor dust / blood mist puffs (48)
    this.dustGeo = new THREE.SphereGeometry(0.08, 6, 5);
    this.dustMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: this.puffTex,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    this.dustMesh = new THREE.InstancedMesh(this.dustGeo, this.dustMat, MAX_DUST);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.dustMesh);
    for (let i = 0; i < MAX_DUST; i++) {
      this.dustMesh.setMatrixAt(i, _zeroMat);
      this.dustMesh.setColorAt(i, new THREE.Color(0xc8cbd1));
      this.dust.push({
        active: false,
        age: 0,
        maxAge: 0.45,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scale: 0.5,
        grow: 2.0,
      });
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
    if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;

    // 8. Short-lived ballistic tracers (12)
    this.tracerGeo = new THREE.BoxGeometry(0.0038, 0.0038, 1);
    this.tracerMat = new THREE.MeshBasicMaterial({
      color: 0xffd78c,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    for (let i = 0; i < MAX_TRACERS; i++) {
      const m = new THREE.Mesh(this.tracerGeo, this.tracerMat);
      m.visible = false;
      scene.add(m);
      this.tracers.push(m);
      this.tracerStates.push({ active: false, age: 0, maxAge: 0.048 });
    }
  }

  public spawnBulletHole(point: THREE.Vector3, normal: THREE.Vector3): void {
    const m = this.bulletHoles[this.bulletHoleCursor];
    this.bulletHoleCursor = (this.bulletHoleCursor + 1) % MAX_BULLET_HOLES;
    m.position.copy(point).addScaledVector(normal, 0.004);
    _quat.setFromUnitVectors(_zAxis, normal);
    m.quaternion.copy(_quat);
    m.rotateZ(Math.random() * Math.PI * 2);
    const s = 0.8 + Math.random() * 0.55;
    m.scale.set(s, s, 1);
    m.visible = true;
  }

  public spawnCasing(
    worldPos: THREE.Vector3,
    rightDir: THREE.Vector3,
    upDir: THREE.Vector3,
    fwdDir: THREE.Vector3,
    playerVel: THREE.Vector3,
    ejectForceScale = 1.0,
    lengthScale = 1.2,
    radiusScale = 1.2,
    isAutoBurst = false,
    caliber: RecoilPresetId = 'mp5',
  ): void {
    const idx = this.casingCursor;
    this.casingCursor = (this.casingCursor + 1) % MAX_CASINGS;
    const entry = this.casings[idx];

    if (!entry.active) {
      this.physics.world.addBody(entry.body);
      this.physics.registerBodyAudio(entry.body, 'casing_floor');
      entry.active = true;
    }
    this.physics.resetCasingBounces(entry.body);
    entry.age = 0;
    entry.settled = false;
    entry.lengthScale = lengthScale;
    entry.radiusScale = radiusScale;
    entry.hotVaporLeft = isAutoBurst ? 0.24 : 0;
    entry.vaporTimer = 0.04;
    entry.caliber = caliber;
    this.casingCaliberByBodyId.set(entry.body.id, caliber);

    const b = entry.body;
    b.wakeUp();
    b.position.set(worldPos.x, worldPos.y, worldPos.z);
    // Orient right-side-up with subtle random roll variation
    b.quaternion.setFromEuler(
      (Math.random() - 0.5) * 0.45,
      Math.atan2(fwdDir.x, fwdDir.z) + (Math.random() - 0.5) * 0.5,
      (Math.random() - 0.5) * 0.45,
    );

    const force = Math.max(0.25, ejectForceScale);
    const ejectRight = (1.7 + Math.random() * 1.2) * force; // +X right 1.7–2.9 m/s
    const ejectUp = (1.5 + Math.random() * 1.1) * force; // +Y up 1.5–2.6 m/s
    const ejectBack = -(0.3 + Math.random() * 0.8) * force; // +Z back 0.3–1.1 m/s (fwdDir is -Z)
    b.velocity.set(
      playerVel.x + rightDir.x * ejectRight + upDir.x * ejectUp + fwdDir.x * ejectBack,
      playerVel.y + rightDir.y * ejectRight + upDir.y * ejectUp + fwdDir.y * ejectBack,
      playerVel.z + rightDir.z * ejectRight + upDir.z * ejectUp + fwdDir.z * ejectBack,
    );
    const spinSign = Math.random() < 0.5 ? -1 : 1;
    // Faster chaotic tumble spin (26–52 rad/s) so airborne hulls glint organically out of EjectionPortSocket
    b.angularVelocity.set(
      (26 + Math.random() * 26) * spinSign,
      (26 + Math.random() * 24) * (Math.random() < 0.5 ? -1 : 1),
      -(28 + Math.random() * 24),
    );
  }

  public setBrassBrightness(brightnessRaw: number): void {
    const b = Math.max(0.4, Math.min(1.5, Number.isFinite(brightnessRaw) ? brightnessRaw : 0.85));
    if (Math.abs(b - this.lastBrassBrightness) < 0.001) return;
    this.lastBrassBrightness = b;
    this.casingMat.color.copy(this.casingBaseColor).multiplyScalar(b);
  }

  public getCasingCaliberByBodyId(bodyId: number): RecoilPresetId {
    return this.casingCaliberByBodyId.get(bodyId) ?? 'mp5';
  }

  public getRestingCasingCount(): number {
    let n = 0;
    for (let i = 0; i < MAX_CASINGS; i++) {
      if (this.casings[i].active && this.casings[i].settled) n += 1;
    }
    return n;
  }

  public spawnFloorDust(worldPoint: THREE.Vector3, reflectDir: THREE.Vector3): void {
    for (let i = 0; i < 6; i++) {
      const p = this.dust[this.dustCursor];
      this.dustMesh.setColorAt(this.dustCursor, this.dustColor.setHex(0xb8bcc4));
      this.dustCursor = (this.dustCursor + 1) % MAX_DUST;
      p.active = true;
      p.age = 0;
      p.maxAge = 0.28 + Math.random() * 0.18;
      p.pos.copy(worldPoint).add(new THREE.Vector3(0, 0.03, 0));
      p.vel.set(
        reflectDir.x * (0.9 + Math.random() * 1.2) + (Math.random() - 0.5) * 1.2,
        0.85 + Math.random() * 1.4,
        reflectDir.z * (0.9 + Math.random() * 1.2) + (Math.random() - 0.5) * 1.2,
      );
      p.scale = 0.55 + Math.random() * 0.4;
      p.grow = 2.1;
    }
    if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
  }

  /** Subtle rising propellant smoke wisp from muzzle / ejection port */
  public spawnSmokeWisp(worldPoint: THREE.Vector3, fwdDir: THREE.Vector3): void {
    const p = this.dust[this.dustCursor];
    this.dustMesh.setColorAt(this.dustCursor, this.dustColor.setHex(0xd4d7dc));
    this.dustCursor = (this.dustCursor + 1) % MAX_DUST;
    p.active = true;
    p.age = 0;
    p.maxAge = 0.42 + Math.random() * 0.22;
    p.pos.copy(worldPoint);
    p.vel.set(
      fwdDir.x * 0.45 + (Math.random() - 0.5) * 0.14,
      0.32 + Math.random() * 0.18,
      fwdDir.z * 0.45 + (Math.random() - 0.5) * 0.14,
    );
    p.scale = 0.38 + Math.random() * 0.16;
    p.grow = 1.4;
    if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
  }

  public spawnTracer(start: THREE.Vector3, end: THREE.Vector3): void {
    const dist = start.distanceTo(end);
    if (dist < 0.18) return;
    const idx = this.tracerCursor;
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS;
    const m = this.tracers[idx];
    const s = this.tracerStates[idx];
    s.active = true;
    s.age = 0;
    s.maxAge = 0.048;
    _pos.copy(start).add(end).multiplyScalar(0.5);
    m.position.copy(_pos);
    m.lookAt(end);
    m.scale.set(1, 1, Math.min(dist, 48));
    m.visible = true;
  }

  public update(
    dt: number,
    gravity: number,
    onHotCasingVapor?: (pos: THREE.Vector3) => void,
  ): void {
    // 1. Casings synced straight from cannon-es rigid bodies (frustumCulled = false!)
    let casingDirty = false;
    for (let i = 0; i < MAX_CASINGS; i++) {
      const c = this.casings[i];
      if (!c.active) continue;
      casingDirty = true;
      c.age += dt;
      const b = c.body;
      _quat.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      // Casing cylinder length lies along local X; compute vertical extent from orientation
      const sinTilt = Math.min(1, Math.abs(2 * (_quat.x * _quat.y + _quat.w * _quat.z)));
      const cosTilt = Math.sqrt(Math.max(0, 1 - sinTilt * sinTilt));
      const minFloorY = 0.00975 * c.lengthScale * sinTilt + 0.0049 * c.radiusScale * cosTilt;
      if (b.position.y < minFloorY) {
        b.position.y = minFloorY;
        if (b.velocity.y < 0) b.velocity.y *= -0.34;
      }
      // Gently tip casings that try to balance upright on their flat case head / mouth
      if (!c.settled && c.age > 0.20 && b.position.y <= minFloorY + 0.022 && sinTilt > 0.42) {
        b.angularVelocity.z += (b.angularVelocity.z >= 0 ? 1 : -1) * 5.2 * dt;
      }
      // Manual sleep once settled flat on floor (speed < 0.08 m/s)
      if (!c.settled && c.age > 0.25 && b.position.y <= minFloorY + 0.018 && sinTilt <= 0.35) {
        const spd = b.velocity.length();
        const angSpd = b.angularVelocity.length();
        if (spd < 0.08 && angSpd < 0.45) {
          b.velocity.set(0, 0, 0);
          b.angularVelocity.set(0, 0, 0);
          c.settled = true;
        }
      }
      // Optional hot-brass vapor wisp on freshly ejected AUTO casings
      if (c.hotVaporLeft > 0 && onHotCasingVapor) {
        c.hotVaporLeft -= dt;
        c.vaporTimer -= dt;
        if (c.vaporTimer <= 0) {
          c.vaporTimer = 0.075;
          _pos.set(b.position.x, b.position.y, b.position.z);
          onHotCasingVapor(_pos);
        }
      }
      _pos.set(b.position.x, b.position.y, b.position.z);
      _quat.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      _scale.set(c.lengthScale, c.radiusScale, c.radiusScale);
      _mat4.compose(_pos, _quat, _scale);
      this.casingMesh.setMatrixAt(i, _mat4);
    }
    if (casingDirty) this.casingMesh.instanceMatrix.needsUpdate = true;

    // 2. Floor dust / smoke wisps (legacy blood droplets removed — owned exclusively by BloodSystem!)
    void gravity;
    let dustDirty = false;
    for (let i = 0; i < MAX_DUST; i++) {
      const p = this.dust[i];
      if (!p.active) continue;
      dustDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.dustMesh.setMatrixAt(i, _zeroMat);
        continue;
      }
      p.vel.multiplyScalar(Math.exp(-3.4 * dt));
      p.pos.addScaledVector(p.vel, dt);
      p.scale += p.grow * dt;
      const fade = 1 - p.age / p.maxAge;
      const s = p.scale * fade;
      _quat.identity();
      _scale.set(s, s, s);
      _mat4.compose(p.pos, _quat, _scale);
      this.dustMesh.setMatrixAt(i, _mat4);
    }
    if (dustDirty) this.dustMesh.instanceMatrix.needsUpdate = true;

    // 4. Short-lived tracers
    for (let i = 0; i < MAX_TRACERS; i++) {
      const s = this.tracerStates[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.tracers[i].visible = false;
      }
    }
  }

  public clearAll(): void {
    for (let i = 0; i < MAX_BULLET_HOLES; i++) this.bulletHoles[i].visible = false;
    for (let i = 0; i < MAX_CASINGS; i++) {
      const c = this.casings[i];
      if (c.active) {
        this.physics.unregisterBodyAudio(c.body);
        this.physics.world.removeBody(c.body);
        c.active = false;
      }
      c.settled = false;
      c.age = 0;
      c.hotVaporLeft = 0;
      c.body.position.set(0, -100, 0);
      c.body.velocity.set(0, 0, 0);
      c.body.angularVelocity.set(0, 0, 0);
      this.casingMesh.setMatrixAt(i, _zeroMat);
    }
    this.casingMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_DUST; i++) {
      this.dust[i].active = false;
      this.dustMesh.setMatrixAt(i, _zeroMat);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_TRACERS; i++) {
      this.tracerStates[i].active = false;
      this.tracers[i].visible = false;
    }
  }

  public dispose(): void {
    this.clearAll();
    this.bulletHoleGeo.dispose();
    this.bulletHoleMat.dispose();
    this.puffTex.dispose();
    this.casingGeo.dispose();
    this.casingMat.dispose();
    this.dustGeo.dispose();
    this.dustMat.dispose();
    this.tracerGeo.dispose();
    this.tracerMat.dispose();
  }
}
