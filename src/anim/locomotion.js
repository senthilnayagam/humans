// Procedural idle / walk / run with planted feet (two-bone leg IK).
// Output is a pose in rest-relative character-space rotations (see rig.js).
import * as THREE from 'three';

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const qa = (axis, a, out = new THREE.Quaternion()) => out.setFromAxisAngle(axis, a);
const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;

function noise1(t, seed) { // cheap smooth 1D noise
  const i = Math.floor(t), f = t - i;
  const h = (n) => { const s = Math.sin((n + seed * 17.13) * 127.1) * 43758.5453; return s - Math.floor(s); };
  return lerp(h(i), h(i + 1), smooth(f)) * 2 - 1;
}

export class Locomotion {
  constructor(rig, P, seed = 1) {
    this.rig = rig; this.P = P; this.seed = seed;
    this.phase = 0; this.speed = 0; this.targetSpeed = 0; this.time = seed * 3.1;
    const H = P.H;
    const s = Math.sqrt(H / 1.7);
    this.walkSpeed = 1.25 * s; this.runSpeed = 3.0 * s;
    this.pose = { q: {}, root: new THREE.Vector3() };
    this.feet = { Left: { pos: new THREE.Vector3(), pitch: 0, toeFlat: false }, Right: { pos: new THREE.Vector3(), pitch: 0, toeFlat: false } };
    this.gesture = null;
    this._cache();
  }

  _cache() {
    const r = this.rig;
    this.rest = {};
    for (const n of ['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase']) this.rest[n] = r.restOf(n).clone();
    // elbow / finger hinge axes from rest directions
    this.axes = {};
    const dir = (a, b) => r.restOf(b).clone().sub(r.restOf(a)).applyQuaternion(r.align.get(r.bone(a))).normalize();
    for (const S of ['Left', 'Right']) {
      const df = r.has(S + 'Hand') ? dir(S + 'ForeArm', S + 'Hand') : new THREE.Vector3(S === 'Left' ? 0.7 : -0.7, -0.7, 0);
      const ua = r.has(S + 'ForeArm') ? dir(S + 'Arm', S + 'ForeArm') : df.clone();
      this.axes[S + 'Elbow'] = new THREE.Vector3().crossVectors(df, Z).normalize();
      this.axes[S + 'ArmDir'] = ua;
      // palm normal ~ medial-down
      const side = S === 'Left' ? 1 : -1;
      const n = new THREE.Vector3().crossVectors(df, Z).multiplyScalar(side).normalize();
      this.axes[S + 'Palm'] = n;
      for (const F of ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb']) {
        if (!r.has(S + 'Hand' + F + '2')) continue;
        const d = dir(S + 'Hand' + F + '1', S + 'Hand' + F + '2');
        this.axes[S + F] = new THREE.Vector3().crossVectors(d, n).normalize();
      }
    }
    const P = this.P;
    this.ankleY = this.rest.LeftFoot.y;
    this.footL = this.rest.LeftToeBase.distanceTo(this.rest.LeftFoot) / 0.52;
  }

  setState(name) {
    this.dance = name === 'dance';
    this.targetSpeed = { idle: 0, walk: this.walkSpeed, jog: (this.walkSpeed + this.runSpeed) / 2, run: this.runSpeed }[name] ?? 0;
  }

