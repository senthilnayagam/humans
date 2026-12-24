// Cloth for MakeHuman skirts and dresses.
//
// The garments are detailed (2–10k points) and often layered (tiers, lace, ruffles); the cloth
// solvers want a coarse single sheet (~2.5 cm spacing, no self-contact). So each garment gets a
// coarse cloth tube fitted to its own shape from the hips down — the same kind of grid the
// procedural skirt uses, simulated by three-drape (WebGPU) or the position-based fallback — and
// the garment rides on it: every point below the hips keeps its place on the tube (where around,
// how far down) and its distance off the tube's surface, so tiers stay layered while the tube
// swings, drapes over the knees when seated and flares when dancing. The bodice/waistband part
// stays an ordinary skinned mesh; a band at the waist blends from skinned to cloth.
import * as THREE from 'three';
import { Cloth, skinPoint, nearestWeights } from './cloth.js';
import { DrapeGarment, DRAPE_MATERIALS } from './drape.js';
import { landmarks } from '../clothes/garments.js';

// the waist ring follows the hips, spine and thighs — never a hand (in the A-posed bind the hands
// hang beside the hips, so they are often a ring point's nearest body vertex)
const PIN_BONES = /(Hips|Spine\d?|UpLeg)$/;
const enabled = () => { try { return new URLSearchParams(location.search).get('mhcloth') !== '0'; } catch { return true; } };

// garments simulated: dresses and skirts (not mini skirts that end above the thigh)
export function wantsCloth(mesh) {
  const name = mesh.userData.asset || '';
  return mesh.name === 'clothes-dress' || (mesh.name === 'clothes-bottom' && /skirt/.test(name));
}

// a simulated garment is marked with mesh.mhCloth, not userData: cloning a mesh (GLB export)
// serialises userData, and the cloth refers back to the whole character
export function simulateMHSkirts(ch) {
  if (!enabled() || ch.lite || !ch.body?.isMH || !ch.bodySource?.charToGeo) return [];
  const out = [];
  for (const m of Object.values(ch.body.proxies)) {
    if (!m.isSkinnedMesh || !wantsCloth(m) || m.mhCloth) continue;
    const c = new MHSkirt(ch, m);
    if (c.ok) { out.push(c); m.mhCloth = c; } else c.dispose();
  }
  return out;
}

// The legs' real skin radius along each thigh and shin (the colliders use a median radius, and the
// front of a thigh is well past it): the largest distance of the leg's own vertices from the bone
// axis, in 12 bins along it.
function legProfiles(ch) {
  const src = ch.bodySource, bones = ch.body.skeleton.bones, out = [];
  for (let k = 0; k < ch.colliders.length; k++) {
    const c = ch.colliders[k], d = ch.colliderDefs?.[k];
    if (!d || !/^(LeftUpLeg|RightUpLeg|LeftLeg|RightLeg)$/.test(c.bone)) continue;
    const bi = bones.indexOf(d.boneObj), A = d.a, B = d.b, ab = B.clone().sub(A), L2 = ab.lengthSq() || 1e-9, N = 12, r = new Float32Array(N).fill(c.r);
    const p = new THREE.Vector3(); // colliderDefs and bodySource are both in character rest space
    for (let i = 0; i < src.nV; i++) {
      let wb = 0; for (let j = 0; j < 4; j++) if (src.si[i * 4 + j] === bi) wb += src.sw[i * 4 + j];
      if (wb < 0.3) continue;
      p.fromArray(src.pos, i * 3);
      const t = p.clone().sub(A).dot(ab) / L2; if (t < 0 || t > 1) continue;
      const dist = p.sub(A).addScaledVector(ab, -t).length();
      const j = Math.min(N - 1, Math.floor(t * N)); if (dist > r[j] && dist < c.r * 2.2) r[j] = dist;
    }
    out.push({ c, r });
  }
  return out;
}

