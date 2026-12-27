import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { World } from 'cannon-es';
import {
  createHuman,
  createCharacterSystem,
  createCrowd,
  characterSpec,
  restoreHuman,
} from '@muonium/humans';
import { enableCloth } from '@muonium/humans/cloth';
import { enableRagdoll } from '@muonium/humans/ragdoll';
import { useClips, serializeClips, parseClips } from '@muonium/humans/clips';
const spec = { quality: 'lightweight', seed: 42 };
test('seed, validation and route replay', async () => {
  assert.deepEqual(characterSpec(spec), characterSpec(spec));
  await assert.rejects(createHuman({ height: Infinity }));
  await assert.rejects(createCrowd({ count: 3, limits: { density: 2 } }));
  const a = await createHuman(spec);
  a.followPath(
    [
      [1, 0, 0],
      [1, 0, 4],
    ],
    { run: true },
  ).lookAt([1, 1, 9]);
  a.update(0.2);
  const b = await restoreHuman(JSON.parse(JSON.stringify(a)));
  for (let i = 0; i < 150; i++) {
    a.update(1 / 60);
    b.update(1 / 60);
  }
  assert.deepEqual(a.toJSON(), b.toJSON());
  assert.deepEqual(a.object.position.toArray(), [1, 0, 4]);
  assert.equal(a.state, 'idle');
  a.dispose();
  b.dispose();
});
test('seated under a moving and rotating parent, detached in world space', async () => {
  const scene = new T.Scene(),
    car = new T.Group(),
    seat = new T.Group(),
    target = new T.Group();
  const p = await createHuman(spec);
  scene.add(car, p.object, target);
  car.add(seat);
  seat.position.set(2, 0, 1);
  p.sit(seat).lookAt(target);
  car.position.set(5, 3, 8);
  car.rotation.y = 1.2;
  target.position.set(4, 1, 4);
  p.update(0.1);
  assert.ok(
    p.object.getWorldPosition(new T.Vector3()).distanceTo(seat.getWorldPosition(new T.Vector3())) < 1e-6,
  );
  const head = p.rig.bone('Head'),
    q = head.quaternion.clone();
  target.position.set(8, 4, 6);
  p.update(0.1);
  assert.ok(q.angleTo(head.quaternion) > 0.05);
  const before = p.object.matrixWorld.clone();
  p.stand();
  p.object.updateWorldMatrix(true, false);
  assert.equal(p.object.parent, scene);
  assert.ok(before.elements.every((x, i) => Math.abs(x - p.object.matrixWorld.elements[i]) < 1e-6));
  p.dispose();
});
test('pooled geometry, fair scheduling, disposal, reuse', async () => {
  const sys = createCharacterSystem({ limits: { boneUpdates: 1 } });
  const a = await sys.createHuman(spec),
    b = await sys.createHuman(spec);
  const g = a.runtime.body.mesh.geometry;
  let freed = 0;
  g.addEventListener('dispose', () => freed++);
  assert.equal(g, b.runtime.body.mesh.geometry);
  assert.notEqual(a.rig.bone('Head'), b.rig.bone('Head'));
  const start = a.motion.time;
  sys.update(0.1);
  sys.update(0.1);
  assert.ok(a.motion.time > start && b.motion.time > start);
  a.dispose();
  a.dispose();
  b.dispose();
  assert.equal(sys.size, 0);
  const c = await sys.createHuman(spec);
  assert.equal(g, c.runtime.body.mesh.geometry);
  assert.equal(freed, 0);
  sys.dispose();
  assert.equal(freed, 1);
  await assert.rejects(sys.createHuman(spec));
});
test('obstacle detour, group reactions, separation and cadence', async () => {
  const crowd = await createCrowd({
    count: 1,
    quality: 'lightweight',
    obstacles: [{ center: [0, 0, 2], radius: 0.5 }],
  });
  const [p] = crowd.people;
  p.walkTo([0, 0, 4]);
  for (let i = 0; i < 360; i++) {
    crowd.update(1 / 60);
    assert.ok(p.object.position.distanceTo(crowd.obstacles[0].center) > 0.76);
  }
  assert.equal(p.state, 'idle');
  crowd.react([0, 1, 1]);
  assert.equal(p.expression, 'smile');
  const camera = new T.PerspectiveCamera();
  camera.position.z = 55;
  assert.equal(crowd.update(0.05, camera), 0);
  crowd.dispose();
  const queue = await createCrowd({ count: 2, behaviour: 'queue' });
  queue.people[1].object.position.z = -0.1;
  queue.people[1].walkTo([0, 0, 3]);
  queue.update(0.02);
  assert.ok(queue.people[1].object.position.distanceTo(queue.people[0].object.position) >= 0.55);
  queue.dispose();
});
test('face, clips, accessory ownership, cloth and physics cleanup', async () => {
  const p = await createHuman();
  p.express('smile');
  p.update(0.05);
  assert.equal(p.runtime.body.mesh.morphTargetInfluences[0], 1);
  const prop = new T.Mesh();
  let disposed = false;
  prop.geometry.addEventListener('dispose', () => (disposed = true));
  p.attach('RightHand', prop);
  const clip = new T.AnimationClip('nod', 1, [
    new T.NumberKeyframeTrack('Head.rotation[x]', [0, 1], [0, 0.7]),
  ]);
  const player = useClips(p, parseClips(serializeClips([clip])));
  player.play('nod');
  p.update(0.5);
  assert.ok(Math.abs(p.rig.bone('Head').rotation.x - 0.35) < 0.001);
  player.dispose();
  const scene = new T.Scene(),
    world = new World({ gravity: new T.Vector3(0, -9, 0) });
  scene.add(p.object);
  const cloth = enableCloth(p, scene);
  for (let i = 0; i < 10; i++) p.update(1 / 60);
  assert.ok(cloth.mesh.geometry.attributes.position.array.every(Number.isFinite));
  const rag = enableRagdoll(p, world);
  rag.activate();
  assert.ok(world.constraints.length > 0);
  world.step(1 / 60);
  p.update(1 / 60);
  assert.ok(p.rig.bones.every((b) => b.quaternion.toArray().every(Number.isFinite)));
  p.dispose();
  assert.equal(disposed, false);
  assert.equal(scene.children.length, 0);
  assert.equal(world.bodies.length, 0);
  assert.equal(world.constraints.length, 0);
});
test('a shared update budget spans multiple crowds', async () => {
  const sys = createCharacterSystem({ limits: { boneUpdates: 2 } });
  const a = await sys.createCrowd({ count: 3 }),
    b = await sys.createCrowd({ count: 3 });
  const people = [...a.people, ...b.people],
    initial = people.map((p) => p.motion.time);
  for (let i = 0; i < 6; i++) assert.equal(sys.update(0.05), 2);
  people.forEach((p, i) => assert.ok(p.motion.time > initial[i]));
  sys.dispose();
});
test('walkers can pass a stationary person', async () => {
  const crowd = await createCrowd({ count: 2, behaviour: 'queue' });
  const [standing, walker] = crowd.people;
  walker.walkTo([0, 0, 2]);
  for (let i = 0; i < 300; i++) {
    crowd.update(1 / 60);
    assert.ok(walker.object.position.distanceTo(standing.object.position) > 0.54);
  }
  assert.equal(walker.state, 'idle');
  crowd.dispose();
});

