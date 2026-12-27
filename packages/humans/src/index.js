import { Group, Vector3 } from 'three';
import { Pool } from './resources.js';
import { characterSpec, number } from './spec.js';
import { createHuman, limits, point } from './person.js';
export { createHuman, restoreHuman } from './person.js';
export { characterSpec, qualityLevels } from './spec.js';

function scheduler(members, budget) {
  let cursor = 0;
  return (dt, camera, obstacles, cap = budget.boneUpdates) => {
    let updated = 0;
    const n = members.length,
      start = cursor;
    for (let j = 0; j < n; j++) {
      const i = (start + j) % n;
      const m = members[i];
      const left = Math.max(0, Math.min(cap, budget.boneUpdates) - updated);
      const count = m.people ? m.update(dt, camera, left) : Number(m.update(dt, camera, left > 0, obstacles));
      if (count) {
        updated += count;
        cursor = (i + 1) % n;
      }
    }
    return updated;
  };
}
export function createCharacterSystem(options = {}) {
  const members = new Set(),
    pool = new Pool(number(options.poolSize ?? 16, 0, 1024, 'poolSize'));
  const budget = limits(options.limits),
    tick = schedulerProxy();
  let closed = false;
  function schedulerProxy() {
    const list = [],
      run = scheduler(list, budget);
    return (dt, camera) => {
      list.length = 0;
      for (const m of members) list.push(m);
      try {
        return run(dt, camera);
      } finally {
        list.length = 0;
      }
    };
  }
  async function add(factory, input) {
    if (closed) throw Error('system disposed');
    const entity = await factory({ ...input, limits: { ...budget, ...input?.limits } }, pool);
    if (closed) {
      entity.dispose();
      pool.trim();
      throw Error('system disposed');
    }
    members.add(entity);
    entity.onDispose = () => members.delete(entity);
    return entity;
  }
  return {
    createHuman: (input) => add(createHuman, input),
    createCrowd: (input) => add(createCrowd, input),
    update: tick,
    get size() {
      return members.size;
    },
    get cached() {
      return pool.entries.size;
    },
    dispose() {
      closed = true;
      for (const m of members) m.dispose();
      pool.trim();
    },
  };
}
const behaviours = ['waiting', 'queue', 'walking', 'group', 'seated', 'entering', 'leaving'];
export async function createCrowd(options = {}, pool) {
  const {
    count = 50,
    seed = 123,
    quality = 'adaptive',
    behaviour = 'waiting',
    seats = [],
    spacing = 1.15,
  } = options;
  const budget = limits(options.limits);
  number(seed, 0, 4294967295, 'seed');
  number(spacing, 0.6, 100, 'spacing');
  if (!Number.isInteger(seed)) throw new RangeError('seed');
  if (!Number.isInteger(count) || count < 0 || count > (budget.density ?? 10000))
    throw new RangeError('count exceeds density limit');
  if (!behaviours.includes(behaviour)) throw new RangeError('behaviour');
  const object = new Group(),
    people = [],
    slots = new WeakMap(),
    columns = Math.ceil(Math.sqrt(count));
  const obstacles = (options.obstacles ?? []).map((o) => ({
    center: point(o.center),
    radius: number(o.radius, 0, 1e4, 'radius'),
  }));
  const tick = scheduler(people, budget);
  const crowd = {
    object,
    people,
    obstacles,
    update(dt, camera, cap = Infinity) {
      if (this.disposed) return 0;
      findNeighbours(people, object);
      const updates = tick(dt, camera, obstacles, cap);
      separate(people, object, obstacles);
      return updates;
    },
    react(target, expression = 'smile') {
      if (this.disposed) return;
      for (const p of people) p.lookAt(target).express(expression);
    },
    goTo(destination, run = false) {
      if (this.disposed) return;
      const start = point(destination);
      for (const p of people) p.followPath([start.clone().add(slots.get(p))], { run });
    },
    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      for (const p of people.splice(0)) p.dispose();
      object.removeFromParent();
      this.onDispose?.();
    },
  };
  function slot(i) {
    if (behaviour === 'queue') return new Vector3(0, 0, -i * spacing);
    return new Vector3(
      (i % columns) - (columns - 1) / 2,
      0,
      Math.floor(i / columns) - (Math.ceil(count / columns) - 1) / 2,
    ).multiplyScalar(spacing);
  }
  try {
    for (let i = 0; i < count; i++) {
      const tier = quality === 'adaptive' ? (i < 32 ? 'lightweight' : 'distant') : quality;
      const spec = characterSpec({ ...options.character, seed: (seed + (i % 12)) >>> 0, quality: tier });
      const p = await createHuman({ ...spec, seed: (seed + i) >>> 0, limits: budget }, pool);
      // Offset stride cycles so a platform does not move in lockstep.
      p.motion.phase = (p.spec.seed * 0.618033988749895) % 1;
      slots.set(p, slot(i));
      p.onDispose = () => {
        if (crowd.disposed) return;
        const index = people.indexOf(p);
        if (index !== -1) people.splice(index, 1);
      };
      people.push(p);
      object.add(p.object);
      p.object.position.copy(slots.get(p));
      if (behaviour === 'group') p.object.rotation.y = Math.atan2(-p.object.position.x, -p.object.position.z);
      if (behaviour === 'seated') p.sit(seats[i]);
      if (behaviour === 'walking') p.walkTo(slot(i).add(new Vector3(0, 0, 20)));
    }
    if (['entering', 'leaving'].includes(behaviour))
      crowd.goTo(options.destination ?? [0, 0, behaviour === 'entering' ? 10 : -10]);
    if (options.target) crowd.react(options.target, 'neutral');
    return crowd;
  } catch (e) {
    crowd.dispose();
    throw e;
  }
}

