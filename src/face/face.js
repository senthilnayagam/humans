// Face rig for the MakeHuman and GNM bodies: ARKit-style blendshapes on a separate head mesh (so only the
// face carries morph data), matching shapes on teeth / tongue / brows / lashes, eye bones for
// gaze, automatic blinks, expression presets and live capture input (capture.js).
import * as THREE from 'three';
import { ARKIT, RECIPE, EXPRESSIONS } from './arkit.js';
import { ccTopology, ccPoints } from '../body/mhbody.js';

// face.bin -> per unit, per race: { idx, d } (kept-vertex index, metres)
export function decodeFace(meta, buf) {
  const units = new Map();
  for (const t of meta.targets) {
    const idx = new Uint16Array(buf, t.offset, t.n);
    const doff = t.offset + t.n * 2 + (t.n % 2 ? 2 : 0);
    const dq = new Int16Array(buf, doff, t.n * 3);
    if (!units.has(t.unit)) units.set(t.unit, {});
    units.get(t.unit)[t.race] = { idx, dq };
  }
  return { units, step: meta.step, groups: meta.groups };
}

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// Kept-vertex deltas (N*3, metres) for every ARKit shape, for this body.
export function faceShapes(F, pos, N, race, scale, height) {
  const unit = (name) => {
    const out = new Float32Array(N * 3), u = F.units.get(name); if (!u) return out;
    for (const [r, w] of Object.entries(race)) {
      const t = u[r]; if (!t || !w) continue;
      const k = w * F.step * scale;
      for (let i = 0; i < t.idx.length; i++) { const v = t.idx[i]; out[v * 3] += t.dq[i * 3] * k; out[v * 3 + 1] += t.dq[i * 3 + 1] * k; out[v * 3 + 2] += t.dq[i * 3 + 2] * k; }
    }
    return out;
  };
  const cache = new Map(), U = (n) => { if (!cache.has(n)) cache.set(n, unit(n)); return cache.get(n); };
  const mouth = F.groups['joint-mouth'];
  let my = 0; for (const i of mouth) my += pos[i * 3 + 1]; my /= mouth.length;
  const sideW = 0.004 * height / 1.7, lipW = 0.003 * height / 1.7;
  const mask = (m, i) => {
    if (!m) return 1;
    const x = pos[i * 3], y = pos[i * 3 + 1];
    let w = 1;
    if (m.includes('L')) w *= smooth(-sideW, sideW, x);
    if (m.includes('R')) w *= 1 - smooth(-sideW, sideW, x);
    if (m.includes('U')) w *= smooth(my - lipW, my + lipW, y);
    if (m.includes('D')) w *= 1 - smooth(my - lipW, my + lipW, y);
    return w;
  };
  const region = (name, below) => { // 0..1 weight where a unit moves vertices
    const d = U(name); let mx = 0; const r = new Float32Array(N);
    for (let i = 0; i < N; i++) { r[i] = Math.hypot(d[i * 3], d[i * 3 + 1], d[i * 3 + 2]); mx = Math.max(mx, r[i]); }
    for (let i = 0; i < N; i++) r[i] = Math.sqrt(r[i] / (mx || 1)) * (below ? 1 - smooth(my - lipW, my + lipW, pos[i * 3 + 1]) : 1);
    return r;
  };
  const shapes = ARKIT.map((name) => {
    const out = new Float32Array(N * 3), rec = RECIPE[name];
    if (!rec) return out;
    if (typeof rec === 'string') {
      const r = rec.startsWith('shift') ? region('mouth-pursing') : region('mouth-open', true);
      const dx = (rec.endsWith('+x') ? 1 : -1) * (rec.startsWith('shift') ? 0.006 : 0.008) * height / 1.7;
      for (let i = 0; i < N; i++) out[i * 3] = r[i] * dx;
      return out;
    }
    for (const [u, w, m] of rec) {
      const d = U(u);
      for (let i = 0; i < N; i++) { const k = w * mask(m, i); if (!k) continue; out[i * 3] += d[i * 3] * k; out[i * 3 + 1] += d[i * 3 + 1] * k; out[i * 3 + 2] += d[i * 3 + 2] * k; }
    }
    return out;
  });
  return shapes;
}

