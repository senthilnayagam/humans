// Mesh-offset garments. A garment is a region of the body surface (a scalar
// field < 0 inside) that is clipped out of the body mesh along the zero
// contour (clean hems), pushed out along the normals, relaxed so it bridges
// concave areas, given a hem rim, and skinned with the body's own weights.
// Works on any skinned body: the procedural one or an imported GLB.
import * as THREE from 'three';
import { makeFabricMaterial } from './fabric.js';

// ---------------------------------------------------------------- regions
function polyParam(p, pts) { // arc length s and radial distance r to a polyline
  let best = 1e9, bs = 0, acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const L2 = abx * abx + aby * aby + abz * abz, L = Math.sqrt(L2);
    let t = ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / L2;
    const tc = Math.max(i === 0 ? -0.12 : 0, Math.min(i === pts.length - 2 ? 1.5 : 1, t));
    const dx = p.x - (a.x + abx * tc), dy = p.y - (a.y + aby * tc), dz = p.z - (a.z + abz * tc);
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < best) { best = d; bs = acc + tc * L; }
    acc += L;
  }
  return { s: bs, r: best, len: acc };
}

// Landmarks from the rig's rest pose (works for A- or T-posed GLBs).
export function landmarks(rig, P) {
  const J = (n) => rig.restOf(n);
  const H = P.H;
  const L = { H, P };
  L.arm = {}; L.leg = {};
  for (const S of ['Left', 'Right']) {
    const tip = rig.has(S + 'HandMiddle4') ? J(S + 'HandMiddle4') : J(S + 'Hand').clone().add(J(S + 'Hand').clone().sub(J(S + 'ForeArm')).multiplyScalar(0.7));
    L.arm[S] = [J(S + 'Arm'), J(S + 'ForeArm'), J(S + 'Hand'), tip];
    L.upperArm = J(S + 'Arm').distanceTo(J(S + 'ForeArm'));
    L.foreArm = J(S + 'ForeArm').distanceTo(J(S + 'Hand'));
    const toe = J(S + 'Toe_End'); // real bone or virtual fallback
    L.leg[S] = [J(S + 'UpLeg'), J(S + 'Leg'), J(S + 'Foot'), toe];
    L.thigh = J(S + 'UpLeg').distanceTo(J(S + 'Leg'));
    L.shin = J(S + 'Leg').distanceTo(J(S + 'Foot'));
  }
  L.neck = P.neckLine ? J('Neck').clone().lerp(J('Head'), P.neckLine) : J('Neck'); L.head = J('Head');
  L.hipY = J('LeftUpLeg').y; L.hipsY = J('Hips').y;
  L.ankleY = J('LeftFoot').y;
  L.shoulderY = J('LeftArm').y;
  L.top = J('HeadTop_End').y;
  L.headH = P.headH;
  L.chinY = L.top - P.headH;
  return L;
}

// constraint helpers: return >0 when the point is excluded
const limbBeyond = (p, pts, sCut, R) => { const q = polyParam(p, pts); return Math.min(q.s - sCut, R - q.r); };
const limbBefore = (p, pts, sCut, R) => { const q = polyParam(p, pts); return Math.min(sCut - q.s, R - q.r); };

