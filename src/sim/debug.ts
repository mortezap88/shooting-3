import * as THREE from 'three';
import { MAX_DEBUG_RAYS, type SimParams } from './config';
import type { RagdollEntity } from './ragdoll';

interface RecordedRay {
  origin: THREE.Vector3;
  hitPoint: THREE.Vector3;
  normal: THREE.Vector3;
  hitBody: boolean;
}

/**
 * Toggleable Phase 1 wireframe debug visualizer:
 * - Collider hitbox wireframes synced directly to cannon-es body transforms
 * - Joint anchor spheres at exact anatomical socket world coordinates
 * - Center-of-Mass (CoM) marker per ragdoll entity
 * - Last 5 ballistic raycasts + surface hit normal arrows
 */
export class DebugOverlay {
  private readonly group = new THREE.Group();
  private readonly boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly edgesGeo = new THREE.EdgesGeometry(this.boxGeo);
  private readonly hitboxMat = new THREE.LineBasicMaterial({ color: 0x0ea5e9, depthTest: false, transparent: true, opacity: 0.9 });
  private readonly headBoxMat = new THREE.LineBasicMaterial({ color: 0xef4444, depthTest: false, transparent: true, opacity: 0.95 });
  private readonly hitboxPool: THREE.LineSegments[] = [];

