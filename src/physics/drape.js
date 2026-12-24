// Cloth on three-drape (https://github.com/serdarozturk/three-drape, Apache-2.0), a WebGPU port
// of the Neural Deformable Optimizer (NeDO, https://github.com/zhojyu/nedo). See
// src/vendor/three-drape/VENDORED.md and NOTICE.
//
// One DrapeWorld per scene owns the solver and every collider: the ground, the blocks, up to
// seven thrown balls and one coarse, invisible copy of each character's body skinned to its
// skeleton. A DrapeGarment is a skirt, a dress skirt or a long-hair sheet; it has the same
// interface as the position-based `Cloth` (mesh, step, reset, dispose), which remains the
// fallback where the browser has no WebGPU.
import * as THREE from 'three';
import { Drape, loadWeights } from '../vendor/three-drape/index.ts';
import { skinPoint, nearestWeights, rigidWeights } from './cloth.js';
import { makeFabricMaterial } from '../clothes/fabric.js';

const BALL_SLOTS = 7; // three-drape takes up to 8 sphere/plane colliders; one is the ground
const PARKED = new THREE.Vector3(0, -50, 0);
// the settings three-drape's own dress demo runs with
const PARAMS = { dt: 1 / 180, iterations: 5, damping: 0.9, velocitySmoothing: 0.045, windDrag: 1, selfContact: false, triangleContact: true };

