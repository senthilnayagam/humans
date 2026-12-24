// The GNM body: Google's parametric human (GNM Body 4.0, Apache-2.0), packed by tools/gnm/convert.py.
// Builds the same thing buildMHBody does (skinned meshes on Mixamo-named bones, a cloth collider,
// a face rig with the 52 ARKit shapes), so motion, ragdoll, garments and cloth work on it unchanged.
//
// GNM has no named parameters. The sliders below are directions found by the packer from body
// measurements; one unit of every coefficient is one standard deviation of GNM's population.
// It models adults only: ages under 18 get an adult's proportions.
import * as THREE from 'three';
import { resolve, rng, clamp } from './params.js';
import { emit, loadMHAssets, attachProxy } from './mhbody.js';
import { FaceRig, faceNormals } from '../face/face.js';
import { ARKIT } from '../face/arkit.js';
import { makeGNMSkinMaterial, makeGNMEyeMaterial } from '../materials/gnmskin.js';

// u.gnm: { seed, variety, legs, <face slider>: -1..1 }
export const GNM_FACE = { faceWidth: 'face width', jawWidth: 'jaw width', jawLength: 'jaw length', chin: 'chin', cheeks: 'cheeks', noseWidth: 'nose width', noseLength: 'nose length', noseSize: 'nose size',
  mouthWidth: 'mouth width', lips: 'lips', eyeSize: 'eye size', eyeSpacing: 'eye spacing', browHeight: 'brow height', browRidge: 'brow ridge' };
// photo: the face found by src/face/photofit.js (coefficients from the body part on) or null; likeness: how strongly it applies
export const GNM_DEFAULTS = { seed: 1, variety: 0.6, legs: 0, photo: null, likeness: 1, ...Object.fromEntries(Object.keys(GNM_FACE).map((k) => [k, 0])) };