  private readonly jointGeo = new THREE.SphereGeometry(0.022, 8, 6);
  private readonly coneJointMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false, transparent: true, opacity: 0.95 });
  private readonly hingeJointMat = new THREE.MeshBasicMaterial({ color: 0x10b981, depthTest: false, transparent: true, opacity: 0.95 });
  private readonly jointPool: THREE.Mesh[] = [];

  private readonly comGeo = new THREE.OctahedronGeometry(0.065, 0);
  private readonly comMat = new THREE.MeshBasicMaterial({ color: 0xd946ef, wireframe: true, depthTest: false, transparent: true, opacity: 0.95 });
  private readonly comPool: THREE.Mesh[] = [];

  private readonly rayGeoList: THREE.BufferGeometry[] = [];
  private readonly rayLines: THREE.Line[] = [];
  private readonly normalLines: THREE.Line[] = [];
  private readonly normalGeoList: THREE.BufferGeometry[] = [];
  private readonly rayHitMat = new THREE.LineBasicMaterial({ color: 0xdc2626, depthTest: false, transparent: true, opacity: 0.9 });
  private readonly rayMissMat = new THREE.LineBasicMaterial({ color: 0x2563eb, depthTest: false, transparent: true, opacity: 0.78 });
  private readonly normalMat = new THREE.LineBasicMaterial({ color: 0x16a34a, depthTest: false, transparent: true, opacity: 0.95 });
  private readonly rays: RecordedRay[] = [];
  private rayCursor = 0;

  private readonly _tmpCom = new THREE.Vector3();
  private readonly _tmpVec = new THREE.Vector3();
  private readonly _tmpQuat = new THREE.Quaternion();
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group.renderOrder = 999;
    scene.add(this.group);

    // Pre-allocate generous pools for up to 6 ragdolls (66 hitboxes, 60 joints, 6 CoM)
    for (let i = 0; i < 66; i++) {
      const ls = new THREE.LineSegments(this.edgesGeo, this.hitboxMat);
      ls.visible = false;
      ls.renderOrder = 999;
      this.group.add(ls);
      this.hitboxPool.push(ls);
    }

    for (let i = 0; i < 60; i++) {
      const m = new THREE.Mesh(this.jointGeo, this.coneJointMat);
      m.visible = false;
      m.renderOrder = 999;
      this.group.add(m);
      this.jointPool.push(m);
    }

    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(this.comGeo, this.comMat);
      m.visible = false;
      m.renderOrder = 999;
      this.group.add(m);
      this.comPool.push(m);
    }

    for (let i = 0; i < MAX_DEBUG_RAYS; i++) {
      const rg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const rl = new THREE.Line(rg, this.rayMissMat);
      rl.visible = false;
      rl.renderOrder = 999;
      this.group.add(rl);
      this.rayGeoList.push(rg);
      this.rayLines.push(rl);

      const ng = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const nl = new THREE.Line(ng, this.normalMat);
      nl.visible = false;
      nl.renderOrder = 999;
      this.group.add(nl);
      this.normalGeoList.push(ng);
      this.normalLines.push(nl);
    }
  }

  public recordRay(
    origin: THREE.Vector3,
    hitPoint: THREE.Vector3,
    normal: THREE.Vector3,
    hitBody: boolean,
  ): void {
    const entry: RecordedRay = {
      origin: origin.clone(),
      hitPoint: hitPoint.clone(),
      normal: normal.clone().normalize(),
      hitBody,
    };
    if (this.rays.length < MAX_DEBUG_RAYS) {
      this.rays.push(entry);
    } else {
      this.rays[this.rayCursor] = entry;
    }
    this.rayCursor = (this.rayCursor + 1) % MAX_DEBUG_RAYS;
  }

  public clearRays(): void {
    this.rays.length = 0;
    this.rayCursor = 0;
    for (let i = 0; i < MAX_DEBUG_RAYS; i++) {
      this.rayLines[i].visible = false;
      this.normalLines[i].visible = false;
    }
  }

  public update(entities: RagdollEntity[], params: SimParams): void {
    // 1. Collider wireframe hitboxes
    let hbIdx = 0;
    if (params.showHitboxes) {
      for (let e = 0; e < entities.length; e++) {
        const segs = entities[e].segmentList;
        for (let s = 0; s < segs.length && hbIdx < this.hitboxPool.length; s++) {
          const seg = segs[s];
          const ls = this.hitboxPool[hbIdx++];
          ls.material = seg.part === 'head' ? this.headBoxMat : this.hitboxMat;
          ls.position.set(seg.body.position.x, seg.body.position.y, seg.body.position.z);
          ls.quaternion.set(seg.body.quaternion.x, seg.body.quaternion.y, seg.body.quaternion.z, seg.body.quaternion.w);
          ls.scale.set(seg.halfExtents[0] * 2, seg.halfExtents[1] * 2, seg.halfExtents[2] * 2);
          ls.visible = true;
        }
      }
    }
    for (let i = hbIdx; i < this.hitboxPool.length; i++) {
      this.hitboxPool[i].visible = false;
    }

    // 2. Joint anchor spheres
    let jIdx = 0;
    if (params.showJoints) {
      for (let e = 0; e < entities.length; e++) {
        const joints = entities[e].jointDebugs;
        for (let j = 0; j < joints.length && jIdx < this.jointPool.length; j++) {
          const info = joints[j];
          const m = this.jointPool[jIdx++];
          m.material = info.kind === 'cone' ? this.coneJointMat : this.hingeJointMat;
          this._tmpQuat.set(
            info.bodyA.quaternion.x,
            info.bodyA.quaternion.y,
            info.bodyA.quaternion.z,
            info.bodyA.quaternion.w,
          );
          this._tmpVec.set(info.pivotA.x, info.pivotA.y, info.pivotA.z).applyQuaternion(this._tmpQuat);
          m.position.set(
            info.bodyA.position.x + this._tmpVec.x,
            info.bodyA.position.y + this._tmpVec.y,
            info.bodyA.position.z + this._tmpVec.z,
          );
          m.visible = true;
        }
      }
    }
    for (let i = jIdx; i < this.jointPool.length; i++) {
      this.jointPool[i].visible = false;
    }

    // 3. Center of Mass markers
    let cIdx = 0;
    if (params.showCom) {
      for (let e = 0; e < entities.length && cIdx < this.comPool.length; e++) {
        entities[e].getCenterOfMass(this._tmpCom);
        const m = this.comPool[cIdx++];
        m.position.copy(this._tmpCom);
        m.visible = true;
      }
    }
    for (let i = cIdx; i < this.comPool.length; i++) {
      this.comPool[i].visible = false;
    }

    // 4. Last 5 ballistic rays + hit normals
    for (let i = 0; i < MAX_DEBUG_RAYS; i++) {
      const rl = this.rayLines[i];
      const nl = this.normalLines[i];
      if (!params.showRays || i >= this.rays.length) {
        rl.visible = false;
        nl.visible = false;
        continue;
      }
      const r = this.rays[i];
      const rPos = this.rayGeoList[i].getAttribute('position') as THREE.BufferAttribute;
      rPos.setXYZ(0, r.origin.x, r.origin.y, r.origin.z);
      rPos.setXYZ(1, r.hitPoint.x, r.hitPoint.y, r.hitPoint.z);
      rPos.needsUpdate = true;
      rl.material = r.hitBody ? this.rayHitMat : this.rayMissMat;
      rl.visible = true;

      const nPos = this.normalGeoList[i].getAttribute('position') as THREE.BufferAttribute;
      nPos.setXYZ(0, r.hitPoint.x, r.hitPoint.y, r.hitPoint.z);
      nPos.setXYZ(
        1,
        r.hitPoint.x + r.normal.x * 0.42,
        r.hitPoint.y + r.normal.y * 0.42,
        r.hitPoint.z + r.normal.z * 0.42,
      );
      nPos.needsUpdate = true;
      nl.visible = true;
    }
  }

  public dispose(): void {
    this.scene.remove(this.group);
    this.boxGeo.dispose();
    this.edgesGeo.dispose();
    this.hitboxMat.dispose();
    this.headBoxMat.dispose();
    this.jointGeo.dispose();
    this.coneJointMat.dispose();
    this.hingeJointMat.dispose();
    this.comGeo.dispose();
    this.comMat.dispose();
    this.rayHitMat.dispose();
    this.rayMissMat.dispose();
    this.normalMat.dispose();
    this.rayGeoList.forEach((g) => g.dispose());
    this.normalGeoList.forEach((g) => g.dispose());
  }
}
