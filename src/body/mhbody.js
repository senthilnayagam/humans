// Realistic body: the MakeHuman base mesh (CC0) shaped by its macro targets (age, gender,
// muscle, weight, height, breast, ethnic mix), skinned to its Mixamo rig. Assets are made by
// tools/mh/convert.py: public/mh/body.json + body.bin (gzipped sections; the targets are an
// SVD basis quantised to 0.1 mm).
//
// The result looks like an imported GLB to the rest of the app (see io/glb.js setupImported),
// so garments, cloth, ragdoll and locomotion work on it unchanged.
import * as THREE from 'three';
import { makeHairDynamics } from './hairdyn.js';
import { GROWN, isGrown, growHair } from './hairgrow.js';
import { goodHairline } from '../face/browline.js';
import { resolve, defaultHeight, clamp } from './params.js';
import { makeMHSkinMaterial, makeMHEyeMaterial, makeProxyMaterial, dyeClothes } from '../materials/mhskin.js';
import { decodeFace, faceShapes, splitHead, proxyShapes, FaceRig } from '../face/face.js';

let assets = null;
export function loadMHAssets(base = import.meta.env.BASE_URL) {
  if (assets) return assets;
  assets = (async () => {
    const meta = await (await fetch(base + 'mh/body.json')).json();
    // body.bin is gzipped; a server may already have undone that (Content-Encoding), so check the magic
    const raw = await (await fetch(base + 'mh/body.bin')).arrayBuffer();
    const head = new Uint8Array(raw, 0, 2);
    const buf = head[0] === 0x1f && head[1] === 0x8b
      ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      : raw;
    const get = (name) => {
      const s = meta.sections[name];
      const T = { float32: Float32Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array }[s.type];
      return new T(buf, s.offset, s.bytes / T.BYTES_PER_ELEMENT);
    };
    const A = { meta };
    for (const k of Object.keys(meta.sections)) A[k] = get(k);
    // basis: two byte planes (low, high) -> int16
    const n = A.basis.length / 2, lo = A.basis.subarray(0, n), hi = A.basis.subarray(n);
    const q = new Int16Array(n);
    for (let i = 0; i < n; i++) q[i] = lo[i] | (hi[i] << 8);
    A.q = q;
    A.tIndex = new Map(meta.targets.map((t, i) => [t, i]));
    if (meta.face) {
      const r = await (await fetch(base + 'mh/face.bin')).arrayBuffer(), h = new Uint8Array(r, 0, 2);
      const fb = h[0] === 0x1f && h[1] === 0x8b ? await new Response(new Blob([r]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : r;
      A.face = decodeFace(meta.face, fb);
    }
    return A;
  })();
  return assets;
}

// ---------------------------------------------------------------- MakeHuman macro weights
const tri = (v) => (v < 0.5 ? { min: 1 - v / 0.5, average: v / 0.5, max: 0 } : { min: 0, average: (1 - v) / 0.5, max: (v - 0.5) / 0.5 });
export function macroWeights({ gender, age, muscle, weight, height, cup, firmness, race }) {
  const G = { female: 1 - gender, male: gender };
  let A;
  if (age < 0.1875) A = { baby: 1 - age / 0.1875, child: age / 0.1875, young: 0, old: 0 };
  else if (age < 0.5) { const c = (0.5 - age) / (0.5 - 0.1875); A = { baby: 0, child: c, young: 1 - c, old: 0 }; }
  else { const y = (1 - age) / 0.5; A = { baby: 0, child: 0, young: y, old: 1 - y }; }
  const Mu = tri(muscle), W = tri(weight), C = tri(cup), F = tri(firmness);
  const Hh = { maxheight: Math.max(0, height - 0.5) * 2, minheight: Math.max(0, 0.5 - height) * 2 };
  const w = {};
  for (const [r, rv] of Object.entries(race)) for (const [g, gv] of Object.entries(G)) for (const [a, av] of Object.entries(A)) w[`${r}-${g}-${a}`] = rv * gv * av;
  for (const [g, gv] of Object.entries(G)) for (const [a, av] of Object.entries(A)) {
    if (!gv || !av) continue;
    for (const [m, mv] of Object.entries(Mu)) for (const [ww, wv] of Object.entries(W)) {
      const base = gv * av * mv * wv; if (!base) continue;
      w[`universal-${g}-${a}-${m}muscle-${ww}weight`] = base;
      for (const [h, hv] of Object.entries(Hh)) if (hv) w[`${g}-${a}-${m}muscle-${ww}weight-${h}`] = base * hv;
      if (g === 'female') for (const [c, cv] of Object.entries(C)) for (const [f, fv] of Object.entries(F)) if (cv * fv) w[`female-${a}-${m}muscle-${ww}weight-${c}cup-${f}firmness`] = base * cv * fv;
    }
  }
  return w;
}

// years -> MakeHuman age (0: 1 year, 0.1875: 11, 0.5: 25, 1: 90)
export function mhAge(years) {
  if (years < 11) return clamp((years - 1) / 10, 0, 1) * 0.1875;
  if (years < 25) return 0.1875 + (years - 11) / 14 * 0.3125;
  return Math.min(1, 0.5 + (years - 25) / 65 * 0.5);
}

export const DEFAULT_RACE = { caucasian: 0.55, african: 0.3, asian: 0.15 };

// user params (as for the procedural body) -> MakeHuman macro values
export function mhParams(u) {
  const H0 = defaultHeight(u.age, u.sex);
  const race = { ...DEFAULT_RACE, ...(u.race || {}) };
  const t = race.caucasian + race.african + race.asian || 1;
  for (const k of Object.keys(race)) race[k] /= t;
  return {
    gender: clamp(u.sex, 0, 1), age: mhAge(u.age), muscle: clamp(u.muscle, 0, 1), weight: clamp(0.2 + u.fat * 0.75, 0, 1),
    height: clamp(0.5 + (u.height / H0 - 1) * 3, 0, 1), cup: clamp(u.breast, 0, 1), firmness: 0.5, race,
  };
}

// ---------------------------------------------------------------- build
export async function buildMHBody(u) {
  const A = await loadMHAssets();
  const { meta } = A;
  const N = meta.nKept, K = meta.K, step = meta.step;
  const w = macroWeights(mhParams(u));
  // coefficients
  const a = new Float64Array(K);
  for (const [name, wt] of Object.entries(w)) {
    if (!wt) continue;
    const ti = A.tIndex.get(name); if (ti === undefined) continue;
    for (let k = 0; k < K; k++) a[k] += wt * A.coef[ti * K + k];
  }
  const pos = new Float32Array(A.base);
  const L = N * 3;
  for (let k = 0; k < K; k++) {
    const s = a[k] * step; if (Math.abs(s) < 1e-9) continue;
    const off = k * L;
    for (let i = 0; i < L; i++) pos[i] += s * A.q[off + i];
  }
  // feet on the ground, scaled to the requested height
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < meta.nBody; i++) { const y = pos[i * 3 + 1]; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const s = u.height / (maxY - minY);
  for (let i = 0; i < N; i++) { pos[i * 3] *= s; pos[i * 3 + 1] = (pos[i * 3 + 1] - minY) * s; pos[i * 3 + 2] *= s; }

  // centred on the hip joint, like the procedural body (garment and skirt sections measure around the y axis)
  {
    const hb = meta.bones.find((b) => b.name === 'Hips').head;
    let cx = 0, cz = 0; for (const i of hb) { cx += pos[i * 3]; cz += pos[i * 3 + 2]; }
    cx /= hb.length; cz /= hb.length;
    for (let i = 0; i < N; i++) { pos[i * 3] -= cx; pos[i * 3 + 2] -= cz; }
  }
  // face shapes (ARKit set from MakeHuman expression units) on the shaped, scaled body
  const shapes = A.face ? faceShapes(A.face, pos, N, mhParams(u).race, s, u.height) : null;
  // skeleton: joints are means of (morphed) vertices; identity rest rotations like the procedural rig
  const mean = (ids) => { const v = new THREE.Vector3(); for (const i of ids) v.x += pos[i * 3], v.y += pos[i * 3 + 1], v.z += pos[i * 3 + 2]; return v.multiplyScalar(1 / ids.length); };
  const joints = meta.bones.map((b) => ({ name: b.name, parent: b.parent, head: mean(b.head), tail: mean(b.tail) }));
  const hasChild = new Set(joints.map((j) => j.parent));
  const ends = { Head: 'HeadTop_End', LeftToeBase: 'LeftToe_End', RightToeBase: 'RightToe_End' };
  for (const j of [...joints]) {
    if (hasChild.has(j.name)) continue;
    const end = ends[j.name] || (/Hand\w+3$/.test(j.name) ? j.name.replace(/3$/, '4') : null);
    if (end) joints.push({ name: end, parent: j.name, head: j.tail.clone(), tail: j.tail.clone() });
  }
  if (A.face) for (const [S, g] of [['Left', 'joint-l-eye'], ['Right', 'joint-r-eye']]) {
    const c = mean(A.face.groups[g]);
    joints.push({ name: S + 'Eye', parent: 'Head', head: c, tail: c.clone().add(new THREE.Vector3(0, 0, 0.02)) });
  }
  const byName = {}, bones = [];
  for (const j of joints) {
    const bone = new THREE.Bone(); bone.name = j.name; byName[j.name] = bone; bones.push(bone);
    if (j.parent) { byName[j.parent].add(bone); bone.position.copy(j.head).sub(joints.find((p) => p.name === j.parent).head); } else bone.position.copy(j.head);
  }
  const root = byName.Hips;

  const boneIndex = new Map(bones.map((b, i) => [b.name, i]));
  const remap = meta.bones.map((b) => boneIndex.get(b.name));
  const sub = (u.subdiv ?? 1) > 0;
  const surf = sub ? catmullClark(pos, A.quadV, A.quadT, A.vt, A.skinIndex, A.skinWeight, meta.nBody, A.nipple) : flatQuads(pos, A.quadV, A.quadT, A.vt, A.skinIndex, A.skinWeight, A.nipple);
  const bodyGeo = new THREE.BufferGeometry();
  bodyGeo.setAttribute('position', new THREE.BufferAttribute(surf.position, 3));
  bodyGeo.setAttribute('normal', new THREE.BufferAttribute(surf.normal, 3));
  bodyGeo.setAttribute('uv', new THREE.BufferAttribute(surf.uv, 2));
  const si = surf.skinIndex; for (let i = 0; i < si.length; i++) si[i] = remap[si[i]];
  const wsi = surf.weld.SI; for (let i = 0; i < wsi.length; i++) wsi[i] = remap[wsi[i]];
  const split = shapes && sub ? splitHead(surf, shapes, A.quadV, meta.nBody) : null;
  if (split) surf.index = split.bodyIndex;
  bodyGeo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  bodyGeo.setAttribute('skinWeight', new THREE.BufferAttribute(surf.skinWeight, 4));
  bodyGeo.setIndex(new THREE.BufferAttribute(surf.index, 1));
  bodyGeo.computeBoundingSphere();

  // eyes: helper vertices, all on the Head bone
  const head = boneIndex.get('Head'), en = A.eyeSrc.length;
  const eyeGeo = new THREE.BufferGeometry();
  const ep = new Float32Array(en * 3), esi = new Uint16Array(en * 4), esw = new Float32Array(en * 4);
  const eyeL = boneIndex.get('LeftEye') ?? head, eyeR = boneIndex.get('RightEye') ?? head;
  for (let i = 0; i < en; i++) { const v = A.eyeSrc[i]; ep.set(pos.subarray(v * 3, v * 3 + 3), i * 3); esi[i * 4] = pos[v * 3] > 0 ? eyeL : eyeR; esw[i * 4] = 1; }
  eyeGeo.setAttribute('position', new THREE.BufferAttribute(ep, 3));
  eyeGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(A.eyeUV), 2));
  eyeGeo.setAttribute('skinIndex', new THREE.BufferAttribute(esi, 4));
  eyeGeo.setAttribute('skinWeight', new THREE.BufferAttribute(esw, 4));
  eyeGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(A.eyeIndex), 1));
  eyeGeo.computeVertexNormals();

  const skeleton = new THREE.Skeleton(bones);
  const main = new THREE.SkinnedMesh(bodyGeo, makeMHSkinMaterial({ ...u, _hasSkins: !!A.meta.assets }));
  main.name = 'Body'; main.add(root); main.castShadow = main.receiveShadow = true; main.frustumCulled = false;
  root.updateMatrixWorld(true);
  main.bind(skeleton);
  let headMesh = null;
  if (split) {
    headMesh = new THREE.SkinnedMesh(split.headGeo, main.material);
    headMesh.name = 'Head'; headMesh.castShadow = headMesh.receiveShadow = true; headMesh.frustumCulled = false;
    headMesh.bind(skeleton, main.bindMatrix);
  }
  const eyes = new THREE.SkinnedMesh(eyeGeo, makeMHEyeMaterial(A.meta.assets ? (u.eyes || 'brown') : null));
  eyes.name = 'Eyes'; eyes.frustumCulled = false; eyes.castShadow = false;
  eyes.bind(skeleton, main.bindMatrix);

  // cloth collider: the unsmoothed base mesh (about 25k triangles instead of 107k), without forearms, hands
  // (they snag skirts) and feet, skinned to the same skeleton and never drawn
  const nb = meta.nBody, cp = new Float32Array(pos.subarray(0, nb * 3)), csi = new Uint16Array(nb * 4), csw = new Float32Array(nb * 4);
  for (let i = 0; i < nb * 4; i++) { csi[i] = remap[A.skinIndex[i]]; csw[i] = A.skinWeight[i] / 255; }
  const skip = bones.map((b) => /ForeArm|Hand|Foot|Toe/.test(b.name)); // forearms too: a jogging fist swings through a skirt's front
  const cidx = [];
  const QV = A.quadV;
  for (let f = 0; f < QV.length; f += 4) {
    let n = 0; for (let k = 0; k < 4; k++) if (skip[csi[QV[f + k] * 4]]) n++;
    if (n < 4) cidx.push(QV[f], QV[f + 1], QV[f + 2], QV[f], QV[f + 2], QV[f + 3]);
  }
  const cgeo = new THREE.BufferGeometry();
  cgeo.setAttribute('position', new THREE.BufferAttribute(cp, 3));
  cgeo.setAttribute('skinIndex', new THREE.BufferAttribute(csi, 4));
  cgeo.setAttribute('skinWeight', new THREE.BufferAttribute(csw, 4));
  cgeo.setIndex(new THREE.BufferAttribute(new Uint32Array(cidx), 1));
  const collider = new THREE.SkinnedMesh(cgeo, new THREE.MeshBasicMaterial({ visible: false }));
  collider.name = 'ClothCollider'; collider.visible = false; collider.frustumCulled = false;
  collider.bind(skeleton, main.bindMatrix);

  const container = new THREE.Group(); container.name = 'MHBody';
  container.add(collider);
  container.add(main); container.add(eyes); if (headMesh) container.add(headMesh);
  container.updateMatrixWorld(true);
  const P = resolve(u);
  const body = { mesh: container, skeleton, bones, main, extras: [eyes], collider, weld: surf.weld, isGLB: true, isMH: true, proxies: {},
    // what proxies (hair, brows, lashes, teeth) are fitted to: the shaped vertices and their skin
    mh: { pos, remap, head: boneIndex.get('Head'), bindMatrix: main.bindMatrix, A, shapes, height: u.height },
    eyeBones: { L: byName.LeftEye, R: byName.RightEye }, neckBones: [byName.Neck, byName.Head], headMesh };
  if (headMesh) { body.extras.push(headMesh); body.face = new FaceRig(body); body.face.meshes.push(headMesh); }
  // face parts every character gets; hair is chosen by the outfit (setMHHair)
  const female = u.sex < 0.5;
  await Promise.all([
    attachProxy(body, 'eyebrows', female ? 'eyebrow010' : 'eyebrow001', { color: u.hairColor, age: u.age }),
    attachProxy(body, 'eyelashes', female ? 'eyelashes02' : 'eyelashes01', { color: '#120c0a' }),
    attachProxy(body, 'teeth', 'teeth_base'),
    attachProxy(body, 'tongue', 'tongue01'),
  ]);
  return { body, P };
}

