// Hair grown from a character's own scalp: ribbons of strands that start at the hairline and are
// combed the way the style says, over a cap that hides the skin between them. It suits any head,
// the hairline can be a person's own (src/face/browline.js), and it exports like any other mesh.
import * as THREE from 'three';
import { makeHairDynamics } from './hairdyn.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (x, X, V) => { if (x <= X[0]) return V[0]; for (let i = 1; i < X.length; i++) if (x <= X[i]) return mix(V[i - 1], V[i], (x - X[i - 1]) / (X[i] - X[i - 1])); return V.at(-1); };
const random = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const DEG = Math.PI / 180, MM = 0.001;

// ---------------------------------------------------------------- the styles
// comb(q): where the hair at a spot wants to go. q: { x, y, z } mm from between the eyes (z: from the
// middle of the head), side (+1/-1), az (degrees from the front, 0..180), r (random 0..1), t (0..1 along
// the strand). body: mm that long hair stands off the neck; rough: degrees strands differ by. len(q), lift(q): mm at the root spot; lift is the height over the scalp half way along.
export const GROWN = {
  // combed up and back from the forehead, short at the sides
  swept: { count: 950, width: 8, rough: 7, len: (q) => (q.y > 52 ? mix(66, 92, q.r) : lerp(q.y, [-60, 0, 52], [14, 22, 46])), lift: (q) => (q.y > 52 ? lerp(q.az, [0, 40, 120], [27, 23, 12]) * mix(0.5, 1.15, q.r) : lerp(q.y, [-60, 0, 52], [2, 4, 11])),
    comb: (q) => (q.az > 125 ? [0.1 * q.side, -1, -0.15] : q.y > 52 ? [0.4, lerp(q.t, [0, 0.35, 1], [1.2, 0.2, -0.3]), -1] : [0, -0.55, -1]) },
  // parted at one side and combed across
  parted: { count: 950, width: 8, part: 30, rough: 5, len: (q) => (q.y > 52 ? mix(70, 98, q.r) : lerp(q.y, [-60, 0, 52], [14, 22, 50])), lift: (q) => (q.y > 52 ? (q.x > 30 ? 6 : 15) * mix(0.5, 1.15, q.r) : lerp(q.y, [-60, 0, 52], [2, 4, 9])),
    comb: (q) => (q.az > 125 ? [0.1 * q.side, -1, -0.15] : q.y > 52 ? (q.x > 30 ? [1, -0.6, -0.5] : [-1, lerp(q.t, [0, 0.4, 1], [0.9, 0.1, -0.6]), -0.45]) : [0, -0.6, -1]) },
  // longer on top, falling over the forehead to one side
  fringe: { count: 950, width: 9, len: (q) => (q.y > 45 ? (q.z > 20 ? mix(58, 78, q.r) : 85) : lerp(q.y, [-60, 0, 45], [30, 45, 62])), lift: (q) => (q.y > 45 ? 11 + 7 * q.r : 6), fall: 0.5,
    comb: (q) => (q.z > 10 && q.y > 20 ? [-0.75, lerp(q.t, [0, 0.3, 1], [0.15, -0.3, -1]), 0.75] : q.az > 120 ? [0, -1, -0.2] : [0.15 * q.side, -1, 0.3]) },
  curls: { count: 950, width: 10, curl: 7, turns: 2.3, len: (q) => (q.y > 40 ? (q.z > 45 ? 60 : 66) : lerp(q.y, [-60, 0, 40], [26, 36, 54])), lift: (q) => (q.y > 40 ? 27 : lerp(q.y, [-60, 0, 40], [6, 12, 21])) * mix(0.35, 1.1, q.r), fall: 0.05,
    comb: (q) => [q.x / 60 + (q.r - 0.5) * 1.6, (q.z > 45 ? lerp(q.t, [0, 0.4, 1], [0.05, -0.2, -0.9]) : 0) + 0.25 * (q.r - 0.5), (q.z > 20 ? 0.6 : -0.6) + (q.r * 7 % 1 - 0.5) * 1.6] },
  // long, parted, with waves
  waves: { count: 1000, width: 15, part: 12, wave: 11, waves: 3, long: 300, body: 20, len: (q) => 290 + 60 * q.r, lift: (q) => 12 + 20 * q.r, fall: 1, comb: (q) => ((q.az < 58 || q.y > 74) && q.y > 30 && Math.abs(q.x - 12) < 48 ? [q.x > 12 ? 1 : -1, 0.25, -0.35] : [0.5 * q.side, -1, -0.12]) },
  straight: { count: 900, width: 14, part: 6, long: 340, body: 9, len: (q) => 330 + 30 * q.r, lift: (q) => 6 + 12 * q.r, fall: 1, comb: (q) => ((q.az < 58 || q.y > 74) && q.y > 30 && Math.abs(q.x - 6) < 46 ? [q.x > 6 ? 1 : -1, 0.1, -0.35] : [0.45 * q.side, -1, -0.15]) },
  // long with a fringe to the brows
  'long fringe': { count: 950, width: 13, part: 0, long: 250, body: 10, len: (q) => (q.z > 38 && q.az < 38 ? mix(58, 72, q.r) : 250 + 30 * q.r), lift: (q) => 6 + 9 * q.r, fall: 1,
    comb: (q) => (q.z > 38 && q.az < 38 ? [q.x / 90 - 0.18, lerp(q.t, [0, 0.3, 1], [0, -0.6, -1]), 0.7] : q.y > 70 && Math.abs(q.x) < 40 ? [q.side, 0.05, -0.25] : [0.45 * q.side, -1, -0.12]) },
  // combed back into a bun
  updo: { count: 800, width: 11, bun: [0, 42, -92, 33], len: () => 230, lift: (q) => 5 + 9 * q.r, comb: null },
};
export const isGrown = (s) => Object.hasOwn(GROWN, s);

