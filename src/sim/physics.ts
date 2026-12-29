import * as CANNON from 'cannon-es';
import {
  FIXED_DT,
  GROUND_FRICTION,
  GROUND_RELAXATION,
  GROUND_RESTITUTION,
  GROUND_STIFFNESS,
  GRP_CASING,
  GRP_CORPSE,
  GRP_FLOOR,
  GRP_LIVE,
  MAX_SUBSTEPS,
  SOLVER_ITERATIONS,
  SOLVER_TOLERANCE,
} from './config';

export type ContactSoundKind = 'torso_floor' | 'head_floor' | 'casing_floor' | 'mag_floor';

export interface FloorContactEvent {
  kind: ContactSoundKind;
  impactSpeed: number;
  bounceIndex: number;
  point: CANNON.Vec3;
  bodyId: number;
}

export const MAX_CASING_BOUNCES = 3;
export const CASING_MIN_SPEED = 0.35;
export const CASING_COOLDOWN_S = 0.038;
export const MAX_MAG_BOUNCES = 3;
export const MAG_MIN_SPEED = 0.45;
export const MAG_COOLDOWN_S = 0.09;
export const LIMB_AUDIO_COOLDOWN_S = 0.12; // >= 120ms per body to eliminate drumroll spam

export class PhysicsWorld {
  public readonly world: CANNON.World;
  public readonly groundBody: CANNON.Body;
  public readonly groundMaterial: CANNON.Material;
  public readonly ragdollMaterial: CANNON.Material;
  public readonly settledRagdollMaterial: CANNON.Material;
  public readonly casingMaterial: CANNON.Material;

  private accumulator = 0;
  private readonly bodySoundCooldown = new Map<number, number>();
  private readonly bodyKindMap = new Map<number, ContactSoundKind>();
  private readonly casingBounces = new Map<number, number>();
  private readonly magBounces = new Map<number, number>();
  private contactCb: ((ev: FloorContactEvent) => void) | null = null;
  private simTime = 0;
  private disposed = false;
  private readonly onGroundCollideBound: (e: { body: CANNON.Body; contact: CANNON.ContactEquation }) => void;

