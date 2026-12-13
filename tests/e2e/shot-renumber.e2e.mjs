// Loading a shot whose last character is an imported GLB (skipped) cleans up every reference to it.
import assert from 'node:assert/strict';

export const tests = [{
  name: 'skipped last character: actor, gaze and camera references cleaned on load',
  async run(page) {
    const r = await page.evaluate(async () => {
      const cfg = __shot.export();
      cfg.characters = [cfg.characters[0], cfg.characters[1], { skipped: 'imported GLB', name: 'scan' }];
      cfg.crowd = null;
      cfg.scene = { duration: 3, actors: [{ who: 1, events: [{ t: 0, look: 2 }] }, { who: 2, events: [{ t: 0, wave: true }] }], camera: [{ t: 0, from: [0, 2, 6], to: 'actor:2' }, { t: 1, from: [0, 2, 6], to: 'actor:0' }] };
      cfg.camera.marks = [{ t: 0, pos: [0, 2, 6], target: [0, 1, 0], follow: 2 }];
      await __shot.apply(cfg);
      return { chars: __app.chars.length, scene: __factory.player.scene, follow: __shot.marks[0].follow };
    });
    assert.equal(r.chars, 2);
    assert.deepEqual(r.scene.actors, [{ who: 1, events: [{ t: 0 }] }]);
    assert.deepEqual(r.scene.camera.map((c) => c.to), [[0, 1, 0], 'actor:0']);
    assert.equal(r.follow, null);
  },
}];
