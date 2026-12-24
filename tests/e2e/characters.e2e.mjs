// What tools/characters.mjs relies on: looks are checked, clothes on a GNM body stay outside the skin
// and take the colour asked for, and a sheet can be drawn from an exported file. No picture needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const query = '&body=gnm&who=female', PAGE = '/tools/characters/page.js';

export const tests = [
  { name: 'characters: mistakes in a look are reported', query, async run(page) {
    const r = await page.evaluate(async (P) => { const { checkLook } = await import(P); return { good: await checkLook({ body: 'male', hair: 'side', wear: ['shoes01'], colors: { shoes: '#203040' }, beard: { chin: 0.5 } }), bad: await checkLook({ body: 'x', hair: 'mullet', age: 12, wear: ['nothing'], colors: { top: 'red' }, haircolour: '#000000' }) }; }, PAGE);
    assert.deepEqual(r.good, []); assert.equal(r.bad.length, 6, r.bad.join('; '));
  } },
  { name: 'characters: clothes clear the skin and take their colour', query, async run(page) {
    const r = await page.evaluate(async () => {
      const c = __app.chars[0]; c.dressUp({ ...c.outfit, top: 'none', bottom: 'none', shoes: 'barefoot', wear: ['toigo_shift_dress', 'toigo_ballet_flats'], tints: {}, dyes: { dress: '#8c1f2c' } }); await c.dressed;
      const m = c.body.proxies['clothes-dress'], A = m.geometry.attributes.position, { P, N } = c.body.weld; let inside = 0;
      for (let i = 0; i < A.count; i += 3) { let b = 1e9, h = 0; for (let j = 0; j < P.length; j += 3) { const x = A.getX(i) - P[j], y = A.getY(i) - P[j + 1], z = A.getZ(i) - P[j + 2], d = x * x + y * y + z * z; if (d < b) { b = d; h = x * N[j] + y * N[j + 1] + z * N[j + 2]; } } if (h < 0) inside++; }
      const k = m.material.map.image, d = k.getContext('2d').getImageData(0, 0, k.width, k.height).data, s = [0, 0, 0], uv = m.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) { const x = Math.min(k.width - 1, uv.getX(i) * k.width | 0), v = m.material.map.flipY ? 1 - uv.getY(i) : uv.getY(i), y = Math.min(k.height - 1, v * k.height | 0); for (let q = 0; q < 3; q++) s[q] += d[(y * k.width + x) * 4 + q] / uv.count; }
      return { inside: inside / (A.count / 3), color: s };
    });
    assert.ok(r.inside < 0.01, `${(r.inside * 100).toFixed(1)}% of the dress is inside the body`); [0x8c, 0x1f, 0x2c].forEach((v, i) => assert.ok(Math.abs(r.color[i] - v) < 12, `colour ${r.color}`));
  } },
  { name: 'characters: a sheet is drawn from the exported file, and expressions show in it', query, async run(page) {
    const r = await page.evaluate(async (P) => {
      const M = await import(P), c = __app.chars[0]; await c.dressed; for (let t = 0; t < 100; t++) { let n = 0; c.group.traverse((o) => { const i = o.material?.map?.image; if (o.material?.map && (!i || i.complete === false)) n++; }); if (!n) break; await new Promise((f) => setTimeout(f, 50)); }
      const b = await M.exportFile('body', 'compact'), info = await M.open('data:model/gltf-binary;base64,' + b), a = await M.drawSheet('expressions', 'Test', ['neutral'], {}), z = await M.drawSheet('expressions', 'Test', ['surprised'], {});
      return { ...info, differ: a !== z, size: a.length };
    }, PAGE);
    assert.equal(r.shapes, 52); assert.ok(r.differ && r.size > 20000);
  } },
  { name: 'characters: the viewer lists a folder, shows the model and serves nothing else', query, async run(page, { url }) {
    const top = fs.mkdtempSync(path.join(os.tmpdir(), 'characters-')), dir = path.join(top, 'out'), before = process.env.CHARACTERS_DIR;
    try {
      fs.mkdirSync(path.join(dir, 'asha'), { recursive: true }); fs.writeFileSync(path.join(top, 'secret.json'), '{}'); fs.symlinkSync(path.join(top, 'secret.json'), path.join(dir, 'asha', 'link.json'));
      fs.writeFileSync(path.join(dir, 'characters.json'), JSON.stringify({ asha: { id: 'asha', title: '<b>Asha</b>', files: ['asha.glb'], sheets: [], source: '../secret.json' } }));
      const b = await page.evaluate(async (P) => { const c = __app.chars[0]; await c.dressed; await new Promise((f) => setTimeout(f, 1500)); return (await import(P)).exportFile('body', 'compact'); }, PAGE);
      fs.writeFileSync(path.join(dir, 'asha', 'asha.glb'), Buffer.from(b, 'base64')); process.env.CHARACTERS_DIR = dir;
      const at = url.replace(/\/$/, '') + '/characters'; await page.goto(at); await page.waitForFunction(() => window.__viewer?.S.model, null, { timeout: 20000 });
      const r = await page.evaluate(async () => { const s = document.getElementById('expr'); s.value = 'laugh'; s.dispatchEvent(new Event('change')); await new Promise((f) => setTimeout(f, 1500)); const f = __viewer.S.faces.find((x) => /^Head/.test(x.mesh.name)); return { name: document.getElementById('name').textContent, jaw: f.mesh.morphTargetInfluences[f.names.indexOf('jawOpen')], height: __viewer.S.box.max.y }; });
      assert.equal(r.name, '<b>Asha</b>'); assert.ok(r.jaw > 0.3, `jaw ${r.jaw}`); assert.ok(r.height > 1.4 && r.height < 2.1);
      for (const p of ['file/0/..%2fsecret.json', 'file/0/asha/link.json', 'source/0/asha']) assert.ok([403, 404].includes((await fetch(`${at}/${p}`)).status), p);
    } finally { if (before === undefined) delete process.env.CHARACTERS_DIR; else process.env.CHARACTERS_DIR = before; fs.rmSync(top, { recursive: true, force: true }); }
  } },
  { name: 'characters: the likeness score is high for the same face and low for another', query, async run(page) {
    const r = await page.evaluate(async (P) => {
      const M = await import(P), { renderFace } = await import('/tools/gnm/renderface.js'), c = __app.chars[0]; await c.dressed;
      const user = c.params?.user ?? c.user, n = 100, face = (s) => Array.from({ length: n }, (_, i) => (i < 12 ? 1.6 * Math.sin(s * (i + 1) * 2.3) : 0)), base = { ...user, hair: undefined };
      const same = [], other = [];
      for (const k of [1, 2, 3, 4]) {
        const shot = await renderFace({ ...base, gnm: { ...user?.gnm, photo: face(k) }, yaw: 0.15, pitch: 0, fov: 14, dist: 1.6, size: 720 }), url = URL.createObjectURL(await new Promise((f) => shot.canvas.toBlob(f)));
        const score = async (photo) => (await M.compare(url, { ...base, gnm: { ...user?.gnm, photo } })).score; same.push(await score(face(k))); other.push(await score(face(k + 4)));
      }
      const mean = (v) => v.reduce((x, y) => x + y) / v.length;
      const p = Array.from({ length: 936 }, (_, i) => Math.sin(i * 7.1) * 100), q = p.map((_, i) => { const k = i >> 1, x = p[k * 2], y = p[k * 2 + 1]; return i % 2 ? 30 + 2 * (0.6 * y + 0.8 * x) : -9 + 2 * (0.6 * x - 0.8 * y); });
      return { same: mean(same), other: mean(other), all: [same, other].join(' | '), moved: M.apart(p, q) };
    }, PAGE);
    assert.ok(r.moved < 1e-6, `moving, turning and scaling a face must not count: ${r.moved}`);
    assert.ok(r.same >= 7, `same faces ${r.all}`); assert.ok(r.other <= 3, `other faces ${r.all}`);
  } },
];