  constructor(gravity = -9.81) {
    const world = new CANNON.World();
    world.gravity.set(0, gravity, 0);
    world.broadphase = new CANNON.SAPBroadphase(world);

    // Strictly disable automatic per-body sleeping; sleep is managed atomically per corpse!
    world.allowSleep = false;

    // Stabilized Gauss-Seidel solver settings
    const solver = new CANNON.GSSolver();
    solver.iterations = SOLVER_ITERATIONS;
    solver.tolerance = SOLVER_TOLERANCE;
    world.solver = solver;

    world.defaultContactMaterial.contactEquationStiffness = GROUND_STIFFNESS;
    world.defaultContactMaterial.contactEquationRelaxation = GROUND_RELAXATION;
    world.defaultContactMaterial.friction = GROUND_FRICTION;
    world.defaultContactMaterial.restitution = GROUND_RESTITUTION;

    this.world = world;

    this.groundMaterial = new CANNON.Material('ground');
    this.ragdollMaterial = new CANNON.Material('ragdoll');
    this.settledRagdollMaterial = new CANNON.Material('ragdoll_settled');
    this.casingMaterial = new CANNON.Material('casing');

    world.addContactMaterial(
      new CANNON.ContactMaterial(this.groundMaterial, this.ragdollMaterial, {
        friction: GROUND_FRICTION,
        restitution: GROUND_RESTITUTION,
        contactEquationStiffness: GROUND_STIFFNESS,
        contactEquationRelaxation: GROUND_RELAXATION,
      }),
    );

    world.addContactMaterial(
      new CANNON.ContactMaterial(this.groundMaterial, this.settledRagdollMaterial, {
        friction: 0.88,
        restitution: 0.02,
        contactEquationStiffness: GROUND_STIFFNESS,
        contactEquationRelaxation: GROUND_RELAXATION,
      }),
    );

    world.addContactMaterial(
      new CANNON.ContactMaterial(this.groundMaterial, this.casingMaterial, {
        friction: 0.48,
        restitution: 0.38,
        contactEquationStiffness: GROUND_STIFFNESS,
        contactEquationRelaxation: GROUND_RELAXATION,
      }),
    );

    // Thick static box ground collider (top face strictly at y = 0, normal +Y)
    // Prevents thin limbs or brass casings from ever tunneling underneath!
    const groundBody = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.groundMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(80, 1.0, 80)),
      collisionFilterGroup: GRP_FLOOR,
      collisionFilterMask: GRP_LIVE | GRP_CORPSE | GRP_CASING,
    });
    groundBody.position.set(0, -1.0, 0);
    world.addBody(groundBody);
    this.groundBody = groundBody;

    // Real physics collide event dispatcher (stored reference for leak-free teardown!):
    // - Per-body cooldown >= 120ms for limbs/head (zero drumrolls)
    // - Max 3 metallic bounce pings per brass casing
    this.onGroundCollideBound = (e: { body: CANNON.Body; contact: CANNON.ContactEquation }) => {
      if (this.disposed || !this.contactCb) return;
      const kind = this.bodyKindMap.get(e.body.id);
      if (!kind) return;

      const impactSpeed = Math.abs(e.contact.getImpactVelocityAlongNormal());
      const minSpeed =
        kind === 'casing_floor' ? CASING_MIN_SPEED : kind === 'mag_floor' ? MAG_MIN_SPEED : 1.25;
      if (impactSpeed < minSpeed) return;

      let bounceIndex = 0;
      if (kind === 'casing_floor') {
        const count = this.casingBounces.get(e.body.id) ?? 0;
        if (count >= MAX_CASING_BOUNCES) return;
        const lastTime = this.bodySoundCooldown.get(e.body.id) ?? -10;
        if (this.simTime - lastTime < CASING_COOLDOWN_S) return;
        bounceIndex = count;
        this.casingBounces.set(e.body.id, count + 1);
        this.bodySoundCooldown.set(e.body.id, this.simTime);
      } else if (kind === 'mag_floor') {
        const count = this.magBounces.get(e.body.id) ?? 0;
        if (count >= MAX_MAG_BOUNCES) return;
        const lastTime = this.bodySoundCooldown.get(e.body.id) ?? -10;
        if (this.simTime - lastTime < MAG_COOLDOWN_S) return;
        bounceIndex = count;
        this.magBounces.set(e.body.id, count + 1);
        this.bodySoundCooldown.set(e.body.id, this.simTime);
      } else {
        const lastTime = this.bodySoundCooldown.get(e.body.id) ?? -10;
        if (this.simTime - lastTime < LIMB_AUDIO_COOLDOWN_S) return;
        this.bodySoundCooldown.set(e.body.id, this.simTime);
      }

      const cp = new CANNON.Vec3();
      cp.copy(e.contact.bi === groundBody ? e.contact.ri : e.contact.rj);
      const worldPt = new CANNON.Vec3();
      (e.contact.bi === groundBody ? groundBody : e.body).position.vadd(cp, worldPt);

      this.contactCb({
        kind,
        impactSpeed,
        bounceIndex,
        point: worldPt,
        bodyId: e.body.id,
      });
    };
    groundBody.addEventListener('collide', this.onGroundCollideBound);
  }

  public setContactListener(cb: ((ev: FloorContactEvent) => void) | null): void {
    this.contactCb = cb;
  }

  public registerBodyAudio(body: CANNON.Body, kind: ContactSoundKind): void {
    this.bodyKindMap.set(body.id, kind);
  }

  public unregisterBodyAudio(body: CANNON.Body): void {
    this.bodyKindMap.delete(body.id);
    this.bodySoundCooldown.delete(body.id);
    this.casingBounces.delete(body.id);
    this.magBounces.delete(body.id);
  }

  /** Resets bounce counter when a pooled brass casing is ejected anew */
  public resetCasingBounces(body: CANNON.Body): void {
    this.casingBounces.set(body.id, 0);
    this.bodySoundCooldown.delete(body.id);
  }

  /** Resets bounce counter when a pooled empty magazine is dropped anew */
  public resetMagBounces(body: CANNON.Body): void {
    this.magBounces.set(body.id, 0);
    this.bodySoundCooldown.delete(body.id);
  }

  public setGravity(g: number): void {
    this.world.gravity.set(0, g, 0);
  }

  public getSimTime(): number {
    return this.simTime;
  }

  /**
   * Advances simulation using a locked fixed-timestep accumulator (FIXED_DT = 1/120).
   * Always passes FIXED_DT directly to world.step(FIXED_DT).
   */
  public advance(
    scaledDt: number,
    onBeforeSubStep: (dt: number) => void,
    onAfterSubStep: (dt: number) => void,
  ): number {
    this.accumulator += scaledDt;
    const maxAccum = FIXED_DT * MAX_SUBSTEPS;
    if (this.accumulator > maxAccum) {
      this.accumulator = maxAccum;
    }

    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      onBeforeSubStep(FIXED_DT);
      this.world.step(FIXED_DT);
      this.simTime += FIXED_DT;
      onAfterSubStep(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps += 1;
    }
    return steps;
  }

  /** Forces exactly one FIXED_DT physics step (Debug Panel Step button) */
  public stepOnce(
    onBeforeSubStep: (dt: number) => void,
    onAfterSubStep: (dt: number) => void,
  ): void {
    onBeforeSubStep(FIXED_DT);
    this.world.step(FIXED_DT);
    this.simTime += FIXED_DT;
    onAfterSubStep(FIXED_DT);
  }

  public resetAccumulator(): void {
    this.accumulator = 0;
  }

  public clearCooldowns(): void {
    this.bodySoundCooldown.clear();
    this.casingBounces.clear();
    this.magBounces.clear();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.contactCb = null;
    this.groundBody.removeEventListener('collide', this.onGroundCollideBound);
    this.bodyKindMap.clear();
    this.bodySoundCooldown.clear();
    this.casingBounces.clear();

    const constraints = this.world.constraints.slice();
    for (let i = 0; i < constraints.length; i++) {
      this.world.removeConstraint(constraints[i]);
    }
    const bodies = this.world.bodies.slice();
    for (let i = 0; i < bodies.length; i++) {
      this.world.removeBody(bodies[i]);
    }
  }
}