let assets = null;
// files are stored gzipped, unless the server already undid that (Content-Encoding)
export async function gunzip(raw) {
  const h = new Uint8Array(raw, 0, 2);
  return h[0] === 0x1f && h[1] === 0x8b ? new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : raw;
}
export function loadGNMAssets(base = import.meta.env.BASE_URL) {
  if (assets) return assets;
  assets = (async () => {
    const get = async (f) => { const r = await fetch(base + 'gnm/' + f); if (!r.ok) throw new Error(`GNM body: ${f} did not load (${r.status})`); return r; };
    const bin = async (f) => gunzip(await (await get(f)).arrayBuffer());
    const [meta, buf, fit, MH] = await Promise.all([get('body.json').then((r) => r.json()), bin('body.bin'), bin('mhfit.bin'), loadMHAssets(base)]);
    const A = { meta };
    for (const [k, s] of Object.entries(meta.sections)) { const T = { float32: Float32Array, uint8: Uint8Array, uint16: Uint16Array }[s.type]; A[k] = new T(buf, s.offset, s.bytes / T.BYTES_PER_ELEMENT); }
    const int16 = (b) => { const n = b.length / 2, q = new Int16Array(n); for (let i = 0; i < n; i++) q[i] = b[i] | (b[n + i] << 8); return q; };
    // the bases store each vertex as the difference from the one before (int16 wraps around)
    const undo = (q, nv) => { const L = nv * 3; for (let o = 0; o < q.length; o += L) for (let i = 3; i < L; i++) q[o + i] += q[o + i - 3]; return q; };
    A.basis = undo(int16(A.basis), meta.nV); A.faceBasis = undo(int16(A.faceBasis), A.headVerts.length); A.shapeDelta = int16(A.shapeDelta);
    // quads by surface; skin vertices renumbered 0..n-1
    const nq = A.quads.length / 4, kind = (f) => A.region[A.quads[f * 4]], skinQ = [], outQ = [], mouthQ = [], eyeQ = [];
    const all = (f, t) => { for (let k = 0; k < 4; k++) if (!t(A.region[A.quads[f * 4 + k]])) return false; return true; };
    for (let f = 0; f < nq; f++) {
      const r = kind(f);
      if (r === 2) continue;                                  // the eye's inside: the outside is painted instead
      if (r === 3) { eyeQ.push(f); continue; }
      if (r === 4 || r === 5 || r === 6 || all(f, (q) => q === 7)) { mouthQ.push(f); continue; }
      skinQ.push(f); if (all(f, (q) => q === 0)) outQ.push(f);
    }
    A.skin = surface(A, skinQ); A.mouth = surface(A, mouthQ); A.eye = surface(A, eyeQ);
    A.outer = new Uint32Array(outQ.length * 6);               // skin outside only (no eye sockets): what clothes are cut from
    outQ.forEach((f, i) => { const v = (k) => A.skin.of[A.quads[f * 4 + k]]; A.outer.set([v(0), v(1), v(2), v(0), v(2), v(3)], i * 6); });
 // where each MakeHuman vertex sits on this body (tools/gnm/fit_makehuman.py)
    const n = MH.meta.nKept; if (fit.byteLength !== n * 16 + meta.nV * 2) throw new Error('GNM body: mhfit.bin does not match the MakeHuman pack; run tools/gnm/fit_makehuman.py');
    A.fit = { MH, n, tri: new Uint16Array(fit, 0, n * 3), w: new Uint16Array(fit, n * 6, n * 2), off: new Int16Array(fit, n * 10, n * 3), back: new Uint16Array(fit, n * 16, meta.nV) };
    const order = meta.shapes.map((s) => s.name); if (ARKIT.some((n) => !order.includes(n))) throw new Error('GNM body: face shapes missing');
    return A;
  })();
  assets.catch(() => { assets = null; });                     // let a later build try again
  return assets;
}
function surface(A, faces) {
  const of = new Int32Array(A.meta.nV).fill(-1), list = [], quads = new Uint32Array(faces.length * 4), uv = new Float32Array(faces.length * 8);
  faces.forEach((f, i) => { for (let k = 0; k < 4; k++) {
    const v = A.quads[f * 4 + k]; if (of[v] < 0) { of[v] = list.length; list.push(v); }
    quads[i * 4 + k] = of[v]; uv[i * 8 + k * 2] = A.quadUV[(f * 4 + k) * 2] / 65535; uv[i * 8 + k * 2 + 1] = A.quadUV[(f * 4 + k) * 2 + 1] / 65535;
  } });
  const n = list.length, SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4);
  list.forEach((v, i) => { for (let c = 0; c < 4; c++) { SI[i * 4 + c] = A.skinIndex[v * 4 + c]; SW[i * 4 + c] = A.skinWeight[v * 4 + c] / 255; } });
  return { of, list, quads, uv, n, SI, SW };
}