// ---------------------------------------------------------------- surfaces
// Render arrays from welded quads: positions/skin per welded vertex, UVs per face corner;
// render vertices are split only where the UVs differ (seams).
export function emit(nW, P, SI, SW, quads, cornerUV, flag) {
  // normals on the welded vertices
  const nrm = new Float32Array(nW * 3);
  const F = quads.length / 4;
  for (let f = 0; f < F; f++) {
    for (let k = 0; k < 4; k++) {
      const a = quads[f * 4 + k], b = quads[f * 4 + (k + 1) % 4], c = quads[f * 4 + (k + 3) % 4];
      const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
      const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
      nrm[a * 3] += uy * vz - uz * vy; nrm[a * 3 + 1] += uz * vx - ux * vz; nrm[a * 3 + 2] += ux * vy - uy * vx;
    }
  }
  for (let i = 0; i < nW; i++) { const l = Math.hypot(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]) || 1; nrm[i * 3] /= l; nrm[i * 3 + 1] /= l; nrm[i * 3 + 2] /= l; }
  const first = new Int32Array(nW).fill(-1), next = [], ru = [], rv = [], rw = [];
  const corner = new Uint32Array(F * 4);
  for (let c = 0; c < F * 4; c++) {
    const w = quads[c], u = cornerUV[c * 2], v = cornerUV[c * 2 + 1];
    let r = first[w], found = -1;
    while (r >= 0) { if (Math.abs(ru[r] - u) < 1e-5 && Math.abs(rv[r] - v) < 1e-5) { found = r; break; } r = next[r]; }
    if (found < 0) { found = ru.length; ru.push(u); rv.push(v); rw.push(w); next.push(first[w]); first[w] = found; }
    corner[c] = found;
  }
  const n = ru.length;
  const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), uv = new Float32Array(n * 2), skinIndex = new Uint16Array(n * 4), skinWeight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const w = rw[i];
    for (let c = 0; c < 3; c++) { position[i * 3 + c] = P[w * 3 + c]; normal[i * 3 + c] = nrm[w * 3 + c]; }
    uv[i * 2] = ru[i]; uv[i * 2 + 1] = rv[i];
    for (let c = 0; c < 4; c++) { skinIndex[i * 4 + c] = SI[w * 4 + c]; skinWeight[i * 4 + c] = SW[w * 4 + c]; }
  }
  const index = new Uint32Array(F * 6);
  for (let f = 0; f < F; f++) {
    const a = corner[f * 4], b = corner[f * 4 + 1], c = corner[f * 4 + 2], d = corner[f * 4 + 3];
    index.set([a, b, c, a, c, d], f * 6);
  }
  const tris = new Uint32Array(F * 6);
  for (let f = 0; f < F; f++) tris.set([quads[f * 4], quads[f * 4 + 1], quads[f * 4 + 2], quads[f * 4], quads[f * 4 + 2], quads[f * 4 + 3]], f * 6);
  // welded surface for garments and cloth (io/glb.js setupImported), and render -> welded map
  const weld = { P, N: nrm, SI, SW, index: tris, renderMap: Int32Array.from(rw), flag };
  return { position, normal, uv, skinIndex, skinWeight, index, weld };
}

