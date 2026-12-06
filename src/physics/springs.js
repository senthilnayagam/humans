// Secondary motion: VRM-style spring bones on soft tissue (breasts, belly,
// glutes) and on hair chains. Simulated in world space so locomotion and
// ragdoll falls shake them; result applied as an extra world-delta rotation.
import * as THREE from 'three';

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _qg = new THREE.Quaternion(), _qgi = new THREE.Quaternion();

export class SpringSystem {
  constructor(rig, P) {
    this.rig = rig; this.springs = [];
    const H = P.H;
    const add = (name, tail, stiff, damp, grav, maxAng) => {
      const b = rig.bone(name); if (!b) return;
      this.springs.push({ b, tail: new THREE.Vector3(...tail), len: Math.hypot(...tail), stiff, damp, grav, maxAng, p: null, pp: null });
    };
    const soft = 0.6 + P.fat * 0.8;
    add('LeftBreast', [0, -0.01 * H, 0.06 * H], 0.10 / soft, 0.10, 0.6, 0.22);
    add('RightBreast', [0, -0.01 * H, 0.06 * H], 0.10 / soft, 0.10, 0.6, 0.22);
    add('Belly', [0, -0.005 * H, 0.06 * H], 0.16 / soft, 0.14, 0.4, 0.12 * soft);
    add('LeftGlute', [0, -0.02 * H, -0.05 * H], 0.18 / soft, 0.14, 0.4, 0.12);
    add('RightGlute', [0, -0.02 * H, -0.05 * H], 0.18 / soft, 0.14, 0.4, 0.12);
    this.enabled = true;
    this.strength = 1;
  }

  // Extra spring chains (e.g. ponytail bones) — list of {bone, tail(char space at rest), ...}
  addChain(bones, tails, opts = {}) {
    for (let i = 0; i < bones.length; i++) {
      const t = tails[i];
      this.springs.push({ b: bones[i], tail: t.clone(), len: t.length(), stiff: opts.stiff ?? 0.05, damp: opts.damp ?? 0.08, grav: opts.grav ?? 1.0, maxAng: opts.maxAng ?? 1.2, p: null, pp: null, chain: true });
    }
  }

  reset() { for (const s of this.springs) s.p = null; }

  // deltas/joints are character-space; group gives world transform.
  update(dt, deltas, joints, group) {
    if (!this.enabled || !this.springs.length) return;
    group.getWorldQuaternion(_qg); _qgi.copy(_qg).invert();
    const h = Math.min(dt, 1 / 30) * 60; // frame-rate normalisation
    const gvec = new THREE.Vector3(0, -9.8, 0).multiplyScalar((dt * dt) * 0.5);
    for (const s of this.springs) {
      const dq = deltas.get(s.b); if (!dq) continue;
      const parent = s.b.parent && s.b.parent.isBone ? s.b.parent : null;
      // head in world
      const head = joints.get(s.b).clone().applyMatrix4(group.matrixWorld);
      const T = _v.copy(s.tail).applyQuaternion(dq).applyQuaternion(_qg).add(head);
      if (!s.p) { s.p = T.clone(); s.pp = T.clone(); continue; }
      const vel = _w.copy(s.p).sub(s.pp).multiplyScalar(1 - s.damp * h);
      s.pp.copy(s.p);
      s.p.add(vel).addScaledVector(T.clone().sub(s.p), Math.min(1, s.stiff * h)).addScaledVector(gvec, s.grav);
      // length constraint
      const dir = s.p.clone().sub(head);
      const l = dir.length() || 1;
      s.p.copy(head).addScaledVector(dir, s.len / l);
      // rotation from animated tail to simulated tail
      const a = T.clone().sub(head).normalize(), b = s.p.clone().sub(head).normalize();
      _q.setFromUnitVectors(a, b);
      const ang = 2 * Math.acos(Math.min(1, Math.abs(_q.w)));
      if (ang > s.maxAng) { _q.slerp(new THREE.Quaternion(), 1 - s.maxAng / ang); s.p.copy(head).addScaledVector(a.applyQuaternion(_q), s.len); }
      if (this.strength !== 1) _q.slerp(new THREE.Quaternion(), 1 - this.strength);
      // to character space and apply
      const qc = _qgi.clone().multiply(_q).multiply(_qg);
      dq.premultiply(qc);
      if (s.chain) this.rig.refreshSubtreeKeep?.(s.b, deltas, qc);
    }
  }
}
