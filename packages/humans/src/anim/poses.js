// Keyframe poses for previz: written as bone directions and angles that a person (or Claude)
// can author, then turned into rig deltas and blended over whatever the body is doing.
//
// Frame: character space, x = the character's LEFT, y = up, z = FORWARD (where it faces).
//   dir: [x, y, z]       the bone's direction from its joint to the next (arms, legs, hands, feet)
//   rot: [pitch, yaw, roll] degrees, relative to the parent (spine, neck, head): pitch > 0 bends
//        forward / looks down, yaw > 0 turns to the character's left, roll > 0 tilts to the left
//   root: { drop } hips lowered by this fraction of hip height (sit 0.45, kneel 0.35, squat 0.5)
//   hands: 'fist' | 'open' | 'point' | 'relaxed'   (per hand: handL / handR)
//   mask: 'full' | 'upper' (legs keep walking/idling) | 'lower'
import * as THREE from 'three';

export const POSES = {
  'hands on hips': { mask: 'upper', bones: { LeftArm: { dir: [0.75, -0.35, -0.1] }, LeftForeArm: { dir: [-0.55, -0.55, 0.25] }, RightArm: { dir: [-0.75, -0.35, -0.1] }, RightForeArm: { dir: [0.55, -0.55, 0.25] } }, handL: 'fist', handR: 'fist' },
  'arms crossed': { mask: 'upper', bones: { LeftArm: { dir: [0.35, -0.85, 0.3] }, LeftForeArm: { dir: [-0.9, 0.15, 0.25] }, RightArm: { dir: [-0.35, -0.85, 0.3] }, RightForeArm: { dir: [0.9, 0.25, 0.25] } } },
  'point forward': { mask: 'upper', bones: { RightArm: { dir: [-0.15, 0.15, 1] }, RightForeArm: { dir: [-0.1, 0.12, 1] }, RightHand: { dir: [-0.05, 0.1, 1] } }, handR: 'point' },
  'hands up': { mask: 'upper', bones: { LeftArm: { dir: [0.85, 0.5, 0] }, LeftForeArm: { dir: [0.05, 1, 0.05] }, RightArm: { dir: [-0.85, 0.5, 0] }, RightForeArm: { dir: [-0.05, 1, 0.05] } }, handL: 'open', handR: 'open' },
  cheer: { mask: 'upper', bones: { LeftArm: { dir: [0.5, 0.86, 0.1] }, LeftForeArm: { dir: [0.3, 0.95, 0.1] }, RightArm: { dir: [-0.5, 0.86, 0.1] }, RightForeArm: { dir: [-0.3, 0.95, 0.1] }, Head: { rot: [-15, 0, 0] } }, handL: 'fist', handR: 'fist' },
  namaste: { mask: 'upper', bones: { LeftArm: { dir: [0.35, -0.8, 0.45] }, LeftForeArm: { dir: [-0.6, 0.55, 0.55] }, RightArm: { dir: [-0.35, -0.8, 0.45] }, RightForeArm: { dir: [0.6, 0.55, 0.55] }, LeftHand: { dir: [-0.15, 0.95, 0.2] }, RightHand: { dir: [0.15, 0.95, 0.2] }, Head: { rot: [12, 0, 0] } }, handL: 'open', handR: 'open' },
  salute: { mask: 'upper', bones: { RightArm: { dir: [-0.9, 0.1, 0.4] }, RightForeArm: { dir: [0.55, 0.75, 0.2] }, RightHand: { dir: [0.75, 0.55, 0.2] } }, handR: 'open' },
  'phone call': { mask: 'upper', bones: { RightArm: { dir: [-0.35, -0.75, 0.55] }, RightForeArm: { dir: [0.15, 0.95, 0.1] }, Head: { rot: [0, 0, -10] } }, handR: 'fist' },
  thinking: { mask: 'upper', bones: { RightArm: { dir: [-0.25, -0.85, 0.45] }, RightForeArm: { dir: [0.2, 0.85, 0.45] }, LeftArm: { dir: [0.3, -0.85, 0.4] }, LeftForeArm: { dir: [-0.85, 0.1, 0.45] }, Head: { rot: [8, 10, 5] } }, handR: 'fist' },
  bow: { mask: 'upper', bones: { Spine: { rot: [20, 0, 0] }, Spine1: { rot: [15, 0, 0] }, Spine2: { rot: [10, 0, 0] }, Head: { rot: [10, 0, 0] } } },
  'look left': { mask: 'upper', bones: { Spine2: { rot: [0, 10, 0] }, Neck: { rot: [0, 25, 0] }, Head: { rot: [0, 25, 0] } } },
  'look right': { mask: 'upper', bones: { Spine2: { rot: [0, -10, 0] }, Neck: { rot: [0, -25, 0] }, Head: { rot: [0, -25, 0] } } },
  'look up': { mask: 'upper', bones: { Neck: { rot: [-15, 0, 0] }, Head: { rot: [-25, 0, 0] } } },
  'head down': { mask: 'upper', bones: { Spine2: { rot: [8, 0, 0] }, Neck: { rot: [15, 0, 0] }, Head: { rot: [25, 0, 0] } } },
  'sit on chair': { mask: 'full', root: { drop: 0.42, back: -0.18 }, bones: {
    LeftUpLeg: { dir: [0.08, -0.05, 1] }, RightUpLeg: { dir: [-0.08, -0.05, 1] }, LeftLeg: { dir: [0, -1, 0.05] }, RightLeg: { dir: [0, -1, 0.05] },
    LeftFoot: { dir: [0, -0.3, 1] }, RightFoot: { dir: [0, -0.3, 1] },
    LeftArm: { dir: [0.25, -0.95, 0.2] }, LeftForeArm: { dir: [0.05, -0.25, 1] }, RightArm: { dir: [-0.25, -0.95, 0.2] }, RightForeArm: { dir: [-0.05, -0.25, 1] } } },
  'sit on floor': { mask: 'full', root: { drop: 0.82, back: -0.2 }, bones: {
    LeftUpLeg: { dir: [0.45, 0.05, 0.9] }, RightUpLeg: { dir: [-0.45, 0.05, 0.9] }, LeftLeg: { dir: [-0.85, -0.25, 0.45] }, RightLeg: { dir: [0.85, -0.25, 0.45] },
    LeftFoot: { dir: [-0.7, 0, 0.7] }, RightFoot: { dir: [0.7, 0, 0.7] }, Spine: { rot: [8, 0, 0] },
    LeftArm: { dir: [0.3, -0.9, 0.3] }, LeftForeArm: { dir: [-0.1, -0.3, 0.95] }, RightArm: { dir: [-0.3, -0.9, 0.3] }, RightForeArm: { dir: [0.1, -0.3, 0.95] } } },
  kneel: { mask: 'full', root: { drop: 0.36 }, bones: {
    LeftUpLeg: { dir: [0.1, -0.05, 1] }, LeftLeg: { dir: [0, -1, 0] }, RightUpLeg: { dir: [-0.1, -1, 0.05] }, RightLeg: { dir: [0, 0, -1] }, RightFoot: { dir: [0, -0.7, -0.7] } } },
  squat: { mask: 'full', root: { drop: 0.5, back: -0.08 }, bones: {
    LeftUpLeg: { dir: [0.3, -0.15, 0.95] }, RightUpLeg: { dir: [-0.3, -0.15, 0.95] }, LeftLeg: { dir: [0.05, -0.95, -0.3] }, RightLeg: { dir: [-0.05, -0.95, -0.3] }, Spine: { rot: [25, 0, 0] },
    LeftArm: { dir: [0.2, -0.6, 0.8] }, RightArm: { dir: [-0.2, -0.6, 0.8] }, LeftForeArm: { dir: [-0.2, -0.4, 0.9] }, RightForeArm: { dir: [0.2, -0.4, 0.9] } } },
  'lie down': { mask: 'full', root: { drop: 0.85, lie: true }, bones: {} },
};