function nearestLegWeights(src, bones, p) {
  const arm = nearestLegWeights.arm || (nearestLegWeights.arm = new WeakMap());
  let skip = arm.get(bones);
  if (!skip) { skip = bones.map((b) => /(Arm|Hand|Thumb|Index|Middle|Ring|Pinky)/.test(b.name)); arm.set(bones, skip); }
  let best = 1e9, bi = -1;
  for (let i = 0; i < src.nV; i++) {
    if (skip[src.si[i * 4]]) continue;
    const dx = src.pos[i * 3] - p.x, dy = src.pos[i * 3 + 1] - p.y, dz = src.pos[i * 3 + 2] - p.z, d = dx * dx + dy * dy + dz * dz;
    if (d < best) { best = d; bi = i; }
  }
  if (bi < 0) return nearestWeights(src, p);
  return { si: Array.from(src.si.slice(bi * 4, bi * 4 + 4)), sw: Array.from(src.sw.slice(bi * 4, bi * 4 + 4)), idx: bi };
}

class MHSkirt {
  constructor(ch, garment) {
    this.ch = ch; this.garment = garment;
    const H = ch.P.H, L = ch.landmarks || (ch.landmarks = landmarks(ch.rig, ch.P)), src = ch.bodySource;
    const g = garment.geometry, P = g.attributes.position, nr = P.count;
    const toChar = new THREE.Matrix4().copy(src.charToGeo).invert();
    // garment points in character space (the cloth grid's space)
    const C = new Float32Array(nr * 3), v = new THREE.Vector3();
    let ymin = Infinity;
    for (let i = 0; i < nr; i++) { v.fromBufferAttribute(P, i).applyMatrix4(toChar).toArray(C, i * 3); ymin = Math.min(ymin, C[i * 3 + 1]); }
    const y0 = L.hipsY + 0.02 * H;                       // cloth from here down (pinned at the top)
    const len = y0 - ymin; // to the hem (a longer tube pools on the floor)
    if (len < 0.2 * H) return;                            // a mini skirt: not worth a cloth
    const drape = !!ch.drapeWorld;
    // grid size: like the procedural skirt
    let rmax = 0;
    for (let i = 0; i < nr; i++) if (Math.abs(C[i * 3 + 1] - y0) < 0.03 * H) rmax = Math.max(rmax, Math.hypot(C[i * 3], C[i * 3 + 2]));
    const cols = drape ? Math.max(20, Math.min(40, Math.round((rmax * Math.PI * 2) / 0.024 / 2) * 2)) : 40;
    const rows = Math.max(drape ? 7 : 8, Math.round(len / (drape ? 0.028 : 0.03)) + 1);
    const ang = (x, z) => Math.atan2(x, z);
    const colOf = (a) => { let f = ((a + Math.PI - Math.PI / cols) / (2 * Math.PI)) * cols; f %= cols; return f < 0 ? f + cols : f; };
    const rowOf = (y) => Math.min(rows - 1, Math.max(0, ((y0 - y) / len) * (rows - 1)));
    // the garment's outer envelope per grid cell (radius around the body axis)
    const R = new Float32Array(rows * cols);
    for (let i = 0; i < nr; i++) {
      const x = C[i * 3], y = C[i * 3 + 1], z = C[i * 3 + 2];
      if (y > y0 + 0.02 * H) continue;
      const r = Math.round(rowOf(y)), c = Math.round(colOf(ang(x, z))) % cols, d = Math.hypot(x, z);
      if (d < 0.6 && d > R[r * cols + c]) R[r * cols + c] = d;
    }
    // gaps (no garment point in a cell): from the neighbours, top row down; then smooth around
    for (let r = 0; r < rows; r++) {
      for (let it = 0; it < cols; it++) for (let c = 0; c < cols; c++) if (!R[r * cols + c]) {
        const a = R[r * cols + (c + cols - 1) % cols], b = R[r * cols + (c + 1) % cols];
        R[r * cols + c] = a && b ? (a + b) / 2 : a || b || (r ? R[(r - 1) * cols + c] : 0);
      }
    }
    const restFn = (r, c, o) => {
      const a = (c / cols) * Math.PI * 2 - Math.PI + Math.PI / cols, rad = R[r * cols + c] + 0.004 * H;
      o.set(Math.sin(a) * rad, y0 - (r / (rows - 1)) * len, Math.cos(a) * rad);
    };
    // where each tube particle would be if it were simply skinned (the body's weights at its rest
    // point): the garment takes only the cloth's movement relative to this, so the tube's own
    // sag can never pull the garment into the body
    this.rows = rows; this.cols = cols;
    const np = rows * cols, rp = new THREE.Vector3();
    this.refBind = new Float32Array(np * 3); this.refSi = new Uint16Array(np * 4); this.refSw = new Float32Array(np * 4);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c; restFn(r, c, rp);
      const wt = nearestLegWeights(src, ch.body.skeleton.bones, rp);
      if (src.charToBindWorld) rp.applyMatrix4(src.charToBindWorld);
      rp.toArray(this.refBind, i * 3);
      for (let j = 0; j < 4; j++) { this.refSi[i * 4 + j] = wt.si[j]; this.refSw[i * 4 + j] = wt.sw[j]; }
    }
    this.ref = new Float32Array(np * 3);
    const name = 'Skirt'; // the character keeps its hands clear of a skirt
    this.cloth = drape
      ? new DrapeGarment(ch, ch.drapeWorld, { rows, cols, wrap: true, restFn, pinRows: 2, pinBones: PIN_BONES, color: '#888', kind: 'jersey', name, material: DRAPE_MATERIALS.skirt,
        startPositions: () => { this._skinRef(); return this.ref; } }) // over the thighs when seated, not hanging through them
      : new Cloth(ch, { rows, cols, wrap: true, restFn, color: '#888', kind: 'jersey', thick: 0.006 * H / 1.7, stiffness: 0.9, bend: 0.25, colliders: ['LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg'], name, inflate: 1.05, pinRows: 2, pinBones: PIN_BONES, antiTwist: 0.15 });
    // the tube itself is never drawn (it still collides and is solved)
    const tm = this.cloth.mesh.material; tm.colorWrite = false; tm.depthWrite = false; this.cloth.mesh.castShadow = false; this.cloth.mesh.receiveShadow = false;
    this.mesh = this.cloth.mesh;
    this.ready = this.cloth.ready;