// Each garment type -> region(p) (<0 inside) + build options.
export const GARMENTS = {
  tee: { label: 'T-shirt', layer: 2, kind: 'jersey', offset: 0.006, loose: 0.006, bridge: 6, region: (L, o) => top(L, { hem: o.hem ?? -0.02, sleeve: o.sleeve ?? 0.45, neck: 1 }) },
  longsleeve: { label: 'Long sleeve', layer: 2, kind: 'jersey', offset: 0.006, loose: 0.005, bridge: 6, region: (L, o) => top(L, { hem: -0.03, sleeve: 1.92, neck: 1 }) },
  tank: { label: 'Tank top', layer: 2, kind: 'jersey', offset: 0.005, loose: 0.004, bridge: 5, region: (L, o) => top(L, { hem: -0.02, sleeve: -0.04, neck: 1.5, armhole: 1.25 }) },
  hoodie: { label: 'Sweatshirt', layer: 3, kind: 'fleece', offset: 0.011, loose: 0.012, bridge: 12, rim: 0.012, region: (L, o) => top(L, { hem: -0.07, sleeve: 1.95, neck: 1.0 }) },
  crop: { label: 'Crop top', layer: 2, kind: 'jersey', offset: 0.005, loose: 0.003, bridge: 5, region: (L, o) => top(L, { hem: 0.12, sleeve: 0.25, neck: 1.3 }) },
  dresstop: { label: 'Dress bodice', layer: 2, kind: 'jersey', offset: 0.005, loose: 0.003, bridge: 6, region: (L, o) => top(L, { hem: 0.035, sleeve: o.sleeve ?? 0.3, neck: 1.4 }) },
  jeans: { label: 'Jeans', layer: 1, kind: 'denim', offset: 0.006, loose: 0.007, bridge: 5, rim: 0.008, region: (L, o) => bottom(L, { rise: o.rise ?? 0.035, leg: o.leg ?? 0.97 }) },
  trousers: { label: 'Chinos', layer: 1, kind: 'canvas', offset: 0.006, loose: 0.009, bridge: 6, region: (L, o) => bottom(L, { rise: 0.04, leg: 0.97 }) },
  shorts: { label: 'Shorts', layer: 1, kind: 'canvas', offset: 0.006, loose: 0.012, bridge: 6, rim: 0.01, region: (L, o) => bottom(L, { rise: 0.035, leg: o.leg ?? 0.38, flare: 1.3 }) },
  leggings: { label: 'Leggings', layer: 1, kind: 'jersey', offset: 0.003, loose: 0.0, bridge: 2, region: (L, o) => bottom(L, { rise: 0.03, leg: 0.94 }) },
  waistband: { label: 'Waistband', layer: 1, kind: 'jersey', offset: 0.004, loose: 0.0, bridge: 2, region: (L) => band(L, -0.005, 0.03) },
  briefs: { label: 'Underwear', layer: 0, kind: 'jersey', offset: 0.0025, loose: 0, bridge: 2, region: (L) => bottom(L, { rise: 0.0, leg: 0.05, brief: true }) },
  bra: { label: 'Bra top', layer: 0, kind: 'jersey', offset: 0.0025, loose: 0, bridge: 8, region: (L) => top(L, { hem: 0.2, sleeve: -0.3, neck: 2.2, armhole: 1.6, bra: true }) },
  sneakers: { label: 'Sneakers', layer: 4, kind: 'canvas', offset: 0.009, loose: 0.0, bridge: 3, rim: 0.006, shoe: true, region: (L) => shoes(L, 0.055) },
  hightops: { label: 'High-tops', layer: 4, kind: 'canvas', offset: 0.009, loose: 0.0, bridge: 3, rim: 0.006, shoe: true, region: (L) => shoes(L, 0.09) },
  socks: { label: 'Socks', layer: 3, kind: 'jersey', offset: 0.002, loose: 0, bridge: 1, region: (L) => shoes(L, 0.075) },
  hairShort: { label: 'Short hair', layer: 5, kind: 'hair', offset: 0.009, loose: 0.0, bridge: 10, rim: 0.004, hair: true, region: (L) => hair(L, 0.0) },
  hairCrop: { label: 'Buzz cut', layer: 5, kind: 'hair', offset: 0.003, loose: 0.0, bridge: 3, hair: true, region: (L) => hair(L, 0.0) },
  hairCap: { label: 'Hair cap', layer: 5, kind: 'hair', offset: 0.008, loose: 0.0, bridge: 10, rim: 0.003, hair: true, region: (L) => hair(L, 0.12) },
};

function top(L, o) {
  const H = L.H, hh = L.headH;
  const hemY = L.hipsY + o.hem * H;
  const neckC = new THREE.Vector3(L.neck.x, L.neck.y + 0.012 * H, L.neck.z + 0.004 * H);
  const neckR = L.P.neckR * 1.25 * o.neck;
  const uA = L.upperArm, fA = L.foreArm;
  const sleeveS = o.sleeve <= 1 ? o.sleeve * uA : uA + (o.sleeve - 1) * fA;
  const armR = (o.armhole ? 0.045 * o.armhole : 0.09) * H;
  return (p, i) => {
    let c = hemY - p.y;                                             // above hem
    c = Math.max(c, p.y - Math.min(L.chinY - 0.01 * H, L.neck.y + 0.035 * H)); // stay below the jaw
    // neck hole (ellipse, scooped lower in front)
    const dx = (p.x - neckC.x) / (neckR * 1.25), dy = (p.y - neckC.y) / (neckR * (p.z > neckC.z ? 1.0 + o.neck * 0.25 : 0.8)), dz = (p.z - neckC.z) / (neckR * 1.4);
    c = Math.max(c, (1 - Math.sqrt(dx * dx + dy * dy + dz * dz)) * neckR);
    // sleeve ends cut only arm vertices when the body says which they are: in an A-posed bind pose
    // (MakeHuman) the forearms hang next to the waist and would punch holes in its sides
    if (!L.armMask || L.armMask[i]) for (const S of ['Left', 'Right']) c = Math.max(c, limbBeyond(p, L.arm[S], sleeveS, armR));
    if (o.bra) c = Math.max(c, p.y - (L.shoulderY - 0.02 * H));
    return c;
  };
}

