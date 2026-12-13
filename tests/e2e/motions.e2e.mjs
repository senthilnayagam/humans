// The motion library: every clip in the catalogue is loaded and plays; walk styles swap the walk;
// scene words map to clips.
import assert from 'node:assert/strict';

export const tests = [{
  name: 'motion library: every catalogued clip loads and plays, walk styles and scene words work',
  async run(page) {
    const r = await page.evaluate(async () => {
      const { MOTION_GROUPS, WALK_STYLES } = await import('/src/anim/motions.js');
      const { parseSceneOffline } = await import('/src/factory/scene.js');
      const c = __app.chars[0], clips = c.mocap.clips, missing = [], stuck = [];
      for (const [, list] of MOTION_GROUPS) for (const k of list) {
        if (!clips[k]) { missing.push(k); continue; }
        c.setAct(k, { fade: 10 }); await __advanceAsync(0.25);
        if (c.mocap.dance !== clips[k] || c.mocap.danceW < 0.5) stuck.push(k);
      }
      c.setAct(null);
      const walks = [];
      for (const k of WALK_STYLES) { if (!clips[k]) { missing.push(k); continue; } c.setWalkStyle(k); walks.push(c.mocap.walk === clips[k] && c.loco.walkSpeed > 0.3); }
      c.setWalkStyle(null);
      const sc = parseSceneOffline('Character 1 argues on the phone. Character 2 limps over and bows.', 2);
      const ev = sc.actors.flatMap((a) => a.events);
      return { missing, stuck, walks, normal: c.mocap.walk === c.mocap.walkDefault, acts: ev.filter((e) => e.act).map((e) => e.act), styles: ev.filter((e) => e.walkStyle).map((e) => e.walkStyle), dances: c.mocap.dances.length };
    });
    assert.deepEqual(r.missing, [], 'clips missing from the library');
    assert.deepEqual(r.stuck, [], 'clips that did not play');
    assert.ok(r.walks.length === 7 && r.walks.every(Boolean), 'walk styles');
    assert.ok(r.normal, 'normal walk restored');
    assert.deepEqual(r.acts, ['argue', 'bow']);
    assert.deepEqual(r.styles, ['walk_injured']);
    assert.equal(r.dances, 6);
  },
}];
