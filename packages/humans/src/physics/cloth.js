// Position-based cloth: skirts, dress skirts, long hair sheets and ponytails.
// Pinned particles follow the skinned body (CPU skinning of a few points);
// collisions: character capsules, ground, world boxes and balls.
import * as THREE from 'three';
import { makeFabricMaterial } from '../clothes/fabric.js';


const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();

// CPU skinning of a bind-space point with given weights.
export function skinPoint(skeleton, bindPos, si, sw, out) {
  out.set(0, 0, 0);
  for (let j = 0; j < 4; j++) {
    const w = sw[j]; if (w <= 0) continue;
    const b = skeleton.bones[si[j]];
    _m.multiplyMatrices(b.matrixWorld, skeleton.boneInverses[si[j]]);
    out.addScaledVector(_v.copy(bindPos).applyMatrix4(_m), w);
  }
  return out;
}

// nearest body vertex (bind space) -> its weights
export function nearestWeights(src, p) {
  let best = 1e9, bi = 0;
  for (let i = 0; i < src.nV; i++) {
    const dx = src.pos[i * 3] - p.x, dy = src.pos[i * 3 + 1] - p.y, dz = src.pos[i * 3 + 2] - p.z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < best) { best = d; bi = i; }
  }
  return { si: Array.from(src.si.slice(bi * 4, bi * 4 + 4)), sw: Array.from(src.sw.slice(bi * 4, bi * 4 + 4)), idx: bi };
}

// Keep only the weights on bones whose names match `allow` (renormalised), so a pinned ring
// such as a waistband moves rigidly with the torso instead of swinging with each thigh.
// Falls back to the original weights if none match.
export function rigidWeights(bones, w, allow) {
  if (!allow || !bones) return w;
  const si = [], sw = [];
  for (let k = 0; k < w.sw.length; k++) if (w.sw[k] > 0 && allow.test(bones[w.si[k]]?.name || '')) { si.push(w.si[k]); sw.push(w.sw[k]); }
  if (!sw.length) {
    const hips = bones.findIndex((b) => /Hips$/.test(b.name));
    if (hips < 0) return w;
    return { ...w, si: [hips, 0, 0, 0], sw: [1, 0, 0, 0] };
  }
  const t = sw.reduce((a, b) => a + b, 0);
  while (si.length < 4) { si.push(0); sw.push(0); }
  return { ...w, si, sw: sw.map((v) => v / t) };
}