function flatQuads(pos, QV, QT, VT, SI8, SW8, FL) {
  const nW = pos.length / 3, SI = new Uint16Array(nW * 4), SW = new Float32Array(nW * 4);
  for (let i = 0; i < SI.length; i++) { SI[i] = SI8[i]; SW[i] = SW8[i] / 255; }
  const cuv = new Float32Array(QT.length * 2);
  for (let c = 0; c < QT.length; c++) { cuv[c * 2] = VT[QT[c] * 2]; cuv[c * 2 + 1] = VT[QT[c] * 2 + 1]; }
  return emit(nW, new Float32Array(pos), SI, SW, QV, cuv, Uint8Array.from(FL));
}

// One level of Catmull-Clark on the welded body quads (MakeHuman's own "smooth" look).
// Skin weights of new points are averages of their sources (top four kept).
// Catmull-Clark topology (edges, edge faces) for the body quads, built once and shared by the
// positions and by the face shapes (the scheme is linear, so deltas subdivide the same way).
let ccTopoCache = null;
export function ccTopology(QV, nV) {
  if (ccTopoCache && ccTopoCache.QV === QV) return ccTopoCache;
  const F = QV.length / 4;
  const edgeId = new Map(), eA = [], eB = [], eF0 = [], eF1 = [];
  const fe = new Int32Array(F * 4);
  for (let f = 0; f < F; f++) for (let k = 0; k < 4; k++) {
    const a = QV[f * 4 + k], b = QV[f * 4 + (k + 1) % 4];
    const key = a < b ? a * 65536 + b : b * 65536 + a;
    let e = edgeId.get(key);
    if (e === undefined) { e = eA.length; edgeId.set(key, e); eA.push(a); eB.push(b); eF0.push(f); eF1.push(-1); } else eF1[e] = f;
    fe[f * 4 + k] = e;
  }
  const E = eA.length;
  const val = new Int32Array(nV), nf = new Int32Array(nV), nb = new Int32Array(nV);
  for (let f = 0; f < F; f++) for (let k = 0; k < 4; k++) nf[QV[f * 4 + k]]++;
  for (let e = 0; e < E; e++) { val[eA[e]]++; val[eB[e]]++; if (eF1[e] < 0) { nb[eA[e]]++; nb[eB[e]]++; } }
  ccTopoCache = { QV, nV, F, E, eA, eB, eF0, eF1, fe, val, nf, nb, nW: nV + E + F };
  return ccTopoCache;
}
// subdivided points (welded) for any per-vertex xyz array over the base vertices
export function ccPoints(pos, T) {
  const { QV, nV, F, E, eA, eB, eF0, eF1, val, nf, nb } = T;
  const P = new Float32Array(T.nW * 3);
  const fp = (f) => nV + E + f;
  for (let f = 0; f < F; f++) for (let c = 0; c < 3; c++) {
    let s = 0; for (let k = 0; k < 4; k++) s += pos[QV[f * 4 + k] * 3 + c];
    P[fp(f) * 3 + c] = s / 4;
  }
  for (let e = 0; e < E; e++) for (let c = 0; c < 3; c++) {
    const m = pos[eA[e] * 3 + c] + pos[eB[e] * 3 + c];
    P[(nV + e) * 3 + c] = eF1[e] < 0 ? m / 2 : (m + P[fp(eF0[e]) * 3 + c] + P[fp(eF1[e]) * 3 + c]) / 4;
  }
  const Fs = new Float64Array(nV * 3), Rs = new Float64Array(nV * 3), bnd = new Float64Array(nV * 3);
  for (let f = 0; f < F; f++) for (let k = 0; k < 4; k++) { const v = QV[f * 4 + k]; for (let c = 0; c < 3; c++) Fs[v * 3 + c] += P[fp(f) * 3 + c]; }
  for (let e = 0; e < E; e++) {
    const a = eA[e], b = eB[e];
    for (let c = 0; c < 3; c++) { const m = (pos[a * 3 + c] + pos[b * 3 + c]) / 2; Rs[a * 3 + c] += m; Rs[b * 3 + c] += m; }
    if (eF1[e] < 0) for (let c = 0; c < 3; c++) { bnd[a * 3 + c] += pos[b * 3 + c]; bnd[b * 3 + c] += pos[a * 3 + c]; }
  }
  for (let v = 0; v < nV; v++) for (let c = 0; c < 3; c++) {
    const p = pos[v * 3 + c];
    if (!val[v]) P[v * 3 + c] = p;
    else if (nb[v]) P[v * 3 + c] = nb[v] === 2 ? 0.75 * p + bnd[v * 3 + c] / 8 : p; // boundary (eye and mouth rims)
    else { const n = val[v]; P[v * 3 + c] = (Fs[v * 3 + c] / nf[v] + 2 * Rs[v * 3 + c] / n + (n - 3) * p) / n; }
  }
  return P;
}

