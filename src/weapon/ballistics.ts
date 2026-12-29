/**
 * Chapter 8: Standalone Swept Physical Ballistics, Penetration & Grazing Ricochet Engine.
 * Zero Three.js / DOM dependencies so `node:test` runs cleanly in milliseconds.
 *
 * - Pre-allocated pool (MAX_PROJECTILES = 32), zero per-shot heap allocations
 * - Caliber profiles synced automatically with Ch.7 recoil presets (mp5 / 556 / 762)
 * - Fixed-timestep swept integration with gravity (-9.81) and quadratic aerodynamic drag
 * - Point-blank safe segment 0 start behind MuzzleSocket
 * - Soft-target limb penetration + high-energy 5.56/7.62 over-penetration with ignoreBodyId
 * - Floor grazing ricochet (< 18 deg incidence, keRatio > 0.25, max 1 ricochet per round)
 * - Last 5 ballistic arc histories for Ch.8 Debug overlay
 */

import type { RecoilPresetId } from './recoilSystem.ts';

export const CH8_MAX_PROJECTILES = 32;
export const CH8_MAX_ARC_HISTORY = 5;
export const CH8_MAX_ARC_POINTS = 48;
export const CH8_RICOCHET_MAX_ANGLE_DEG = 18.0;
export const CH8_RICOCHET_MAX_ANGLE_RAD = (CH8_RICOCHET_MAX_ANGLE_DEG * Math.PI) / 180;
export const CH8_MIN_KE_RATIO = 0.15;

export interface CaliberProfile {
  id: RecoilPresetId;
  label: string;
  muzzleVel: number; // m/s
  massKg: number; // kg
  dragCoef: number; // quadratic drag coefficient (1/m)
  casingLengthScale: number; // visual scale multiplier vs 9x19
  casingRadiusScale: number;
  flashScale: number; // multiplier for muzzle light & flame blades
  penetratesTorso: boolean; // 5.56 / 7.62 high-energy over-penetration
  exitOffsetM: number; // offset past hitPoint to avoid self-intersection
}

export const CH8_CALIBER_PROFILES: Record<RecoilPresetId, CaliberProfile> = {
  mp5: {
    id: 'mp5',
    label: '9×19mm',
    muzzleVel: 390,
    massKg: 0.008,
    dragCoef: 0.0008,
    casingLengthScale: 1.0,
    casingRadiusScale: 1.0,
    flashScale: 1.0,
    penetratesTorso: false,
    exitOffsetM: 0.08,
  },
  '556': {
    id: '556',
    label: '5.56×45mm',
    muzzleVel: 880,
    massKg: 0.004,
    dragCoef: 0.0006,
    casingLengthScale: 1.72,
    casingRadiusScale: 0.92,
    flashScale: 1.24,
    penetratesTorso: true,
    exitOffsetM: 0.08,
  },
  '762': {
    id: '762',
    label: '7.62×51mm',
    muzzleVel: 820,
    massKg: 0.0097,
    dragCoef: 0.0005,
    casingLengthScale: 1.98,
    casingRadiusScale: 1.08,
    flashScale: 1.42,
    penetratesTorso: true,
    exitOffsetM: 0.08,
  },
};

export interface Ch8Config {
  showTracerGlint: boolean; // default OFF
  showSmokeAndSparks: boolean; // default ON
  showBallisticArcs: boolean; // default OFF (last 5 swept shots + ricochets/penetration)
  enablePenetration: boolean; // default ON
  enableRicochets: boolean; // default ON
  muzzleFlashIntensity: number; // 0..2.0, default 1.0
  smokeDensity: number; // 0..2.0, default 1.0
  casingEjectionForce: number; // 0.5..2.0, default 1.0
  casingScale: number; // 0.7..1.8, default 1.0 (true 9x19mm proportions)
  brassBrightness: number; // 0.4..1.5, default 0.85 (tarnished brushed bronze-brass)
  bulletDropScale: number; // 0.2..2.5, default 1.0 (scales gravity/drag drop feel)
}

export const DEFAULT_CH8_CONFIG: Ch8Config = {
  showTracerGlint: false,
  showSmokeAndSparks: true,
  showBallisticArcs: false,
  enablePenetration: true,
  enableRicochets: true,
  muzzleFlashIntensity: 1.0,
  smokeDensity: 1.0,
  casingEjectionForce: 1.0,
  casingScale: 1.0,
  brassBrightness: 0.85,
  bulletDropScale: 1.0,
};

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export type ArcSegmentKind = 'normal' | 'ricochet' | 'penetration';

