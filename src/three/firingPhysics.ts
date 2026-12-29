export type CameraPresetId = 'left' | 'angle' | 'right' | 'rear';
export type StockMode = 'extended' | 'collapsed';
export type StudioTheme = 'light' | 'dark';

export interface CameraPreset {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}

// Rifle bore lies on X axis: muzzle at -X (~-3.32), buttpad at +X (~+3.32 extended).
// Shooter's left side faces +Z (matches official PTR 9CT SBR left hero profile).
// Shooter's right side (ejection port, PTR 9 engraving) faces -Z.
export const CAMERA_PRESETS: Record<CameraPresetId, CameraPreset> = {
  left: {
    id: 'left',
    label: 'Left',
    position: [0.0, -0.35, 9.8],
    target: [0.0, -0.58, 0.0],
  },
  angle: {
    id: 'angle',
    label: '3/4',
    position: [-6.1, 1.05, 6.9],
    target: [-0.2, -0.56, 0.0],
  },
  right: {
    id: 'right',
    label: 'Right',
    position: [0.0, -0.35, -9.8],
    target: [0.0, -0.58, 0.0],
  },
  rear: {
    id: 'rear',
    label: '3/4 Rear',
    position: [5.7, 1.15, -6.9],
    target: [0.0, -0.56, 0.0],
  },
};

export interface ShellCasingState {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
}

export interface SmokePuffState {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
  growRate: number;
  opacity: number;
}

export interface FiringState {
  shotCount: number;
  // Seconds remaining since last shot was fired (counts up from 0)
  shotElapsed: number;
  cooldown: number;
  isCycling: boolean;
  // Normalized 0..1 outputs
  muzzleFlash: number;
  boltCycle: number; // 0 = battery (forward), 1 = full rearward stroke
  triggerPull: number; // 0 = rest, 1 = pulled
  selectorAngle: number; // rad: -0.05 = Safe (horizontal), -0.62 = Fire (angled down)
  // Spring-damped rifle recoil kinematics
  recoilX: number; // rearward (+X) displacement
  recoilVx: number;
  recoilPitch: number; // muzzle-up (-Z rotation around stock shoulder pivot)
  recoilVpitch: number;
  // Stock slide interpolation: 0 = extended, 1 = collapsed
  stockLerp: number;
  stockTarget: number;
  // Flash visual seed so consecutive shots look organic
  flashRoll: number;
  // Fixed pools (zero allocations during render loop)
  casings: ShellCasingState[];
  smoke: SmokePuffState[];
  // Deterministic PRNG state for repeatable physics/tests
  rngState: number;
}

export const STOCK_TRAVEL = 1.44; // Distance CS1 stock slides forward to seat flush against endcap
export const BOLT_MAX_STROKE = 0.50; // Rearward travel inside ejection port window
export const MAX_CASINGS = 12;
export const MAX_SMOKE = 24;

// Ejection port center in rifle-local coordinates (right side = -Z)
export const EJECTION_PORT_ORIGIN: [number, number, number] = [0.22, 0.14, -0.26];
// Muzzle tip origin in rifle-local coordinates (front = -X)
export const MUZZLE_ORIGIN: [number, number, number] = [-3.34, 0.0, 0.0];

function nextRand(state: FiringState): number {
  // Fast LCG for zero-allocation deterministic randomness
  state.rngState = (state.rngState * 1664525 + 1013904223) >>> 0;
  return state.rngState / 0xffffffff;
}

export function createFiringState(seed = 1337): FiringState {
  const casings: ShellCasingState[] = Array.from({ length: MAX_CASINGS }, () => ({
    active: false,
    age: 0,
    maxAge: 1.65,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    vrx: 0,
    vry: 0,
    vrz: 0,
  }));

  const smoke: SmokePuffState[] = Array.from({ length: MAX_SMOKE }, () => ({
    active: false,
    age: 0,
    maxAge: 0.95,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    scale: 0.12,
    growRate: 0.85,
    opacity: 0,
  }));

  return {
    shotCount: 0,
    shotElapsed: 99,
    cooldown: 0.11,
    isCycling: false,
    muzzleFlash: 0,
    boltCycle: 0,
    triggerPull: 0,
    selectorAngle: -0.62, // Positioned on F (Fire) ready to shoot
    recoilX: 0,
    recoilVx: 0,
    recoilPitch: 0,
    recoilVpitch: 0,
    stockLerp: 0,
    stockTarget: 0,
    flashRoll: 0,
    casings,
    smoke,
    rngState: seed >>> 0,
  };
}

