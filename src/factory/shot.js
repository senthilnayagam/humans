// Shots: everything needed to rebuild and render a moment of previz outside the browser UI.
//   export()  -> JSON: render settings, the characters (body, outfit, place, path, action, face),
//                the crowd (kind, count, mix, seed, uniform), the scene timeline, camera marks and
//                timed crowd actions
//   apply(cfg) rebuilds all of it (also what `node tools/render.mjs shot.json` does headlessly)
//   cameraAt(t) the camera track: marks at times, with ease / linear / cut moves, optionally riding
//                along with a character or the crowd
//   frameAt(t) advance the world on a fixed 1/60 s clock to time t (timed actions fire on that
//              clock) and return the rendered frame (CLI)
import * as THREE from 'three';
import { CROWDS } from './crowd.js';
import { SHOT_VERSION, SIM_HZ, validateShot, renumberScene, dispatchCrowdAction, makeClock, simulateTo } from './shotLogic.js';
export { SHOT_VERSION };
const CROWD_KINDS = Object.keys(CROWDS);

export const CAMERA_PATHS = { flythrough: 'Flythrough: skim in low, pass over, fly on', 'fly-by': 'Fly-by: sweep past, turning to keep it in view', orbit: 'Orbit: a full circle around', 'half orbit': 'Half orbit: 180° around', 'spiral down': 'Spiral down: from bird\'s-eye to eye level', 'dolly in': 'Dolly in: push towards the subject', 'dolly out': 'Dolly out: pull back to reveal', 'crane up': 'Crane up: rise high, keep it framed', tracking: 'Tracking: side-on, moving with it', pan: 'Pan: stay put, sweep across' };
export const RESOLUTIONS = { '1280×720': [1280, 720], '1920×1080': [1920, 1080], '2560×1440': [2560, 1440], '3840×2160': [3840, 2160], '1080×1920 (vertical)': [1080, 1920], '1080×1080': [1080, 1080] };

// Vector3 <-> plain arrays, recursively (paths hold vectors)
const pack = (v) => (v && v.isVector3 ? { v3: v.toArray().map((x) => +x.toFixed(4)) } : Array.isArray(v) ? v.map(pack) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x !== 'function' && !(x && x.isObject3D)).map(([k, x]) => [k, pack(x)])) : typeof v === 'number' ? +v.toFixed(5) : v);
const unpack = (v) => (v && v.v3 ? new THREE.Vector3(...v.v3) : Array.isArray(v) ? v.map(unpack) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)])) : v);
const r3 = (v) => v.toArray().map((x) => +x.toFixed(3));
const ease = (u) => u * u * (3 - 2 * u);

// A plain chair (and a desk for typing) under a character playing a seated clip, with the hips
// lowered onto it — the same seat geometry the crowd benches use (seated clips drop the hips by
// ~0.43 hip heights; the hip joint sits ~9 cm above the seat, scaled with the body).
const WOOD = new THREE.MeshStandardMaterial({ color: '#7a5233', roughness: 0.7 });
const STEEL = new THREE.MeshStandardMaterial({ color: '#3a3a3a', roughness: 0.5, metalness: 0.6 });
function block(g, w, h, d, x, y, z, mat, ry) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; g.add(m); return m;
}
function seatOn(ch, g, act) {
  const k = ch.P.H / 1.7, seatY = Math.max(0.28, 0.46 * k), h = ch.heading;
  const p = ch.group.position, fx = Math.sin(h), fz = Math.cos(h), sx = Math.cos(h), sz = -Math.sin(h);
  const at = (fwd, side, y, w, hh, d, mat) => block(g, w, hh, d, p.x + fx * fwd + sx * side, y, p.z + fz * fwd + sz * side, mat, h);
  const W = 0.48 * k, D = 0.44 * k;
  at(0.04 * k, 0, seatY - 0.025, W, 0.05, D, WOOD); // seat
  at(0.04 * k - D / 2 + 0.02, 0, seatY + 0.24 * k, W, 0.42 * k, 0.04, WOOD); // back
  for (const a of [-1, 1]) for (const b of [-1, 1]) at(0.04 * k + b * (D / 2 - 0.03), a * (W / 2 - 0.03), (seatY - 0.05) / 2, 0.035, seatY - 0.05, 0.035, STEEL);
  if (act === 'type') { // desk in front, keyboard height
    const top = Math.max(0.45, 0.74 * k), dz = 0.5 * k;
    at(dz, 0, top - 0.02, 1.1 * k, 0.04, 0.6 * k, WOOD);
    for (const a of [-1, 1]) for (const b of [-1, 1]) at(dz + b * 0.26 * k, a * 0.5 * k, (top - 0.04) / 2, 0.04, top - 0.04, 0.04, STEEL);
  }
  const hipsY = ch.mocap?.hipsY ?? ch.P.H * 0.53;
  p.y = seatY - (hipsY * (1 - 0.43) - 0.085 * k);
  ch.seated = true;
  const clip = act && ch.mocap?.clips[act];
  if (clip) { ch.mocap.dance = clip; ch.mocap.danceW = 1; ch.mocap.danceT = (ch.loco.actPhase ?? 0) * clip.duration; } // start already seated
}
function disposeProps(g) { g.traverse((o) => o.geometry?.dispose()); g.clear(); }