function catmullClark(pos, QV, QT, VT, SI8, SW8, nV, FL) {
  const T = ccTopology(QV, nV);
  const { F, E, eA, eB, fe, nW } = T;
  const fp = (f) => nV + E + f;
  const P = ccPoints(pos, T);
  // skin weights
  const SI = new Uint16Array(nW * 4), SW = new Float32Array(nW * 4);
  for (let i = 0; i < nV * 4; i++) { SI[i] = SI8[i]; SW[i] = SW8[i] / 255; }
  const acc = new Map();
  const blend = (dst, srcs) => {
    acc.clear();
    for (const v of srcs) for (let c = 0; c < 4; c++) { const w = SW8[v * 4 + c]; if (w) acc.set(SI8[v * 4 + c], (acc.get(SI8[v * 4 + c]) || 0) + w); }
    const top = [...acc].sort((x, y) => y[1] - x[1]).slice(0, 4); let t = 0; for (const [, w] of top) t += w;
    top.forEach(([b, w], c) => { SI[dst * 4 + c] = b; SW[dst * 4 + c] = w / t; });
  };
  for (let e = 0; e < E; e++) blend(nV + e, [eA[e], eB[e]]);
  const flag = new Uint8Array(nW);
  for (let v = 0; v < nV; v++) flag[v] = FL[v];
  for (let e = 0; e < E; e++) flag[nV + e] = FL[eA[e]] & FL[eB[e]];
  for (let f = 0; f < F; f++) flag[fp(f)] = (FL[QV[f * 4]] + FL[QV[f * 4 + 1]] + FL[QV[f * 4 + 2]] + FL[QV[f * 4 + 3]]) >= 3 ? 1 : 0;
  for (let f = 0; f < F; f++) blend(fp(f), [QV[f * 4], QV[f * 4 + 1], QV[f * 4 + 2], QV[f * 4 + 3]]);
  // new quads with face-varying UVs
  const quads = new Uint32Array(F * 16), cuv = new Float32Array(F * 32);
  for (let f = 0; f < F; f++) {
    const t = [0, 1, 2, 3].map((k) => [VT[QT[f * 4 + k] * 2], VT[QT[f * 4 + k] * 2 + 1]]);
    const tc = [(t[0][0] + t[1][0] + t[2][0] + t[3][0]) / 4, (t[0][1] + t[1][1] + t[2][1] + t[3][1]) / 4];
    for (let k = 0; k < 4; k++) {
      const kp = (k + 3) % 4, kn = (k + 1) % 4, o = (f * 4 + k) * 4;
      quads[o] = QV[f * 4 + k]; quads[o + 1] = nV + fe[f * 4 + k]; quads[o + 2] = fp(f); quads[o + 3] = nV + fe[f * 4 + kp];
      const uvs = [t[k], [(t[k][0] + t[kn][0]) / 2, (t[k][1] + t[kn][1]) / 2], tc, [(t[k][0] + t[kp][0]) / 2, (t[k][1] + t[kp][1]) / 2]];
      for (let j = 0; j < 4; j++) { cuv[(o + j) * 2] = uvs[j][0]; cuv[(o + j) * 2 + 1] = uvs[j][1]; }
    }
  }
  return emit(nW, P, SI, SW, quads, cuv, flag);
}

// ---------------------------------------------------------------- proxies (MakeHuman .mhclo assets, CC0)
const proxyCache = new Map();
export function loadProxy(A, cat, name) {
  const entry = A.meta.assets?.find((a) => a.cat === cat && a.name === name);
  if (!entry) return Promise.resolve(null);
  const key = cat + '/' + name;
  if (!proxyCache.has(key)) proxyCache.set(key, (async () => {
    const raw = await (await fetch(import.meta.env.BASE_URL + 'mh/assets/' + entry.file)).arrayBuffer();
    const h = new Uint8Array(raw, 0, 2);
    const buf = h[0] === 0x1f && h[1] === 0x8b ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : raw;
    let o = 0;
    const take = (T, n) => { const a = new T(buf, o, n); o += n * T.BYTES_PER_ELEMENT; o += (4 - (o % 4)) % 4; return a; };
    const nv = entry.nv, nr = entry.nr, ni = entry.ni;
    const refs = take(Uint16Array, nv * 3), w = take(Float32Array, nv * 3), oq = take(Int16Array, nv * 3), src = take(Uint16Array, nr), uq = take(Int16Array, nr * 2);
    const index = entry.i32 ? take(Uint32Array, ni) : take(Uint16Array, ni), dels = take(Uint16Array, entry.nd || 0);
    return { entry, refs, w, off: Float32Array.from(oq, (x) => x * 2e-5), src, uv: Float32Array.from(uq, (x) => x / 16384), index, dels };
  })());
  return proxyCache.get(key);
}

