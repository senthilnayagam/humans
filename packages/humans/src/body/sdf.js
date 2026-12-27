// Signed-distance primitives with smooth blending. Pure JS, no three.js, so it
// runs in the worker. Every primitive carries the bone that owns it: skin
// weights fall out of "which primitive is this vertex closest to".

export const T_SPH = 0, T_ELL = 1, T_RC = 2, T_LID = 3;
export const OP_ADD = 0, OP_SUB = 1;

// Primitive record (plain object so it can be posted to a worker):
// { t, op, k, bone, c:[3], r, radii:[3], u,v,w:[3] basis, a,b, ra, rb, bound:{c,r}, skin:bool }

export function sph(c, r, bone, k = 0.01, op = OP_ADD) {
  return { t: T_SPH, op, k, bone, c, r, bound: { c, r: r + k } };
}

export function ell(c, radii, basis, bone, k = 0.01, op = OP_ADD) {
  const [u, v, w] = basis || [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const mr = Math.max(...radii) / 5; radii = radii.map((r) => Math.max(r, mr)); // keep the distance estimate sane
  return { t: T_ELL, op, k, bone, c, radii, u, v, w, bound: { c, r: Math.max(...radii) + k } };
}

export function rc(a, b, ra, rb, bone, k = 0.01, op = OP_ADD) {
  const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  return { t: T_RC, op, k, bone, a, b, ra, rb, bound: { c, r: L / 2 + Math.max(ra, rb) + k } };
}

// Eyelid shell: sphere minus an almond-shaped slit (ellipsoid) in front.
export function lid(c, r, slitC, slitRadii, basis, bone, k = 0.004) {
  const [u, v, w] = basis;
  return { t: T_LID, op: OP_ADD, k, bone, c, r, sc: slitC, radii: slitRadii, u, v, w, bound: { c, r: r + k } };
}

// Basis whose v-axis follows a direction (for limb-aligned ellipsoids).
export function basisAlong(d, fwdHint = [0, 0, 1]) {
  const v = norm(d);
  let w = sub(fwdHint, mul(v, dot(fwdHint, v)));
  if (Math.hypot(...w) < 1e-4) w = [1, 0, 0];
  w = norm(w);
  const u = cross(v, w);
  return [u, v, w];
}

function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

function ellD(x, y, z, cx, cy, cz, rx, ry, rz, u, v, w) {
  const px = x - cx, py = y - cy, pz = z - cz;
  const lx = px * u[0] + py * u[1] + pz * u[2];
  const ly = px * v[0] + py * v[1] + pz * v[2];
  const lz = px * w[0] + py * w[1] + pz * w[2];
  const ax = lx / rx, ay = ly / ry, az = lz / rz;
  const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
  const bx = lx / (rx * rx), by = ly / (ry * ry), bz = lz / (rz * rz);
  const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
  if (k1 < 1e-12) return -Math.min(rx, ry, rz);
  return k0 * (k0 - 1) / k1;
}

// Precompute round-cone constants once.
export function prepare(prims) {
  for (const p of prims) {
    if (p.t === T_RC) {
      const ba = sub(p.b, p.a);
      p.ba = ba; p.l2 = dot(ba, ba); p.rr = p.ra - p.rb;
      p.a2 = p.l2 - p.rr * p.rr; p.il2 = 1 / p.l2;
    }
  }
  return prims;
}

export function primDist(p, x, y, z) {
  switch (p.t) {
    case T_SPH: return Math.hypot(x - p.c[0], y - p.c[1], z - p.c[2]) - p.r;
    case T_ELL: return ellD(x, y, z, p.c[0], p.c[1], p.c[2], p.radii[0], p.radii[1], p.radii[2], p.u, p.v, p.w);
    case T_RC: {
      const pax = x - p.a[0], pay = y - p.a[1], paz = z - p.a[2];
      const ba = p.ba, l2 = p.l2;
      const yy = pax * ba[0] + pay * ba[1] + paz * ba[2];
      const zz = yy - l2;
      const qx = pax * l2 - ba[0] * yy, qy = pay * l2 - ba[1] * yy, qz = paz * l2 - ba[2] * yy;
      const x2 = qx * qx + qy * qy + qz * qz;
      const y2 = yy * yy * l2, z2 = zz * zz * l2;
      const k = Math.sign(p.rr) * p.rr * p.rr * x2;
      if (Math.sign(zz) * p.a2 * z2 > k) return Math.sqrt(x2 + z2) * p.il2 - p.rb;
      if (Math.sign(yy) * p.a2 * y2 < k) return Math.sqrt(x2 + y2) * p.il2 - p.ra;
      return (Math.sqrt(x2 * p.a2 * p.il2) + yy * p.rr) * p.il2 - p.ra;
    }
    case T_LID: {
      const ds = Math.hypot(x - p.c[0], y - p.c[1], z - p.c[2]) - p.r;
      const de = ellD(x, y, z, p.sc[0], p.sc[1], p.sc[2], p.radii[0], p.radii[1], p.radii[2], p.u, p.v, p.w);
      return smax(ds, -de, p.k);
    }
  }
  return 1e9;
}

export function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
export function smax(a, b, k) { return -smin(-a, -b, k); }

// Evaluate a (culled) primitive list. Symmetric log-sum-exp smooth union, so
// order and culling never change the value; then subtractions, then late
// additions (eyelids) in definition order.
const _d = new Float64Array(512), _k = new Float64Array(512);
const KE = 0.36; // matches polynomial smin's k/4 bulge
export function evalList(list, n, x, y, z) {
  let m = 0, dmin = 1e9;
  for (let i = 0; i < n; i++) {
    const p = list[i];
    if (p.op !== OP_ADD || p.t === T_LID) continue;
    const di = primDist(p, x, y, z);
    _d[m] = di; _k[m] = Math.max(p.k * KE, 1e-5); m++;
    if (di < dmin) dmin = di;
  }
  let d = 1e9;
  if (m) {
    let S = 0, KW = 0;
    for (let i = 0; i < m; i++) {
      const w = Math.exp(-(_d[i] - dmin) / _k[i]);
      S += w; KW += w * _k[i];
    }
    d = dmin - (KW / S) * Math.log(S);
  }
  for (let i = 0; i < n; i++) {
    const p = list[i];
    if (p.op === OP_SUB) d = smax(d, -primDist(p, x, y, z), p.k);
  }
  for (let i = 0; i < n; i++) {
    const p = list[i];
    if (p.t === T_LID) d = smin(d, primDist(p, x, y, z), p.k);
  }
  return d;
}