export function setStockMode(state: FiringState, mode: StockMode): void {
  state.stockTarget = mode === 'collapsed' ? 1 : 0;
}

function spawnCasing(state: FiringState): void {
  // Reuse oldest or inactive slot
  let slot = state.casings[0];
  let oldestAge = -1;
  for (let i = 0; i < state.casings.length; i++) {
    const c = state.casings[i];
    if (!c.active) {
      slot = c;
      break;
    }
    if (c.age > oldestAge) {
      oldestAge = c.age;
      slot = c;
    }
  }
  const r1 = nextRand(state);
  const r2 = nextRand(state);
  const r3 = nextRand(state);

  slot.active = true;
  slot.age = 0;
  slot.maxAge = 1.6;
  slot.x = EJECTION_PORT_ORIGIN[0] + (r1 - 0.5) * 0.04;
  slot.y = EJECTION_PORT_ORIGIN[1] + 0.02;
  slot.z = EJECTION_PORT_ORIGIN[2] - 0.05;
  // Right-side (-Z), slightly upward (+Y), slightly rearward (+X) ejection arc
  slot.vx = 0.55 + (r1 - 0.35) * 0.45;
  slot.vy = 2.05 + r2 * 0.55;
  slot.vz = -(2.75 + r3 * 0.7);
  slot.rx = r1 * Math.PI;
  slot.ry = r2 * Math.PI;
  slot.rz = r3 * Math.PI;
  slot.vrx = 14 + r2 * 10;
  slot.vry = 9 + r3 * 8;
  slot.vrz = -(18 + r1 * 12);
}

function spawnSmokePuff(
  state: FiringState,
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  scale: number,
  growRate: number,
  maxAge: number,
  opacity: number,
): void {
  let slot = state.smoke[0];
  let oldestAge = -1;
  for (let i = 0; i < state.smoke.length; i++) {
    const s = state.smoke[i];
    if (!s.active) {
      slot = s;
      break;
    }
    if (s.age > oldestAge) {
      oldestAge = s.age;
      slot = s;
    }
  }
  slot.active = true;
  slot.age = 0;
  slot.maxAge = maxAge;
  slot.x = x;
  slot.y = y;
  slot.z = z;
  slot.vx = vx;
  slot.vy = vy;
  slot.vz = vz;
  slot.scale = scale;
  slot.growRate = growRate;
  slot.opacity = opacity;
}

export function triggerShot(state: FiringState): boolean {
  if (state.shotElapsed < state.cooldown) {
    return false;
  }

  state.shotCount += 1;
  state.shotElapsed = 0;
  state.isCycling = true;
  state.muzzleFlash = 1.0;
  state.triggerPull = 1.0;
  state.selectorAngle = -0.62;
  state.flashRoll = nextRand(state) * Math.PI * 2;

  // Immediate impulse rearward (+X) and crisp muzzle climb (-Z rotation)
  state.recoilVx += 2.65;
  state.recoilVpitch += 0.68;

  // Eject brass casing out right side (-Z)
  spawnCasing(state);

  // Muzzle blast smoke puffs (3 layered expanding wisps drifting forward & up)
  for (let i = 0; i < 3; i++) {
    const r1 = nextRand(state);
    const r2 = nextRand(state);
    spawnSmokePuff(
      state,
      MUZZLE_ORIGIN[0] - 0.14 - i * 0.16,
      MUZZLE_ORIGIN[1] + (r1 - 0.5) * 0.05,
      MUZZLE_ORIGIN[2] + (r2 - 0.5) * 0.05,
      -(1.65 + r1 * 1.45),
      0.55 + r2 * 0.65,
      (r2 - 0.5) * 0.35,
      0.16 + i * 0.07,
      0.95 + r1 * 0.45,
      0.65 + r2 * 0.38,
      0.34 - i * 0.05,
    );
  }

  // Subtle ejection port propellant wisp on right side (-Z)
  spawnSmokePuff(
    state,
    EJECTION_PORT_ORIGIN[0],
    EJECTION_PORT_ORIGIN[1] + 0.04,
    EJECTION_PORT_ORIGIN[2] - 0.08,
    0.15,
    0.45,
    -0.9,
    0.1,
    0.58,
    0.52,
    0.26,
  );

  return true;
}