// One solver world per character (a three-drape `Drape` that holds only that character's body,
// the ground, the blocks and nearby balls), all on one GPU device with one copy of the weights.
// With a single shared world every body collided with every garment, and a passer-by's arm in a
// wide skirt tore it.
export class DrapeWorld {
  // Resolves to null where WebGPU is not available (the caller keeps position-based cloth).
  static async create(pw, { weights = `${import.meta.env.BASE_URL}nedo-48.bin` } = {}) {
    const gpu = globalThis.navigator?.gpu;
    if (!gpu) return null;
    try {
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) throw new Error('no WebGPU adapter');
      const features = adapter.features.has('shader-f16') ? ['shader-f16'] : [];
      const device = await adapter.requestDevice({ requiredFeatures: features });
      const parsed = await loadWeights(weights);
      return new DrapeWorld(pw, device, parsed);
    } catch (err) {
      console.warn('three-drape unavailable, using position-based cloth:', err);
      return null;
    }
  }

  constructor(pw, device, weights) {
    this.pw = pw; this.device = device; this.weights = weights;
    this.precision = device.features.has('shader-f16') ? 'float16' : 'float32';
    this.margin = 0.006; // with triangle contact (see three-drape's README)
    this.sims = new Map();     // character -> { drape, slots, shown, raw, pending }
    this.colliders = new Map(); // character -> collider mesh (set before the sim exists)
    this.garments = new Set();
    this.wind = new THREE.Vector3();
    this.pending = Promise.resolve();
  }

  // A character's body as a collider: its coarse proxy (procedural) or its own skinned mesh (GLB).
  addCharacter(ch, colliderMesh) {
    this.removeCharacter(ch);
    this.colliders.set(ch, colliderMesh);
  }
  removeCharacter(ch) {
    this.colliders.delete(ch);
    const sim = this.sims.get(ch);
    if (sim) { this.sims.delete(ch); sim.dead = true; sim.ready.then((s) => s && s.drape.dispose()); }
  }

  // The character's own solver world, made on first use.
  simFor(ch) {
    let sim = this.sims.get(ch);
    if (sim) return sim.ready;
    sim = { shown: null, raw: null, pending: Promise.resolve(), dead: false };
    sim.ready = Drape.create({ weights: this.weights, device: this.device, params: PARAMS }).then((drape) => {
      if (sim.dead) { drape.dispose(); return null; }
      sim.drape = drape;
      drape.addPlane(new THREE.Vector3(0, 1, 0), 0);
      for (const b of this.pw.boxes) drape.addMesh(b.mesh, { margin: this.margin });
      const body = this.colliders.get(ch);
      if (body) drape.addMesh(body, { margin: this.margin });
      sim.slots = Array.from({ length: BALL_SLOTS }, () => ({ sphere: drape.addSphere(PARKED, 0.01), ball: null }));
      return sim;
    });
    this.sims.set(ch, sim);
    return sim.ready;
  }

  // Characters were moved by hand (layout, recovery): take their bodies as standing there.
  placed() { for (const sim of this.sims.values()) sim.drape?.placeColliders(); }

  _assignBalls(sim, center) {
    const scored = this.pw.balls.map((b) => ({ b, d: center.distanceToSquared(b.mesh.position) }))
      .filter((s) => s.d < 9).sort((a, b) => a.d - b.d).slice(0, BALL_SLOTS).map((s) => s.b);
    for (const s of sim.slots) if (s.ball && !scored.includes(s.ball)) s.ball = null;
    for (const b of scored) {
      if (sim.slots.some((s) => s.ball === b)) continue;
      const free = sim.slots.find((s) => !s.ball);
      free.ball = b;
      free.sphere.center.copy(b.mesh.position);
      free.sphere.previous.copy(b.mesh.position); // arrive in place, not swept up from the parking spot
    }
    for (const s of sim.slots) {
      if (s.ball) { s.sphere.center.copy(s.ball.mesh.position); s.sphere.radius = s.ball.r + 0.004; }
      else { s.sphere.center.copy(PARKED); s.sphere.previous.copy(PARKED); }
    }
  }

  // Once per rendered frame, after the characters were posed. Each character is snapshotted when
  // its cloth step really starts, so it can be drawn in the pose that step was solved against.
  step(dt) {
    const waits = [];
    for (const [ch, sim] of this.sims) {
      if (!sim.drape || !sim.drape.cloths.length) { sim.shown = null; continue; }
      const mine = [...this.garments].filter((g) => g.ch === ch && g.cloth);
      ch.group.updateMatrixWorld(true); // pins are skinned from the bones' world matrices
      for (const g of mine) g.updatePins();
      this._assignBalls(sim, ch.group.position);
      sim.drape.params.wind = [this.wind.x, this.wind.y, this.wind.z];
      const raw = sim.drape.step(dt);
      if (raw !== sim.raw) { // a new step (not skipped because two are still under way)
        sim.raw = raw;
        const snap = snapshotPose([ch]);
        // a step whose cloth was removed meanwhile can reject; nothing is lost
        sim.pending = raw.catch(() => undefined).then(() => { sim.shown = snap; });
      }
      waits.push(sim.pending);
    }
    this.pending = Promise.all(waits).then(() => this._guard());
    return this.pending;
  }

  // A cloth step takes longer than a display frame on many GPUs, so up to two are under way and
  // the cloth on screen is a frame or two old. Drawn in the current pose, legs come through the
  // skirt and the waist runs ahead of it (three-drape's README describes this). Draw each
  // character in the pose its cloth was solved against; returns a function that puts the current
  // pose back after rendering (animation and steering go on from it).
  showResolved() {
    const snap = new Map();
    for (const sim of this.sims.values()) if (sim.shown) for (const [ch, s] of sim.shown) snap.set(ch, s);
    if (!snap.size) return null;
    const current = snapshotPose([...snap.keys()]);
    applyPose(snap);
    return () => applyPose(current);
  }

  // Safety net: a garment torn apart (a fast limb through it, a teleport) is rebuilt from the
  // body's current pose instead of staying in pieces.
  _guard() {
    if ((this._frame = (this._frame || 0) + 1) % 15) return;
    for (const g of [...this.garments]) if (g.cloth && g.torn()) { console.info(`three-drape: rebuilt torn ${g.spec.name}`); g.reset(); }
  }
}

