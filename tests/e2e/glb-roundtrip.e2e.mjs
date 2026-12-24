// Export a character at every GLB size and load it back: same height, same bind pose for every
// mesh, and expression targets that move the face by the same amount.
import assert from 'node:assert/strict';

export const tests = [{
  name: 'GLB round trip: every export size comes back at the same height and shape',
  query: '&who=male,female',
  async run(page) {
    // hair and textures load after the page is ready, and the exporter needs the images
    await page.waitForLoadState('networkidle');
    await page.waitForFunction(() => {
      let ok = true;
      __app.chars[1].group.traverse((o) => { for (const m of [o.material || []].flat()) for (const t of Object.values(m)) if (t?.isTexture && !t.image) ok = false; });
      return ok;
    }, null, { timeout: 30000 });
    const r = await page.evaluate(async () => {
      const { exportGLB, loadGLB, GLB_SIZES } = await import('/src/io/glb.js');
      const out = {};
      for (const size of Object.keys(GLB_SIZES)) {
        const { body, H } = await loadGLB(await (await exportGLB(__app.chars[1], size)).arrayBuffer());
        const meshes = {};
        body.mesh.traverse((m) => {
          if (!m.isSkinnedMesh) return;
          const box = new THREE.Box3().setFromObject(m, true);
          let morph = 0;
          const v = new THREE.Vector3();
          for (const a of m.geometry.morphAttributes.position || []) for (let i = 0; i < a.count; i++) morph = Math.max(morph, v.fromBufferAttribute(a, i).length());
          meshes[m.name] = { box: [...box.min.toArray(), ...box.max.toArray()], morph };
        });
        out[size] = { H, meshes };
      }
      return out;
    });
    const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.002, `${what}: ${a} vs ${b}`); // metres
    assert.ok(r.full.H > 1.4 && r.full.H < 2, 'an adult height: ' + r.full.H);
    for (const size of ['compact', 'web']) {
      near(r[size].H, r.full.H, size + ' height');
      assert.deepEqual(Object.keys(r[size].meshes).sort(), Object.keys(r.full.meshes).sort());
      for (const [name, m] of Object.entries(r.full.meshes)) {
        m.box.forEach((x, i) => near(r[size].meshes[name].box[i], x, `${size} ${name} bounds[${i}]`));
        near(r[size].meshes[name].morph, m.morph, `${size} ${name} largest expression offset`);
      }
    }
  },
}];
