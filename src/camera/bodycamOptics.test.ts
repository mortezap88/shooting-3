import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CH2_EXPOSURE_MAX,
  CH2_EXPOSURE_MIN,
  CH4_MOTION_BLUR_MAX_CAP,
  CH4_RIM_GLOW_MAX,
  DEFAULT_CH2_OPTICS_CONFIG,
  computeBezelMask,
  computeChromaticStrength,
  computeExposureAlpha,
  computeMotionBlurLength,
  computeWarpedUV,
  sanitizeHDRChannel,
  stepFlashDip,
  stepFocusDistanceSpring,
} from './bodycamOptics';

test('DEFAULT_CH2_OPTICS_CONFIG matches Chapter 2 specification defaults', () => {
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.enabled, true);
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.quality, 'full');
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.fov, 88);
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.k1, 0.36);
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.k2, 0.08);
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.uvZoom, 0.78);
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.bezelTightness, 0.35);
  assert.equal(CH2_EXPOSURE_MIN, 0.78);
  assert.equal(CH2_EXPOSURE_MAX, 1.32);
});

test('computeWarpedUV locks exact dead-center (0.5, 0.5) and bows corners outward with positive k1', () => {
  const center = computeWarpedUV(0.5, 0.5, 16 / 9, 0.36, 0.08, 0.78, 0, 0);
  assert.ok(Math.abs(center.u - 0.5) < 1e-6);
  assert.ok(Math.abs(center.v - 0.5) < 1e-6);
  assert.equal(center.r2, 0);

  // Positive k1 pulls scene UV outward faster at corners than flat linear scaling
  const flatCorner = computeWarpedUV(0.95, 0.95, 16 / 9, 0.0, 0.0, 0.78, 0, 0);
  const warpedCorner = computeWarpedUV(0.95, 0.95, 16 / 9, 0.36, 0.08, 0.78, 0, 0);
  assert.ok(warpedCorner.u > flatCorner.u, 'barrel warp should push positive corner U further outward');
  assert.ok(warpedCorner.v > flatCorner.v, 'barrel warp should push positive corner V further outward');

  // Aspect correction ensures symmetric horizontal/vertical distance in circular lens space
  const xEdge = computeWarpedUV(0.5 + 0.25 / (16 / 9), 0.5, 16 / 9, 0.36, 0.08, 0.78, 0, 0);
  const yEdge = computeWarpedUV(0.5, 0.75, 16 / 9, 0.36, 0.08, 0.78, 0, 0);
  assert.ok(Math.abs(xEdge.r2 - yEdge.r2) < 1e-6, 'circular lens r2 must match for equal physical radii');
});

test('computeExposureAlpha uses fast ~90 ms attack when brightening and sluggish ~0.85 s release when darkening', () => {
  const dt = 0.05;
  const attack = computeExposureAlpha(0.82, 1.15, dt); // darkening gain for bright spike
  const release = computeExposureAlpha(1.25, 0.90, dt); // recovering gain into darkness
  assert.ok(attack > release * 5, `attack (${attack.toFixed(3)}) must be much faster than release (${release.toFixed(3)})`);
  assert.ok(attack > 0.35 && attack < 0.50);
  assert.ok(release > 0.04 && release < 0.08);
});

test('stepFlashDip decays smoothly to near-zero within ~0.55 s', () => {
  let d = 1.0;
  for (let i = 0; i < 6; i++) {
    d = stepFlashDip(d, 0.016);
  }
  assert.ok(d > 0.3 && d < 0.7, 'dip should still be visibly active ~0.1 s after shot');
  for (let i = 0; i < 40; i++) {
    d = stepFlashDip(d, 0.016);
  }
  assert.ok(d < 0.05, 'dip should recover cleanly after ~0.7 s');
});