function bottom(L, o) {
  const H = L.H;
  const waistY = L.hipsY + o.rise * H;
  const legCut = (L.thigh + L.shin) * o.leg;
  return (p) => {
    let c = p.y - waistY;
    if (o.brief) c = Math.max(c, -(p.y - (L.hipY - 0.06 * H)) - (Math.abs(p.x) < 0.06 * H ? 0.04 * H : 0));
    for (const S of ['Left', 'Right']) {
      c = Math.max(c, limbBeyond(p, L.leg[S], legCut, 0.075 * H * (o.flare || 1)));
      c = Math.max(c, limbBeyond(p, L.arm[S], L.upperArm * 0.4, 0.07 * H));
    }
    return c;
  };
}

function band(L, a, b) {
  const H = L.H;
  return (p) => {
    let c = Math.max(p.y - (L.hipsY + b * H), (L.hipsY + a * H) - p.y);
    for (const S of ['Left', 'Right']) c = Math.max(c, limbBeyond(p, L.arm[S], L.upperArm * 0.4, 0.07 * H));
    return c;
  };
}

function shoes(L, top) {
  const H = L.H;
  return (p) => {
    let c = p.y - (L.ankleY + (top - 0.04) * H);
    for (const S of ['Left', 'Right']) c = Math.max(c, limbBeyond(p, L.arm[S], L.upperArm * 0.4, 0.07 * H));
    return c;
  };
}

function hair(L, extra) {
  const H = L.H, hh = L.headH;
  const cy = L.chinY;
  return (p) => {
    // hairline: high at the forehead, low at the nape; sideburns down to ear top
    const zc = p.z / hh; // + front
    const front = cy + (0.70 - extra * 0.3) * hh, back = cy + (0.30 - extra) * hh;
    const t = Math.min(1, Math.max(0, (zc + 0.25) / 0.6));
    const line = back + (front - back) * t * t;
    let c = line - p.y;
    // keep ears and face clear
    const ex = Math.abs(p.x) - 0.31 * hh, ey = p.y - (cy + 0.46 * hh), ez = p.z + 0.02 * hh;
    c = Math.max(c, 0.12 * hh - Math.sqrt(ex * ex * 4 + ey * ey * 0.8 + ez * ez * 1.5));
    c = Math.max(c, cy + 0.2 * hh - p.y);
    return c;
  };
}

// ---------------------------------------------------------------- builder
function edgeKey(a, b) { return a < b ? a * 4194304 + b : b * 4194304 + a; }

// Prepare a body geometry for garment building: welded, with normals and adjacency.
export function prepareBodySource(bodyMesh) {
  const g = bodyMesh.geometry;
  return { pos: g.attributes.position.array, nor: g.attributes.normal.array, si: g.attributes.skinIndex.array, sw: g.attributes.skinWeight.array, index: g.index.array, nV: g.attributes.position.count };
}

function mixWeights(src, ids, ws) {
  const acc = new Map();
  for (let k = 0; k < ids.length; k++) for (let j = 0; j < 4; j++) {
    const b = src.si[ids[k] * 4 + j], w = src.sw[ids[k] * 4 + j] * ws[k];
    if (w > 0) acc.set(b, (acc.get(b) || 0) + w);
  }
  const arr = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const s = arr.reduce((a, e) => a + e[1], 0) || 1;
  const si = [0, 0, 0, 0], sw = [0, 0, 0, 0];
  arr.forEach((e, i) => { si[i] = e[0]; sw[i] = e[1] / s; });
  return { si, sw };
}

