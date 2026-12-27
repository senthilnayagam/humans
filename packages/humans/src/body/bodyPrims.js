// Anatomical layout of SDF primitives on top of the skeleton.
import { sph, ell, rc, lid, basisAlong, OP_SUB } from './sdf.js';
import { lerp } from './params.js';
import { vec, FINGERS } from './skeleton.js';
const { add, sub, mul, norm, len } = vec;

export function buildPrims(skel, footwear = false) {
  const P = skel.P, H = P.H, h = P.headH, J = (n) => skel.byName[n].pos;
  const prims = [];
  const push = (p) => (prims.push(p), p);
  const fat = P.fat, fatW = P.fatW, mus = P.mus, fem = P.female, kid = 1 - P.grow;
  const kT = H * 0.028; // torso blend

  // ---------------- Torso ----------------
  push(ell([0, P.hipY + 0.014 * H, -0.006 * H], [P.pelvisHalfW * 0.94, 0.074 * H, P.pelvisHalfD], null, 'Hips', kT));
  const gl = lerp(1.0, 1.14, fem * P.mature) * lerp(0.9, 1.2, fat);
  for (const s of [1, -1]) {
    push(ell([s * P.hipX * 0.92, P.hipY - 0.008 * H, -0.034 * H - 0.006 * H * gl], [0.048 * H * gl, 0.055 * H * gl, 0.040 * H * gl], null, s > 0 ? 'LeftGlute' : 'RightGlute', kT));
    // outer hip / trochanter fat pad
    push(ell([s * (P.pelvisHalfW * 0.74), P.hipY - 0.02 * H, -0.006 * H], [0.028 * H * lerp(0.9, 1.15, fem * P.mature) * fatW, 0.058 * H, 0.042 * H * fatW], null, s > 0 ? 'LeftUpLeg' : 'RightUpLeg', kT));
    // love handles
    if (fat > 0.25) push(ell([s * P.waistHalfW * 0.72, P.hipY + 0.062 * H, -0.006 * H], [0.038 * H * fat, 0.045 * H, 0.045 * H * fatW], null, 'Spine', kT));
  }
  push(ell([0, P.waistY - 0.012 * H, -0.002 * H], [P.waistHalfW, 0.095 * H, P.waistHalfD], null, 'Spine', kT));
  const bel = lerp(0.55, 1.3, Math.min(1, fat * 0.7 + P.belly * 0.6)) * lerp(1, 1.15, kid);
  push(ell([0, P.hipY + 0.066 * H, P.waistHalfD * 0.25 + 0.006 * H * bel], [0.068 * H * lerp(1, 1.1, fat), 0.062 * H, 0.042 * H * bel], null, 'Belly', kT));
  push(ell([0, P.shoulderY - 0.112 * H, -0.010 * H], [P.chestHalfW * 0.93, 0.105 * H, P.chestHalfD * 0.95], null, 'Spine1', kT));
  push(ell([0, P.shoulderY - 0.040 * H, -0.010 * H], [P.chestHalfW * 1.0, 0.075 * H, P.chestHalfD * 0.9], null, 'Spine2', kT));
  push(ell([0, P.shoulderY - 0.02 * H, P.chestHalfD * 0.25], [P.chestHalfW * 0.62, 0.042 * H, P.chestHalfD * 0.55], null, 'Spine2', kT));
  for (const s of [1, -1]) {
    // scapula / upper back
    push(ell([s * 0.048 * H, P.shoulderY - 0.06 * H, -P.chestHalfD * 0.62], [0.046 * H, 0.062 * H, 0.026 * H], null, 'Spine2', kT));
    // pectorals (mostly male, scaled by muscle)
    const pm = lerp(0.5, 1.15, mus) * lerp(0.7, 1, P.male) * lerp(0.2, 1, P.mature);
    if (pm > 0.3) push(ell([s * 0.046 * H, P.shoulderY - 0.05 * H, P.chestHalfD * 0.5], [0.06 * H, 0.032 * H * lerp(0.8, 1, pm), 0.013 * H * pm], basisAlong([s * 0.25, 1, 0], [0, 0, 1]), 'Spine2', kT * 1.4));
    // lats (V-taper)
    push(ell([s * P.chestHalfW * 0.74, P.shoulderY - 0.10 * H, -0.022 * H], [0.03 * H * lerp(0.7, 1.25, mus * P.male) * lerp(0.6, 1, P.mature), 0.075 * H, 0.048 * H], null, 'Spine1', kT));
    if (P.breast > 0.02) {
      const br = 0.017 * H + P.breast * 0.024 * H * lerp(0.9, 1.15, fat);
      const sag = P.breast * 0.014 * H;
      push(ell([s * 0.049 * H, P.shoulderY - 0.108 * H - sag, P.chestHalfD * 0.58 + br * 0.3], [br * 1.08, br * 0.98, br * 0.78], basisAlong([s * 0.2, 1, 0.15], [s * 0.25, 0, 1]), s > 0 ? 'LeftBreast' : 'RightBreast', 0.034 * H));
    }
  }

  // ---------------- Neck & shoulders ----------------
  push(rc([0, P.neckBaseY - 0.02 * H, -0.014 * H], [0, P.headJointY + 0.01 * h, -0.006 * H], P.neckR * 1.08, P.neckR, 'Neck', 0.02 * H));
  for (const s of [1, -1]) {
    const S = s > 0 ? 'Left' : 'Right';
    const acrom = [s * (P.shoulderX * 0.97), P.shoulderY + 0.014 * H, -0.012 * H];
    // trapezius
    push(rc([0, P.neckBaseY + 0.018 * H, -0.03 * H], acrom, 0.024 * H * lerp(0.9, 1.15, mus), 0.016 * H, S + 'Shoulder', 0.022 * H));
    // clavicle
    push(rc([s * 0.014 * H, P.neckBaseY - 0.006 * H, 0.022 * H], [s * P.shoulderX * 0.88, P.shoulderY + 0.010 * H, 0.002 * H], 0.0075 * H, 0.0075 * H, S + 'Shoulder', 0.022 * H));
    // deltoid cap
    const f = skel.frames[S + 'Arm'];
    const sh = J(S + 'Arm');
    const dc = add(add(sh, mul(f.d, P.upperArm * 0.16)), [s * 0.006 * H, 0.004 * H, 0]);
    push(ell(dc, [P.upperArmR * 1.12 * lerp(0.95, 1.15, mus), 0.062 * H, P.upperArmR * 1.1 * lerp(0.95, 1.12, mus)], basisAlong(f.d), S + 'Arm', 0.024 * H));
  }

  // ---------------- Head ----------------
  const cy = P.chinY;
  const ex = 0.105 * h, ey = cy + 0.505 * h, ez = 0.335 * h;
  push(ell([0, cy + 0.62 * h, -0.05 * h], [0.335 * h, 0.39 * h, 0.425 * h], null, 'Head', 0.04 * h));
  push(ell([0, cy + 0.38 * h, 0.11 * h], [0.26 * h * lerp(1, 0.94, fem), 0.36 * h, 0.30 * h], null, 'Head', 0.06 * h));
  push(ell([0, cy + 0.085 * h, 0.255 * h], [0.115 * h * lerp(1.1, 0.9, fem), 0.085 * h, 0.09 * h], null, 'Head', 0.06 * h)); // chin
  for (const s of [1, -1]) {
    push(ell([s * 0.205 * h, cy + 0.25 * h, 0.03 * h], [0.06 * h * lerp(1.12, 0.9, fem), 0.10 * h, 0.10 * h], null, 'Head', 0.07 * h)); // jaw angle
    push(ell([s * 0.19 * h, cy + 0.455 * h, 0.255 * h], [0.085 * h, 0.06 * h, 0.07 * h], null, 'Head', 0.05 * h)); // cheekbone
    push(ell([s * 0.14 * h, cy + 0.31 * h, 0.26 * h], [0.075 * h, 0.08 * h, 0.065 * h * lerp(1, 1.25, kid)], null, 'Head', 0.06 * h)); // cheek
    // ear
    push(ell([s * 0.325 * h, cy + 0.455 * h, -0.02 * h], [0.03 * h, 0.125 * h, 0.07 * h], basisAlong([0, 1, -0.25], [s, 0, 0.35]), 'Head', 0.02 * h));
  }
  push(ell([0, cy + 0.565 * h, 0.355 * h], [0.215 * h, 0.042 * h, 0.06 * h], null, 'Head', 0.04 * h)); // brow ridge
  // nose
  push(rc([0, cy + 0.50 * h, 0.385 * h], [0, cy + 0.33 * h, 0.475 * h], 0.022 * h, 0.036 * h * lerp(1, 0.9, fem), 'Head', 0.03 * h));
  for (const s of [1, -1]) push(ell([s * 0.042 * h, cy + 0.315 * h, 0.425 * h], [0.032 * h, 0.026 * h, 0.03 * h], null, 'Head', 0.02 * h));
  // lips
  push(ell([0, cy + 0.205 * h, 0.405 * h], [0.092 * h, 0.026 * h, 0.04 * h], null, 'Head', 0.02 * h));
  push(ell([0, cy + 0.165 * h, 0.398 * h], [0.082 * h, 0.03 * h, 0.04 * h], null, 'Head', 0.02 * h));
  push(ell([0, cy + 0.186 * h, 0.445 * h], [0.08 * h, 0.009 * h, 0.04 * h], null, 'Head', 0.012 * h, OP_SUB)); // mouth line (kept wider than a voxel)
  // eye sockets, then lids
  const eyeR = 0.052 * h;
  for (const s of [1, -1]) {
    push(sph([s * ex, ey + 0.004 * h, ez + 0.01 * h], 0.072 * h, 'Head', 0.03 * h, OP_SUB));
    const lb = basisAlong([0, 1, 0], [s * 0.15, 0, 1]);
    push(lid([s * ex, ey, ez], eyeR + 0.007 * h, [s * ex, ey + 0.002 * h, ez + 0.06 * h], [0.07 * h, 0.022 * h, 0.07 * h], lb, 'Head', 0.008 * h));
  }

  // ---------------- Arms & hands ----------------
  for (const s of [1, -1]) {
    const S = s > 0 ? 'Left' : 'Right';
    const sh = J(S + 'Arm'), el = J(S + 'ForeArm'), wr = J(S + 'Hand');
    const fa = skel.frames[S + 'Arm'], ff = skel.frames[S + 'ForeArm'];
    push(rc(sh, el, P.upperArmR * 1.05, P.elbowR, S + 'Arm', 0.018 * H));
    const bAlong = basisAlong(fa.d);
    // biceps (front = +Z-ish), triceps (back)
    push(ell(add(add(sh, mul(fa.d, P.upperArm * 0.55)), [0, 0, P.upperArmR * 0.35]), [P.upperArmR * 0.75, P.upperArm * 0.28, P.upperArmR * 0.7 * lerp(0.9, 1.25, mus)], bAlong, S + 'Arm', 0.016 * H));
    push(ell(add(add(sh, mul(fa.d, P.upperArm * 0.42)), [0, 0, -P.upperArmR * 0.35]), [P.upperArmR * 0.8, P.upperArm * 0.3, P.upperArmR * 0.72], bAlong, S + 'Arm', 0.016 * H));
    push(rc(el, wr, P.foreArmR, P.wristR * 1.05, S + 'ForeArm', 0.016 * H));
    // forearm muscle belly near the elbow, toward the thumb side
    push(ell(add(add(el, mul(ff.d, P.foreArm * 0.28)), mul(ff.w, P.foreArmR * 0.25)), [P.foreArmR * 0.85, P.foreArm * 0.3, P.foreArmR * 0.8], basisAlong(ff.d, ff.w), S + 'ForeArm', 0.016 * H));
    push(sph(add(el, mul(ff.n, -P.elbowR * 0.25)), P.elbowR * 0.75, S + 'ForeArm', 0.012 * H)); // olecranon

    // hand
    const fh = skel.frames[S + 'Hand'], L = P.hand;
    const palmC = add(add(wr, mul(fh.d, L * 0.24)), mul(fh.w, L * 0.02));
    push(ell(palmC, [L * 0.205, L * 0.25, L * 0.062], [fh.w, fh.d, fh.n], S + 'Hand', 0.012 * H));
    push(ell(add(add(wr, mul(fh.d, L * 0.13)), add(mul(fh.w, L * 0.13), mul(fh.n, L * 0.035))), [L * 0.07, L * 0.12, L * 0.05], basisAlong(fh.d, fh.n), S + 'Hand', 0.01 * H)); // thenar
    const fr = { Thumb: 0.052, Index: 0.046, Middle: 0.047, Ring: 0.044, Pinky: 0.038 };
    for (const F of FINGERS) {
      for (let j = 1; j <= 3; j++) {
        const a = J(S + 'Hand' + F + j), b = J(S + 'Hand' + F + (j + 1));
        const r0 = L * fr[F] * Math.pow(0.88, j - 1), r1 = r0 * 0.88;
        push(rc(a, b, r0, r1 * (j === 3 ? 0.92 : 1), S + 'Hand' + F + j, (j === 1 ? 0.012 : 0.004) * H));
      }
    }
  }

  // ---------------- Legs & feet ----------------
  for (const s of [1, -1]) {
    const S = s > 0 ? 'Left' : 'Right';
    const hp = J(S + 'UpLeg'), kn = J(S + 'Leg'), an = J(S + 'Foot');
    const dT = norm(sub(kn, hp)), dS = norm(sub(an, kn));
    const thighL = len(sub(kn, hp)), shinL = len(sub(an, kn));
    push(rc(hp, kn, P.thighR, P.kneeR * 0.98, S + 'UpLeg', 0.03 * H));
    const bT = basisAlong(dT);
    push(ell(add(add(hp, mul(dT, thighL * 0.48)), [s * -0.004 * H, 0, P.thighR * 0.32]), [P.thighR * 0.8, thighL * 0.42, P.thighR * 0.72 * lerp(0.95, 1.15, mus)], bT, S + 'UpLeg', 0.03 * H)); // quads
    push(ell(add(add(hp, mul(dT, thighL * 0.22)), [s * -P.thighR * 0.42, 0, -0.004 * H]), [P.thighR * 0.72, thighL * 0.28, P.thighR * 0.8], bT, S + 'UpLeg', 0.024 * H)); // adductors
    push(sph(add(kn, [0, 0.006 * H, P.kneeR * 0.45]), P.kneeR * 0.5, S + 'Leg', 0.02 * H)); // patella
    push(rc(kn, an, P.kneeR * 0.88, P.ankleR, S + 'Leg', 0.024 * H));
    push(ell(add(add(kn, mul(dS, shinL * 0.30)), [s * -0.003 * H, 0, -P.calfR * 0.38]), [P.calfR * 0.84, shinL * 0.3, P.calfR * 0.8], basisAlong(dS), S + 'Leg', 0.03 * H)); // calf
    for (const m of [1, -1]) push(sph(add(an, [m * P.ankleR * 0.85, -0.004 * H, -0.002 * H]), P.ankleR * 0.42, S + 'Foot', 0.006 * H)); // malleoli

    const fwd = skel.frames[S + 'Foot'].fwd, fl = P.footL;
    const heelR = 0.0205 * H;
    const heel = [an[0] - fwd[0] * fl * 0.17, heelR * 1.02, an[2] - fwd[2] * fl * 0.17];
    push(sph(heel, heelR, S + 'Foot', 0.01 * H));
    const ball = J(S + 'ToeBase'), toe = J(S + 'Toe_End');
    // Continuous forefoot volume beneath the fitted sneaker shell.
    if (footwear) push(ell([ball[0], 0.017 * H, ball[2]], [fl * 0.178, 0.017 * H, fl * 0.241], [[fwd[2], 0, -fwd[0]], [0, 1, 0], fwd], S + 'Foot', 0.012 * H));
    const midC = [(heel[0] + ball[0]) / 2, 0.026 * H, (heel[2] + ball[2]) / 2];
    const fB = [[fwd[2], 0, -fwd[0]], [0, 1, 0], fwd];
    push(ell(midC, [fl * 0.165, 0.026 * H, fl * 0.36], fB, S + 'Foot', 0.016 * H));
    push(ell([an[0], 0.04 * H, an[2] + fwd[2] * fl * 0.05], [P.ankleR * 1.35, 0.03 * H, fl * 0.2], fB, S + 'Foot', 0.016 * H)); // instep
    push(ell([(ball[0] + toe[0]) / 2, 0.0125 * H, (ball[2] + toe[2]) / 2 - fwd[2] * fl * 0.02], [fl * 0.175, 0.0125 * H, fl * 0.15], fB, S + 'ToeBase', 0.01 * H));
  }
  return prims;
}

