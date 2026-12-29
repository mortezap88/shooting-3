import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LocomotionSystem,
  evaluateHeelStrikeCurve,
  type LocomotionInput,
} from './locomotionSystem';
import { PhysiologySystem } from './physiologySystem';

function makeInput(overrides: Partial<LocomotionInput> = {}): LocomotionInput {
  return {
    moveX: 0,
    moveZ: 0,
    shiftHeld: false,
    isAiming: false,
    leanInput: 0,
    moveYaw: 0,
    onGround: true,
    paused: false,
    ...overrides,
  };
}

test('normalized diagonal input prevents 141% speed and respects asymmetric human paces', () => {
  const loco = new LocomotionSystem();
  // Forward walk (W) -> ~1.85 m/s
  for (let i = 0; i < 60; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: -1 }));
  assert.ok(Math.abs(loco.speedMps - 1.85) < 0.08, `Expected ~1.85 m/s forward walk, got ${loco.speedMps}`);

  // Diagonal W+D must NOT exceed forward walk speed (no 141% speed!)
  loco.reset();
  for (let i = 0; i < 60; i++) loco.update(1 / 60, 1.0, makeInput({ moveX: 1, moveZ: -1 }));
  assert.ok(loco.speedMps <= 1.86, `Diagonal W+D exceeded forward speed: ${loco.speedMps}`);

  // Strafe right (D) -> ~75% (1.39 m/s)
  loco.reset();
  for (let i = 0; i < 60; i++) loco.update(1 / 60, 1.0, makeInput({ moveX: 1 }));
  assert.ok(Math.abs(loco.speedMps - 1.3875) < 0.08, `Expected ~1.39 m/s strafe, got ${loco.speedMps}`);

  // Backpedal (S) -> ~58% (1.07 m/s)
  loco.reset();
  for (let i = 0; i < 60; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: 1 }));
  assert.ok(Math.abs(loco.speedMps - 1.073) < 0.08, `Expected ~1.07 m/s backpedal, got ${loco.speedMps}`);

  // Sprint (W + Shift) -> ~5.0 m/s
  loco.reset();
  for (let i = 0; i < 90; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: -1, shiftHeld: true }));
  assert.ok(Math.abs(loco.speedMps - 5.0) < 0.12, `Expected ~5.0 m/s sprint, got ${loco.speedMps}`);
  assert.ok(loco.output.turnAgilityFactor < 0.68, `Expected sprint turnAgilityFactor near 0.62, got ${loco.output.turnAgilityFactor}`);

  // Crouch walk (Z toggle) -> ~1.05 m/s
  loco.reset();
  loco.setCrouch(true);
  for (let i = 0; i < 60; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: -1 }));
  assert.ok(Math.abs(loco.speedMps - 1.05) < 0.08, `Expected ~1.05 m/s crouch walk, got ${loco.speedMps}`);

  // Deep lean scales max speed down to ~48%
  loco.reset();
  for (let i = 0; i < 80; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: -1, leanInput: 1 }));
  assert.ok(loco.speedMps < 1.05 && loco.speedMps > 0.78, `Expected deep lean walk ~0.89 m/s, got ${loco.speedMps}`);
});

test('momentum reversal bleeds opposing velocity through zero instead of arcade snapping', () => {
  const loco = new LocomotionSystem();
  for (let i = 0; i < 50; i++) loco.update(1 / 60, 1.0, makeInput({ moveX: -1 })); // moving left (-X)
  assert.ok(loco.worldVelX < -1.2);

  // Slam D (+1): after 1 frame (16ms), player MUST still be moving left while bleeding velocity!
  loco.update(1 / 60, 1.0, makeInput({ moveX: 1 }));
  assert.ok(loco.worldVelX < -0.9, `Expected momentum bleed on reversal, got ${loco.worldVelX}`);
});

test('exact Three.js coordinate signs for Q/E lean, strafe banking, and hard forward stop dip', () => {
  const loco = new LocomotionSystem({ peekUnbalanceStrain: 0 });

  // Q (Lean Left, -1): leanX < 0, leanArcDropY < 0, leanRoll > 0 (+13.5°)
  for (let i = 0; i < 60; i++) loco.update(1 / 60, 1.0, makeInput({ leanInput: -1 }));
  assert.ok(loco.output.offsetX < -0.24, `Q leanX must be < 0, got ${loco.output.offsetX}`);
  assert.ok(loco.output.offsetY < -0.035, `Q leanArcDropY must be < 0, got ${loco.output.offsetY}`);
  assert.ok(loco.output.rotRoll > 0.20, `Q leanRoll must be > 0 (+Z CCW), got ${loco.output.rotRoll}`);

  // E (Lean Right, +1): leanX > 0, leanArcDropY < 0, leanRoll < 0 (-13.5°)
  loco.reset();
  for (let i = 0; i < 60; i++) loco.update(1 / 60, 1.0, makeInput({ leanInput: 1 }));
  assert.ok(loco.output.offsetX > 0.24, `E leanX must be > 0, got ${loco.output.offsetX}`);
  assert.ok(loco.output.offsetY < -0.035, `E leanArcDropY must be < 0, got ${loco.output.offsetY}`);
  assert.ok(loco.output.rotRoll < -0.20, `E leanRoll must be < 0 (-Z CW), got ${loco.output.rotRoll}`);

  // Strafe Right (+X accel) -> strafeBankRoll < 0 (right side down)
  loco.reset();
  for (let i = 0; i < 12; i++) loco.update(1 / 60, 1.0, makeInput({ moveX: 1 }));
  assert.ok(loco.output.rotRoll < -0.008, `Strafe right must bank -Z roll, got ${loco.output.rotRoll}`);

  // Hard forward sprint stop -> knee dip (-Y) + forward nod (-X pitch)
  loco.reset();
  for (let i = 0; i < 80; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: -1, shiftHeld: true }));
  let minStopY = 0;
  let minPitch = 0;
  for (let i = 0; i < 35; i++) {
    loco.update(1 / 60, 1.0, makeInput({}));
    if (loco.output.offsetY < minStopY) minStopY = loco.output.offsetY;
    if (loco.output.rotPitch < minPitch) minPitch = loco.output.rotPitch;
  }
  assert.ok(minStopY < -0.025, `Expected hard sprint stop dip < -0.025m, got ${minStopY}`);
  assert.ok(minPitch < -0.025, `Expected forward braking pitch nod < -0.025 rad, got ${minPitch}`);
});