  // Advance and build the pose. Returns {pose, feet}.
  update(dt) {
    const P = this.P, H = P.H, q = this.pose.q;
    this.time += dt;
    const t = this.time;
    const acc = this.targetSpeed > this.speed ? 2.2 : 3.0;
    this.speed += clamp(this.targetSpeed - this.speed, -acc * dt, acc * dt);
    const v = this.speed;
    const moving = smooth(clamp(v / (this.walkSpeed * 0.5), 0, 1));
    const g = smooth(clamp((v - this.walkSpeed) / (this.runSpeed - this.walkSpeed), 0, 1)); // run blend
    const s = Math.sqrt(H / 1.7);
    const fWalk = (1 / (1.08 * s)) * (0.55 + 0.45 * clamp(v / this.walkSpeed, 0, 1));
    const fRun = 1 / (0.68 * s);
    const f = lerp(fWalk, fRun, g);
    const beta = lerp(0.62, 0.36, g);                // duty factor
    if (moving > 0.001) this.phase = (this.phase + f * dt) % 1;
    const ph = this.phase;
    const S = (v * beta) / f;                        // stride covered during stance

    for (const k in q) q[k].identity();
    const Q = (name) => (q[name] || (q[name] = new THREE.Quaternion()));
    const tmp = new THREE.Quaternion(), tmp2 = new THREE.Quaternion();

    // ---------- pelvis ----------
    const root = this.pose.root.set(0, 0, 0);
    const idleSway = Math.sin(t * 0.45) * 0.006 * H * (1 - moving);
    const bobA = lerp(0.010 * H, -0.022 * H, g) * moving;
    const bob = bobA * Math.cos(Math.PI * 4 * (ph - beta / 2));
    root.y = -lerp(0.006 * H, 0.036 * H, g) * moving - 0.004 * H * (1 - moving) + bob + Math.sin(t * 1.6) * 0.0012 * H;
    root.x = idleSway + 0.008 * H * Math.cos(2 * Math.PI * (ph - beta / 2)) * moving * (1 - g * 0.6);
    const yaw = -lerp(0.07, 0.1, g) * Math.cos(2 * Math.PI * ph) * moving;
    const roll = lerp(0.045, 0.03, g) * Math.cos(2 * Math.PI * (ph - beta / 2)) * moving + Math.sin(t * 0.45) * 0.03 * (1 - moving);
    Q('Hips').copy(qa(Y, yaw, tmp)).multiply(qa(Z, roll, tmp2));

    // ---------- spine & head ----------
    const lean = lerp(0.02, 0.16, g) * moving;
    const breath = Math.sin(t * 1.6) * 0.012;
    Q('Spine').copy(qa(X, lean * 0.5 + breath * 0.3, tmp)).multiply(qa(Z, -roll * 0.6, tmp2));
    Q('Spine1').copy(qa(Y, -yaw * 0.6, tmp)).multiply(qa(X, lean * 0.3 - breath, tmp2));
    Q('Spine2').copy(qa(Y, -yaw * 0.7, tmp)).multiply(qa(X, lean * 0.2 + breath * 0.5, tmp2)).multiply(qa(Z, -roll * 0.3, tmp));
    const look = (1 - moving * 0.7);
    const hy = noise1(t * 0.25, this.seed) * 0.45 * look + yaw * 0.3;
    const hp = noise1(t * 0.2 + 7, this.seed) * 0.12 * look - lean * 0.6;
    Q('Neck').copy(qa(Y, hy * 0.4, tmp)).multiply(qa(X, hp * 0.4, tmp2));
    Q('Head').copy(qa(Y, hy * 0.6, tmp)).multiply(qa(X, hp * 0.6, tmp2));
    // eyes follow head direction a bit
    for (const E of ['LeftEye', 'RightEye']) Q(E).copy(qa(Y, hy * 0.5, tmp)).multiply(qa(X, hp * 0.4, tmp2));

    // ---------- arms ----------
    const armAmp = lerp(0.32, 0.75, g) * moving;
    const sw = armAmp * Math.cos(2 * Math.PI * ph);
    for (const Sd of ['Left', 'Right']) {
      const side = Sd === 'Left' ? 1 : -1;
      // bring arms down from A-pose (~48°) to relaxed (~8–14° from vertical)
      const add = (0.68 - P.fat * 0.12 - P.mus * 0.06 - (1 - P.grow) * 0.05 - (this.armOut || 0)) + Math.sin(t * 0.7 + side) * 0.01;
      const swing = side > 0 ? -sw : sw; // arms swing opposite to the same-side leg
      Q(Sd + 'Shoulder').copy(qa(Z, -side * 0.03 * moving * Math.abs(swing), tmp));
      Q(Sd + 'Arm').copy(qa(X, -swing * 0.9 - lerp(0.03, 0.08, g) * moving, tmp)).multiply(qa(Z, -side * add, tmp2));
      const elbow = lerp(0.18, 1.25, g * moving) + Math.max(0, swing) * lerp(0.35, 0.3, g) + 0.04 * Math.sin(t * 0.9 + side);
      Q(Sd + 'ForeArm').copy(qa(this.axes[Sd + 'Elbow'], elbow, tmp));
      Q(Sd + 'Hand').copy(qa(this.axes[Sd + 'Elbow'], 0.12 + 0.1 * g, tmp));
      // relaxed finger curl (fist-ish when running)
      const curl = lerp(0.22, 0.75, g * moving);
      for (const F of ['Index', 'Middle', 'Ring', 'Pinky']) {
        const ax = this.axes[Sd + F]; if (!ax) continue;
        const extra = { Index: -0.05, Middle: 0, Ring: 0.05, Pinky: 0.1 }[F];
        for (let j = 1; j <= 3; j++) Q(Sd + 'Hand' + F + j).copy(qa(ax, (curl + extra) * (j === 1 ? 0.8 : 1.1), tmp));
      }
      const tax = this.axes[Sd + 'Thumb'];
      if (tax) for (let j = 2; j <= 3; j++) Q(Sd + 'HandThumb' + j).copy(qa(tax, curl * 0.6, tmp));
    }

    // ---------- feet (IK targets) ----------
    const heelAng = lerp(0.22, 0.08, g), toeAng = lerp(0.55, 0.85, g);
    const liftH = lerp(0.045, 0.14, g) * H / 1.7 + 0.02 * H * g;
    for (const Sd of ['Left', 'Right']) {
      const side = Sd === 'Left' ? 1 : -1;
      const ft = this.feet[Sd];
      const A0 = this.rest[Sd + 'Foot'];
      const ball = this.rest[Sd + 'ToeBase'];
      const narrow = 0.01 * H * moving + 0.006 * H * g;
      const baseX = A0.x - side * narrow;
      const heelOff = new THREE.Vector3(0, -A0.y, -0.17 * this.footL);            // ankle -> heel contact
      const ballOff = new THREE.Vector3(ball.x - A0.x, -A0.y, ball.z - A0.z);     // ankle -> ball contact
      const psi = (ph + (Sd === 'Left' ? 0 : 0.5)) % 1;
      let z, pitch, pivot = null, lift = 0;
      if (moving < 0.001) { z = 0; pitch = 0; }
      else if (psi < beta) {
        const u = psi / beta;
        z = S * (0.5 - u);
        if (u < 0.12) { pitch = heelAng * (1 - u / 0.12); pivot = 'heel'; }
        else if (u > 0.62) { pitch = -toeAng * Math.pow((u - 0.62) / 0.38, 1.6); pivot = 'ball'; }
        else pitch = 0;
      } else {
        const w = (psi - beta) / (1 - beta);
        z = -S / 2 + S * (0.5 - 0.5 * Math.cos(Math.PI * w));
        pitch = lerp(-toeAng, heelAng, smooth(w));
        lift = liftH * Math.pow(Math.sin(Math.PI * w), 0.9);
        pivot = 'swing'; ft.sw = w;
      }
      ft.pitch = pitch * moving;
      const A = new THREE.Vector3(baseX, A0.y, A0.z + z * moving);
      const rot = new THREE.Quaternion().setFromAxisAngle(X, -ft.pitch);
      const around = (off) => { const p = A.clone().add(off); return p.add(off.clone().negate().applyQuaternion(rot)); };
      if (pivot === 'heel') A.copy(around(heelOff));
      else if (pivot === 'ball') A.copy(around(ballOff));
      else if (pivot === 'swing') {
        const a1 = around(ballOff), a2 = around(heelOff);
        A.copy(a1.lerp(a2, smooth(ft.sw)));
      }
      A.y += lift * moving;
      ft.pos.copy(A);
      ft.toeFlat = pivot === 'ball';
    }

    // optional gesture layer (wave)
    if (this.gesture === 'wave') {
      const w = Math.sin(t * 7) * 0.35;
      Q('RightArm').copy(qa(Z, 1.25, tmp)).multiply(qa(X, -0.3, tmp2));
      Q('RightForeArm').copy(qa(this.axes.RightElbow, 1.6 + w, tmp));
    }
    return { pose: this.pose, feet: this.feet };
  }
}

