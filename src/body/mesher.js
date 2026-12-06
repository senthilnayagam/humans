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
      let v = evalList(list, n, x, y, z);
      if (Math.abs(v) < 2e-5) v = 2e-5; // neighbours must agree on sign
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

  // Vertices: one per sign-changing cell.
  const cellVert = new Map();
  const ckey = (i, j, k) => i + NC[0] * (j + NC[1] * k);
  const P = [], owner = [];
  const corner = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const cv = new Float32Array(8);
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
      let sx = 0, sy = 0, sz = 0, cnt = 0;
      for (const [a, b] of edges) {
        const va = cv[a], vb = cv[b];
        if ((va > 0) === (vb > 0)) continue;
        const t = va / (va - vb);
        const oa = corner[a], ob = corner[b];
        sx += oa[0] + (ob[0] - oa[0]) * t; sy += oa[1] + (ob[1] - oa[1]) * t; sz += oa[2] + (ob[2] - oa[2]) * t; cnt++;
      }
      const gi = blk.bx * B + i, gj = blk.by * B + j, gk = blk.bz * B + k;
      if (gi >= NC[0] || gj >= NC[1] || gk >= NC[2]) continue;
      cellVert.set(ckey(gi, gj, gk), P.length / 3);
      P.push(mn[0] + (gi + sx / cnt) * vs, mn[1] + (gj + sy / cnt) * vs, mn[2] + (gk + sz / cnt) * vs);
      owner.push(blk);
    }
  }

  // Faces: a quad for every sign-changing grid edge.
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
          const vi = cellVert.get(ckey(g[0], g[1], g[2]));
          if (vi === undefined) { ok = false; break; }
          q.push(vi);
        }
        if (!ok) continue;
        if (v0 > 0) q.reverse();
        // split along the shorter diagonal
        const d02 = dist2(P, q[0], q[2]), d13 = dist2(P, q[1], q[3]);
        if (d02 <= d13) I.push(q[0], q[1], q[2], q[0], q[2], q[3]);
        else I.push(q[0], q[1], q[3], q[1], q[2], q[3]);
      }
    }
  }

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
