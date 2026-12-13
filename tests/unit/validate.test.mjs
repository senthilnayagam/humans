// Shot files are checked completely before the stage is touched (regression: a malformed file
// used to clear the existing characters and then throw).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateShot } from '../../src/factory/shotLogic.js';

const kinds = ['walk', 'crossing', 'march', 'school', 'park', 'stadium'];
const ok = () => ({
  version: 1, name: 'shot01', render: { width: 1920, height: 1080, fps: 30, duration: 8, preroll: 1, quality: 'fine' },
  stage: { layout: 'stroll', anim: 'mocap' },
  characters: [{ preset: 'male', user: { preset: 'male', age: 30 }, outfit: { top: 'tee' }, position: [1, 2], heading: 90, path: { type: 'still' }, state: 'walk', expression: 'smile', talk: 0 }, { skipped: 'imported GLB' }],
  crowd: { kind: 'stadium', count: 42, mix: 'mixed', seed: 7, uniform: null },
  scene: { duration: 4, actors: [{ who: 0, events: [{ t: 1, wave: true }] }], camera: [{ t: 0, from: [0, 2, 6], to: 'actor:0' }] },
  camera: { fov: 40, view: { pos: [0, 2, 6], target: [0, 1, 0], fov: 40 }, marks: [{ t: 0, name: 'a', pos: [0, 2, 6], target: [0, 1, 0], fov: 40, move: 'ease', follow: null }, { t: 2, pos: [1, 2, 6], target: [0, 1, 0], move: 'cut', follow: 0 }] },
  events: [{ t: 4.5, crowd: 'goal' }],
});
const errs = (cfg) => validateShot(cfg, { crowdKinds: kinds });
const rejects = (mut, re) => { const c = ok(); mut(c); const e = errs(c); assert.ok(e.length > 0, 'should be rejected'); if (re) assert.match(e.join('\n'), re); };

test('a complete, valid shot passes', () => assert.deepEqual(errs(ok()), []));
test('shots written by earlier versions still pass', () => {
  for (const f of ['stadium_goal.json', 'test_shot.json']) {
    const p = new URL('../fixtures/' + f, import.meta.url);
    assert.deepEqual(errs(JSON.parse(fs.readFileSync(p, 'utf8'))), [], f);
  }
  const old = ok(); delete old.camera.view; delete old.stage; delete old.events; delete old.scene; old.crowd = null; // patch-11 era
  assert.deepEqual(errs(old), []);
});
test('unrelated JSON is rejected', () => {
  for (const x of [null, 42, 'shot', [], {}, { hello: 1 }, { version: 'one' }, { version: 0 }]) assert.ok(errs(x).length, JSON.stringify(x));
  assert.match(errs({ version: 2, render: {}, camera: {} }).join(), /newer/);
});
test('characters containing null', () => rejects((c) => { c.characters = [null]; }, /characters\[0\]/));
test('invalid character objects', () => {
  rejects((c) => { c.characters = [42]; }, /characters\[0\]/);
  rejects((c) => { c.characters = [[]]; }, /characters\[0\]/);
  rejects((c) => { c.characters = [{}]; }, /preset/);
  rejects((c) => { c.characters[0].position = [1]; }, /position/);
  rejects((c) => { c.characters[0].position = [1, NaN]; }, /position/);
  rejects((c) => { c.characters[0].heading = 'north'; }, /heading/);
  rejects((c) => { c.characters[0].user = 'bob'; }, /user/);
  rejects((c) => { c.characters[0].path = { radius: 2 }; }, /path/);
  rejects((c) => { c.characters = 'everyone'; }, /characters/);
});
test('invalid camera marks', () => {
  rejects((c) => { c.camera = null; }, /camera/);
  rejects((c) => { c.camera.marks = {}; }, /marks/);
  rejects((c) => { c.camera.marks = [null]; }, /marks\[0\]/);
  rejects((c) => { c.camera.marks[0].t = -1; }, /\.t/);
  rejects((c) => { c.camera.marks[0].pos = [0, 1]; }, /pos/);
  rejects((c) => { c.camera.marks[0].target = [0, 'up', 0]; }, /target/);
  rejects((c) => { c.camera.marks[0].fov = 0; }, /fov/);
  rejects((c) => { c.camera.marks[0].move = 'swoosh'; }, /move/);
  rejects((c) => { c.camera.marks[0].follow = -1; }, /follow/);
  rejects((c) => { c.camera.view = { pos: [0, 0] }; }, /view/);
});
test('invalid render settings, events and timeline', () => {
  rejects((c) => { c.render = null; }, /render/);
  rejects((c) => { c.render.width = 0; }, /width/);
  rejects((c) => { c.render.fps = Infinity; }, /fps/);
  rejects((c) => { c.render.duration = -3; }, /duration/);
  rejects((c) => { c.events = [{ t: 1, crowd: 'dance' }]; }, /events\[0\]\.crowd/);
  rejects((c) => { c.events = [{ crowd: 'goal' }]; }, /events\[0\]\.t/);
  rejects((c) => { c.scene = { actors: 'all' }; }, /scene\.actors/);
});
test('invalid crowd configuration', () => {
  rejects((c) => { c.crowd = { kind: 'zoo' }; }, /crowd\.kind/);
  rejects((c) => { c.crowd = 'stadium'; }, /crowd/);
  rejects((c) => { c.crowd.count = 0; }, /count/);
  rejects((c) => { c.crowd.count = 2.5; }, /count/);
  rejects((c) => { c.crowd.seed = 'x'; }, /seed/);
});