export class Cloth {
  constructor(character, { rows, cols, wrap, restFn, pinRows = 1, color, kind = 'jersey', thick = 0.004, stiffness = 1, bend = 0.3, colliders, mass = 1, drag = 0.02, render = 'sheet', radiusFn, uvScale = 10, name = 'Cloth', inflate = 1.0, pinStiff = 0, antiTwist = 0, pinBones = null }) {
    this.inflate = inflate; this.antiTwist = antiTwist;
    this.ch = character; this.rows = rows; this.cols = cols; this.wrap = wrap;
    this.thick = thick; this.drag = drag; this.colliderNames = colliders;
    const n = rows * cols;
    this.n = n;
    this.x = new Float32Array(n * 3); this.px = new Float32Array(n * 3); this.bind = new Float32Array(n * 3);
    this.invm = new Float32Array(n).fill(1);
    this.pins = [];
    const src = character.bodySource;
    const p = new THREE.Vector3();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      restFn(r, c, p);
      this.bind[i * 3] = p.x; this.bind[i * 3 + 1] = p.y; this.bind[i * 3 + 2] = p.z;
      if (r < pinRows) {
        this.invm[i] = 0;
        const w = rigidWeights(character.body?.skeleton?.bones, nearestWeights(src, p), pinBones);
        const bp = p.clone(); if (src.charToBindWorld) bp.applyMatrix4(src.charToBindWorld);
        this.pins.push({ i, bindPos: bp, si: w.si, sw: w.sw });
      }
    }
    if (antiTwist > 0) this._initTwistFrame(character);
    // constraints [a, b, rest, stiffness]
    const C = [];
    const idx = (r, c) => r * cols + ((c + cols) % cols);
    const dist = (a, b) => Math.hypot(this.bind[a * 3] - this.bind[b * 3], this.bind[a * 3 + 1] - this.bind[b * 3 + 1], this.bind[a * 3 + 2] - this.bind[b * 3 + 2]);
    const push = (a, b, k) => C.push(a, b, dist(a, b), k);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const a = idx(r, c);
      const hasRight = wrap || c < cols - 1;
      if (hasRight) push(a, idx(r, c + 1), stiffness);
      if (r < rows - 1) push(a, idx(r + 1, c), 1);
      if (r < rows - 1 && hasRight) { push(a, idx(r + 1, c + 1), stiffness * 0.5); push(idx(r, c + 1), idx(r + 1, c), stiffness * 0.5); }
      if (r < rows - 2) push(a, idx(r + 2, c), bend);
      if ((wrap || c < cols - 2) && cols > 2) push(a, idx(r, c + 2), bend * 0.5);
    }
    this.C = new Float32Array(C);
    this._initWorld();

    // render mesh
    if (render === 'tube') this._makeTube(radiusFn, color, kind);
    else this._makeSheet(color, kind, uvScale);
    this.mesh.name = name;
    this.windT = (Cloth._n = (Cloth._n || 0) + 1) * 13.7; // deterministic per cloth
  }

  _initWorld() {
    const sk = this.ch.body.skeleton, p = new THREE.Vector3();
    this.ch.group.updateMatrixWorld(true);
    // place all particles by skinning their bind pose with the nearest pin's weights (approx)
    for (let i = 0; i < this.n; i++) {
      p.fromArray(this.bind, i * 3);
      if (this.ch.bodySource.charToBindWorld) p.applyMatrix4(this.ch.bodySource.charToBindWorld);
      const pin = this.pins[(i % this.cols) % this.pins.length] || this.pins[0];
      skinPoint(sk, p, pin.si, pin.sw, _w);
      _w.toArray(this.x, i * 3); _w.toArray(this.px, i * 3);
    }
  }

  reset() { this._initWorld(); }

  // Anti-twist frame: the hips bone. Particles are compared with their rest
  // angle around the body's vertical axis in bind space (centre = pin ring
  // centroid, axis = top-ring -> bottom-ring direction), so this works for the
  // procedural body and for imported GLBs whose bind space is rotated/scaled.
  _initTwistFrame(ch) {
    const sk = ch.body.skeleton, hips = ch.rig.bone('Hips');
    this.twistBone = sk.bones.indexOf(hips);
    const toBind = ch.bodySource.charToBindWorld;
    const bp = (i) => { const v = new THREE.Vector3().fromArray(this.bind, i * 3); return toBind ? v.applyMatrix4(toBind) : v; };
    const top = new THREE.Vector3(), bot = new THREE.Vector3();
    for (let c = 0; c < this.cols; c++) { top.add(bp(c)); bot.add(bp((this.rows - 1) * this.cols + c)); }
    top.divideScalar(this.cols); bot.divideScalar(this.cols);
    this.twAxis = bot.clone().sub(top).normalize();          // points down the skirt
    this.twCenter = top;
    // a reference direction perpendicular to the axis, and each particle's rest angle
    const ref = Math.abs(this.twAxis.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    this.twU = ref.addScaledVector(this.twAxis, -ref.dot(this.twAxis)).normalize();
    this.twV = new THREE.Vector3().crossVectors(this.twAxis, this.twU);
    this.restAng = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const d = bp(i).sub(this.twCenter);
      this.restAng[i] = Math.atan2(d.dot(this.twV), d.dot(this.twU));
    }
  }

  // Rotate each free particle a fraction of the way back to its rest angle
  // around the body axis. Radial swing and flare are untouched.
  _antiTwist() {
    if (this.twistBone < 0) return;
    const sk = this.ch.body.skeleton;
    const M = _m.multiplyMatrices(sk.bones[this.twistBone].matrixWorld, sk.boneInverses[this.twistBone]);
    const Mi = _m2.copy(M).invert();
    const k = this.antiTwist, x = this.x, im = this.invm;
    const c = this.twCenter, ax = this.twAxis, U = this.twU, V = this.twV;
    const q = new THREE.Quaternion(), d = new THREE.Vector3();
    for (let i = 0; i < this.n; i++) {
      if (!im[i]) continue;
      d.fromArray(x, i * 3).applyMatrix4(Mi).sub(c);
      let err = this.restAng[i] - Math.atan2(d.dot(V), d.dot(U));
      err = Math.atan2(Math.sin(err), Math.cos(err));
      q.setFromAxisAngle(ax, err * k); // V = axis x U, so +rotation about axis increases atan2(v, u)
      d.applyQuaternion(q).add(c).applyMatrix4(M);
      x[i * 3] = d.x; x[i * 3 + 1] = d.y; x[i * 3 + 2] = d.z;
    }
  }

  _makeSheet(color, kind, uvScale) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.n * 3), 3));
    const uv = new Float32Array(this.n * 2);
    const I = [];
    const cols = this.cols, rows = this.rows;
    // UV by rest arc length so textures don't stretch
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { uv[(r * cols + c) * 2] = c / (cols - (this.wrap ? 0 : 1)) * uvScale; uv[(r * cols + c) * 2 + 1] = r / (rows - 1) * uvScale * 0.6; }
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - (this.wrap ? 0 : 1); c++) {
      const a = r * cols + c, b = r * cols + (c + 1) % cols, d = (r + 1) * cols + c, e = (r + 1) * cols + (c + 1) % cols;
      I.push(a, d, b, b, d, e);
    }
    g.setAttribute('clothUv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(I);
    const mat = makeFabricMaterial({ portable: this.ch.portable, texture: this.ch.texture, kind, color, uvMode: true, scale: 10, rough: kind === 'hair' ? 0.5 : 0.85, sheen: kind === 'hair' ? 0.9 : 0.6, bumpScale: kind === 'hair' ? 1.5 : 0.6 });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false;
  }

  _makeTube(radiusFn, color, kind) { // rope rendered as a tapered tube (cols must be 1)
    const seg = 10, rows = this.rows;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rows * seg * 3 + 3), 3));
    const uv = new Float32Array((rows * seg + 1) * 2);
    for (let r = 0; r < rows; r++) for (let s = 0; s < seg; s++) { uv[(r * seg + s) * 2] = s / seg * 2; uv[(r * seg + s) * 2 + 1] = r / rows * 6; }
    g.setAttribute('clothUv', new THREE.BufferAttribute(uv, 2));
    const I = [];
    for (let r = 0; r < rows - 1; r++) for (let s = 0; s < seg; s++) {
      const a = r * seg + s, b = r * seg + (s + 1) % seg, c = (r + 1) * seg + s, d = (r + 1) * seg + (s + 1) % seg;
      I.push(a, c, b, b, c, d);
    }
    const tip = rows * seg;
    for (let s = 0; s < seg; s++) I.push((rows - 1) * seg + s, tip, (rows - 1) * seg + (s + 1) % seg);
    g.setIndex(I);
    this.tube = { seg, radiusFn };
    const mat = makeFabricMaterial({ portable: this.ch.portable, texture: this.ch.texture, kind, color, uvMode: true, scale: 10, rough: 0.5, sheen: 0.9, bumpScale: 1.5 });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false;
  }

  // world: { boxes:[{center, half, quat}], spheres:[{center:Vector3, r}], wind:Vector3 }
  step(dt, world, iters = 6) {
    const sk = this.ch.body.skeleton;
    const x = this.x, px = this.px, im = this.invm;
    // pins follow the body
    for (const pin of this.pins) {
      skinPoint(sk, pin.bindPos, pin.si, pin.sw, _w);
      _w.toArray(x, pin.i * 3); _w.toArray(px, pin.i * 3);
    }
    this.windT += dt;
    const wind = world.wind || _v.set(0, 0, 0);
    const gust = 0.6 + 0.4 * Math.sin(this.windT * 1.3) * Math.sin(this.windT * 0.37 + 1);
    const g = -9.81 * dt * dt;
    const damp = 1 - this.drag;
    for (let i = 0; i < this.n; i++) {
      if (!im[i]) continue;
      const k = i * 3;
      const vx = (x[k] - px[k]) * damp, vy = (x[k + 1] - px[k + 1]) * damp, vz = (x[k + 2] - px[k + 2]) * damp;
      px[k] = x[k]; px[k + 1] = x[k + 1]; px[k + 2] = x[k + 2];
      const wv = (0.8 + 0.4 * Math.sin(i * 1.7 + this.windT * 3)) * gust * dt * dt;
      x[k] += vx + wind.x * wv; x[k + 1] += vy + g + wind.y * wv; x[k + 2] += vz + wind.z * wv;
    }
    const C = this.C, nc = C.length;
    const caps = this.ch.colliders.filter((c) => !this.colliderNames || this.colliderNames.includes(c.bone));
    for (let it = 0; it < iters; it++) {
      for (let q = 0; q < nc; q += 4) {
        const a = C[q] * 3, b = C[q + 1] * 3, rest = C[q + 2], s = C[q + 3];
        const wa = im[C[q]], wb = im[C[q + 1]], W = wa + wb; if (!W) continue;
        const dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        let diff = (d - rest) / d;
        if (diff < 0) diff *= 0.6 * s; else diff *= s; // cloth resists stretch more than compression
        const ka = diff * wa / W, kb = diff * wb / W;
        x[a] += dx * ka; x[a + 1] += dy * ka; x[a + 2] += dz * ka;
        x[b] -= dx * kb; x[b + 1] -= dy * kb; x[b + 2] -= dz * kb;
      }
      this._collide(caps, world);
    }
    if (this.antiTwist > 0) { this._antiTwist(); this._collide(caps, world); }
    this._updateMesh();
  }

  _collide(caps, world) {
    const x = this.x, px = this.px, im = this.invm, th = this.thick;
    const boxes = world.boxes || [], spheres = world.spheres || [];
    for (let i = 0; i < this.n; i++) {
      if (!im[i]) continue;
      const k = i * 3;
      let X = x[k], Y = x[k + 1], Zc = x[k + 2];
      for (const c of caps) {
        const ax = c.a.x, ay = c.a.y, az = c.a.z;
        const bx = c.b.x - ax, by = c.b.y - ay, bz = c.b.z - az;
        const L2 = bx * bx + by * by + bz * bz || 1e-9;
        let t = ((X - ax) * bx + (Y - ay) * by + (Zc - az) * bz) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cx = ax + bx * t, cy = ay + by * t, cz = az + bz * t;
        const dx = X - cx, dy = Y - cy, dz = Zc - cz;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz), R = c.r * this.inflate + th;
        if (d < R && d > 1e-7) { const s = R / d; X = cx + dx * s; Y = cy + dy * s; Zc = cz + dz * s; }
      }
      if (Y < th) { Y = th; px[k] = X - (X - px[k]) * 0.5; px[k + 2] = Zc - (Zc - px[k + 2]) * 0.5; } // ground + friction
      for (const s of spheres) {
        const dx = X - s.center.x, dy = Y - s.center.y, dz = Zc - s.center.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz), R = s.r + th;
        if (d < R && d > 1e-7) { const f = R / d; X = s.center.x + dx * f; Y = s.center.y + dy * f; Zc = s.center.z + dz * f; }
      }
      for (const b of boxes) {
        _v.set(X, Y, Zc).sub(b.center).applyQuaternion(b.qinv);
        const hx = b.half.x + th, hy = b.half.y + th, hz = b.half.z + th;
        if (Math.abs(_v.x) < hx && Math.abs(_v.y) < hy && Math.abs(_v.z) < hz) {
          const ox = hx - Math.abs(_v.x), oy = hy - Math.abs(_v.y), oz = hz - Math.abs(_v.z);
          if (ox < oy && ox < oz) _v.x = Math.sign(_v.x) * hx; else if (oy < oz) _v.y = Math.sign(_v.y) * hy; else _v.z = Math.sign(_v.z) * hz;
          _v.applyQuaternion(b.quat).add(b.center); X = _v.x; Y = _v.y; Zc = _v.z;
        }
      }
      x[k] = X; x[k + 1] = Y; x[k + 2] = Zc;
    }
  }

  _updateMesh() {
    const pos = this.mesh.geometry.attributes.position;
    if (!this.tube) {
      pos.array.set(this.x);
      pos.needsUpdate = true;
      this.mesh.geometry.computeVertexNormals();
      return;
    }
    const { seg, radiusFn } = this.tube, A = pos.array, rows = this.rows;
    const t = new THREE.Vector3(), nA = new THREE.Vector3(), nB = new THREE.Vector3(), up = new THREE.Vector3(0, 0, 1);
    let prevN = null;
    for (let r = 0; r < rows; r++) {
      const p = _v.fromArray(this.x, r * 3);
      const q = _w.fromArray(this.x, Math.min(rows - 1, r + 1) * 3);
      const o = new THREE.Vector3().fromArray(this.x, Math.max(0, r - 1) * 3);
      t.copy(q).sub(o).normalize();
      if (!prevN) { nA.crossVectors(t, up); if (nA.lengthSq() < 1e-6) nA.set(1, 0, 0); }
      else nA.copy(prevN).addScaledVector(t, -prevN.dot(t));
      nA.normalize(); prevN = nA.clone();
      nB.crossVectors(t, nA).normalize();
      const rad = radiusFn(r / (rows - 1));
      for (let s = 0; s < seg; s++) {
        const a = s / seg * Math.PI * 2;
        const k = (r * seg + s) * 3;
        A[k] = p.x + (nA.x * Math.cos(a) + nB.x * Math.sin(a)) * rad;
        A[k + 1] = p.y + (nA.y * Math.cos(a) + nB.y * Math.sin(a)) * rad;
        A[k + 2] = p.z + (nA.z * Math.cos(a) + nB.z * Math.sin(a)) * rad;
      }
    }
    const last = _v.fromArray(this.x, (rows - 1) * 3);
    A[rows * seg * 3] = last.x; A[rows * seg * 3 + 1] = last.y; A[rows * seg * 3 + 2] = last.z;
    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}