// the usual hairline: mm above the eyes, by degrees from the front
const LINE_AZ = [0, 15, 30, 42, 54, 64, 74, 84, 94, 106, 122, 145, 180], LINE = [70, 70, 67, 58, 45, 26, -4, 16, 20, 8, -28, -52, -58];
const LINE_X = [0, 12, 24, 36, 48];

// ---------------------------------------------------------------- the head
function readHead(body) {
  const g = body.collider.geometry, P = g.attributes.position.array, I = g.index.array, v = new THREE.Vector3(), inv = new THREE.Matrix4();
  // eyes in the pose the body was built in
  const eye = new THREE.Vector3(); for (const b of [body.eyeBones.L, body.eyeBones.R]) eye.add(v.setFromMatrixPosition(inv.copy(body.skeleton.boneInverses[body.skeleton.bones.indexOf(b)]).invert())).multiplyScalar(1); eye.multiplyScalar(0.5);
  let top = -Infinity; for (let i = 1; i < P.length; i += 3) top = Math.max(top, P[i]);
  const k = (top - eye.y) / 0.107; let front = -Infinity, rear = Infinity;
  for (let i = 0; i < P.length; i += 3) if (P[i + 1] > eye.y + 0.03 * k && P[i + 1] < eye.y + 0.06 * k) { front = Math.max(front, P[i + 2]); rear = Math.min(rear, P[i + 2]); }
  const C = new THREE.Vector3(0, eye.y + 0.02 * k, (front + rear) / 2), NA = 120, NE = 60, R = new Float32Array(NA * NE);
  const bin = (x, y, z) => { const r = Math.hypot(x, y, z); return [((Math.atan2(x, z) / (2 * Math.PI) + 1.5) % 1) * NA, (Math.asin(y / r) / Math.PI + 0.5) * (NE - 1), r]; };
  // shoulders, chest and back: how far out the body is, by direction around the neck and height
  const YN = 48, y0 = eye.y - 0.46 * k, y1 = eye.y - 0.06 * k, B = new Float32Array(NA * YN);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3; if (Math.max(P[a + 1], P[b + 1], P[c + 1]) < y0) continue; const far = Math.max(Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]), Math.hypot(P[a] - P[c], P[a + 1] - P[c + 1], P[a + 2] - P[c + 2])), n = clamp(Math.ceil(far / 0.004), 1, 12);
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const m = i / n, q = j / n, o = 1 - m - q, x = o * P[a] + m * P[b] + q * P[c], y = o * P[a + 1] + m * P[b + 1] + q * P[c + 1], z = o * P[a + 2] + m * P[b + 2] + q * P[c + 2] - C.z;
      if (y > eye.y - 0.1 * k) { const [A, E, r] = bin(x, y - C.y, z), h = (Math.floor(A) % NA) + NA * Math.round(E); if (r > R[h]) R[h] = r; }
      if (y > y0 && y < y1) { const h = (Math.floor(((Math.atan2(x, z) / (2 * Math.PI) + 1.5) % 1) * NA) % NA) + NA * Math.floor((y - y0) / (y1 - y0) * (YN - 0.01)), r = Math.hypot(x, z); if (r > B[h]) B[h] = r; }
    }
  }
  // hair lies on the skull, not on the ears: bridge them from in front to behind
  const deg = (a) => Math.floor(((a / 360 + 1.5) % 1) * NA) % NA;
  for (let e = 0; e < NE; e++) { const el = (e / (NE - 1) - 0.5) * 180; if (el > 12 || el < -50) continue; for (const s of [1, -1]) { const a = R[deg(s * 66) + e * NA], b = R[deg(s * 122) + e * NA]; if (a && b) for (let d = 66; d <= 122; d += 1.5) { const h = deg(s * d) + e * NA; R[h] = Math.min(R[h] || 9, mix(a, b, (d - 66) / 56) + 0.002 * k); } } }
  const fill = (M, w, h) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!M[y * w + x]) { let s = 0, c = 0; for (let r = 1; r < w / 2 && !c; r++) for (const q of [M[y * w + (x + r) % w], M[y * w + (x - r + w) % w], M[Math.min(h - 1, y + r) * w + x], M[Math.max(0, y - r) * w + x]]) if (q) { s += q; c++; } M[y * w + x] = c ? s / c : 0.1; } };
  fill(R, NA, NE); fill(B, NA, YN);
  for (let r = 0; r < 2; r++) { const o = R.slice(); for (let e = 1; e < NE - 1; e++) for (let a = 0; a < NA; a++) R[e * NA + a] = (2 * o[e * NA + a] + o[e * NA + (a + 1) % NA] + o[e * NA + (a + NA - 1) % NA] + o[(e + 1) * NA + a] + o[(e - 1) * NA + a]) / 6; }
  const sample = (M, w, h, x, y) => { x -= 0.5; y = clamp(y, 0, h - 1.001); const i = Math.floor(x), j = Math.floor(y), f = x - i, g2 = y - j, at = (a, b) => M[b * w + ((a % w) + w) % w]; return mix(mix(at(i, j), at(i + 1, j), f), mix(at(i, j + 1), at(i + 1, j + 1), f), g2); };
  return { C, eye, k, radius: (x, y, z) => { const [a, e] = bin(x, y, z); return sample(R, NA, NE, a, e); }, girth: (x, y, z) => sample(B, NA, YN, ((Math.atan2(x, z) / (2 * Math.PI) + 1.5) % 1) * NA, (y - y0) / (y1 - y0) * YN - 0.5), y1, y0 };
}