// Local bone transforms and the character's placement, per character.
function snapshotPose(chars) {
  const snap = new Map();
  for (const ch of chars) {
    if (ch.disposed) continue;
    const bones = ch.rig.bones, q = new Float32Array(bones.length * 7);
    bones.forEach((b, i) => { b.quaternion.toArray(q, i * 7); b.position.toArray(q, i * 7 + 4); });
    snap.set(ch, { q, pos: ch.group.position.clone(), rot: ch.group.quaternion.clone() });
  }
  return snap;
}
function applyPose(snap) {
  for (const [ch, s] of snap) {
    if (ch.disposed) continue;
    ch.rig.bones.forEach((b, i) => { b.quaternion.fromArray(s.q, i * 7); b.position.fromArray(s.q, i * 7 + 4); });
    ch.group.position.copy(s.pos); ch.group.quaternion.copy(s.rot);
    ch.group.updateMatrixWorld(true);
  }
}

// Same construction inputs as `Cloth` (rows, cols, restFn in character rest space, pinRows).
export class DrapeGarment {
  constructor(ch, world, spec) {
    this.ch = ch; this.world = world; this.spec = spec;
    this.rows = spec.rows; this.cols = spec.cols; this.wrap = spec.wrap;
    this.cloth = null;
    const n = spec.rows * spec.cols;
    this.n = n;
    this.bind = new Float32Array(n * 3);
    const p = new THREE.Vector3();
    for (let r = 0; r < spec.rows; r++) for (let c = 0; c < spec.cols; c++) {
      spec.restFn(r, c, p); p.toArray(this.bind, (r * spec.cols + c) * 3);
    }
    // pins follow the skin: nearest body vertex's weights, CPU-skinned every frame
    const src = ch.bodySource;
    this.pins = [];
    for (let i = 0; i < spec.pinRows * spec.cols; i++) {
      p.fromArray(this.bind, i * 3);
      const w = rigidWeights(ch.body?.skeleton?.bones, nearestWeights(src, p), spec.pinBones);
      const bp = p.clone(); if (src.charToBindWorld) bp.applyMatrix4(src.charToBindWorld);
      this.pins.push({ i, bindPos: bp, si: w.si, sw: w.sw });
    }
    this._makeMesh();
    this.x = this.mesh.geometry.attributes.position.array; // world positions, as `Cloth.x`
    this.ready = this._attach();
  }