// ------------------------------------------------------------ builders
// Body cross-section radius at height y (bind space) for each angle.
// Largest body radius per angular bin at height y, around the y axis. Arm and hand vertices are
// skipped: in an A-posed bind pose (MakeHuman) the hands hang at skirt height.
function sectionRadius(src, y, band, bins, skip = null) {
  const R = new Float32Array(bins);
  for (let i = 0; i < src.nV; i++) {
    const py = src.pos[i * 3 + 1]; if (Math.abs(py - y) > band) continue;
    if (skip && skip[src.si[i * 4]]) continue;
    const x = src.pos[i * 3], z = src.pos[i * 3 + 2];
    if (Math.abs(x) > 0.3 * 2) continue;
    const a = Math.atan2(x, z), r = Math.hypot(x, z);
    const b = Math.floor(((a + Math.PI) / (2 * Math.PI)) * bins) % bins;
    if (r > R[b] && r < 0.35) R[b] = r;
  }
  // fill gaps / smooth
  for (let it = 0; it < 3; it++) for (let b = 0; b < bins; b++) R[b] = Math.max(R[b], (R[(b + bins - 1) % bins] + R[(b + 1) % bins]) * 0.5);
  return R;
}

const WAIST_BONES = /(Hips|Spine)$/; // not the jiggle bones (Belly, Glute) or thighs
const HEAD_BONES = /(Head|Neck)$/;