// Simplified capsules per bone, used for cloth collision, ragdoll shapes and
// kinematic proxies. Endpoints are in bind (rest) space.
export function buildColliders(skel) {
  const P = skel.P, H = P.H, J = (n) => skel.byName[n].pos;
  const C = [];
  const cap = (bone, a, b, r) => C.push({ bone, a, b, r });
  cap('Hips', [P.hipX * 1.0, P.hipY + 0.01 * H, -0.01 * H], [-P.hipX * 1.0, P.hipY + 0.01 * H, -0.01 * H], Math.min(P.pelvisHalfD, P.pelvisHalfW * 0.8));
  cap('Spine', [0, P.waistY - 0.03 * H, 0], [0, P.waistY + 0.03 * H, 0], (P.waistHalfW + P.waistHalfD) * 0.5);
  cap('Spine2', [P.chestHalfW * 0.35, P.shoulderY - 0.09 * H, -0.006 * H], [-P.chestHalfW * 0.35, P.shoulderY - 0.09 * H, -0.006 * H], P.chestHalfD * 0.92);
  cap('Head', [0, P.chinY + 0.3 * P.headH, 0.03 * P.headH], [0, P.chinY + 0.65 * P.headH, -0.04 * P.headH], 0.36 * P.headH);
  cap('Neck', J('Neck'), J('Head'), P.neckR);
  for (const S of ['Left', 'Right']) {
    cap(S + 'Arm', J(S + 'Arm'), J(S + 'ForeArm'), P.upperArmR * 1.05);
    cap(S + 'ForeArm', J(S + 'ForeArm'), J(S + 'Hand'), (P.foreArmR + P.wristR) * 0.5);
    cap(S + 'Hand', J(S + 'Hand'), J(S + 'HandMiddle2'), P.hand * 0.1);
    cap(S + 'UpLeg', J(S + 'UpLeg'), J(S + 'Leg'), P.thighR * 1.05);
    cap(S + 'Leg', J(S + 'Leg'), J(S + 'Foot'), (P.calfR + P.ankleR) * 0.55 + 0.004 * H);
    const an = J(S + 'Foot'), toe = J(S + 'ToeBase');
    cap(S + 'Foot', [an[0], 0.03 * H, an[2] - 0.035 * H], [toe[0], 0.02 * H, toe[2]], 0.022 * H);
  }
  return C;
}
