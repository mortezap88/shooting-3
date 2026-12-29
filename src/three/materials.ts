import * as THREE from 'three';

export interface RifleMaterials {
  receiverSteel: THREE.MeshPhysicalMaterial;
  magSteel: THREE.MeshPhysicalMaterial;
  anodizedAluminum: THREE.MeshPhysicalMaterial;
  nitrideSteel: THREE.MeshPhysicalMaterial;
  stockStrutSteel: THREE.MeshPhysicalMaterial;
  polymerGrip: THREE.MeshStandardMaterial;
  rubberButtpad: THREE.MeshStandardMaterial;
  boltSteel: THREE.MeshPhysicalMaterial;
  darkRecess: THREE.MeshStandardMaterial;
  brassCasing: THREE.MeshPhysicalMaterial;
  chargingKnob: THREE.MeshStandardMaterial;
  decalLeftMagwell: THREE.MeshStandardMaterial;
  decalRightMagwell: THREE.MeshStandardMaterial;
  decalLeftSelector: THREE.MeshStandardMaterial;
  decalRightSelector: THREE.MeshStandardMaterial;
  decalMagHeel: THREE.MeshStandardMaterial;
  muzzleFlashTex: THREE.CanvasTexture;
  smokeTex: THREE.CanvasTexture;
  contactShadowTex: THREE.CanvasTexture;
  textures: THREE.Texture[];
  dispose: () => void;
}

function seededNoise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function configureTexture(
  tex: THREE.CanvasTexture,
  anisotropy: number,
  isColor = false,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

/** Micro orange-peel texture matching PTR's powder-coat over phosphate receiver */
function createPowderCoatBump(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const rand = seededNoise(101);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 112 + Math.floor(rand() * 34);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // Subtle smoothing pass so it reads like real powder coat grain, not harsh static
  ctx.globalAlpha = 0.45;
  ctx.drawImage(canvas, 0.7, 0.7);
  ctx.globalAlpha = 1;
  return configureTexture(new THREE.CanvasTexture(canvas), anisotropy, false, 4, 2);
}

/** Fine directional brushed grain for anodized aluminum HG3M handguard & stamped steel */
function createBrushedMetalTex(
  anisotropy: number,
  repeatX: number,
  repeatY: number,
  vertical = false,
  base = 128,
  variance = 26,
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seededNoise(vertical ? 303 : 202);
  ctx.fillStyle = `rgb(${base},${base},${base})`;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 650; i++) {
    const tone = base + Math.floor((rand() - 0.5) * variance * 2);
    ctx.strokeStyle = `rgba(${tone},${tone},${tone},0.32)`;
    ctx.lineWidth = rand() > 0.75 ? 1.5 : 0.8;
    ctx.beginPath();
    if (vertical) {
      const x = rand() * size;
      ctx.moveTo(x, 0);
      ctx.lineTo(x + (rand() - 0.5) * 4, size);
    } else {
      const y = rand() * size;
      ctx.moveTo(0, y);
      ctx.lineTo(size, y + (rand() - 0.5) * 4);
    }
    ctx.stroke();
  }
  return configureTexture(new THREE.CanvasTexture(canvas), anisotropy, false, repeatX, repeatY);
}

/** Authentic glass-filled nylon polymer pebble/stipple texture for SEF grip & lower */
function createPolymerStippleTex(anisotropy: number): {
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 256;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#686868';
  bCtx.fillRect(0, 0, size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  rCtx.fillStyle = '#b4b4b4';
  rCtx.fillRect(0, 0, size, size);

  const rand = seededNoise(404);
  for (let i = 0; i < 5200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 0.7 + rand() * 1.4;
    const bv = 130 + Math.floor(rand() * 95);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.beginPath();
    bCtx.arc(x, y, rad, 0, Math.PI * 2);
    bCtx.fill();

    const rv = 155 + Math.floor(rand() * 75);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.beginPath();
    rCtx.arc(x, y, rad, 0, Math.PI * 2);
    rCtx.fill();
  }

  return {
    bump: configureTexture(new THREE.CanvasTexture(bumpCanvas), anisotropy, false, 3, 3),
    roughness: configureTexture(new THREE.CanvasTexture(roughCanvas), anisotropy, false, 3, 3),
  };
}

/** Crisp laser-etched decal texture helper with clean zero-bleed alpha padding */
function createTextDecalMaterial(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  anisotropy: number,
  textures: THREE.Texture[],
): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);
  draw(ctx, width, height);
  const tex = configureTexture(new THREE.CanvasTexture(canvas), anisotropy, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  textures.push(tex);
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.05,
    roughness: 0.55,
    metalness: 0.1,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
}

function createMuzzleFlashTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  ctx.clearRect(0, 0, size, size);

  // Intense white-gold core + fiery orange outer bloom
  const outer = ctx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.48);
  outer.addColorStop(0, 'rgba(255, 255, 238, 1)');
  outer.addColorStop(0.24, 'rgba(255, 206, 88, 0.96)');
  outer.addColorStop(0.52, 'rgba(255, 114, 24, 0.62)');
  outer.addColorStop(1, 'rgba(235, 62, 0, 0)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, size, size);

  // Sharp incandescent star spikes
  ctx.save();
  ctx.translate(cx, cy);
  const spikes = 12;
  for (let i = 0; i < spikes; i++) {
    ctx.rotate((Math.PI * 2) / spikes);
    const len = i % 2 === 0 ? size * 0.48 : size * 0.31;
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, 'rgba(255, 255, 245, 0.98)');
    g.addColorStop(0.42, 'rgba(255, 192, 68, 0.8)');
    g.addColorStop(1, 'rgba(255, 95, 12, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, 11);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSmokeTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seededNoise(909);
  ctx.clearRect(0, 0, size, size);
  for (let i = 0; i < 16; i++) {
    const ox = size * 0.5 + (rand() - 0.5) * 26;
    const oy = size * 0.5 + (rand() - 0.5) * 26;
    const r = 24 + rand() * 24;
    const g = ctx.createRadialGradient(ox, oy, 2, ox, oy, r);
    g.addColorStop(0, 'rgba(130, 134, 140, 0.32)');
    g.addColorStop(0.55, 'rgba(155, 160, 168, 0.16)');
    g.addColorStop(1, 'rgba(180, 184, 190, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(ox, oy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(12, 13, 16, 0.46)');
  grad.addColorStop(0.45, 'rgba(12, 13, 16, 0.21)');
  grad.addColorStop(0.78, 'rgba(12, 13, 16, 0.05)');
  grad.addColorStop(1, 'rgba(12, 13, 16, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Neutral photographic studio softbox environment tuned specifically for dark firearms steel.
 * Neutral white overhead/side ribbons wrap crisp glossy reflections down the stamped receiver
 * tube, curved blued magazine, Picatinny teeth, and anodized bevels without blue color cast.
 */
export function buildStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#202226');

  const panelGeo = new THREE.PlaneGeometry(1, 1);

  const addPanel = (
    color: number,
    intensity: number,
    pos: [number, number, number],
    rot: [number, number, number],
    scale: [number, number],
  ) => {
    const c = new THREE.Color(color).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(panelGeo, mat);
    mesh.position.set(...pos);
    mesh.rotation.set(...rot);
    mesh.scale.set(...scale);
    envScene.add(mesh);
  };

  // Broad neutral overhead key softbox (creates liquid highlight along receiver spine)
  addPanel(0xfffcf8, 6.2, [0, 9.2, 2.0], [Math.PI * 0.45, 0, 0], [20, 4.4]);
  // High rear overhead rim strip
  addPanel(0xfafafa, 5.2, [0, 7.2, -7.2], [Math.PI * 0.72, 0, 0], [18, 3.0]);
  // Front-left angled strip (paints bright curve highlight down the curved magazine!)
  addPanel(0xffffff, 4.8, [-3.8, 1.4, 9.2], [0, 0.32, 0], [12, 5.2]);
  // Lower-front fill bounce for curved magazine front rib & grip stipple
  addPanel(0xf2f2f0, 3.2, [-1.0, -3.5, 8.8], [-0.38, 0, 0], [16, 4.2]);
  // Crisp narrow edge kicker
  addPanel(0xffffff, 6.8, [-10.2, 2.8, 3.6], [0, Math.PI * 0.42, 0], [3.2, 9.5]);
  // Right-side clean fill softbox (reveals ejection port, bolt steel & PTR 9 markings)
  addPanel(0xfcfcfc, 4.5, [1.5, 1.8, -9.4], [0, Math.PI, 0], [16, 4.2]);
  // Lower warm-neutral bounce floor card
  addPanel(0xd8d8d6, 1.65, [0, -7.5, 0], [-Math.PI * 0.5, 0, 0], [22, 16]);
  // Deep negative fill ribbons for razor-sharp metallic edge contrast
  addPanel(0x050506, 1.0, [0, 0.3, 11.2], [0, 0, 0], [20, 1.8]);
  addPanel(0x040405, 1.0, [11.0, 0.8, 0], [0, -Math.PI * 0.5, 0], [14, 8]);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromScene(envScene, 0.032);
  pmrem.dispose();

  panelGeo.dispose();
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.material instanceof THREE.Material) {
      obj.material.dispose();
    }
  });

  return rt.texture;
}