export interface BallisticArcRecord {
  active: boolean;
  kind: ArcSegmentKind;
  count: number;
  points: Float32Array; // interleaved x,y,z (CH8_MAX_ARC_POINTS * 3)
}

export interface BallisticProjectile {
  active: boolean;
  caliber: RecoilPresetId;
  muzzleVel: number;
  massKg: number;
  dragCoef: number;
  prevPosX: number;
  prevPosY: number;
  prevPosZ: number;
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  sweepStartX: number; // segment 0 starts behind muzzle for point-blank safety
  sweepStartY: number;
  sweepStartZ: number;
  hasSweepAnchor: boolean;
  age: number;
  maxAge: number;
  isRicochet: boolean;
  ricochetCount: number;
  penetrationCount: number;
  ignoreBodyId: number; // -1 = none (prevents hitting exact same bone twice on exit!)
  arcSlot: number; // index into arcs[] (-1 if none)
  arcSampleTimer: number;
}

export type LastImpactKind = 'None' | 'Part' | 'Floor' | 'Ricochet' | 'Penetrate';

export interface Ch8Telemetry {
  activeProjectiles: number;
  activeSmoke: number;
  activeSparks: number;
  restingCasings: number;
  maxCasings: number;
  lastImpactKind: LastImpactKind;
  lastImpactLabel: string;
  lastImpactVelMps: number;
  lastImpactKePct: number;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

/** Checks if a hit bodyPart counts as a soft extremity that any caliber can pass through. */
export function isExtremityPart(part: string): boolean {
  return (
    part === 'upperArmL' ||
    part === 'upperArmR' ||
    part === 'forearmL' ||
    part === 'forearmR' ||
    part === 'shinL' ||
    part === 'shinR' ||
    part === 'handL' ||
    part === 'handR'
  );
}

/** Computes clamped kinetic energy ratio ∈ [0.15, 1.0] relative to muzzle velocity. */
export function computeKeRatio(speedSq: number, muzzleVel: number): number {
  const denom = Math.max(1, muzzleVel * muzzleVel);
  return clamp(speedSq / denom, CH8_MIN_KE_RATIO, 1.0);
}

/**
 * Pure floor grazing ricochet calculation.
 * Returns reflected direction (with subtle ±4° scatter) and speed retention (0.45–0.60x)
 * when incidence angle from horizontal is < 18° and keRatio > 0.25.
 */
export function evaluateFloorRicochet(
  dirX: number,
  dirY: number,
  dirZ: number,
  normX: number,
  normY: number,
  normZ: number,
  keRatio: number,
  randSignedA: number,
  randSignedB: number,
  randUnitC: number,
): { ricochet: boolean; reflectX: number; reflectY: number; reflectZ: number; speedRetain: number; angleDeg: number } {
  const dLen = Math.hypot(dirX, dirY, dirZ) || 1;
  const dx = dirX / dLen;
  const dy = dirY / dLen;
  const dz = dirZ / dLen;
  const nLen = Math.hypot(normX, normY, normZ) || 1;
  const nx = normX / nLen;
  const ny = normY / nLen;
  const nz = normZ / nLen;

  const dot = dx * nx + dy * ny + dz * nz;
  const sinAngle = Math.min(1, Math.abs(dot));
  const grazingRad = Math.asin(sinAngle);
  const angleDeg = (grazingRad * 180) / Math.PI;

  // Reflect d across n: r = d - 2*(d·n)*n
  let rx = dx - 2 * dot * nx;
  let ry = dy - 2 * dot * ny;
  let rz = dz - 2 * dot * nz;

  const willRicochet = angleDeg < CH8_RICOCHET_MAX_ANGLE_DEG && keRatio > 0.25 && ry > 0.005;
  if (willRicochet) {
    // Add realistic ±4° surface-roughness scatter
    const scatterRad = (4 * Math.PI) / 180;
    const sYaw = randSignedA * scatterRad;
    const sPitch = Math.abs(randSignedB) * scatterRad * 0.65;
    const cosY = Math.cos(sYaw);
    const sinY = Math.sin(sYaw);
    const tx = rx * cosY - rz * sinY;
    const tz = rx * sinY + rz * cosY;
    rx = tx;
    ry = Math.max(0.03, ry + sPitch);
    rz = tz;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;
  }

  // Lose 40–55% velocity on bounce -> retain 45–60%
  const speedRetain = 0.45 + randUnitC * 0.15;
  return { ricochet: willRicochet, reflectX: rx, reflectY: ry, reflectZ: rz, speedRetain, angleDeg };
}

/**
 * Decides whether a round penetrates through a hit bone and computes exit velocity retention (28–45%).
 */
export function evaluatePenetration(
  caliber: RecoilPresetId,
  bodyPart: string,
  keRatio: number,
  penetrationCount: number,
  enabled: boolean,
  randUnit: number,
): { penetrate: boolean; velRetain: number } {
  if (!enabled || penetrationCount >= 1) {
    return { penetrate: false, velRetain: 0 };
  }
  const prof = CH8_CALIBER_PROFILES[caliber];
  const ext = isExtremityPart(bodyPart);
  const torsoHighEnergy = prof.penetratesTorso && (bodyPart === 'torso' || bodyPart === 'head' || bodyPart === 'pelvis') && keRatio > 0.35;
  if (!ext && !torsoHighEnergy) {
    return { penetrate: false, velRetain: 0 };
  }
  if (ext && keRatio < 0.2) {
    return { penetrate: false, velRetain: 0 };
  }
  // Lose 55–72% velocity -> retain 28–45%
  const velRetain = 0.28 + randUnit * 0.17;
  return { penetrate: true, velRetain };
}

export class BallisticsPool {
  public readonly config: Ch8Config;
  public readonly projectiles: BallisticProjectile[] = Array.from({ length: CH8_MAX_PROJECTILES }, () => ({
    active: false,
    caliber: 'mp5',
    muzzleVel: CH8_CALIBER_PROFILES.mp5.muzzleVel,
    massKg: CH8_CALIBER_PROFILES.mp5.massKg,
    dragCoef: CH8_CALIBER_PROFILES.mp5.dragCoef,
    prevPosX: 0,
    prevPosY: 0,
    prevPosZ: 0,
    posX: 0,
    posY: 0,
    posZ: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    sweepStartX: 0,
    sweepStartY: 0,
    sweepStartZ: 0,
    hasSweepAnchor: false,
    age: 0,
    maxAge: 2.0,
    isRicochet: false,
    ricochetCount: 0,
    penetrationCount: 0,
    ignoreBodyId: -1,
    arcSlot: -1,
    arcSampleTimer: 0,
  }));
  private cursor = 0;