export class Shot {
  // app: { chars, camera, controls, settings, factory (player, crowd), clearChars(), spawnChar(c, i),
  //        relayout(), advance(sec) (async), render(), canvas, setStatus }
  constructor(app) {
    this.app = app;
    this.render = { width: 1920, height: 1080, fps: 30, duration: 8, preroll: 1, quality: 'fine', format: 'mp4' };
    this.name = 'shot01';
    this.marks = []; // { t, name, pos, target, fov, move: 'ease'|'linear'|'cut', follow: null|'crowd'|<char index> }
    this.events = []; // { t, crowd: 'goal'|'up'|'down'|'go'|'halt'|'fwd' }
    this.t = 0; this.playing = false; this.fired = new Set();
  }

  // ---------------------------------------------------------------- export
  export() {
    const { chars, settings, factory, camera } = this.app;
    const characters = chars.map((ch) => {
      if (ch.source === 'glb') return { skipped: 'imported GLB (re-import it by hand)', name: ch.user?.name };
      const p = ch.group.position;
      return pack({
        name: ch.user.name, body: ch.body.isGNM ? 'gnm' : ch.body.mh ? 'realistic' : 'procedural', preset: ch.user.preset, user: ch.user, outfit: ch.outfit,
        position: [p.x, p.z], heading: THREE.MathUtils.radToDeg(ch.heading), path: ch.path, state: ch.state || 'idle',
        gesture: ch.loco.gesture || null, act: ch.loco.act || null, actPhase: ch.loco.act && Number.isFinite(ch.loco.actPhase) ? ch.loco.actPhase : undefined, walkStyle: ch.walkStyle || null, seat: ch.seated ? true : undefined,
        expression: ch.body.face?.expression || null, talk: ch.body.face?.talk || 0,
      });
    });
    const co = factory.crowd.opts || {};
    const crowd = factory.crowd.active ? { kind: factory.crowd.kind, count: co.n, mix: co.mix, seed: co.seed ?? 7, uniform: co.uniform || null } : null;
    return {
      version: SHOT_VERSION, name: this.name, created: new Date().toISOString(),
      render: { ...this.render },
      stage: { layout: settings.layout, anim: settings.anim, quality: settings.quality },
      characters, crowd,
      scene: factory.player.scene || null,
      camera: { fov: camera.fov, view: { pos: r3(camera.position), target: r3(this.app.controls.target), fov: +camera.fov.toFixed(1) }, marks: this.marks.map((m) => ({ ...m })) },
      events: this.events.map((e) => ({ ...e })),
    };
  }