function childName(name) {
  for (const S of ['Left', 'Right']) {
    if (name === S + 'Arm') return S + 'ForeArm';
    if (name === S + 'ForeArm') return S + 'Hand';
    if (name === S + 'Hand') return S + 'HandMiddle1';
    if (name === S + 'UpLeg') return S + 'Leg';
    if (name === S + 'Leg') return S + 'Foot';
    if (name === S + 'Foot') return S + 'ToeBase';
  }
  return null;
}
const UPPER = /Spine|Neck|Head|Shoulder|Arm|Hand|Eye/;
const LOWER = /Hips|UpLeg|Leg|Foot|Toe/;
const _e = new THREE.Euler(), _q = new THREE.Quaternion();

// World deltas (Map bone -> quaternion) for a pose on this rig, filled from `base` for bones the
// pose does not set (so a pointing arm keeps the walking legs).
export function poseDeltas(rig, pose, base, out = new Map()) {
  const spec = pose.bones || {};
  for (const b of rig.bones) {
    const name = rig.names.get(b);
    const parent = b.parent && b.parent.isBone ? b.parent : null;
    const pd = parent ? out.get(parent) : null;
    const pb = parent ? base.get(parent) : null;
    let d = out.get(b); if (!d) { d = new THREE.Quaternion(); out.set(b, d); }
    const s = name && spec[name];
    if (s?.dir) {
      const c = childName(name);
      const rb = rig.restOf(name), rc = c && rig.has(c) ? rig.restOf(c) : null;
      if (rb && rc) {
        const canon = rc.clone().sub(rb).applyQuaternion(rig.align.get(b) || _q.identity()).normalize();
        d.setFromUnitVectors(canon, new THREE.Vector3(...s.dir).normalize());
        continue;
      }
    }
    if (s?.rot) {
      _e.set(THREE.MathUtils.degToRad(s.rot[0]), THREE.MathUtils.degToRad(s.rot[1]), THREE.MathUtils.degToRad(-s.rot[2]), 'YXZ');
      d.copy(pd || _q.identity()).multiply(new THREE.Quaternion().setFromEuler(_e));
      continue;
    }
    // not in the pose: keep base, carried along by the posed parent
    const bd = base.get(b) || _q.identity();
    if (pd && pb) d.copy(pd).multiply(pb.clone().invert()).multiply(bd); else d.copy(bd);
  }
  // hands
  for (const [S, shape] of [['Left', pose.handL], ['Right', pose.handR]]) if (shape && shape !== 'relaxed') handShape(rig, out, S, shape);
  return out;
}