  public readonly arcs: BallisticArcRecord[] = Array.from({ length: CH8_MAX_ARC_HISTORY }, () => ({
    active: false,
    kind: 'normal',
    count: 0,
    points: new Float32Array(CH8_MAX_ARC_POINTS * 3),
  }));
  private arcCursor = 0;

  public lastImpactKind: LastImpactKind = 'None';
  public lastImpactLabel = '—';
  public lastImpactVelMps = 0;
  public lastImpactKePct = 0;

  private rng = 0x51a7c3d9;

  constructor(initialConfig: Partial<Ch8Config> = {}, seed = 0x51a7c3d9) {
    this.config = { ...DEFAULT_CH8_CONFIG, ...initialConfig };
    this.rng = (seed >>> 0) || 1;
  }

  public rand(): number {
    this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0;
    return this.rng / 0xffffffff;
  }

  public randSigned(): number {
    return this.rand() * 2 - 1;
  }

  public setConfig(partial: Partial<Ch8Config>): void {
    Object.assign(this.config, partial);
  }

  public resetConfigDefaults(): Ch8Config {
    Object.assign(this.config, DEFAULT_CH8_CONFIG);
    return { ...this.config };
  }

  public clear(): void {
    for (let i = 0; i < CH8_MAX_PROJECTILES; i++) {
      this.projectiles[i].active = false;
      this.projectiles[i].ignoreBodyId = -1;
      this.projectiles[i].hasSweepAnchor = false;
      this.projectiles[i].arcSlot = -1;
    }
    for (let i = 0; i < CH8_MAX_ARC_HISTORY; i++) {
      this.arcs[i].active = false;
      this.arcs[i].count = 0;
      this.arcs[i].kind = 'normal';
    }
    this.cursor = 0;
    this.arcCursor = 0;
    this.lastImpactKind = 'None';
    this.lastImpactLabel = '—';
    this.lastImpactVelMps = 0;
    this.lastImpactKePct = 0;
  }

  private allocArc(kind: ArcSegmentKind, startX: number, startY: number, startZ: number): number {
    const slot = this.arcCursor;
    this.arcCursor = (this.arcCursor + 1) % CH8_MAX_ARC_HISTORY;
    const arc = this.arcs[slot];
    arc.active = true;
    arc.kind = kind;
    arc.count = 1;
    arc.points[0] = startX;
    arc.points[1] = startY;
    arc.points[2] = startZ;
    return slot;
  }