// ---------------------------------------------------------------- strands, painted once
let atlas = null;
function strandTexture() {
  if (atlas) return atlas;
  const W = 1024, H = 1024, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), rnd = random(11);
  g.lineCap = 'round';
  // six ribbons side by side: full at the root (top), separate tips at the bottom
  for (let s = 0; s < 6; s++) { const x0 = s * 128, n = 85; for (let i = 0; i < n; i++) {
    const u = 10 + 108 * rnd(), end = H * mix(0.62, 0.995, Math.sqrt(rnd()) * (1 - Math.abs(u / 64 - 1) * 0.35)), l = Math.round(mix(95, 225, rnd() ** 1.3)), drift = (rnd() - 0.5) * 16, w = mix(2, 5, rnd()), start = 0.07 * rnd() ** 1.5; // roots at slightly different heights
    for (let k = 0; k < 12; k++) { const a = Math.max(start, k / 12), b = (k + 1) / 12, px = (t) => clamp(x0 + mix(u, 64 + (u - 64) * 0.82, t) + drift * t * t, x0 + 5, x0 + 123); g.strokeStyle = `rgb(${l},${l},${l})`; g.lineWidth = Math.max(0.8, w * (1 - 0.75 * a * a)); g.beginPath(); g.moveTo(px(a), a * end); g.lineTo(px(b), b * end); g.stroke(); }
  } }
  // the cap: solid, broken into strands at the hairline (bottom)
  g.fillStyle = 'rgb(105,105,105)'; g.fillRect(776, 0, 248, 700);
  for (let i = 0; i < 520; i++) { const x = 778 + 244 * rnd(), l = Math.round(mix(75, 165, rnd())); g.strokeStyle = `rgb(${l},${l},${l})`; g.lineWidth = mix(1.5, 4, rnd()); g.beginPath(); g.moveTo(x, 0); g.lineTo(clamp(x + (rnd() - 0.5) * 12, 778, 1022), mix(690, 1015, rnd() ** 1.9)); g.stroke(); }
  // see-through parts keep a hair colour, or edges show a light rim
  const im = g.getImageData(0, 0, W, H), d = im.data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 255) { const a = d[i + 3] / 255; for (let q = 0; q < 3; q++) d[i + q] = a > 0.05 ? d[i + q] : 120; } g.putImageData(im, 0, 0);
  atlas = new THREE.CanvasTexture(c); atlas.colorSpace = THREE.SRGBColorSpace; atlas.anisotropy = 8; atlas.flipY = false; return atlas;
}