  // ---------------------------------------------------------------- apply (rebuild)
  async apply(cfg, { onStatus } = {}) {
    // 1. check the whole file before touching anything
    const errs = validateShot(cfg, { crowdKinds: CROWD_KINDS });
    if (errs.length) throw new Error(`not a valid shot file, nothing was changed — ${errs.slice(0, 4).join('; ')}${errs.length > 4 ? ` (+${errs.length - 4} more)` : ''}`);
    const { settings, factory } = this.app;
    const say = (s) => { (onStatus || this.app.setStatus)?.(s); };
    this.stop();
    // 2. build the new characters next to the old ones; the old stage stays until this succeeds
    const prev = { layout: settings.layout, anim: settings.anim, scene: factory.player.scene, crowd: factory.crowd.active ? { kind: factory.crowd.kind, opts: { ...factory.crowd.opts } } : null };
    if (cfg.stage?.layout) settings.layout = cfg.stage.layout;
    if (cfg.stage?.anim) settings.anim = cfg.stage.anim;
    // skipped entries (imported GLBs) are dropped, so camera marks that ride with a character are
    // renumbered to the rebuilt list
    const all = cfg.characters || [], list = all.filter((c) => !c.skipped);
    const renum = new Map(); all.forEach((c, i) => { if (!c.skipped) renum.set(i, renum.size); });
    const built = []; let crowdTouched = false;
    const props = new THREE.Group(); props.name = 'shot props'; // chairs/desks for seated characters
    try {
      for (let i = 0; i < list.length; i++) {
        say(`shot: building character ${i + 1}/${list.length}…`);
        const c = unpack(list[i]);
        const ch = await this.app.spawnChar(c, i);
        built.push(ch);
        if (c.position) {
          ch.placeAt(c.position[0], c.position[1], THREE.MathUtils.degToRad(c.heading || 0));
          if (c.path) ch.path = c.path;
          ch.setState(c.state || 'idle');
          ch.loco.gesture = c.gesture || null;
          if (c.act) ch.setAct(c.act, { phase: Number.isFinite(c.actPhase) ? c.actPhase : undefined });
          if (c.walkStyle) ch.setWalkStyle(c.walkStyle);
        }
        await ch.dressed;
        if (ch.body.face) { if (c.expression) ch.body.face.setExpression(c.expression); ch.body.face.talk = c.talk || 0; }
        if (c.seat && c.position) seatOn(ch, props, c.act);
      }
      if (cfg.crowd) {
        say('shot: building the crowd…');
        crowdTouched = true;
        await factory.crowd.create(cfg.crowd.kind, { count: cfg.crowd.count, mix: cfg.crowd.mix, seed: cfg.crowd.seed, uniform: cfg.crowd.uniform || undefined });
      }
    } catch (e) {
      // 3a. failed: throw away what was built and put the old stage back as it was
      for (const ch of built) ch.dispose();
      disposeProps(props);
      settings.layout = prev.layout; settings.anim = prev.anim;
      if (crowdTouched) {
        if (prev.crowd) await factory.crowd.create(prev.crowd.kind, { count: prev.crowd.opts.n, mix: prev.crowd.opts.mix, seed: prev.crowd.opts.seed, uniform: prev.crowd.opts.uniform }).catch(() => {});
        else factory.crowd.clear();
      }
      throw new Error(`shot not loaded (${e.message}); the previous stage was kept`);
    }
    // 3b. succeeded: swap the new stage in
    factory.player.stop();
    if (!cfg.crowd) factory.crowd.clear();
    await this.app.replaceChars(built);
    if (this.props) { this.props.removeFromParent(); disposeProps(this.props); }
    this.props = props; if (props.children.length) this.app.scene?.add(props);
    if (!list.some((c) => c.position)) this.app.relayout();
    this.name = String(cfg.name || this.name).replace(/[^\w.-]+/g, '_').slice(0, 64) || 'shot';
    Object.assign(this.render, cfg.render || {});
    if (cfg.scene) factory.player.load(renumberScene(cfg.scene, renum, all.length));
    else factory.player.scene = null; // a shot without a timeline must not keep playing the last one
    void prev.scene;
    this.marks = (cfg.camera?.marks || []).map((m) => ({ move: 'ease', ...m, name: String(m.name ?? ''), follow: typeof m.follow === 'number' ? (renum.has(m.follow) ? renum.get(m.follow) : null) : m.follow === 'crowd' ? 'crowd' : null }));
    this.events = (cfg.events || []).map((e) => ({ ...e }));
    this.view = cfg.camera?.view && Array.isArray(cfg.camera.view.pos) ? cfg.camera.view : null;
    this.t = 0; this.fired = new Set(); this.clock = makeClock(this.events); this.simT = 0;
    this._cameraNow(0);
    say(`shot "${this.name}" ready: ${list.length} characters${cfg.crowd ? `, crowd of ${cfg.crowd.count}` : ''}, ${this.marks.length} camera marks, ${this.render.duration}s`);
  }