export function createRifleMaterials(maxAnisotropy: number): RifleMaterials {
  const textures: THREE.Texture[] = [];

  const powderBump = createPowderCoatBump(maxAnisotropy);
  const brushedHoriz = createBrushedMetalTex(maxAnisotropy, 3, 1, false, 130, 24);
  const brushedMag = createBrushedMetalTex(maxAnisotropy, 1, 3, true, 128, 20);
  const polymerTex = createPolymerStippleTex(maxAnisotropy);
  const muzzleFlashTex = createMuzzleFlashTexture();
  const smokeTex = createSmokeTexture();
  const contactShadowTex = createContactShadowTexture();

  textures.push(
    powderBump,
    brushedHoriz,
    brushedMag,
    polymerTex.bump,
    polymerTex.roughness,
    muzzleFlashTex,
    smokeTex,
    contactShadowTex,
  );

  // 1. Stamped & welded upper receiver: parkerized steel (#343942), toned-down grazing sheen
  const receiverSteel = new THREE.MeshPhysicalMaterial({
    color: 0x343942,
    metalness: 0.78,
    roughness: 0.34,
    clearcoat: 0.16,
    clearcoatRoughness: 0.38,
    bumpMap: powderBump,
    bumpScale: 0.0022,
    envMapIntensity: 0.92,
  });

  // 2. Curved 30-rd magazine: dark matte polymer/blued finish (#23262c) so bronze witness rounds pop!
  const magSteel = new THREE.MeshPhysicalMaterial({
    color: 0x23262c,
    metalness: 0.28,
    roughness: 0.56,
    clearcoat: 0.14,
    clearcoatRoughness: 0.40,
    bumpMap: brushedMag,
    bumpScale: 0.0018,
    envMapIntensity: 0.88,
  });

  // 3. PTR HG3M M-LOK handguard & CS1 endcap: matte dark polymer/bead-blasted contrast (#23262c)
  const anodizedAluminum = new THREE.MeshPhysicalMaterial({
    color: 0x23262c,
    metalness: 0.16,
    roughness: 0.62,
    anisotropy: 0.25,
    bumpMap: brushedHoriz,
    bumpScale: 0.003,
    envMapIntensity: 0.72,
  });

  // 4. Barrel, 3-lug mount, Picatinny top rail, sight tower: parkerized steel (#343942), no blown-out specular streaks
  const nitrideSteel = new THREE.MeshPhysicalMaterial({
    color: 0x343942,
    metalness: 0.78,
    roughness: 0.34,
    bumpMap: brushedHoriz,
    bumpScale: 0.0022,
    envMapIntensity: 0.86,
  });

  // 5. CS1 collapsible stock flat guide rails: matching parkerized steel (#343942)
  const stockStrutSteel = new THREE.MeshPhysicalMaterial({
    color: 0x343942,
    metalness: 0.78,
    roughness: 0.36,
    anisotropy: 0.35,
    bumpMap: brushedHoriz,
    bumpScale: 0.0026,
    envMapIntensity: 0.90,
  });

  // 6. SEF lower housing, pistol grip, buttstock frame: matte stippled polymer (#23262c)
  const polymerGrip = new THREE.MeshStandardMaterial({
    color: 0x23262c,
    metalness: 0.08,
    roughness: 0.66,
    bumpMap: polymerTex.bump,
    bumpScale: 0.0075,
    roughnessMap: polymerTex.roughness,
    envMapIntensity: 0.78,
  });

  // 7. Ribbed recoil buttpad: ultra-matte soft rubber
  const rubberButtpad = new THREE.MeshStandardMaterial({
    color: 0x1d2025,
    metalness: 0.0,
    roughness: 0.92,
    envMapIntensity: 0.52,
  });

  // 8. Reciprocating bolt carrier visible inside ejection port: brighter machined steel
  const boltSteel = new THREE.MeshPhysicalMaterial({
    color: 0x6c727a,
    metalness: 0.92,
    roughness: 0.24,
    bumpMap: brushedHoriz,
    bumpScale: 0.0025,
    envMapIntensity: 1.35,
  });

  // 9. Inner bore, receiver hollow & deep slot shadow cavities
  const darkRecess = new THREE.MeshStandardMaterial({
    color: 0x0b0c0f,
    metalness: 0.15,
    roughness: 0.92,
  });

  // 10. Spent/chamber 9x19mm warm bronze-brass shell casing
  const brassCasing = new THREE.MeshPhysicalMaterial({
    color: 0xb5934c,
    metalness: 0.85,
    roughness: 0.30,
    clearcoat: 0.12,
    envMapIntensity: 1.15,
  });

  // 11. Charging handle polymer/knurled steel knob
  const chargingKnob = new THREE.MeshStandardMaterial({
    color: 0x3a404a,
    metalness: 0.38,
    roughness: 0.54,
    bumpMap: polymerTex.bump,
    bumpScale: 0.009,
  });

  // Crisp factory laser-etched markings matching official PTR 9CT SBR photos
  const decalLeftMagwell = createTextDecalMaterial(
    512,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = 'rgba(206, 212, 220, 0.88)';
      ctx.font = '600 42px "Barlow Condensed", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Cal. 9mm x19', w * 0.5, h * 0.45);
    },
    maxAnisotropy,
    textures,
  );

  const decalRightMagwell = createTextDecalMaterial(
    512,
    256,
    (ctx) => {
      ctx.fillStyle = 'rgba(204, 210, 218, 0.82)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = '700 48px "Barlow Condensed", Arial, sans-serif';
      ctx.fillText('PTR 9', 36, 18);
      ctx.font = '500 28px "Barlow Condensed", Arial, sans-serif';
      ctx.fillText('PTR INDUSTRIES INC.', 36, 98);
      ctx.fillText('AYNOR, SC', 36, 134);
      ctx.fillText('USA', 36, 170);
    },
    maxAnisotropy,
    textures,
  );

  const decalLeftSelector = createTextDecalMaterial(
    256,
    256,
    (ctx) => {
      ctx.font = '700 72px "Plus Jakarta Sans", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(244, 246, 248, 0.96)';
      ctx.fillText('S', 142, 66);
      ctx.fillStyle = 'rgba(218, 38, 38, 0.96)';
      ctx.fillText('F', 152, 168);
    },
    maxAnisotropy,
    textures,
  );

  const decalRightSelector = createTextDecalMaterial(
    256,
    256,
    (ctx) => {
      ctx.font = '700 70px "Plus Jakarta Sans", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(244, 246, 248, 0.96)';
      ctx.fillText('S', 98, 78);
      ctx.fillStyle = 'rgba(218, 38, 38, 0.96)';
      ctx.fillText('F', 100, 166);
    },
    maxAnisotropy,
    textures,
  );

  const decalMagHeel = createTextDecalMaterial(
    256,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = 'rgba(200, 206, 214, 0.75)';
      ctx.font = '600 40px "Barlow Condensed", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('9mm×19', w * 0.5, h * 0.5);
    },
    maxAnisotropy,
    textures,
  );

  const allMaterials: THREE.Material[] = [
    receiverSteel,
    magSteel,
    anodizedAluminum,
    nitrideSteel,
    stockStrutSteel,
    polymerGrip,
    rubberButtpad,
    boltSteel,
    darkRecess,
    brassCasing,
    chargingKnob,
    decalLeftMagwell,
    decalRightMagwell,
    decalLeftSelector,
    decalRightSelector,
    decalMagHeel,
  ];

  return {
    receiverSteel,
    magSteel,
    anodizedAluminum,
    nitrideSteel,
    stockStrutSteel,
    polymerGrip,
    rubberButtpad,
    boltSteel,
    darkRecess,
    brassCasing,
    chargingKnob,
    decalLeftMagwell,
    decalRightMagwell,
    decalLeftSelector,
    decalRightSelector,
    decalMagHeel,
    muzzleFlashTex,
    smokeTex,
    contactShadowTex,
    textures,
    dispose: () => {
      allMaterials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
