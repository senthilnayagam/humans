// A person's own eyebrows and hairline: read from the photo through the camera the face fit found, and
// used to paint the brows (src/materials/gnmskin.js) and to
// root the hair (src/body/hairgrow.js). Places are in the average head's millimetres.
//   browShape: seven [centre, half height, density] from the nose outwards; centre counts from ARCH
//   hairline:  height above the eyes (Y0) at LINE_X from the middle of the forehead
const Y0 = 1603, LINE_X = [0, 12, 24, 36, 48], T0 = 13, T1 = 54, N = 7;
const lerp = (x, X, V) => { if (x <= X[0]) return V[0]; for (let i = 1; i < X.length; i++) if (x <= X[i]) return V[i - 1] + (V[i] - V[i - 1]) * (x - X[i - 1]) / (X[i] - X[i - 1]); return V.at(-1); };
const arch = (t) => lerp(t, [-0.2, 0, 0.35, 0.65, 1, 1.2], [1617, 1617.5, 1622.5, 1624.5, 1618.5, 1615]);
const usual = (t) => [0, lerp(t, [0, 0.3, 0.7, 1], [3, 3.6, 2.7, 1.1]), 0.75];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), soft = (v, w) => clamp(v / w + 0.5, 0, 1);
const STATIONS = Array.from({ length: N }, (_, i) => i / (N - 1));

// values that came with a scene file or an edit: null unless they make sense
const numbers = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => typeof v === 'number' && Number.isFinite(v));
export const goodBrows = (b) => (Array.isArray(b) && b.length === N && b.every((q) => numbers(q, 3)) ? b.map(([c, h, d]) => [clamp(c, -8, 10), clamp(h, 0.5, 6), clamp(d, 0, 1)]) : null);
export const goodHairline = (l) => (numbers(l, LINE_X.length) ? l.map((v) => clamp(v, 25, 95)) : null);

// ---------------------------------------------------------------- painting
const cell = (i, j) => { let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function noise(a, b) { const i = Math.floor(a), j = Math.floor(b), f = a - i, g = b - j; return (cell(i, j) * (1 - f) + cell(i + 1, j) * f) * (1 - g) + (cell(i, j + 1) * (1 - f) + cell(i + 1, j + 1) * f) * g; }
// how much hair covers the skin at (|x|, y) mm
export function browAt(b, x, y) {
  const t = (x - T0) / (T1 - T0); if (t < -0.12 || t > 1.12 || Math.abs(y - arch(t)) > 18) return 0;
  const u = clamp(t, 0, 1), at = (k) => lerp(u, STATIONS, b.map((q) => q[k])), dy = (y - arch(t) - at(0)) / at(1), strand = noise((x - lerp(u, [0, 1], [0.35, 1.6]) * (y - arch(t))) * 2.2 + 100, dy * 1.2 + 10);
  return clamp(1.25 * clamp(1.25 - Math.abs(dy) - 0.35 * strand, 0, 1) * (0.35 + 0.65 * clamp(strand * 1.8 - 0.2, 0, 1)) * clamp((t + 0.12) / 0.2, 0, 1) * clamp((1.12 - t) / 0.2, 0, 1) * at(2) / 0.75, 0, 1);
}
// texel -> [|x|, y] on the average head, around the brows (texture of `size` pixels)
let map = null;
export function browTexels(A, size) {
  if (map?.size === size) return map;
  const { quads, uv, list } = A.skin, B = A.base, at = []; let w = 0, h = 0;
  for (let f = 0; f < quads.length; f += 4) {
    const v = [0, 1, 2, 3].map((k) => list[quads[f + k]] * 3); if (v.some((p) => B[p + 1] < 1.605 || B[p + 1] > 1.65 || B[p + 2] < 0.05 || Math.abs(B[p]) > 0.066)) continue;
    for (const T of [[0, 1, 2], [0, 2, 3]]) {
      const p = T.map((k) => [uv[(f + k) * 2] * size - 0.5, (1 - uv[(f + k) * 2 + 1]) * size - 0.5, Math.abs(B[v[k]]) * 1000, B[v[k] + 1] * 1000]), [a, b, c] = p, det = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); if (Math.abs(det) < 1e-9) continue;
      const lo = [0, 1].map((k) => Math.max(0, Math.floor(Math.min(a[k], b[k], c[k])))), hi = [0, 1].map((k) => Math.min(size - 1, Math.ceil(Math.max(a[k], b[k], c[k]))));
      for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
        const m = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / det, n = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / det; if (m < -0.02 || n < -0.02 || m + n > 1.02) continue;
        at.push(x, y, a[2] + m * (b[2] - a[2]) + n * (c[2] - a[2]), a[3] + m * (b[3] - a[3]) + n * (c[3] - a[3])); if (x >= w) w = x + 1; if (y >= h) h = y + 1;
      }
    }
  }
  return (map = { size, w, h, at: Float32Array.from(at) });
}

