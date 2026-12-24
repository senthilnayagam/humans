// A GNM face from a photo. Everything runs in the browser and the photo never leaves the page:
// MediaPipe finds 478 landmarks, and the most likely GNM face (together with the camera, the head's
// turn and the expression) that explains where they are is solved for.
//
// public/gnm/landmarks.json says where each landmark sits on the GNM skin, landmarks.bin how the
// tracker really reports it: it pulls faces towards an average one (tools/gnm/fit_landmarks.py).
// A single photo says little about depth, so the profile is mostly GNM's best guess.
import * as THREE from 'three';
import { loadGNMAssets, gunzip } from '../body/gnmbody.js';
import { getLandmarker } from './capture.js';
import { ARKIT } from './arkit.js';
import { lookAt, readBrows, readHairline } from './browline.js';

export const FIT = { prior: 0.7, noise: 2, exprSd: 0.25, focalSd: 0.25, iterations: 40 };
const PATTERNS = 40, USED = 468;                          // the last ten landmarks are the irises, which move with the gaze
const FIXED = /^eyeLook|tongue|cheekPuff/;                // the tracker's word is final: these hardly show in the landmarks
// what the tracker reports for a face at rest
const RESTING = { eyeSquintLeft: 0.4, eyeSquintRight: 0.4, mouthPucker: 0.3, browOuterUpLeft: 0.2, browOuterUpRight: 0.2 };
const MAX = 1600; // longest side the tracker gets to see

let model = null;
export function loadFitModel(learned = true, base = import.meta.env.BASE_URL) {
  if (!learned) return load(false, base);
  if (model) return model;
  model = load(true, base);
  model.catch(() => { model = null; });
  return model;
}
// how points on the skin ([vertex a, b, c, weight b, weight c]) move with the face shape and the expression (metres)
function onSkin(A, points) {
    const n = points.length, [f0, nF] = A.meta.parts.face, [b0] = A.meta.parts.body, K = f0 - b0 + nF, nV = A.meta.nV, nH = A.headVerts.length;
    const row = new Map(); A.headVerts.forEach((v, i) => row.set(v, i));
    const mean = new Float64Array(n * 3), B = new Float64Array(K * n * 3), S = new Float64Array(ARKIT.length * n * 3);
    const w = (p, k) => (k === 0 ? 1 - p[3] - p[4] : p[2 + k]);
    points.forEach((p, i) => { for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) {
      mean[i * 3 + c] += w(p, k) * A.base[p[k] * 3 + c];
      // GNM keeps part of the face (fuller or leaner, more or less masculine) in its body components
      const h = row.get(p[k]); for (let b = 0; b < K; b++) { const a = b + b0; B[(b * n + i) * 3 + c] += w(p, k) * A.meta.step * (a < f0 ? A.basis[(a * nV + p[k]) * 3 + c] : h === undefined ? 0 : A.faceBasis[((a - f0) * nH + h) * 3 + c]); }
    } });
    const dense = new Float64Array(A.meta.nV * 3);
    ARKIT.forEach((name, e) => { const s = A.meta.shapes.find((q) => q.name === name); dense.fill(0);
      for (let j = s.start; j < s.start + s.n; j++) for (let c = 0; c < 3; c++) dense[A.shapeIndex[j] * 3 + c] = A.shapeDelta[j * 3 + c] * A.meta.faceStep;
      points.forEach((p, i) => { for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) S[(e * n + i) * 3 + c] += w(p, k) * dense[p[k] * 3 + c]; }); });
    return { n, K, mean, B, S };
}
async function load(learned, base) {
    const [A, r] = await Promise.all([loadGNMAssets(base), fetch(base + 'gnm/landmarks.json')]);
    if (!r.ok) throw new Error(`landmarks.json did not load (${r.status})`);
    const M = onSkin(A, (await r.json()).points), { n, K, mean, B, S } = M; if (!learned) return M;
    const f = await fetch(base + 'gnm/landmarks.bin'); if (!f.ok) throw new Error(`landmarks.bin did not load (${f.status})`);
    const q = new Int16Array(await gunzip(await f.arrayBuffer())), L = n * 3; if (q.length !== L * (1 + K + PATTERNS) + n) throw new Error('landmarks.bin does not match the GNM pack; run tools/gnm/landmarks.mjs and fit_landmarks.py');
    const D = new Float64Array(PATTERNS * L), noise = new Float64Array(n); // millimetres from here on
    for (let i = 0; i < L; i++) mean[i] = mean[i] * 1000 + q[i] / 1000; for (let i = 0; i < K * L; i++) B[i] = q[L + i] / 1000; for (let i = 0; i < D.length; i++) D[i] = q[L * (1 + K) + i] / 1000; for (let i = 0; i < n; i++) noise[i] = q[L * (1 + K + PATTERNS) + i] / 1000;
    for (let i = 0; i < S.length; i++) S[i] *= 1000;
    return { n, K, Q: PATTERNS, mean, B, S, D, noise };
}

