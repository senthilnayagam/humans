// Where MediaPipe's 478 face landmarks sit on the GNM face -> public/gnm/landmarks.json, used by
// src/face/photofit.js. Run again after convert.py changes the vertex order.
//   node tools/gnm/landmarks.mjs <work dir>
//   python3 tools/gnm/fit_landmarks.py <work dir>        (numpy) -> public/gnm/landmarks.bin
// Renders random GNM people from several angles, runs the tracker on the pictures and finds the skin
// point behind every landmark. Then it pictures several hundred more people (light, hair, expression
// and angle vary) and writes what the tracker saw next to the truth, for fit_landmarks.py: the
// tracker pulls every face towards an average one, which can be measured and undone.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const work = process.argv[2]; if (!work) { console.error('usage: node tools/gnm/landmarks.mjs <work dir>'); process.exit(1); } fs.mkdirSync(work, { recursive: true });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), out = path.join(root, 'public/gnm/landmarks.json');
const server = await createServer({ root, logLevel: 'error', server: { port: 0, open: false, hmr: false, watch: null } }); await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] });
const open = async () => { const page = await browser.newPage(); page.on('pageerror', (e) => console.log('page error', e.message)); await page.goto(server.resolvedUrls.local[0] + '?freeze&norender&cloth=pbd&body=gnm&who=male'); await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 }); return page; };
const page = await open();
const r = await page.evaluate(async (people) => {
  const { renderFace } = await import('/tools/gnm/renderface.js'), { loadGNMAssets } = await import('/src/body/gnmbody.js'), { getLandmarker } = await import('/src/face/capture.js');
  const A = await loadGNMAssets(), lm = await getLandmarker('IMAGE'), T = A.outer, L = A.skin.list, B = A.base, N = 478;
  const hits = Array.from({ length: N }, () => []); let missed = 0;
  for (let s = 1; s <= people; s++) for (const [yaw, pitch] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.18], [0, -0.18]]) {
    const f = await renderFace({ seed: s * 101, sex: s % 2, yaw, pitch, skin: (s % 6) / 6 }), res = lm.detect(f.canvas);
    if (!res.faceLandmarks.length) { missed++; continue; }
    const P = f.screen, W = f.size;                          // skin vertices in pixels (x, y, depth)
    const front = []; for (let t = 0; t < T.length; t += 3) { const [a, b, c] = [T[t] * 3, T[t + 1] * 3, T[t + 2] * 3]; if ((P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]) < 0 && B[L[T[t]] * 3 + 1] > 1.42) front.push(t); }
    res.faceLandmarks[0].forEach((q, i) => {
      const x = q.x * W, y = q.y * W; let best = null, near = Infinity, nv = 0;
      for (const t of front) {
        const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3, d0 = (P[a] - x) ** 2 + (P[a + 1] - y) ** 2;
        if (d0 < near) { near = d0; nv = T[t]; } if (d0 > 3600) continue;
        const D = (P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]);
        const v = ((x - P[a]) * (P[c + 1] - P[a + 1]) - (y - P[a + 1]) * (P[c] - P[a])) / D, w = ((P[b] - P[a]) * (y - P[a + 1]) - (P[b + 1] - P[a + 1]) * (x - P[a])) / D;
        if (v < 0 || w < 0 || v + w > 1) continue;
        const z = P[a + 2] * (1 - v - w) + P[b + 2] * v + P[c + 2] * w; if (!best || z < best.z) best = { z, t, v, w };
      }
      const at = (k) => (best && best.z < f.earDepth ? B[L[T[best.t]] * 3 + k] * (1 - best.v - best.w) + B[L[T[best.t + 1]] * 3 + k] * best.v + B[L[T[best.t + 2]] * 3 + k] * best.w : B[L[nv] * 3 + k]);
      hits[i].push([at(0), at(1), at(2)]);
    });
  }
  // the median template position of each landmark, put back on the nearest skin triangle
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1], V = (v) => new THREE.Vector3().fromArray(B, v * 3), tri = new THREE.Triangle(), cp = new THREE.Vector3(), bc = new THREE.Vector3();
  const points = hits.map((h) => {
    const m = new THREE.Vector3(...[0, 1, 2].map((k) => med(h.map((q) => q[k])))), sd = Math.sqrt(med(h.map((q) => (q[0] - m.x) ** 2 + (q[1] - m.y) ** 2 + (q[2] - m.z) ** 2)));
    let best = Infinity, o = null;
    for (let t = 0; t < T.length; t += 3) { const v = [L[T[t]], L[T[t + 1]], L[T[t + 2]]]; if (Math.abs(B[v[0] * 3 + 1] - m.y) > 0.03) continue; tri.set(V(v[0]), V(v[1]), V(v[2])); tri.closestPointToPoint(m, cp); const d = cp.distanceTo(m); if (d < best) { best = d; tri.getBarycoord(cp, bc); o = [...v, +bc.y.toFixed(4), +bc.z.toFixed(4)]; } }
    return [...o, +(sd * 1000).toFixed(2)];
  });
  return { points, missed, seen: hits[0].length };
}, 24);
fs.writeFileSync(out, JSON.stringify({ about: 'MediaPipe face landmark -> GNM skin: [vertex a, b, c, weight b, weight c, typical spread in mm]', points: r.points }));
const sp = r.points.map((p) => p[5]).sort((a, b) => a - b);
console.log(`${r.seen} pictures used, ${r.missed} without a face; spread median ${sp[239]} mm, 90% ${sp[430]} mm, worst ${sp[477]} mm`);