// ---------------------------------------------------------------- reading
const DY = Array.from({ length: 53 }, (_, i) => -13 + i * 0.5); // the lids below and the forehead above are looked at too, for contrast
const LOW = 0.9; // without this brows end up this much too low (mm; mean over 24 pictures of varied faces)
const UP = Array.from({ length: 70 }, (_, i) => 28 + i);
let grid = null;
// the places to look at, as points on the skin's triangles: [vertex a, b, c, weight b, weight c]
export function lookAt(A) {
  if (grid) return grid;
  const B = A.base, L = A.skin.list, T = [], points = [], brow = [], hair = [];
  for (let i = 0; i < A.outer.length; i += 3) { const v = [0, 1, 2].map((k) => L[A.outer[i + k]]); if (v.every((p) => B[p * 3 + 1] > 1.6 && B[p * 3 + 1] < 1.72 && B[p * 3 + 2] > 0.02)) T.push(v); }
  const put = (x, y) => {
    x /= 1000; y /= 1000; let best = null, far = -1;
    for (const v of T) { const [a, b, c] = v.map((p) => p * 3), d = (B[b] - B[a]) * (B[c + 1] - B[a + 1]) - (B[b + 1] - B[a + 1]) * (B[c] - B[a]); if (Math.abs(d) < 1e-12) continue; const m = ((x - B[a]) * (B[c + 1] - B[a + 1]) - (y - B[a + 1]) * (B[c] - B[a])) / d, n = ((B[b] - B[a]) * (y - B[a + 1]) - (B[b + 1] - B[a + 1]) * (x - B[a])) / d; if (m < 0 || n < 0 || m + n > 1) continue; const z = B[a + 2] * (1 - m - n) + B[b + 2] * m + B[c + 2] * n; if (z > far) { far = z; best = [...v, m, n]; } }
    return best ? points.push(best) - 1 : -1;
  };
  for (const s of [1, -1]) { brow.push(STATIONS.map((t) => DY.map((d) => put(s * (T0 + t * (T1 - T0)), arch(t) + d)))); hair.push(LINE_X.map((x) => UP.map((u) => put(s * x, Y0 + u)))); }
  return (grid = { points, brow, hair });
}
// photo: a readPhoto result, px: where lookAt's points are in it (pixels) -> browShape, or null when they don't show
export function readBrows(photo, G, px) {
  const { width: W, height: H, canvas } = photo, d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data, lin = (v) => Math.pow(v / 255, 2.2), r = Math.max(0, Math.round(photo.faceWidth / 400));
  const light = (i) => { if (i < 0) return NaN; const x = Math.round(px[i * 2]), y = Math.round(px[i * 2 + 1]); if (x < r || y < r || x >= W - r || y >= H - r) return NaN; let s = 0, n = 0; for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) { const k = ((y + v) * W + x + u) * 4; s += 0.2126 * lin(d[k]) + 0.7152 * lin(d[k + 1]) + 0.0722 * lin(d[k + 2]); n++; } return s / n; };
  const at = (list, q) => { const s = list.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : NaN; };
  const seen = [0, 1].map((s) => { const a = G.brow[s][0][26], b = G.brow[s][N - 1][26]; return a < 0 || b < 0 ? 0 : Math.hypot(px[a * 2] - px[b * 2], px[a * 2 + 1] - px[b * 2 + 1]) / photo.faceWidth; }), total = Math.max(...seen);
  const sides = [0, 1].filter((s) => seen[s] > 0.6 * total), brows = [];
  for (const s of sides) {
    const D = G.brow[s].map((col) => { const l = col.map(light), ref = at(l.slice(26), 0.75); return l.map((v) => (Number.isFinite(v) && ref > 0 ? clamp(1 - v / ref, 0, 1) : 0)); });
    // the smoothest path from the nose outwards that is darker than the skin on both sides (a lid or a
    // shadow is dark on one side only), not far from where brows usually are
    const mean = (c, a, b) => { let q = 0, n = 0; for (let k = Math.max(0, a); k <= Math.min(c.length - 1, b); k++) { q += c[k]; n++; } return n ? q / n : 0; };
    const wide = D.map((c) => c.map((_, i) => { if (Math.abs(DY[i]) > 8) return -9; let best = -9; for (const h of [2, 4, 7]) best = Math.max(best, mean(c, i - h, i + h) - Math.max(mean(c, i - h - 5, i - h - 2), mean(c, i + h + 2, i + h + 5))); return best - 0.002 * DY[i] ** 2; })), cost = [wide[0]], from = [];
    for (let j = 1; j < N; j++) { cost.push([]); from.push([]); for (let i = 0; i < DY.length; i++) { let b = -Infinity, w = 0; for (let k = 0; k < DY.length; k++) { const q = cost[j - 1][k] - 0.02 * (DY[i] - DY[k]) ** 2; if (q > b) { b = q; w = k; } } cost[j][i] = b + wide[j][i]; from[j - 1][i] = w; } }
    const path = [cost[N - 1].indexOf(Math.max(...cost[N - 1]))]; for (let j = N - 1; j > 0; j--) path.unshift(from[j - 1][path[0]]);
    brows.push(path.map((i, j) => { const c = D[j], near = c.slice(Math.max(0, i - 4), i + 5), peak = Math.max(...near); let a = i, b = i; while (a > 0 && i - a < 11 && c[a - 1] > peak * 0.5) a--; while (b < c.length - 1 && b - i < 11 && c[b + 1] > peak * 0.5) b++; return [(DY[a] + DY[b]) / 2 + LOW, clamp((DY[b] - DY[a]) / 2 / 0.85, 0.8, 5), peak]; }));
  }
  let browShape = null; const strength = brows.map((b) => b.reduce((q, v) => q + v[2], 0) / N);
  if (Math.max(0, ...strength) > 0.25) { // faint brows, or hidden ones: keep the usual shape
    const m = STATIONS.map((t, j) => { const u = usual(t), k = brows.map((b) => b[j][2] ** 2), sum = k.reduce((a, b) => a + b, 0) + 0.08; return [0, 1, 2].map((q) => (brows.reduce((a, b, i) => a + b[j][q] * k[i], 0) + u[q] * 0.08) / sum); });
    browShape = goodBrows(m.map((_, j) => [0, 1, 2].map((q) => +((m[Math.max(0, j - 1)][q] + 2 * m[j][q] + m[Math.min(N - 1, j + 1)][q]) / 4).toFixed(2))));
  }
  return browShape;
}
// Where the forehead turns into hair. null when a fringe or a hat covers it, or the hair is about as light as the skin.
export function readHairline(photo, G, px) {
  const { width: W, height: H, canvas } = photo, d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data, lin = (v) => Math.pow(v / 255, 2.2);
  const light = (i) => { if (i < 0) return NaN; const x = Math.round(px[i * 2]), y = Math.round(px[i * 2 + 1]); if (x < 0 || y < 0 || x >= W || y >= H) return NaN; const k = (y * W + x) * 4; return 0.2126 * lin(d[k]) + 0.7152 * lin(d[k + 1]) + 0.0722 * lin(d[k + 2]); };
  const mid = (l) => { const q = l.filter(Number.isFinite).sort((a, b) => a - b); return q.length ? q[q.length >> 1] : NaN; };
  // each spot is compared with the skin just below it, so shade at one side of the forehead doesn't count as hair
  const find = (l) => { for (let i = 8; i + 6 < l.length; i++) { const skin = mid(l.slice(Math.max(0, i - 14), i - 3)); if (l.slice(i, i + 6).every((v) => v < skin * 0.42)) return UP[i]; } return NaN; };
  const at = LINE_X.map((_, j) => mid([0, 1].map((s) => find(G.hair[s][j].map(light))))), centre = at.slice(0, 3).filter(Number.isFinite), found = mid(centre.slice()), high = Math.min(found, 76); // above that, shade on the forehead is likelier than hair
  if (centre.length < 2 || found < 56 || found > 90) return null;
  const usual = [70, 70, 67, 60, 49]; let last = high; // the sides: only ever lower, and near what is usual
  return goodHairline(LINE_X.map((_, j) => { const v = j < 3 ? (Number.isFinite(at[j]) && Math.abs(at[j] - high) < 8 ? Math.min(at[j], 77) : high) : Number.isFinite(at[j]) ? at[j] : usual[j] + high - 70; last = clamp(v, usual[j] + high - 70 - 8, Math.min(last + 1, usual[j] + high - 70 + 8)); return +last.toFixed(1); }));
}