// File/Blob/canvas/image -> { canvas, points (pixels), scores, matrix }; throws when there is no face
export async function readPhoto(source) {
  const bmp = source instanceof Blob ? await createImageBitmap(source).catch(() => { throw new Error('this file is not a picture the browser can open'); }) : source;
  const w0 = bmp.width, h0 = bmp.height, k = Math.min(1, MAX / Math.max(w0, h0)), canvas = document.createElement('canvas');
  canvas.width = Math.round(w0 * k); canvas.height = Math.round(h0 * k);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, canvas.width, canvas.height); bmp.close?.();
  const r = (await getLandmarker('IMAGE')).detect(canvas);
  if (!r.faceLandmarks.length) throw new Error('no face found: use a clear photo with the whole face visible');
  // several people: the biggest face
  const box = (l) => { let x0 = 1, x1 = 0; for (const p of l) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); } return x1 - x0; };
  let i = 0; r.faceLandmarks.forEach((l, j) => { if (box(l) > box(r.faceLandmarks[i])) i = j; });
  const L = r.faceLandmarks[i], points = new Float64Array(L.length * 2); L.forEach((p, j) => { points[j * 2] = p.x * canvas.width; points[j * 2 + 1] = p.y * canvas.height; });
  const scores = new Float64Array(ARKIT.length); for (const c of r.faceBlendshapes[i].categories) { const e = ARKIT.indexOf(c.categoryName); if (e >= 0) { const r = RESTING[c.categoryName] || 0.1; scores[e] = Math.max(0, (c.score - r) / (1 - r)); } }
  const e = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().fromArray(r.facialTransformationMatrixes[i].data), 'YXZ');
  return { canvas, width: canvas.width, height: canvas.height, landmarks: L, points, scores, matrix: r.facialTransformationMatrixes[i].data, yaw: e.y, pitch: e.x, roll: e.z, faces: r.faceLandmarks.length, faceWidth: box(L) * canvas.width };
}

