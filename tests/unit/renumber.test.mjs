// Scene actor references after imported GLB characters are skipped on load (regression: when the
// skipped character was the last one, references to it were left in place).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renumberScene } from '../../src/factory/shotLogic.js';

// a scene where every character is an actor, looks at the next one, and has a camera on it
const sceneFor = (n) => ({
  duration: 4,
  actors: Array.from({ length: n }, (_, i) => ({ who: i, events: [{ t: 1, look: (i + 1) % n }, { t: 2, wave: true }] })),
  camera: Array.from({ length: n }, (_, i) => ({ t: i, from: [0, 2, 6], to: 'actor:' + i })).concat([{ t: 9, from: [0, 2, 6], to: [1, 1, 1] }]),
});
// as Shot.apply builds it: old index -> new index for kept characters
const renumFor = (n, skipped) => { const m = new Map(); for (let i = 0; i < n; i++) if (!skipped.includes(i)) m.set(i, m.size); return m; };

function check(n, skipped) {
  const renum = renumFor(n, skipped), out = renumberScene(sceneFor(n), renum, n), kept = renum.size;
  const valid = (i) => Number.isInteger(i) && i >= 0 && i < kept;
  // every remaining reference points at a rebuilt character
  for (const a of out.actors) { assert.ok(valid(a.who), `who ${a.who}`); for (const e of a.events) if ('look' in e) assert.ok(valid(e.look), `look ${e.look}`); }
  for (const c of out.camera) if (typeof c.to === 'string') assert.ok(valid(+c.to.slice(6)), `camera ${c.to}`);
  // actors of skipped characters are gone; the others keep their (renumbered) identity and gaze
  assert.equal(out.actors.length, kept);
  for (const [oldI, newI] of renum) {
    const a = out.actors.find((x) => x.who === newI); assert.ok(a, `actor ${oldI} kept as ${newI}`);
    const target = (oldI + 1) % n, look = a.events[0].look;
    if (renum.has(target)) assert.equal(look, renum.get(target)); else assert.equal(look, undefined);
    assert.ok(a.events[1].wave, 'other events untouched');
  }
  // cameras on skipped characters fall back to a fixed target, the others are renumbered
  for (let i = 0; i < n; i++) assert.deepEqual(out.camera[i].to, renum.has(i) ? 'actor:' + renum.get(i) : [0, 1, 0]);
  assert.deepEqual(out.camera[n].to, [1, 1, 1], 'fixed targets untouched');
  return out;
}

test('no characters skipped: scene unchanged', () => { const s = sceneFor(3); assert.equal(renumberScene(s, renumFor(3, []), 3), s); check(3, []); });
test('first character skipped', () => check(3, [0]));
test('middle character skipped', () => check(3, [1]));
test('last character skipped (the reported bug)', () => {
  const out = check(3, [2]);
  assert.deepEqual(out.actors.map((a) => a.who), [0, 1]);
  assert.equal(out.actors[1].events[0].look, undefined, 'look at the skipped character removed');
  assert.deepEqual(out.camera[2].to, [0, 1, 0]);
});
test('multiple consecutive characters skipped', () => { check(5, [1, 2]); check(5, [3, 4]); check(5, [0, 1, 2]); });
test('all characters skipped', () => { const out = check(3, [0, 1, 2]); assert.equal(out.actors.length, 0); });
test('named actors and missing fields are left alone', () => {
  const out = renumberScene({ actors: [{ who: 'Ravi', events: [{ look: [1, 2] }] }, { who: 2 }] }, renumFor(3, [2]), 3);
  assert.deepEqual(out.actors, [{ who: 'Ravi', events: [{ look: [1, 2] }] }]);
});
test('the original scene object is not modified', () => { const s = sceneFor(3), copy = JSON.stringify(s); renumberScene(s, renumFor(3, [1]), 3); assert.equal(JSON.stringify(s), copy); });