export function stepFiringState(state: FiringState, rawDt: number): boolean {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  let active = false;

  // Advance shot elapsed timer
  if (state.shotElapsed < 10) {
    state.shotElapsed += dt;
  }

  // Muzzle flash: vivid incandescent combustion flash (~135ms)
  const flashDuration = 0.135;
  if (state.shotElapsed < flashDuration) {
    const u = state.shotElapsed / flashDuration;
    state.muzzleFlash = Math.pow(1 - u, 1.15);
    active = true;
  } else {
    state.muzzleFlash = 0;
  }

  // Roller-delayed bolt carrier stroke: fast kick rearward (~50ms), firm spring return (~165ms)
  const boltKickEnd = 0.05;
  const boltReturnEnd = 0.21;
  if (state.shotElapsed < boltKickEnd) {
    const u = state.shotElapsed / boltKickEnd;
    state.boltCycle = Math.sin(u * Math.PI * 0.5);
    active = true;
  } else if (state.shotElapsed < boltReturnEnd) {
    const u = (state.shotElapsed - boltKickEnd) / (boltReturnEnd - boltKickEnd);
    state.boltCycle = 1 - u * u;
    active = true;
  } else {
    state.boltCycle = 0;
  }

  // Trigger shoe pull & reset
  if (state.shotElapsed < 0.12) {
    state.triggerPull = Math.max(0, 1 - state.shotElapsed / 0.12);
    active = true;
  } else {
    state.triggerPull = 0;
  }

  // Damped spring recoil kinematics (rearward X + muzzle-up pitch)
  const kx = 185;
  const cx = 21;
  const ax = -kx * state.recoilX - cx * state.recoilVx;
  state.recoilVx += ax * dt;
  state.recoilX += state.recoilVx * dt;

  const kp = 160;
  const cp = 19;
  const ap = -kp * state.recoilPitch - cp * state.recoilVpitch;
  state.recoilVpitch += ap * dt;
  state.recoilPitch += state.recoilVpitch * dt;

  // Clamp tiny forward overshoot
  if (Math.abs(state.recoilX) < 0.0005 && Math.abs(state.recoilVx) < 0.002) {
    state.recoilX = 0;
    state.recoilVx = 0;
  } else {
    active = true;
  }
  if (Math.abs(state.recoilPitch) < 0.0004 && Math.abs(state.recoilVpitch) < 0.002) {
    state.recoilPitch = 0;
    state.recoilVpitch = 0;
  } else {
    active = true;
  }

  // Smooth exponential stock slide
  const stockDiff = state.stockTarget - state.stockLerp;
  if (Math.abs(stockDiff) > 0.001) {
    const k = 1 - Math.exp(-11 * dt);
    state.stockLerp += stockDiff * k;
    active = true;
  } else {
    state.stockLerp = state.stockTarget;
  }

  // Ejected 9mm brass casings (gravity parabola + floor bounce plane at y = -2.25)
  const gravity = 9.81;
  const floorY = -2.25;
  for (let i = 0; i < state.casings.length; i++) {
    const c = state.casings[i];
    if (!c.active) continue;
    c.age += dt;
    if (c.age >= c.maxAge) {
      c.active = false;
      continue;
    }
    c.vy -= gravity * dt;
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.z += c.vz * dt;
    c.rx += c.vrx * dt;
    c.ry += c.vry * dt;
    c.rz += c.vrz * dt;

    if (c.y < floorY && c.vy < 0) {
      c.y = floorY;
      c.vy = -c.vy * 0.42;
      c.vx *= 0.65;
      c.vz *= 0.65;
      c.vrx *= 0.6;
      c.vrz *= 0.6;
    }
    active = true;
  }

  // Expanding gunsmoke wisps
  for (let i = 0; i < state.smoke.length; i++) {
    const s = state.smoke[i];
    if (!s.active) continue;
    s.age += dt;
    if (s.age >= s.maxAge) {
      s.active = false;
      s.opacity = 0;
      continue;
    }
    const drag = Math.exp(-2.8 * dt);
    s.vx *= drag;
    s.vz *= drag;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.z += s.vz * dt;
    s.scale += s.growRate * dt;
    active = true;
  }

  state.isCycling = state.muzzleFlash > 0 || state.boltCycle > 0 || Math.abs(state.recoilX) > 0.002;
  return active;
}

export function computeStockSlideOffset(stockLerp: number): number {
  return -stockLerp * STOCK_TRAVEL;
}

export function computeBoltOffset(boltCycle: number): number {
  return boltCycle * BOLT_MAX_STROKE;
}

export function computeRifleCenterX(stockLerp: number): number {
  // Subtle horizontal recenter when CS1 stock is collapsed so rifle stays balanced
  return -stockLerp * 0.55;
}
