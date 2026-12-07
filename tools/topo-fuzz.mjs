// Random body params -> count open / non-manifold edges.
import { resolve, rng } from '../src/body/params.js';
import { buildSkeleton } from '../src/body/skeleton.js';
import { buildPrims } from '../src/body/bodyPrims.js';
import { meshSDF } from '../src/body/mesher.js';
const R = rng(+process.argv[2] || 7), N = +process.argv[3] || 12;
let bad = 0;
for (let t = 0; t < N; t++) {
  const age = 3 + R() * 65, sex = R();
  const u = { age, sex, height: 0.9 + R() * 1.1, fat: R(), muscle: R(), breast: R(), hips: R(), shoulders: R(), belly: R() };
  const vox = [0.0045, 0.0055, 0.0075][t % 3];
  const P = resolve(u);
  const m = meshSDF(buildPrims(buildSkeleton(P)), vox * (P.H / 1.7) ** 0.5, { clipMinY: -0.002 });
  const E = new Map(), I = m.index;
  for (let i = 0; i < I.length; i += 3) for (let e = 0; e < 3; e++) { const a = I[i + e], b = I[i + (e + 1) % 3]; const k = a < b ? a * 4194304 + b : b * 4194304 + a; E.set(k, (E.get(k) || 0) + 1); }
  let open = 0, nm = 0; for (const c of E.values()) { if (c === 1) open++; if (c > 2) nm++; }
  if (open || nm) bad++;
  console.log(`age ${age.toFixed(0)} sex ${sex.toFixed(2)} H ${u.height.toFixed(2)} vox ${vox}: open ${open} nonmanifold ${nm}`);
}
console.log(bad ? `${bad} defective` : 'all closed 2-manifold');
