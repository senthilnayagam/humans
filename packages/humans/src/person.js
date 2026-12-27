import * as T from 'three';
import { characterSpec, number } from './spec.js';
import { model } from './model.js';
import { shared } from './resources.js';
import { Locomotion, solveLegIK } from './anim/locomotion.js';
import { POSES, poseDeltas, blendPose } from './anim/poses.js';
const V = T.Vector3;
export function point(value) {
  const p = value?.isVector3
    ? value.clone()
    : Array.isArray(value) && value.length === 3
      ? new V(...value)
      : null;
  if (!p || !p.toArray().every(Number.isFinite)) throw new TypeError('Expected [x,y,z] or Vector3');
  return p;
}
function expressions(ch) {
  const { geometry: g } = ch.body.mesh,
    pos = g.attributes.position,
    h = ch.P.headH;
  const smile = new Float32Array(pos.count * 3),
    blink = new Float32Array(smile.length);
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i)) / h,
      y = (pos.getY(i) - ch.P.chinY) / h,
      z = pos.getZ(i) / h;
    if (z < 0.26 || x > 0.26) continue;
    const fall = (a, b, rx, ry) => Math.exp(-(((x - a) / rx) ** 2 + ((y - b) / ry) ** 2));
    smile[i * 3 + 1] = h * 0.034 * fall(0.081, 0.186, 0.055, 0.07);
    blink[i * 3 + 1] = h * (0.505 - y) * fall(0.105, 0.505, 0.066, 0.049);
  }
  g.morphTargetsRelative = true;
  g.morphAttributes.position = [smile, blink].map((a, i) => {
    const attr = new T.BufferAttribute(a, 3);
    attr.name = i ? 'blink' : 'smile';
    return attr;
  });
  ch.body.mesh.updateMorphTargets();
}
export function limits(options = {}) {
  const l = { animationHz: 60, faces: true, cloth: true, physics: true, boneUpdates: Infinity, ...options };
  number(l.animationHz, 0, 240, 'animationHz');
  if (l.density !== undefined) number(l.density, 0, 100000, 'density');
  if (l.boneUpdates !== Infinity && (!Number.isInteger(l.boneUpdates) || l.boneUpdates < 0))
    throw new RangeError('boneUpdates');
  return l;
}
export async function createHuman(input = {}, pool = shared) {
  const s = characterSpec(input),
    budget = limits(input.limits);
  const ch = await model(s, pool);
  if (!ch.light && budget.faces) expressions(ch);
  return new Person(s, ch, budget);
}
class Person {
  constructor(spec, ch, budget) {
    this.spec = spec;
    this.object = ch.group;
    this.rig = ch.rig;
    this.limits = budget;
    this.runtime = ch;
    ch.deltas = new Map();
    ch.joints = new Map();
    this.motion = new Locomotion(ch.rig, ch.P, spec.seed % 10000);
    this.accessories = new Set();
    this.effects = new Set();
    this.route = [];
    this.state = 'idle';
    this.elapsed = 0;
    this.expression = 'neutral';
    this.animate(0);
  }
  followPath(points, { run = false } = {}) {
    if (this.disposed) return this;
    const route = points.map(point);
    this.stand();
    this.route = route;
    if (route.length) this.state = run ? 'run' : 'walk';
    this.motion.setState(this.state);
    return this;
  }
  walkTo(target) {
    return this.followPath([target]);
  }
  runTo(target) {
    return this.followPath([target], { run: true });
  }
  lookAt(target) {
    if (this.disposed) return this;
    this.target = target == null || target.isObject3D ? target : point(target);
    return this;
  }
  express(name) {
    if (this.disposed) return this;
    if (!['neutral', 'smile', 'blink'].includes(name)) throw new RangeError('expression');
    this.expression = name;
    return this;
  }
  sit(seat) {
    if (this.disposed) return this;
    if (seat && !seat.isObject3D && !seat.isMatrix4) throw new TypeError('seat needs Object3D or Matrix4');
    if (seat?.isObject3D) {
      for (let node = seat; node; node = node.parent)
        if (node === this.object) throw new Error('Seat cannot be a child of its passenger');
    }
    this.stand();
    const o = this.object;
    if (seat?.isObject3D) {
      this.anchor = seat;
      this.previous = o.parent;
      seat.add(o);
      o.position.set(0, 0, 0);
      o.quaternion.identity();
    } else if (seat) seat.decompose(o.position, o.quaternion, o.scale);
    this.state = 'sit';
    this.motion.speed = 0;
    this.animate(0);
    return this;
  }
  stand() {
    if (this.disposed) return this;
    const wasSeated = this.state === 'sit';
    if (this.anchor) {
      const o = this.object;
      if (this.previous) this.previous.attach(o);
      else {
        o.updateWorldMatrix(true, false);
        o.removeFromParent();
        o.matrixWorld.decompose(o.position, o.quaternion, o.scale);
      }
      this.anchor = this.previous = null;
    }
    this.route = [];
    this.state = 'idle';
    this.motion.setState('idle');
    if (wasSeated) this.animate(0);
    return this;
  }
  attach(bone, accessory) {
    const b = this.rig.bone(bone);
    if (!b || !accessory?.isObject3D) throw new TypeError('bone or accessory');
    b.add(accessory);
    this.accessories.add(accessory);
    return () => {
      this.accessories.delete(accessory);
      b.remove(accessory);
    };
  }
  move(dt, obstacles = []) {
    if (this.disposed || !this.route.length || this.runtime.ragdoll?.active) return;
    const pos = this.object.position;
    const speed = this.state === 'run' ? this.motion.runSpeed : this.motion.walkSpeed;
    let remaining = speed * dt;
    // Each iteration consumes a waypoint or ends this update, even on a detour.
    let reached = 0;
    for (const goal of this.route) {
      const d = goal.clone().sub(pos);
      const dist = d.length();
      if (dist > 0) {
        if (remaining <= 0) break;
        const step = Math.min(dist, remaining);
        this.steer(d.normalize(), obstacles);
        this.object.rotation.y = Math.atan2(d.x, d.z);
        pos.addScaledVector(d, step);
        remaining -= step;
        if (pos.distanceToSquared(goal) > 1e-20) break;
        pos.copy(goal);
      }
      reached++;
    }
    if (reached === this.route.length) this.stand();
    else if (reached) this.route.splice(0, reached);
  }
  steer(d, obstacles) {
    const pos = this.object.position;
    for (const { center, radius } of obstacles) {
      const rel = center.clone().sub(pos);
      rel.y = 0;
      const along = rel.dot(d),
        side = rel.x * d.z - rel.z * d.x,
        r = radius + 0.32;
      if (along > 0 && along < r + 1 && Math.abs(side) < r) {
        const turn = (side >= 0 ? -1 : 1) * Math.atan2(r - Math.abs(side), Math.max(0.01, along - r));
        d.applyAxisAngle(new V(0, 1, 0), turn);
      }
    }
    if (this.neighbours) {
      // Keep right when another pedestrian occupies the forward corridor.
      for (const other of this.neighbours) {
        const dx = other.x - pos.x,
          dz = other.z - pos.z;
        const ahead = dx * d.x + dz * d.z,
          side = dx * d.z - dz * d.x;
        if (ahead > 0 && ahead < 1.2 && Math.abs(side) < 0.62) {
          const angle = Math.atan2(0.67 - Math.abs(side), Math.max(0.05, ahead - 0.4));
          d.applyAxisAngle(new V(0, 1, 0), side < -0.03 ? angle : -angle);
          break;
        }
      }
    }
  }
  animate(dt) {
    const { motion, object: o, runtime: ch, rig } = this,
      { deltas, joints } = ch;
    o.updateWorldMatrix(true, false);
    if (ch.ragdoll?.active) {
      ch.ragdoll.readPose(deltas, joints, ch);
      rig.apply(deltas, ch.ragdoll.rootOffset);
      return;
    }
    const { pose, feet } = motion.update(dt);
    rig.worldDeltas(pose, deltas);
    if (this.state === 'sit') {
      const chair = POSES['sit on chair'];
      this.seated = poseDeltas(rig, chair, deltas, this.seated);
      blendPose(rig, deltas, this.seated, 'full', 1);
      pose.root.set(0, -ch.P.hipsBoneY * chair.root.drop, 0);
    } else {
      rig.jointPositions(deltas, pose.root, joints);
      for (const side of ['Left', 'Right']) {
        const f = feet[side];
        solveLegIK(rig, deltas, joints, side, f.pos, f.pitch, f.toeFlat, pose);
      }
    }
    rig.jointPositions(deltas, pose.root, joints);
    rig.apply(deltas, pose.root);
    if (this.target) {
      const v = this.target.isObject3D ? this.target.getWorldPosition(new V()) : this.target.clone();
      const head = rig.bone('Head');
      o.worldToLocal(v).sub(joints.get(head));
      const clamp = T.MathUtils.clamp;
      head.rotation.set(
        clamp(-Math.atan2(v.y, Math.hypot(v.x, v.z)), -0.6, 0.6),
        clamp(Math.atan2(v.x, v.z), -1.25, 1.25),
        0,
        'YXZ',
      );
    }
    const weights = ch.body.mesh.morphTargetInfluences;
    if (weights && this.limits.faces) {
      weights[0] = +(this.expression === 'smile');
      weights[1] = this.expression === 'blink' ? 1 : Math.max(0, 1 - Math.abs((motion.time % 4) - 2) * 13);
      for (const side of ['Left', 'Right']) rig.bone(side + 'Eye').scale.y = 1 - 0.95 * weights[1];
    }
    for (const fx of this.effects) if (this.limits[fx.kind] !== false) fx.update(dt);
  }
  update(dt, camera, allow = true, obstacles) {
    if (this.disposed) return false;
    number(dt, 0, Infinity, 'deltaTime');
    this.move(dt, obstacles);
    if (!this.limits.animationHz || !this.limits.boneUpdates) return false;
    this.elapsed += dt;
    const distance = camera
      ? camera.getWorldPosition(new V()).distanceTo(this.object.getWorldPosition(new V()))
      : 0;
    const hz = Math.min(this.limits.animationHz, distance > 35 ? 5 : distance > 15 ? 12 : 60);
    if (!allow || this.elapsed + 1e-9 < 1 / hz) return false;
    this.animate(this.elapsed);
    this.elapsed = 0;
    return true;
  }
  toJSON() {
    const { position, quaternion } = this.object;
    return {
      version: 1,
      elapsed: this.elapsed,
      scale: this.object.scale.toArray(),
      spec: this.spec,
      state: this.state,
      position: position.toArray(),
      quaternion: quaternion.toArray(),
      route: this.route.map((v) => v.toArray()),
      target: this.target?.toArray?.(),
      expression: this.expression,
      phase: this.motion.phase,
      time: this.motion.time,
      speed: this.motion.speed,
    };
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.route.length = 0;
    this.neighbours = null;
    this.state = 'idle';
    this.onDispose?.();
    this.onDispose = null;
    for (const fx of this.effects) fx.dispose();
    for (const accessory of this.accessories)
      if (this.rig.bones.includes(accessory.parent)) accessory.removeFromParent();
    this.accessories.clear();
    this.object.removeFromParent();
    this.runtime.free();
    this.target = this.anchor = this.previous = null;
  }
}
export async function restoreHuman(data, { seat, limits } = {}) {
  if (data.version !== 1 || !['walk', 'run', 'idle', 'sit'].includes(data.state))
    throw new RangeError('snapshot');
  const p = await createHuman({ ...data.spec, limits });
  try {
    p.object.position.copy(point(data.position));
    p.object.scale.copy(point(data.scale ?? [1, 1, 1]));
    p.elapsed = number(data.elapsed ?? 0, 0, Number.MAX_VALUE, 'elapsed');
    if (
      !Array.isArray(data.quaternion) ||
      data.quaternion.length !== 4 ||
      !data.quaternion.every(Number.isFinite)
    )
      throw new TypeError('quaternion');
    p.object.quaternion.fromArray(data.quaternion).normalize();
    if (data.state === 'sit') p.sit(seat);
    else p.followPath(data.route, { run: data.state === 'run' });
    for (const k of ['phase', 'time', 'speed']) p.motion[k] = number(data[k], 0, Number.MAX_VALUE, k);
    p.express(data.expression).lookAt(data.target);
    p.animate(0);
    return p;
  } catch (e) {
    p.dispose();
    throw e;
  }
}