function handShape(rig, out, S, shape) {
  const hand = rig.bone(S + 'Hand'); if (!hand) return;
  const hd = out.get(hand);
  for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
    const curl = shape === 'fist' ? (f === 'Thumb' ? 0.6 : 1.4) : shape === 'point' ? (f === 'Index' ? 0 : f === 'Thumb' ? 0.5 : 1.4) : shape === 'open' ? 0 : 0.3;
    let prev = hd;
    for (let k = 1; k <= 3; k++) {
      const b = rig.bone(`${S}Hand${f}${k}`); if (!b) continue;
      const d = out.get(b);
      // curl about the hand's side axis, in the hand's frame
      const axis = new THREE.Vector3(S === 'Left' ? 0 : 0, 0, S === 'Left' ? -1 : 1).applyQuaternion(hd);
      d.copy(new THREE.Quaternion().setFromAxisAngle(axis, curl * (k === 1 ? 0.6 : 0.8))).multiply(prev);
      prev = d;
    }
  }
}

// blend `pose` deltas into `deltas` by weight w, respecting the pose's mask
export function blendPose(rig, deltas, pdeltas, mask, w) {
  for (const b of rig.bones) {
    const name = rig.names.get(b) || '';
    if (mask === 'upper' && !UPPER.test(name)) continue;
    if (mask === 'lower' && !LOWER.test(name)) continue;
    const p = pdeltas.get(b), d = deltas.get(b);
    if (p && d) d.slerp(p, w);
  }
}
