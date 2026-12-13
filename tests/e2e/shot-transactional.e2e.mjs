// A failed shot import leaves the stage exactly as it was (characters, crowd, camera marks,
// timeline, render settings).
import assert from 'node:assert/strict';

const snapshot = (page) => page.evaluate(() => ({
  chars: __app.chars.map((c) => c.user.preset + '@' + c.group.position.x.toFixed(2)),
  crowd: __factory.crowd.active ? __factory.crowd.kind + ':' + __factory.crowd.members.length : null,
  marks: JSON.stringify(__shot.marks), render: JSON.stringify(__shot.render), name: __shot.name,
  scene: JSON.stringify(__factory.player.scene ?? null),
}));
const setup = (page) => page.evaluate(async () => {
  await __factory.crowd.create('walk', { count: 3, seed: 3 });
  __cam(0, 2, 7, 0, 1, 0); __shot.addMark(0); __shot.addMark(2);
  __factory.player.load({ duration: 3, actors: [{ who: 0, events: [{ t: 1, wave: true }] }] });
});
const tryApply = (page, cfg) => page.evaluate(async (cfg) => { try { await __shot.apply(cfg); return 'loaded'; } catch (e) { return e.message; } }, cfg);
const valid = (page) => page.evaluate(() => __shot.export());

const badFiles = {
  'unrelated JSON': { hello: 'world' },
  'characters containing null': { version: 1, render: {}, camera: {}, characters: [null] },
  'invalid character object': { version: 1, render: {}, camera: {}, characters: [{ preset: 'male', position: ['a', 0] }] },
  'invalid camera mark': { version: 1, render: {}, camera: { marks: [{ t: 0, pos: [0, 1], target: [0, 0, 0] }] }, characters: [] },
  'invalid crowd configuration': { version: 1, render: {}, camera: {}, characters: [], crowd: { kind: 'zoo' } },
  'invalid event': { version: 1, render: {}, camera: {}, characters: [], events: [{ t: 1, crowd: 'dance' }] },
};

export const tests = [
  ...Object.entries(badFiles).map(([name, cfg]) => ({
    name: `import keeps the stage: ${name}`,
    async run(page) {
      await setup(page);
      const before = await snapshot(page);
      const msg = await tryApply(page, cfg);
      assert.match(msg, /nothing was changed/);
      assert.deepEqual(await snapshot(page), before);
    },
  })),
  {
    name: 'import keeps the stage: character construction fails part-way',
    async run(page) {
      await setup(page);
      const before = await snapshot(page);
      const inScene = () => page.evaluate(() => __app.scene.children.filter((o) => o.name === 'Character').length);
      const sceneBefore = await inScene();
      const cfg = await valid(page);
      cfg.crowd = { kind: 'park', count: 4, seed: 1 };
      const msg = await page.evaluate(async (cfg) => {
        const real = __shot.app.spawnChar; let n = 0;
        __shot.app.spawnChar = async (c, i) => { if (++n === 3) throw new Error('simulated build failure'); return real(c, i); };
        try { await __shot.apply(cfg); return 'loaded'; } catch (e) { return e.message; } finally { __shot.app.spawnChar = real; }
      }, cfg);
      assert.match(msg, /previous stage was kept/);
      assert.deepEqual(await snapshot(page), before);
      // the two characters that were built before the failure are gone again
      assert.equal(await inScene(), sceneBefore);
    },
  },
  {
    name: 'import keeps the stage: crowd construction fails',
    async run(page) {
      await setup(page);
      const before = await snapshot(page);
      const cfg = await valid(page);
      cfg.crowd = { kind: 'stadium', count: 4, seed: 1 };
      const msg = await page.evaluate(async (cfg) => {
        const c = __factory.crowd, real = c._make_stadium;
        c._make_stadium = async () => { throw new Error('simulated crowd failure'); };
        try { await __shot.apply(cfg); return 'loaded'; } catch (e) { return e.message; } finally { c._make_stadium = real; }
      }, cfg);
      assert.match(msg, /previous stage was kept/);
      assert.deepEqual(await snapshot(page), before);
    },
  },
  {
    name: 'a valid shot replaces the stage',
    async run(page) {
      await setup(page);
      const cfg = await valid(page);
      cfg.characters = cfg.characters.slice(0, 2); cfg.crowd = null; cfg.camera.marks = cfg.camera.marks.slice(0, 1); cfg.name = 'replaced';
      assert.equal(await tryApply(page, cfg), 'loaded');
      const s = await snapshot(page);
      assert.equal(s.chars.length, 2); assert.equal(s.crowd, null); assert.equal(JSON.parse(s.marks).length, 1); assert.equal(s.name, 'replaced');
    },
  },
];
