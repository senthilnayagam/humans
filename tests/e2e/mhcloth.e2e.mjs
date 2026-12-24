// MakeHuman skirts and dresses hang on a simulated cloth tube: in the welcome scene the two
// dresses get one each, the garment moves with it, and nothing flies off (no point far from the
// body, no NaN) while they dance and talk.
import assert from 'node:assert/strict';

export const tests = [{
  name: 'MakeHuman dresses: cloth tube from the hips down, garment rides it, stays on the body',
  query: '',
  async run(page) {
    const r = await page.evaluate(() => {
      const withCloth = __app.chars.filter((c) => c.cloths.some((k) => k.lower));
      const start = withCloth.map((c) => Float32Array.from(c.cloths.find((k) => k.lower).lower.geometry.attributes.position.array));
      __advance(1.5);
      return withCloth.map((c, j) => {
        const k = c.cloths.find((k) => k.lower); k._update();
        const P = k.lower.geometry.attributes.position.array, g = c.group.position;
        let far = 0, nan = 0, moved = 0;
        for (let i = 0; i < P.length; i += 3) {
          if (!Number.isFinite(P[i] + P[i + 1] + P[i + 2])) { nan++; continue; }
          if (Math.hypot(P[i] - g.x, P[i + 2] - g.z) > 0.32 * c.P.H) far++;
          moved = Math.max(moved, Math.hypot(P[i] - start[j][i], P[i + 1] - start[j][i + 1], P[i + 2] - start[j][i + 2]));
        }
        return { name: c.user.name, n: P.length / 3, far, nan, moved };
      });
    });
    assert.deepEqual(r.map((x) => x.name).sort(), ['Meera', 'Priya'], 'the two dresses are simulated');
    for (const x of r) {
      assert.equal(x.nan, 0, `${x.name}: no broken points`);
      assert.ok(x.far <= 2, `${x.name}: nothing flies off (${x.far} points far out)`);
      assert.ok(x.moved > 0.02, `${x.name}: the skirt moves`);
    }
  },
}, {
  name: 'MakeHuman dresses: a character in a simulated dress exports with the whole dress',
  query: '',
  async run(page) {
    await page.waitForLoadState('networkidle'); // the exporter needs the textures' images
    const r = await page.evaluate(async () => {
      const { exportGLB, loadGLB } = await import('/src/io/glb.js');
      const ch = __app.chars.find((c) => c.cloths.some((k) => k.lower)), k = ch.cloths.find((c) => c.lower);
      const drawn = k.garment.geometry.index.count;
      const { body } = await loadGLB(await (await exportGLB(ch, 'full')).arrayBuffer());
      let out = 0;
      body.mesh.traverse((m) => { if (m.name === k.garment.name) out = m.geometry.index.count; });
      return { full: k.fullIndex.count, out, drawn, after: k.garment.geometry.index.count };
    });
    assert.equal(r.out, r.full, 'the exported dress has its skirt');
    assert.equal(r.after, r.drawn, 'the dress on stage is unchanged');
  },
}, {
  name: 'MakeHuman dresses: the skirt is computed before it is uploaded, and changing clothes leaves none behind',
  query: '',
  async run(page) {
    const r = await page.evaluate(async () => {
      const ch = __app.chars.find((c) => c.cloths.some((k) => k.lower)), k = ch.cloths.find((c) => c.lower);
      const skirts = () => { let n = 0; __app.scene.traverse((o) => { if (/\(cloth\)$/.test(o.name)) n++; }); return n; };
      const attr = k.lower.geometry.attributes.position, gl = document.querySelector('canvas').getContext('webgl2');
      let uploaded = null; const orig = gl.bufferSubData;
      __render();
      gl.bufferSubData = function (a, b, d, ...rest) { if (d === attr.array) uploaded = Float32Array.from(d); return orig.call(this, a, b, d, ...rest); };
      __advance(0.25); __render(); gl.bufferSubData = orig;
      const fresh = !!uploaded && uploaded.every((x, i) => x === attr.array[i]);
      // change clothes twice without waiting: only the last outfit counts
      const n0 = skirts(), dress = { ...ch.outfit };
      ch.dressUp({ ...dress }); const first = ch.dressed;
      ch.dressUp({ ...dress, wear: [] }); await Promise.all([first, ch.dressed]);
      const none = skirts();
      ch.dressUp({ ...dress }); await ch.dressed;
      return { fresh, n0, none, again: skirts() };
    });
    assert.ok(r.fresh, 'the frame draws the skirt of its own pose');
    assert.equal(r.none, r.n0 - 1, 'undressed: no skirt left behind');
    assert.equal(r.again, r.n0, 'dressed again: one skirt');
  },
}, {
  name: 'MakeHuman dresses: seated, the skirt keeps its skinned shape over the thighs',
  query: '',
  async run(page) {
    const r = await page.evaluate(async () => {
      const ch = __app.chars.find((c) => c.user.name === 'Priya'), k = ch.cloths.find((c) => c.lower);
      const settle = async (act) => { ch.setAct(act); await __advanceAsync(1.5); k._update(); return k._follow(); };
      return { standing: await settle('talk'), seated: await settle('sit_clap'), finite: k.lower.geometry.attributes.position.array.every(Number.isFinite) };
    });
    assert.ok(r.standing > 0.95, 'standing: the skirt follows the cloth (' + r.standing + ')');
    assert.ok(r.seated < 0.05, 'seated: the skirt follows the thighs (' + r.seated + ')');
    assert.ok(r.finite);
  },
}];