  // ---------------------------------------------------------------- camera marks
  _anchor(follow, out = new THREE.Vector3()) { // where a following mark is measured from
    const { chars, factory } = this.app;
    if (follow === 'crowd') {
      const ms = factory.crowd.members; out.set(0, 0, 0); if (!ms.length) return out;
      for (const m of ms) out.add(m.group.position); return out.multiplyScalar(1 / ms.length).setY(0);
    }
    const ch = typeof follow === 'number' ? chars[follow] : null;
    return ch ? out.copy(ch.group.position).setY(0) : out.set(0, 0, 0);
  }
  addMark(t, { follow = null, move = 'ease', name } = {}) {
    const { camera, controls } = this.app;
    const a = follow !== null ? this._anchor(follow) : new THREE.Vector3();
    const m = { t: +t.toFixed(2), name: name || `mark ${this.marks.length + 1}`, pos: r3(camera.position.clone().sub(a)), target: r3(controls.target.clone().sub(a)), fov: +camera.fov.toFixed(1), move, follow };
    const i = this.marks.findIndex((x) => Math.abs(x.t - m.t) < 1e-3);
    if (i >= 0) this.marks[i] = { ...m, name: this.marks[i].name }; else this.marks.push(m);
    this.marks.sort((a, b) => a.t - b.t);
    if (m.t > this.render.duration) this.render.duration = Math.ceil(m.t + 1);
    return m;
  }
  updateMark(i) { const m = this.marks[i]; if (!m) return; const n = this.addMark(m.t, { follow: m.follow, move: m.move, name: m.name }); return n; }
  _world(m) { const a = this._anchor(m.follow); return { pos: new THREE.Vector3(...m.pos).add(a), target: new THREE.Vector3(...m.target).add(a), fov: m.fov }; }
  cameraAt(t) {
    const ms = this.marks;
    if (!ms.length) return this.view ? { pos: new THREE.Vector3(...this.view.pos), target: new THREE.Vector3(...this.view.target), fov: this.view.fov || 40 } : null;
    if (t <= ms[0].t || ms.length === 1) return this._world(ms[0]);
    let i = 0; while (i < ms.length - 1 && ms[i + 1].t <= t) i++;
    if (i === ms.length - 1) return this._world(ms[i]);
    const a = ms[i], b = ms[i + 1];
    if (b.move === 'cut') return this._world(a);
    const u = (t - a.t) / Math.max(1e-6, b.t - a.t);
    const wa = this._world(a), wb = this._world(b);
    if (b.move === 'linear') { // Catmull-Rom through the neighbouring marks: keeps moving through marks
      // neighbours shape the curve only when the camera actually travels through them: a mark
      // reached by a cut (or the shot's ends) is a hard stop, so use the segment's own end instead
      const w0 = i > 0 && a.move !== 'cut' ? this._world(ms[i - 1]) : wa;
      const w3 = i + 2 < ms.length && ms[i + 2].move !== 'cut' ? this._world(ms[i + 2]) : wb;
      const cr = (p0, p1, p2, p3) => new THREE.Vector3().addScaledVector(p0, -0.5 * u ** 3 + u * u - 0.5 * u).addScaledVector(p1, 1.5 * u ** 3 - 2.5 * u * u + 1).addScaledVector(p2, -1.5 * u ** 3 + 2 * u * u + 0.5 * u).addScaledVector(p3, 0.5 * u ** 3 - 0.5 * u * u);
      return { pos: cr(w0.pos, wa.pos, wb.pos, w3.pos), target: cr(w0.target, wa.target, wb.target, w3.target), fov: wa.fov + (wb.fov - wa.fov) * u };
    }
    const e = ease(u);
    return { pos: wa.pos.lerp(wb.pos, e), target: wa.target.lerp(wb.target, e), fov: wa.fov + (wb.fov - wa.fov) * e };
  }
  _cameraNow(t) {
    const c = this.cameraAt(t); if (!c) return false;
    const { camera, controls } = this.app;
    camera.position.copy(c.pos); controls.target.copy(c.target);
    if (Math.abs(camera.fov - c.fov) > 1e-3) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
    controls.update();
    return true;
  }