// identity coefficients (in standard deviations) for the app's character parameters; the height is matched in shapeBody
export function gnmCoefficients(meta, u) {
  const c = new Float64Array(meta.K), g = { ...GNM_DEFAULTS, seed: u.seed ?? 1, ...(u.gnm || {}) };
  const add = (name, w) => { if (w) meta.controls[name].c.forEach((v, i) => { c[i] += v * w; }); };
  const fem = clamp(1 - 2 * (u.sex ?? 0.5), -1, 1);
  add('femaleBody', fem); add('femaleSize', fem * 1.4); add('femaleFace', fem);
  add('weight', ((u.fat ?? 0.4) - 0.72) * 2);                  // GNM's average is heavier than this app's 'average' build
  add('muscle', ((u.muscle ?? 0.4) - 0.4) * 1.5);
  if (fem > 0) add('bust', ((u.breast ?? 0.5) - 0.5) * 1.8 * fem);
  add('belly', ((u.belly ?? 0.25) - 0.25) * 1.4); add('hips', ((u.hips ?? 0.5) - 0.5) * 1.6); add('shoulders', ((u.shoulders ?? 0.5) - 0.5) * 2);
  if (g.photo) { const [s, n] = meta.parts.face; for (let i = 0; i < n; i++) c[s + i] = g.photo[s - meta.parts.body[0] + i] * g.likeness; } // instead of the typical face for the sex
  add('legs', g.legs); for (const k of Object.keys(GNM_FACE)) add(k, g[k]);
  // individual variation: a random person, less so in build (the sliders set that) than in the face
  const R = rng(Math.imul((g.seed | 0) + 1, 2654435761)); for (let i = 0; i < 8; i++) R();
  const normal = () => Math.sqrt(-2 * Math.log(1 - R() * 0.999999)) * Math.cos(2 * Math.PI * R());
  for (const [p, amt] of [['skel', 0.35], ['body', 0.35], ['face', g.photo ? 0 : 1]]) { const [s, n] = meta.parts[p]; for (let i = 0; i < n; i++) { const r = clamp(normal(), -2.5, 2.5) * amt * g.variety; if (!(p === 'body' && i === 0)) c[s + i] += r; } }
  return c;
}
function shapeBody(A, u) {
  const { meta } = A, { nV, K } = meta, nB = meta.parts.face[0], L = nV * 3, H = A.headVerts, nH = H.length;
  const pos = new Float32Array(A.base), joints = new Float32Array(A.joints), nJ3 = joints.length;
  const apply = (c) => {
    for (let k = 0; k < K; k++) {
      const s = c[k] * meta.step; if (Math.abs(s) < 1e-10) continue;
      if (k < nB) { const o = k * L; for (let i = 0; i < L; i++) pos[i] += s * A.basis[o + i]; }
      else { const o = (k - nB) * nH * 3; for (let i = 0; i < nH; i++) { const v = H[i] * 3; pos[v] += s * A.faceBasis[o + i * 3]; pos[v + 1] += s * A.faceBasis[o + i * 3 + 1]; pos[v + 2] += s * A.faceBasis[o + i * 3 + 2]; } }
      for (let i = 0; i < nJ3; i++) joints[i] += c[k] * A.jointBasis[k * nJ3 + i];
    }
  };
  const span = () => { let a = Infinity, b = -Infinity; for (let i = 1; i < L; i += 3) { if (pos[i] < a) a = pos[i]; if (pos[i] > b) b = pos[i]; } return [a, b]; };
  const c0 = gnmCoefficients(meta, u); apply(c0);
  if (u.gnm?.photo) keepFace(A, pos, joints, c0, u.gnm);
  // tall and short people are not scaled copies: reach the height along GNM's stature direction
  // within the adult range, and scale only for the rest
  seatTeeth(A, pos);
  let [lo, hi] = span();
  const st = clamp((u.height - (hi - lo)) / 0.097, -2.5, 2.5); apply(meta.controls.stature.c.map((v) => v * st));
  [lo, hi] = span();
  const s = u.height / (hi - lo), cx = joints[0], cz = joints[2]; // feet on the ground, centred on the hips
  for (const a of [pos, joints]) for (let i = 0; i < a.length; i += 3) { a[i] = (a[i] - cx) * s; a[i + 1] = (a[i + 1] - lo) * s; a[i + 2] = (a[i + 2] - cz) * s; }
  return { pos, joints, s };
}

// Part of a face (fuller or leaner, more or less masculine) is in GNM's body components, which the
// body sliders set. A photo's face keeps its own: the difference is added to the head and fades out
// down the neck, measured from the neck so that the head stays on it.
function keepFace(A, pos, joints, c, g) {
  const { meta } = A, L = meta.nV * 3, [b0, n] = meta.parts.body, D = new Float32Array(L), DJ = new Float32Array(joints.length), T = A.base;
  for (let k = 0; k < n; k++) { const w = g.photo[k] * (g.likeness ?? 1) - c[b0 + k], s = w * meta.step, o = (b0 + k) * L; for (let i = 0; i < L; i++) if (T[i - i % 3 + 1] > 1.36) D[i] += s * A.basis[o + i]; for (let i = 0; i < DJ.length; i++) DJ[i] += w * A.jointBasis[(b0 + k) * DJ.length + i]; }
  const m = [0, 0, 0]; let q = 0; for (let v = 0; v < meta.nV; v++) if (A.region[v] === 0 && T[v * 3 + 1] > 1.41 && T[v * 3 + 1] < 1.45 && Math.abs(T[v * 3]) < 0.09) { q++; for (let k = 0; k < 3; k++) m[k] += D[v * 3 + k]; }
  const mask = (y) => { const t = clamp((y - 1.39) / 0.08, 0, 1); return t * t * (3 - 2 * t); };
  for (let i = 0; i < L; i++) { const w = mask(T[i - i % 3 + 1]); if (w) pos[i] += w * (D[i] - m[i % 3] / q); }
  for (let i = 0; i < DJ.length; i++) { const w = mask(A.joints[i - i % 3 + 1]); if (w) joints[i] += w * (DJ[i] - m[i % 3] / q); }
}