// ---------------------------------------------------------------------------
// Two-bone leg IK operating on world-delta quaternions.
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
function frameQ(dir, front, out) {
  const y = dir, z = _c.copy(front).addScaledVector(dir, -front.dot(dir)).normalize();
  const x = _b.crossVectors(y, z).normalize();
  _m1.makeBasis(x, y, z);
  return out.setFromRotationMatrix(_m1);
}

export function solveLegIK(rig, deltas, joints, Sd, target, pitch, toeFlat, pose) {
  const up = rig.bone(Sd + 'UpLeg'), lo = rig.bone(Sd + 'Leg'), ft = rig.bone(Sd + 'Foot'), toe = rig.bone(Sd + 'ToeBase');
  if (!up || !lo || !ft) return;
  const rp = (b) => rig.restPos.get(b);
  const hip = joints.get(up);
  const l1 = rp(lo).distanceTo(rp(up)), l2 = rp(ft).distanceTo(rp(lo));
  // rest directions (with alignment)
  const c1 = rp(lo).clone().sub(rp(up)).applyQuaternion(rig.align.get(up)).normalize();
  const c2 = rp(ft).clone().sub(rp(lo)).applyQuaternion(rig.align.get(lo)).normalize();
  const fwd = new THREE.Vector3(0, 0, 1);
  const hipsQ = deltas.get(rig.bone('Hips'));
  const pole = fwd.clone().applyQuaternion(hipsQ).add(new THREE.Vector3(Sd === 'Left' ? 0.08 : -0.08, 0, 0)).normalize();

  const toT = target.clone().sub(hip);
  let d = toT.length();
  const axis = toT.normalize();
  d = clamp(d, Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.9995);
  const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const a1 = Math.acos(cosA);
  const bend = pole.clone().addScaledVector(axis, -pole.dot(axis)).normalize();
  const u1 = axis.clone().multiplyScalar(Math.cos(a1)).addScaledVector(bend, Math.sin(a1));
  const knee = hip.clone().addScaledVector(u1, l1);
  const u2 = axis.clone().multiplyScalar(d).add(hip).sub(knee).normalize();
  const hinge = new THREE.Vector3().crossVectors(u1, bend).normalize();
  const front1 = new THREE.Vector3().crossVectors(hinge, u1);
  const front2 = new THREE.Vector3().crossVectors(hinge, u2);

  const qr = new THREE.Quaternion(), qt = new THREE.Quaternion();
  frameQ(c1, fwd, qr); frameQ(u1, front1, qt);
  deltas.get(up).copy(qt.multiply(qr.invert()));
  frameQ(c2, fwd, qr); frameQ(u2, front2, qt);
  deltas.get(lo).copy(qt.multiply(qr.invert()));
  // foot: flat to the ground with pitch about the lateral axis
  const fq = deltas.get(ft).setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pitch);
  if (toe) {
    const tq = deltas.get(toe);
    if (toeFlat) tq.identity(); else tq.copy(fq);
    rig.refreshSubtree(toe, deltas, pose);
  }
}