  // ---------------------------------------------------------------- camera path presets
  // Generate marks for a whole move around a subject: a character (index; the camera rides with
  // them), 'crowd' (rides with the crowd) or 'stage' (fixed, around everyone). Starts at t0 and lasts
  // dur seconds. Starts from the current viewing direction so the move continues the framing.
  cameraPath(kind, { subject = 'stage', t0 = 0, dur = 6, replace = false } = {}) {
    const { chars, factory, camera, controls } = this.app;
    const follow = subject === 'stage' ? null : subject;
    // subject centre (floor) and size
    const pts = subject === 'crowd' ? factory.crowd.members.map((m) => m.group.position) : typeof subject === 'number' ? [chars[subject]?.group.position].filter(Boolean) : [...chars.map((c) => c.group.position), ...factory.crowd.members.map((m) => m.group.position)];
    const c = new THREE.Vector3(); pts.forEach((p) => c.add(p)); if (pts.length) c.multiplyScalar(1 / pts.length); c.y = 0;
    const spread = pts.reduce((a, p) => Math.max(a, Math.hypot(p.x - c.x, p.z - c.z)), 0);
    const h = typeof subject === 'number' ? (chars[subject]?.P.H || 1.7) : 1.7;
    const R = Math.max(typeof subject === 'number' ? 3.2 : 4, spread * 1.6 + 2.5), look = h * 0.62;
    const anchor = follow !== null ? this._anchor(follow) : new THREE.Vector3(); // marks are stored relative to this
    const rel = (v) => v.clone().sub(anchor);
    // current azimuth of the camera around the subject, so the move starts from the present view
    const az0 = Math.atan2(camera.position.x - c.x, camera.position.z - c.z);
    const at = (az, r, y, ty = look) => ({ pos: new THREE.Vector3(c.x + Math.sin(az) * r, y, c.z + Math.cos(az) * r), target: new THREE.Vector3(c.x, ty, c.z) });
    const keys = [];
    const push = (u, k, move = 'linear') => keys.push({ t: t0 + u * dur, ...k, move });
    switch (kind) {
      case 'orbit': case 'half orbit': {
        const span = kind === 'orbit' ? Math.PI * 2 : Math.PI, n = kind === 'orbit' ? 12 : 6;
        for (let i = 0; i <= n; i++) push(i / n, at(az0 + (span * i) / n, R, h * 0.95 + 0.6));
        break;
      }
      case 'spiral down': { // bird's-eye, spiralling down to eye level
        const n = 8;
        for (let i = 0; i <= n; i++) { const u = i / n; push(u, at(az0 + u * Math.PI * 1.25, R * (1.5 - 0.6 * u), 2 + (1 - u) * Math.max(8, R * 1.8), look * (0.6 + 0.4 * u))); }
        break;
      }
      case 'flythrough': case 'fly-by': { // skim in low from far away, pass right over the subject, climb away beyond (fly-by: keep looking at it)
        const dir = new THREE.Vector3(c.x - camera.position.x, 0, c.z - camera.position.z).normalize();
        if (!Number.isFinite(dir.x) || dir.lengthSq() < 0.5) dir.set(0, 0, -1);
        const side = new THREE.Vector3(dir.z, 0, -dir.x), L = R * 2.2;
        const prof = [[-1, 2.6, 0.35], [-0.55, 1.6, 0.25], [-0.15, 2.2, 0.1], [0.2, 3.2, -0.1], [0.6, 4.6, -0.25], [1, 6.5, -0.3]];
        prof.forEach(([s, y, sd], i) => {
          const p = c.clone().addScaledVector(dir, s * L).addScaledVector(side, sd * R); p.y = y;
          const tgt = c.clone().addScaledVector(dir, s * L + L * 0.45).setY(look * 0.8); // look ahead along the path, towards the subject
          const sub = new THREE.Vector3(c.x, look, c.z);
          if (kind === 'fly-by') tgt.copy(sub).addScaledVector(dir, (s < 0 ? 0.6 : -0.2) * R * 0.3);
          else if (s > -0.3 && s < 0.4) tgt.lerp(sub, 0.7);
          push(i / (prof.length - 1), { pos: p, target: tgt });
        });
        break;
      }
      case 'dolly in': case 'dolly out': {
        const far = at(az0, R * 1.9, h * 0.9 + 0.5), near = at(az0, R * 0.55, h * 0.85);
        const [a, b] = kind === 'dolly in' ? [far, near] : [near, far];
        push(0, a, 'ease'); push(1, b, 'ease');
        break;
      }
      case 'crane up': { // from eye level up high, keeping the subject framed (a reveal)
        push(0, at(az0, R * 0.8, 1.2, look), 'ease'); push(1, at(az0, R * 1.3, Math.max(6, R * 1.4), look * 0.4), 'ease');
        break;
      }
      case 'tracking': { // side-on, moving with the subject (rides with a character or the crowd)
        const k = at(az0, R * 0.9, h * 0.8 + 0.3);
        push(0, k, 'ease'); push(1, k, 'linear');
        break;
      }
      case 'pan': { // camera stays, sweeps across the subject
        const p = camera.position.clone(), d = c.clone().setY(look);
        const off = new THREE.Vector3(d.z - p.z, 0, -(d.x - p.x)).normalize().multiplyScalar(R * 0.8);
        push(0, { pos: p, target: d.clone().sub(off) }, 'ease'); push(1, { pos: p, target: d.clone().add(off) }, 'ease');
        break;
      }
      default: throw new Error('unknown camera path ' + kind);
    }
    if (replace) this.marks = [];
    else this.marks = this.marks.filter((m) => m.t < t0 - 1e-3 || m.t > t0 + dur + 1e-3);
    keys.forEach((k, i) => this.marks.push({ t: +k.t.toFixed(2), name: `${kind} ${i + 1}`, pos: rel(k.pos).toArray().map((x) => +x.toFixed(3)), target: rel(k.target).toArray().map((x) => +x.toFixed(3)), fov: +camera.fov.toFixed(1), move: i === 0 ? (this.marks.length ? 'ease' : 'ease') : k.move, follow }));
    this.marks.sort((a, b) => a.t - b.t);
    if (t0 + dur > this.render.duration) this.render.duration = Math.ceil(t0 + dur);
    void controls;
    return keys.length;
  }