export function buildGarmentGeometry(src, regionFn, spec, H) {
  const { pos, nor, index, nV } = src;
  const val = new Float32Array(nV);
  const p = new THREE.Vector3();
  for (let i = 0; i < nV; i++) { p.fromArray(pos, i * 3); val[i] = regionFn(p, i); }

  const P = [], N = [], SI = [], SW = [], V0 = [];
  const map = new Int32Array(nV).fill(-1);
  const edgeV = new Map();
  const addOrig = (i) => {
    if (map[i] >= 0) return map[i];
    map[i] = P.length / 3;
    P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); N.push(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]);
    for (let j = 0; j < 4; j++) { SI.push(src.si[i * 4 + j]); SW.push(src.sw[i * 4 + j]); }
    return map[i];
  };
  const addEdge = (a, b) => {
    const k = edgeKey(a, b);
    if (edgeV.has(k)) return edgeV.get(k);
    const t = val[a] / (val[a] - val[b]);
    const id = P.length / 3;
    for (let c = 0; c < 3; c++) P.push(pos[a * 3 + c] + (pos[b * 3 + c] - pos[a * 3 + c]) * t);
    const n = [0, 1, 2].map((c) => nor[a * 3 + c] + (nor[b * 3 + c] - nor[a * 3 + c]) * t);
    const nl = Math.hypot(...n) || 1; N.push(n[0] / nl, n[1] / nl, n[2] / nl);
    const w = mixWeights(src, [a, b], [1 - t, t]);
    SI.push(...w.si); SW.push(...w.sw);
    edgeV.set(k, id); return id;
  };
  const I = [];
  for (let f = 0; f < index.length; f += 3) {
    const v = [index[f], index[f + 1], index[f + 2]];
    const ins = v.map((i) => val[i] < 0);
    const nIn = ins[0] + ins[1] + ins[2];
    if (nIn === 0) continue;
    if (nIn === 3) { I.push(addOrig(v[0]), addOrig(v[1]), addOrig(v[2])); continue; }
    // clip polygon (keep winding)
    const poly = [];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      if (ins[e]) poly.push(addOrig(a));
      if (ins[e] !== ins[(e + 1) % 3]) poly.push(addEdge(a, b));
    }
    for (let k = 1; k < poly.length - 1; k++) I.push(poly[0], poly[k], poly[k + 1]);
  }
  const nG = P.length / 3;
  if (!nG) return null;

  // offset + bridging relaxation
  const base = new Float32Array(P), nrm = new Float32Array(N);
  const out = new Float32Array(P);
  const off = new Float32Array(nG);
  for (let i = 0; i < nG; i++) {
    let o = (spec.offset + spec.loose) * (H / 1.7);
    if (spec.shoe && nrm[i * 3 + 1] < -0.5) o *= 0.35;         // thin sole underfoot
    off[i] = o;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = base[i * 3 + c] + nrm[i * 3 + c] * o;
  }
  // adjacency
  const nb = Array.from({ length: nG }, () => []);
  for (let f = 0; f < I.length; f += 3) for (let e = 0; e < 3; e++) { const a = I[f + e], b = I[f + (e + 1) % 3]; nb[a].push(b); nb[b].push(a); }
  const tmp = new Float32Array(out.length);
  const minOff = spec.offset * (H / 1.7) * 0.8;
  for (let it = 0; it < (spec.bridge || 0); it++) {
    for (let i = 0; i < nG; i++) {
      const L = nb[i]; if (!L.length) { for (let c = 0; c < 3; c++) tmp[i * 3 + c] = out[i * 3 + c]; continue; }
      let ax = 0, ay = 0, az = 0;
      for (const j of L) { ax += out[j * 3]; ay += out[j * 3 + 1]; az += out[j * 3 + 2]; }
      ax /= L.length; ay /= L.length; az /= L.length;
      let x = out[i * 3] * 0.4 + ax * 0.6, y = out[i * 3 + 1] * 0.4 + ay * 0.6, z = out[i * 3 + 2] * 0.4 + az * 0.6;
      // never sink below the minimum offset along the body normal
      const dx = x - base[i * 3], dy = y - base[i * 3 + 1], dz = z - base[i * 3 + 2];
      const dn = dx * nrm[i * 3] + dy * nrm[i * 3 + 1] + dz * nrm[i * 3 + 2];
      if (dn < minOff) { const k = minOff - dn; x += nrm[i * 3] * k; y += nrm[i * 3 + 1] * k; z += nrm[i * 3 + 2] * k; }
      tmp[i * 3] = x; tmp[i * 3 + 1] = y; tmp[i * 3 + 2] = z;
    }
    out.set(tmp);
  }

  // hem rims along boundary edges
  const ec = new Map();
  for (let f = 0; f < I.length; f += 3) for (let e = 0; e < 3; e++) {
    const a = I[f + e], b = I[f + (e + 1) % 3]; const k = edgeKey(a, b);
    const r = ec.get(k); if (r) r.n++; else ec.set(k, { a, b, n: 1 });
  }
  const pos2 = Array.from(out), nor2 = Array.from(nrm), si2 = SI.slice(), sw2 = SW.slice();
  const inner = new Map();
  const rimDepth = (spec.rim ?? 0.004) * (H / 1.7);
  const getInner = (i) => {
    if (inner.has(i)) return inner.get(i);
    const id = pos2.length / 3;
    for (let c = 0; c < 3; c++) pos2.push(out[i * 3 + c] - nrm[i * 3 + c] * (off[i] + rimDepth));
    nor2.push(-nrm[i * 3], -nrm[i * 3 + 1], -nrm[i * 3 + 2]);
    for (let j = 0; j < 4; j++) { si2.push(SI[i * 4 + j]); sw2.push(SW[i * 4 + j]); }
    inner.set(i, id); return id;
  };
  for (const { a, b, n } of ec.values()) {
    if (n !== 1) continue;
    // boundary edge a->b appears in a face with that orientation; rim goes inward
    const ia = getInner(a), ib = getInner(b);
    I.push(b, a, ia, b, ia, ib);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si2, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw2, 4));
  geo.setIndex(I);
  geo.computeVertexNormals();
  // keep bridged normals smooth but oriented outward like the body
  return { geo, val };
}

