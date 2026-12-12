// Hair that moves: a few spring chains hang from the scalp, and the free part of a MakeHuman hair
// mesh is skinned to them. Each frame the chains are simulated in world space (inertia, a pull back
// towards the styled shape, light gravity, collisions with the head, neck and shoulders) and turned
// into bone rotations, so the hair swings and settles as the character walks, turns and dances.
// Short styles (buzz, short, crop, side) stay rigid on the head.
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qh = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _s = new THREE.Vector3();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function makeHairDynamics(body, mesh) {
  const skel = body.skeleton, hi = body.mh.head, head = skel.bones[hi];
  if (!head) return null;
  const H = body.mh.height || 1.7, k = H / 1.7;
  const bindM = body.mh.bindMatrix || new THREE.Matrix4();
  const headBind = new THREE.Matrix4().copy(skel.boneInverses[hi]).invert();
  const headInv = skel.boneInverses[hi];
  const g = mesh.geometry, P = g.attributes.position, n = P.count;
  // bind-space positions (character space at the A-pose)
  const bp = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { _v.fromBufferAttribute(P, i).applyMatrix4(bindM); _v.toArray(bp, i * 3); }
  const hj = new THREE.Vector3().setFromMatrixPosition(headBind); // head joint (top of the neck)
  const yRoot = hj.y + 0.075 * k; // about ear-top height: below this the hair hangs free
  let minY = Infinity; for (let i = 0; i < n; i++) minY = Math.min(minY, bp[i * 3 + 1]);
  if (minY > yRoot - 0.08 * k) return null; // short hair: nothing hangs (much)
  // chains: angular sectors around the vertical axis through the head joint
  const NS = 12, SEG = 3, cx = hj.x, cz = hj.z;
  const ang = (x, z) => Math.atan2(x - cx, z - cz); // 0 = forward (+z)
  const secOf = (a) => ((a / (2 * Math.PI) + 0.5) * NS) % NS; // fractional sector
  const low = new Float32Array(NS).fill(Infinity), cnt = new Uint32Array(NS);
  for (let i = 0; i < n; i++) { const y = bp[i * 3 + 1]; if (y > yRoot) continue; const s = Math.floor(secOf(ang(bp[i * 3], bp[i * 3 + 2]))) % NS; cnt[s]++; low[s] = Math.min(low[s], y); }
  // radius of the hair per sector and height band (median-ish: mean of the band)
  const radAt = (s, y0, y1) => { let t = 0, c = 0; for (let i = 0; i < n; i++) { const y = bp[i * 3 + 1]; if (y < y0 || y > y1) continue; const x = bp[i * 3], z = bp[i * 3 + 2]; if (Math.floor(secOf(ang(x, z))) % NS !== s) continue; t += Math.hypot(x - cx, z - cz); c++; } return c ? t / c : null; };
  const chains = [];
  for (let s = 0; s < NS; s++) {
    if (cnt[s] < 6 || low[s] > yRoot - 0.04 * k) { chains.push(null); continue; }
    const a = ((s + 0.5) / NS - 0.5) * 2 * Math.PI, dx = Math.sin(a), dz = Math.cos(a);
    const pts = [];
    let lastR = radAt(s, yRoot - 0.03 * k, yRoot + 0.02 * k) || 0.09 * k;
    for (let j = 0; j <= SEG; j++) {
      const y = yRoot + (low[s] - yRoot) * (j / SEG) * 0.97;
      const r = radAt(s, y - 0.025 * k, y + 0.025 * k) ?? lastR; lastR = r;
      pts.push(new THREE.Vector3(cx + dx * r * 0.85, y, cz + dz * r * 0.85)); // a little inside the hair surface
    }
    chains.push({ s, pts });
  }
  if (!chains.some(Boolean)) return null;
  // bones: chain k of sector s; rest orientation = head's, so rest local offsets are head-frame vectors
  const bones = [], inverses = [];
  const toHead = (p) => p.clone().applyMatrix4(headInv); // bind space -> head local
  for (const c of chains) {
    if (!c) continue;
    c.local = c.pts.map(toHead); // head-local rest points (SEG + 1)
    c.bones = []; c.index = [];
    for (let j = 0; j < SEG; j++) {
      const b = new THREE.Bone(); b.name = `hair_${c.s}_${j}`;
      if (j === 0) b.position.copy(c.local[0]); else b.position.copy(c.local[j]).sub(c.local[j - 1]);
      (j === 0 ? head : c.bones[j - 1]).add(b);
      c.bones.push(b); c.index.push(skel.bones.length + bones.length);
      bones.push(b);
      inverses.push(new THREE.Matrix4().makeTranslation(c.local[j].x, c.local[j].y, c.local[j].z).premultiply(headBind).invert());
    }
    c.len = []; for (let j = 0; j < SEG; j++) c.len.push(c.pts[j + 1].distanceTo(c.pts[j]));
  }
  // skin the free hair to the chains (blend two neighbouring sectors, and along the chain)
  const SI = g.attributes.skinIndex, SW = g.attributes.skinWeight;
  const chainAt = (s) => chains[((s % NS) + NS) % NS];
  for (let i = 0; i < n; i++) {
    const x = bp[i * 3], y = bp[i * 3 + 1], z = bp[i * 3 + 2];
    const free = smooth(yRoot + 0.01 * k, yRoot - 0.035 * k, y);
    if (free <= 0) continue;
    const fs = secOf(ang(x, z)) - 0.5, s0 = Math.floor(fs), f = fs - s0;
    const W = new Map(); W.set(hi, 1 - free);
    for (const [c, ws] of [[chainAt(s0), 1 - f], [chainAt(s0 + 1), f]]) {
      if (!c || ws <= 0) { if (ws > 0) W.set(hi, (W.get(hi) || 0) + free * ws); continue; }
      const t = Math.min(0.999, Math.max(0, (yRoot - y) / (yRoot - c.pts[SEG].y))) * SEG, j = Math.floor(t), u = t - j;
      const wj = u < 0.5 ? 0.5 + u : 1, par = j === 0 ? hi : c.index[j - 1];
      W.set(c.index[j], (W.get(c.index[j]) || 0) + free * ws * wj);
      if (wj < 1) W.set(par, (W.get(par) || 0) + free * ws * (1 - wj));
    }
    const top = [...W].filter((e) => e[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4); let tot = 0; for (const e of top) tot += e[1];
    for (let j = 0; j < 4; j++) { SI.setComponent(i, j, top[j] ? top[j][0] : 0); SW.setComponent(i, j, top[j] ? top[j][1] / tot : 0); }
  }
  SI.needsUpdate = SW.needsUpdate = true;
  const skeleton = new THREE.Skeleton([...skel.bones, ...bones], [...skel.boneInverses, ...inverses]);
  mesh.bind(skeleton, mesh.bindMatrix);

  // colliders (bone, local offset in head space for the head sphere, radius)
  const byName = Object.fromEntries(skel.bones.map((b) => [b.name, b]));
  let rHead = Infinity; for (let i = 0; i < n; i++) { const y = bp[i * 3 + 1]; if (Math.abs(y - (yRoot + 0.02 * k)) < 0.015 * k) rHead = Math.min(rHead, Math.hypot(bp[i * 3] - cx, bp[i * 3 + 2] - cz)); }
  if (!Number.isFinite(rHead)) rHead = 0.085 * k;
  const headC = toHead(new THREE.Vector3(cx, yRoot - 0.01 * k, cz + 0.005 * k));
  const cols = [
    { b: head, off: headC, r: rHead * 0.92 },
    { b: byName.Neck, r: 0.05 * k }, { b: byName.Spine2, off: new THREE.Vector3(0, 0.06 * k, -0.02 * k), r: 0.1 * k, world: true },
    { b: byName.LeftShoulder, r: 0.055 * k }, { b: byName.RightShoulder, r: 0.055 * k },
    { b: byName.LeftArm, r: 0.055 * k }, { b: byName.RightArm, r: 0.055 * k },
  ].filter((c) => c.b);
  const live = chains.filter(Boolean);
  for (const c of live) { c.p = c.pts.map(() => new THREE.Vector3()); c.pp = c.pts.map(() => new THREE.Vector3()); c.rest = c.pts.map(() => new THREE.Vector3()); }
  let acc = 0, inited = false;
  const dyn = {
    bones, enabled: true, stiffness: 0.06, damping: 0.08, gravity: 3,
    reset() { inited = false; },
    dispose() { for (const b of bones) b.removeFromParent(); },
    update(dt) {
      if (!this.enabled || !(dt > 0)) return;
      head.updateWorldMatrix(true, false);
      const Mh = head.matrixWorld; Mh.decompose(_w, _qh, _s);
      for (const c of live) for (let j = 0; j <= SEG; j++) c.rest[j].copy(c.local[j]).applyMatrix4(Mh);
      const anchorJump = inited && live[0].p[0].distanceToSquared(live[0].rest[0]) > 0.25;
      if (!inited || anchorJump) { for (const c of live) for (let j = 0; j <= SEG; j++) { c.p[j].copy(c.rest[j]); c.pp[j].copy(c.rest[j]); } inited = true; acc = 0; }
      // collider centres this frame
      const cc = cols.map((c) => { const p = new THREE.Vector3(); if (c.b === head) p.copy(c.off).applyMatrix4(Mh); else { c.b.updateWorldMatrix(true, false); p.setFromMatrixPosition(c.b.matrixWorld); if (c.off) p.add(c.off); } return { p, r: c.r }; });
      acc = Math.min(acc + dt, 4 / 60);
      const h = 1 / 60, gy = -this.gravity * h * h;
      while (acc >= h) {
        acc -= h;
        for (const c of live) {
          c.p[0].copy(c.rest[0]); c.pp[0].copy(c.rest[0]);
          for (let j = 1; j <= SEG; j++) {
            const p = c.p[j], pp = c.pp[j];
            _v.copy(p).sub(pp).multiplyScalar(1 - this.damping);
            pp.copy(p);
            p.add(_v); p.y += gy;
            p.lerp(c.rest[j], this.stiffness * (1 + 0.6 * (SEG - j))); // roots hold their shape more than the tips
          }
          for (let it = 0; it < 2; it++) {
            for (let j = 1; j <= SEG; j++) { // keep segment lengths (parent fixed)
              _v.copy(c.p[j]).sub(c.p[j - 1]); const l = _v.length() || 1; c.p[j].copy(c.p[j - 1]).addScaledVector(_v, c.len[j - 1] / l);
            }
            for (let j = 1; j <= SEG; j++) for (const o of cc) { // stay outside the head, neck, shoulders
              _v.copy(c.p[j]).sub(o.p); const d = _v.length(), r = o.r + 0.008 * k;
              if (d < r && d > 1e-6) c.p[j].addScaledVector(_v, (r - d) / d);
            }
          }
        }
      }
      // simulated points -> bone rotations (rest orientation of every hair bone is the head's)
      for (const c of live) {
        let parentQ = _qh.clone();
        for (let j = 0; j < SEG; j++) {
          _v.copy(c.rest[j + 1]).sub(c.rest[j]).normalize();
          _w.copy(c.p[j + 1]).sub(c.p[j]).normalize();
          const qw = _q.setFromUnitVectors(_v, _w).multiply(_qh); // world orientation of bone j
          c.bones[j].quaternion.copy(parentQ).invert().multiply(qw);
          parentQ = qw.clone();
        }
      }
    },
  };
  return dyn;
}
