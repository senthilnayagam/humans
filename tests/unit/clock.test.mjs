// Timed crowd actions fire on the fixed 60 Hz simulation clock, identically for full and partial
// renders (regression: seeking past an action fired it at the seek destination instead of on time).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeClock, simulateTo, fireDue, dispatchCrowdAction, CROWD_ACTIONS, SIM_HZ } from '../../src/factory/shotLogic.js';

const EVENTS = [
  { t: 0, crowd: 'up' },        // at time zero: before the first step
  { t: 0.5, crowd: 'goal' },    // exactly on a step boundary (k = 30)
  { t: 0.51, crowd: 'down' },   // between boundaries: on the next one (k = 31)
  { t: 1.0, crowd: 'halt' },    // two actions at the same time, kept in file order
  { t: 1.0, crowd: 'fwd' },
  { t: 1.2, crowd: 'go' },      // before the seek destination
  { t: 1.35, crowd: 'goal' },   // also before it
  { t: 1.9, crowd: 'up' },      // after it
  { t: 0.1 + 0.2, crowd: 'down' }, // 0.30000000000000004: float noise must not delay it a step
];

// a stand-in world: counts steps and logs which step each action fired on
function world() {
  const log = [];
  let steps = 0;
  return { log, get steps() { return steps; }, advance: async (h) => { assert.ok(Math.abs(h - 1 / SIM_HZ) < 1e-12); steps++; }, fire: (e, k) => log.push(`${e.crowd}@${k}`) };
}
async function render(fps, from, to, events = EVENTS) {
  // exactly what tools/render.mjs does: snap to whole frames, seek, then one frame at a time
  const first = Math.round(from * fps), last = Math.round(to * fps);
  const w = world(), clock = makeClock(events), frames = [];
  if (first > 0) await simulateTo(clock, first / fps, w);
  for (let i = 0; i < last - first; i++) { const t = (first + i) / fps; await simulateTo(clock, t, w); frames.push({ frame: first + i, k: clock.k, fired: w.log.length }); }
  return { log: w.log, frames, steps: w.steps };
}

for (const fps of [24, 25, 30, 50, 60]) {
  test(`${fps} fps: partial render fires every action on the same step as a full render`, async () => {
    const full = await render(fps, 0, 2);
    for (const from of [1.5, 0.5, 1.37]) { const part = await render(fps, from, 2); check(full, part); }
  });
}
function check(full, part) {
  // same firing order and steps
  assert.deepEqual(part.log, full.log.filter((x) => +x.split('@')[1] <= part.frames.at(-1).k));
  // and the same world state (step count, actions fired so far) at every frame both produce
  assert.ok(part.frames.length > 0);
  for (const f of part.frames) assert.deepEqual(f, full.frames[f.frame]);
}

test('actions fire on the right steps', async () => {
  const w = world(), clock = makeClock(EVENTS);
  await simulateTo(clock, 2, w);
  assert.deepEqual(w.log, ['up@0', 'down@18', 'goal@30', 'down@31', 'halt@60', 'fwd@60', 'go@72', 'goal@81', 'up@114']);
  assert.equal(w.steps, 120);
});
test('time zero fires before any simulation', async () => {
  const w = world(), clock = makeClock([{ t: 0, crowd: 'goal' }]);
  await simulateTo(clock, 0, w);
  assert.deepEqual(w.log, ['goal@0']); assert.equal(w.steps, 0);
});
test('seeking past several actions fires each once, on time, in order', async () => {
  const w = world(), clock = makeClock(EVENTS);
  await simulateTo(clock, 1.5, w);
  await simulateTo(clock, 1.5, w); // asking again changes nothing
  assert.deepEqual(w.log, ['up@0', 'down@18', 'goal@30', 'down@31', 'halt@60', 'fwd@60', 'go@72', 'goal@81']);
  assert.equal(w.steps, 90);
});
test('the clock never runs past the requested time', async () => {
  for (const t of [0.004, 1 / 60 - 1e-9, 1 / 24, 1.999]) { const w = world(), c = makeClock(); await simulateTo(c, t, w); assert.ok(c.k / SIM_HZ <= t + 1e-9); assert.ok((c.k + 1) / SIM_HZ > t); }
});
test('events out of order in the file still fire chronologically', async () => {
  const w = world(), clock = makeClock([{ t: 1, crowd: 'go' }, { t: 0.5, crowd: 'halt' }]);
  await simulateTo(clock, 1, w);
  assert.deepEqual(w.log, ['halt@30', 'go@60']);
});
test('fireDue fires nothing early', () => { const c = makeClock([{ t: 0.02, crowd: 'go' }]), log = []; fireDue(c, (e) => log.push(e)); assert.equal(log.length, 0); });
test('every crowd action maps to the crowd', () => {
  const calls = [], crowd = { goal: () => calls.push('goal'), stand: (v) => calls.push('stand ' + v), go: () => calls.push('go'), halt: (v) => calls.push('halt ' + v) };
  for (const a of CROWD_ACTIONS) dispatchCrowdAction(crowd, a);
  assert.deepEqual(calls, ['goal', 'stand true', 'stand false', 'go', 'halt true', 'halt false']);
  assert.throws(() => dispatchCrowdAction(crowd, 'dance'));
});
