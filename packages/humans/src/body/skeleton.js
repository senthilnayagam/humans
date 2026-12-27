// Builds the rest-pose joint layout with Mixamo bone names (so Mixamo / RPM / MPFB
// clips and GLBs map 1:1). Rest rotations are identity: every bone's local axes
// equal character space (X = character's left, Y up, Z forward).
import { lerp } from './params.js';

const V = (x = 0, y = 0, z = 0) => [x, y, z];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vec = { V, add, sub, mul, dot, len, norm, cross };

export const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

export function buildSkeleton(P) {
  const H = P.H, h = P.headH;
  const bones = [];
  const byName = {};
  const B = (name, parent, pos) => { const b = { name, parent, pos }; bones.push(b); byName[name] = b; return b; };

  // Spine (slight S-curve in z)
  B('Hips', null, V(0, P.hipsBoneY, -0.004 * H));
  B('Spine', 'Hips', V(0, P.hipsBoneY + P.torso * 0.14, -0.010 * H));
  B('Spine1', 'Spine', V(0, P.hipsBoneY + P.torso * 0.40, -0.012 * H));
  B('Spine2', 'Spine1', V(0, P.hipsBoneY + P.torso * 0.64, -0.010 * H));
  B('Neck', 'Spine2', V(0, P.neckBaseY + 0.004 * H, -0.012 * H));
  B('Head', 'Neck', V(0, P.headJointY, -0.004 * H));
  B('HeadTop_End', 'Head', V(0, P.top, -0.004 * H));
  const eyeY = P.chinY + h * 0.505;
  B('LeftEye', 'Head', V(h * 0.105, eyeY, h * 0.335));
  B('RightEye', 'Head', V(-h * 0.105, eyeY, h * 0.335));

  // Soft-tissue spring bones (secondary motion)
  B('Belly', 'Spine', V(0, P.hipY + H * 0.075, 0.0));
  if (P.breast > 0.02) {
    B('LeftBreast', 'Spine2', V(H * 0.048, P.shoulderY - H * 0.10, 0.01 * H));
    B('RightBreast', 'Spine2', V(-H * 0.048, P.shoulderY - H * 0.10, 0.01 * H));
  }
  B('LeftGlute', 'Hips', V(P.hipX * 0.85, P.hipY + 0.01 * H, -0.02 * H));
  B('RightGlute', 'Hips', V(-P.hipX * 0.85, P.hipY + 0.01 * H, -0.02 * H));

  const frames = {};
  for (const side of [1, -1]) {
    const S = side > 0 ? 'Left' : 'Right';
    // Arm
    const a = P.armAbduct;
    const sh = V(side * P.shoulderX, P.shoulderY, -0.008 * H);
    B(S + 'Shoulder', 'Spine2', V(side * H * 0.016, P.neckBaseY - 0.012 * H, -0.004 * H));
    B(S + 'Arm', S + 'Shoulder', sh);
    const d = norm(V(side * Math.sin(a), -Math.cos(a), 0.06));
    const elbow = add(sh, mul(d, P.upperArm));
    B(S + 'ForeArm', S + 'Arm', elbow);
    const bend = 10 * Math.PI / 180;
    const df = norm(add(mul(d, Math.cos(bend)), V(0, 0, Math.sin(bend))));
    const wrist = add(elbow, mul(df, P.foreArm));
    B(S + 'Hand', S + 'ForeArm', wrist);
    const n = mul(norm(cross(df, V(0, 0, 1))), side); // palm normal (medial)
    const w = mul(norm(cross(n, df)), side);          // thumb side (~ +Z)
    frames[S + 'Arm'] = { d, n, w };
    frames[S + 'ForeArm'] = { d: df, n, w };
    frames[S + 'Hand'] = { d: df, n, w };

    const L = P.hand, palm = L * 0.46, breadth = L * 0.44;
    const fdef = {
      Index: { k: 0.96, z: 0.36, spread: 7, lens: [0.205, 0.120, 0.095] },
      Middle: { k: 1.0, z: 0.12, spread: 1, lens: [0.225, 0.135, 0.100] },
      Ring: { k: 0.965, z: -0.12, spread: -5, lens: [0.205, 0.125, 0.095] },
      Pinky: { k: 0.89, z: -0.35, spread: -12, lens: [0.160, 0.095, 0.085] },
    };
    for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) {
      const F = fdef[f];
      let p = add(add(wrist, mul(df, palm * F.k)), mul(w, breadth * F.z));
      const sa = F.spread * Math.PI / 180;
      let dir = norm(add(mul(df, Math.cos(sa)), mul(w, Math.sin(sa))));
      B(S + 'Hand' + f + '1', S + 'Hand', p);
      for (let j = 0; j < 3; j++) {
        const curl = (8 + j * 6) * Math.PI / 180;
        dir = norm(add(mul(dir, Math.cos(curl)), mul(n, Math.sin(curl))));
        p = add(p, mul(dir, L * F.lens[j]));
        B(S + 'Hand' + f + (j + 2), S + 'Hand' + f + (j + 1), p);
      }
      frames[S + 'Hand' + f] = { d: dir, n, w };
    }
    // Thumb from the CMC joint near the wrist
    let tp = add(add(add(wrist, mul(df, palm * 0.16)), mul(w, breadth * 0.30)), mul(n, L * 0.035));
    let tdir = norm(add(add(mul(df, 0.62), mul(w, 0.62)), mul(n, 0.42)));
    B(S + 'HandThumb1', S + 'Hand', tp);
    const tl = [0.23, 0.17, 0.14];
    for (let j = 0; j < 3; j++) {
      const curl = (6 + j * 7) * Math.PI / 180;
      tdir = norm(add(mul(tdir, Math.cos(curl)), mul(n, Math.sin(curl))));
      tp = add(tp, mul(tdir, L * tl[j]));
      B(S + 'HandThumb' + (j + 2), S + 'HandThumb' + (j + 1), tp);
    }
    frames[S + 'HandThumb'] = { d: tdir, n, w };

    // Leg
    const hip = V(side * P.hipX, P.hipY, 0);
    const ankle = V(side * P.ankleX, P.ankleY, -0.004 * H);
    const kt = (P.hipY - P.kneeY) / (P.hipY - P.ankleY);
    const knee = add(add(mul(hip, 1 - kt), mul(ankle, kt)), V(0, 0, 0.006 * H));
    B(S + 'UpLeg', 'Hips', hip);
    B(S + 'Leg', S + 'UpLeg', knee);
    B(S + 'Foot', S + 'Leg', ankle);
    const toeOut = side * 7 * Math.PI / 180;
    const fwd = V(Math.sin(toeOut), 0, Math.cos(toeOut));
    const fl = P.footL;
    const ball = add(V(ankle[0], H * 0.012, ankle[2]), mul(fwd, fl * 0.50));
    const toe = add(V(ankle[0], H * 0.010, ankle[2]), mul(fwd, fl * 0.74));
    B(S + 'ToeBase', S + 'Foot', ball);
    B(S + 'Toe_End', S + 'ToeBase', toe);
    frames[S + 'Foot'] = { fwd };
  }

  return { bones, byName, frames, P };
}

// Bone chains used by procedural animation, IK, ragdoll and colliders.
export const LIMBS = {
  armL: ['LeftArm', 'LeftForeArm', 'LeftHand'],
  armR: ['RightArm', 'RightForeArm', 'RightHand'],
  legL: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'],
  legR: ['RightUpLeg', 'RightLeg', 'RightFoot'],
};