// Split the subdivided body: faces any shape moves go to a head mesh with morph targets.
export function splitHead(surf, shapes, QV, nBody) {
  const T = ccTopology(QV, nBody);
  const W = surf.weld, map = W.renderMap, nW = T.nW;
  const sub = shapes.map((d) => ccPoints(d, T));
  const moving = new Uint8Array(nW);
  for (const P of sub) for (let i = 0; i < nW; i++) if (Math.abs(P[i * 3]) + Math.abs(P[i * 3 + 1]) + Math.abs(P[i * 3 + 2]) > 2e-6) moving[i] = 1;
  const idx = surf.index, bodyIdx = [], headIdx = [];
  for (let f = 0; f < idx.length; f += 3) {
    const a = idx[f], b = idx[f + 1], c = idx[f + 2];
    (moving[map[a]] || moving[map[b]] || moving[map[c]] ? headIdx : bodyIdx).push(a, b, c);
  }
  // compact head vertices
  const remap = new Int32Array(surf.position.length / 3).fill(-1), list = [];
  for (const r of headIdx) if (remap[r] < 0) { remap[r] = list.length; list.push(r); }
  const n = list.length, g = new THREE.BufferGeometry();
  const pick = (src, k, T_) => { const o = new T_(n * k); list.forEach((r, i) => { for (let c = 0; c < k; c++) o[i * k + c] = src[r * k + c]; }); return o; };
  g.setAttribute('position', new THREE.BufferAttribute(pick(surf.position, 3, Float32Array), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(pick(surf.normal, 3, Float32Array), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(pick(surf.uv, 2, Float32Array), 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(pick(surf.skinIndex, 4, Uint16Array), 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(pick(surf.skinWeight, 4, Float32Array), 4));
  const hi = new Uint32Array(headIdx.length); headIdx.forEach((r, i) => { hi[i] = remap[r]; });
  g.setIndex(new THREE.BufferAttribute(hi, 1));
  // morph targets: positions, and normals recomputed with the shape applied
  const base = g.attributes.position.array;
  const nrm0 = faceNormals(base, hi, n);
  g.morphAttributes.position = []; g.morphAttributes.normal = [];
  sub.forEach((P, k) => {
    const d = new Float32Array(n * 3);
    list.forEach((r, i) => { const w = map[r]; d[i * 3] = P[w * 3]; d[i * 3 + 1] = P[w * 3 + 1]; d[i * 3 + 2] = P[w * 3 + 2]; });
    const moved = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) moved[i] = base[i] + d[i];
    const nk = faceNormals(moved, hi, n); for (let i = 0; i < n * 3; i++) nk[i] -= nrm0[i];
    const pa = new THREE.BufferAttribute(d, 3); pa.name = ARKIT[k];
    g.morphAttributes.position.push(pa); g.morphAttributes.normal.push(new THREE.BufferAttribute(nk, 3));
  });
  g.morphTargetsRelative = true;
  g.computeBoundingSphere();
  return { headGeo: g, bodyIndex: new Uint32Array(bodyIdx) };
}
export function faceNormals(P, idx, n) {
  const N = new Float32Array(n * 3);
  for (let f = 0; f < idx.length; f += 3) {
    const a = idx[f] * 3, b = idx[f + 1] * 3, c = idx[f + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { N[o] += nx; N[o + 1] += ny; N[o + 2] += nz; }
  }
  for (let i = 0; i < n; i++) { const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1; N[i * 3] /= l; N[i * 3 + 1] /= l; N[i * 3 + 2] /= l; }
  return N;
}

// Morph targets for a proxy (teeth, tongue, brows, lashes) that follow the face shapes.
export function proxyShapes(shapes, refs, w, src, cat, height) {
  const nr = src.length, out = [];
  shapes.forEach((D, k) => {
    const d = new Float32Array(nr * 3);
    if (ARKIT[k] === 'tongueOut') {
      if (cat === 'tongue') for (let i = 0; i < nr; i++) { d[i * 3 + 2] = 0.03 * height / 1.7; d[i * 3 + 1] = -0.006 * height / 1.7; }
    } else for (let i = 0; i < nr; i++) {
      const v = src[i];
      for (let j = 0; j < 3; j++) { const r = refs[v * 3 + j], ww = w[v * 3 + j]; if (!ww) continue; d[i * 3] += ww * D[r * 3]; d[i * 3 + 1] += ww * D[r * 3 + 1]; d[i * 3 + 2] += ww * D[r * 3 + 2]; }
    }
    const a = new THREE.BufferAttribute(d, 3); a.name = ARKIT[k]; out.push(a);
  });
  return out;
}

// ---------------------------------------------------------------- controller
const LOOK = { eyeLookUpLeft: [0, -1, 'L'], eyeLookUpRight: [0, -1, 'R'], eyeLookDownLeft: [0, 1, 'L'], eyeLookDownRight: [0, 1, 'R'],
  eyeLookInLeft: [-1, 0, 'L'], eyeLookInRight: [1, 0, 'R'], eyeLookOutLeft: [1, 0, 'L'], eyeLookOutRight: [-1, 0, 'R'] };

export class FaceRig {
  constructor(body) {
    this.body = body;
    this.w = new Float32Array(ARKIT.length);          // what is shown
    this.base = new Float32Array(ARKIT.length);       // manual sliders
    this.expr = new Float32Array(ARKIT.length);       // current preset (blended)
    this.exprTarget = new Float32Array(ARKIT.length);
    this.capture = null;                              // Float32Array from capture.js while live
    this.holdHead = null;                             // () => true while the head should face forward
    this.headRot = null;                              // captured head rotation (quaternion)
    this.index = new Map(ARKIT.map((n, i) => [n, i]));
    this.expression = 'neutral'; this.amount = 1;
    this.seed(1); this.blinkT = 2 + this.rand() * 3; this.blink = 0; this.autoBlink = true;
    this.talk = 0; this.talkT = 0;
    this.meshes = [];
  }
  // blink timing comes from a per-character seed so renders repeat exactly
  seed(n) { let a = (n * 2654435761) >>> 0 || 1; this.rand = () => { a ^= a << 13; a >>>= 0; a ^= a >>> 17; a ^= a << 5; a >>>= 0; return a / 4294967296; }; this.blinkT = 2 + this.rand() * 3; }
  set(name, v) { const i = this.index.get(name); if (i !== undefined) this.base[i] = v; }
  get(name) { const i = this.index.get(name); return i === undefined ? 0 : this.w[i]; }
  setExpression(name, amount = 1) {
    this.expression = name; this.amount = amount;
    this.exprTarget.fill(0);
    for (const [k, v] of Object.entries(EXPRESSIONS[name] || {})) { const i = this.index.get(k); if (i !== undefined) this.exprTarget[i] = v * amount; }
  }
  update(dt) {
    const k = 1 - Math.exp(-dt * 8);
    for (let i = 0; i < this.w.length; i++) this.expr[i] += (this.exprTarget[i] - this.expr[i]) * k;
    if (this.track && !this.capture) { this.track.sample(dt); this.headRot = this.track.q; }
    const live = this.capture || (this.track && this.track.w);
    if (live) this.w.set(live);
    else {
      for (let i = 0; i < this.w.length; i++) this.w[i] = Math.min(1, this.base[i] + this.expr[i]);
      // blinks every 2-6 s
      if (this.autoBlink) {
        this.blinkT -= dt;
        if (this.blinkT < 0) { this.blink = 0.16; this.blinkT = 2 + this.rand() * 4; }
        if (this.blink > 0) {
          this.blink -= dt;
          const b = Math.sin(Math.max(0, this.blink) / 0.16 * Math.PI);
          for (const n of ['eyeBlinkLeft', 'eyeBlinkRight']) { const i = this.index.get(n); this.w[i] = Math.max(this.w[i], b); }
        }
      }
      // talking: a rough jaw/lip cycle
      if (this.talk > 0) {
        this.talkT += dt;
        const j = Math.max(0, Math.sin(this.talkT * 11) * 0.5 + Math.sin(this.talkT * 17.3) * 0.3) * this.talk;
        const i = this.index.get('jawOpen'); this.w[i] = Math.max(this.w[i], j * 0.45);
        const f = this.index.get('mouthFunnel'); this.w[f] = Math.max(this.w[f], Math.max(0, Math.sin(this.talkT * 7.1)) * 0.25 * this.talk);
      }
    }
    for (const m of this.meshes) { const inf = m.morphTargetInfluences; if (inf) for (let i = 0; i < inf.length; i++) inf[i] = this.w[i]; }
  }
  // after the skeleton pose is applied: gaze (eye bones) and captured head turn
  applyBones() {
    const b = this.body;
    if (this.holdHead?.() && b.neckBones) { // face forward whatever the idle clip does (bone rests are identity)
      const q = new THREE.Quaternion(), r = b.mesh.getWorldQuaternion(new THREE.Quaternion());
      for (const bone of b.neckBones) bone.quaternion.slerp(q.copy(bone.parent.getWorldQuaternion(q)).invert().multiply(r), 0.7);
    }
    if (this.headRot && b.neckBones) {
      // split the captured head rotation between neck and head (bone frames are rest-aligned)
      const half = new THREE.Quaternion().slerp(this.headRot, 0.5);
      for (const bone of b.neckBones) if (bone) bone.quaternion.multiply(half);
    }
    for (const [S, bone] of [['L', b.eyeBones?.L], ['R', b.eyeBones?.R]]) {
      if (!bone) continue;
      let yaw = 0, pitch = 0;
      for (const [n, [y, p, side]] of Object.entries(LOOK)) if (side === S) { const v = this.get(n); yaw += y * v; pitch += p * v; }
      bone.quaternion.setFromEuler(new THREE.Euler(pitch * 0.45 * (b.gaze ?? 1), yaw * 0.6 * (b.gaze ?? 1), 0, 'YXZ'));
    }
  }
}
