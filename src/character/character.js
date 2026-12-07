// Character: body + rig + animation + secondary motion + clothes + physics hooks.
import * as THREE from 'three';
import { Rig, canonicalName } from '../rig/rig.js';
import { Locomotion, solveLegIK } from '../anim/locomotion.js';
import { SpringSystem } from '../physics/springs.js';
import { Ragdoll } from '../physics/ragdoll.js';
import { ProxySet } from '../physics/world.js';
import { applyOutfit } from '../clothes/outfits.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion();

export class Character {
  // body: { mesh (SkinnedMesh), skeleton, bones, byName }  P: resolved params  colliders: bind-space capsules
  constructor({ body, P, colliders, user, seed = 1, source = 'procedural' }) {
    this.group = new THREE.Group();
    this.group.name = 'Character';
    this.body = body; this.P = P; this.user = user; this.source = source;
    this.group.add(body.mesh);
    this.extraMeshes = [];
    // canonical map
    const map = {};
    for (const b of body.bones) { const c = canonicalName(b.name); if (c && !map[c]) map[c] = b; }
    const ordered = [];
    const rootBone = body.bones.find((b) => !(b.parent && b.parent.isBone));
    rootBone.traverse((o) => { if (o.isBone) ordered.push(o); });
    this.rig = new Rig(this.group, map, ordered);
    this.loco = new Locomotion(this.rig, P, seed);
    this.springs = new SpringSystem(this.rig, P);
    this.colliderDefs = (colliders || []).filter((c) => map[c.bone]).map((c) => ({ ...c, boneObj: map[c.bone], a: new THREE.Vector3(...c.a), b: new THREE.Vector3(...c.b) }));
    this.colliders = this.colliderDefs.map((c) => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), r: c.r, bone: c.bone }));
    this.deltas = new Map(); this.joints = new Map();
    this.heading = 0; this.path = { type: 'still' };
    this.ragdoll = null; this.ragdollBlend = 0;
    this.garments = []; this.cloths = [];
    this.pathT = Math.random() * Math.PI * 2;
    this.update(0);
  }

  setState(s) { this.state = s; this.loco.setState(s); }

  placeAt(x, z, heading = 0) { this.group.position.set(x, 0, z); this.heading = heading; this.group.rotation.y = heading; }

  // Steering along a path (circle / line / still) at the locomotion speed.
  _move(dt) {
    const v = this.loco.speed;
    const p = this.path;
    if (p.type === 'circle' && v > 0.01) {
      const pos = this.group.position;
      const c = p.center;
      const rel = _v.set(pos.x - c.x, 0, pos.z - c.z);
      const r = rel.length() || 1e-3;
      // tangent direction (counter-clockwise) with radial correction
      const tang = _v2.set(-rel.z, 0, rel.x).multiplyScalar(p.dir / r);
      tang.addScaledVector(rel, -(r - p.radius) * 0.8 / r).normalize();
      const want = Math.atan2(tang.x, tang.z);
      let dh = want - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      this.heading += dh * Math.min(1, dt * 3);
    }
    if (v > 0.001 && p.type !== 'still') {
      this.group.position.x += Math.sin(this.heading) * v * dt;
      this.group.position.z += Math.cos(this.heading) * v * dt;
    }
    this.group.rotation.y = this.heading;
  }

  update(dt) {
    const rig = this.rig;
    if (this.ragdoll && this.ragdoll.active) {
      this.ragdoll.readPose(this.deltas, this.joints, this);
      this.rootOffset = this.ragdoll.rootOffset;
    } else {
      this._move(dt);
      const { pose, feet } = this.loco.update(dt);
      rig.worldDeltas(pose, this.deltas);
      rig.jointPositions(this.deltas, pose.root, this.joints);
      if (this.rig.has('LeftFoot')) {
        for (const S of ['Left', 'Right']) solveLegIK(rig, this.deltas, this.joints, S, feet[S].pos, feet[S].pitch, feet[S].toeFlat, pose);
      }
      if (this.ragdoll && this.ragdollBlend > 0) this.ragdoll.blendInto(this.deltas, pose.root, this.ragdollBlend);
      rig.jointPositions(this.deltas, pose.root, this.joints);
      this.rootOffset = pose.root;
      this.group.updateMatrixWorld(true);
      if (dt > 0) this.springs.update(dt, this.deltas, this.joints, this.group);
    }
    if (this.ragdollBlend > 0) this.ragdollBlend = Math.max(0, this.ragdollBlend - dt / 0.9);
    rig.apply(this.deltas, this.rootOffset);
    this.group.updateMatrixWorld(true);
    this._updateColliders();
    this._trackVelocity(dt);
  }

  _trackVelocity(dt) {
    if (!this._jw) { this._jw = new Map(); this._jv = new Map(); }
    for (const [b, p] of this.joints) {
      const w = p.clone().applyMatrix4(this.group.matrixWorld);
      const prev = this._jw.get(b);
      if (prev && dt > 0) this._jv.set(b, w.clone().sub(prev).divideScalar(dt)); 
      this._jw.set(b, w);
    }
  }
  velocityOf(name) { const b = this.rig.bone(name); return (this._jv && this._jv.get(b)) || new THREE.Vector3(); }

  // --- scene / physics wiring
  attach(scene, pw) {
    this.scene = scene; this.pw = pw;
    scene.add(this.group);
    if (pw) { this.proxies = new ProxySet(pw, this, (ch, ball, bone) => this.onHit?.(ch, ball, bone)); this.ragdoll = new Ragdoll(pw, this); }
    for (const c of this.cloths) scene.add(c.mesh);
  }
  dressUp(outfit) {
    applyOutfit(this, outfit, this.user);
    if (this.scene) for (const c of this.cloths) this.scene.add(c.mesh);
  }
  stepPhysics(h, clothWorld) {
    this.proxies?.sync(h);
    for (const c of this.cloths) c.step(h, clothWorld);
  }
  goRagdoll(impulse, bone) {
    if (!this.ragdoll || this.ragdoll.active) return;
    this.ragdoll.activate(impulse, bone);
  }
  recover() {
    const r = this.ragdoll;
    if (!r || !r.active) return;
    const pel = r.pelvisWorld();
    r.deactivate();
    // relocate the character to where it fell, keep heading
    if (pel) {
      const before = this.group.position.clone();
      this.group.position.set(pel.x, 0, pel.z);
      this.group.updateMatrixWorld(true);
      const d = this.group.position.clone().sub(before).applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.heading);
      r.blendRoot.sub(d);
    }
    this.ragdollBlend = 1;
    this.springs.reset();
  }
  get isRagdoll() { return !!(this.ragdoll && this.ragdoll.active); }

  // World-space capsules that follow the bones (cloth collision, proxies).
  _updateColliders() {
    const rig = this.rig, M = this.group.matrixWorld;
    for (let i = 0; i < this.colliderDefs.length; i++) {
      const d = this.colliderDefs[i], c = this.colliders[i];
      const b = d.boneObj;
      const jp = this.joints.get(b), rest = rig.restPos.get(b);
      _q.copy(this.deltas.get(b)).multiply(rig.align.get(b));
      c.a.copy(d.a).sub(rest).applyQuaternion(_q).add(jp).applyMatrix4(M);
      c.b.copy(d.b).sub(rest).applyQuaternion(_q).add(jp).applyMatrix4(M);
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.ragdoll?.active) this.ragdoll.deactivate();
    this.proxies?.dispose();
    for (const c of this.cloths) { c.mesh.parent?.remove(c.mesh); c.mesh.geometry.dispose(); }
    this.group.parent?.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}
