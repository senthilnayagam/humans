// Motion-capture layer: plays converted Mixamo clips (public/mocap/, made by
// tools/mocap/convert.mjs) on any rig. Clips store rest-relative world rotations in the canonical
// A-pose frame, the same space as rig.js deltas, so they drive the procedural body, the
// MakeHuman body and imported GLBs alike.
//
// Locomotion blends idle / walk / jog / run by speed on a shared gait phase, with the playback
// rate set so the feet travel at the character's speed. Gestures (wave) layer over the right arm.
import * as THREE from 'three';

let library = null;
export function loadClips(base = import.meta.env.BASE_URL) {
  if (library) return library;
  library = (async () => {
    // revalidate the manifest every load, and ask for the matching binary by its size, so a cached
    // older pair (GitHub Pages caches for 10 minutes) can't hand back clips that don't line up
    const meta = await (await fetch(base + 'mocap/clips.json', { cache: 'no-cache' })).json();
    const v = Object.values(meta.clips).reduce((a, c) => Math.max(a, c.offset + c.bytes), 0);
    const buf = await (await fetch(base + 'mocap/clips.bin?v=' + v)).arrayBuffer();
    const clips = {};
    for (const [name, c] of Object.entries(meta.clips)) {
      const nb = c.bones.length, nq = c.frames * nb * 4;
      clips[name] = { ...c, name, q: new Int16Array(buf, c.offset, nq), root: new Float32Array(buf, c.offset + nq * 2, c.frames * 3), duration: c.frames / c.fps };
    }
    return clips;
  })().catch((e) => { console.warn('mocap clips unavailable', e); return null; });
  return library;
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (t) => t * t * (3 - 2 * t);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3();

export class MocapLayer {
  constructor(rig, P, clips, seed = 1) {
    this.rig = rig; this.P = P; this.clips = clips; this.seed = seed;
    this.hipsY = rig.restOf('Hips').y;
    // bone index per clip (clips may differ in bone lists)
    this.index = new Map();
    for (const c of Object.values(clips)) this.index.set(c, c.bones.map((n) => rig.bone(n) || null));
    const female = P.female > 0.5 && P.age >= 12;
    const pick = (...names) => names.map((n) => clips[n]).find(Boolean) || null;
    this.idle = (seed % 2 ? pick('idle_happy', 'idle') : pick('idle', 'idle_happy'));
    this.clips = clips;
    this.walkDefault = female ? pick('walk_female', 'walk') : pick('walk', 'walk_female');
    this.walk = this.walkDefault;
    this.jog = pick('jog');
    this.run = pick('run');
    this.wave = pick('wave');
    this.dances = Object.values(clips).filter((c) => c.kind === 'dance');
    this._gait();
    this.phase = 0; this.time = seed * 1.7; this.danceT = 0; this.waveW = 0; this.danceW = 0;
    this.acc = new Map(); this.out = new Map(); this.root = new THREE.Vector3();
    this.dance = null;
  }

  // gait clips walk -> jog -> run at their natural speeds (m/s at their own rate, scaled to this
  // body); a clip not clearly faster than the one before it adds nothing to the blend and is dropped
  _gait() {
    const g = [this.walk, this.jog, this.run].filter(Boolean).map((c) => ({ c, v: c.speed * this.hipsY }));
    this.gait = []; this.vNat = new Map();
    for (const { c, v } of g) {
      const last = this.gait[this.gait.length - 1];
      if (last && v < this.vNat.get(last) * 1.25) continue;
      this.gait.push(c); this.vNat.set(c, v);
    }
  }
  // a walking style (walk_old, walk_sneak…) replaces the normal walk; null goes back to it
  setWalkStyle(name) {
    const c = name ? this.clips[name] : null;
    this.walk = c && c.kind === 'walk' ? c : this.walkDefault;
    this._gait();
    return this.walk !== this.walkDefault;
  }

  // accumulate one clip's pose at normalized time u (0..1) with weight w
  _add(clip, u, w, root) {
    if (w <= 1e-4 || !clip) return;
    const F = clip.frames, x = ((u % 1) + 1) % 1 * F, f0 = Math.floor(x) % F, f1 = (f0 + 1) % F, t = x - Math.floor(x);
    const bones = this.index.get(clip), nb = bones.length, q = clip.q;
    for (let i = 0; i < nb; i++) {
      const b = bones[i]; if (!b) continue;
      const o0 = (f0 * nb + i) * 4, o1 = (f1 * nb + i) * 4;
      _q.set(q[o0], q[o0 + 1], q[o0 + 2], q[o0 + 3]);
      _q2.set(q[o1], q[o1 + 1], q[o1 + 2], q[o1 + 3]);
      if (_q.dot(_q2) < 0) _q2.set(-_q2.x, -_q2.y, -_q2.z, -_q2.w);
      _q.set(_q.x + (_q2.x - _q.x) * t, _q.y + (_q2.y - _q.y) * t, _q.z + (_q2.z - _q.z) * t, _q.w + (_q2.w - _q.w) * t).normalize();
      let a = this.acc.get(b); if (!a) { a = new THREE.Quaternion(0, 0, 0, 0); this.acc.set(b, a); a.n = 0; }
      if (a.n === 0) a.set(0, 0, 0, 0);
      const s = a.x * _q.x + a.y * _q.y + a.z * _q.z + a.w * _q.w < 0 ? -w : w;
      a.x += _q.x * s; a.y += _q.y * s; a.z += _q.z * s; a.w += _q.w * s; a.n += w;
    }
    const r = clip.root;
    for (let c = 0; c < 3; c++) root.setComponent(c, root.getComponent(c) + w * (r[f0 * 3 + c] + (r[f1 * 3 + c] - r[f0 * 3 + c]) * t));
  }

  // Returns { deltas: Map(bone -> world delta), root: Vector3 } for this frame.
  update(dt, loco, armOut = 0) {
    this.time += dt;
    for (const a of this.acc.values()) a.n = 0;
    const root = _v.set(0, 0, 0);
    const v = loco.speed;

    // dancing replaces everything (eased in and out)
    // ...and so does an action clip (seated, cheering, clapping: loco.act = clip name). Switching
    // from one full-body clip to another fades through the first one's weight going to zero.
    const actClip = loco.act ? this.clips[loco.act] || null : null;
    const want = actClip || (loco.dance ? 'dance' : null);
    const matches = this.dance && (want === 'dance' ? this.dance.kind === 'dance' : this.dance === want);
    const wantDance = want && (matches || !this.dance) ? 1 : 0;
    this.danceW += clamp(wantDance - this.danceW, -dt * (loco.actFade || 2), dt * (loco.actFade || 2));
    if (want && !this.dance) {
      this.dance = want === 'dance' ? this.dances[(this.seed + Math.floor(this.time)) % this.dances.length] : want;
      this.danceT = want === 'dance' ? 0 : (loco.actPhase ?? (this.seed * 0.618) % 1) * this.dance.duration; // crowds out of sync
    }
    if (this.dance && !matches && this.danceW <= 0) this.dance = null;
    const dW = smooth(clamp(this.danceW, 0, 1));
    if (this.dance) { this.danceT += dt; this._add(this.dance, this.danceT / this.dance.duration, dW, root); }

    const loc = 1 - dW;
    if (loc > 1e-4) {
      // gait weights by speed between the clips' natural speeds (idle at 0)
      const pts = [{ c: this.idle, v: 0 }, ...this.gait.map((c) => ({ c, v: this.vNat.get(c) }))];
      const w = new Map(pts.map((p) => [p.c, 0]));
      if (v <= 0) w.set(this.idle, 1);
      else if (v >= pts[pts.length - 1].v) w.set(pts[pts.length - 1].c, 1);
      else for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        if (v >= a.v && v <= b.v) { const t = smooth((v - a.v) / (b.v - a.v || 1)); w.set(a.c, 1 - t); w.set(b.c, t); break; }
      }
      // shared phase: cycles advance so the stance feet keep pace with the ground
      let stride = 0, sw = 0;
      for (const c of this.gait) { const k = w.get(c) || 0; stride += k * this.vNat.get(c) * c.duration / (c.cycles || 1); sw += k; }
      if (sw > 1e-4) this.phase += v / Math.max(0.05, stride / sw) * dt;
      for (const c of this.gait) this._add(c, c.phase0 + this.phase / (c.cycles || 1), (w.get(c) || 0) * loc, root);
      if (this.idle) this._add(this.idle, this.time / this.idle.duration, (w.get(this.idle) || 0) * loc, root);
    }

    // finish: normalise; bones without data inherit their parent's delta
    const out = this.out, rig = this.rig;
    for (const b of rig.bones) {
      let d = out.get(b); if (!d) { d = new THREE.Quaternion(); out.set(b, d); }
      const a = this.acc.get(b);
      if (a && a.n > 1e-6) d.set(a.x, a.y, a.z, a.w).normalize();
      else { const p = b.parent && b.parent.isBone ? out.get(b.parent) : null; if (p) d.copy(p); else d.identity(); }
    }

    // wave over the right arm (the clip's arm rotations replace the gait's)
    const wantWave = loco.gesture === 'wave' && this.wave ? 1 : 0;
    this.waveW += clamp(wantWave - this.waveW, -dt * 3, dt * 3);
    if (this.waveW > 1e-3) {
      const arm = rig.bone('RightShoulder') || rig.bone('RightArm');
      const bones = this.index.get(this.wave), nb = bones.length, F = this.wave.frames;
      const x = (this.time / this.wave.duration % 1) * F, f0 = Math.floor(x) % F, f1 = (f0 + 1) % F, t = x - Math.floor(x);
      const inArm = new Set(); arm?.traverse((o) => o.isBone && inArm.add(o));
      const k = smooth(this.waveW);
      for (let i = 0; i < nb; i++) {
        const b = bones[i]; if (!b || !inArm.has(b)) continue;
        const o0 = (f0 * nb + i) * 4, o1 = (f1 * nb + i) * 4, q = this.wave.q;
        _q.set(q[o0], q[o0 + 1], q[o0 + 2], q[o0 + 3]).normalize();
        _q2.set(q[o1], q[o1 + 1], q[o1 + 2], q[o1 + 3]).normalize();
        _q.slerp(_q2, t);
        out.get(b).slerp(_q, k);
      }
    }

    // skirt wearers: swing the arms a little wider (whole arm subtree about the shoulder)
    if (armOut > 0) for (const S of ['Left', 'Right']) {
      const arm = rig.bone(S + 'Arm'); if (!arm) continue;
      _q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (S === 'Left' ? 1 : -1) * armOut * 0.6);
      arm.traverse((o) => { if (o.isBone) out.get(o).premultiply(_q); });
    }
    this.root.copy(root).multiplyScalar(this.hipsY);
    return { deltas: out, root: this.root };
  }
}
