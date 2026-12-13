// Pure shot logic (no three.js, no DOM), shared by the app and the regression tests:
//   validateShot(cfg)        every problem in a shot file, checked before anything is touched
//   renumberScene(...)       actor references after skipped (imported GLB) characters are dropped
//   simulateTo / fireDue     the fixed 60 Hz simulation clock and when timed events fire on it
//   dispatchCrowdAction      the crowd action names used in shot files
export const SHOT_VERSION = 1;
export const SIM_HZ = 60;
export const CROWD_ACTIONS = ['goal', 'up', 'down', 'go', 'halt', 'fwd'];
export const MOVES = ['ease', 'linear', 'cut'];

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const vec = (a, n) => Array.isArray(a) && a.length === n && a.every(fin);

// Returns a list of problems ("path: what is wrong"); an empty list means the file can be loaded.
// Optional fields stay optional, so files written by earlier versions of the app still load.
export function validateShot(cfg, { crowdKinds = null } = {}) {
  const errs = [];
  const bad = (path, msg) => errs.push(`${path}: ${msg}`);
  if (!isObj(cfg)) return ['shot: not a JSON object'];
  if (!Number.isInteger(cfg.version) || cfg.version < 1) bad('version', 'missing (not a shot file)');
  else if (cfg.version > SHOT_VERSION) bad('version', `${cfg.version} is newer than this app (${SHOT_VERSION})`);
  if (cfg.name !== undefined && typeof cfg.name !== 'string' && !fin(cfg.name)) bad('name', 'must be text');

  // render settings
  if (!isObj(cfg.render)) bad('render', 'missing or not an object');
  else {
    const R = cfg.render;
    const num = (k, lo, hi, int = false) => { if (R[k] === undefined) return; if (!fin(R[k]) || R[k] < lo || R[k] > hi || (int && !Number.isInteger(R[k]))) bad(`render.${k}`, `must be ${int ? 'a whole number' : 'a number'} from ${lo} to ${hi}`); };
    num('width', 16, 8192, true); num('height', 16, 8192, true);
    num('fps', 1, 240); num('duration', 0.01, 3600); num('preroll', 0, 60);
    if (R.quality !== undefined && typeof R.quality !== 'string') bad('render.quality', 'must be text');
  }
  if (cfg.stage !== undefined && cfg.stage !== null && !isObj(cfg.stage)) bad('stage', 'must be an object');

  // characters
  if (cfg.characters !== undefined && !Array.isArray(cfg.characters)) bad('characters', 'must be a list');
  else (cfg.characters || []).forEach((c, i) => {
    const p = `characters[${i}]`;
    if (!isObj(c)) return bad(p, 'must be an object');
    if (c.skipped) return;
    if (c.user !== undefined && !isObj(c.user)) bad(`${p}.user`, 'must be an object');
    const preset = c.preset ?? c.user?.preset;
    if (typeof preset !== 'string' || !preset) bad(`${p}.preset`, 'missing');
    if (c.outfit !== undefined && c.outfit !== null && !isObj(c.outfit)) bad(`${p}.outfit`, 'must be an object');
    if (c.position !== undefined && !vec(c.position, 2)) bad(`${p}.position`, 'must be [x, z] numbers');
    if (c.heading !== undefined && !fin(c.heading)) bad(`${p}.heading`, 'must be a number');
    if (c.path !== undefined && c.path !== null && !(isObj(c.path) && typeof c.path.type === 'string')) bad(`${p}.path`, 'must be an object with a type');
    for (const k of ['state', 'gesture', 'act', 'walkStyle', 'expression', 'body', 'name']) if (c[k] !== undefined && c[k] !== null && typeof c[k] !== 'string') bad(`${p}.${k}`, 'must be text');
    if (c.talk !== undefined && !fin(c.talk)) bad(`${p}.talk`, 'must be a number');
    if (c.actPhase !== undefined && c.actPhase !== null && !fin(c.actPhase)) bad(`${p}.actPhase`, 'must be a number');
    if (c.seat !== undefined && c.seat !== null && typeof c.seat !== 'boolean') bad(`${p}.seat`, 'must be true or false');
  });

  // camera
  if (!isObj(cfg.camera)) bad('camera', 'missing or not an object');
  else {
    const C = cfg.camera;
    if (C.fov !== undefined && !(fin(C.fov) && C.fov > 1 && C.fov < 179)) bad('camera.fov', 'must be 1–179');
    if (C.view !== undefined && C.view !== null && !(isObj(C.view) && vec(C.view.pos, 3) && vec(C.view.target, 3) && (C.view.fov === undefined || fin(C.view.fov)))) bad('camera.view', 'needs pos and target as [x, y, z]');
    if (C.marks !== undefined && !Array.isArray(C.marks)) bad('camera.marks', 'must be a list');
    else (C.marks || []).forEach((m, i) => {
      const p = `camera.marks[${i}]`;
      if (!isObj(m)) return bad(p, 'must be an object');
      if (!fin(m.t) || m.t < 0) bad(`${p}.t`, 'must be a time ≥ 0');
      if (!vec(m.pos, 3)) bad(`${p}.pos`, 'must be [x, y, z] numbers');
      if (!vec(m.target, 3)) bad(`${p}.target`, 'must be [x, y, z] numbers');
      if (m.fov !== undefined && !(fin(m.fov) && m.fov > 1 && m.fov < 179)) bad(`${p}.fov`, 'must be 1–179');
      if (m.move !== undefined && !MOVES.includes(m.move)) bad(`${p}.move`, `must be one of ${MOVES.join(', ')}`);
      if (m.follow !== undefined && m.follow !== null && m.follow !== 'crowd' && !(Number.isInteger(m.follow) && m.follow >= 0)) bad(`${p}.follow`, 'must be null, "crowd" or a character number');
    });
  }

  // timed crowd actions
  if (cfg.events !== undefined && !Array.isArray(cfg.events)) bad('events', 'must be a list');
  else (cfg.events || []).forEach((e, i) => {
    if (!isObj(e)) return bad(`events[${i}]`, 'must be an object');
    if (!fin(e.t) || e.t < 0) bad(`events[${i}].t`, 'must be a time ≥ 0');
    if (!CROWD_ACTIONS.includes(e.crowd)) bad(`events[${i}].crowd`, `must be one of ${CROWD_ACTIONS.join(', ')}`);
  });

  // crowd
  if (cfg.crowd !== undefined && cfg.crowd !== null) {
    const W = cfg.crowd;
    if (!isObj(W)) bad('crowd', 'must be an object or null');
    else {
      if (typeof W.kind !== 'string' || (crowdKinds && !crowdKinds.includes(W.kind))) bad('crowd.kind', `unknown crowd kind "${W.kind}"`);
      if (W.count !== undefined && !(Number.isInteger(W.count) && W.count >= 1 && W.count <= 200)) bad('crowd.count', 'must be a whole number from 1 to 200');
      if (W.mix !== undefined && W.mix !== null && typeof W.mix !== 'string') bad('crowd.mix', 'must be text');
      if (W.seed !== undefined && W.seed !== null && !fin(W.seed)) bad('crowd.seed', 'must be a number');
      if (W.uniform !== undefined && W.uniform !== null && typeof W.uniform !== 'string') bad('crowd.uniform', 'must be a colour');
    }
  }

  // scene timeline
  if (cfg.scene !== undefined && cfg.scene !== null) {
    const S = cfg.scene;
    if (!isObj(S)) bad('scene', 'must be an object or null');
    else {
      if (S.actors !== undefined && !(Array.isArray(S.actors) && S.actors.every(isObj))) bad('scene.actors', 'must be a list of objects');
      if (S.camera !== undefined && !(Array.isArray(S.camera) && S.camera.every(isObj))) bad('scene.camera', 'must be a list of objects');
    }
  }
  return errs;
}

