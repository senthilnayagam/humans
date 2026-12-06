// Rig: a canonical (Mixamo-named) view over any skeleton.
// Poses are expressed as rotations *relative to the rest pose, in character
// space*. This lets procedural animation, IK, spring bones and the ragdoll
// drive both the procedural body (identity rest rotations) and imported GLBs
// (arbitrary rest rotations, T- or A-pose) the same way.
import * as THREE from 'three';

export const CANON = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadTop_End', 'LeftEye', 'RightEye',
  'Belly', 'LeftBreast', 'RightBreast', 'LeftGlute', 'RightGlute',
  ...['Left', 'Right'].flatMap((S) => [
    S + 'Shoulder', S + 'Arm', S + 'ForeArm', S + 'Hand',
    ...['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].flatMap((F) => [1, 2, 3, 4].map((j) => S + 'Hand' + F + j)),
    S + 'UpLeg', S + 'Leg', S + 'Foot', S + 'ToeBase', S + 'Toe_End',
  ]),
];

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _m = new THREE.Matrix4();

export class Rig {
  // root: the Object3D that defines character space (Character.group)
  // boneMap: canonical name -> THREE.Bone
  constructor(root, boneMap, allBones) {
    this.root = root;
    this.map = boneMap;
    this.bones = allBones;          // every bone in hierarchy order (parents first)
    this.names = new Map();         // bone -> canonical name
    for (const [n, b] of Object.entries(boneMap)) this.names.set(b, n);
    this.align = new Map();         // bone -> quaternion (canonical alignment, char space)
    this.captureRest();
  }

  captureRest() {
    this.root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    this.restWorldQ = new Map();
    this.restPos = new Map();
    this.restLocalQ = new Map();
    this.restLocalPos = new Map();
    for (const b of this.bones) {
      _m.multiplyMatrices(rootInv, b.matrixWorld);
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      _m.decompose(p, q, s);
      this.restWorldQ.set(b, q);
      this.restPos.set(b, p);
      this.restLocalQ.set(b, b.quaternion.clone());
      this.restLocalPos.set(b, b.position.clone());
      if (!this.align.has(b)) this.align.set(b, new THREE.Quaternion());
    }
  }

  bone(name) { return this.map[name]; }
  has(name) { return !!this.map[name]; }
  restOf(name) { return this.restPos.get(this.map[name]); }

  // Length between two canonical joints in rest.
  segLen(a, b) { return this.restOf(a).distanceTo(this.restOf(b)); }

  // Compute world (character-space) deltas from local deltas.
  // pose.q: { name: Quaternion (local delta in rest char-space axes) }
  // Returns Map(bone -> world delta quaternion) including alignment.
  worldDeltas(pose, out = new Map()) {
    for (const b of this.bones) {
      const parent = b.parent && b.parent.isBone ? b.parent : null;
      const pw = parent ? out.get(parent) : null;
      const name = this.names.get(b);
      const local = name && pose.q[name];
      const dq = out.get(b) || new THREE.Quaternion();
      if (pw) dq.copy(pw); else dq.identity();
      if (local) dq.multiply(local);
      out.set(b, dq);
    }
    return out;
  }

  // Recompute deltas under `bone` after it was changed (keeps children's local deltas).
  refreshSubtree(bone, deltas, pose) {
    bone.traverse((c) => {
      if (c === bone || !c.isBone) return;
      const name = this.names.get(c);
      const dq = deltas.get(c);
      dq.copy(deltas.get(c.parent));
      const local = name && pose.q[name];
      if (local) dq.multiply(local);
    });
  }

  // Character-space joint positions for a set of world deltas.
  jointPositions(deltas, rootOffset, out = new Map()) {
    for (const b of this.bones) {
      const parent = b.parent && b.parent.isBone ? b.parent : null;
      const p = out.get(b) || new THREE.Vector3();
      if (!parent) p.copy(this.restPos.get(b)).add(rootOffset);
      else {
        _v.copy(this.restPos.get(b)).sub(this.restPos.get(parent));
        _q.copy(deltas.get(parent)).multiply(this.align.get(parent));
        p.copy(_v.applyQuaternion(_q)).add(out.get(parent));
      }
      out.set(b, p);
    }
    return out;
  }

  // Write deltas to the actual bones.
  apply(deltas, rootOffset) {
    const desired = this._desired || (this._desired = new Map());
    for (const b of this.bones) {
      const d = desired.get(b) || new THREE.Quaternion();
      d.copy(deltas.get(b)).multiply(this.align.get(b)).multiply(this.restWorldQ.get(b));
      desired.set(b, d);
      const parent = b.parent && b.parent.isBone ? b.parent : null;
      if (parent) {
        _q2.copy(desired.get(parent)).invert();
        b.quaternion.copy(_q2).multiply(d);
      } else {
        // root bone: parent is a non-bone node (armature); convert from char space
        const pr = this.parentRestQ || (this.parentRestQ = this._parentCharQ(b));
        _q2.copy(pr).invert();
        b.quaternion.copy(_q2).multiply(d);
        // position
        _v.copy(this.restPos.get(b)).add(rootOffset);
        this._charToParent(b, _v);
        b.position.copy(_v);
      }
    }
  }