// The face components reshape the jaw but hardly the teeth, so on a receding or narrow jaw the gums
// would come through the skin when the mouth stretches. Each half of the set follows the skin in
// front of it: back (never forward) and narrower (never wider).
function seatTeeth(A, pos) {
  const T = A.base, R = A.region;
  if (!A.jaws) {
    const mouthY = 1.531, set = (lower) => {               // template heights: between the lips
      const own = [], skin = [], side = [];
      for (let v = 0; v < A.meta.nV; v++) {
        const x = Math.abs(T[v * 3]), y = T[v * 3 + 1], z = T[v * 3 + 2];
        if (R[v] >= 4 && R[v] <= 6 && (lower ? R[v] === 6 || y < mouthY : R[v] !== 6 && y >= mouthY)) own.push(v);
        if (R[v] || (lower ? y > 1.522 || y < 1.498 : y < 1.543 || y > 1.553)) continue;
        if (x < 0.022 && z > 0.12) skin.push(v); if (x > 0.03 && x < 0.05 && z > 0.09) side.push(v);
      }
      return { own, skin, side };
    };
    A.jaws = [set(true), set(false)];
  }
  for (const { own, skin, side } of A.jaws) {
    let dz = 0, tz = 0, w0 = 0, w1 = 0;
    for (const v of skin) dz += (pos[v * 3 + 2] - T[v * 3 + 2]) / skin.length;
    for (const v of own) tz += (pos[v * 3 + 2] - T[v * 3 + 2]) / own.length;
    for (const v of side) { w0 += Math.abs(T[v * 3]); w1 += Math.abs(pos[v * 3]); }
    const back = Math.min(0, dz - tz), k = clamp(w1 / w0, 0.85, 1);
    for (const v of own) {
      pos[v * 3] *= k; pos[v * 3 + 2] += back;
      const deep = R[v] === 5 ? clamp((Math.abs(T[v * 3 + 1] - 1.535) - 0.013) / 0.008, 0, 1) : 0; // gums far from the lips never show
      pos[v * 3] *= 1 - 0.08 * deep; pos[v * 3 + 2] -= 0.003 * deep;
    }
  }
}

const PART = { hips: 'Hips', spine_1: 'Spine', spine_2: 'Spine1', spine_3: 'Spine2', neck: 'Neck', head: 'Head', eye: 'Eye', shoulder: 'Shoulder', arm: 'Arm', elbow: 'ForeArm', hand: 'Hand', leg: 'UpLeg', knee: 'Leg', foot: 'Foot', toe_base: 'ToeBase' };
export function mixamoName(n) {
  if (PART[n]) return PART[n];
  const [, side, rest] = n.match(/^(left|right)_(.+)$/), S = side === 'left' ? 'Left' : 'Right', f = rest.match(/^hand_([a-z]+)_(\d)$/);
  return S + (f ? 'Hand' + f[1][0].toUpperCase() + f[1].slice(1) + f[2] : PART[rest]);
}

