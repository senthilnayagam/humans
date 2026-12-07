// Ragdoll built on demand from the character's current pose (works for the
// procedural rig and imported GLBs). Bodies are sphere-chain capsules joined
// with cone-twist limits; knees and elbows add a hinge so they only fold one way.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { G, addCapsule } from './world.js';

const PARTS = [
  // name, bone, from-joint, to-joint, radius key, mass fraction
  ['pelvis', 'Hips', 'LeftUpLeg', 'RightUpLeg', 'Hips', 0.15],
  ['abdomen', 'Spine', 'Spine', 'Spine2', 'Spine', 0.12],
  ['chest', 'Spine2', 'Spine2', 'Neck', 'Spine2', 0.17],
  ['head', 'Head', 'Head', 'HeadTop_End', 'Head', 0.08],
  ['uarmL', 'LeftArm', 'LeftArm', 'LeftForeArm', 'LeftArm', 0.03],
  ['farmL', 'LeftForeArm', 'LeftForeArm', 'LeftHand', 'LeftForeArm', 0.025],
  ['uarmR', 'RightArm', 'RightArm', 'RightForeArm', 'RightArm', 0.03],
  ['farmR', 'RightForeArm', 'RightForeArm', 'RightHand', 'RightForeArm', 0.025],
  ['thighL', 'LeftUpLeg', 'LeftUpLeg', 'LeftLeg', 'LeftUpLeg', 0.1],
  ['shinL', 'LeftLeg', 'LeftLeg', 'LeftFoot', 'LeftLeg', 0.045],
  ['footL', 'LeftFoot', 'LeftFoot', 'LeftToeBase', 'LeftFoot', 0.015],
  ['thighR', 'RightUpLeg', 'RightUpLeg', 'RightLeg', 'RightUpLeg', 0.1],
  ['shinR', 'RightLeg', 'RightLeg', 'RightFoot', 'RightLeg', 0.045],
  ['footR', 'RightFoot', 'RightFoot', 'RightToeBase', 'RightFoot', 0.015],
];
// child, parent, joint bone (pivot), cone, twist, hinge?
const JOINTS = [
  ['abdomen', 'pelvis', 'Spine', 0.35, 0.25],
  ['chest', 'abdomen', 'Spine2', 0.35, 0.25],
  ['head', 'chest', 'Head', 0.6, 0.5],
  ['uarmL', 'chest', 'LeftArm', 1.4, 0.8], ['uarmR', 'chest', 'RightArm', 1.4, 0.8],
  ['farmL', 'uarmL', 'LeftForeArm', 1.2, 0.3, 'elbow'], ['farmR', 'uarmR', 'RightForeArm', 1.2, 0.3, 'elbow'],
  ['thighL', 'pelvis', 'LeftUpLeg', 1.1, 0.4], ['thighR', 'pelvis', 'RightUpLeg', 1.1, 0.4],
  ['shinL', 'thighL', 'LeftLeg', 1.3, 0.15, 'knee'], ['shinR', 'thighR', 'RightLeg', 1.3, 0.15, 'knee'],
  ['footL', 'shinL', 'LeftFoot', 0.5, 0.2], ['footR', 'shinR', 'RightFoot', 0.5, 0.2],
];

const v3 = (v) => new CANNON.Vec3(v.x, v.y, v.z);
const _q = new THREE.Quaternion(), _v = new THREE.Vector3();

export class Ragdoll {
  constructor(pw, ch) { this.pw = pw; this.ch = ch; this.active = false; this.rootOffset = new THREE.Vector3(); }

