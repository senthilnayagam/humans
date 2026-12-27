// Sparse-block surface nets over an SDF primitive list, plus skin weights.
// Only 8³ blocks near the surface are sampled, so 4–5 mm voxels stay cheap.
import { prepare, evalList, primDist, OP_ADD } from './sdf.js';

const B = 8; // cells per block edge

export function meshSDF(primsIn, voxel, opts = {}) {
  const prims = prepare(primsIn);
  const vs = voxel;
  // bounds from additive primitives
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const p of prims) if (p.op === OP_ADD) for (let a = 0; a < 3; a++) {
    mn[a] = Math.min(mn[a], p.bound.c[a] - p.bound.r); mx[a] = Math.max(mx[a], p.bound.c[a] + p.bound.r);
  }
  for (let a = 0; a < 3; a++) { mn[a] -= 2 * vs; mx[a] += 2 * vs; }
  if (opts.clipMinY !== undefined) mn[1] = Math.max(mn[1], opts.clipMinY);
  const NC = [0, 1, 2].map((a) => Math.ceil((mx[a] - mn[a]) / vs)); // cells
  const NB = NC.map((n) => Math.ceil(n / B));
  const hd = B * vs * Math.sqrt(3) / 2;

  const blocks = new Map(); // blockKey -> { list, n, vals }
  const bkey = (bx, by, bz) => bx + NB[0] * (by + NB[1] * bz);
  const S = B + 1;
  const list = new Array(prims.length);

  const visited = new Uint8Array(NB[0] * NB[1] * NB[2]);
  const PX = NB[0] * B + 1, PY = NB[1] * B + 1;
  const faceCache = new Map();
  const queue = [];
  // Sample one block fully; keep it if the surface passes through it.
  const sample = (bx, by, bz, force) => {
    const key = bkey(bx, by, bz);
    if (visited[key]) return; visited[key] = 1;
    const cx = mn[0] + (bx + 0.5) * B * vs, cy = mn[1] + (by + 0.5) * B * vs, cz = mn[2] + (bz + 0.5) * B * vs;
    let n = 0;
    for (const p of prims) {
      const dc = Math.hypot(cx - p.bound.c[0], cy - p.bound.c[1], cz - p.bound.c[2]) - p.bound.r;
      if (dc > hd * 3 + p.k * 4 + 0.05) continue;
      // cull with the primitive's own distance estimate (Lipschitz ~1)
      if (primDist(p, cx, cy, cz) < hd * 1.4 + vs * 2 + p.k * 3.2) list[n++] = p;
    }
    if (!n) return;
    if (!force) {
      const dC = evalList(list, n, cx, cy, cz);
      if (Math.abs(dC) > hd * 1.6) { visited[key] = 0; return; }
    }
    const vals = new Float32Array(S * S * S);
    let pos = 0, neg = 0;
    for (let k = 0; k < S; k++) for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = mn[0] + (bx * B + i) * vs, y = mn[1] + (by * B + j) * vs, z = mn[2] + (bz * B + k) * vs;
      const onFace = i === 0 || j === 0 || k === 0 || i === B || j === B || k === B;
      let v;
      // samples on block faces are shared with neighbours: compute once, reuse,
      // so adjacent blocks always see identical values (watertight seams)
      const pk = onFace ? (bx * B + i) + PX * ((by * B + j) + PY * (bz * B + k)) : -1;
      if (onFace && faceCache.has(pk)) v = faceCache.get(pk);
      else {
        v = evalList(list, n, x, y, z);
        if (Math.abs(v) < 2e-5) v = 2e-5;
        if (onFace) faceCache.set(pk, v);
      }
      vals[i + S * (j + S * k)] = v;
      if (v > 0) pos++; else neg++;
    }
    if (!pos || !neg) return;
    blocks.set(key, { bx, by, bz, list: list.slice(0, n), n, vals });
    queue.push(bx, by, bz);
  };
  for (let bz = 0; bz < NB[2]; bz++) for (let by = 0; by < NB[1]; by++) for (let bx = 0; bx < NB[0]; bx++) sample(bx, by, bz, false);
  // Dilation: follow the surface into neighbours the distance estimate skipped.
  while (queue.length) {
    const bz = queue.pop(), by = queue.pop(), bx = queue.pop();
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = bx + dx, y = by + dy, z = bz + dz;
      if (x < 0 || y < 0 || z < 0 || x >= NB[0] || y >= NB[1] || z >= NB[2]) continue;
      sample(x, y, z, true);
    }
  }

  // Vertices: one per surface *patch* in each sign-changing cell ("manifold
  // surface nets"). Crossing edges are paired on every cube face; ambiguous
  // faces are resolved with the asymptotic decider, which depends only on the
  // face's corner values, so both neighbouring cells agree. This keeps the mesh
  // 2-manifold where thin gaps (touching thighs, fingers) cross a cell twice.
  const ckey = (i, j, k) => i + NC[0] * (j + NC[1] * k);
  const P = [], owner = [];
  const corner = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const edgeOf = new Int8Array(64).fill(-1);
  edges.forEach(([a, b], e) => { edgeOf[a * 8 + b] = e; edgeOf[b * 8 + a] = e; });
  const faces = [[0, 2, 6, 4], [1, 3, 7, 5], [0, 1, 5, 4], [2, 3, 7, 6], [0, 1, 3, 2], [4, 5, 7, 6]];
  const edgeVert = new Map(); // cellKey*12 + edge -> vertex id
  const cv = new Float32Array(8);
  const par = new Int8Array(12);
  const find = (x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
  const unite = (a, b) => { a = find(a); b = find(b); if (a !== b) par[a] = b; };
  for (const blk of blocks.values()) {
    const { vals } = blk;
    for (let k = 0; k < B; k++) for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) {
      let m = 0;
      for (let c = 0; c < 8; c++) {
        const o = corner[c];
        const v = vals[(i + o[0]) + S * ((j + o[1]) + S * (k + o[2]))];
        cv[c] = v; if (v > 0) m |= 1 << c;
      }
      if (m === 0 || m === 255) continue;
      const gi = blk.bx * B + i, gj = blk.by * B + j, gk = blk.bz * B + k;
      if (gi >= NC[0] || gj >= NC[1] || gk >= NC[2]) continue;
      for (let e = 0; e < 12; e++) par[e] = e;
      for (const f of faces) {
        const x = [], s0 = cv[f[0]] > 0;
        for (let q = 0; q < 4; q++) {
          const a = f[q], b = f[(q + 1) % 4];
          if ((cv[a] > 0) !== (cv[b] > 0)) x.push(edgeOf[a * 8 + b]);
        }
        if (x.length === 2) unite(x[0], x[1]);
        else if (x.length === 4) {
          // x[q] is the edge f[q]-f[q+1]; asymptotic decider on the bilinear saddle
          const a = cv[f[0]], b = cv[f[1]], c = cv[f[2]], d = cv[f[3]];
          const den = a + c - b - d;
          const saddle = Math.abs(den) > 1e-12 ? (a * c - b * d) / den : (a + b + c + d) / 4;
          if ((saddle > 0) === s0) { unite(x[0], x[1]); unite(x[2], x[3]); } // f0,f2 connected: curves cut corners f1, f3
          else { unite(x[3], x[0]); unite(x[1], x[2]); }
        }
      }
      const acc = new Map();
      for (let e = 0; e < 12; e++) {
        const [a, b] = edges[e];
        const va = cv[a], vb = cv[b];
        if ((va > 0) === (vb > 0)) continue;
        const t = va / (va - vb);
        const oa = corner[a], ob = corner[b];
        const r = find(e);
        let A = acc.get(r);
        if (!A) acc.set(r, (A = { x: 0, y: 0, z: 0, n: 0, list: [] }));
        A.x += oa[0] + (ob[0] - oa[0]) * t; A.y += oa[1] + (ob[1] - oa[1]) * t; A.z += oa[2] + (ob[2] - oa[2]) * t; A.n++;
        A.list.push(e);
      }
      const key = ckey(gi, gj, gk) * 12;
      for (const A of acc.values()) {
        const id = P.length / 3;
        P.push(mn[0] + (gi + A.x / A.n) * vs, mn[1] + (gj + A.y / A.n) * vs, mn[2] + (gk + A.z / A.n) * vs);
        owner.push(blk);
        for (const e of A.list) edgeVert.set(key + e, id);
      }
    }
  }

  // Faces: a quad for every sign-changing grid edge, using in each of the four
  // cells the patch vertex that owns this edge.
  const I = [];
  for (const blk of blocks.values()) {
    const { vals } = blk;
    for (let k = 0; k < B; k++) for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) {
      const v0 = vals[i + S * (j + S * k)];
      const gi = blk.bx * B + i, gj = blk.by * B + j, gk = blk.bz * B + k;
      for (let a = 0; a < 3; a++) {
        const o = [0, 0, 0]; o[a] = 1;
        const v1 = vals[(i + o[0]) + S * ((j + o[1]) + S * (k + o[2]))];
        if ((v0 > 0) === (v1 > 0)) continue;
        const b = (a + 1) % 3, c = (a + 2) % 3;
        const q = [];
        let ok = true;
        for (const [db, dc] of [[-1, -1], [0, -1], [0, 0], [-1, 0]]) {
          const g = [gi, gj, gk]; g[b] += db; g[c] += dc;
          if (g[b] < 0 || g[c] < 0) { ok = false; break; }
          // this grid edge in the neighbour cell's local corner indices
          const lo = [0, 0, 0]; lo[b] = -db; lo[c] = -dc;
          const ca = lo[0] + 2 * lo[1] + 4 * lo[2], cb = ca + (a === 0 ? 1 : a === 1 ? 2 : 4);
          const vi = edgeVert.get(ckey(g[0], g[1], g[2]) * 12 + edgeOf[ca * 8 + cb]);
          if (vi === undefined) { ok = false; break; }
          q.push(vi);
        }
        if (!ok) continue;
        if (v0 > 0) q.reverse();
        const u = q.filter((v, n) => q.indexOf(v) === n);
        if (u.length < 3) continue;
        if (u.length === 3) { I.push(u[0], u[1], u[2]); continue; }
        // split along the shorter diagonal
        const d02 = dist2(P, q[0], q[2]), d13 = dist2(P, q[1], q[3]);
        if (d02 <= d13) I.push(q[0], q[1], q[2], q[0], q[2], q[3]);
        else I.push(q[0], q[1], q[3], q[1], q[2], q[3]);
      }
    }
  }

  splitNonManifold(P, owner, I);

  // Project vertices onto the surface and take gradient normals.
  const nV = P.length / 3;
  const pos = new Float32Array(P), nor = new Float32Array(nV * 3);
  const e = vs * 0.35;
  for (let vi = 0; vi < nV; vi++) {
    const blk = owner[vi];
    let x = pos[vi * 3], y = pos[vi * 3 + 1], z = pos[vi * 3 + 2];
    let gx = 0, gy = 0, gz = 0;
    for (let it = 0; it < 3; it++) {
      const d = evalList(blk.list, blk.n, x, y, z);
      gx = evalList(blk.list, blk.n, x + e, y, z) - evalList(blk.list, blk.n, x - e, y, z);
      gy = evalList(blk.list, blk.n, x, y + e, z) - evalList(blk.list, blk.n, x, y - e, z);
      gz = evalList(blk.list, blk.n, x, y, z + e) - evalList(blk.list, blk.n, x, y, z - e);
      const ux = gx / (2 * e), uy = gy / (2 * e), uz = gz / (2 * e);
      const g2 = ux * ux + uy * uy + uz * uz;
      if (it === 2 || g2 < 1e-10) break;
      let sx = d * ux / g2, sy = d * uy / g2, sz = d * uz / g2;
      const sl = Math.hypot(sx, sy, sz), lim = vs * 0.6;
      if (sl > lim) { sx *= lim / sl; sy *= lim / sl; sz *= lim / sl; }
      x -= sx; y -= sy; z -= sz;
    }
    pos[vi * 3] = x; pos[vi * 3 + 1] = y; pos[vi * 3 + 2] = z;
    const gl = Math.hypot(gx, gy, gz) || 1;
    nor[vi * 3] = gx / gl; nor[vi * 3 + 1] = gy / gl; nor[vi * 3 + 2] = gz / gl;
  }
  return { position: pos, normal: nor, index: new Uint32Array(I), prims };
}