    // ---- the garment rides on the tube: split off the part below the waist band
    const rowH = len / (rows - 1), blend = 0.09 * H, top = y0 - rowH; // skinned above the pinned rows, cloth fully from top - blend
    const idx = g.index.array, lowerTri = [], upperTri = [];
    for (let f = 0; f < idx.length; f += 3) {
      const low = C[idx[f] * 3 + 1] < top || C[idx[f + 1] * 3 + 1] < top || C[idx[f + 2] * 3 + 1] < top;
      (low ? lowerTri : upperTri).push(idx[f], idx[f + 1], idx[f + 2]);
    }
    const map = new Map(), verts = [];
    for (const i of lowerTri) if (!map.has(i)) { map.set(i, verts.length); verts.push(i); }
    const n = verts.length;
    this.n = n;
    // per point: grid cell, offset off the surface, blend weight; and its own skinning for the band
    this.cell = new Float32Array(n * 2); this.off = new Float32Array(n); this.w = new Float32Array(n);
    this.bindPos = new Float32Array(n * 3); this.si = new Uint16Array(n * 4); this.sw = new Float32Array(n * 4);
    const SI = g.attributes.skinIndex.array, SW = g.attributes.skinWeight.array, B = garment.bindMatrix;
    const restR = (r, c) => R[Math.min(rows - 1, r) * cols + (c % cols)] + 0.004 * H;
    for (let k = 0; k < n; k++) {
      const i = verts[k], x = C[i * 3], y = C[i * 3 + 1], z = C[i * 3 + 2];
      const cf = colOf(ang(x, z)), rf = rowOf(y);
      this.cell[k * 2] = cf; this.cell[k * 2 + 1] = rf;
      const c0 = Math.floor(cf), r0 = Math.floor(rf), fc = cf - c0, fr = rf - r0;
      const rr = (1 - fr) * ((1 - fc) * restR(r0, c0) + fc * restR(r0, c0 + 1)) + fr * ((1 - fc) * restR(r0 + 1, c0) + fc * restR(r0 + 1, c0 + 1));
      this.off[k] = Math.hypot(x, z) - rr;
      const t = Math.min(1, Math.max(0, (top - y) / blend)); this.w[k] = t * t * (3 - 2 * t);
      v.fromBufferAttribute(P, i).applyMatrix4(B).toArray(this.bindPos, k * 3);
      for (let j = 0; j < 4; j++) { this.si[k * 4 + j] = SI[i * 4 + j]; this.sw[k * 4 + j] = SW[i * 4 + j]; }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const uv = g.attributes.uv, luv = new Float32Array(n * 2);
    for (let k = 0; k < n; k++) { luv[k * 2] = uv.getX(verts[k]); luv[k * 2 + 1] = uv.getY(verts[k]); }
    lg.setAttribute('uv', new THREE.BufferAttribute(luv, 2));
    lg.setIndex(lowerTri.map((i) => map.get(i)));
    this.lower = new THREE.Mesh(lg, garment.material);
    this.lower.name = garment.name + ' (cloth)';
    this.lower.frustumCulled = false; this.lower.castShadow = true; this.lower.receiveShadow = true; this.lower.renderOrder = garment.renderOrder;
    this.fullIndex = g.index; g.setIndex(upperTri);
    ch.scene?.add(this.lower);
    this.ok = true;
    this._update();
  }

