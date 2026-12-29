import * as THREE from 'three';

export type OpticsQuality = 'full' | 'lite';

export interface Ch2OpticsConfig {
  enabled: boolean;
  quality: OpticsQuality;
  fov: number; // 72..102 deg (default 88)
  k1: number; // 0.00..0.65 (default 0.36)
  k2: number; // default 0.08
  uvZoom: number; // 0.65..1.05 (default 0.78)
  bezelTightness: number; // 0.0..1.0 (default 0.35)
  bezelRimBleed: number; // 0.0..2.0 (default 0.65)
  chromaticAberration: number; // 0.0..2.5 (default 0.68)
  dofBlur: number; // 0.0..2.0 (default 1.0)
  motionBlur: number; // 0.0..2.0 (default 0.72)
  motionBlurDeadzone: number; // 0.0005..0.012 (default 0.0028)
  rollingShutter: number; // 0.0..2.0 (default 0.6)
  autoExposure: number; // 0.0..1.5 (default 0.8)
  bloomHalation: number; // 0.0..2.0 (default 0.9)
  isoGrain: number; // 0.0..2.0 (default 0.85)
  ispSharpen: number; // 0.0..1.0 (default 0.35)
}

export const DEFAULT_CH2_OPTICS_CONFIG: Ch2OpticsConfig = {
  enabled: true,
  quality: 'full',
  fov: 88,
  k1: 0.36,
  k2: 0.08,
  uvZoom: 0.78,
  bezelTightness: 0.35,
  bezelRimBleed: 0.65,
  chromaticAberration: 0.68,
  dofBlur: 1.0,
  motionBlur: 0.72,
  motionBlurDeadzone: 0.0028,
  rollingShutter: 0.6,
  autoExposure: 0.8,
  bloomHalation: 0.9,
  isoGrain: 0.85,
  ispSharpen: 0.35,
};

export interface Ch2OpticsTelemetry {
  focusDist: number;
  exposureGain: number;
  frameMs: number;
  rtFormat: string;
  flashDip: number;
}

export const CH2_NEAR = 0.03;
export const CH2_FAR = 250.0;
export const CH2_SENSOR_OFFSET_X = 0.0012;
export const CH2_SENSOR_OFFSET_Y = -0.0008;
export const CH2_EXPOSURE_MIN = 0.78;
export const CH2_EXPOSURE_MAX = 1.32;
export const CH2_ATTACK_TAU = 0.09; // ~90 ms fast darkening on flash/bright spikes
export const CH2_RELEASE_TAU = 0.85; // ~0.85 s sluggish recovery in darkness
export const CH2_FLASH_DIP_TAU = 0.16; // decays smoothly over ~0.45 s

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Pure aspect-corrected Brown-Conrady radial fisheye UV warp (unit-testable).
 * Center (0.5, 0.5) stays strictly locked when sensorOffset is (0, 0).
 */
export function computeWarpedUV(
  uvX: number,
  uvY: number,
  aspect: number,
  k1: number,
  k2: number,
  uvZoom: number,
  sensorOffsetX = 0,
  sensorOffsetY = 0,
): { u: number; v: number; r2: number } {
  const safeAspect = Math.max(0.25, aspect);
  const px = (uvX - 0.5 - sensorOffsetX) * safeAspect;
  const py = uvY - 0.5 - sensorOffsetY;
  const r2 = px * px + py * py;
  const r4 = r2 * r2;
  const factor = uvZoom * (1.0 + k1 * r2 + k2 * r4);
  return {
    u: (px * factor) / safeAspect + 0.5,
    v: py * factor + 0.5,
    r2,
  };
}

/**
 * Asymmetric GPU/CPU auto-exposure smoothing factor.
 * Brightening (target < prev) uses fast ~90 ms attack; darkening uses sluggish ~0.85 s release.
 */
export function computeExposureAlpha(target: number, prev: number, dt: number): number {
  const safeDt = clamp(dt, 0, 0.1);
  const tau = target < prev ? CH2_ATTACK_TAU : CH2_RELEASE_TAU;
  return 1.0 - Math.exp(-safeDt / tau);
}

/**
 * Exponential decay for weapon muzzle-flash exposure dip (~0.45 s full settle).
 */
export function stepFlashDip(current: number, dt: number): number {
  if (current <= 0.0005) return 0;
  const next = current * Math.exp(-clamp(dt, 0, 0.1) / CH2_FLASH_DIP_TAU);
  return next < 0.0005 ? 0 : next;
}

/**
 * Damped spring for real bodycam autofocus hunting lag (~0.22-0.40 s pull, clamped >= 0.25 m).
 */
export function stepFocusDistanceSpring(
  current: number,
  velocity: number,
  targetDist: number,
  dt: number,
): { dist: number; vel: number } {
  const safeTarget = Math.max(0.25, Math.min(80, Number.isFinite(targetDist) ? targetDist : 18));
  const safeDt = clamp(dt, 0, 0.05);
  // Slightly under-to-critically damped ~0.30s settle (omega ~ 11 rad/s)
  const omega = 11.0;
  const k = omega * omega;
  const c = 2.0 * 0.92 * omega;
  const acc = (safeTarget - current) * k - velocity * c;
  const nextVel = velocity + acc * safeDt;
  const nextDist = Math.max(0.25, current + nextVel * safeDt);
  return { dist: nextDist, vel: nextVel };
}

/**
 * Rounded-squircle bezel mask SDF helper (1 = inside clear glass, 0 = outside housing).
 */
export function computeBezelMask(
  uvX: number,
  uvY: number,
  aspect: number,
  tightness: number,
): number {
  const safeAspect = Math.max(0.25, aspect);
  const t = clamp(tightness, 0, 1);
  const px = (uvX - 0.5) * safeAspect;
  const py = uvY - 0.5;
  const inset = t * 0.004;
  const bx = 0.5 * safeAspect - inset;
  const by = 0.5 - inset;
  const r = 0.02 + t * 0.14;
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  const mx = Math.max(qx, 0);
  const my = Math.max(qy, 0);
  const sd = Math.hypot(mx, my) + Math.min(Math.max(qx, qy), 0) - r;
  const feather = 0.016 + t * 0.014;
  // Smoothstep inverted: 1 inside (sd < -feather), 0 outside (sd > 0)
  const s = clamp((0.0 - sd) / Math.max(0.004, feather), 0, 1);
  return s * s * (3 - 2 * s);
}

/** Pure JS mirror of the portable IEEE-754 GLSL sanitizeHDR() firewall (Ch.18) */
export function sanitizeHDRChannel(v: number, maxVal = 16.0): number {
  return v >= 0.0 && v <= maxVal ? v : 0.0;
}