  activate(impulse, hitBone) {
    if (this.active) return;
    const ch = this.ch, rig = ch.rig, M = ch.group.matrixWorld;
    const qG = ch.group.getWorldQuaternion(new THREE.Quaternion());
    this.qG = qG.clone(); this.qGi = qG.clone().invert();
    const totalMass = 70 * Math.pow(ch.P.H / 1.75, 2.6);
    const world = (name) => rig.posedJoint(name, ch.deltas, ch.joints).applyMatrix4(M);
    const radius = (bone) => { const c = ch.colliders.find((c) => c.bone === bone); return c ? c.r : 0.04 * ch.P.H; };
    // snapshot all deltas (for bones not simulated)
    this.snap = new Map();
    for (const [b, q] of ch.deltas) this.snap.set(b, q.clone());
    this.parts = {}; this.alias = {};
    const prevVel = ch._prevJointWorld;
    for (const [name, bone, ja, jb, rk, mf] of PARTS) {
      if (!rig.has(bone) || !rig.hasJoint(ja) || !rig.hasJoint(jb)) continue;
      // aliased bones (e.g. a rig with one spine bone): one body per bone
      const owner = Object.entries(this.parts).find(([, p]) => p.bone === rig.bone(bone));
      if (owner) { this.alias[name] = owner[0]; continue; }
      let A = world(ja), B = world(jb);
      if (name === 'head') { const top = B.clone(); B = top; A = world('Neck').lerp(world('Head'), 0.7); }
      if (name === 'chest') B = world('Neck').lerp(world('Spine2'), 0.15);
      const mid = A.clone().add(B).multiplyScalar(0.5);
      const D0 = ch.deltas.get(rig.bone(bone)).clone();
      const Qb = qG.clone().multiply(D0);
      const body = new CANNON.Body({ mass: totalMass * mf, collisionFilterGroup: G.RAG, collisionFilterMask: G.GROUND | G.WORLD | G.BALL, linearDamping: 0.05, angularDamping: 0.3 });
      const inv = Qb.clone().invert();
      let r = radius(rk);
      if (name === 'pelvis') r = Math.min(r, A.distanceTo(B) * 0.7);
      if (name === 'head') r = 0.36 * ch.P.headH;
      const a = A.clone().sub(mid).applyQuaternion(inv), b = B.clone().sub(mid).applyQuaternion(inv);
      if (name === 'pelvis' || name === 'chest') addCapsule(body, a.clone().multiplyScalar(1.0), b.clone().multiplyScalar(1.0), r, 3);
      else if (name === 'head') body.addShape(new CANNON.Sphere(r), v3(a.clone().lerp(b, 0.45)));
      else addCapsule(body, a, b, Math.max(0.012, r * 0.9));
      body.position.copy(v3(mid));
      body.quaternion.set(Qb.x, Qb.y, Qb.z, Qb.w);
      // inherit animation velocity
      const ve = ch.velocityOf ? ch.velocityOf(bone) : new THREE.Vector3();
      body.velocity.set(ve.x, ve.y, ve.z);
      this.pw.world.addBody(body);
      this.parts[name] = { body, bone: rig.bone(bone), D0, inv0: inv, localJoint: A.clone().sub(mid).applyQuaternion(inv) };
    }
    this.constraints = [];
    for (const [cn, pn, jbone, cone, twist, hinge] of JOINTS) {
      const c = this.parts[cn] || this.parts[this.alias[cn]], p = this.parts[pn] || this.parts[this.alias[pn]];
      if (!c || !p || c === p || !rig.has(jbone)) continue;
      const J = world(jbone);
      const pivotA = J.clone().sub(p.body.position).applyQuaternion(new THREE.Quaternion().copy(p.body.quaternion).invert());
      const pivotB = J.clone().sub(c.body.position).applyQuaternion(new THREE.Quaternion().copy(c.body.quaternion).invert());
      const cq = new THREE.Quaternion().copy(c.body.quaternion), pq = new THREE.Quaternion().copy(p.body.quaternion);
      const dir = new THREE.Vector3().copy(c.body.position).sub(J).normalize();
      let axisDir = dir.clone();
      if (hinge) {
        // hinge axis: lateral axis of the limb; cone centred on a half-bent pose
        const lat = new THREE.Vector3(1, 0, 0).applyQuaternion(pq);
        const sign = hinge === 'knee' ? 1 : -1;
        const hcon = new CANNON.HingeConstraint(p.body, c.body, { pivotA: v3(pivotA), pivotB: v3(pivotB), axisA: v3(lat.clone().applyQuaternion(pq.clone().invert())), axisB: v3(lat.clone().applyQuaternion(cq.clone().invert())) });
        hcon.collideConnected = false;
        this.pw.world.addConstraint(hcon); this.constraints.push(hcon);
        // bend direction: knee folds backward, elbow forward
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(pq);
        axisDir = dir.clone().applyAxisAngle(lat, sign * cone * 0.5).normalize();
        void fwd;
      }
      const con = new CANNON.ConeTwistConstraint(p.body, c.body, {
        pivotA: v3(pivotA), pivotB: v3(pivotB),
        axisA: v3(axisDir.clone().applyQuaternion(pq.clone().invert())), axisB: v3(dir.clone().applyQuaternion(cq.clone().invert())),
        angle: hinge ? cone * 0.55 : cone, twistAngle: twist,
      });
      con.collideConnected = false;
      this.pw.world.addConstraint(con); this.constraints.push(con);
    }
    if (impulse) {
      const target = this.parts[{ Head: 'head', Spine2: 'chest', Spine: 'abdomen' }[hitBone]] || this.parts[Object.keys(this.parts).find((k) => this.parts[k].bone.name === hitBone || this.ch.rig.names.get(this.parts[k].bone) === hitBone)] || this.parts.chest;
      if (target) target.body.applyImpulse(v3(impulse));
    }
    this.active = true;
    ch.proxies?.setEnabled(false);
  }