// ---------------------------------------------------------------- growing
export function growHair(body, style, { color = '#1b1410', hairline = null, rigid = false } = {}) {
  const st = GROWN[style], H = readHead(body), { C, eye, k } = H, u = k * MM, rnd = random(7), pos = [], nrm = [], uv = [], idx = [];
  const add = (p, n, a, b) => { pos.push(p.x, p.y, p.z); nrm.push(n.x, n.y, n.z); uv.push(a, b); return pos.length / 3 - 1; };
  // height of the hairline (mm above the eyes) in a direction; in front it can be the person's own
  const line = (az, x) => { const l = lerp(az, LINE_AZ, LINE); if (!hairline || az > 50) return l; return mix(lerp(Math.abs(x), LINE_X, hairline), l, smooth(24, 48, Math.abs(x))); };
  const onHead = (az, el, h = 0) => { const d = new THREE.Vector3(Math.sin(az * DEG) * Math.cos(el * DEG), Math.sin(el * DEG), Math.cos(az * DEG) * Math.cos(el * DEG)), r = H.radius(d.x, d.y, d.z); return d.multiplyScalar(r + h).add(C); };
  // elevation of the hairline for every direction
  const edge = Array.from({ length: 121 }, (_, i) => { const az = i * 3 - 180; let el = 75; for (; el > -60; el -= 1) { const p = onHead(az, el); if ((p.y - eye.y) / u < line(Math.abs(az), p.x / u)) break; } return el; }).map((e) => e + (rnd() - 0.5) * 2.2);
  const edgeAt = (az) => { const f = clamp((az + 180) / 3, 0, 119.999), i = Math.floor(f); return mix(edge[i], edge[i + 1], f - i); };
  { // the cap
    const rows = 14, first = pos.length / 3; for (let i = 0; i <= 120; i++) for (let j = 0; j <= rows; j++) { const az = i * 3 - 180, e = edgeAt(az), el = mix(e, 90, (j / rows) ** 1.5), p = onHead(az, el, mix(0.6, 2.2, smooth(0, 3, j)) * u), a = i % 8, t = (a < 4 ? a : 8 - a) / 4; add(p, p.clone().sub(C).normalize(), (780 + 240 * t) / 1024, lerp(j, [0, 1, 2, rows], [1, 0.84, 0.68, 0.05])); }
    for (let i = 0; i < 120; i++) for (let j = 0; j < rows; j++) { const a = first + i * (rows + 1) + j, b = a + rows + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  }
  const p = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3(), w = new THREE.Vector3(), tan = new THREE.Vector3(), bun = st.bun && new THREE.Vector3(st.bun[0], st.bun[1], st.bun[2]).multiplyScalar(u).add(new THREE.Vector3(0, eye.y, C.z));
  const place = (a) => { a.x = p.x / u; a.y = (p.y - eye.y) / u; a.z = (p.z - C.z) / u; a.side = p.x < 0 ? -1 : 1; a.az = Math.abs(Math.atan2(p.x, p.z - C.z)) / DEG; return a; };
  const strand = (root, r, width, long) => {
    p.copy(root); const q = place({ r, t: 0 }), len = (st.bun ? 60 + p.distanceTo(bun) / u : st.len(q)) * u, lift = st.lift(q) * u, fall = st.fall || 0, steps = long ? (st.wave ? 16 : 13) : st.curl ? 14 : 9, step = len / steps, pts = [p.clone()], out = [p.clone().sub(C).normalize()], strip = Math.floor(rnd() * 6), phase = rnd() * 6.283, side = st.part !== undefined && st.fall === 1 && (q.az < 58 || q.y > 74) ? (q.x > st.part ? 1 : -1) : q.side, isLong = long && len > 0.15 * k, aim = q.az < 98 ? mix(30, 60, rnd()) : mix(126, 196, rnd()), turn0 = (rnd() - 0.5) * 2 * (st.rough || 3) * DEG;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps; place(q); q.t = t; if (q.az > 170 || q.az < 6) q.side = side;
      n.copy(p).sub(C); const rad = n.length(); n.divideScalar(rad); const free = p.y < eye.y - 0.02 * k && fall === 1;
      if (st.bun) d.copy(bun).sub(p).normalize(); else d.fromArray(st.comb(q)).normalize().applyAxisAngle(n, turn0);
      if (free) { // hanging: straight down, keeping clear of the shoulders in front or behind
        const x = p.x, z = p.z - C.z, c = Math.hypot(x, z), az = Math.atan2(x, z) / DEG, y = (p.y - eye.y) / u, at = az * side, turn = clamp(aim - (aim > 90 && at < 0 ? at + 360 : at), -9, 9) * side * smooth(-30, -110, y) * 0.55, b = (az + turn) * DEG;
        d.set(Math.sin(b) * c - x, 0, Math.cos(b) * c - z).divideScalar(step); if (d.length() > 0.8) d.setLength(0.8); d.y = -1; d.normalize();
      } else { if (fall && fall < 1) d.y -= fall * t; d.addScaledVector(n, -d.dot(n) * (1 - 0.35 * fall * t)).normalize(); }
      p.addScaledVector(d, step);
      // over the scalp: rises from the root to the style's height, lower again at the tip
      n.copy(p).sub(C); const r1 = n.length(); n.divideScalar(r1); const h = lift * Math.sin(Math.PI * Math.min(1, long ? 0.12 + 1.6 * t : 0.1 + 0.8 * t) * (long ? 0.5 : 1)) + 1.5 * u, need = H.radius(n.x, n.y, n.z) + h;
      if (p.y > H.y1 && (r1 < need || !free && !(fall && t > 0.55))) p.copy(C).addScaledVector(n, need);
      if (p.y < H.y1 + 0.02 * k && p.y > H.y0) { const x = p.x, z = p.z - C.z, c = Math.hypot(x, z) || 1e-6, g = H.girth(x, p.y, z) + (17 + (st.body || 8) * r) * u; if (c < g) { const m = Math.min(g, c + 0.75 * step); p.x = x / c * m; p.z = C.z + z / c * m; } n.set(p.x, 0, p.z - C.z).normalize(); }
      if (isLong) { // off the face: long hair frames it
        const az = Math.atan2(p.x, p.z - C.z) / DEG, y = (p.y - eye.y) / u, keep = lerp(y, [-125, -90, -40, 20, 50, 74], [25, 48, 60, 60, 46, 0]); if (y < 74 && y > -125 && az * side < keep && az * side > -90) { const c = Math.hypot(p.x, p.z - C.z), b = mix(az, keep * side, 0.6) * DEG; p.x = Math.sin(b) * c; p.z = C.z + Math.cos(b) * c; }
        if (y < 10 && y > -130) { const x = p.x, z = p.z - C.z, c = Math.hypot(x, z) || 1e-6, g = (62 + (st.body || 8) * (0.3 + r) + 14 * Math.abs(Math.cos(az * DEG))) * u; if (c < g) { p.x = x / c * g; p.z = C.z + z / c * g; } }
      }
      if (st.bun && t > 0.75) { const e = p.clone().sub(bun), m = e.length(); if (m < st.bun[3] * u) p.copy(bun).addScaledVector(e, st.bun[3] * u / (m || 1)); }
      pts.push(p.clone()); out.push(n.clone());
    }
    // curls and waves turn about the combed line
    if (st.curl || st.wave) for (let i = 1; i <= steps; i++) { const t = i / steps; tan.copy(pts[Math.min(steps, i + 1)]).sub(pts[i - 1]).normalize(); w.crossVectors(tan, out[i]).normalize(); const a = (st.wave ? Math.round(Math.atan2(root.x, root.z - C.z) * 4) * 1.3 + phase * 0.12 : phase) + t * 6.283 * (st.turns || st.waves), m = (st.curl || st.wave) * u * smooth(0, st.curl ? 0.25 : 0.4, t); pts[i].addScaledVector(w, Math.sin(a) * m).addScaledVector(out[i], (st.curl ? Math.cos(a) + 0.6 : 0.6 * Math.cos(a) + 0.3) * m); }
    // never over the eyes: a strand is cut above them
    const cut = pts.findIndex((v) => v.z > eye.z - 0.01 * k && Math.abs(v.y - eye.y) < 15 * u && Math.abs(v.x) < 52 * u); if (cut >= 0 && cut < 3) return;
    ribbon(cut < 0 ? pts : pts.slice(0, cut), out, width, strip, (rnd() - 0.5) * 0.7);
  };
  const ribbon = (pts, out, width, strip, tilt) => {
    const steps = pts.length - 1; let last = -1;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps; tan.copy(pts[Math.min(steps, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize(); w.crossVectors(tan, out[i]).normalize(); w.applyAxisAngle(tan, tilt);
      const half = width / 2 * u * lerp(t, [0, 0.15, 0.7, 1], [0.7, 1, 0.9, 0.45]), a = pts[i].clone().addScaledVector(w, -half), b = pts[i].clone().addScaledVector(w, half), na = out[i].clone().addScaledVector(w, -0.35).normalize(), nb = out[i].clone().addScaledVector(w, 0.35).normalize();
      const v = 0.02 + 0.97 * t, i0 = add(a, na, (strip * 128 + 4) / 1024, v); add(b, nb, (strip * 128 + 124) / 1024, v);
      if (last >= 0) idx.push(last, last + 1, i0, last + 1, i0 + 1, i0); last = i0;
    }
  };
  // roots: even over the scalp, a denser row along the hairline
  const G = Math.PI * (3 - Math.sqrt(5)); 
  for (let i = 0, N = st.count * 1.75; i < N; i++) { const el = Math.asin(1 - 1.75 * (i + 0.5) / N) / DEG, az = ((i * G / DEG) % 360) - 180; if (el < edgeAt(az) + 1.5) continue; strand(onHead(az, el, 1.2 * u), rnd(), st.width * mix(0.8, 1.25, rnd()), !!st.long); }
  for (let az = -150; az < 150; az += 2.4) { const a = az + 1.6 * rnd(); strand(onHead(a, edgeAt(a) + 1 + 2.5 * rnd(), 0.8 * u), 0.35 * rnd(), st.width * 0.7, !!st.long); }
  for (let az = -72; az < 72; az += 0.55) { const a = az + 0.5 * rnd(); strand(onHead(a, edgeAt(a) - 2.2 * rnd() ** 2, 0.5 * u), 0.3 * rnd(), mix(1.4, 3, rnd()), !!st.long); } // fine hairs soften the hairline
  if (st.bun) { const b = new THREE.IcosahedronGeometry(st.bun[3] * u * 0.92, 3), P = b.attributes.position; for (let i = 0; i < P.count; i++) { tan.fromBufferAttribute(P, i); n.copy(tan).normalize(); idx.push(add(tan.add(bun), n, (800 + 90 * (1 + n.x)) / 1024, 0.3 + 0.2 * n.y)); } }
  if (st.bun) for (let i = 0; i < 130; i++) { // the bun: loops wound around it
    const ax = new THREE.Vector3((rnd() - 0.5) * 0.9, (rnd() - 0.5) * 0.9, 1).normalize(), s = new THREE.Vector3(1, 0, 0).cross(ax).normalize(), e = new THREE.Vector3().crossVectors(ax, s), a0 = rnd() * 6.283, off = (rnd() - 0.5) * 1.5, R = st.bun[3] * u * mix(0.9, 1.06, rnd()), pts = [], out = [];
    for (let j = 0; j <= 9; j++) { const a = a0 + j / 9 * 2.6, c = Math.sqrt(Math.max(0.05, 1 - (off * 0.6) ** 2)), v = s.clone().multiplyScalar(Math.cos(a) * c).addScaledVector(e, Math.sin(a) * c).addScaledVector(ax, off * 0.6).normalize(); pts.push(bun.clone().addScaledVector(v, R)); out.push(v); }
    ribbon(pts, out, 12, Math.floor(rnd() * 6), 0);
  }
  const g = new THREE.BufferGeometry(), nv = pos.length / 3, si = new Uint16Array(nv * 4), sw = new Float32Array(nv * 4); for (let i = 0; i < nv; i++) { si[i * 4] = body.mh.head; sw[i * 4] = 1; }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4)); g.setIndex(idx);
  const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ map: strandTexture(), color: new THREE.Color(color).multiplyScalar(1.6), roughness: 0.6, metalness: 0, alphaTest: 0.42, side: THREE.DoubleSide, alphaToCoverage: true }));
  m.name = 'hair'; m.userData.asset = style; m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.renderOrder = 4; m.bind(body.skeleton, body.mh.bindMatrix); body.mesh.add(m); body.proxies.hair = m; body.extras.push(m);
  if (st.long && !rigid) body.hairDyn = makeHairDynamics(body, m);
  return m;
}