const model = await page.evaluate(async () => { const M = await (await import('/src/face/photofit.js')).loadFitModel(false), f = (a) => Array.from(a, (x) => +x.toFixed(7)); return { arkit: (await import('/src/face/arkit.js')).ARKIT, mean: f(M.mean), B: f(M.B), S: f(M.S) }; });
fs.writeFileSync(path.join(work, 'model.json'), JSON.stringify(model));
const PARTS = 3, EACH = 160, sets = await Promise.all(Array.from({ length: PARTS }, async (_, part) => (await open()).evaluate(async ([part, each]) => {
  const { renderFace } = await import('/tools/gnm/renderface.js'), { readPhoto } = await import('/src/face/photofit.js'), { loadGNMAssets, gnmCoefficients } = await import('/src/body/gnmbody.js');
  const A = await loadGNMAssets(), back = new Map(A.skin.list.map((v, i) => [v, i])), { points } = await (await fetch('/gnm/landmarks.json')).json(), out = [];
  let x = part * 7919 + 17; const R = () => (x = (x * 16807) % 2147483647) / 2147483647, U = (a, b) => a + (b - a) * R(), V = new THREE.Matrix4(), w3 = new THREE.Vector3();
  for (let i = 0; i < each; i++) {
    const seed = 100000 * (part + 1) + i * 13, who = { age: 30, height: 1.7, fat: U(0.1, 0.9), muscle: 0.4, breast: 0.5, hips: 0.5, shoulders: 0.5, belly: 0.25, sex: i % 2, seed, gnm: { seed, variety: 1 } };
    const skin = R(), hair = R() < 0.6 ? ['short', 'side', 'crop', 'bob', 'long', 'ponytail'][R() * 6 | 0] : null, smile = R() < 0.35 ? { mouthSmileLeft: 0.8 * R(), mouthSmileRight: 0.8 * R(), jawOpen: 0.25 * R() } : {};
    for (const turn of [0, 1]) {
      const fov = U(18, 28), f = await renderFace({ ...who, hair, skin, yaw: turn ? U(0.2, 0.7) * (R() < 0.5 ? -1 : 1) : U(-0.2, 0.2), pitch: U(-0.15, 0.15), fov, dist: U(0.75, 1.1) * 22 / fov, light: U(-1, 1), shapes: smile });
      let q; try { q = await readPhoto(f.canvas); } catch { continue; }
      V.fromArray(f.view); const X = [];                      // the landmarks' true places, camera space, metres
      for (const p of points) { const w = [1 - p[3] - p[4], p[3], p[4]]; w3.set(0, 0, 0); for (let k = 0; k < 3; k++) { const j = back.get(p[k]) * 3; w3.x += w[k] * f.skin[j]; w3.y += w[k] * f.skin[j + 1]; w3.z += w[k] * f.skin[j + 2]; } X.push(...w3.applyMatrix4(V).toArray().map((a) => +a.toFixed(5))); }
      out.push({ seed, focal: f.focal, size: f.size, pts: Array.from(q.points, (a) => +a.toFixed(2)), X, smile, c: Array.from(gnmCoefficients(A.meta, who), (a) => +a.toFixed(4)).slice(A.meta.parts.body[0]) });
    }
  }
  return out;
}, [part, EACH])));
fs.writeFileSync(path.join(work, 'faces.json'), JSON.stringify(sets.flat())); console.log(`${sets.flat().length} training pictures`);
await browser.close(); await server.close();