function findNeighbours(people, parent) {
  const cells = new Map();
  for (const p of people) {
    p.neighbours = null;
    if (p.disposed || p.object.parent !== parent) continue;
    const pos = p.object.position,
      key = Math.floor(pos.x / 1.5) + ',' + Math.floor(pos.z / 1.5);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(pos);
  }
  for (const p of people) {
    if (!p.route.length || p.disposed || p.object.parent !== parent) continue;
    const pos = p.object.position,
      x = Math.floor(pos.x / 1.5),
      z = Math.floor(pos.z / 1.5);
    p.neighbours = [];
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = z - 1; j <= z + 1; j++) {
        const list = cells.get(i + ',' + j);
        if (list) for (const other of list) if (other !== pos) p.neighbours.push(other);
      }
  }
}
// A one-metre spatial hash bounds neighbourhood work on a sparse platform.
function separate(people, parent, obstacles) {
  const cells = new Map();
  for (const p of people) {
    if (p.disposed || p.object.parent !== parent) continue;
    const a = p.object.position,
      moving = !!p.route.length;
    if (moving) for (const { center, radius } of obstacles) push(a, center, radius + 0.27, 1, 0);
    const x = Math.floor(a.x),
      z = Math.floor(a.z);
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = z - 1; j <= z + 1; j++) {
        const others = cells.get(i + ',' + j);
        if (!others) continue;
        for (const q of others) {
          const moves = !!q.route.length;
          if (moving || moves) push(a, q.object.position, 0.56, +moving, +moves);
        }
      }
    const key = x + ',' + z;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(p);
  }
}
function push(a, b, min, ma, mb) {
  let dx = a.x - b.x,
    dz = a.z - b.z;
  const d = Math.hypot(dx, dz);
  if (d >= min) return;
  if (!d) dx = 1;
  const k = (min - d) / (d || 1) / (ma + mb);
  a.x += dx * k * ma;
  a.z += dz * k * ma;
  if (mb) {
    b.x -= dx * k * mb;
    b.z -= dz * k * mb;
  }
}