test('walking and running spend the whole interval across corners and repeated points', async () => {
  for (const run of [false, true]) {
    const p = await createHuman({ ...spec, limits: { boneUpdates: 0 } });
    const speed = run ? p.motion.runSpeed : p.motion.walkSpeed;
    const path = [[0, 0, 0], [0.1, 0, 0], [0.1, 0, 0], [0.1, 0, 0.2], [1.1, 0, 0.2]];
    for (const ticks of [1, 7, 60]) {
      p.object.position.set(0, 0, 0);
      p.followPath(path, { run });
      for (let i = 0; i < ticks; i++) p.update(0.8 / speed / ticks);
      assert.ok(p.object.position.distanceTo(new T.Vector3(0.6, 0, 0.2)) < 1e-10, 'ticks ' + ticks);
      assert.equal(p.toJSON().route.length, 1);
      p.update(0.5 / speed);
      assert.equal(p.state, 'idle');
      assert.deepEqual(p.object.position.toArray(), path.at(-1));
    }
    p.dispose();
  }
});

test('disposing members retires their commands without moving other formation slots', async () => {
  const crowd = await createCrowd({ count: 4, behaviour: 'queue', spacing: 1, quality: 'lightweight' });
  const people = crowd.people;
  const [a, b, c, d] = people;
  crowd.goTo([0, 0, 10]);
  b.dispose();
  assert.deepEqual(people.map(p => p.spec.seed), [a, c, d].map(p => p.spec.seed));
  const retired = b.toJSON();
  assert.deepEqual(retired.route, []);
  b.runTo([1, 0, 0]).walkTo([2, 0, 0]).sit(new T.Group()).stand();
  crowd.goTo([2, 0, 5], true);
  crowd.react([0, 2, 4]);
  assert.deepEqual(b.toJSON(), retired);
  assert.deepEqual(c.toJSON().route, [[2, 0, 3]]);
  assert.equal(c.expression, 'smile');
  crowd.dispose();
  crowd.dispose();
  assert.equal(people.length, 0);
  crowd.goTo([3, 0, 3]);
  crowd.react([0, 0, 0], 'blink');
  for (const p of [a, b, c, d]) {
    assert.equal(p.object.parent, null);
    assert.equal(p.update(1), false);
    assert.deepEqual(p.toJSON().route, []);
    assert.notEqual(p.expression, 'blink');
  }
});