test('asymmetric heel-strike curve trough at u=0.14, continuous phase, and single-source footsteps', () => {
  const strikeImpact = evaluateHeelStrikeCurve(0.14);
  const midRebound = evaluateHeelStrikeCurve(0.45);
  const pushOff = evaluateHeelStrikeCurve(0.75);
  assert.ok(strikeImpact < -0.95, `Expected trough near -1.0 at u=0.14, got ${strikeImpact}`);
  assert.ok(midRebound > strikeImpact && midRebound < 0.35);
  assert.ok(pushOff > 0.15);

  const loco = new LocomotionSystem();
  const steps: Array<{ foot: string; intensity: number }> = [];
  loco.setFootstepListener((foot, intensity) => steps.push({ foot, intensity }));

  for (let i = 0; i < 180; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: -1 }));
  assert.ok(steps.length >= 4 && steps.length <= 10, `Expected realistic step count over 3s walk, got ${steps.length}`);
  assert.ok(steps.some((s) => s.foot === 'left') && steps.some((s) => s.foot === 'right'));

  // Stop moving: stridePhase must NOT snap back to 0!
  const phaseBeforeStop = loco.stridePhase;
  for (let i = 0; i < 40; i++) loco.update(1 / 60, 1.0, makeInput({}));
  assert.ok(Math.abs(loco.stridePhase - phaseBeforeStop) < 0.35);
  assert.ok(loco.speedMps < 0.05);
});

test('sprint auto-stands crouch, cancels lean, and leanStrain trickles into Ch.3 oxygenDebt', () => {
  const loco = new LocomotionSystem();
  loco.setCrouch(true);
  for (let i = 0; i < 50; i++) loco.update(1 / 60, 1.0, makeInput({ leanInput: 1 }));
  assert.equal(loco.isCrouched, true);
  assert.ok(loco.getSnapshot().leanValue > 0.7);

  // Trigger sprint forward -> auto-stands & cancels lean smoothly toward 0
  for (let i = 0; i < 50; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: -1, shiftHeld: true, leanInput: 1 }));
  assert.equal(loco.isCrouched, false);
  assert.ok(Math.abs(loco.getSnapshot().leanValue) < 0.15, `Expected lean cancelled while sprinting, got ${loco.getSnapshot().leanValue}`);

  // Corner-peek balance strain trickles into PhysiologySystem oxygenDebt
  const phys = new PhysiologySystem();
  phys.reset();
  for (let i = 0; i < 120; i++) {
    phys.update(1 / 60, 1.0, 0, false, false, false, 0.85);
  }
  assert.ok(phys.oxygenDebt > 0.03, `Expected leanStrain to build slight oxygenDebt, got ${phys.oxygenDebt}`);
});

test('pause freezes locomotion completely, reset clears all state, and A/B toggle disables bob/bank', () => {
  const loco = new LocomotionSystem();
  for (let i = 0; i < 60; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: -1 }));
  const phasePaused = loco.stridePhase;
  const speedPaused = loco.speedMps;

  // Frozen while paused
  for (let i = 0; i < 30; i++) loco.update(1 / 60, 1.0, makeInput({ moveZ: -1, paused: true }));
  assert.equal(loco.stridePhase, phasePaused);
  assert.equal(loco.speedMps, speedPaused);

  // Reset clears everything cleanly
  loco.setCrouch(true);
  loco.reset();
  assert.equal(loco.speedMps, 0);
  assert.equal(loco.isCrouched, false);
  assert.equal(loco.stridePhase, 0);
  assert.equal(loco.getSnapshot().stanceLabel, 'Stand');

  // Instant A/B toggle (classic arcade flat sliding)
  loco.setConfig({ enabled: false });
  loco.update(1 / 60, 1.0, makeInput({ moveX: 1 }));
  assert.equal(loco.output.rotPitch, 0);
  assert.equal(loco.output.rotRoll, 0);
  assert.equal(loco.output.offsetY, 0);
});