const pick = (src, v, n) => { const o = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) o[i * 3 + c] = src[v[i] * 3 + c]; return o; };
function geometry(s) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(s.position, 3)); g.setAttribute('normal', new THREE.BufferAttribute(s.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(s.uv, 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(s.skinIndex, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(s.skinWeight, 4));
  g.setIndex(new THREE.BufferAttribute(s.index, 1));
  return g;
}
// On some faces the closing lid would cut through the front of the eyeball: keep it just outside,
// both closed and half way. d: the blink shape's offsets from `base`.
function clearEyes(A, pos, centres, s) {
  const BINS = 24, prof = centres.map((c, e) => { // how far the eyeball reaches, by angle from straight ahead
    const r = new Float32Array(BINS + 1);
    for (const v of A.eye.list) { const x = pos[v * 3] - c.x, y = pos[v * 3 + 1] - c.y, z = pos[v * 3 + 2] - c.z; if ((pos[v * 3] > 0 ? 0 : 1) !== e) continue; const l = Math.hypot(x, y, z), b = Math.min(BINS, Math.floor(Math.acos(clamp(z / l, -1, 1)) / 0.07)); for (let k = Math.max(0, b - 3); k <= Math.min(BINS, b + 3); k++) r[k] = Math.max(r[k], l); } // wide enough for a look to the side
    return r;
  });
  return (base, d, src) => {
    for (let i = 0; i < d.length; i += 3) {
      if (A.region[src[i / 3]] !== 0) continue;               // not the lid's inside, which belongs against the eye
      if (!d[i] && !d[i + 1] && !d[i + 2]) continue;
      const e = base[i] > 0 ? 0 : 1, c = centres[e];
      for (const t of [0.5, 1, 0.75]) {
        const x = base[i] + t * d[i] - c.x, y = base[i + 1] + t * d[i + 1] - c.y, z = base[i + 2] + t * d[i + 2] - c.z, l = Math.hypot(x, y, z); if (z <= 0 || l > 0.03 * s) continue;
        const b = Math.floor(Math.acos(z / l) / 0.07), need = (b <= BINS ? prof[e][b] : 0) + 0.0005 * s - l; if (need <= 0 || need > 0.006 * s) continue;
        d[i] += x / l * need / t; d[i + 1] += y / l * need / t; d[i + 2] += z / l * need / t;
      }
    }
  };
}
// 52 morph targets on render vertices; src[i] = the GNM vertex behind render vertex i
function addShapes(g, A, src, scale, lids) {
  const n = src.length, base = g.attributes.position.array, idx = g.index.array, first = new Int32Array(A.meta.nV).fill(-1), next = new Int32Array(n);
  for (let i = 0; i < n; i++) { next[i] = first[src[i]]; first[src[i]] = i; }
  // normals are summed over the vertices behind the render vertices, so UV seams don't show
  const weld = new Uint32Array(idx.length); for (let i = 0; i < idx.length; i++) weld[i] = first[src[idx[i]]];
  const n0 = faceNormals(base, weld, n), byName = new Map(A.meta.shapes.map((s) => [s.name, s]));
  g.morphAttributes.position = []; g.morphAttributes.normal = []; g.morphTargetsRelative = true;
  const k = A.meta.faceStep * scale;
  for (const name of ARKIT) {
    const s = byName.get(name), d = new Float32Array(n * 3); let any = false;
    for (let j = s.start; j < s.start + s.n; j++) for (let i = first[A.shapeIndex[j]]; i >= 0; i = next[i]) { any = true; for (let c = 0; c < 3; c++) d[i * 3 + c] = A.shapeDelta[j * 3 + c] * k; }
    if (lids && name.startsWith('eyeBlink')) lids(base, d, src);
    const nd = new Float32Array(n * 3);
    if (any) {
      const P = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) P[i] = base[i] + d[i];
      const n1 = faceNormals(P, weld, n); for (let i = 0; i < n; i++) { const r = first[src[i]]; for (let c = 0; c < 3; c++) nd[i * 3 + c] = n1[r * 3 + c] - n0[r * 3 + c]; }
    }
    const a = new THREE.BufferAttribute(d, 3); a.name = name;
    g.morphAttributes.position.push(a); g.morphAttributes.normal.push(new THREE.BufferAttribute(nd, 3));
  }
}

export async function buildGNMBody(u) {
  const A = await loadGNMAssets(), { meta } = A, ph = u.gnm?.photo;
  if (ph && !(Array.isArray(ph) && ph.length === meta.K - meta.parts.body[0] && ph.every((x) => Number.isFinite(x) && Math.abs(x) <= 5))) throw new Error('the photo face in this file is damaged');
  const [{ pos, joints, s }, skinMat] = [shapeBody(A, u), await makeGNMSkinMaterial(u, A)];

  // skeleton: identity rest rotations, like the other bodies
  const at = (i) => new THREE.Vector3().fromArray(joints, i * 3), byName = {}, bones = [];
  const bone = (name, parent, p, pp) => { const b = new THREE.Bone(); b.name = name; byName[name] = b; bones.push(b); if (parent) { parent.add(b); b.position.copy(p).sub(pp); } else b.position.copy(p); };
  meta.joints.forEach((j, i) => bone(mixamoName(j.name), j.parent >= 0 ? bones[j.parent] : null, at(i), j.parent >= 0 ? at(j.parent) : null));
  const J = (n) => at(bones.indexOf(byName[n]));
  const hd = J('Head'); bone('HeadTop_End', byName.Head, new THREE.Vector3(hd.x, u.height, hd.z), hd);
  for (const S of ['Left', 'Right']) {                       // tip of the foot: its front-most vertex
    const t = J(S + 'ToeBase'), sg = S === 'Left' ? 1 : -1; let z = t.z;
    for (let i = 0; i < meta.nV; i++) if (pos[i * 3] * sg > 0 && pos[i * 3 + 1] < 0.06 * u.height && pos[i * 3 + 2] > z) z = pos[i * 3 + 2];
    bone(S + 'Toe_End', byName[S + 'ToeBase'], new THREE.Vector3(t.x, t.y, z), t);
  }
  const root = byName.Hips, skeleton = new THREE.Skeleton(bones);

  // skin: one welded surface; the faces any shape moves go to a separate head mesh with the morph targets
  const K = A.skin, surf = emit(K.n, pick(pos, K.list, K.n), K.SI, K.SW, K.quads, K.uv, new Uint8Array(K.n));
  const map = surf.weld.renderMap, moving = A.moving || (A.moving = movingSkin(A));
  const bodyI = [], headI = []; for (let f = 0; f < surf.index.length; f += 3) { const t = [surf.index[f], surf.index[f + 1], surf.index[f + 2]]; (t.some((r) => moving[map[r]]) ? headI : bodyI).push(...t); }
  const seen = new Int32Array(map.length).fill(-1), list = []; for (const r of headI) if (seen[r] < 0) { seen[r] = list.length; list.push(r); }
  const take = (a, k) => { const o = new a.constructor(list.length * k); list.forEach((r, i) => { for (let c = 0; c < k; c++) o[i * k + c] = a[r * k + c]; }); return o; };
  const headGeo = geometry({ position: take(surf.position, 3), normal: take(surf.normal, 3), uv: take(surf.uv, 2), skinIndex: take(surf.skinIndex, 4), skinWeight: take(surf.skinWeight, 4), index: new Uint32Array(headI.map((r) => seen[r])) });
  addShapes(headGeo, A, list.map((r) => K.list[map[r]]), s, clearEyes(A, pos, [J('LeftEye'), J('RightEye')], s));
  surf.index = new Uint32Array(bodyI);
  const weld = { ...surf.weld, index: A.outer };

  const skinned = (name, geo, mat, shadow = true) => { const m = new THREE.SkinnedMesh(geo, mat); m.name = name; m.castShadow = m.receiveShadow = shadow; m.frustumCulled = false; return m; };
  const main = skinned('Body', geometry(surf), skinMat); main.geometry.computeBoundingSphere();
  main.add(root); root.updateMatrixWorld(true); main.bind(skeleton);
  const headMesh = skinned('Head', headGeo, skinMat); headMesh.bind(skeleton, main.bindMatrix);

  // eyes: painted on the outer surface, seen from the front
  const E = A.eye, es = emit(E.n, pick(pos, E.list, E.n), E.SI, E.SW, E.quads, E.uv, new Uint8Array(E.n)), cL = J('LeftEye'), cR = J('RightEye'), R = meta.eye.radius * s;
  for (let i = 0; i < es.position.length / 3; i++) {
    const c = es.position[i * 3] > 0 ? cL : cR; let x = (es.position[i * 3] - c.x) / R, y = (es.position[i * 3 + 1] - c.y) / R; const l = Math.hypot(x, y);
    if ((es.position[i * 3 + 2] < c.z || l > 0.98) && l > 1e-6) { x *= 0.98 / l; y *= 0.98 / l; }
    es.uv[i * 2] = 0.5 + x / 2; es.uv[i * 2 + 1] = 0.5 + y / 2;
  }
  const eyes = skinned('Eyes', geometry(es), makeGNMEyeMaterial(u.eyes || 'brown', meta.eye.iris / meta.eye.radius)); eyes.castShadow = false; eyes.bind(skeleton, main.bindMatrix);

  // teeth, gums, tongue and mouth lining, coloured per vertex
  const Q = A.mouth, ms = emit(Q.n, pick(pos, Q.list, Q.n), Q.SI, Q.SW, Q.quads, Q.uv, new Uint8Array(Q.n)), mg = geometry(ms), msrc = Array.from(ms.weld.renderMap, (w) => Q.list[w]);
  const tint = { 4: new THREE.Color('#e9e2d2'), 5: new THREE.Color('#a8504e'), 6: new THREE.Color('#b05a58'), 7: new THREE.Color('#5a2423') }, col = new Float32Array(msrc.length * 3);
  msrc.forEach((v, i) => (tint[A.region[v]] || tint[7]).toArray(col, i * 3));
  mg.setAttribute('color', new THREE.BufferAttribute(col, 3)); addShapes(mg, A, msrc, s);
  const mouth = skinned('Mouth', mg, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.35, clearcoat: 0.5, clearcoatRoughness: 0.3 })); mouth.castShadow = false; mouth.bind(skeleton, main.bindMatrix);

  // cloth collider: the skin without forearms, hands (they snag skirts), feet and the face's fine detail
  const skip = bones.map((b) => /ForeArm|Hand|Foot|Toe/.test(b.name)), cidx = [];
  for (let f = 0; f < A.outer.length; f += 3) { const t = [A.outer[f], A.outer[f + 1], A.outer[f + 2]]; if (!t.every((v) => skip[K.SI[v * 4]])) cidx.push(...t); }
  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(weld.P), 3)); cg.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(K.SI), 4)); cg.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(K.SW), 4));
  cg.setIndex(cidx);
  const collider = new THREE.SkinnedMesh(cg, new THREE.MeshBasicMaterial({ visible: false })); collider.name = 'ClothCollider'; collider.visible = false; collider.frustumCulled = false; collider.bind(skeleton, main.bindMatrix);

  const container = new THREE.Group(); container.name = 'GNMBody'; container.add(collider, main, eyes, headMesh, mouth); container.updateMatrixWorld(true);
  const body = { mesh: container, mh: fitMakeHuman(A, pos, s, u.height, bones, main.bindMatrix), skeleton, bones, main, extras: [eyes, headMesh, mouth], collider, weld, isGLB: true, isGNM: true, proxies: {},
    eyeBones: { L: byName.LeftEye, R: byName.RightEye }, neckBones: [byName.Neck, byName.Head], headMesh };
  body.face = new FaceRig(body); body.face.meshes.push(headMesh, mouth);
  body.gaze = 0.75;                                          // GNM's eye opening is lower than MakeHuman's
  const lashes = await attachProxy(body, 'eyelashes', 'eyelashes01', { color: '#120c0a' });
  if (lashes) foldLashes(A, pos, lashes);
  // GNM's neck joint is at the base of the neck; collars and head size are measured from mid-neck
  return { body, P: { ...resolve({ ...u, age: Math.max(18, u.age ?? 30) }), neckLine: 0.45 } };
}
// What MakeHuman hair, clothes and lashes are fitted to: MakeHuman's vertices laid on this body,
// with this body's skin weights and face shapes.
function fitMakeHuman(A, pos, s, height, bones, bindMatrix) {
  const { MH, n, tri, w, off, back } = A.fit, W = (i, k) => (k ? w[i * 2 + k - 1] / 65535 : 1 - (w[i * 2] + w[i * 2 + 1]) / 65535);
  const p = new Float32Array(n * 3), OFF = 5e-5 * s;
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) p[i * 3 + c] = W(i, 0) * pos[tri[i * 3] * 3 + c] + W(i, 1) * pos[tri[i * 3 + 1] * 3 + c] + W(i, 2) * pos[tri[i * 3 + 2] * 3 + c] + off[i * 3 + c] * OFF;
  if (!A.fit.skin) { // the same for every character
    const index = new Uint16Array(n * 4), weight = new Float32Array(n * 4), byName = new Map(bones.map((b, i) => [b.name, i]));
    for (let i = 0; i < n; i++) {
      const acc = new Map();
      if (Math.hypot(off[i * 3], off[i * 3 + 1], off[i * 3 + 2]) * 5e-5 < 0.02) for (let k = 0; k < 3; k++) for (let c = 0; c < 4; c++) { const v = tri[i * 3 + k] * 4 + c; acc.set(A.skinIndex[v], (acc.get(A.skinIndex[v]) || 0) + W(i, k) * A.skinWeight[v] / 255); }
      else for (let c = 0; c < 4; c++) { const b = byName.get(MH.meta.bones[MH.skinIndex[i * 4 + c]].name); acc.set(b, (acc.get(b) || 0) + MH.skinWeight[i * 4 + c] / 255); } // off the body: MakeHuman's own weights
      const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4), t = top.reduce((a, q) => a + q[1], 0) || 1;
      top.forEach(([b, v], c) => { index[i * 4 + c] = b; weight[i * 4 + c] = v / t; });
    }
    A.fit.skin = Object.assign(Object.create(MH), { skinIndex: index, skinWeight: weight });
  }
  const byShape = new Map(A.meta.shapes.map((q) => [q.name, q])), dense = new Float32Array(A.meta.nV * 3), k0 = A.meta.faceStep * s;
  const shapes = ARKIT.map((name) => {
    const q = byShape.get(name), d = new Float32Array(n * 3); dense.fill(0);
    for (let j = q.start; j < q.start + q.n; j++) for (let c = 0; c < 3; c++) dense[A.shapeIndex[j] * 3 + c] = A.shapeDelta[j * 3 + c] * k0;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const v = tri[i * 3 + k] * 3, x = W(i, k); d[i * 3] += x * dense[v]; d[i * 3 + 1] += x * dense[v + 1]; d[i * 3 + 2] += x * dense[v + 2]; }
    return d;
  });
  const list = A.skin.list;
  return { pos: p, remap: bones.map((_, i) => i), head: bones.findIndex((b) => b.name === 'Head'), bindMatrix, A: A.fit.skin, shapes, height,
    skinMask: (m) => { const o = new Float32Array(list.length * 3); list.forEach((v, i) => { o[i * 3] = m[back[v] * 3]; }); return o; } };
}
// The lashes' blink shape only moves them with the lid; closed lids point them down as well. The
// upper lashes turn about the lid edge (skin next to the eye socket).
function foldLashes(A, pos, mesh) {
  if (!A.lidEdge) {
    const e = new Set(); for (let f = 0; f < A.quads.length; f += 4) { const q = [0, 1, 2, 3].map((k) => A.quads[f + k]); if (q.some((v) => A.region[v] === 1) && q.some((v) => A.region[v] === 0)) for (const v of q) if (A.region[v] === 0) e.add(v); }
    A.lidEdge = [...e];
  }
  const P = mesh.geometry.attributes.position, mid = {}, t = -1.15, cs = Math.cos(t), sn = Math.sin(t);
  for (const S of [1, -1]) { const e = A.lidEdge.filter((v) => pos[v * 3] * S > 0); mid[S] = e.reduce((a, v) => a + pos[v * 3 + 1], 0) / e.length; }
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i), S = x > 0 ? 1 : -1; let best = Infinity, r = -1;
    for (const v of A.lidEdge) { if (pos[v * 3] * S < 0) continue; const d = (pos[v * 3] - x) ** 2 * 4 + (pos[v * 3 + 1] - y) ** 2 + (pos[v * 3 + 2] - z) ** 2; if (d < best) { best = d; r = v; } }
    if (r < 0 || pos[r * 3 + 1] < mid[S]) continue;          // lower lashes stay
    const oy = y - pos[r * 3 + 1], oz = z - pos[r * 3 + 2], a = mesh.geometry.morphAttributes.position[ARKIT.indexOf(S > 0 ? 'eyeBlinkLeft' : 'eyeBlinkRight')];
    a.setY(i, a.getY(i) + oy * cs + oz * sn - oy); a.setZ(i, a.getZ(i) - oy * sn + oz * cs - oz);
  }
}
function movingSkin(A) {
  const m = new Uint8Array(A.skin.n); for (const v of A.shapeIndex) if (A.skin.of[v] >= 0) m[A.skin.of[v]] = 1; return m;
}