test('stepFocusDistanceSpring lags smoothly and clamps >= 0.25 m', () => {
  let dist = 18.0;
  let vel = 0;
  // Pull close suddenly
  for (let i = 0; i < 5; i++) {
    const s = stepFocusDistanceSpring(dist, vel, 0.1, 1 / 60);
    dist = s.dist;
    vel = s.vel;
  }
  assert.ok(dist < 18.0 && dist > 1.0, 'AF pull should hunt smoothly, not snap instantly');
  for (let i = 0; i < 90; i++) {
    const s = stepFocusDistanceSpring(dist, vel, 0.05, 1 / 60);
    dist = s.dist;
    vel = s.vel;
  }
  assert.ok(dist >= 0.25, 'focus distance must never drop below 0.25 m');
  assert.ok(Math.abs(dist - 0.25) < 0.05, 'focus distance should settle at clamp floor');
});

test('computeBezelMask keeps center and straight edges clear while feathering extreme corners', () => {
  const aspect = 16 / 9;
  assert.equal(computeBezelMask(0.5, 0.5, aspect, 0.35), 1);
  assert.ok(computeBezelMask(0.5, 0.06, aspect, 0.35) > 0.99);
  assert.ok(computeBezelMask(0.06, 0.5, aspect, 0.35) > 0.99);
  assert.ok(computeBezelMask(0.0, 0.0, aspect, 0.35) < 0.05, 'extreme corner must sit behind rounded bezel');
  assert.ok(computeBezelMask(1.0, 1.0, aspect, 0.35) < 0.05, 'opposite corner must sit behind rounded bezel');
});

test('sanitizeHDRChannel firewalls NaN, Infinity, negative, and out-of-range HDR values without isnan/isinf', () => {
  assert.equal(sanitizeHDRChannel(NaN), 0);
  assert.equal(sanitizeHDRChannel(Infinity), 0);
  assert.equal(sanitizeHDRChannel(-Infinity), 0);
  assert.equal(sanitizeHDRChannel(-0.5), 0);
  assert.equal(sanitizeHDRChannel(99.0), 0);
  assert.equal(sanitizeHDRChannel(0.0), 0);
  assert.equal(sanitizeHDRChannel(1.25), 1.25);
  assert.equal(sanitizeHDRChannel(16.0), 16.0);
});

test('Fix Ch.4 optics defaults match calibrated anti-ghost and edge-cleanup specification', () => {
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.motionBlur, 0.72);
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.motionBlurDeadzone, 0.0028);
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.chromaticAberration, 0.68);
  assert.equal(DEFAULT_CH2_OPTICS_CONFIG.bezelRimBleed, 0.65);
  assert.equal(CH4_MOTION_BLUR_MAX_CAP, 0.032);
  assert.equal(CH4_RIM_GLOW_MAX, 0.25);
});

test('computeMotionBlurLength zeroes slow pans, ramps smoothly through mid-speed, and caps whip pans at 0.032 * shutter', () => {
  assert.equal(computeMotionBlurLength(0.0, 0.0028, 0.72), 0);
  assert.equal(computeMotionBlurLength(0.0022, 0.0028, 0.72), 0, 'below deadzone must stay razor crisp');
  const slowMid = computeMotionBlurLength(0.006, 0.0028, 0.72);
  const fastMid = computeMotionBlurLength(0.012, 0.0028, 0.72);
  const whip = computeMotionBlurLength(0.08, 0.0028, 0.72);
  assert.ok(slowMid > 0 && slowMid < fastMid, 'smoothstep ramp must increase monotonically');
  assert.ok(Math.abs(whip - 0.032 * 0.72) < 1e-6, 'fast whip must cap cleanly at 0.032 * shutterScale');
  assert.equal(computeMotionBlurLength(0.05, 0.0028, 0.0), 0);
});

test('computeChromaticStrength keeps central 32% completely fringe-free and rises smoothly toward corners', () => {
  assert.equal(computeChromaticStrength(0.0, 0.68), 0);
  assert.equal(computeChromaticStrength(0.32, 0.68), 0, 'gun/hands zone <= 0.32 must have zero dispersion');
  const mid = computeChromaticStrength(0.55, 0.68);
  const corner = computeChromaticStrength(0.95, 0.68);
  assert.ok(mid > 0 && mid < 0.12, 'mid-frame dispersion must remain subtle');
  assert.ok(Math.abs(corner - 0.68) < 1e-6, 'outer bezel border should reach full calibrated intensity');
});