  // ---------------------------------------------------------------- playback
  start() { // t = 0: scene timeline and crowd actions from the top
    const { factory } = this.app;
    this.t = 0; this.simT = 0; this.fired = new Set(); this.clock = makeClock(this.events); this.playing = true;
    if (factory.player.scene) factory.player.play();
    this._cameraNow(0);
  }
  stop() { this.playing = false; }
  _fire() {
    const crowd = this.app.factory.crowd;
    this.events.forEach((e, i) => {
      if (this.fired.has(i) || e.t > this.t) return;
      this.fired.add(i);
      dispatchCrowdAction(crowd, e.crowd);
    });
  }
  // live preview (from the render loop; the world itself is stepped by the app)
  step(dt) {
    if (!this.playing) return;
    this.t += dt; this._fire(); this._cameraNow(this.t);
    if (this.t >= this.render.duration) this.playing = false;
  }
  // CLI: frames on a fixed clock. The world advances only in whole 1/60 s steps (this.clock.k);
  // timed crowd actions fire on the step boundary at or after their time, before that step is
  // simulated (shotLogic.simulateTo). A frame at time t shows the world at the last whole step at
  // or before t, with the camera at exactly t. So the same frame comes out whether the render
  // started at 0 or at --from, at any frame rate.
  async _simTo(t) {
    if (!this.clock) this.clock = makeClock(this.events);
    const crowd = this.app.factory.crowd;
    await simulateTo(this.clock, t, { advance: (h) => this.app.advance(h), fire: (e) => dispatchCrowdAction(crowd, e.crowd) });
    this.simT = this.clock.k / SIM_HZ;
  }
  async frameAt(t, type = 'image/jpeg', q = 0.95) {
    await this._simTo(t);
    this.t = t; this._cameraNow(t);
    this.app.render();
    return this.app.canvas.toDataURL(type, q);
  }
  async frame(dt, type, q) { return this.frameAt(this.t + dt, type, q); } // older callers
  async seek(to) { await this._simTo(to); this.t = to; this._cameraNow(to); }
  async preroll(sec) { if (sec > 0) await this.app.advance(sec); }
}

export function download(name, text, type = 'application/json') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