// Fit a proxy to the body and add it as a skinned mesh (replacing any proxy of the same kind).
export async function attachProxy(body, cat, name, opts = {}) {
  const old = body.proxies[cat];
  if (old) { old.removeFromParent(); old.geometry.dispose(); if (old.userData.dyed) old.material.map?.dispose(); old.material.dispose?.(); body.extras = body.extras.filter((m) => m !== old); if (body.face) body.face.meshes = body.face.meshes.filter((m) => m !== old); delete body.proxies[cat]; }
  if (cat === 'hair' && body.hairDyn) { body.hairDyn.dispose(); body.hairDyn = null; }
  if (!name || name === 'none') return null;
  const { pos, remap, A } = body.mh;
  const assetCat = opts.assetCat || cat;
  const P = await loadProxy(A, assetCat, name);
  if (!P) return null;
  const e = P.entry, nv = e.nv;
  // per-axis scale: distance between two reference vertices over its value on the base mesh
  const sc = [1, 1, 1];
  ['x', 'y', 'z'].forEach((k, c) => { const r = e.scale[k]; if (r) sc[c] = Math.abs(pos[r[0] * 3 + c] - pos[r[1] * 3 + c]) / (r[2] * 0.1); });
  const vp = new Float32Array(nv * 3), vsi = new Uint16Array(nv * 4), vsw = new Float32Array(nv * 4), acc = new Map();
  for (let i = 0; i < nv; i++) {
    acc.clear();
    for (let k = 0; k < 3; k++) {
      const r = P.refs[i * 3 + k], w = P.w[i * 3 + k];
      for (let c = 0; c < 3; c++) vp[i * 3 + c] += w * pos[r * 3 + c];
      if (!w) continue;
      for (let j = 0; j < 4; j++) { const sw = A.skinWeight[r * 4 + j]; if (sw) { const b = A.skinIndex[r * 4 + j]; acc.set(b, (acc.get(b) || 0) + w * sw); } }
    }
    for (let c = 0; c < 3; c++) vp[i * 3 + c] += P.off[i * 3 + c] * sc[c];
    // the fitting's barycentric weights can be slightly negative (extrapolated points); a negative
    // skin weight flings the point outward when the joint bends, so keep only positive ones
    const top = [...acc].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, 4); let t = 0; for (const [, w] of top) t += w;
    top.forEach(([b, w], j) => { vsi[i * 4 + j] = remap[b]; vsw[i * 4 + j] = w / (t || 1); });
    if (!top.length) { vsi[i * 4] = body.mh.head; vsw[i * 4] = 1; }
  }
  // garments are often sewn from panels whose seam vertices sit on top of each other but get
  // skinned a little differently, so seams open into slits when the body moves: weld them
  // (exactly: same position and weights). Vertices a little apart (≤ 6 mm — panels that overlap
  // at a seam, e.g. the inner leg of trousers) keep their position but share skin weights, so the
  // seam can't pull open into a hole when the legs spread (sitting, kneeling).
  if (assetCat === 'clothes') {
    const cell = 0.006, grid = new Map(), key = (a, b, c) => a + ',' + b + ',' + c;
    for (let i = 0; i < nv; i++) {
      const x = vp[i * 3], y = vp[i * 3 + 1], z = vp[i * 3 + 2], gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell);
      let j = -1, best = cell * cell;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const k of grid.get(key(gx + a, gy + b, gz + c)) || []) {
        const dx = vp[k * 3] - x, dy = vp[k * 3 + 1] - y, dz = vp[k * 3 + 2] - z, d = dx * dx + dy * dy + dz * dz;
        if (d < best) { best = d; j = k; }
      }
      if (j < 0) { const g = key(gx, gy, gz); (grid.get(g) || grid.set(g, []).get(g)).push(i); continue; }
      if (best < 2.5e-7) vp.copyWithin(i * 3, j * 3, j * 3 + 3); // ≤ 0.5 mm: the same point
      vsi.copyWithin(i * 4, j * 4, j * 4 + 4); vsw.copyWithin(i * 4, j * 4, j * 4 + 4);
    }
  }
  const nr = e.nr, rp = new Float32Array(nr * 3), rsi = new Uint16Array(nr * 4), rsw = new Float32Array(nr * 4);
  for (let i = 0; i < nr; i++) { const v = P.src[i]; rp.set(vp.subarray(v * 3, v * 3 + 3), i * 3); rsi.set(vsi.subarray(v * 4, v * 4 + 4), i * 4); rsw.set(vsw.subarray(v * 4, v * 4 + 4), i * 4); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(rp, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(P.uv), 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(rsi, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(rsw, 4));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(P.index), 1));
  g.computeVertexNormals();
  if (body.mh.shapes) { g.morphAttributes.position = proxyShapes(body.mh.shapes, P.refs, P.w, P.src, cat, body.mh.height); g.morphTargetsRelative = true; }
  const m = new THREE.SkinnedMesh(g, makeProxyMaterial(assetCat, e, opts));
  m.name = cat; m.userData.asset = name; m.frustumCulled = false; m.castShadow = cat === 'hair' || assetCat === 'clothes'; m.receiveShadow = true;
  m.renderOrder = { eyebrows: 2, eyelashes: 3, hair: 4 }[cat] || 0;
  m.bind(body.skeleton, body.mh.bindMatrix);
  body.mesh.add(m);
  body.proxies[cat] = m; body.extras.push(m);
  if (cat === 'hair' && !opts.rigid) body.hairDyn = makeHairDynamics(body, m);
  if (body.face && body.mh.shapes) body.face.meshes.push(m);
  return m;
}

// MakeHuman hair styles by the app's hair names
export const MH_HAIR = { buzz: 'short04', short: 'short02', crop: 'short03', side: 'short01', bob: 'bob02', 'long bob': 'bob01', long: 'long01', ponytail: 'ponytail01', braid: 'braid01', afro: 'afro01' };
// all styles: MakeHuman's and the ones grown from the scalp (hairgrow.js)
export const HAIR_STYLES = [...Object.keys(MH_HAIR), ...Object.keys(GROWN)];
export const hairThumb = (style) => (MH_HAIR[style] ? `mh/assets/hair-${MH_HAIR[style]}-thumb.jpg` : isGrown(style) ? `hair/${style.replace(' ', '-')}.jpg` : null);
// one change at a time: a style still loading would otherwise land on top of the next one
export function setMHHair(body, style, color, hairline = null) {
  const put = async () => {
    if (isGrown(style)) { await attachProxy(body, 'hair', null); return growHair(body, style, { color, hairline: goodHairline(hairline) }); }
    return attachProxy(body, 'hair', MH_HAIR[style] || (style && style.startsWith('mh:') ? style.slice(3) : null), { color });
  };
  return (body.hairJob = (body.hairJob || Promise.resolve()).catch(() => {}).then(put));
}