  public appendArcPoint(slot: number, x: number, y: number, z: number): void {
    if (slot < 0 || slot >= CH8_MAX_ARC_HISTORY) return;
    const arc = this.arcs[slot];
    if (!arc.active) return;
    if (arc.count < CH8_MAX_ARC_POINTS) {
      const base = arc.count * 3;
      arc.points[base] = x;
      arc.points[base + 1] = y;
      arc.points[base + 2] = z;
      arc.count += 1;
    } else {
      const last = (CH8_MAX_ARC_POINTS - 1) * 3;
      arc.points[last] = x;
      arc.points[last + 1] = y;
      arc.points[last + 2] = z;
    }
  }

  /**
   * Spawns a physical swept projectile aligned strictly with MuzzleSocket world forward.
   * Segment 0 sweeps from `safeAnchor` behind the muzzle so point-blank shots never tunnel past targets!
   */
  public spawnShot(
    muzzle: Vec3Like,
    dir: Vec3Like,
    caliber: RecoilPresetId,
    safeAnchor?: Vec3Like,
  ): BallisticProjectile {
    const prof = CH8_CALIBER_PROFILES[caliber];
    const dLen = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const dx = dir.x / dLen;
    const dy = dir.y / dLen;
    const dz = dir.z / dLen;

    const p = this.projectiles[this.cursor];
    this.cursor = (this.cursor + 1) % CH8_MAX_PROJECTILES;

    p.active = true;
    p.caliber = caliber;
    p.muzzleVel = prof.muzzleVel;
    p.massKg = prof.massKg;
    p.dragCoef = prof.dragCoef;
    p.posX = muzzle.x;
    p.posY = muzzle.y;
    p.posZ = muzzle.z;
    p.prevPosX = muzzle.x;
    p.prevPosY = muzzle.y;
    p.prevPosZ = muzzle.z;
    p.velX = dx * prof.muzzleVel;
    p.velY = dy * prof.muzzleVel;
    p.velZ = dz * prof.muzzleVel;
    if (safeAnchor) {
      p.sweepStartX = safeAnchor.x;
      p.sweepStartY = safeAnchor.y;
      p.sweepStartZ = safeAnchor.z;
      p.hasSweepAnchor = true;
    } else {
      p.sweepStartX = muzzle.x;
      p.sweepStartY = muzzle.y;
      p.sweepStartZ = muzzle.z;
      p.hasSweepAnchor = false;
    }
    p.age = 0;
    p.maxAge = 2.0;
    p.isRicochet = false;
    p.ricochetCount = 0;
    p.penetrationCount = 0;
    p.ignoreBodyId = -1;
    p.arcSlot = this.allocArc('normal', muzzle.x, muzzle.y, muzzle.z);
    p.arcSampleTimer = 0;
    return p;
  }

  /** Spawns a weakened continuation projectile past a soft-target limb or high-energy torso hit. */
  public spawnPenetration(
    parent: BallisticProjectile,
    hitPoint: Vec3Like,
    dir: Vec3Like,
    velRetain: number,
    ignoreBodyId: number,
  ): BallisticProjectile {
    const prof = CH8_CALIBER_PROFILES[parent.caliber];
    const dLen = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const dx = dir.x / dLen;
    const dy = dir.y / dLen;
    const dz = dir.z / dLen;
    const speed = Math.hypot(parent.velX, parent.velY, parent.velZ) * velRetain;
    const offset = prof.exitOffsetM;

    const p = this.projectiles[this.cursor];
    this.cursor = (this.cursor + 1) % CH8_MAX_PROJECTILES;

    p.active = true;
    p.caliber = parent.caliber;
    p.muzzleVel = parent.muzzleVel;
    p.massKg = parent.massKg;
    p.dragCoef = parent.dragCoef;
    p.posX = hitPoint.x + dx * offset;
    p.posY = hitPoint.y + dy * offset;
    p.posZ = hitPoint.z + dz * offset;
    p.prevPosX = p.posX;
    p.prevPosY = p.posY;
    p.prevPosZ = p.posZ;
    p.velX = dx * speed;
    p.velY = dy * speed;
    p.velZ = dz * speed;
    p.hasSweepAnchor = false;
    p.age = 0.001;
    p.maxAge = 1.0;
    p.isRicochet = parent.isRicochet;
    p.ricochetCount = parent.ricochetCount;
    p.penetrationCount = parent.penetrationCount + 1;
    p.ignoreBodyId = ignoreBodyId;
    p.arcSlot = this.allocArc('penetration', hitPoint.x, hitPoint.y, hitPoint.z);
    p.arcSampleTimer = 0;
    return p;
  }

