// Shots: everything needed to rebuild and render a moment of previz outside the browser UI.
//   export()  -> JSON: render settings, the characters (body, outfit, place, path, action, face),
//                the crowd (kind, count, mix, seed, uniform), the scene timeline, camera marks and
//                timed crowd actions
//   apply(cfg) rebuilds all of it (also what `node tools/render.mjs shot.json` does headlessly)
//   cameraAt(t) the camera track: marks at times, with ease / linear / cut moves, optionally riding
//                along with a character or the crowd
//   frame(dt)  advance the world deterministically and return the rendered frame (for the CLI)
import * as THREE from 'three';

export const SHOT_VERSION = 1;
export const RESOLUTIONS = { '1280×720': [1280, 720], '1920×1080': [1920, 1080], '2560×1440': [2560, 1440], '3840×2160': [3840, 2160], '1080×1920 (vertical)': [1080, 1920], '1080×1080': [1080, 1080] };

// Vector3 <-> plain arrays, recursively (paths hold vectors)
const pack = (v) => (v && v.isVector3 ? { v3: v.toArray().map((x) => +x.toFixed(4)) } : Array.isArray(v) ? v.map(pack) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x !== 'function' && !(x && x.isObject3D)).map(([k, x]) => [k, pack(x)])) : typeof v === 'number' ? +v.toFixed(5) : v);
const unpack = (v) => (v && v.v3 ? new THREE.Vector3(...v.v3) : Array.isArray(v) ? v.map(unpack) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)])) : v);
const r3 = (v) => v.toArray().map((x) => +x.toFixed(3));
const ease = (u) => u * u * (3 - 2 * u);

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
        name: ch.user.name, body: ch.body.mh ? 'realistic' : 'procedural', preset: ch.user.preset, user: ch.user, outfit: ch.outfit,
        position: [p.x, p.z], heading: THREE.MathUtils.radToDeg(ch.heading), path: ch.path, state: ch.state || 'idle',
        gesture: ch.loco.gesture || null, act: ch.loco.act || null,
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
      camera: { fov: camera.fov, marks: this.marks.map((m) => ({ ...m })) },
      events: this.events.map((e) => ({ ...e })),
    };
  }

  // ---------------------------------------------------------------- apply (rebuild)
  async apply(cfg, { onStatus } = {}) {
    if (!cfg || cfg.version > SHOT_VERSION) throw new Error('not a shot file (or a newer version)');
    const { settings, factory } = this.app;
    const say = (s) => { (onStatus || this.app.setStatus)?.(s); };
    this.stop();
    this.name = cfg.name || this.name;
    Object.assign(this.render, cfg.render || {});
    if (cfg.stage?.layout) settings.layout = cfg.stage.layout;
    if (cfg.stage?.anim) settings.anim = cfg.stage.anim;
    say('shot: clearing the stage…');
    factory.player.stop(); factory.crowd.clear();
    await this.app.clearChars();
    const list = (cfg.characters || []).filter((c) => !c.skipped);
    for (let i = 0; i < list.length; i++) {
      say(`shot: building character ${i + 1}/${list.length}…`);
      const c = unpack(list[i]);
      const ch = await this.app.spawnChar(c, i);
      if (c.position) {
        ch.placeAt(c.position[0], c.position[1], THREE.MathUtils.degToRad(c.heading || 0));
        if (c.path) ch.path = c.path;
        ch.setState(c.state || 'idle');
        ch.loco.gesture = c.gesture || null;
        if (c.act) ch.setAct(c.act);
      }
      await ch.dressed;
      if (ch.body.face) { if (c.expression) ch.body.face.setExpression(c.expression); ch.body.face.talk = c.talk || 0; }
    }
    if (!list.some((c) => c.position)) this.app.relayout();
    if (cfg.crowd) {
      say('shot: building the crowd…');
      await factory.crowd.create(cfg.crowd.kind, { count: cfg.crowd.count, mix: cfg.crowd.mix, seed: cfg.crowd.seed, uniform: cfg.crowd.uniform || undefined });
    }
    if (cfg.scene) factory.player.load(cfg.scene);
    this.marks = (cfg.camera?.marks || []).map((m) => ({ move: 'ease', ...m }));
    this.events = (cfg.events || []).map((e) => ({ ...e }));
    this.t = 0; this.fired = new Set();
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
    const ms = this.marks; if (!ms.length) return null;
    if (t <= ms[0].t || ms.length === 1) return this._world(ms[0]);
    let i = 0; while (i < ms.length - 1 && ms[i + 1].t <= t) i++;
    if (i === ms.length - 1) return this._world(ms[i]);
    const a = ms[i], b = ms[i + 1];
    if (b.move === 'cut') return this._world(a);
    const u = (t - a.t) / Math.max(1e-6, b.t - a.t);
    const wa = this._world(a), wb = this._world(b);
    if (b.move === 'linear') { // Catmull-Rom through the neighbouring marks: keeps moving through marks
      const w0 = this._world(ms[Math.max(0, i - 1)]), w3 = this._world(ms[Math.min(ms.length - 1, i + 2)]);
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

  // ---------------------------------------------------------------- playback
  start() { // t = 0: scene timeline and crowd actions from the top
    const { factory } = this.app;
    this.t = 0; this.fired = new Set(); this.playing = true;
    if (factory.player.scene) factory.player.play();
    this._cameraNow(0);
  }
  stop() { this.playing = false; }
  _fire() {
    const crowd = this.app.factory.crowd;
    this.events.forEach((e, i) => {
      if (this.fired.has(i) || e.t > this.t) return;
      this.fired.add(i);
      const a = e.crowd;
      if (a === 'goal') crowd.goal(); else if (a === 'up') crowd.stand(true); else if (a === 'down') crowd.stand(false);
      else if (a === 'go') crowd.go(); else if (a === 'halt') crowd.halt(true); else if (a === 'fwd') crowd.halt(false);
    });
  }
  // live preview (from the render loop; the world itself is stepped by the app)
  step(dt) {
    if (!this.playing) return;
    this.t += dt; this._fire(); this._cameraNow(this.t);
    if (this.t >= this.render.duration) this.playing = false;
  }
  // CLI: advance exactly one output frame and hand back the picture
  async frame(dt, type = 'image/jpeg', q = 0.95) {
    const n = Math.max(1, Math.round(dt * 60)), h = dt / n;
    for (let k = 0; k < n; k++) { await this.app.advance(h); this.t += h; this._fire(); }
    this._cameraNow(this.t);
    this.app.render();
    return this.app.canvas.toDataURL(type, q);
  }
  async seek(to) { while (this.t < to - 1e-6) { const h = Math.min(1 / 60, to - this.t); await this.app.advance(h); this.t += h; this._fire(); } this._cameraNow(this.t); }
  async preroll(sec) { if (sec > 0) await this.app.advance(sec); }
}

export function download(name, text, type = 'application/json') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