// ---------------------------------------------------------------- clothes (MakeHuman CC0 clothes packs)
export async function clothesCatalog() {
  const A = await loadMHAssets();
  return (A.meta.assets || []).filter((a) => a.cat === 'clothes').map((a) => ({ name: a.name, slot: a.slot, label: a.label }));
}
// Wear a list of clothes (one per slot); the body under them is hidden by each item's delete list.
export async function wearClothes(body, names, opts = {}) {
  const A = body.mh.A;
  const want = new Map();
  for (const n of names || []) { const e = A.meta.assets?.find((a) => a.cat === 'clothes' && (a.name === n || a.label === n)); if (e) want.set(e.slot, e); }
  for (const key of Object.keys(body.proxies)) if (key.startsWith('clothes-') && !want.has(key.slice(8))) await attachProxy(body, key, null);
  const tints = opts.tints || {};
  await Promise.all([...want.values()].map((e) => attachProxy(body, 'clothes-' + e.slot, e.name, { tint: tints[e.slot] || tints[e.name], zdepth: e.zdepth, assetCat: 'clothes' })));
  await Promise.all([...want.values()].map((e) => { const c = (opts.dyes || {})[e.slot], m = body.proxies['clothes-' + e.slot]; return c && m ? dyeClothes(m, c) : null; }));
  body.hiddenBy = [...want.values()].map((e) => e.name);
  // shoes with soles or heels reach below the bare foot (which stands at y = 0): lift the body by that
  const shoes = body.proxies['clothes-shoes'];
  let sole = 0;
  if (shoes) { const P = shoes.geometry.attributes.position; let lo = Infinity; for (let i = 0; i < P.count; i++) lo = Math.min(lo, P.getY(i)); sole = Math.max(0, -lo); }
  body.footLift = Math.min(sole, 0.25);
  // layering: every MakeHuman garment is fitted at the same depth, so a shirt and trousers meet
  // in the same surface and fight (dark "tears"). Lift the outer one a little: an untucked top
  // over the bottom, a bottom over a tucked top; a dress or suit over nothing else.
  const top = body.proxies['clothes-top'], bottom = body.proxies['clothes-bottom'];
  if (top && bottom) {
    const tucked = /tucked|bodice|camisole|tube/.test(top.userData.asset);
    const [outer, inner] = tucked ? [bottom, top] : [top, bottom];
    tuckUnder(inner, outer);
    lift(outer, 0.005 * body.mh.height / 1.7);
  }
  if (body.isGNM) layerClothes(body, ['shoes', ...(top && /tucked|bodice|camisole|tube/.test(top.userData.asset) ? ['top', 'bottom'] : ['bottom', 'top']), 'suit', 'dress']);
}
// The clothes were made on MakeHuman bodies; on a GNM body of the same proportions they dip into the
// skin, and into each other, here and there. From the inside out, lift every garment clear of the body
// and of what is worn under it: heights are measured above the nearest skin, so no garment needs a
// clean surface. Only points that are too low move.
function layerClothes(body, order) {
  const { P, N } = body.weld, K = body.mh.height / 1.7, cell = 0.02 * K, key = (x, y, z) => (Math.floor(x / cell) + 512) * 1048576 + (Math.floor(y / cell) + 512) * 1024 + Math.floor(z / cell) + 512;
  const put = (g, i, x, y, z) => { const k = key(x, y, z), l = g.get(k); if (l) l.push(i); else g.set(k, [i]); };
  const near = (g, x, y, z, r, f) => { for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) { const l = g.get(key(x + a * cell, y + b * cell, z + c * cell)); if (l) for (const i of l) f(i); } };
  const skin = new Map(); for (let i = 0; i < P.length; i += 3) put(skin, i, P[i], P[i + 1], P[i + 2]);
  const under = []; // garments already in place: { grid, V, H }
  const n = [0, 0, 0];
  const height = (x, y, z) => { // above the skin, along its normal (left in n); null when far from any skin
    let best = Infinity, w = 0, h = 0; n[0] = n[1] = n[2] = 0;
    for (let r = 1; r <= 2 && best === Infinity; r++) near(skin, x, y, z, r, (i) => { const d = (P[i] - x) ** 2 + (P[i + 1] - y) ** 2 + (P[i + 2] - z) ** 2; if (d < best) best = d; });
    if (best === Infinity) return null;
    const soft = best + (0.004 * K) ** 2;
    near(skin, x, y, z, best < cell * cell ? 1 : 2, (i) => { const d = (P[i] - x) ** 2 + (P[i + 1] - y) ** 2 + (P[i + 2] - z) ** 2, q = Math.exp(-(d - best) / soft); if (q < 0.02) return; w += q; h += q * ((x - P[i]) * N[i] + (y - P[i + 1]) * N[i + 1] + (z - P[i + 2]) * N[i + 2]); for (let c = 0; c < 3; c++) n[c] += q * N[i + c]; });
    const l = Math.hypot(...n) || 1; for (let c = 0; c < 3; c++) n[c] /= l; return h / w;
  };
  const wanted = (x, y, z, gap) => { let h = gap; for (const u of under) near(u.grid, x, y, z, 1, (i) => { if ((u.V[i] - x) ** 2 + (u.V[i + 1] - y) ** 2 + (u.V[i + 2] - z) ** 2 < (0.02 * K) ** 2) h = Math.max(h, Math.min(u.H[i / 3] + 0.003 * K, 0.03 * K)); }); return h; };
  for (const slot of order) {
    const m = body.proxies['clothes-' + slot]; if (!m) continue;
    const g = m.geometry, A = g.attributes.position, id = new Uint32Array(A.count), seen = new Map(), list = []; // points that share a place move together
    for (let i = 0; i < A.count; i++) { const k = [A.getX(i), A.getY(i), A.getZ(i)].map((v) => Math.round(v * 1e4)).join(); let j = seen.get(k); if (j === undefined) { seen.set(k, (j = list.length / 3)); list.push(A.getX(i), A.getY(i), A.getZ(i)); } id[i] = j; }
    const V = Float64Array.from(list), count = V.length / 3, T = g.index.array, gap = (slot === 'shoes' ? 0.001 : 0.004) * K, move = new Float64Array(count), dir = new Float64Array(count * 3);
    for (let round = 0; round < 3; round++) {
      move.fill(0);
      const short = (x, y, z) => { const h = height(x, y, z); return h === null || h < -0.045 * K ? 0 : Math.min(0.04 * K, Math.max(0, wanted(x, y, z, gap) - h)); };
      for (let i = 0; i < count; i++) { move[i] = short(V[i * 3], V[i * 3 + 1], V[i * 3 + 2]); dir.set(n, i * 3); }
      // big triangles can cut through the body between their corners
      for (let t = 0; t < T.length; t += 3) { const q = [id[T[t]], id[T[t + 1]], id[T[t + 2]]], at = (c) => (V[q[0] * 3 + c] + V[q[1] * 3 + c] + V[q[2] * 3 + c]) / 3, d = short(at(0), at(1), at(2)); if (d > 0) for (const i of q) if (move[i] < d) move[i] = d; }
      let most = 0; for (let i = 0; i < count; i++) { most = Math.max(most, move[i]); for (let c = 0; c < 3; c++) V[i * 3 + c] += dir[i * 3 + c] * move[i]; }
      if (most < 2e-4) break;
    }
    closeSeams(V, T, id, 0.015 * K);
    for (let i = 0; i < A.count; i++) A.setXYZ(i, V[id[i] * 3], V[id[i] * 3 + 1], V[id[i] * 3 + 2]);
    A.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingSphere();
    const H = new Float64Array(count), grid = new Map(); for (let i = 0; i < count; i++) { H[i] = height(V[i * 3], V[i * 3 + 1], V[i * 3 + 2]) ?? 0; put(grid, i * 3, V[i * 3], V[i * 3 + 1], V[i * 3 + 2]); }
    under.push({ grid, V, H });
  }
}
// Panels of a garment end next to each other without sharing points, and part when they are lifted by
// different amounts. Bring facing edges back together: each edge point goes to the nearest point of
// another stretch of edge (never to its own neighbours, so hems and cuffs stay open).
function closeSeams(V, T, id, reach) {
  const count = V.length / 3, uses = new Map(), k2 = (a, b) => (a < b ? a * count + b : b * count + a);
  for (let t = 0; t < T.length; t += 3) for (let e = 0; e < 3; e++) { const a = id[T[t + e]], b = id[T[t + (e + 1) % 3]]; if (a !== b) uses.set(k2(a, b), (uses.get(k2(a, b)) || 0) + 1); }
  const next = new Map(); for (const [k, n] of uses) if (n === 1) { const a = Math.floor(k / count), b = k % count; for (const [p, q] of [[a, b], [b, a]]) (next.get(p) || next.set(p, []).get(p)).push(q); }
  const edge = [...next.keys()], cell = new Map(), key = (i, a = 0, b = 0, c = 0) => `${Math.floor(V[i * 3] / reach) + a},${Math.floor(V[i * 3 + 1] / reach) + b},${Math.floor(V[i * 3 + 2] / reach) + c}`;
  for (const i of edge) { const k = key(i); (cell.get(k) || cell.set(k, []).get(k)).push(i); }
  const mate = new Map();
  for (const i of edge) {
    const own = new Set([i]); let ring = [i]; for (let r = 0; r < 4; r++) { const out = []; for (const j of ring) for (const q of next.get(j)) if (!own.has(q)) { own.add(q); out.push(q); } ring = out; }
    let best = reach * reach, to = -1; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const j of cell.get(key(i, a, b, c)) || []) { if (own.has(j)) continue; const d = (V[i * 3] - V[j * 3]) ** 2 + (V[i * 3 + 1] - V[j * 3 + 1]) ** 2 + (V[i * 3 + 2] - V[j * 3 + 2]) ** 2; if (d < best) { best = d; to = j; } }
    if (to >= 0) mate.set(i, to);
  }
  const old = V.slice(), mid = (i, j, c) => (old[i * 3 + c] + old[j * 3 + c]) / 2;
  for (const [i, j] of mate) if (mate.get(j) === i) for (let c = 0; c < 3; c++) V[i * 3 + c] = mid(i, j, c);
  for (const [i, j] of mate) if (mate.get(j) !== i) for (let c = 0; c < 3; c++) V[i * 3 + c] = V[j * 3 + c];
}
function lift(mesh, d, keepBelowKnee = false) {
  if (!mesh || mesh.userData.lifted === d) return;
  const g = mesh.geometry, P = g.attributes.position, N = g.attributes.normal;
  const prev = mesh.userData.lifted || 0;
  for (let i = 0; i < P.count; i++) {
    const k = d - prev;
    P.setXYZ(i, P.getX(i) + N.getX(i) * k, P.getY(i) + N.getY(i) * k, P.getZ(i) + N.getZ(i) * k);
  }
  P.needsUpdate = true; g.computeBoundingSphere();
  mesh.userData.lifted = d;
  mesh.material.polygonOffsetFactor -= 1; mesh.material.polygonOffsetUnits -= 2;
}
function hugged(P, m, k, rings = 2, near = 0.018) {
  const nv = P.entry.nv, idx = P.index;
  // panels: points of different garment vertices that sit together (same body references, ~1 mm
  // offset) count as one, so panel seams are not mistaken for the garment's edges
  const uni = new Uint32Array(nv), seen = new Map();
  for (let i = 0; i < nv; i++) {
    const k = [0, 1, 2].map((j) => P.refs[i * 3 + j] + ':' + Math.round(P.w[i * 3 + j] * 50)).sort().join() + '|' + [0, 1, 2].map((c) => Math.round(P.off[i * 3 + c] / 0.0015)).join();
    const j = seen.get(k); if (j === undefined) { seen.set(k, i); uni[i] = i; } else uni[i] = j;
  }
  const src = Uint32Array.from(P.src, (v) => uni[v]);
  // edges in garment-vertex space (render vertices -> source vertices); boundary = edge of one face
  const edges = new Map(), nbr = Array.from({ length: nv }, () => []);
  for (let f = 0; f < idx.length; f += 3) for (let j = 0; j < 3; j++) {
    const a = src[idx[f + j]], b = src[idx[f + (j + 1) % 3]];
    if (a === b) continue;
    const key = a < b ? a * nv + b : b * nv + a;
    if (!edges.has(key)) { nbr[a].push(b); nbr[b].push(a); }
    edges.set(key, (edges.get(key) || 0) + 1);
  }
  const ring = new Int32Array(nv).fill(-1), q = [];
  for (const [key, c] of edges) if (c === 1) { const a = Math.floor(key / nv), b = key % nv; for (const v of [a, b]) if (ring[v] < 0) { ring[v] = 0; q.push(v); } }
  for (let h = 0; h < q.length; h++) { const v = q[h]; if (ring[v] >= rings) continue; for (const u of nbr[v]) if (ring[u] < 0) { ring[u] = ring[v] + 1; q.push(u); } }
  let any = false;
  for (let i = 0; i < nv; i++) {
    if (ring[i] >= 0 && ring[i] < rings) continue; // near an edge (or isolated): keep the skin
    const ox = P.off[i * 3], oy = P.off[i * 3 + 1], oz = P.off[i * 3 + 2];
    if (Math.hypot(ox, oy, oz) > near * k) continue;
    for (let j = 0; j < 3; j++) if (P.w[i * 3 + j] > 0.2 && P.refs[i * 3 + j] < m.length) { m[P.refs[i * 3 + j]] = 1; any = true; }
  }
  return any;
}