// Actor references in a scene timeline (actor `who`, event `look`, camera `to: 'actor:N'`) after
// the characters at the indexes missing from `renum` were dropped. `renum` maps old index -> new
// index for the characters that were kept; `total` is how many there were originally. References
// to dropped characters are removed (actors), cleared (gaze) or replaced by a fixed target
// (camera); everything else is renumbered.
export function renumberScene(scene, renum, total) {
  if (!scene || !renum) return scene;
  const dropped = (total ?? renum.size) > renum.size;
  const moved = [...renum].some(([a, b]) => a !== b);
  if (!dropped && !moved) return scene;
  const map = (i) => (renum.has(i) ? renum.get(i) : null);
  const sc = JSON.parse(JSON.stringify(scene));
  sc.actors = (sc.actors || []).filter((a) => typeof a.who !== 'number' || map(a.who) !== null).map((a) => ({
    ...a, who: typeof a.who === 'number' ? map(a.who) : a.who,
    events: (a.events || []).map((e) => {
      if (typeof e.look !== 'number') return e;
      const n = map(e.look); const { look, ...rest } = e; void look;
      return n === null ? rest : { ...e, look: n };
    }),
  }));
  if (Array.isArray(sc.camera)) sc.camera = sc.camera.map((c) => {
    if (typeof c.to !== 'string' || !c.to.startsWith('actor:')) return c;
    const n = map(+c.to.slice(6));
    return n === null ? { ...c, to: [0, 1, 0] } : { ...c, to: 'actor:' + n };
  });
  return sc;
}

// ---------------------------------------------------------------- fixed-step clock + events
// clock: { k: steps taken (time = k / SIM_HZ), events: [{ t, ... }] sorted by t, fired: Set<index> }
// Before every step from boundary k, all events due at or before k / SIM_HZ fire, in time order.
// So an event fires on the same step however the render is split (full, --from, any fps).
export function makeClock(events = []) {
  return { k: 0, fired: new Set(), events: events.map((e, i) => ({ e, i })).sort((a, b) => a.e.t - b.e.t || a.i - b.i).map((x) => x.e) };
}
export function fireDue(clock, fire) {
  const now = clock.k;
  clock.events.forEach((e, i) => {
    if (clock.fired.has(i) || e.t * SIM_HZ > now + 1e-6) return;
    clock.fired.add(i); fire(e, now);
  });
}
// Advance to the last whole step at or before time t (never past it).
export async function simulateTo(clock, t, { advance, fire }) {
  const target = Math.floor(t * SIM_HZ + 1e-6);
  fireDue(clock, fire);
  while (clock.k < target) {
    await advance(1 / SIM_HZ);
    clock.k++;
    fireDue(clock, fire);
  }
}

export function dispatchCrowdAction(crowd, a) {
  switch (a) {
    case 'goal': crowd.goal(); break;
    case 'up': crowd.stand(true); break;
    case 'down': crowd.stand(false); break;
    case 'go': crowd.go(); break;
    case 'halt': crowd.halt(true); break;
    case 'fwd': crowd.halt(false); break;
    default: throw new Error('unknown crowd action ' + a);
  }
}