// opts.shape: coefficients of a known face; then only the camera and the expression are found
// photo: a readPhoto result -> { c: coefficients from GNM's body part on (standard deviations), error (mm), expression }
export async function fitFace(photo, opts = {}) {
  const M = await loadFitModel(), o = { ...FIT, ...opts }, { n, K, B, S, D, Q, noise } = M, mean = M.mean, c0 = o.shape, E = ARKIT.length, N = K + 7 + E + Q, r = [];
  // unknowns: K shape, 3 turn, 3 place, 1 focal length, E expression, Q patterns the tracker gets wrong
  const x = new Float64Array(N), at = K + 7, { width: W, height: H0, points: px } = photo, e0 = photo.scores;
  const basis = (j) => (j < K ? [B, j * n] : j < at ? null : j < at + E ? [S, (j - at) * n] : [D, (j - at - E) * n]);
  for (let e = 0; e < E; e++) x[at + e] = e0[e]; if (c0) x.set(c0);
  const R4 = new THREE.Matrix4().extractRotation(new THREE.Matrix4().fromArray(photo.matrix));
  let foc = 1.3 * Math.max(W, H0), lf = 0;
  const X = new Float64Array(n * 3), v = new THREE.Vector3(), t = [0, 0, 0];
  { // first guess: the average face, turned as the tracker says, at the distance that gives its size
    let sx = 0, sy = 0, sz = 0, qx = 0, qy = 0, a = 0, b = 0;
    for (let i = 0; i < n; i++) { v.fromArray(mean, i * 3).applyMatrix4(R4).toArray(X, i * 3); sx += X[i * 3] / n; sy += X[i * 3 + 1] / n; sz += X[i * 3 + 2] / n; qx += px[i * 2] / n; qy += px[i * 2 + 1] / n; }
    for (let i = 0; i < n; i++) { a += (X[i * 3] - sx) ** 2 + (X[i * 3 + 1] - sy) ** 2; b += (px[i * 2] - qx) ** 2 + (px[i * 2 + 1] - qy) ** 2; }
    const d = foc * Math.sqrt(a / b); t[0] = (qx - W / 2) * d / foc - sx; t[1] = -(qy - H0 / 2) * d / foc - sy; t[2] = -d - sz;
  }
  const f0 = foc, H = new Float64Array(N * N), g = new Float64Array(N), Ju = new Float64Array(N), Jv = new Float64Array(N); let error = 0, damp = 0.01, best = Infinity, last = null;
  // damped Gauss-Newton: a step that makes the match worse is taken back and tried shorter
  const save = () => ({ x: x.slice(), R: R4.clone(), t: [...t], lf }), back = (q) => { x.set(q.x); R4.copy(q.R); for (let k = 0; k < 3; k++) t[k] = q.t[k]; lf = q.lf; foc = f0 * Math.exp(lf); };
  let Hs = null, gs = null;
  const spread = (j) => (c0 && j < K ? 1e-4 : j < K ? 1 / Math.sqrt(o.prior) : j < at + E ? (FIXED.test(ARKIT[j - at]) ? 0.02 : o.exprSd) : 1), offset = (j) => (j >= at && j < at + E ? x[j] - e0[j - at] : c0 && j < K ? x[j] - c0[j] : x[j]);
  for (let it = 0; it <= o.iterations; it++) {
    let cost = 0; H.fill(0); g.fill(0); X.set(mean); r.splice(0, 9, ...new THREE.Matrix3().setFromMatrix4(R4).elements); let sum = 0;
    for (let j = 0; j < N; j++) { const q = basis(j); if (q && x[j]) for (let i = 0; i < n * 3; i++) X[i] += x[j] * q[0][q[1] * 3 + i]; }
    for (let i = 0; i < USED; i++) {
      const a = X[i * 3], b = X[i * 3 + 1], c = X[i * 3 + 2], q0 = r[0] * a + r[3] * b + r[6] * c, q1 = r[1] * a + r[4] * b + r[7] * c, q2 = r[2] * a + r[5] * b + r[8] * c;
      const cx = q0 + t[0], cy = q1 + t[1], z = -(q2 + t[2]), xz = cx / z, yz = cy / z, ru = (px[i * 2] - W / 2) * z / foc - cx, rv = -(px[i * 2 + 1] - H0 / 2) * z / foc - cy;
      const s2 = (noise[i] * o.noise) ** 2, w = 1 / (s2 * (1 + (ru * ru + rv * rv) / (9 * s2))); sum += ru * ru + rv * rv; cost += 4.5 * Math.log(1 + (ru * ru + rv * rv) / (9 * s2));
      const put = (j, d0, d1, d2) => { Ju[j] = d0 + xz * d2; Jv[j] = d1 + yz * d2; };
      for (let j = 0; j < N; j++) { const q = basis(j); if (!q) continue; const k = (q[1] + i) * 3, d = q[0][k], e = q[0][k + 1], f = q[0][k + 2]; put(j, r[0] * d + r[3] * e + r[6] * f, r[1] * d + r[4] * e + r[7] * f, r[2] * d + r[5] * e + r[8] * f); }
      put(K, 0, -q2, q1); put(K + 1, q2, 0, -q0); put(K + 2, -q1, q0, 0); put(K + 3, 1, 0, 0); put(K + 4, 0, 1, 0); put(K + 5, 0, 0, 1); Ju[K + 6] = cx; Jv[K + 6] = cy;
      for (let j = 0; j < N; j++) { const wu = w * Ju[j], wv = w * Jv[j], o2 = j * N; g[j] += wu * ru + wv * rv; for (let k = 0; k <= j; k++) H[o2 + k] += wu * Ju[k] + wv * Jv[k]; }
    }
    for (let j = 0; j < N; j++) if (j < K || j >= at) cost += 0.5 * (offset(j) / spread(j)) ** 2; cost += 0.5 * (lf / o.focalSd) ** 2;
    if (cost < best) {
      const done = best - cost < 1e-3 * cost; best = cost; last = save(); error = Math.sqrt(sum / USED); damp = Math.max(1e-6, damp / 5); if (done) break;
      for (let j = 0; j < N; j++) { const free = j >= K && j < at, sd = j === K + 6 ? o.focalSd : free ? 1e3 : spread(j); H[j * N + j] += 1 / (sd * sd); g[j] -= (j === K + 6 ? lf : free ? 0 : offset(j)) / (sd * sd); }
      Hs = H.slice(); gs = g.slice();
    } else { damp *= 8; back(last); if (damp > 1e6) break; }
    if (it === o.iterations) break;
    H.set(Hs); for (let j = 0; j < N; j++) H[j * N + j] *= 1 + damp;
    // expressions stay within 0..1: hold the ones that would leave at the limit and solve for the rest
    const held = new Map(); let s;
    for (let round = 0; round < 6; round++) {
      const A = H.slice(), b = gs.slice();
      for (const [j, v] of held) for (let k = 0; k < N; k++) if (!held.has(k)) b[k] -= (k > j ? H[k * N + j] : H[j * N + k]) * v;
      for (const [j, v] of held) { for (let k = 0; k < N; k++) { if (k <= j) A[j * N + k] = 0; else A[k * N + j] = 0; } A[j * N + j] = 1; b[j] = v; }
      s = solve(A, b, N); if (!s || !s.every(Number.isFinite)) throw new Error('the face could not be matched');
      let more = false; for (let j = at; j < at + E; j++) if (!held.has(j) && (x[j] + s[j] < -1e-6 || x[j] + s[j] > 1 + 1e-6)) { held.set(j, x[j] + s[j] < 0 ? -x[j] : 1 - x[j]); more = true; }
      if (!more) break;
    }
    for (let j = 0; j < N; j++) if (j < K || j >= at) x[j] += s[j];
    for (let j = 0; j < K; j++) x[j] = Math.max(-3.5, Math.min(3.5, x[j])); for (let e = 0; e < E; e++) x[at + e] = Math.max(0, Math.min(1, x[at + e]));
    const m = Math.hypot(s[K], s[K + 1], s[K + 2]); if (m > 1e-12) R4.premultiply(new THREE.Matrix4().makeRotationAxis(v.set(s[K] / m, s[K + 1] / m, s[K + 2] / m), Math.min(m, 0.5)));
    for (let k = 0; k < 3; k++) t[k] += s[K + 3 + k]; lf += Math.max(-0.3, Math.min(0.3, s[K + 6])); foc = f0 * Math.exp(lf);
  }
  back(last);
  // the camera as seen from between the eyes (outer corners): turn and height (radians), distance (m)
  const eye = v.set(-t[0], -t[1], -t[2]).applyMatrix4(R4.clone().transpose()).toArray().map((q, k) => q - (mean[33 * 3 + k] + mean[263 * 3 + k]) / 2 + (k === 1 ? 35 : 0)), far = Math.hypot(...eye);
  return { camera: [Math.atan2(eye[0], eye[2]), Math.asin(eye[1] / far), far / 1000], pose: { r: new THREE.Matrix3().setFromMatrix4(R4).elements, t: [...t], foc }, c: Array.from(x.subarray(0, K), (q) => +q.toFixed(3)), error, expression: Object.fromEntries(ARKIT.map((k, e) => [k, +x[at + e].toFixed(3)]).filter((q) => q[1] > 0.02)) };
}
// the person's own eyebrows (src/face/browline.js), null when they can't be seen
let spots = null;
export async function fitBrows(photo, fit) { return (await fitMarks(photo, fit)).browShape; }
// both the brows and the hairline -> { browShape, hairline }
export async function fitMarks(photo, fit) {
  const A = await loadGNMAssets(), G = lookAt(A), M = (spots ??= onSkin(A, G.points)), { r, t, foc } = fit.pose, px = new Float64Array(M.n * 2), X = M.mean.slice(), add = (a, j, k) => { for (let i = 0; i < X.length; i++) X[i] += k * a[j * M.n * 3 + i]; };
  fit.c.forEach((k, j) => add(M.B, j, k)); ARKIT.forEach((name, e) => { if (fit.expression[name]) add(M.S, e, fit.expression[name]); });
  for (let i = 0; i < M.n; i++) { const [a, b, c] = [0, 1, 2].map((k) => X[i * 3 + k] * 1000), z = -(r[2] * a + r[5] * b + r[8] * c + t[2]); px[i * 2] = photo.width / 2 + foc * (r[0] * a + r[3] * b + r[6] * c + t[0]) / z; px[i * 2 + 1] = photo.height / 2 - foc * (r[1] * a + r[4] * b + r[7] * c + t[1]) / z; }
  return { browShape: readBrows(photo, G, px), hairline: readHairline(photo, G, px) };
}
// H x = g for a symmetric positive definite H (lower triangle given), by Cholesky
function solve(H, g, N) {
  for (let i = 0; i < N; i++) for (let j = 0; j <= i; j++) { let s = H[i * N + j]; for (let k = 0; k < j; k++) s -= H[i * N + k] * H[j * N + k]; if (i === j) { if (!(s > 0)) return null; H[i * N + i] = Math.sqrt(s); } else H[i * N + j] = s / H[j * N + j]; }
  const x = Float64Array.from(g);
  for (let i = 0; i < N; i++) { for (let k = 0; k < i; k++) x[i] -= H[i * N + k] * x[k]; x[i] /= H[i * N + i]; }
  for (let i = N - 1; i >= 0; i--) { for (let k = i + 1; k < N; k++) x[i] -= H[k * N + i] * x[k]; x[i] /= H[i * N + i]; }
  return x;
}