let nbrCache = null;
function bodyNbrs(A, nB) {
  if (nbrCache?.A === A) return nbrCache.n;
  const sets = Array.from({ length: nB }, () => new Set()), q = A.quadV;
  for (let f = 0; f < q.length; f += 4) for (let j = 0; j < 4; j++) {
    const a = q[f + j], b = q[f + (j + 1) % 4];
    if (a < nB && b < nB && a !== b) { sets[a].add(b); sets[b].add(a); }
  }
  const n = sets.map((x) => Uint32Array.from(x));
  nbrCache = { A, n };
  return n;
}
function close(set, nbr, r) {
  const n = set.length;
  let cur = set.slice();
  for (let k = 0; k < r; k++) { const nx = cur.slice(); for (let i = 0; i < n; i++) if (cur[i]) for (const j of nbr[i]) nx[j] = 1; cur = nx; }
  for (let k = 0; k < r; k++) { const nx = cur.slice(); for (let i = 0; i < n; i++) if (cur[i]) for (const j of nbr[i]) if (!cur[j]) { nx[i] = 0; break; } cur = nx; }
  for (let i = 0; i < n; i++) set[i] = cur[i] || set[i];
}

// base-vertex mask of skin hidden under the worn clothes, as subdivided (welded) vertex flags
export async function clothesHideMask(body) {
  const A = body.mh.A, nB = A.meta.nBody;
  const m = new Float32Array(nB * 3);
  let any = false;
  for (const [key, mesh] of Object.entries(body.proxies)) {
    if (!key.startsWith('clothes-')) continue;
    const P = await loadProxy(A, 'clothes', mesh.userData.asset);
    for (const d of P?.dels || []) { m[d * 3] = 1; any = true; }
    // and the skin a garment hugs, two rings in from its edges: catches skin the item's own delete
    // list misses (thighs through trousers when sitting, hips through a sweater when bending).
    // Only where the garment is fitted close (small offset), so a loose skirt keeps the legs under it.
    // trousers, tops and suits are closed tubes: all the skin inside can go; skirts and dresses
    // only where they sit close, so the legs under a loose skirt stay
    const loose = P.entry.slot === 'dress' || /skirt/.test(P.entry.name);
    if (P && !/glasses|hat|beard|shoes/.test(key)) {
      const set = new Uint8Array(nB);
      if (hugged(P, set, body.mh.height / 1.7, 2, loose ? 0.018 : 0.08)) {
        // a low-poly garment pins only scattered body points: close the gaps between them
        // (grow, then shrink back by the same number of rings, so the hems stay where they are)
        close(set, bodyNbrs(A, nB), loose ? 2 : 6);
        for (let i = 0; i < nB; i++) if (set[i]) { m[i * 3] = 1; any = true; }
      }
    }
  }
  if (!any) return null;
  if (body.mh.skinMask) return body.mh.skinMask(m); // another body's skin (GNM)
  if (!body.weld || body.weld.P.length / 3 === nB) return m;
  return ccPoints(m, ccTopology(A.quadV, nB));
}