// Where two sheets touch along an edge (4 faces) or at a vertex, give each
// fan of faces around a vertex its own copy of that vertex. Fans are joined
// only through edges used by exactly two faces, so sheets separate cleanly and
// no open edges are created.
function splitNonManifold(P, owner, I) {
  const ek = (a, b) => (a < b ? a * 2097152 + b : b * 2097152 + a);
  const cnt = new Map();
  for (let f = 0; f < I.length; f += 3) for (let e = 0; e < 3; e++) { const k = ek(I[f + e], I[f + (e + 1) % 3]); cnt.set(k, (cnt.get(k) || 0) + 1); }
  let bad = false;
  for (const c of cnt.values()) if (c > 2) { bad = true; break; }
  // one pairing per non-manifold edge (each A->B face with a B->A face),
  // shared by both endpoints so the split stays consistent
  const pairOf = new Map(); // face*3+edge -> partner face
  if (bad) {
    const faces = new Map();
    for (let f = 0; f < I.length; f += 3) for (let e = 0; e < 3; e++) {
      const a = I[f + e], b = I[f + (e + 1) % 3], k = ek(a, b);
      if (cnt.get(k) <= 2) continue;
      if (!faces.has(k)) faces.set(k, { fw: [], bw: [] });
      (a < b ? faces.get(k).fw : faces.get(k).bw).push(f);
    }
    for (const [k, { fw, bw }] of faces) for (let i = 0; i < Math.min(fw.length, bw.length); i++) {
      pairOf.set(k * 64 + (fw[i] % 64), bw[i]); // keyed by edge + face
      pairOf.set(k * 64 + (bw[i] % 64), fw[i]);
      (pairOf.lists || (pairOf.lists = new Map())).set(k, [fw, bw]);
    }
  }
  const partner = (k, f) => {
    const L = pairOf.lists && pairOf.lists.get(k); if (!L) return -1;
    const [fw, bw] = L; let i = fw.indexOf(f); if (i >= 0) return i < bw.length ? bw[i] : -1;
    i = bw.indexOf(f); return i >= 0 && i < fw.length ? fw[i] : -1;
  };
  const nV = P.length / 3;
  const inc = Array.from({ length: nV }, () => []);
  for (let f = 0; f < I.length; f += 3) for (let e = 0; e < 3; e++) inc[I[f + e]].push(f);
  const renames = [];
  for (let v = 0; v < nV; v++) {
    const F = inc[v];
    if (F.length < 2) continue;
    // union faces around v that share a manifold edge (v, x)
    const par = F.map((_, i) => i);
    const find = (x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
    const byOther = new Map();
    const idx = new Map(F.map((f, i) => [f, i]));
    F.forEach((f, i) => {
      for (let e = 0; e < 3; e++) {
        const x = I[f + e]; if (x === v) continue;
        const k = ek(v, x), c = cnt.get(k);
        if (c === 2) {
          if (byOther.has(x)) { const a = find(byOther.get(x)), b = find(i); if (a !== b) par[a] = b; }
          else byOther.set(x, i);
        } else if (c > 2) {
          const p = partner(k, f);
          if (p >= 0 && idx.has(p)) { const a = find(idx.get(p)), b = find(i); if (a !== b) par[a] = b; }
        }
      }
    });
    const roots = new Map();
    F.forEach((f, i) => { const r = find(i); if (!roots.has(r)) roots.set(r, []); roots.get(r).push(f); });
    if (roots.size < 2) continue;
    let first = true;
    for (const faces of roots.values()) {
      if (first) { first = false; continue; }
      const nv = P.length / 3;
      P.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); owner.push(owner[v]);
      renames.push(v, nv, faces);
    }
  }
  // apply after all fans were found from the original indices
  for (let r = 0; r < renames.length; r += 3) {
    const v = renames[r], nv = renames[r + 1];
    for (const f of renames[r + 2]) for (let e = 0; e < 3; e++) if (I[f + e] === v) I[f + e] = nv;
  }
  // Leftover pinches (both endpoints joined elsewhere): flip the diagonal of
  // one opposite-facing face pair, which moves it off the shared edge while
  // keeping the surface closed.
  for (let pass = 0; pass < 3; pass++) {
    const map = new Map();
    for (let f = 0; f < I.length; f += 3) for (let e = 0; e < 3; e++) {
      const a = I[f + e], b = I[f + (e + 1) % 3], k = ek(a, b);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(f, e);
    }
    let fixed = 0;
    for (const [k, L] of map) {
      if (L.length <= 4) continue;
      let fwF = -1, fwE = -1, bwF = -1, bwE = -1, nf = 0, nb = 0;
      for (let i = 0; i < L.length; i += 2) {
        const f = L[i], e = L[i + 1], a = I[f + e], b = I[f + (e + 1) % 3];
        if (a < b) { if (++nf === 2) { fwF = f; fwE = e; } } else if (++nb === 2) { bwF = f; bwE = e; }
      }
      if (fwF < 0 || bwF < 0) continue;
      const a = I[fwF + fwE], b = I[fwF + (fwE + 1) % 3], C = I[fwF + (fwE + 2) % 3];
      const D = I[bwF + (bwE + 2) % 3];
      if (C === D || map.has(ek(C, D))) continue;
      I[fwF] = C; I[fwF + 1] = a; I[fwF + 2] = D;
      I[bwF] = D; I[bwF + 1] = b; I[bwF + 2] = C;
      map.set(ek(C, D), []);
      fixed++;
    }
    if (!fixed) break;
  }
  return bad;
}