  /** Spawns a grazing floor ricochet projectile (max 1 per round). */
  public spawnRicochet(
    parent: BallisticProjectile,
    hitPoint: Vec3Like,
    reflectDir: Vec3Like,
    speedRetain: number,
  ): BallisticProjectile {
    const rLen = Math.hypot(reflectDir.x, reflectDir.y, reflectDir.z) || 1;
    const rx = reflectDir.x / rLen;
    const ry = reflectDir.y / rLen;
    const rz = reflectDir.z / rLen;
    const speed = Math.max(35, Math.hypot(parent.velX, parent.velY, parent.velZ) * speedRetain);

    const p = this.projectiles[this.cursor];
    this.cursor = (this.cursor + 1) % CH8_MAX_PROJECTILES;

    p.active = true;
    p.caliber = parent.caliber;
    p.muzzleVel = parent.muzzleVel;
    p.massKg = parent.massKg;
    p.dragCoef = parent.dragCoef;
    p.posX = hitPoint.x + rx * 0.025;
    p.posY = Math.max(0.015, hitPoint.y + ry * 0.025);
    p.posZ = hitPoint.z + rz * 0.025;
    p.prevPosX = p.posX;
    p.prevPosY = p.posY;
    p.prevPosZ = p.posZ;
    p.velX = rx * speed;
    p.velY = ry * speed;
    p.velZ = rz * speed;
    p.hasSweepAnchor = false;
    p.age = 0.001;
    p.maxAge = 0.75;
    p.isRicochet = true;
    p.ricochetCount = parent.ricochetCount + 1;
    p.penetrationCount = parent.penetrationCount;
    p.ignoreBodyId = -1;
    p.arcSlot = this.allocArc('ricochet', hitPoint.x, hitPoint.y, hitPoint.z);
    p.arcSampleTimer = 0;
    return p;
  }

  /**
   * Integrates one projectile by `dt` using gravity + quadratic drag:
   *   v += (g - drag * |v| * v) * dt
   * Returns true if the projectile remains alive for swept collision detection this step.
   */
  public integrateOne(p: BallisticProjectile, dt: number, gravityY: number): boolean {
    if (!p.active || dt <= 0) return false;
    const dropScale = clamp(this.config.bulletDropScale, 0.2, 2.5);
    const isFirstSeg = p.age === 0 && p.hasSweepAnchor;

    if (isFirstSeg) {
      p.prevPosX = p.sweepStartX;
      p.prevPosY = p.sweepStartY;
      p.prevPosZ = p.sweepStartZ;
      p.hasSweepAnchor = false;
    } else {
      p.prevPosX = p.posX;
      p.prevPosY = p.posY;
      p.prevPosZ = p.posZ;
    }

    const speed = Math.hypot(p.velX, p.velY, p.velZ);
    const dragFactor = p.dragCoef * dropScale * speed;
    p.velX += -dragFactor * p.velX * dt;
    p.velY += (gravityY * dropScale - dragFactor * p.velY) * dt;
    p.velZ += -dragFactor * p.velZ * dt;

    p.posX += p.velX * dt;
    p.posY += p.velY * dt;
    p.posZ += p.velZ * dt;

    p.age += dt;
    p.arcSampleTimer += dt;
    if (p.arcSlot >= 0 && p.arcSampleTimer >= 0.016) {
      p.arcSampleTimer = 0;
      this.appendArcPoint(p.arcSlot, p.posX, p.posY, p.posZ);
    }

    if (p.age >= p.maxAge || p.posY < -2 || Math.abs(p.posX) > 120 || Math.abs(p.posZ) > 140) {
      p.active = false;
      return false;
    }
    return true;
  }

  public recordImpact(kind: LastImpactKind, label: string, speedMps: number, keRatio: number): void {
    this.lastImpactKind = kind;
    this.lastImpactLabel = label;
    this.lastImpactVelMps = speedMps;
    this.lastImpactKePct = Math.round(keRatio * 100);
  }

  public countActive(): number {
    let n = 0;
    for (let i = 0; i < CH8_MAX_PROJECTILES; i++) {
      if (this.projectiles[i].active) n += 1;
    }
    return n;
  }
}
