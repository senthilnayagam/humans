// Faces from photos: the fit itself (with made-up landmarks, so no tracker download is needed), the
// face staying the same on other bodies, scene files, and the face-only GLB.
import assert from 'node:assert/strict';
const query = '&body=gnm&who=female';
const someone = `(() => { let x = 11; const R = () => (x = (x * 16807) % 2147483647) / 2147483647; return Array.from({ length: 100 }, () => +((R() + R() + R() - 1.5) * 1.6).toFixed(3)); })()`;

export const tests = [
  { name: 'photo face: the fit finds known faces, camera and smile from their landmarks', query, async run(page) {
    const r = await page.evaluate(async (someone) => {
      const { fitFace, loadFitModel } = await import('/src/face/photofit.js'), { ARKIT } = await import('/src/face/arkit.js'), M = await loadFitModel(), { n, K } = M, all = [];
      for (const seed of [11, 12, 13, 14, 15, 16]) { const c = eval(someone.replace('x = 11', 'x = ' + seed));
      const X = Float64Array.from(M.mean); for (let k = 0; k < K; k++) for (let i = 0; i < n * 3; i++) X[i] += c[k] * M.B[k * n * 3 + i];
      const smile = ARKIT.indexOf('mouthSmileLeft'); for (let i = 0; i < n * 3; i++) X[i] += 0.6 * M.S[smile * n * 3 + i];
      const R = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.1, 0.25, -0.05, 'YXZ')), v = new THREE.Vector3(), W = 900, H = 1200, f = 1700, points = new Float64Array(n * 2), mid = new THREE.Vector3(); for (let i = 0; i < n; i++) mid.addScaledVector(v.fromArray(M.mean, i * 3), 1 / n);
      for (let i = 0; i < n; i++) { v.fromArray(X, i * 3).sub(mid).applyMatrix4(R); const z = 700 - v.z; points[i * 2] = W / 2 + 60 + f * v.x / z; points[i * 2 + 1] = H / 2 - 40 - f * v.y / z; }
      const near = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.04, 0.17, 0, 'YXZ')); // the tracker's turn is a little off
      const a = await fitFace({ width: W, height: H, points, scores: new Float64Array(ARKIT.length), matrix: near.elements });
      const off = (p) => { let e = 0; for (let i = 0; i < 468 * 3; i++) { let d = 0; for (let k = 0; k < K; k++) d += (p[k] - c[k]) * M.B[k * n * 3 + i]; e += d * d; } return Math.sqrt(e / 468); };
      all.push({ part: off(a.c) / off(new Array(K).fill(0)), error: a.error, smile: a.expression.mouthSmileLeft, right: a.expression.mouthSmileRight || 0 }); }
      return all;
    }, someone);
    for (const f of r) { assert.ok(f.error < 0.5, `landmarks missed by ${f.error} mm`); assert.ok(f.smile > f.right + 0.2, `smile ${f.smile}, other side ${f.right}`); assert.ok(f.part < 0.6, `one face off by ${f.part} of the average face's error`); }
    const mean = r.reduce((a, f) => a + f.part, 0) / r.length; assert.ok(mean < 0.4, `faces off by ${mean} of the average face's error`);
  } },
  { name: 'photo face: stays the same on any body, survives a scene file, and damaged data is refused', query, async run(page) {
    const r = await page.evaluate(async (someone) => {
      const photo = eval(someone), { buildGNMBody, loadGNMAssets } = await import('/src/body/gnmbody.js'), A = await loadGNMAssets();
      const face = async (u) => { const { body } = await buildGNMBody({ age: 30, height: 1.7, sex: 0, fat: 0.4, muscle: 0.4, belly: 0.2, ...u }), P = body.weld.P, out = []; A.skin.list.forEach((v, i) => { if (A.region[v] === 0 && A.base[v * 3 + 1] > 1.5 && A.base[v * 3 + 2] > 0.06) out.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); }); return out; };
      const size = (p) => { const c = [0, 1, 2].map((k) => p.reduce((a, x, i) => a + (i % 3 === k ? x : 0), 0) / (p.length / 3)), q = p.map((x, i) => x - c[i % 3]), s = Math.sqrt(q.reduce((a, x) => a + x * x, 0) / (p.length / 3)); return q.map((x) => x / s); };
      const diff = (a, b) => { a = size(a); b = size(b); return Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / (a.length / 3)); };
      const one = await face({ gnm: { photo } }), other = await face({ gnm: { photo }, sex: 1, fat: 0.95, height: 1.9 }), none = await face({ gnm: { variety: 0 } });
      let refused = 0; for (const bad of [photo.slice(1), [...photo.slice(1), NaN], photo.map(() => 99), 'x']) await buildGNMBody({ age: 30, height: 1.7, gnm: { photo: bad } }).catch(() => refused++);
      const c = __app.chars[0]; c.user.gnm = { ...c.user.gnm, photo }; c.user.skinHex = '#96603f'; __app.select(0); await __app.rebuildSelected(); const kept = JSON.stringify(__app.chars[0].user.gnm.photo) === JSON.stringify(photo);
      const j = JSON.parse(JSON.stringify(__shot.export())); await __shot.apply(j, { onStatus() {} }); const u = __app.chars[0].user;
      return { body: diff(one, other), person: diff(one, none), refused, kept, file: JSON.stringify(u.gnm.photo) === JSON.stringify(photo), skin: u.skinHex };
    }, someone);
    assert.ok(r.body < 0.25 * r.person, `another body changes the face by ${r.body}, another person by ${r.person}`); assert.equal(r.refused, 4); assert.ok(r.kept && r.file); assert.equal(r.skin, '#96603f');
  } },
  { name: 'photo face: the face GLB holds the head only, with 52 shapes and four bones', query, async run(page) {
    const r = await page.evaluate(async () => {
      const { exportFaceGLB } = await import('/src/io/glb.js'), { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js'), c = __app.chars[0], before = c.body.headMesh.geometry.attributes.position.count;
      const { scene } = await new GLTFLoader().parseAsync(await (await exportFaceGLB(c, 'compact')).arrayBuffer(), ''); scene.updateMatrixWorld(true);
      const m = []; scene.traverse((o) => { if (o.isSkinnedMesh) m.push({ name: o.name, shapes: o.morphTargetInfluences?.length || 0, names: Object.keys(o.morphTargetDictionary || {}), bones: o.skeleton.bones.map((b) => b.name.replace(/_\d+$/, '')) }); });
      const b = new THREE.Box3().setFromObject(scene, true); return { m, low: b.min.y, high: b.max.y, same: before === c.body.headMesh.geometry.attributes.position.count };
    });
    const head = r.m.find((x) => /^Head/.test(x.name)); assert.equal(head?.shapes, 52); assert.ok(head.names.includes('jawOpen'));
    for (const n of ['Eyes', 'Mouth', 'hair', 'eyelashes']) assert.ok(r.m.some((x) => x.name.startsWith(n)), `no ${n}`);
    assert.ok(!r.m.some((x) => /Garment|clothes/.test(x.name))); for (const x of r.m) assert.deepEqual(x.bones, ['Neck', 'Head', 'LeftEye', 'RightEye']);
    assert.ok(r.high > 0.2 && r.high < 0.45, `head is ${r.high} m high`); assert.ok(r.same);
  } },
  { name: 'photo face: eyebrows are read from the photo and painted; bad data is ignored', query: 'cloth=pbd&body=gnm&who=male', async run(page) {
    const r = await page.evaluate(async () => {
      const { renderFace } = await import('/tools/gnm/renderface.js'), { readPhoto, fitFace, fitBrows } = await import('/src/face/photofit.js'), { loadGNMAssets } = await import('/src/body/gnmbody.js'), { goodBrows, lookAt, readBrows } = await import('/src/face/browline.js');
      const A = await loadGNMAssets(), G = lookAt(A), row = new Map(A.skin.list.map((v, i) => [v, i])), shape = (c, h, d) => Array.from({ length: 7 }, (_, i) => [c, h * (1 - i / 14), d]), mean = (b, k) => b.slice(1, 6).reduce((a, q) => a + q[k] / 5, 0);
      // the brows' height in the picture (mm), read at the true places of the skin
      const height = (photo, f) => { const px = new Float64Array(G.points.length * 2); G.points.forEach((p, i) => { const w = [1 - p[3] - p[4], p[3], p[4]]; for (let k = 0; k < 3; k++) for (let c = 0; c < 2; c++) px[i * 2 + c] += w[k] * f.screen[row.get(p[k]) * 3 + c]; }); return mean(readBrows(photo, G, px), 0) - (px[G.brow[0][3][26] * 2 + 1] + px[G.brow[1][3][26] * 2 + 1]) / 2 * 0.436; };
      const off = [], thick = [];
      for (let i = 0; i < 9; i++) {
        const h = [1.8, 3, 4.5][i % 3], view = { yaw: 0.2 * ((i % 4) / 1.5 - 1), fov: 14, dist: 1.6, size: 900 }, who = { sex: i % 2, skin: i / 9 }, f = await renderFace({ ...who, seed: 5e6 + i * 53, browShape: shape([-3, 0, 3][(i / 3) | 0], h, 1), ...view });
        const q = await readPhoto(f.canvas), fit = await fitFace(q), got = await fitBrows(q, fit), m = await renderFace({ ...who, gnm: { variety: 0, photo: fit.c }, browShape: got, shapes: fit.expression, ...view }); off.push(height({ ...q, canvas: m.canvas }, m) - height(q, f)); thick.push([h, mean(got, 1)]);
      }
      const m = (l) => l.reduce((a, b) => a + b, 0) / l.length;
      return { off: m(off), far: m(off.map(Math.abs)), thin: m(thick.filter((t) => t[0] < 2).map((t) => t[1])), wide: m(thick.filter((t) => t[0] > 4).map((t) => t[1])), bad: [goodBrows([[1, 2]]), goodBrows('x'), goodBrows(shape(NaN, 1, 1))], clamped: goodBrows(shape(99, 99, 9))[0] };
    });
    console.log("     brows", r.off.toFixed(2), r.far.toFixed(2), r.thin.toFixed(1), r.wide.toFixed(1)); assert.ok(Math.abs(r.off) < 0.8 && r.far < 1.3, `brows off by ${r.off} mm, ${r.far} mm on average`); assert.ok(r.wide - r.thin > 1, `thickness ${r.thin}, ${r.wide}`);
    assert.deepEqual(r.bad, [null, null, null]); assert.deepEqual(r.clamped, [10, 6, 1]);
  } },
];
