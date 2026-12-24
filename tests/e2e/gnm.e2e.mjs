// The GNM body: height, skeleton, face shapes, MakeHuman clothes on it, rebuild and scene files.
import assert from 'node:assert/strict';
const query = '&body=gnm&who=male,female';

export const tests = [
  { name: 'GNM characters stand at the requested height with a full rig and face', query, async run(page) {
    const r = await page.evaluate(async () => {
      const { ARKIT } = await import('/src/face/arkit.js');
      const { CANON } = await import('/src/rig/rig.js');
      return __app.chars.map((c) => {
        const P = c.body.weld.P; let lo = Infinity, hi = -Infinity; for (let i = 1; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); }
        const w = c.body.weld, sums = []; for (let i = 0; i < w.SW.length; i += 4) sums.push(w.SW[i] + w.SW[i + 1] + w.SW[i + 2] + w.SW[i + 3]);
        const head = c.body.headMesh.geometry, size = (n) => Math.max(...head.morphAttributes.position[ARKIT.indexOf(n)].array.map(Math.abs));
        return { gnm: !!c.body.isGNM, want: c.user.height, lo, height: hi - lo, finite: P.every(Number.isFinite), weights: Math.max(...sums.map((s) => Math.abs(s - 1))),
          missing: CANON.filter((n) => !/Belly|Breast|Glute/.test(n) && !c.rig.has(n)), shapes: head.morphAttributes.position.length, still: ARKIT.filter((n) => n !== 'tongueOut' && size(n) < 5e-4) };
      });
    });
    for (const c of r) {
      assert.ok(c.gnm && c.finite); assert.ok(Math.abs(c.height - c.want) < 1e-3, `height ${c.height}, wanted ${c.want}`); assert.ok(Math.abs(c.lo) < 1e-3);
      assert.ok(c.weights < 0.01); assert.deepEqual(c.missing, []); assert.equal(c.shapes, 52); assert.deepEqual(c.still, []);
    }
  } },
  { name: 'GNM faces blink, talk and close the eyes', query, async run(page) {
    const r = await page.evaluate(async () => {
      const f = __app.chars[0].body.face, i = f.index.get('eyeBlinkLeft'), j = f.index.get('jawOpen'); let blink = 0, jaw = 0;
      f.talk = 1; for (let k = 0; k < 480; k++) { f.update(1 / 60); blink = Math.max(blink, f.w[i]); jaw = Math.max(jaw, f.w[j]); }
      // how far apart the lids are, open and closed: the eye-socket edge on the left eye
      const g = __app.chars[0].body.headMesh.geometry, B = g.morphAttributes.position[i].array; let down = 0; for (let v = 1; v < B.length; v += 3) down = Math.min(down, B[v]);
      return { blink, jaw, down, meshes: f.meshes.length };
    });
    assert.ok(r.blink > 0.9, 'no blink in 8 s'); assert.ok(r.jaw > 0.2, 'the jaw does not move'); assert.ok(r.down < -0.006, 'the upper lid does not come down'); assert.ok(r.meshes >= 3);
  } },
  { name: 'GNM characters wear MakeHuman clothes that sit on the skin', query, async run(page) {
    const r = await page.evaluate(async () => {
      const c = __app.chars[0]; c.dressUp({ top: 'none', bottom: 'none', shoes: 'barefoot', wear: ['female_casualsuit01'] }); await c.dressed;
      const m = c.body.proxies['clothes-suit'], X = m.geometry.attributes.position.array, P = c.body.weld.P, N = c.body.weld.N, out = [];
      for (let i = 0; i < X.length; i += 3 * 7) {
        let best = Infinity, b = 0; for (let v = 0; v < P.length; v += 3) { const d = (P[v] - X[i]) ** 2 + (P[v + 1] - X[i + 1]) ** 2 + (P[v + 2] - X[i + 2]) ** 2; if (d < best) { best = d; b = v; } }
        out.push((X[i] - P[b]) * N[b] + (X[i + 1] - P[b + 1]) * N[b + 1] + (X[i + 2] - P[b + 2]) * N[b + 2]);
      }
      out.sort((a, b) => a - b); return { hair: !!c.body.proxies.hair, median: out[out.length >> 1], low: out[Math.floor(out.length * 0.05)], high: out[Math.floor(out.length * 0.95)] };
    });
    assert.ok(r.hair); assert.ok(r.median > 0.001 && r.median < 0.012, `median clearance ${r.median}`); assert.ok(r.low > -0.008, `5% are deeper than ${r.low}`); assert.ok(r.high < 0.03);
  } },
  { name: 'GNM characters keep their face through a rebuild and a scene file', query, async run(page) {
    const r = await page.evaluate(async () => {
      const face = (c) => Array.from(c.body.weld.P.slice(0, 3000)), dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
      __app.select(0); const a = face(__app.chars[0]); await __app.rebuildSelected(); const b = face(__app.chars[0]);
      const j = JSON.parse(JSON.stringify(__shot.export())); await __shot.apply(j, { onStatus() {} });
      return { rebuild: dist(a, b), bodies: j.characters.map((c) => c.body), loaded: dist(b, face(__app.chars[0])), gnm: __app.chars.every((c) => c.body.isGNM), other: dist(b, face(__app.chars[1])) };
    });
    assert.deepEqual(r.bodies, ['gnm', 'gnm']); assert.ok(r.gnm); assert.ok(r.rebuild < 1e-4, `rebuild moved the body by ${r.rebuild}`); assert.ok(r.loaded < 1e-4); assert.ok(r.other > 0.005);
  } },
];