  _skinRef() {
    const sk = this.ch.body.skeleton, t = new THREE.Vector3(), o = new THREE.Vector3(), n = this.rows * this.cols;
    for (let i = 0; i < n; i++) skinPoint(sk, t.fromArray(this.refBind, i * 3), this.refSi.subarray(i * 4, i * 4 + 4), this.refSw.subarray(i * 4, i * 4 + 4), o).toArray(this.ref, i * 3);
  }

  // How much the garment follows the cloth: fully while standing, walking or dancing, not at all when
  // both thighs are near horizontal (sitting, squatting). There the coarse tube slides off the
  // knees between the legs, and the skinned shape, which follows the thighs, is the better one.
  _follow() {
    let down = 0;
    for (const c of this.ch.colliders) if (/^(Left|Right)UpLeg$/.test(c.bone)) down = Math.max(down, (c.a.y - c.b.y) / (c.a.distanceTo(c.b) || 1));
    const t = Math.min(1, Math.max(0, (down - 0.45) / 0.35));
    return t * t * (3 - 2 * t);
  }

  // every lower garment point: its skinned position plus the cloth's movement at its place on the tube
  _update() {
    const { rows, cols, n } = this, x = this.cloth.x;
    const follow = this._follow();
    const live = follow > 0 && this.cloth.cloth !== null && x; // DrapeGarment: null until the solver has it
    const pos = this.lower.geometry.attributes.position.array;
    const sk = this.ch.body.skeleton, tmp = new THREE.Vector3(), q = new THREE.Vector3();
    // the cloth's movement per particle (relative to the skinned tube), smoothed over the grid so
    // the detailed garment takes the swing and drape, not the coarse tube's small crumples
    const D = this._D || (this._D = new Float32Array(rows * cols * 3)), T = this._T || (this._T = new Float32Array(rows * cols * 3));
    if (live) {
      this._skinRef();
      const ref = this.ref, cap = 0.1 * this.ch.P.H;
      for (let i = 0; i < rows * cols * 3; i++) D[i] = x[i] - ref[i];
      for (let it = 0; it < 2; it++) {
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const i = (r * cols + c) * 3, l = (r * cols + (c + cols - 1) % cols) * 3, rr = (r * cols + (c + 1) % cols) * 3;
          const u = (Math.max(0, r - 1) * cols + c) * 3, d = (Math.min(rows - 1, r + 1) * cols + c) * 3;
          for (let j = 0; j < 3; j++) T[i + j] = D[i + j] * 0.4 + (D[l + j] + D[rr + j] + D[u + j] + D[d + j]) * 0.15;
        }
        D.set(T);
      }
      for (let i = 0; i < rows * cols * 3; i += 3) { const m = Math.hypot(D[i], D[i + 1], D[i + 2]); if (m > cap) { D[i] *= cap / m; D[i + 1] *= cap / m; D[i + 2] *= cap / m; } }
    }
    // legs: keep each point out of the skin (inner layers keep their depth under the outer one)
    const caps = this._legs || (this._legs = legProfiles(this.ch));
    const gap = 0.006 * this.ch.P.H / 1.7;
    for (let k = 0; k < n; k++) {
      skinPoint(sk, tmp.fromArray(this.bindPos, k * 3), this.si.subarray(k * 4, k * 4 + 4), this.sw.subarray(k * 4, k * 4 + 4), q);
      const w = live ? this.w[k] * follow : 0, o = this.off[k];
      if (w > 0) {
        const cf = this.cell[k * 2], rf = this.cell[k * 2 + 1], c0 = Math.floor(cf), r0 = Math.floor(rf), fc = cf - c0, fr = rf - r0;
        const r1 = Math.min(rows - 1, r0 + 1), ca = c0 % cols, cb = (c0 + 1) % cols;
        const i00 = (r0 * cols + ca) * 3, i01 = (r0 * cols + cb) * 3, i10 = (r1 * cols + ca) * 3, i11 = (r1 * cols + cb) * 3;
        const w00 = (1 - fr) * (1 - fc), w01 = (1 - fr) * fc, w10 = fr * (1 - fc), w11 = fr * fc;
        const dx = D[i00] * w00 + D[i01] * w01 + D[i10] * w10 + D[i11] * w11;
        const dy = D[i00 + 1] * w00 + D[i01 + 1] * w01 + D[i10 + 1] * w10 + D[i11 + 1] * w11;
        const dz = D[i00 + 2] * w00 + D[i01 + 2] * w01 + D[i10 + 2] * w10 + D[i11 + 2] * w11;
        q.x += dx * w; q.y += dy * w; q.z += dz * w;
        for (const L of caps) {
          const c = L.c, ax = c.a.x, ay = c.a.y, az = c.a.z, bx = c.b.x - ax, by = c.b.y - ay, bz = c.b.z - az;
          let t = ((q.x - ax) * bx + (q.y - ay) * by + (q.z - az) * bz) / (bx * bx + by * by + bz * bz || 1e-9);
          if (t < -0.15 || t > 1.05) continue;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = q.x - ax - bx * t, ey = q.y - ay - by * t, ez = q.z - az - bz * t, d = Math.hypot(ex, ey, ez);
          const R = Math.max(c.r, L.r[Math.min(L.r.length - 1, Math.floor(t * L.r.length))] + gap + Math.min(0, o));
          if (d < R && d > 1e-6) { const f = 1 + ((R / d) - 1) * w; q.set(ax + bx * t + ex * f, ay + by * t + ey * f, az + bz * t + ez * f); }
        }
      }
      pos[k * 3] = q.x; pos[k * 3 + 1] = q.y; pos[k * 3 + 2] = q.z;
    }
    this.lower.geometry.attributes.position.needsUpdate = true;
    this.lower.geometry.computeVertexNormals();
  }

  step(h, world) {
    this.cloth.step(h, world);
    if (this.cloth instanceof Cloth) { // position-based: a gentle pull back towards the skinned tube, so it can't sag or drift away
      this._skinRef();
      const x = this.cloth.x, im = this.cloth.invm, ref = this.ref, k = 1 - Math.pow(1 - 0.07, h * 120);
      for (let i = 0; i < im.length; i++) if (im[i]) for (let j = 0; j < 3; j++) x[i * 3 + j] += (ref[i * 3 + j] - x[i * 3 + j]) * k;
      this.cloth._updateMesh();
    }
  }
  // Called at the start of each render (scene.onBeforeRender, see main.js), in the pose being drawn.
  // The mesh's own onBeforeRender is too late: its geometry has been uploaded and its shadow drawn.
  beforeRender() { this._update(); }
  reset() { this.cloth.reset?.(); this.ready = this.cloth.ready; }
  dispose() {
    this.cloth?.dispose ? this.cloth.dispose() : this.cloth?.mesh.parent?.remove(this.cloth.mesh);
    if (this.lower) { this.lower.removeFromParent(); this.lower.geometry.dispose(); }
    if (this.fullIndex && this.garment.geometry) this.garment.geometry.setIndex(this.fullIndex);
    if (this.garment) delete this.garment.mhCloth;
  }
}