function dist2(P, a, b) {
  const dx = P[a * 3] - P[b * 3], dy = P[a * 3 + 1] - P[b * 3 + 1], dz = P[a * 3 + 2] - P[b * 3 + 2];
  return dx * dx + dy * dy + dz * dz;
}

// Vertex adjacency (CSR) from an index buffer.
export function adjacency(nV, index) {
  const deg = new Uint32Array(nV);
  for (let i = 0; i < index.length; i += 3) for (let e = 0; e < 3; e++) deg[index[i + e]] += 2;
  const off = new Uint32Array(nV + 1);
  for (let i = 0; i < nV; i++) off[i + 1] = off[i] + deg[i];
  const nb = new Uint32Array(off[nV]); const fill = off.slice(0, nV);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    nb[fill[a]++] = b; nb[fill[a]++] = c; nb[fill[b]++] = c; nb[fill[b]++] = a; nb[fill[c]++] = a; nb[fill[c]++] = b;
  }
  return { off, nb };
}

// Skin weights: softmax over primitive distances, grouped by bone, then
// diffused over the mesh and trimmed to 4 influences.
export function skinWeights(mesh, boneIndex, nBones, opts = {}) {
  const { position: pos, index, prims } = mesh;
  const nV = pos.length / 3;
  const add = prims.filter((p) => p.op === OP_ADD && boneIndex[p.bone] !== undefined);
  const W = new Float32Array(nV * nBones);
  for (let v = 0; v < nV; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    let dmin = 1e9;
    const ds = [];
    for (const p of add) {
      const db = Math.hypot(x - p.bound.c[0], y - p.bound.c[1], z - p.bound.c[2]) - p.bound.r;
      if (db > 0.06) continue;
      const d = primDist(p, x, y, z);
      ds.push(p, d);
      if (d < dmin) dmin = d;
    }
    let sum = 0;
    for (let i = 0; i < ds.length; i += 2) {
      const p = ds[i], d = ds[i + 1];
      const sig = Math.max(p.k * 0.4, 0.002);
      const w = Math.exp(-(d - dmin) / sig);
      if (w < 1e-4) continue;
      W[v * nBones + boneIndex[p.bone]] += w; sum += w;
    }
    if (sum > 0) for (let b = 0; b < nBones; b++) W[v * nBones + b] /= sum;
  }
  // diffuse
  const { off, nb } = adjacency(nV, index);
  const iters = opts.smooth ?? 3;
  let A = W, Bf = new Float32Array(W.length);
  for (let it = 0; it < iters; it++) {
    for (let v = 0; v < nV; v++) {
      const s = off[v], e = off[v + 1], n = e - s;
      for (let b = 0; b < nBones; b++) {
        let acc = 0;
        for (let q = s; q < e; q++) acc += A[nb[q] * nBones + b];
        Bf[v * nBones + b] = n ? A[v * nBones + b] * 0.5 + (acc / n) * 0.5 : A[v * nBones + b];
      }
    }
    [A, Bf] = [Bf, A];
  }
  return top4(A, nV, nBones);
}

export function top4(A, nV, nBones) {
  const si = new Uint16Array(nV * 4), sw = new Float32Array(nV * 4);
  const bi = [0, 0, 0, 0], bw = [0, 0, 0, 0];
  for (let v = 0; v < nV; v++) {
    bw.fill(0); bi.fill(0);
    for (let b = 0; b < nBones; b++) {
      const w = A[v * nBones + b];
      if (w <= bw[3]) continue;
      let k = 3; while (k > 0 && bw[k - 1] < w) { bw[k] = bw[k - 1]; bi[k] = bi[k - 1]; k--; }
      bw[k] = w; bi[k] = b;
    }
    const s = bw[0] + bw[1] + bw[2] + bw[3] || 1;
    for (let k = 0; k < 4; k++) { si[v * 4 + k] = bi[k]; sw[v * 4 + k] = bw[k] / s; }
  }
  return { skinIndex: si, skinWeight: sw };
}