export const CH4_MOTION_BLUR_MAX_CAP = 0.032;
export const CH4_MOTION_BLUR_RAMP_HIGH = 0.017;
export const CH4_CA_INNER_EDGE = 0.32;
export const CH4_CA_OUTER_EDGE = 0.94;
export const CH4_RIM_GLOW_MAX = 0.25;

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const denom = Math.max(1e-6, edge1 - edge0);
  const t = clamp((x - edge0) / denom, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

/**
 * Pure JS mirror of Fix Ch.4 non-linear motion-blur deadzone ramp and max velocity cap.
 */
export function computeMotionBlurLength(
  speed: number,
  deadzone: number,
  shutterScale: number,
  maxCap = CH4_MOTION_BLUR_MAX_CAP,
): number {
  if (!(speed > 1e-6) || !(shutterScale > 0.01)) return 0;
  const hi = Math.max(deadzone + 0.008, CH4_MOTION_BLUR_RAMP_HIGH);
  const blurMask = smoothstepJS(deadzone, hi, speed);
  return Math.min(speed, maxCap) * blurMask * shutterScale;
}

/**
 * Pure JS mirror of Fix Ch.4 outer-gated chromatic aberration strength (0 across central 32%).
 */
export function computeChromaticStrength(radius: number, intensity: number): number {
  if (!(intensity > 0.01)) return 0;
  const caMask = smoothstepJS(CH4_CA_INNER_EDGE, CH4_CA_OUTER_EDGE, Math.max(0, radius));
  return caMask * caMask * intensity;
}

// -----------------------------------------------------------------------------
// GLSL Shaders (Linear-space throughout; single sRGB encode at final output!)
// -----------------------------------------------------------------------------

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Pass 2a: 1/4-res bright-pass with warm amber/red halation bias
const BLOOM_BRIGHT_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSceneTex;
  uniform float uThreshold;
  varying vec2 vUv;

  // Portable IEEE-754 NaN/Infinity firewall (no isnan/isinf)
  vec3 sanitizeHDR(vec3 c) {
    float r = (c.r >= 0.0 && c.r <= 16.0) ? c.r : 0.0;
    float g = (c.g >= 0.0 && c.g <= 16.0) ? c.g : 0.0;
    float b = (c.b >= 0.0 && c.b <= 16.0) ? c.b : 0.0;
    return vec3(r, g, b);
  }

  void main() {
    vec3 col = sanitizeHDR(texture2D(uSceneTex, vUv).rgb);
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float soft = smoothstep(uThreshold, uThreshold + 0.55, lum);
    vec3 bright = col * soft;
    // Slight warm amber/red halation scatter bias on highlights
    bright *= vec3(1.16, 0.94, 0.78);
    gl_FragColor = vec4(clamp(sanitizeHDR(bright), 0.0, 6.0), 1.0);
  }
`;

// Pass 2b: Separable 9-tap Gaussian blur
const BLOOM_BLUR_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uInputTex;
  uniform vec2 uDirection;
  varying vec2 vUv;

  // Portable IEEE-754 NaN/Infinity firewall (no isnan/isinf)
  vec3 sanitizeHDR(vec3 c) {
    float r = (c.r >= 0.0 && c.r <= 16.0) ? c.r : 0.0;
    float g = (c.g >= 0.0 && c.g <= 16.0) ? c.g : 0.0;
    float b = (c.b >= 0.0 && c.b <= 16.0) ? c.b : 0.0;
    return vec3(r, g, b);
  }

  void main() {
    vec3 sum = sanitizeHDR(texture2D(uInputTex, vUv).rgb) * 0.2270270270;
    vec2 o1 = uDirection * 1.3846153846;
    vec2 o2 = uDirection * 3.2307692308;
    sum += sanitizeHDR(texture2D(uInputTex, clamp(vUv + o1, 0.001, 0.999)).rgb) * 0.3162162162;
    sum += sanitizeHDR(texture2D(uInputTex, clamp(vUv - o1, 0.001, 0.999)).rgb) * 0.3162162162;
    sum += sanitizeHDR(texture2D(uInputTex, clamp(vUv + o2, 0.001, 0.999)).rgb) * 0.0702702703;
    sum += sanitizeHDR(texture2D(uInputTex, clamp(vUv - o2, 0.001, 0.999)).rgb) * 0.0702702703;
    gl_FragColor = vec4(sanitizeHDR(sum), 1.0);
  }
`;

// Pass 2c: Zero-stall 1x1 GPU Auto-Exposure ping-pong (NO gl.readPixels!)
// Encodes gain linearly into [0.0, 1.0] covering [0.5, 1.5] so U8 fallback works cleanly too!
const AUTO_EXPOSURE_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSceneTex;
  uniform sampler2D uPrevExpTex;
  uniform float uDt;
  uniform float uAutoStrength;
  uniform float uMinExp;
  uniform float uMaxExp;
  varying vec2 vUv;

  // Portable IEEE-754 NaN/Infinity firewall (no isnan/isinf)
  vec3 sanitizeHDR(vec3 c) {
    float r = (c.r >= 0.0 && c.r <= 16.0) ? c.r : 0.0;
    float g = (c.g >= 0.0 && c.g <= 16.0) ? c.g : 0.0;
    float b = (c.b >= 0.0 && c.b <= 16.0) ? c.b : 0.0;
    return vec3(r, g, b);
  }

  void main() {
    float logSum = 0.0;
    // Sparse 5x5 perceptual grid biased slightly toward center of frame
    float totalW = 0.0;
    for (int iy = 0; iy < 5; iy++) {
      for (int ix = 0; ix < 5; ix++) {
        vec2 uv = vec2(0.14 + float(ix) * 0.18, 0.14 + float(iy) * 0.18);
        vec3 c = sanitizeHDR(texture2D(uSceneTex, uv).rgb);
        float lum = max(0.004, dot(c, vec3(0.2126, 0.7152, 0.0722)));
        float d2 = dot(uv - 0.5, uv - 0.5);
        float w = exp(-d2 * 3.0);
        logSum += log(lum) * w;
        totalW += w;
      }
    }
    float avgLum = exp(logSum / max(totalW, 0.001));
    // Calibrated key value (~0.72) preserves subtle floor-vs-sky horizon & clean off-white range!
    float rawTarget = mix(1.0, 0.72 / max(avgLum, 0.08), uAutoStrength);
    float targetExp = (rawTarget >= uMinExp && rawTarget <= uMaxExp) ? rawTarget : clamp(rawTarget, uMinExp, uMaxExp);
    if (!(targetExp >= uMinExp && targetExp <= uMaxExp)) targetExp = 1.0;

    float prevEncoded = texture2D(uPrevExpTex, vec2(0.5)).r;
    if (!(prevEncoded >= 0.0 && prevEncoded <= 1.0)) prevEncoded = 0.5;
    float prevExp = clamp(prevEncoded + 0.5, uMinExp, uMaxExp);

    // Asymmetric attack (~90 ms) when darkening vs sluggish release (~0.85 s) when brightening
    float tau = targetExp < prevExp ? 0.09 : 0.85;
    float alpha = 1.0 - exp(-clamp(uDt, 0.0, 0.1) / tau);
    float nextExp = clamp(mix(prevExp, targetExp, alpha), uMinExp, uMaxExp);
    if (!(nextExp >= uMinExp && nextExp <= uMaxExp)) nextExp = 1.0;

    // Encode [0.5, 1.5] -> [0.0, 1.0] safely for both HalfFloat and UnsignedByte RTs
    gl_FragColor = vec4(clamp(nextExp - 0.5, 0.0, 1.0), 0.0, 0.0, 1.0);
  }
`;

// Pass 3: Unified Bodycam Optical Uber-Shader (single fullscreen pass to screen!)
const UBER_OPTICS_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uSceneTex;
  uniform sampler2D uDepthTex;
  uniform sampler2D uBloomTex;
  uniform sampler2D uExpTex;

  uniform vec2 uResolution;
  uniform float uAspect;
  uniform float uNear;
  uniform float uFar;
  uniform int uLiteMode;

  uniform vec2 uSensorOffset;
  uniform float uK1;
  uniform float uK2;
  uniform float uUvZoom;
  uniform float uYawVel;
  uniform float uRollingShutter;

  uniform mat4 uCurrInvViewProj;
  uniform mat4 uPrevViewProj;
  uniform float uDtScale;
  uniform float uShutterScale;
  uniform float uMbDeadzone;

  uniform float uFocusDist;
  uniform float uDofStrength;
  uniform float uAdsNearDofScale;
  uniform float uAdsDofBlend;
  uniform float uChromatic;
  uniform float uBloomStrength;
  uniform float uFlashExposureDip;
  uniform float uBezelTightness;
  uniform float uBezelRimBleed;
  uniform float uSharpen;
  uniform float uGrain;
  uniform float uNoiseSeed;
  // Chapter 3 subtle neutral-dark physiology coupling (strictly NO red blood tint!)
  uniform float uStressVignetteBoost;
  uniform float uStressDesatBoost;
  uniform float uStressContrastBoost;
  uniform float uStressGrainBoost;

  varying vec2 vUv;

  float linearizeDepth(float d) {
    float z = d * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / max(0.0001, (uFar + uNear - z * (uFar - uNear)));
  }

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 acesFilmic(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  vec3 linearToSrgb(vec3 c) {
    vec3 clamped = max(c, 0.0);
    vec3 lo = clamped * 12.92;
    vec3 hi = 1.055 * pow(clamped, vec3(1.0 / 2.4)) - 0.055;
    return mix(lo, hi, step(vec3(0.0031308), clamped));
  }

  vec2 safeUv(vec2 uv) {
    return clamp(uv, 0.001, 0.999);
  }

  // Portable IEEE-754 NaN/Infinity firewall (no isnan/isinf)
  vec3 sanitizeHDR(vec3 c) {
    float r = (c.r >= 0.0 && c.r <= 16.0) ? c.r : 0.0;
    float g = (c.g >= 0.0 && c.g <= 16.0) ? c.g : 0.0;
    float b = (c.b >= 0.0 && c.b <= 16.0) ? c.b : 0.0;
    return vec3(r, g, b);
  }

  // 12-tap Poisson disc offsets for compact near-field DoF
  void main() {
    // -------------------------------------------------------------------------
    // 1. Aspect-Corrected Optical Center + Brown-Conrady Fisheye Warp
    // -------------------------------------------------------------------------
    vec2 p = (vUv - 0.5 - uSensorOffset) * vec2(uAspect, 1.0);
    float r2 = dot(p, p);
    float r4 = r2 * r2;
    vec2 warped = p * uUvZoom * (1.0 + uK1 * r2 + uK2 * r4);
    vec2 sceneUV = warped / vec2(uAspect, 1.0) + 0.5;

    // -------------------------------------------------------------------------
    // 2. Micro CMOS Rolling-Shutter Skew on violent horizontal pans/whips
    // -------------------------------------------------------------------------
    sceneUV.x += (vUv.y - 0.5) * clamp(uYawVel * uRollingShutter, -0.012, 0.012);
    vec2 baseUV = safeUv(sceneUV);

    float rawDepth = texture2D(uDepthTex, baseUV).r;
    if (!(rawDepth >= 0.0 && rawDepth <= 1.0)) rawDepth = 1.0;
    float centerLinDepth = linearizeDepth(rawDepth);
    vec3 centerRaw = sanitizeHDR(texture2D(uSceneTex, baseUV).rgb);

    // -------------------------------------------------------------------------
    // 3. Reprojection Directional Motion Blur (Fix Ch.4: deadzone ramp + IGN jitter)
    // -------------------------------------------------------------------------
    vec3 col = centerRaw;
    if (uShutterScale > 0.01) {
      vec4 clipPos = vec4(baseUV * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
      vec4 worldPos = uCurrInvViewProj * clipPos;
      vec2 vel = vec2(0.0);
      if (abs(worldPos.w) > 0.0001) {
        worldPos /= worldPos.w;
        vec4 prevClip = uPrevViewProj * worldPos;
        if (prevClip.w > 0.0001) {
          vec2 prevUV = (prevClip.xy / prevClip.w) * 0.5 + 0.5;
          vel = (baseUV - prevUV) * uDtScale;
        }
      }
      float speed = length(vel);
      float mbHigh = max(uMbDeadzone + 0.008, 0.017);
      float blurMask = smoothstep(uMbDeadzone, mbHigh, speed);
      vec2 dirVel = speed > 1e-6 ? (vel / speed) * min(speed, 0.032) * blurMask * uShutterScale : vec2(0.0);
      if (length(dirVel) > 0.0003) {
        float frameShift = fract(uNoiseSeed * 0.61803398875);
        float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy + frameShift * 37.0, vec2(0.06711056, 0.00583715))));
        vec3 mbSum = vec3(0.0);
        if (uLiteMode == 1) {
          for (int i = 0; i < 5; i++) {
            float t = (float(i) + ign - 0.5) / 5.0 - 0.5;
            mbSum += sanitizeHDR(texture2D(uSceneTex, safeUv(baseUV + dirVel * t)).rgb);
          }
          col = mbSum / 5.0;
        } else {
          for (int i = 0; i < 10; i++) {
            float t = (float(i) + ign - 0.5) / 10.0 - 0.5;
            mbSum += sanitizeHDR(texture2D(uSceneTex, safeUv(baseUV + dirVel * t)).rgb);
          }
          col = mbSum / 10.0;
        }
      }
    }

    // -------------------------------------------------------------------------
    // 4. Depth-Buffer Near-Field DoF (Hyperfocal Bodycam Focus Pull)
    // -------------------------------------------------------------------------
    if (uLiteMode == 0 && uDofStrength > 0.01) {
      // Mid-to-far range stays crisp; in ADS pull sharp plane slightly closer so front post (~0.48m)
      // stays sharp while the close rear ring (~0.135m) blurs softly into a wide usable halo!
      float nearEdge = mix(0.68, 0.44, uAdsDofBlend);
      float fullEdge = mix(0.14, 0.10, uAdsDofBlend);
      float nearCoC = smoothstep(nearEdge, fullEdge, centerLinDepth) * uAdsNearDofScale;
      float focusDelta = max(0.0, uFocusDist - centerLinDepth) * smoothstep(2.0, 0.35, uFocusDist);
      float coc = clamp((nearCoC + focusDelta * 0.55) * uDofStrength, 0.0, 1.0);

      if (coc > 0.025) {
        vec2 texel = 1.0 / max(uResolution, vec2(1.0));
        float rad = coc * 5.2;
        vec2 pDisc[12];
        pDisc[0] = vec2(-0.326, -0.406);
        pDisc[1] = vec2(-0.840, -0.074);
        pDisc[2] = vec2(-0.696,  0.457);
        pDisc[3] = vec2(-0.203,  0.621);
        pDisc[4] = vec2( 0.962, -0.195);
        pDisc[5] = vec2( 0.473, -0.480);
        pDisc[6] = vec2( 0.519,  0.767);
        pDisc[7] = vec2( 0.185, -0.893);
        pDisc[8] = vec2( 0.507,  0.064);
        pDisc[9] = vec2( 0.896,  0.412);
        pDisc[10] = vec2(-0.322, -0.933);
        pDisc[11] = vec2(-0.792, -0.598);

        vec3 dofSum = col;
        float wSum = 1.0;
        for (int i = 0; i < 12; i++) {
          vec2 sUv = safeUv(baseUV + pDisc[i] * texel * rad);
          float sDepth = linearizeDepth(texture2D(uDepthTex, sUv).r);
          // Foreground edge-bleed protection: reduce far-background bleed into near blurred weapon
          float w = (centerLinDepth < 0.72 && sDepth > centerLinDepth + 0.35) ? 0.18 : 1.0;
          dofSum += texture2D(uSceneTex, sUv).rgb * w;
          wSum += w;
        }
        col = mix(col, dofSum / wSum, clamp(coc * 0.92, 0.0, 0.92));
      }
    }

    // -------------------------------------------------------------------------
    // 5. Outer-Gated Radial Spectral Chromatic Aberration (5-tap Full / 3-tap Lite)
    //    Gated strictly past r=0.32 so rails, hands, and sights stay razor crisp!
    // -------------------------------------------------------------------------
    if (uChromatic > 0.01) {
      float caMask = smoothstep(0.32, 0.94, length(p));
      float caStrength = caMask * caMask * uChromatic;
      float caMag = caStrength * 0.011;
      if (caMag > 0.00015) {
        vec2 dir = normalize(p + vec2(1e-6)) * caMag;
        dir.x /= max(0.25, uAspect);
        vec3 caCol;
        if (uLiteMode == 1) {
          float rC = texture2D(uSceneTex, safeUv(baseUV - dir)).r;
          float gC = centerRaw.g;
          float bC = texture2D(uSceneTex, safeUv(baseUV + dir)).b;
          caCol = vec3(rC, gC, bC);
        } else {
          vec3 s0 = texture2D(uSceneTex, safeUv(baseUV - dir)).rgb;
          vec3 s1 = texture2D(uSceneTex, safeUv(baseUV - dir * 0.5)).rgb;
          vec3 s2 = centerRaw;
          vec3 s3 = texture2D(uSceneTex, safeUv(baseUV + dir * 0.5)).rgb;
          vec3 s4 = texture2D(uSceneTex, safeUv(baseUV + dir)).rgb;
          float rC = (s0.r * 0.65 + s1.r * 0.35);
          float gC = (s1.g * 0.25 + s2.g * 0.50 + s3.g * 0.25);
          float bC = (s3.b * 0.35 + s4.b * 0.65);
          caCol = vec3(rC, gC, bC);
        }
        // Apply spectral dispersion delta atop MB+DoF result so no blur is lost
        col = max(col + (caCol - centerRaw), 0.0);
      }
    }

    // -------------------------------------------------------------------------
    // 6. Action-Cam ISP Micro-Sharpening (before tone/grain, gentle unsharp mask)
    // -------------------------------------------------------------------------
    if (uSharpen > 0.01) {
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec3 blur4 = (
        texture2D(uSceneTex, safeUv(baseUV + vec2(texel.x, 0.0))).rgb +
        texture2D(uSceneTex, safeUv(baseUV - vec2(texel.x, 0.0))).rgb +
        texture2D(uSceneTex, safeUv(baseUV + vec2(0.0, texel.y))).rgb +
        texture2D(uSceneTex, safeUv(baseUV - vec2(0.0, texel.y))).rgb
      ) * 0.25;
      col = max(col + (centerRaw - blur4) * (uSharpen * 0.55), 0.0);
    }

    // -------------------------------------------------------------------------
    // 7. Halation / Bloom + GPU 1x1 Auto-Exposure + Flash Dip
    // -------------------------------------------------------------------------
    vec3 bloom = sanitizeHDR(texture2D(uBloomTex, baseUV).rgb);
    col = sanitizeHDR(col) + bloom * (uBloomStrength * 0.22);

    float expEncoded = texture2D(uExpTex, vec2(0.5)).r;
    if (!(expEncoded >= 0.0 && expEncoded <= 1.0)) expEncoded = 0.5;
    float expGain = clamp(expEncoded + 0.5, 0.78, 1.32);
    float flashFactor = max(0.32, 1.0 - uFlashExposureDip * 0.48);
    // Brief warm muzzle highlight flare on very first frames before exposure dips & recovers
    col += vec3(0.24, 0.14, 0.05) * pow(uFlashExposureDip, 4.0) * 0.45;
    col = sanitizeHDR(col * expGain * flashFactor);

    // -------------------------------------------------------------------------
    // 8. Single ACES Filmic Tone Mapping + Bodycam Grade
    // -------------------------------------------------------------------------
    // Match baseline Three.js ACESFilmic exposure (1.04) so floor grid & horizon stay crisp!
    col = acesFilmic(col * 1.04);
    // Subtle lifted dark toe so gunmetal never crushes to pure #000000
    col = mix(vec3(0.010, 0.011, 0.014), col, 0.985);

    // Subtle bodycam desaturation (0.84) + cool shadow bias + gentle filmic contrast
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(lum), col, max(0.55, 0.84 - uStressDesatBoost));
    float shadowBias = pow(1.0 - clamp(lum, 0.0, 1.0), 1.8);
    col *= mix(vec3(1.0), vec3(0.95, 0.98, 1.04), shadowBias * 0.42);
    col = clamp((col - 0.5) * (1.03 + uStressContrastBoost) + 0.5, 0.0, 1.0);

    // -------------------------------------------------------------------------
    // 9. Optical cos^4 Vignette + Rounded Lens Housing Bezel + Inner Rim Bleed
    // -------------------------------------------------------------------------
    float rOpt = length((vUv - 0.5) * vec2(uAspect, 1.0));
    float vigStrength = clamp(0.18 + uBezelTightness * 0.22 + uStressVignetteBoost, 0.0, 0.72);
    float vig = 1.0 - smoothstep(0.50 - uStressVignetteBoost * 0.32, 1.18, rOpt) * vigStrength;
    col *= vig;

    vec2 pBox = (vUv - 0.5) * vec2(uAspect, 1.0);
    float inset = uBezelTightness * 0.004;
    vec2 boxHalf = vec2(0.5 * uAspect - inset, 0.5 - inset);
    float cornerR = 0.02 + uBezelTightness * 0.14;
    float sd = sdRoundedBox(pBox, boxHalf, cornerR);
    float feather = 0.016 + uBezelTightness * 0.014;
    float bezelMask = smoothstep(0.0, -feather, sd);

    // Internal plastic-lip bezel light bleed (signature bodycam glass rim scatter!)
    float rimBand = smoothstep(-0.055, -0.009, sd) * (1.0 - smoothstep(-0.009, 0.004, sd));
    vec3 rimBloom = sanitizeHDR(texture2D(uBloomTex, safeUv(mix(vUv, vec2(0.5), 0.14))).rgb);
    float sideTint = smoothstep(-0.4, 0.4, pBox.x);
    vec3 rimColor = mix(vec3(0.75, 0.92, 1.08), vec3(1.12, 0.86, 0.65), sideTint);
    vec3 rimGlow = min(rimBloom * rimColor * rimBand * (uBezelRimBleed * 0.22), vec3(0.25));
    col = sanitizeHDR(col + rimGlow);

    // -------------------------------------------------------------------------
    // 10. Luminance-Weighted Temporal ISO Shot Grain (shadows noisier, mid/hi clean)
    // -------------------------------------------------------------------------
    float effectiveGrain = uGrain + uStressGrainBoost;
    if (effectiveGrain > 0.01) {
      float postLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowNoiseW = mix(0.22, 1.0, pow(1.0 - clamp(postLum, 0.0, 1.0), 1.6));
      vec2 gCoord = gl_FragCoord.xy + vec2(uNoiseSeed * 17.31, uNoiseSeed * 41.73);
      float nL = hash12(gCoord) - 0.5;
      float nR = hash12(gCoord + vec2(11.3, 5.7)) - 0.5;
      float nB = hash12(gCoord + vec2(3.1, 19.9)) - 0.5;
      vec3 grainVec = vec3(nL * 0.82 + nR * 0.18, nL * 0.90, nL * 0.82 + nB * 0.18);
      col += grainVec * (0.048 * effectiveGrain * shadowNoiseW);
    }

    // Apply bezel housing cutout strictly to near-black #020203
    vec3 finalLinear = mix(vec3(0.001, 0.001, 0.0018), sanitizeHDR(col), bezelMask);

    // Single exact linear -> sRGB encode at final output!
    gl_FragColor = vec4(clamp(linearToSrgb(finalLinear), 0.0, 1.0), 1.0);
  }
`;

/**
 * Lean, crash-safe 3-pass WebGL2 Bodycam Optics & Post-Process Pipeline.
 *
 * Pass 1: Overscanned Scene + DepthTexture (HalfFloat -> U8 fallback if incomplete)
 * Pass 2: 1/4-Res Warm Halation Bloom (bright-pass + separable H/V blur)
 * Pass 2b: 1x1 Ping-Pong GPU Auto-Exposure (ZERO gl.readPixels stalls!)
 * Pass 3: Unified Optical Uber-Shader (fisheye, rolling shutter, reprojection MB,
 *         near-field DoF, 5-tap spectral CA, ISP sharpen, ACES, bezel + rim bleed, ISO grain)
 */
export class BodycamOpticsPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly isSoftwareGl: boolean;
  private readonly originalToneMapping: THREE.ToneMapping;

  public readonly config: Ch2OpticsConfig;

  private readonly quadGeo: THREE.PlaneGeometry;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadMesh: THREE.Mesh;

  private readonly bloomBrightMat: THREE.ShaderMaterial;
  private readonly bloomBlurMat: THREE.ShaderMaterial;
  private readonly exposureMat: THREE.ShaderMaterial;
  private readonly uberMat: THREE.ShaderMaterial;

  private sceneRT!: THREE.WebGLRenderTarget;
  private depthTex!: THREE.DepthTexture;
  private bloomRT_A!: THREE.WebGLRenderTarget;
  private bloomRT_B!: THREE.WebGLRenderTarget;
  private expRT_A!: THREE.WebGLRenderTarget;
  private expRT_B!: THREE.WebGLRenderTarget;
  private expReadIndex = 0;

  private rtWidth = 1;
  private rtHeight = 1;
  private rtFormatLabel: string = 'HalfFloat';
  private rtType: THREE.TextureDataType = THREE.HalfFloatType;
  private depthType: THREE.TextureDataType = THREE.UnsignedIntType;
  private contextLost = false;
  private disposed = false;

  // Temporal / camera history (zero per-frame allocations!)
  private readonly _currVP = new THREE.Matrix4();
  private readonly _currInvVP = new THREE.Matrix4();
  private readonly _prevVP = new THREE.Matrix4();
  private historyValid = false;

  // CPU focus spring, flash dip & yaw velocity
  private focusDist = 18.0;
  private focusTarget = 18.0;
  private focusVel = 0;
  private flashDip = 0;
  private yawVel = 0;
  private grainAccum = 0;
  private grainSeed = 1.0;
  private smoothedFrameMs = 16.7;
  private estimatedExpGain = 1.04;

  // Single-source FOV composition offsets (never mutates user config.fov!)
  private ch6AdsFovOffsetDeg = 0;
  private ch7RecoilFovPunchDeg = 0;
  private fallbackBaseFov = DEFAULT_CH2_OPTICS_CONFIG.fov;
  private adsNearDofScale = 1.0;
  private adsDofBlend = 0.0;

  // Context-loss safety handlers
  private readonly onContextLostBound: (e: Event) => void;
  private readonly onContextRestoredBound: () => void;
  private readonly onContextChange?: (lost: boolean) => void;

  private readonly _telemetry: Ch2OpticsTelemetry = {
    focusDist: 18.0,
    exposureGain: 1.0,
    frameMs: 16.7,
    rtFormat: 'HalfFloat',
    flashDip: 0,
  };

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    isSoftwareGl: boolean,
    initialConfig: Partial<Ch2OpticsConfig> = {},
    onContextChange?: (lost: boolean) => void,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.isSoftwareGl = isSoftwareGl;
    this.onContextChange = onContextChange;
    this.originalToneMapping = renderer.toneMapping;
    this.config = { ...DEFAULT_CH2_OPTICS_CONFIG, ...initialConfig };

    // Lock depth precision for crisp near-field weapon + 250m far range
    this.camera.near = CH2_NEAR;
    this.camera.far = CH2_FAR;
    this.camera.updateProjectionMatrix();

    // Shared fullscreen clip-space quad geometry
    this.quadGeo = new THREE.PlaneGeometry(2, 2);

    this.bloomBrightMat = new THREE.ShaderMaterial({
      uniforms: {
        uSceneTex: { value: null },
        uThreshold: { value: 1.05 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLOOM_BRIGHT_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.bloomBlurMat = new THREE.ShaderMaterial({
      uniforms: {
        uInputTex: { value: null },
        uDirection: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLOOM_BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.exposureMat = new THREE.ShaderMaterial({
      uniforms: {
        uSceneTex: { value: null },
        uPrevExpTex: { value: null },
        uDt: { value: 0.016 },
        uAutoStrength: { value: this.config.autoExposure },
        uMinExp: { value: CH2_EXPOSURE_MIN },
        uMaxExp: { value: CH2_EXPOSURE_MAX },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: AUTO_EXPOSURE_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.uberMat = new THREE.ShaderMaterial({
      uniforms: {
        uSceneTex: { value: null },
        uDepthTex: { value: null },
        uBloomTex: { value: null },
        uExpTex: { value: null },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uAspect: { value: 16 / 9 },
        uNear: { value: CH2_NEAR },
        uFar: { value: CH2_FAR },
        uLiteMode: { value: 0 },
        uSensorOffset: { value: new THREE.Vector2(CH2_SENSOR_OFFSET_X, CH2_SENSOR_OFFSET_Y) },
        uK1: { value: this.config.k1 },
        uK2: { value: this.config.k2 },
        uUvZoom: { value: this.config.uvZoom },
        uYawVel: { value: 0 },
        uRollingShutter: { value: this.config.rollingShutter * 0.0042 },
        uCurrInvViewProj: { value: new THREE.Matrix4() },
        uPrevViewProj: { value: new THREE.Matrix4() },
        uDtScale: { value: 1.0 },
        uShutterScale: { value: this.config.motionBlur },
        uMbDeadzone: { value: this.config.motionBlurDeadzone },
        uFocusDist: { value: 18.0 },
        uDofStrength: { value: this.config.dofBlur },
        uAdsNearDofScale: { value: 1.0 },
        uAdsDofBlend: { value: 0.0 },
        uChromatic: { value: this.config.chromaticAberration },
        uBloomStrength: { value: this.config.bloomHalation },
        uFlashExposureDip: { value: 0.0 },
        uBezelTightness: { value: this.config.bezelTightness },
        uBezelRimBleed: { value: this.config.bezelRimBleed },
        uSharpen: { value: this.config.ispSharpen },
        uGrain: { value: this.config.isoGrain },
        uNoiseSeed: { value: 1.0 },
        uStressVignetteBoost: { value: 0.0 },
        uStressDesatBoost: { value: 0.0 },
        uStressContrastBoost: { value: 0.0 },
        uStressGrainBoost: { value: 0.0 },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: UBER_OPTICS_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.quadMesh = new THREE.Mesh(this.quadGeo, this.uberMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);

    // WebGL context loss safety listeners
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.onContextChange?.(true);
    };
    this.onContextRestoredBound = () => {
      this.contextLost = false;
      this.historyValid = false;
      const size = this.renderer.getSize(new THREE.Vector2());
      this.probeAndAllocate(Math.max(2, size.x), Math.max(2, size.y));
      this.onContextChange?.(false);
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    const initSize = this.renderer.getSize(new THREE.Vector2());
    this.probeAndAllocate(Math.max(2, initSize.x), Math.max(2, initSize.y));
  }

  private isFramebufferComplete(rt: THREE.WebGLRenderTarget): boolean {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const prevTarget = this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(rt);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      return status === gl.FRAMEBUFFER_COMPLETE;
    } catch {
      return false;
    } finally {
      this.renderer.setRenderTarget(prevTarget);
    }
  }

  private probeAndAllocate(cssWidth: number, cssHeight: number): void {
    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    const gl = this.renderer.getContext();
    const canFloat =
      isWebGL2 &&
      Boolean(
        gl.getExtension('EXT_color_buffer_float') ||
          gl.getExtension('EXT_color_buffer_half_float'),
      );

    // Probe HalfFloatType + UnsignedIntType depth first, falling back cleanly if incomplete
    const candidates: Array<{ color: THREE.TextureDataType; depth: THREE.TextureDataType; label: string }> =
      canFloat
        ? [
            { color: THREE.HalfFloatType, depth: THREE.UnsignedIntType, label: 'HalfFloat' },
            { color: THREE.HalfFloatType, depth: THREE.UnsignedShortType, label: 'HalfFloat' },
            { color: THREE.UnsignedByteType, depth: THREE.UnsignedIntType, label: 'U8 Fallback' },
            { color: THREE.UnsignedByteType, depth: THREE.UnsignedShortType, label: 'U8 Fallback' },
          ]
        : [
            { color: THREE.UnsignedByteType, depth: THREE.UnsignedIntType, label: 'U8 Fallback' },
            { color: THREE.UnsignedByteType, depth: THREE.UnsignedShortType, label: 'U8 Fallback' },
          ];

    for (const c of candidates) {
      this.rtType = c.color;
      this.depthType = c.depth;
      this.rtFormatLabel = c.label;
      this.allocateRenderTargets(cssWidth, cssHeight);
      if (
        this.isFramebufferComplete(this.sceneRT) &&
        this.isFramebufferComplete(this.bloomRT_A) &&
        this.isFramebufferComplete(this.expRT_A)
      ) {
        return;
      }
      this.disposeRenderTargets();
    }

    // Final guaranteed fallback
    this.rtType = THREE.UnsignedByteType;
    this.depthType = THREE.UnsignedShortType;
    this.rtFormatLabel = 'U8 Fallback';
    this.allocateRenderTargets(cssWidth, cssHeight);
  }

  private allocateRenderTargets(cssWidth: number, cssHeight: number): void {
    this.disposeRenderTargets();

    const postPR = this.isSoftwareGl ? 1.0 : Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(16, Math.round(cssWidth * postPR));
    const h = Math.max(16, Math.round(cssHeight * postPR));
    this.rtWidth = w;
    this.rtHeight = h;

    // Pass 1: Scene RT + WebGL2-safe DepthTexture (NearestFilter, zero mipmaps!)
    const depthTex = new THREE.DepthTexture(w, h);
    depthTex.format = THREE.DepthFormat;
    depthTex.type = this.depthType;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;
    depthTex.generateMipmaps = false;
    this.depthTex = depthTex;

    this.sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type: this.rtType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture: depthTex,
    });
    this.sceneRT.texture.colorSpace = THREE.NoColorSpace;
    this.sceneRT.texture.generateMipmaps = false;

    // Pass 2: 1/4-res separable bloom / halation ping-pong targets
    const bw = Math.max(8, w >> 2);
    const bh = Math.max(8, h >> 2);
    const bloomOpts: THREE.RenderTargetOptions = {
      type: this.rtType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.bloomRT_A = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
    this.bloomRT_A.texture.colorSpace = THREE.NoColorSpace;
    this.bloomRT_A.texture.generateMipmaps = false;

    this.bloomRT_B = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
    this.bloomRT_B.texture.colorSpace = THREE.NoColorSpace;
    this.bloomRT_B.texture.generateMipmaps = false;

    // Pass 2b: 1x1 ping-pong auto-exposure RTs (encoded [0.5, 1.5] -> [0, 1])
    const expOpts: THREE.RenderTargetOptions = {
      type: this.rtType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.expRT_A = new THREE.WebGLRenderTarget(1, 1, expOpts);
    this.expRT_A.texture.colorSpace = THREE.NoColorSpace;
    this.expRT_A.texture.generateMipmaps = false;
    this.expRT_B = new THREE.WebGLRenderTarget(1, 1, expOpts);
    this.expRT_B.texture.colorSpace = THREE.NoColorSpace;
    this.expRT_B.texture.generateMipmaps = false;

    // Seed both 1x1 exposure buffers at neutral gain ~1.0 (encoded = 0.5)
    const prevTarget = this.renderer.getRenderTarget();
    const prevClear = this.renderer.getClearColor(new THREE.Color());
    const prevAlpha = this.renderer.getClearAlpha();
    this.renderer.setClearColor(new THREE.Color(0.5, 0, 0), 1.0);
    this.renderer.setRenderTarget(this.expRT_A);
    this.renderer.clear(true, false, false);
    this.renderer.setRenderTarget(this.expRT_B);
    this.renderer.clear(true, false, false);
    this.renderer.setClearColor(prevClear, prevAlpha);
    this.renderer.setRenderTarget(prevTarget);
    this.expReadIndex = 0;

    this.uberMat.uniforms.uResolution.value.set(w, h);
    this.uberMat.uniforms.uAspect.value = w / Math.max(1, h);
    this.historyValid = false;
  }

  public setConfig(partial: Partial<Ch2OpticsConfig>): void {
    const wasEnabled = this.config.enabled;
    Object.assign(this.config, partial);
    if (!wasEnabled && this.config.enabled) {
      this.resetHistory();
    }
    if (wasEnabled && !this.config.enabled) {
      // Restore raw renderer tone mapping immediately for clean A/B comparison
      this.renderer.toneMapping = this.originalToneMapping;
    }
  }

  public resetConfigDefaults(): void {
    Object.assign(this.config, DEFAULT_CH2_OPTICS_CONFIG);
    this.resetHistory();
  }

  public resetHistory(): void {
    this.historyValid = false;
  }

  public setFocusTarget(distanceMeters: number): void {
    this.focusTarget = Math.max(0.25, Math.min(80, Number.isFinite(distanceMeters) ? distanceMeters : 18));
  }

  public setYawVelocity(radPerSec: number): void {
    this.yawVel = Number.isFinite(radPerSec) ? radPerSec : 0;
  }

  public setAdsNearDof(adsFactor: number, scaleWhenAds: number): void {
    const a = clamp(Number.isFinite(adsFactor) ? adsFactor : 0, 0, 1);
    const s = clamp(Number.isFinite(scaleWhenAds) ? scaleWhenAds : 0.78, 0.3, 1.2);
    // Apply strictly while adsFactor > 0.3 with smooth ramp
    const w = clamp((a - 0.3) / 0.35, 0, 1);
    const smoothW = w * w * (3 - 2 * w);
    this.adsDofBlend = smoothW;
    this.adsNearDofScale = 1.0 + (s - 1.0) * smoothW;
  }

  /**
   * Composes ALL FOV contributions in ONE single place without mutating Ch.2's FOV slider
   * or Ch.6's ADS offset: `finalFov = clamp(ch2BaseFov + ch6AdsOffsetDeg + ch7RecoilPunchDeg, 58, 112)`.
   */
  public setFovOffsets(ch6AdsOffsetDeg: number, ch7RecoilPunchDeg: number, fallbackBaseFov?: number): number {
    this.ch6AdsFovOffsetDeg = Number.isFinite(ch6AdsOffsetDeg) ? ch6AdsOffsetDeg : 0;
    this.ch7RecoilFovPunchDeg = Number.isFinite(ch7RecoilPunchDeg) ? ch7RecoilPunchDeg : 0;
    if (fallbackBaseFov !== undefined && Number.isFinite(fallbackBaseFov)) {
      this.fallbackBaseFov = fallbackBaseFov;
    }
    return this.applyComposedFov();
  }

  public applyComposedFov(): number {
    const base = this.config.enabled ? this.config.fov : this.fallbackBaseFov;
    const raw = base + this.ch6AdsFovOffsetDeg + this.ch7RecoilFovPunchDeg;
    const finalFov = Math.max(58, Math.min(112, raw));
    if (Math.abs(this.camera.fov - finalFov) > 0.03) {
      this.camera.fov = finalFov;
      this.camera.updateProjectionMatrix();
    }
    return this.camera.fov;
  }

  public setStressUniforms(
    vignetteBoost: number,
    desatBoost: number,
    contrastBoost: number,
    grainBoost: number,
  ): void {
    const u = this.uberMat.uniforms;
    u.uStressVignetteBoost.value = Number.isFinite(vignetteBoost) ? vignetteBoost : 0;
    u.uStressDesatBoost.value = Number.isFinite(desatBoost) ? desatBoost : 0;
    u.uStressContrastBoost.value = Number.isFinite(contrastBoost) ? contrastBoost : 0;
    u.uStressGrainBoost.value = Number.isFinite(grainBoost) ? grainBoost : 0;
  }

  public triggerFlashExposureDip(strength = 1.0): void {
    this.flashDip = Math.min(1.0, Math.max(this.flashDip, Math.max(0, strength)));
    this.estimatedExpGain = Math.max(CH2_EXPOSURE_MIN, this.estimatedExpGain * 0.9);
  }

  public resize(cssWidth: number, cssHeight: number): void {
    if (this.disposed || this.contextLost) return;
    this.allocateRenderTargets(Math.max(1, cssWidth), Math.max(1, cssHeight));
  }

  /**
   * Executes either the 3-pass optical pipeline (when enabled) or clean bypass render.
   */
  public render(dt: number, paused: boolean): void {
    if (this.disposed || this.contextLost) return;
    const t0 = performance.now();
    this.applyComposedFov();

    if (!this.config.enabled) {
      // Clean bypass: restore original WebGL tone mapping with zero double-gamma
      this.renderer.toneMapping = this.originalToneMapping;
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
      this.smoothedFrameMs += ((performance.now() - t0) - this.smoothedFrameMs) * 0.15;
      return;
    }

    // Update CPU autofocus hunting spring & muzzle flash exposure dip
    if (!paused) {
      const f = stepFocusDistanceSpring(this.focusDist, this.focusVel, this.focusTarget, dt);
      this.focusDist = f.dist;
      this.focusVel = f.vel;
      this.flashDip = stepFlashDip(this.flashDip, dt);
      // Step ISO grain seed at ~30 Hz authentic sensor cadence
      this.grainAccum += dt;
      if (this.grainAccum >= 1 / 30) {
        this.grainAccum -= Math.floor(this.grainAccum * 30) / 30;
        this.grainSeed = (this.grainSeed + 1.3719) % 997.0;
      }
    }

    // Update matrices for reprojection motion blur
    this.camera.updateMatrixWorld();
    this._currVP.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this._currInvVP.copy(this._currVP).invert();
    if (!this.historyValid || paused) {
      this._prevVP.copy(this._currVP);
      this.historyValid = true;
    }

    // Keep renderer toneMapping OFF ONLY while executing linear post-process passes
    const prevTM = this.renderer.toneMapping;
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.autoClear = true;

    // -------------------------------------------------------------------------
    // PASS 1: Scene + DepthTexture
    // -------------------------------------------------------------------------
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.render(this.scene, this.camera);

    // -------------------------------------------------------------------------
    // PASS 2: 1/4-Res Bloom / Halation (bright-pass + separable H/V blur)
    // -------------------------------------------------------------------------
    this.renderer.autoClear = false;
    this.quadMesh.material = this.bloomBrightMat;
    this.bloomBrightMat.uniforms.uSceneTex.value = this.sceneRT.texture;
    this.renderer.setRenderTarget(this.bloomRT_A);
    this.renderer.render(this.quadScene, this.quadCam);

    const texelX = 1.0 / Math.max(1, this.bloomRT_A.width);
    const texelY = 1.0 / Math.max(1, this.bloomRT_A.height);
    this.quadMesh.material = this.bloomBlurMat;
    this.bloomBlurMat.uniforms.uInputTex.value = this.bloomRT_A.texture;
    this.bloomBlurMat.uniforms.uDirection.value.set(texelX, 0);
    this.renderer.setRenderTarget(this.bloomRT_B);
    this.renderer.render(this.quadScene, this.quadCam);

    this.bloomBlurMat.uniforms.uInputTex.value = this.bloomRT_B.texture;
    this.bloomBlurMat.uniforms.uDirection.value.set(0, texelY);
    this.renderer.setRenderTarget(this.bloomRT_A);
    this.renderer.render(this.quadScene, this.quadCam);

    // -------------------------------------------------------------------------
    // PASS 2b: Zero-Stall 1x1 GPU Auto-Exposure Ping-Pong
    // -------------------------------------------------------------------------
    const prevExpRT = this.expReadIndex === 0 ? this.expRT_A : this.expRT_B;
    const nextExpRT = this.expReadIndex === 0 ? this.expRT_B : this.expRT_A;
    this.quadMesh.material = this.exposureMat;
    this.exposureMat.uniforms.uSceneTex.value = this.sceneRT.texture;
    this.exposureMat.uniforms.uPrevExpTex.value = prevExpRT.texture;
    this.exposureMat.uniforms.uDt.value = paused ? 0 : dt;
    this.exposureMat.uniforms.uAutoStrength.value = this.config.autoExposure;
    this.renderer.setRenderTarget(nextExpRT);
    this.renderer.render(this.quadScene, this.quadCam);
    this.expReadIndex = 1 - this.expReadIndex;

    // -------------------------------------------------------------------------
    // PASS 3: Unified Bodycam Optical Uber-Shader -> Screen
    // -------------------------------------------------------------------------
    const u = this.uberMat.uniforms;
    u.uSceneTex.value = this.sceneRT.texture;
    u.uDepthTex.value = this.depthTex;
    u.uBloomTex.value = this.bloomRT_A.texture;
    u.uExpTex.value = nextExpRT.texture;
    u.uAspect.value = this.rtWidth / Math.max(1, this.rtHeight);
    u.uNear.value = this.camera.near;
    u.uFar.value = this.camera.far;
    u.uLiteMode.value = this.config.quality === 'lite' ? 1 : 0;

    u.uK1.value = this.config.k1;
    u.uK2.value = this.config.k2;
    u.uUvZoom.value = this.config.uvZoom;
    u.uYawVel.value = paused ? 0 : this.yawVel;
    u.uRollingShutter.value = this.config.rollingShutter * 0.0042;

    u.uCurrInvViewProj.value.copy(this._currInvVP);
    u.uPrevViewProj.value.copy(this._prevVP);
    u.uDtScale.value = (1 / 60) / Math.max(0.004, dt);
    u.uShutterScale.value = paused ? 0 : this.config.motionBlur;
    u.uMbDeadzone.value = this.config.motionBlurDeadzone;

    u.uFocusDist.value = this.focusDist;
    u.uDofStrength.value = this.config.dofBlur;
    u.uAdsNearDofScale.value = this.adsNearDofScale;
    u.uAdsDofBlend.value = this.adsDofBlend;
    u.uChromatic.value = this.config.chromaticAberration;
    u.uBloomStrength.value = this.config.bloomHalation;
    u.uFlashExposureDip.value = this.flashDip;
    u.uBezelTightness.value = this.config.bezelTightness;
    u.uBezelRimBleed.value = this.config.bezelRimBleed;
    u.uSharpen.value = this.config.ispSharpen;
    u.uGrain.value = this.config.isoGrain;
    u.uNoiseSeed.value = this.grainSeed;

    this.quadMesh.material = this.uberMat;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quadScene, this.quadCam);

    // Restore original renderer state cleanly
    this.renderer.autoClear = prevAutoClear;
    this.renderer.toneMapping = prevTM;

    // Store current VP for next frame's reprojection
    this._prevVP.copy(this._currVP);

    // Update lightweight CPU telemetry estimate (NO gl.readPixels!)
    const targetEst = Math.max(CH2_EXPOSURE_MIN, Math.min(CH2_EXPOSURE_MAX, 1.0));
    const alpha = computeExposureAlpha(targetEst, this.estimatedExpGain, paused ? 0 : dt);
    this.estimatedExpGain += (targetEst - this.estimatedExpGain) * alpha;
    this.smoothedFrameMs += ((performance.now() - t0) - this.smoothedFrameMs) * 0.15;
  }

  public getTelemetry(): Ch2OpticsTelemetry {
    this._telemetry.focusDist = this.focusDist;
    this._telemetry.exposureGain = this.estimatedExpGain * Math.max(0.28, 1.0 - this.flashDip * 0.52);
    this._telemetry.frameMs = this.smoothedFrameMs;
    this._telemetry.rtFormat = this.rtFormatLabel;
    this._telemetry.flashDip = this.flashDip;
    return this._telemetry;
  }

  private disposeRenderTargets(): void {
    this.sceneRT?.dispose();
    this.depthTex?.dispose();
    this.bloomRT_A?.dispose();
    this.bloomRT_B?.dispose();
    this.expRT_A?.dispose();
    this.expRT_B?.dispose();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
    this.disposeRenderTargets();
    this.quadGeo.dispose();
    this.bloomBrightMat.dispose();
    this.bloomBlurMat.dispose();
    this.exposureMat.dispose();
    this.uberMat.dispose();
    this.renderer.toneMapping = this.originalToneMapping;
  }
}