  _parentCharQ(b) {
    this.root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    _m.multiplyMatrices(rootInv, b.parent.matrixWorld);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    _m.decompose(p, q, s);
    this._parentCharM = _m.clone();
    this._parentCharMInv = _m.clone().invert();
    return q;
  }
  _charToParent(b, v) {
    if (!this._parentCharMInv) this._parentCharQ(b);
    v.applyMatrix4(this._parentCharMInv);
  }

  // Character-space position of a bone right now (after apply + updateMatrixWorld).
  currentPos(name, out = new THREE.Vector3()) {
    const b = this.map[name];
    b.getWorldPosition(out);
    return this.root.worldToLocal(out);
  }
}

// Bone-name normalisation for imported rigs. Returns canonical name or null.
const ALIASES = {
  // Unreal / MPFB "game_engine" / many marketplace rigs
  pelvis: 'Hips', spine_01: 'Spine', spine_02: 'Spine1', spine_03: 'Spine2', spine_04: 'Spine2', neck_01: 'Neck', head: 'Head',
  clavicle_l: 'LeftShoulder', upperarm_l: 'LeftArm', lowerarm_l: 'LeftForeArm', hand_l: 'LeftHand',
  clavicle_r: 'RightShoulder', upperarm_r: 'RightArm', lowerarm_r: 'RightForeArm', hand_r: 'RightHand',
  thigh_l: 'LeftUpLeg', calf_l: 'LeftLeg', foot_l: 'LeftFoot', ball_l: 'LeftToeBase',
  thigh_r: 'RightUpLeg', calf_r: 'RightLeg', foot_r: 'RightFoot', ball_r: 'RightToeBase',
  // MakeHuman default rig
  spine05: 'Spine', spine04: 'Spine', spine03: 'Spine1', spine02: 'Spine2', spine01: 'Spine2', neck01: 'Neck',
  'shoulder01.l': 'LeftShoulder', 'upperarm01.l': 'LeftArm', 'lowerarm01.l': 'LeftForeArm', 'wrist.l': 'LeftHand',
  'shoulder01.r': 'RightShoulder', 'upperarm01.r': 'RightArm', 'lowerarm01.r': 'RightForeArm', 'wrist.r': 'RightHand',
  'upperleg01.l': 'LeftUpLeg', 'lowerleg01.l': 'LeftLeg', 'foot.l': 'LeftFoot', 'toe1-1.l': 'LeftToeBase',
  'upperleg01.r': 'RightUpLeg', 'lowerleg01.r': 'RightLeg', 'foot.r': 'RightFoot', 'toe1-1.r': 'RightToeBase',
  // VRM humanoid
  hips: 'Hips', spine: 'Spine', chest: 'Spine1', upperchest: 'Spine2', neck: 'Neck',
  leftshoulder: 'LeftShoulder', leftupperarm: 'LeftArm', leftlowerarm: 'LeftForeArm', lefthand: 'LeftHand',
  rightshoulder: 'RightShoulder', rightupperarm: 'RightArm', rightlowerarm: 'RightForeArm', righthand: 'RightHand',
  leftupperleg: 'LeftUpLeg', leftlowerleg: 'LeftLeg', leftfoot: 'LeftFoot', lefttoes: 'LeftToeBase',
  rightupperleg: 'RightUpLeg', rightlowerleg: 'RightLeg', rightfoot: 'RightFoot', righttoes: 'RightToeBase',
};
const FING = { thumb: 'Thumb', index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Pinky', little: 'Pinky' };

export function canonicalName(raw) {
  let n = raw.replace(/^mixamorig[0-9]*[:_]?/i, '').replace(/^(Armature|Root|J_Bip_C_|DEF-|ORG-)[_:.]?/i, '');
  if (CANON.includes(n)) return n;
  const low = n.toLowerCase();
  if (ALIASES[low]) return ALIASES[low];
  // UE fingers: index_01_l
  let m = low.match(/^(thumb|index|middle|ring|pinky)_0?([1-3])_(l|r)$/);
  if (m) return (m[3] === 'l' ? 'Left' : 'Right') + 'Hand' + FING[m[1]] + m[2];
  // VRM fingers: leftIndexProximal
  m = low.match(/^(left|right)(thumb|index|middle|ring|little)(metacarpal|proximal|intermediate|distal)$/);
  if (m) {
    const seg = { metacarpal: 1, proximal: m[2] === 'thumb' ? 2 : 1, intermediate: 2, distal: 3 }[m[3]];
    return (m[1] === 'left' ? 'Left' : 'Right') + 'Hand' + FING[m[2]] + seg;
  }
  return null;
}