  _makeMesh() {
    const { rows, cols, wrap } = this;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.n * 3), 3));
    const uv = new Float32Array(this.n * 2), scale = this.spec.uvScale ?? 10;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      uv[(r * cols + c) * 2] = (c / (cols - (wrap ? 0 : 1))) * scale;
      uv[(r * cols + c) * 2 + 1] = (r / (rows - 1)) * scale * 0.6;
    }
    g.setAttribute('clothUv', new THREE.BufferAttribute(uv, 2));
    const I = [];
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - (wrap ? 0 : 1); c++) {
      const a = r * cols + c, b = r * cols + ((c + 1) % cols), d = (r + 1) * cols + c, e = (r + 1) * cols + ((c + 1) % cols);
      I.push(a, d, b, b, d, e);
    }
    g.setIndex(I);
    const hair = this.spec.kind === 'hair';
    const mat = makeFabricMaterial({ kind: this.spec.kind, color: this.spec.color, uvMode: true, scale: 10, rough: hair ? 0.5 : 0.85, sheen: hair ? 0.9 : 0.6, bumpScale: hair ? 1.5 : 0.6 });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = this.spec.name;
    this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false;
    this.mesh.visible = false; // until the solver has it
  }

  // Rest shape = the designed shape, placed rigidly where the character stands; start shape =
  // the designed shape posed like the body right now.
  async _attach() {
    const ch = this.ch, sk = ch.body.skeleton;
    ch.group.updateMatrixWorld(true);
    const M = ch.group.matrixWorld, toBind = ch.bodySource.charToBindWorld;
    const pos = this.mesh.geometry.attributes.position.array;
    const start = new Float32Array(this.n * 3);
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    const own = this.spec.startPositions?.(); // a garment that knows its shape in the current pose
    if (own) start.set(own);
    for (let i = 0; i < this.n; i++) {
      p.fromArray(this.bind, i * 3);
      q.copy(p).applyMatrix4(M).toArray(pos, i * 3);
      if (own) continue;
      if (toBind) p.applyMatrix4(toBind);
      const pin = this.pins[i % this.cols] || this.pins[0];
      skinPoint(sk, p, pin.si, pin.sw, q).toArray(start, i * 3);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    const token = (this._token = (this._token || 0) + 1);
    const sim = await this.world.simFor(ch);
    if (!sim || this.disposed || token !== this._token) return;
    const cloth = await sim.drape.addCloth(this.mesh, {
      pin: this.pins.map((pp) => pp.i), material: this.spec.material, start: { positions: start },
    });
    if (this.disposed || token !== this._token || sim.dead) { if (!sim.dead) sim.drape.removeCloth(cloth); return; }
    this.sim = sim;
    this.cloth = cloth;
    sim.drape.placeColliders();
    this.world.garments.add(this);
    this.mesh.visible = true;
  }

  updatePins() {
    if (!this.cloth) return;
    const sk = this.ch.body.skeleton, v = new THREE.Vector3();
    for (const pin of this.pins) this.cloth.setPinPosition(pin.i, skinPoint(sk, pin.bindPos, pin.si, pin.sw, v));
  }

  // longest edge more than 4x its rest length, or a vertex that is not a number
  torn() {
    const x = this.x, idx = this.mesh.geometry.index.array, B = this.bind;
    if (!this.restMax) {
      let m = 0;
      for (let f = 0; f < idx.length; f += 3) for (let e = 0; e < 3; e++) { const a = idx[f + e] * 3, b = idx[f + (e + 1) % 3] * 3; m = Math.max(m, Math.hypot(B[a] - B[b], B[a + 1] - B[b + 1], B[a + 2] - B[b + 2])); }
      this.restMax = m;
    }
    const lim = (4 * this.restMax) ** 2;
    for (let f = 0; f < idx.length; f += 3) for (let e = 0; e < 3; e++) {
      const a = idx[f + e] * 3, b = idx[f + (e + 1) % 3] * 3;
      const d2 = (x[a] - x[b]) ** 2 + (x[a + 1] - x[b + 1]) ** 2 + (x[a + 2] - x[b + 2]) ** 2;
      if (!(d2 <= lim)) return true; // also catches NaN
    }
    return false;
  }

  center() { return this.mesh.geometry.boundingSphere ? this.mesh.geometry.boundingSphere.center : this.ch.group.position; }

  // Stepped by DrapeWorld once per frame, not by the character's fixed-rate physics.
  step() {}

  // After a teleport: rebuild from the body's current pose (a reset would go back to where the
  // cloth was first added).
  reset() {
    this._release();
    this.mesh.visible = false;
    this.ready = this._attach();
  }

  _release() {
    this.world.garments.delete(this);
    if (this.cloth && this.sim && !this.sim.dead) this.sim.drape.removeCloth(this.cloth);
    this.cloth = null;
  }

  dispose() {
    this.disposed = true;
    this._release();
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
  }
}

// three-drape materials for our pieces (stable at 5 iterations, 180 Hz: keep
// stretch * dt^2 / (density * area per vertex) near 1 or below).
export const DRAPE_MATERIALS = {
  skirt: { density: 0.3, stretchStiffness: 6, areaStiffness: 12, bendStiffness: 1.5e-3, friction: 0.3 },
  hair: { density: 0.6, stretchStiffness: 4, areaStiffness: 8, bendStiffness: 2e-4, friction: 0.25 }, // soft bend: hangs
};