  // Write simulated pose into the character (deltas in character space).
  readPose(deltas, joints, ch) {
    const rig = ch.rig;
    const qGi = this.qGi;
    const done = new Set();
    for (const p of Object.values(this.parts)) {
      _q.set(p.body.quaternion.x, p.body.quaternion.y, p.body.quaternion.z, p.body.quaternion.w);
      deltas.get(p.bone).copy(qGi).multiply(_q);
      done.add(p.bone);
    }
    // non-simulated bones keep their snapshot offset relative to their parent
    for (const b of rig.bones) {
      if (done.has(b)) continue;
      const parent = b.parent && b.parent.isBone ? b.parent : null;
      if (!parent) continue;
      const local = this.snap.get(parent).clone().invert().multiply(this.snap.get(b));
      deltas.get(b).copy(deltas.get(parent)).multiply(local);
    }
    // spine1 / neck: blend between neighbours for smoother bends
    const pel = this.parts.pelvis;
    if (pel) {
      const hipW = _v.copy(pel.localJoint).applyQuaternion(_q.set(pel.body.quaternion.x, pel.body.quaternion.y, pel.body.quaternion.z, pel.body.quaternion.w)).add(pel.body.position);
      // localJoint for pelvis is the left hip; root = midpoint between hips; compute through rig rest
      const hipsBone = rig.bone('Hips');
      const lh = rig.restPos.get(rig.bone('LeftUpLeg')).clone().sub(rig.restPos.get(hipsBone)).applyQuaternion(deltas.get(hipsBone).clone().multiply(rig.align.get(hipsBone)));
      const hipsWorld = hipW.clone().sub(lh.applyQuaternion(this.qG));
      const hipsChar = ch.group.worldToLocal(hipsWorld);
      this.rootOffset.copy(hipsChar).sub(rig.restPos.get(hipsBone));
    }
    rig.jointPositions(deltas, this.rootOffset, joints);
  }

  // Stop simulating; return a snapshot for blending back to animation.
  deactivate() {
    if (!this.active) return;
    for (const c of this.constraints) this.pw.world.removeConstraint(c);
    for (const p of Object.values(this.parts)) this.pw.world.removeBody(p.body);
    this.active = false;
    this.blendFrom = new Map();
    for (const [b, q] of this.ch.deltas) this.blendFrom.set(b, q.clone());
    this.blendRoot = this.rootOffset.clone();
    this.ch.proxies?.setEnabled(true);
  }

  blendInto(deltas, root, w) {
    if (!this.blendFrom) return;
    for (const [b, q] of deltas) { const f = this.blendFrom.get(b); if (f) q.slerp(f, w); }
    root.lerp(this.blendRoot, w);
  }

  // where the pelvis is (world), used to relocate the character on recovery
  pelvisWorld() { const p = this.parts.pelvis; return p ? new THREE.Vector3().copy(p.body.position) : null; }
}
