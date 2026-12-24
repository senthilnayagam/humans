// Character: body + rig + animation + secondary motion + clothes + physics hooks.
import * as THREE from 'three';
import { Rig, canonicalName } from '../rig/rig.js';
import { Locomotion, solveLegIK } from '../anim/locomotion.js';
import { MocapLayer } from '../anim/mocap.js';
import { POSES, poseDeltas, blendPose } from '../anim/poses.js';
import { SpringSystem } from '../physics/springs.js';
import { Ragdoll } from '../physics/ragdoll.js';
import { ProxySet } from '../physics/world.js';
import { applyOutfit } from '../clothes/outfits.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion();

export class Character {
  // body: { mesh (SkinnedMesh), skeleton, bones, byName }  P: resolved params  colliders: bind-space capsules
  constructor({ body, P, colliders, user, seed = 1, source = 'procedural' }) {
    this.group = new THREE.Group();
    this.group.name = 'Character';
    this.body = body; this.P = P; this.user = user; this.source = source;
    this.group.add(body.mesh);
    this.extraMeshes = [];
    // canonical map
    const map = {};
    for (const b of body.bones) { const c = canonicalName(b.name); if (c && !map[c]) map[c] = b; }
    const ordered = [];
    const rootBone = body.bones.find((b) => !(b.parent && b.parent.isBone));
    rootBone.traverse((o) => { if (o.isBone) ordered.push(o); });
    this.rig = new Rig(this.group, map, ordered);
    this.loco = new Locomotion(this.rig, P, seed); this._seed = seed;
    this.springs = new SpringSystem(this.rig, P);
    this.colliderDefs = (colliders || []).filter((c) => map[c.bone]).map((c) => ({ ...c, boneObj: map[c.bone], a: new THREE.Vector3(...c.a), b: new THREE.Vector3(...c.b) }));
    this.colliders = this.colliderDefs.map((c) => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), r: c.r, bone: c.bone }));
    this.deltas = new Map(); this.joints = new Map();
    this.heading = 0; this.path = { type: 'still' };
    this.ragdoll = null; this.ragdollBlend = 0;
    this.garments = []; this.cloths = [];
    this.pathT = ((seed * 0.6180339887) % 1) * Math.PI * 2; // seeded: renders repeat exactly
    this.body.face?.seed?.(seed);
    this.update(0);
  }

  setState(s) { this.state = s; this.loco.setState(s); }
  // walk in a style (walk_old, walk_happy, walk_sneak…, see anim/motions.js); null = normal walk.
  // The style's natural pace becomes this character's walking speed.
  setWalkStyle(name) {
    this.walkStyle = name || null;
    if (this.loco.walkSpeed0 === undefined) this.loco.walkSpeed0 = this.loco.walkSpeed;
    const styled = this.mocap?.setWalkStyle(name);
    const v = styled ? this.mocap.vNat.get(this.mocap.walk) : null;
    this.loco.walkSpeed = v ? Math.min(this.loco.walkSpeed0 * 1.1, Math.max(0.35, v)) : this.loco.walkSpeed0;
    if (this.state === 'walk') this.setState('walk');
  }
  // play an action clip (sit_idle, sit_clap, sit_cheer, sit_talk, cheer…); null returns to locomotion
  setAct(name, { phase, fade } = {}) {
    this.loco.act = name || null; this.loco.actPhase = phase; this.loco.actFade = fade;
    if (name) { this.path = { type: 'still' }; this.setState('idle'); }
  }

  // Hold a keyframe pose (name from POSES or a pose spec); null releases it.
  setPose(p, fade = 0.4) {
    const spec = typeof p === 'string' ? POSES[p] : p;
    if (this.pose) this._lastPose = this.pose;
    this.pose = spec || null; this.poseFade = fade;
    if (spec) this._lastPose = spec;
  }

  // Captured animation (Mixamo clips); `on` false falls back to the procedural gait.
  setMocap(clips, on = true) {
    if (clips && !this.mocap) this.mocap = new MocapLayer(this.rig, this.P, clips, this._seed || 1);
    this.useMocap = !!(this.mocap && on);
  }

  placeAt(x, z, heading = 0) { this.group.position.set(x, 0, z); this.heading = heading; this.group.rotation.set(0, heading, 0); }

  // Steering along a path (circle / line / still) at the locomotion speed.
  _move(dt) {
    const v = this.loco.speed;
    const p = this.path;
    if (p.type === 'circle' && v > 0.01) {
      const pos = this.group.position;
      const c = p.center;
      const rel = _v.set(pos.x - c.x, 0, pos.z - c.z);
      const r = rel.length() || 1e-3;
      // tangent direction (counter-clockwise) with radial correction
      const tang = _v2.set(-rel.z, 0, rel.x).multiplyScalar(p.dir / r);
      tang.addScaledVector(rel, -(r - p.radius) * 0.8 / r).normalize();
      this._avoid(tang);
      const want = Math.atan2(tang.x, tang.z);
      let dh = want - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      // smooth, rate-limited turning (people turn ~90–150°/s at walking pace;
      // faster whips the skirt and hair around)
      const maxTurn = (2.4 - Math.min(1.2, this.loco.speed * 0.3)) * dt;
      this.heading += Math.max(-maxTurn, Math.min(maxTurn, dh * Math.min(1, dt * 2.5)));
    }
    if (p.type === 'goto') {
      const pos = this.group.position;
      const to = _v.set(p.target.x - pos.x, 0, p.target.z - pos.z);
      const dist = to.length();
      if (dist < 0.12 + v * 0.25) {
        this.path = { type: 'still' }; this.setState('idle');
        if (p.face !== undefined) this.faceTo = p.face;
        p.onArrive?.();
      } else {
        const dir = _v2.copy(to).normalize(); this._avoid(dir);
        const want = Math.atan2(dir.x, dir.z);
        let dh = want - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        const maxTurn = (2.6 - Math.min(1.2, v * 0.3)) * dt;
        this.heading += Math.max(-maxTurn, Math.min(maxTurn, dh * Math.min(1, dt * 4)));
      }
    }
    if (p.type === 'steer') {
      // follow a moving target (crowd formations): speed matches the slot's travel speed, plus
      // catch-up when behind and slow-down when ahead; the body faces the travel direction
      const pos = this.group.position;
      const to = _v.set(p.target.x - pos.x, 0, p.target.z - pos.z), dist = to.length();
      const tdir = p.dir || null;
      const ahead = tdir ? to.x * tdir.x + to.z * tdir.z : dist;
      const base = p.speed ?? this.loco.walkSpeed;
      let sp = base + Math.max(-base * 0.7, Math.min(base * 0.6, ahead * (p.gain ?? 0.9)));
      if (!tdir && dist < 0.15) sp = 0;
      this.loco.targetSpeed = Math.max(0, sp);
      const dir = _v2.copy(to);
      if (tdir) dir.multiplyScalar(1.4).addScaledVector(tdir, 1); // aim at the slot, lean along the route
      if (dir.lengthSq() > 1e-8 && (tdir || dist > 0.3)) {
        dir.normalize(); if (!p.noAvoid) this._avoid(dir);
        const want = Math.atan2(dir.x, dir.z);
        let dh = want - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        const maxTurn = (2.6 - Math.min(1.2, v * 0.3)) * dt;
        this.heading += Math.max(-maxTurn, Math.min(maxTurn, dh * Math.min(1, dt * 4)));
      }
    }
    if (this.path.type === 'still' && this.faceTo !== undefined && this.faceTo !== null) {
      let dh = this.faceTo - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      if (Math.abs(dh) < 0.01) this.faceTo = null; else this.heading += Math.max(-2 * dt, Math.min(2 * dt, dh));
    }
    if (v > 0.001 && this.path.type !== 'still') {
      this.group.position.x += Math.sin(this.heading) * v * dt;
      this.group.position.z += Math.cos(this.heading) * v * dt;
    }
    this.group.rotation.set(0, this.heading, 0); // all three: a quaternion copied in (pose sync) can leave x = z = π
  }

  // Steer away from obstacle footprints (boxes: {center, half, quat, qinv}).
  // Distances are measured from a look-ahead point, so the character starts
  // turning before it reaches the obstacle, then rejoins its path.
  _avoid(dir) {
    if (!this.obstacles || !this.obstacles.length) return dir;
    const H = this.P.H;
    const body = 0.18 * H / 1.7 + 0.12;          // body + skirt clearance
    const reach = 1.1;                           // start steering this far out
    const fwd = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading)); // not _v2: that is the caller's direction
    const look = this.group.position.clone().addScaledVector(fwd, 0.6 + this.loco.speed * 0.35);
    const push = new THREE.Vector3();
    for (const b of this.obstacles) {
      if (b.center.y - b.half.y > H * 0.6) continue; // overhead, not in the way
      for (const p of [this.group.position, look]) {
        const l = p.clone().sub(b.center).applyQuaternion(b.qinv); l.y = 0;
        const cx = Math.max(-b.half.x, Math.min(b.half.x, l.x)), cz = Math.max(-b.half.z, Math.min(b.half.z, l.z));
        const d = new THREE.Vector3(l.x - cx, 0, l.z - cz);
        let dist = d.length();
        if (dist < 1e-4) { d.set(l.x, 0, l.z); dist = 0; } // inside: push out from the centre
        const gap = dist - body;
        if (gap > reach) continue;
        const w = Math.pow(1 - Math.max(0, gap) / reach, 2) * (gap < 0 ? 3 : 1);
        d.normalize().applyQuaternion(b.quat); d.y = 0;
        push.addScaledVector(d.normalize(), w);
      }
    }
    // other characters: steer to pass where they will be over the next ~1.5 s
    if (this.others) {
      const me = this.group.position, myV = fwd.clone().multiplyScalar(this.loco.speed);
      const right = new THREE.Vector3(fwd.z, 0, -fwd.x).negate(); // character's right (+X is its left)
      for (const o of this.others) {
        if (o === this || o.disposed || o.isRagdoll) continue;
        const op = o.group.position;
        const rel = new THREE.Vector3(me.x - op.x, 0, me.z - op.z);
        if (rel.lengthSq() > 25) continue;
        const oV = new THREE.Vector3(Math.sin(o.heading), 0, Math.cos(o.heading)).multiplyScalar(o.path.type === 'still' ? 0 : o.loco.speed);
        const rv = myV.clone().sub(oV);
        const tStar = rv.lengthSq() > 1e-6 ? Math.max(0, Math.min(2.2, -rel.dot(rv) / rv.lengthSq())) : 0;
        const sep = rel.clone().addScaledVector(rv, tStar);              // separation at closest approach
        const need = this.personal + o.personal + 0.55;
        const d = sep.length();
        if (d > need) continue;
        let away = d > 1e-3 ? sep.multiplyScalar(1 / d) : right.clone();
        // head-on: always pass on the right, so two walkers never mirror each other
        if (Math.abs(away.dot(fwd)) > 0.85) away = right.clone();
        else away.addScaledVector(right, 0.35).normalize();
        const w = (1 - d / need) * (1 - tStar / 2.2 * 0.6) * 1.8;
        push.addScaledVector(away, w);
      }
    }
    if (push.lengthSq() > 0) dir.addScaledVector(push, 2.2).normalize();
    return dir;
  }

  // Body radius on the ground plane (wider with a skirt).
  get personal() {
    // a skirt's flare and the other walker's swinging hands need room: the cloth solver treats
    // every body as a collider for every garment
    if (this._personal === undefined) this._personal = 0.17 * this.P.H / 1.7 + (this.cloths.some((c) => c.mesh.name === 'Skirt') ? 0.2 : 0.06);
    return this._personal;
  }

  update(dt) {
    const rig = this.rig;
    if (this.ragdoll && this.ragdoll.active) {
      this.ragdoll.readPose(this.deltas, this.joints, this);
      this.rootOffset = this.ragdoll.rootOffset;
    } else {
      this._move(dt);
      const { pose, feet } = this.loco.update(dt);
      let root = pose.root;
      if (this.mocap && this.useMocap) {
        // captured motion: world deltas straight from the clips (the feet are in the data)
        const m = this.mocap.update(dt, this.loco, this.loco.armOut || 0);
        for (const [b, q] of m.deltas) { const d = this.deltas.get(b); if (d) d.copy(q); else this.deltas.set(b, q.clone()); }
        root = m.root;
      } else {
        rig.worldDeltas(pose, this.deltas);
        rig.jointPositions(this.deltas, pose.root, this.joints);
        if (this.rig.has('LeftFoot')) {
          for (const S of ['Left', 'Right']) solveLegIK(rig, this.deltas, this.joints, S, feet[S].pos, feet[S].pitch, feet[S].toeFlat, pose);
        }
      }
      // keyframe pose (previz): fades in/out over the animation
      const want = this.pose ? 1 : 0;
      this.poseW = (this.poseW || 0) + Math.max(-dt / (this.poseFade || 0.4), Math.min(dt / (this.poseFade || 0.4), want - (this.poseW || 0)));
      const ps = this.pose || this._lastPose;
      if (ps && this.poseW > 1e-3) {
        const w = this.poseW * this.poseW * (3 - 2 * this.poseW);
        this._pd = poseDeltas(rig, ps, this.deltas, this._pd);
        blendPose(rig, this.deltas, this._pd, ps.mask || 'full', w);
        if (ps.root) {
          const hy = rig.restOf('Hips').y;
          root = root.clone();
          root.y -= (ps.root.drop || 0) * hy * w;
          root.z += (ps.root.back || 0) * hy * w;
          if (ps.root.lie) { const hips = rig.bone('Hips'); const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2 * w); for (const [b, d] of this.deltas) d.premultiply(q); root.z -= hy * 0.6 * w; }
        }
      }
      if (this.body.footLift) { root = root.clone(); root.y += this.body.footLift; }
      if (this.ragdoll && this.ragdollBlend > 0) this.ragdoll.blendInto(this.deltas, root, this.ragdollBlend);
      rig.jointPositions(this.deltas, root, this.joints);
      this.rootOffset = root;
      this.group.updateMatrixWorld(true);
      if (dt > 0) this.springs.update(dt, this.deltas, this.joints, this.group);
    }
    if (this.ragdollBlend > 0) this.ragdollBlend = Math.max(0, this.ragdollBlend - dt / 0.9);
    rig.apply(this.deltas, this.rootOffset);
    if (this.body.face) { this.body.face.update(dt); this.body.face.applyBones(); }
    this.group.updateMatrixWorld(true);
    this.body.hairDyn?.update(dt);
    this._updateColliders();
    this._trackVelocity(dt);
  }

  _trackVelocity(dt) {
    if (!this._jw) { this._jw = new Map(); this._jv = new Map(); }
    for (const [b, p] of this.joints) {
      const w = p.clone().applyMatrix4(this.group.matrixWorld);
      const prev = this._jw.get(b);
      if (prev && dt > 0) this._jv.set(b, w.clone().sub(prev).divideScalar(dt)); 
      this._jw.set(b, w);
    }
  }
  velocityOf(name) { const b = this.rig.bone(name); return (this._jv && this._jv.get(b)) || new THREE.Vector3(); }

  // --- scene / physics wiring
  attach(scene, pw) {
    this.scene = scene; this.pw = pw;
    scene.add(this.group);
    if (pw) { this.proxies = new ProxySet(pw, this, (ch, ball, bone) => this.onHit?.(ch, ball, bone)); this.ragdoll = new Ragdoll(pw, this); }
    for (const c of this.cloths) { scene.add(c.mesh); if (c.lower) scene.add(c.lower); }
  }
  dressUp(outfit) {
    applyOutfit(this, outfit, this.user);
    this._personal = undefined;
    // hands clear of a skirt's flare (a hand inside it drags the cloth along)
    this.loco.armOut = this.cloths.some((c) => c.mesh.name === 'Skirt') ? 0.13 + (1 - this.P.grow) * 0.05 : 0;
    if (this.scene) for (const c of this.cloths) this.scene.add(c.mesh);
  }
  stepPhysics(h, clothWorld) {
    this.proxies?.sync(h);
    for (const c of this.cloths) c.step(h, clothWorld);
  }
  goRagdoll(impulse, bone) {
    if (!this.ragdoll || this.ragdoll.active) return;
    this.ragdoll.activate(impulse, bone);
  }
  recover() {
    const r = this.ragdoll;
    if (!r || !r.active) return;
    const pel = r.pelvisWorld();
    r.deactivate();
    // relocate the character to where it fell, keep heading
    if (pel) {
      const before = this.group.position.clone();
      this.group.position.set(pel.x, 0, pel.z);
      this.group.updateMatrixWorld(true);
      const d = this.group.position.clone().sub(before).applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.heading);
      r.blendRoot.sub(d);
    }
    this.ragdollBlend = 1;
    this.springs.reset(); this.body.hairDyn?.reset();
  }
  get isRagdoll() { return !!(this.ragdoll && this.ragdoll.active); }

  // World-space capsules that follow the bones (cloth collision, proxies).
  _updateColliders() {
    const rig = this.rig, M = this.group.matrixWorld;
    for (let i = 0; i < this.colliderDefs.length; i++) {
      const d = this.colliderDefs[i], c = this.colliders[i];
      const b = d.boneObj;
      const jp = this.joints.get(b), rest = rig.restPos.get(b);
      _q.copy(this.deltas.get(b)).multiply(rig.align.get(b));
      c.a.copy(d.a).sub(rest).applyQuaternion(_q).add(jp).applyMatrix4(M);
      c.b.copy(d.b).sub(rest).applyQuaternion(_q).add(jp).applyMatrix4(M);
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.ragdoll?.active) this.ragdoll.deactivate();
    this.proxies?.dispose();
    for (const c of this.cloths) { if (c.dispose) c.dispose(); else { c.mesh.parent?.remove(c.mesh); c.mesh.geometry.dispose(); } }
    this.drapeWorld?.removeCharacter(this);
    this.group.parent?.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}

// Safety net after movement: push overlapping characters apart on the ground
// plane (half each; a standing or ragdolled character is treated as fixed).
export function separateCharacters(chars) {
  for (let i = 0; i < chars.length; i++) for (let j = i + 1; j < chars.length; j++) {
    const a = chars[i], b = chars[j];
    if (a.disposed || b.disposed || a.isRagdoll || b.isRagdoll) continue;
    const pa = a.group.position, pb = b.group.position;
    const dx = pa.x - pb.x, dz = pa.z - pb.z, d = Math.hypot(dx, dz), need = a.personal + b.personal;
    if (d >= need) continue;
    const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0, over = need - d;
    const ma = a.path.type === 'still' ? 0 : 1, mb = b.path.type === 'still' ? 0 : 1, m = ma + mb;
    if (!m) continue;
    pa.x += nx * over * ma / m; pa.z += nz * over * ma / m;
    pb.x -= nx * over * mb / m; pb.z -= nz * over * mb / m;
  }
}
