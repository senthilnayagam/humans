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
import { Drape } from '../vendor/three-drape/index.ts';
import { skinPoint, nearestWeights } from './cloth.js';
import { makeFabricMaterial } from '../clothes/fabric.js';

const BALL_SLOTS = 7; // three-drape takes up to 8 sphere/plane colliders; one is the ground
const PARKED = new THREE.Vector3(0, -50, 0);

export class DrapeWorld {
  // Resolves to null where WebGPU is not available (the caller keeps position-based cloth).
  static async create(pw, { weights = `${import.meta.env.BASE_URL}nedo-48.bin` } = {}) {
    if (!globalThis.navigator?.gpu) return null;
    let drape;
    try {
      drape = await Drape.create({
        weights, backend: 'webgpu',
        // the settings three-drape's own dress demo runs with
        params: { dt: 1 / 180, iterations: 5, damping: 0.9, velocitySmoothing: 0.045, windDrag: 1, selfContact: false, triangleContact: true },
      });
    } catch (err) {
      console.warn('three-drape unavailable, using position-based cloth:', err);
      return null;
    }
    return new DrapeWorld(drape, pw);
  }

  constructor(drape, pw) {
    this.drape = drape; this.pw = pw;
    this.garments = new Set();
    this.bodies = new Map(); // character -> MeshCollider
    this.margin = 0.006;     // with triangle contact (see three-drape's README)
    drape.addPlane(new THREE.Vector3(0, 1, 0), 0);
    for (const b of pw.boxes) drape.addMesh(b.mesh, { margin: this.margin });
    this.slots = Array.from({ length: BALL_SLOTS }, () => ({ sphere: drape.addSphere(PARKED, 0.01), ball: null }));
    this.wind = new THREE.Vector3();
    this.pending = Promise.resolve();
  }

  // A character's body as a collider: its coarse proxy (procedural) or its own skinned mesh (GLB).
  addCharacter(ch, colliderMesh) {
    this.removeCharacter(ch);
    this.bodies.set(ch, this.drape.addMesh(colliderMesh, { margin: this.margin }));
    this.drape.placeColliders();
  }
  removeCharacter(ch) {
    const c = this.bodies.get(ch);
    if (c) { this.drape.removeCollider(c); this.bodies.delete(ch); }
  }
  // Characters were moved by hand (layout, recovery): take their bodies as standing there.
  placed() { this.drape.placeColliders(); }

  _assignBalls() {
    const balls = this.pw.balls;
    const centers = [...this.garments].filter((g) => g.cloth).map((g) => g.center());
    // the balls closest to any garment get the slots
    const scored = balls.map((b) => ({ b, d: centers.length ? Math.min(...centers.map((c) => c.distanceToSquared(b.mesh.position))) : 1e9 }))
      .filter((s) => s.d < 9).sort((a, b) => a.d - b.d).slice(0, BALL_SLOTS).map((s) => s.b);
    for (const s of this.slots) if (s.ball && !scored.includes(s.ball)) s.ball = null;
    for (const b of scored) {
      if (this.slots.some((s) => s.ball === b)) continue;
      const free = this.slots.find((s) => !s.ball);
      free.ball = b;
      free.sphere.center.copy(b.mesh.position);
      free.sphere.previous.copy(b.mesh.position); // arrive in place, not swept up from the parking spot
    }
    for (const s of this.slots) {
      if (s.ball) { s.sphere.center.copy(s.ball.mesh.position); s.sphere.radius = s.ball.r + 0.004; }
      else { s.sphere.center.copy(PARKED); s.sphere.previous.copy(PARKED); }
    }
  }

  // Once per rendered frame, after the characters were posed.
  step(dt) {
    if (!this.garments.size) return this.pending;
    for (const g of this.garments) g.updatePins();
    this._assignBalls();
    this.drape.params.wind = [this.wind.x, this.wind.y, this.wind.z];
    // three-drape can reject a step whose cloth was removed meanwhile; nothing is lost
    this.pending = this.drape.step(dt).catch(() => undefined).then(() => this._guard());
    return this.pending;
  }

  // Safety net: a garment torn apart (a fast limb through it, a teleport) is rebuilt from the
  // body's current pose instead of staying in pieces.
  _guard() {
    if ((this._frame = (this._frame || 0) + 1) % 15) return;
    for (const g of [...this.garments]) if (g.cloth && g.torn()) { console.info(`three-drape: rebuilt torn ${g.spec.name}`); g.reset(); }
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
      const w = nearestWeights(src, p);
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
    for (let i = 0; i < this.n; i++) {
      p.fromArray(this.bind, i * 3);
      q.copy(p).applyMatrix4(M).toArray(pos, i * 3);
      if (toBind) p.applyMatrix4(toBind);
      const pin = this.pins[i % this.cols] || this.pins[0];
      skinPoint(sk, p, pin.si, pin.sw, q).toArray(start, i * 3);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    const token = (this._token = (this._token || 0) + 1);
    const cloth = await this.world.drape.addCloth(this.mesh, {
      pin: this.pins.map((pp) => pp.i), material: this.spec.material, start: { positions: start },
    });
    if (this.disposed || token !== this._token) { this.world.drape.removeCloth(cloth); return; }
    this.cloth = cloth;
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
    if (this.cloth) { this.world.drape.removeCloth(this.cloth); this.cloth = null; }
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