// Per-vertex region values of each garment over the body (for hiding covered
// body faces). Runtime data only.
export const coverage = new WeakMap();

// Build a garment SkinnedMesh bound to the character's skeleton.
export function makeGarment(character, type, opts = {}) {
  const spec = GARMENTS[type];
  if (!spec) throw new Error('unknown garment ' + type);
  const L = character.landmarks || (character.landmarks = landmarks(character.rig, character.P));
  const src = character.bodySource || (character.bodySource = prepareBodySource(character.body.mesh));
  if ((character.body.isMH || character.body.isGNM) && !L.armMask) {
    const arm = character.body.skeleton.bones.map((b) => /Arm|Hand/.test(b.name));
    L.armMask = new Uint8Array(src.nV);
    for (let i = 0; i < src.nV; i++) L.armMask[i] = arm[src.si[i * 4]] ? 1 : 0;
  }
  const region = spec.region(L, opts);
  const built = buildGarmentGeometry(src, region, { ...spec, ...opts.spec }, character.P.H);
  if (!built) return null;
  const mat = makeFabricMaterial({ portable: character.portable, texture: character.texture,
    kind: spec.kind, color: opts.color || '#777', scale: opts.scale ?? { denim: 9, jersey: 22, fleece: 10, canvas: 18, hair: 7, leather: 6 }[spec.kind],
    rough: spec.hair ? 0.55 : opts.rough, sheen: spec.hair ? 0.9 : undefined, stripe: opts.stripe, fade: opts.fade, bumpScale: spec.hair ? 1.4 : 0.6,
  });
  if (src.charToGeo) built.geo.applyMatrix4(src.charToGeo);
  const mesh = new THREE.SkinnedMesh(built.geo, mat);
  mesh.name = 'Garment_' + type;
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
  mesh.bind(character.body.skeleton, (character.body.bindMesh || character.body.mesh).bindMatrix);
  mesh.userData = { type, layer: spec.layer };
  coverage.set(mesh, built.val); // runtime-only; kept out of userData so it never reaches GLB extras
  return mesh;
}

// Remove body triangles fully hidden by opaque garments (avoids poke-through).
export function hideCovered(character, margin, extra = null) {
  const src = character.bodySource;
  if (src?.glb && !src.renderMap) return; // imported meshes keep their own topology
  const map = src?.renderMap; // render vertex -> welded body-source vertex (MakeHuman bodies)
  const body = map ? character.body.main : character.body.mesh;
  const g = body.geometry;
  if (!character._fullIndex) character._fullIndex = g.index.array.slice();
  const full = character._fullIndex;
  const nV = map ? src.nV : g.attributes.position.count;
  const H = character.P.H;
  const m = margin ?? 0.012 * H;
  const covered = new Uint8Array(nV);
  for (const gm of character.garments) {
    const val = coverage.get(gm);
    if (!val || gm.userData.type.startsWith('hair')) continue;
    for (let i = 0; i < nV; i++) if (val[i] < -m) covered[i] = 1;
  }
  // skin under MakeHuman clothes (their delete lists, as welded-vertex flags)
  if (extra) for (let i = 0; i < nV; i++) if (extra[i * 3] > 0.99) covered[i] = 1;
  const cov = map ? (i) => map[i] >= 0 && covered[map[i]] : (i) => covered[i];
  const keep = [];
  for (let f = 0; f < full.length; f += 3) if (!(cov(full[f]) && cov(full[f + 1]) && cov(full[f + 2]))) keep.push(full[f], full[f + 1], full[f + 2]);
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(keep), 1));
}
