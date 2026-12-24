// Hair grown from the scalp (src/body/hairgrow.js): every style on both kinds of body, in exported
// files, and with a hairline read from a picture.
import assert from 'node:assert/strict';

const styles = async (page) => page.evaluate(async () => {
  const { GROWN } = await import('/src/body/hairgrow.js'), { setMHHair, hairThumb } = await import('/src/body/mhbody.js'), out = [];
  const c = __app.chars[0], b = c.body, sk = b.skeleton, v = new THREE.Vector3(), eyes = [b.eyeBones.L, b.eyeBones.R].map((e) => new THREE.Vector3().setFromMatrixPosition(sk.boneInverses[sk.bones.indexOf(e)].clone().invert()));
  for (const style of Object.keys(GROWN)) {
    await setMHHair(b, style, '#201510'); const m = b.proxies.hair, X = m.geometry.attributes.position.array, W = m.geometry.attributes.skinWeight.array; let onEye = 0, finite = true, low = Infinity, sum = 0;
    for (let i = 0; i < X.length; i += 3) { v.fromArray(X, i); finite &&= Number.isFinite(v.x + v.y + v.z); low = Math.min(low, v.y); for (const e of eyes) if (v.z > e.z && Math.abs(v.x - e.x) < 0.015 && Math.abs(v.y - e.y) < 0.008) onEye++; }
    for (let i = 0; i < W.length; i += 4) sum = Math.max(sum, Math.abs(W[i] + W[i + 1] + W[i + 2] + W[i + 3] - 1));
    out.push({ style, finite, onEye, reach: eyes[0].y - low, weights: sum, tris: m.geometry.index.count / 3, swings: !!b.hairDyn, thumb: (await fetch('/' + hairThumb(style))).headers.get('content-type') });
  }
  // three changes at once: only the last one stays
  setMHHair(b, 'long', '#201510'); setMHHair(b, 'swept', '#201510'); await setMHHair(b, 'curls', '#201510'); let on = []; b.mesh.traverse((o) => { if (o.name === 'hair') on.push(o.userData.asset); });
  return { out, on };
});
const check = ({ out, on }) => {
  assert.equal(out.length, 8); assert.deepEqual(on, ['curls']);
  for (const h of out) {
    const long = ['waves', 'straight', 'long fringe'].includes(h.style);
    assert.ok(h.finite && h.weights < 0.01, h.style); assert.equal(h.onEye, 0, `${h.style} covers an eye`); assert.ok(h.tris < 60000, `${h.style}: ${h.tris} triangles`);
    assert.equal(h.swings, long, `${h.style} swings: ${h.swings}`); assert.ok(long ? h.reach > 0.17 : h.reach < 0.17, `${h.style} reaches ${h.reach} m under the eyes`); assert.match(h.thumb, /image/);
  }
};
export const tests = [
  { name: 'grown hair: eight styles on a GNM body, clear of the eyes', query: '&body=gnm&who=female', run: async (page) => check(await styles(page)) },
  { name: 'grown hair: eight styles on a MakeHuman body, clear of the eyes', query: '&who=male', run: async (page) => check(await styles(page)) },
  { name: 'grown hair: is in the exported file, and the hairline in the scene file', query: '&body=gnm&who=female', async run(page) {
    const r = await page.evaluate(async () => {
      const { exportFaceGLB } = await import('/src/io/glb.js'), { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js'), c = __app.chars[0], line = [66, 66, 64, 58, 47];
      c.user.hair = 'updo'; c.user.hairline = line; __app.select(0); await __app.rebuildSelected(); const d = __app.chars[0]; await d.dressed; await d.body.hairJob;
      const { scene } = await new GLTFLoader().parseAsync(await (await exportFaceGLB(d, 'compact')).arrayBuffer(), ''); let hair = null; scene.traverse((o) => { if (o.name.startsWith('hair')) hair = { tris: o.geometry.index.count / 3, map: !!o.material.map, cut: o.material.alphaTest }; });
      const tris = d.body.proxies.hair.geometry.index.count / 3, j = JSON.parse(JSON.stringify(__shot.export())); await __shot.apply(j, { onStatus() {} }); const e = __app.chars[0]; await e.body.hairJob;
      return { hair, tris, style: e.body.proxies.hair.userData.asset, line: e.user.hairline, want: line };
    });
    assert.ok(r.hair?.map && r.hair.cut > 0); assert.ok(r.hair.tris > 0.95 * r.tris, `${r.hair.tris} of ${r.tris} triangles`); assert.equal(r.style, 'updo'); assert.deepEqual(r.line, r.want);
  } },
  { name: 'grown hair: an export started before the hair picture has loaded waits for it', query: '&body=gnm&who=female', async run(page) {
    await page.route('**/mh/assets/hair-braid*', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
    const r = await page.evaluate(async () => {
      const { exportFaceGLB } = await import('/src/io/glb.js'), { setMHHair } = await import('/src/body/mhbody.js'), c = __app.chars[0]; await setMHHair(c.body, 'braid', '#201510');
      const t = c.body.proxies.hair.material.map, before = !!t.image?.complete; const size = (await exportFaceGLB(c, 'compact')).size; return { before, after: !!t.image, size };
    });
    await page.unroute('**/mh/assets/hair-braid*'); assert.equal(r.before, false); assert.ok(r.after && r.size > 1e5);
  } },
  { name: 'grown hair: the hairline is read from a picture; a fringe hides it', query: '&body=gnm&who=male', async run(page) {
    const r = await page.evaluate(async () => {
      const { renderFace } = await import('/tools/gnm/renderface.js'), { readPhoto, fitFace, fitMarks } = await import('/src/face/photofit.js'), { goodHairline } = await import('/src/face/browline.js'), out = [];
      const read = async (hair, hairline, i) => { const f = await renderFace({ sex: 1, skin: 0.2, seed: 5e6 + i * 53, hair, hairline, hairColor: '#120c08', yaw: 0.1 * (i % 3 - 1), fov: 14, dist: 1.6, size: 900 }), q = await readPhoto(f.canvas); return (await fitMarks(q, await fitFace(q))).hairline; };
      for (let i = 0; i < 6; i++) { const top = i % 2 ? 74 : 62; out.push({ top, got: (await read('swept', [top, top, top - 3, top - 10, top - 21], i))?.[0] ?? null }); }
      return { out, fringe: await read('fringe', null, 1), bad: [goodHairline('x'), goodHairline([1, 2]), goodHairline([NaN, 1, 1, 1, 1])] };
    });
    console.log('     hairline', r.out.map((o) => `${o.top}:${o.got}`).join(' ')); for (const o of r.out) assert.ok(o.got !== null && Math.abs(o.got - o.top) < 6, `hairline at ${o.top} mm read as ${o.got}`);
    assert.equal(r.fringe, null); assert.deepEqual(r.bad, [null, null, null]);
  } },
];