// ---------------------------------------------------------------- layering
// Tuck the inner garment (trousers under an untucked top) beneath the outer one, in the fitted
// bind pose. MakeHuman fits every garment at the same depth, and baggy low-poly trousers bulge
// straight through a shirt. Around the body's vertical axis, per angle sector: below the top's
// hem nothing changes; above it the trousers are pulled in to sit `gap` inside the top, and take
// the top's skin weights there so the two don't skin apart when the body bends.
export function tuckUnder(inner, outer, gap = 0.018) {
  const gi = inner.geometry, go = outer.geometry;
  const Q = gi.attributes.position.array, O = go.attributes.position.array, no = O.length / 3, ni = Q.length / 3;
  // body axis: centre of the inner garment's vertices above its crotch (trousers top half)
  let ymin = Infinity, ymax = -Infinity; for (let v = 0; v < ni; v++) { ymin = Math.min(ymin, Q[v * 3 + 1]); ymax = Math.max(ymax, Q[v * 3 + 1]); }
  const yLow = ymax - 0.25 * (ymax - ymin);
  let cx = 0, cz = 0, cn = 0; for (let v = 0; v < ni; v++) if (Q[v * 3 + 1] > yLow) { cx += Q[v * 3]; cz += Q[v * 3 + 2]; cn++; }
  cx /= cn || 1; cz /= cn || 1;
  const NS = 48, sect = (x, z) => ((Math.floor((Math.atan2(x - cx, z - cz) / (2 * Math.PI) + 0.5) * NS) % NS) + NS) % NS;
  // top: hem height per sector, and its radius per sector and 2 cm height band
  const hem = new Float32Array(NS).fill(Infinity), BAND = 0.02, rad = new Map();
  for (let r = 0; r < no; r++) {
    const x = O[r * 3], y = O[r * 3 + 1], z = O[r * 3 + 2];
    if (y < yLow - 0.1 || y > ymax + 0.15) continue;
    const sct = sect(x, z), d = Math.hypot(x - cx, z - cz), kb = sct * 1000 + Math.floor(y / BAND);
    if (y < hem[sct]) hem[sct] = y;
    const old = rad.get(kb); if (old === undefined || d < old) rad.set(kb, d);
  }
  const SIi = gi.attributes.skinIndex.array, SWi = gi.attributes.skinWeight.array, SIo = go.attributes.skinIndex.array, SWo = go.attributes.skinWeight.array;
  let moved = 0;
  for (let v = 0; v < ni; v++) {
    const x = Q[v * 3], y = Q[v * 3 + 1], z = Q[v * 3 + 2], sct = sect(x, z);
    const h = Math.max(hem[sct], hem[(sct + 1) % NS], hem[(sct + NS - 1) % NS]); // the shortest neighbour
    if (!(y > h - 0.045)) continue; // from a little below the hem: the hem itself flares when the body bends
    let rs = Infinity; for (const dk of [0, -1, 1]) for (const ds of [0, 1, NS - 1]) { const t = rad.get(((sct + ds) % NS) * 1000 + Math.floor(y / BAND) + dk); if (t !== undefined && t < rs) rs = t; }
    if (rs === Infinity) continue;
    const d = Math.hypot(x - cx, z - cz), want = rs - gap;
    const t = Math.min(1, (y - (h - 0.045)) / 0.04); // ease in over the hem
    if (d > want) { const nd = d + (want - d) * t, f = nd / d; Q[v * 3] = cx + (x - cx) * f; Q[v * 3 + 2] = cz + (z - cz) * f; moved++; }
    if (y > h - 0.01) { // under the top: move with it
      let best = Infinity, bi = -1; for (let r = 0; r < no; r++) { const ex = O[r * 3] - Q[v * 3], ey = O[r * 3 + 1] - y, ez = O[r * 3 + 2] - Q[v * 3 + 2], dd = ex * ex + ey * ey + ez * ez; if (dd < best) { best = dd; bi = r; } }
      for (let j = 0; j < 4; j++) { SIi[v * 4 + j] = SIo[bi * 4 + j]; SWi[v * 4 + j] = SWo[bi * 4 + j]; }
    }
  }
  gi.attributes.position.needsUpdate = gi.attributes.skinIndex.needsUpdate = gi.attributes.skinWeight.needsUpdate = true;
  gi.computeVertexNormals(); gi.computeBoundingSphere();
  return moved;
}