// Skirt / dress skirt: a tube from the waist, pinned for two rows, flaring to the hem.
// With three-drape (ch.drapeWorld) the grid is coarser (~2.5 cm), which suits the learned
// solver's stability limit and its cost; the position-based fallback keeps the fine grid.
export function makeSkirt(ch, { length = 0.55, flare = 0.35, color = '#7a2b3a', kind = 'jersey', waist } = {}, adapter) {
  const P = ch.P, H = P.H, L = ch.landmarks;
  const src = ch.bodySource;
  const y0 = waist ?? (L.hipsY + 0.03 * H);
  const drape = !!(adapter && ch.drapeWorld);
  const len = length * (L.hipY - L.ankleY) + (y0 - L.hipY);
  let cols = 44;
  const arms = ch.body.skeleton.bones.map((b) => /Arm|Hand/.test(b.name));
  if (drape) {
    const s = sectionRadius(src, y0, 0.012 * H, 32, arms);
    const circ = s.reduce((a, r) => a + r, 0) / s.length * Math.PI * 2;
    cols = Math.max(20, Math.min(40, Math.round(circ / 0.024 / 2) * 2));
  }
  const rows = Math.max(drape ? 7 : 8, Math.round(len / (drape ? 0.028 : 0.03)) + 1);
  const sec = sectionRadius(src, y0, 0.012 * H, cols, arms);
  const hipSec = sectionRadius(src, L.hipY - 0.03 * H, 0.015 * H, cols, arms);
  const restFn = (r, c, out) => {
    const a = (c / cols) * Math.PI * 2 - Math.PI + Math.PI / cols;
    const t = r / (rows - 1);
    const y = y0 - t * len;
    const hug = Math.max(sec[c] + 0.006 * H, hipSec[c] * (1.04 + t * 0.2) + 0.01 * H);
    const rad = (r === 0 ? sec[c] + 0.004 * H : hug + Math.max(0, y0 - y) * flare);
    out.set(Math.sin(a) * rad, y, Math.cos(a) * rad);
  };
  if (drape) return new adapter.DrapeGarment(ch, ch.drapeWorld, { rows, cols, wrap: true, restFn, pinRows: 2, pinBones: WAIST_BONES, color, kind, name: 'Skirt', material: adapter.DRAPE_MATERIALS.skirt });
  return new Cloth(ch, { rows, cols, wrap: true, restFn, color, kind, thick: 0.006 * H / 1.7, stiffness: 0.9, bend: 0.25, colliders: ['Hips', 'Spine', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg'], name: 'Skirt', inflate: 1.22, pinRows: 2, pinBones: WAIST_BONES, antiTwist: 0.15 });
}

export function makeLongHair(ch, { length = 0.32, color = '#151010' } = {}, adapter) {
  const P = ch.P, H = P.H, hh = P.headH, L = ch.landmarks;
  const cy = L.chinY;
  const drape = !!(adapter && ch.drapeWorld);
  const cols = drape ? 11 : 18, rows = drape ? 11 : 14;
  const len = length * (H / 1.6);
  const R = 0.36 * hh;
  const c0 = new THREE.Vector3(0, cy + 0.6 * hh, -0.05 * hh);
  const restFn = (r, c, out) => {
    const a = -1.45 + (c / (cols - 1)) * 2.9;        // around the back, ear to ear
    const t = r / (rows - 1);
    const ang0 = 0.35;                                // start above the ear line
    if (r === 0) { out.set(Math.sin(a) * R * 1.02, c0.y + R * Math.sin(ang0), c0.z - Math.cos(a) * R * 1.02); return; }
    if (r === 1) { out.set(Math.sin(a) * R * 1.12, c0.y + R * 0.1, c0.z - Math.cos(a) * R * 1.12); return; }
    const drop = (t - 1 / (rows - 1)) * len;
    if (drape) {
      // falls together behind the neck and down the back instead of flaring out like a cone
      const k = Math.min(1, drop / (0.45 * hh)), ks = k * k * (3 - 2 * k);
      const rx = R * (1.12 - 0.62 * ks), rz = R * (1.12 - 0.3 * ks) + 0.04 * hh * ks;
      out.set(Math.sin(a) * rx, c0.y - drop, c0.z - Math.cos(a) * rz);
      return;
    }
    out.set(Math.sin(a) * R * (1.15 + t * 0.25), c0.y - drop, c0.z - Math.cos(a) * R * (1.15 + t * 0.1));
  };
  if (drape) return new adapter.DrapeGarment(ch, ch.drapeWorld, { rows, cols, wrap: false, restFn, pinRows: 2, pinBones: HEAD_BONES, color, kind: 'hair', name: 'LongHair', uvScale: 6, material: adapter.DRAPE_MATERIALS.hair });
  return new Cloth(ch, { rows, cols, wrap: false, restFn, pinRows: 2, pinBones: HEAD_BONES, color, kind: 'hair', thick: 0.008, stiffness: 0.6, bend: 0.15, colliders: ['Head', 'Neck', 'Spine2', 'LeftArm', 'RightArm', 'Spine'], drag: 0.04, name: 'LongHair', uvScale: 6 });
}

// The ponytail is a single strand (no surface for a cloth solver), so it stays a spring chain.
export function makePonytail(ch, { length = 0.28, color = '#151010' } = {}) {
  const P = ch.P, H = P.H, hh = P.headH, L = ch.landmarks;
  const cy = L.chinY;
  const rows = 12, len = length * (H / 1.6);
  const base = new THREE.Vector3(0, cy + 0.78 * hh, -0.43 * hh);
  const restFn = (r, c, out) => { out.set(0, base.y - (r / (rows - 1)) * len + (r === 0 ? 0 : -0.02), base.z - 0.02 - (r === 1 ? 0.03 : 0.04)); if (r === 0) out.copy(base); };
  const rad0 = 0.045 * hh * 1.8;
  return new Cloth(ch, { rows, cols: 1, wrap: false, restFn, pinRows: 2, color, kind: 'hair', thick: 0.02, stiffness: 1, bend: 0.5, colliders: ['Head', 'Neck', 'Spine2'], drag: 0.05, render: 'tube', radiusFn: (t) => rad0 * (t < 0.1 ? 0.7 + t * 3 : 1.0 - 0.75 * Math.pow((t - 0.1) / 0.9, 1.4)), name: 'Ponytail' });
}
