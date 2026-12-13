// Crowd factory: groups of lightweight characters (no cloth simulation, no ragdoll, coarse body)
// with a behaviour each. Built on a "lot" of its own beside the main stage.
//   walk      people walking together round a loop, in a loose group
//   crossing  two groups waiting on opposite pavements, crossing a zebra on the walk signal
//   march     a march past: rows and columns in uniform, in step, round a parade square
//   school    school children in uniform walking in pairs behind their teacher
//   park      people of every age in a park: strolling, couples, kids running, benches, chatting
//   stadium   spectators seated in a stand, clapping, talking and cheering; Goal! / stand up
import * as THREE from 'three';
import { fromSpec } from './spec.js';
import { separateCharacters } from '../character/character.js';

export const CROWDS = {
  walk: { label: 'Walking together', count: 12, mix: 'mixed', note: 'A loose group walking round a loop.' },
  crossing: { label: 'Road crossing', count: 16, mix: 'mixed', note: 'Two groups wait at the kerbs and cross from opposite sides when the signal turns green.' },
  march: { label: 'March past', count: 16, mix: 'adults', note: 'Columns in uniform, in step, round a parade square. Halt / forward.' },
  school: { label: 'School children', count: 14, mix: 'kids', note: 'Children in uniform walking in pairs behind their teacher.' },
  park: { label: 'People in a park', count: 18, mix: 'mixed', note: 'Strollers, couples, the elderly, children running, people on benches and chatting.' },
  stadium: { label: 'Stadium stand', count: 30, mix: 'mixed', note: 'Seated spectators clapping, talking and cheering. Goal! / everyone up.' },
};
export const MIXES = ['mixed', 'adults', 'young adults', 'elderly', 'kids', 'men', 'women'];

// ---------------------------------------------------------------- random helpers
function rng(seed) { let a = seed >>> 0 || 1; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pickR = (r, a) => a[Math.floor(r() * a.length) % a.length];
const range = (r, a, b) => a + (b - a) * r();

// average texture colour of garments that get dyed (so a tint can reach the colour asked for)
const TEX_AVG = { namuhekam_male_polo_shirt: 145, 'toigo_basic_tucked_t-shirt': 131, toigo_wool_pants: 60, cortu_jeans_shorts: 26, toigo_tiered_mini_skirt: 61, male_worksuit01: 88, toigo_male_suit_3: 50, toigo_mj_cloth_shoes: 38, 'elvs_crude_t-shirt_male': 165, 'joepal_crude_t-shirt_female': 132, female_sportsuit01: 126, jujube_newsboy_cap: 90, toigo_shift_dress: 120 };
function dye(ch, slot, hex, max = 3.2) {
  const m = ch.body.proxies?.['clothes-' + slot]; if (!m) return;
  const avg = TEX_AVG[m.userData.asset] || 128, g = Math.min(max, 200 / avg);
  m.material.color.set(hex).multiplyScalar(g);
}

const LOOKS_IN = ['south indian', 'south indian', 'north indian', 'indian', 'indian', 'bengali', 'sri lankan', 'northeast indian'];
const LOOKS_ANY = ['east asian', 'european', 'african', 'middle eastern', 'latino'];
const PALETTE = ['#ffffff', '#ffffff', '#c23b3b', '#3b6fc2', '#e0b030', '#3a9a5b', '#7a4fa8', '#e07a30', '#2a2a2a', '#d8c8a8', '#a0505a'];

function person(r, { age, sex, look }) {
  const kid = age < 13, old = age > 58;
  const male = sex >= 0.5;
  const hair = kid ? (male ? pickR(r, ['short', 'crop', 'side']) : pickR(r, ['braid', 'ponytail', 'long', 'bob'])) :
    male ? pickR(r, old ? ['short', 'none', 'side', 'buzz'] : ['short', 'crop', 'side', 'buzz', 'short']) : pickR(r, old ? ['bob', 'ponytail', 'long bob'] : ['long', 'ponytail', 'braid', 'bob', 'long bob', 'long']);
  const hairColor = age > 66 ? pickR(r, ['#a9a49e', '#dcd8d2', '#8a8580']) : age > 48 ? pickR(r, ['#16100c', '#5d5853', '#2e1d12']) : pickR(r, ['#16100c', '#16100c', '#2e1d12', '#4a3020', '#16100c']);
  return {
    age, sex, look: look || (r() < 0.82 ? pickR(r, LOOKS_IN) : pickR(r, LOOKS_ANY)),
    skin: range(r, 0.25, 0.85), fat: kid ? range(r, 0.2, 0.5) : range(r, 0.12, 0.8), muscle: range(r, 0.2, 0.7), belly: kid ? 0.25 : range(r, 0.15, old ? 0.8 : 0.6),
    height: undefined, hair, hairColor, eyes: pickR(r, ['brown', 'brown', 'brownlight', 'brown']),
    expression: pickR(r, ['neutral', 'neutral', 'smile', 'neutral', 'thinking']),
  };
}
function casual(r, p) {
  const male = p.sex >= 0.5, kid = p.age < 13, w = [], tints = {};
  if (male) {
    if (!kid && r() < 0.25) w.push(pickR(r, ['male_casualsuit01', 'male_casualsuit02', 'male_casualsuit04', 'male_casualsuit06', 'toigo_male_suit_3']));
    else { w.push(pickR(r, ['elvs_crude_t-shirt_male', 'namuhekam_male_polo_shirt', kid ? 'namuhekam_male_polo_shirt' : 'toigo_fisherman_sweater'])); w.push(pickR(r, kid ? ['cortu_jeans_shorts', 'cortu_cargo_pants'] : ['cortu_cargo_pants', 'toigo_wool_pants', 'toigo_wool_pants', 'cortu_jeans_shorts'])); }
    w.push(pickR(r, kid ? ['toigo_mj_cloth_shoes', 'shoes02'] : ['shoes01', 'shoes02', 'shoes03', 'shoes04', 'shoes05', 'toigo_ankle_boots_male', 'shoes06']));
  } else {
    const d = r();
    if (d < 0.4) w.push(pickR(r, kid ? ['toigo_shift_dress', 'toigo_halter_dress_knee_length', 'toigo_dress_with_tiered_skirt'] : ['toigo_shift_dress', 'toigo_halter_dress_midi', 'toigo_keyhole_neck_dress', 'toigo_camisole_dress_with_full_skirt', 'toigo_halter_dress_knee_length']));
    else if (!kid && d < 0.6) w.push(pickR(r, ['female_casualsuit01', 'female_casualsuit02', 'toigo_female_suit', 'female_sportsuit01']));
    else { w.push(pickR(r, ['joepal_crude_t-shirt_female', 'toigo_basic_tucked_t-shirt', kid ? 'toigo_basic_tucked_t-shirt' : 'toigo_keyhole_tank_top'])); w.push(pickR(r, kid ? ['toigo_tiered_skirt', 'cortu_jeans_shorts'] : ['toigo_long_full_skirt', 'toigo_harem_pants', 'toigo_wool_pants', 'toigo_tiered_skirt'])); }
    w.push(pickR(r, kid ? ['toigo_mj_cloth_shoes', 'toigo_ballet_flats'] : ['toigo_ballet_flats', 'toigo_ballet_flats_with_bows', 'toigo_ankle_boots_female', 'cortu_t-bar', 'shoes02']));
  }
  if (r() < 0.6) tints.top = pickR(r, PALETTE);
  if (r() < 0.4) tints.dress = pickR(r, PALETTE);
  if (p.age > 50 && r() < 0.2) w.push(pickR(r, ['kwnet_at_optical_glasses', 'spamrakuen_tbm_glasses_frames_01', 'frankyaye_glasses_library_male']));
  return { wear: w, tints };
}
function ageFor(r, mix) {
  switch (mix) {
    case 'kids': return Math.round(range(r, 5, 12));
    case 'elderly': return Math.round(range(r, 60, 80));
    case 'young adults': return Math.round(range(r, 17, 30));
    case 'adults': case 'men': case 'women': return Math.round(range(r, 18, 60));
    default: { const x = r(); return x < 0.18 ? Math.round(range(r, 5, 12)) : x < 0.3 ? Math.round(range(r, 13, 18)) : x < 0.82 ? Math.round(range(r, 19, 58)) : Math.round(range(r, 59, 80)); }
  }
}
const sexFor = (r, mix) => (mix === 'men' ? 1 : mix === 'women' ? 0 : r() < 0.5 ? 1 : 0);

// ---------------------------------------------------------------- closed routes (arc length)
class Route {
  constructor(pts) {
    this.p = pts; this.cum = [0];
    for (let i = 1; i <= pts.length; i++) this.cum.push(this.cum[i - 1] + pts[i % pts.length].distanceTo(pts[i - 1]));
    this.len = this.cum[pts.length];
  }
  at(s, out = {}) {
    s = ((s % this.len) + this.len) % this.len;
    let lo = 0, hi = this.p.length;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= s) lo = m; else hi = m; }
    const a = this.p[lo], b = this.p[(lo + 1) % this.p.length], t = (s - this.cum[lo]) / (this.cum[lo + 1] - this.cum[lo] || 1);
    out.p = (out.p || new THREE.Vector3()).lerpVectors(a, b, t);
    out.t = (out.t || new THREE.Vector3()).subVectors(b, a).normalize();
    out.n = (out.n || new THREE.Vector3()).set(out.t.z, 0, -out.t.x); // left of travel (+x side when heading +z)
    return out;
  }
  static stadium(c, half, r, n = 96) { // straights along x, round ends; anticlockwise seen from above
    const pts = [], L = 2 * half + Math.PI * r;
    for (let i = 0; i < n; i++) {
      let s = (i / n) * 2 * L, p;
      if (s < 2 * half) p = new THREE.Vector3(-half + s, 0, -r);
      else if ((s -= 2 * half) < Math.PI * r) { const a = -Math.PI / 2 + s / r; p = new THREE.Vector3(half + Math.cos(a) * r, 0, Math.sin(a) * r); }
      else if ((s -= Math.PI * r) < 2 * half) p = new THREE.Vector3(half - s, 0, r);
      else { s -= 2 * half; const a = Math.PI / 2 + s / r; p = new THREE.Vector3(-half + Math.cos(a) * r, 0, Math.sin(a) * r); }
      pts.push(p.add(c));
    }
    return new Route(pts);
  }
}

// ---------------------------------------------------------------- props
const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...o });
function box(g, w, h, d, x, y, z, color, ry = 0) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color)); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; g.add(m); return m; }
function flat(g, w, d, x, z, color, y = 0.004, tex = null) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color, roughness: 0.95, map: tex })); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true; g.add(m); return m; }
function obstacle(m) { const b = new THREE.Box3().setFromObject(m), c = b.getCenter(new THREE.Vector3()), h = b.getSize(new THREE.Vector3()).multiplyScalar(0.5); const quat = new THREE.Quaternion(); return { center: c, half: h, quat, qinv: quat.clone() }; }
function tree(g, x, z, s = 1) {
  const t = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * s, 0.16 * s, 2.2 * s, 10), mat('#6a4a32')); t.position.set(x, 1.1 * s, z); t.castShadow = true; g.add(t);
  const c = new THREE.Mesh(new THREE.IcosahedronGeometry(1.25 * s, 1), mat('#4f7a3c', { flatShading: true })); c.position.set(x, 2.75 * s, z); c.castShadow = true; g.add(c);
  return { center: new THREE.Vector3(x, 1, z), half: new THREE.Vector3(0.25 * s, 1, 0.25 * s), quat: new THREE.Quaternion(), qinv: new THREE.Quaternion() };
}
function stripes(w, h, n, a, b) { const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d'); for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? b : a; g.fillRect((i * 256) / n, 0, 256 / n + 1, 64); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }

// ---------------------------------------------------------------- the director
export class Crowd {
  constructor(app) {
    this.app = app; this.members = []; this.kind = null; this.t = 0; this.busy = false;
    this.C = new THREE.Vector3(0, 0, 24); // the lot, clear of the main stage
    this.props = new THREE.Group(); this.props.name = 'CrowdProps';
    this.obstacles = []; this.queue = [];
  }
  // run fn after `sec` of crowd time (not wall time, so captures stepping faster than real time agree)
  later(sec, fn) { this.queue.push({ at: this.t + sec, fn }); }
  get active() { return this.members.length > 0; }

  clear() {
    for (const m of this.members) m.dispose();
    this.members.length = 0; this.kind = null; this.obstacles = []; this.queue = []; this.standing = false; this.halted = false;
    this.props.parent?.remove(this.props);
    this.props.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.(); });
    this.props = new THREE.Group(); this.props.name = 'CrowdProps';
    this._light(false);
  }

  _light(on) {
    const sun = this.app.sun; if (!sun) return;
    if (!this._sun0) this._sun0 = { p: sun.position.clone(), t: sun.target.position.clone(), e: sun.shadow.camera.right };
    const c = on ? this.C : this._sun0.t, sc = sun.shadow.camera, e = on ? 15 : this._sun0.e;
    sun.target.position.copy(c); sun.position.copy(c).add(on ? new THREE.Vector3(5, 10, 6) : this._sun0.p.clone().sub(this._sun0.t));
    sc.left = -e; sc.right = e; sc.top = e; sc.bottom = -e; sc.far = on ? 40 : 30; sc.updateProjectionMatrix();
  }

  async _spawn(spec, extra = {}) {
    const ch = await this.app.spawnLite(fromSpec(spec), this.members.length + 1);
    ch.crowd = { ...extra };
    ch.others = this.members; ch.obstacles = this.obstacles;
    ch.loco.walkSpeed *= extra.pace ?? 1;
    this.members.push(ch);
    return ch;
  }

  // build a crowd (await it); opts: { count, mix, seed, uniform }
  async create(kind, opts = {}) {
    if (this.busy) return; this.busy = true;
    try {
      this.clear();
      const def = CROWDS[kind]; this.kind = kind; this.t = 0;
      const n = Math.max(2, Math.min(80, opts.count ?? def.count)), mix = opts.mix || def.mix, r = rng(opts.seed ?? 7);
      this.opts = { ...opts, n, mix };
      this.app.scene.add(this.props); this._light(true);
      const status = (i) => this.app.setStatus?.(`crowd: building ${i}/${n} (${def.label})…`);
      const t0 = performance.now(); this.warn = '';
      await this[`_make_${kind}`](n, mix, r, status, opts);
      for (const m of this.members) m.attach(this.app.scene, null);
      this._view(kind);
      this.app.setStatus?.(`crowd: ${n} people, ${def.label.toLowerCase()} — built in ${((performance.now() - t0) / 1000).toFixed(1)} s${this.warn ? ' — ' + this.warn : ''}`);
    } finally { this.busy = false; }
  }

  _view(kind) { // frame the crowd: look at its centre from a side suited to the behaviour
    const { camera, controls } = this.app;
    const c = new THREE.Vector3(); let n = 0;
    for (const m of this.members) { c.add(m.group.position); n++; }
    if (n) c.multiplyScalar(1 / n); else c.copy(this.C);
    const spread = Math.max(2, ...this.members.map((m) => Math.hypot(m.group.position.x - c.x, m.group.position.z - c.z)));
    const o = { walk: [-0.55, 0.45, -1], crossing: [0.75, 0.55, -1], march: [-0.35, 0.35, -1], school: [-0.6, 0.4, -1], park: [0, 0.6, -1], stadium: [0.15, 0.25, -1] }[kind] || [0, 0.5, -1];
    const d = Math.max(7, spread * 2.4) * (kind === 'park' ? 1.25 : 1);
    const dir = new THREE.Vector3(o[0], 0, o[2]).normalize();
    controls.target.set(c.x, kind === 'stadium' ? 1.4 : 0.85, c.z);
    camera.position.set(c.x + dir.x * d, Math.max(2.2, d * o[1]), c.z + dir.z * d);
    controls.update?.();
  }

  // ------------------------------------------------ walk together
  async _make_walk(n, mix, r, status) {
    this.route = Route.stadium(this.C, 6, 4.5);
    flat(this.props, 2 * 6 + 2 * 4.5 + 3, 2 * 4.5 + 3, this.C.x, this.C.z, '#b9b2a4', 0.002);
    const cols = n <= 6 ? 2 : n <= 15 ? 3 : 4;
    this.speed = 1.15; this.lead = 0;
    for (let i = 0; i < n; i++) {
      status(i + 1);
      const p = person(r, { age: ageFor(r, mix), sex: sexFor(r, mix) });
      const row = Math.floor(i / cols), col = i % cols;
      const ch = await this._spawn({ ...p, ...casual(r, p) }, { lat: (col - (cols - 1) / 2) * 0.95 + range(r, -0.18, 0.18), back: row * 1.05 + range(r, -0.2, 0.2) });
      this._placeOnRoute(ch);
    }
  }
  _placeOnRoute(ch) {
    const a = this.route.at(this.lead - ch.crowd.back);
    ch.placeAt(a.p.x + a.n.x * ch.crowd.lat, a.p.z + a.n.z * ch.crowd.lat, Math.atan2(a.t.x, a.t.z));
    ch.path = { type: 'steer', target: new THREE.Vector3().copy(ch.group.position), dir: a.t.clone(), speed: this.speed };
    ch.loco.speed = this.speed;
  }
  _formation(dt) {
    this.lead += this.speed * dt;
    const a = {};
    for (const m of this.members) {
      if (m.crowd.role === 'teacher' && m.crowd.lat === undefined) continue;
      this.route.at(this.lead - m.crowd.back, a);
      const p = m.path; if (p.type !== 'steer') continue;
      p.target.set(a.p.x + a.n.x * m.crowd.lat, 0, a.p.z + a.n.z * m.crowd.lat);
      if (this.speed > 0.01) { p.dir.copy(a.t); p.speed = this.speed; } else { p.dir = null; p.speed = 0; }
    }
  }
  _update_walk(dt) { this._formation(dt); }

  // ------------------------------------------------ march past
  async _make_march(n, mix, r, status, opts) {
    this.route = Route.stadium(this.C, 7, 5, 128);
    flat(this.props, 2 * 7 + 2 * 5 + 4, 2 * 5 + 4, this.C.x, this.C.z, '#9d9a90', 0.002);
    flat(this.props, 6, 1.6, this.C.x, this.C.z + 6.6 + 1.4, '#7a2a2a', 0.006); // a reviewing carpet beside the route
    const cols = n <= 6 ? 2 : n <= 12 ? 3 : 4;
    const color = opts.uniform || '#3d4a2c';
    this.speed = 1.3; this.lead = 0; this.halted = false;
    const women = mix === 'women', both = mix === 'mixed';
    for (let i = 0; i < n; i++) {
      status(i + 1);
      const sex = women ? 0 : both ? (i % 2 ? 0 : 1) : 1;
      const p = { ...person(r, { age: Math.round(range(r, 20, 34)), sex }), fat: 0.3, muscle: 0.6, belly: 0.2, height: sex ? 1.76 : 1.66, hair: sex ? 'buzz' : 'bob', hairColor: '#16100c', expression: 'neutral' };
      const ch = await this._spawn({ ...p, wear: ['male_worksuit01', 'culturalibre_hero_boots_1', 'jujube_newsboy_cap'] }, { lat: ((i % cols) - (cols - 1) / 2) * 0.85, back: Math.floor(i / cols) * 1.1 });
      dye(ch, 'suit', color); dye(ch, 'hat', color, 2); dye(ch, 'shoes', '#151515');
      this._placeOnRoute(ch);
    }
    for (const m of this.members) { if (m.mocap) { m.mocap.phase = 0; m.mocap.time = 0; } }
  }
  _update_march(dt) {
    this._formation(dt);
    // in step: everyone takes the stride phase of the right marker (same height, same speed)
    const lead = this.members[0]?.mocap;
    if (lead) for (const m of this.members) if (m.mocap && m !== this.members[0]) m.mocap.phase += (lead.phase - m.mocap.phase) * Math.min(1, dt * 6);
  }

  // ------------------------------------------------ school children
  async _make_school(n, mix, r, status, opts) {
    this.route = Route.stadium(this.C, 6, 4);
    flat(this.props, 22, 13, this.C.x, this.C.z, '#b9b2a4', 0.002);
    const shirt = '#f4f4f0', pants = opts.uniform || '#25304d';
    this.speed = 0.95; this.lead = 0;
    status(1);
    const tp = person(r, { age: Math.round(range(r, 28, 50)), sex: 0 });
    const teacher = await this._spawn({ ...tp, wear: ['toigo_female_suit', 'toigo_ballet_flats'], tints: { suit: '#6a5040' }, expression: 'smile' }, { role: 'teacher', lat: 1.2, back: -1.2 });
    this._placeOnRoute(teacher);
    for (let i = 0; i < n - 1; i++) {
      status(i + 2);
      const boy = r() < 0.5, age = Math.round(range(r, 6, 11));
      const p = person(r, { age, sex: boy ? 1 : 0 });
      p.hairColor = '#16100c'; p.expression = pickR(r, ['smile', 'neutral', 'smile', 'laugh']);
      const wear = boy ? ['namuhekam_male_polo_shirt', r() < 0.5 ? 'cortu_jeans_shorts' : 'toigo_wool_pants', 'toigo_mj_cloth_shoes'] : ['toigo_basic_tucked_t-shirt', 'toigo_tiered_mini_skirt', 'toigo_mj_cloth_shoes'];
      const ch = await this._spawn({ ...p, wear }, { lat: (i % 2 ? -0.36 : 0.36), back: Math.floor(i / 2) * 0.85 + range(r, -0.1, 0.1) });
      dye(ch, 'top', shirt); dye(ch, 'bottom', pants, 4); dye(ch, 'shoes', '#121212');
      this._placeOnRoute(ch);
    }
  }
  _update_school(dt) { this._formation(dt); }

  // ------------------------------------------------ road crossing
  async _make_crossing(n, mix, r, status) {
    const C = this.C, g = this.props;
    this.road = { half: 3.5, kerb: 3.5 };
    flat(g, 40, 7, C.x, C.z, '#3a3a3c', 0.003); // tarmac
    flat(g, 40, 4, C.x, C.z - 5.5, '#b9b2a4', 0.003); flat(g, 40, 4, C.x, C.z + 5.5, '#b9b2a4', 0.003); // pavements
    box(g, 40, 0.14, 0.2, C.x, 0.07, C.z - 3.6, '#8f8a80'); box(g, 40, 0.14, 0.2, C.x, 0.07, C.z + 3.6, '#8f8a80'); // kerbs
    for (let i = -6; i <= 6; i++) flat(g, 0.5, 0.12, C.x + i * 3, C.z, '#e8e4d8', 0.006); // centre line
    const zt = stripes(1, 1, 1, '#ece8dc', '#ece8dc');
    for (let i = 0; i < 9; i++) flat(g, 4.2, 0.42, C.x, C.z - 3.2 + i * 0.8, '#ece8dc', 0.007, zt); // zebra bars
    this.signals = [];
    for (const s of [-1, 1]) {
      const pole = box(g, 0.1, 2.4, 0.1, C.x + 2.6 * s, 1.2, C.z + 3.9 * s, '#2b2b2b');
      const head = box(g, 0.3, 0.55, 0.22, C.x + 2.6 * s, 2.3, C.z + 3.9 * s, '#1a1a1a');
      const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.1, 16), new THREE.MeshStandardMaterial({ color: '#300', emissive: '#f22', emissiveIntensity: 1.5 }));
      lamp.position.set(C.x + 2.6 * s, 2.3, C.z + 3.9 * s - 0.115 * s); lamp.rotation.y = s > 0 ? 0 : Math.PI; g.add(lamp); this.signals.push(lamp);
      void pole; void head;
    }
    const half = Math.ceil(n / 2);
    for (let i = 0; i < n; i++) {
      status(i + 1);
      const side = i < half ? -1 : 1, j = side < 0 ? i : i - half;
      const p = person(r, { age: ageFor(r, mix), sex: sexFor(r, mix) });
      const ch = await this._spawn({ ...p, ...casual(r, p) }, { side, pace: range(r, 0.85, 1.15) * (p.age > 62 ? 0.75 : 1) });
      this._walkStyle(ch, p.age > 64 ? 'walk_old' : p.age > 15 && p.age < 40 && r() < 0.2 ? 'walk_texting' : null);
      const spot = this._kerbSpot(side, j, half, r);
      ch.placeAt(spot.x, spot.z, side < 0 ? 0 : Math.PI);
      ch.path = { type: 'still' }; ch.setState('idle');
    }
    this.phase = 'wait'; this.phaseT = 0; this.cycle = 0;
  }
  _kerbSpot(side, j, n, r) {
    const cols = Math.min(5, Math.max(2, Math.ceil(n / 2)));
    return { x: this.C.x + ((j % cols) - (cols - 1) / 2) * 0.8 + range(r, -0.15, 0.15), z: this.C.z + side * (4.25 + Math.floor(j / cols) * 0.75 + range(r, 0, 0.2)) };
  }
  _signal(green) { for (const l of this.signals) { l.material.emissive.set(green ? '#2f4' : '#f22'); } }
  _update_crossing(dt) {
    this.phaseT += dt;
    if (this.phase === 'wait' && this.phaseT > (this.cycle ? 4 : 2.5)) this.go();
    else if (this.phase === 'walk') {
      const done = this.members.every((m) => m.path.type === 'still');
      if (this.phaseT > 3.5) this._signal(false);
      if (done || this.phaseT > 22) { this.phase = 'wait'; this.phaseT = 0; this.cycle++; this._signal(false); }
    }
  }
  go() { // walk signal: everyone crosses to the other pavement
    if (this.kind !== 'crossing') return;
    this.phase = 'walk'; this.phaseT = 0; this._signal(true);
    const r = rng(this.cycle * 31 + 5), counts = { '-1': 0, '1': 0 }, n = Math.ceil(this.members.length / 2);
    for (const m of this.members) {
      m.crowd.side = -m.crowd.side;
      const spot = this._kerbSpot(m.crowd.side, counts[m.crowd.side]++, n, r);
      const delay = range(r, 0, 1.2);
      this.later(delay, () => { if (m.disposed) return; m.path = { type: 'goto', target: new THREE.Vector3(spot.x, 0, spot.z), face: m.crowd.side < 0 ? 0 : Math.PI }; m.setState('walk'); });
    }
  }

  // ------------------------------------------------ park
  async _make_park(n, mix, r, status) {
    const C = this.C, g = this.props;
    flat(g, 26, 18, C.x, C.z, '#6f8f4e', 0.002); // grass
    flat(g, 26, 2.2, C.x, C.z, '#c2b49a', 0.004); flat(g, 2.2, 18, C.x, C.z, '#c2b49a', 0.004); // paths
    this.benches = [];
    for (const [x, z, ry] of [[-6, -2, 0], [5, -2, 0], [-6, 2, Math.PI], [5.5, 2, Math.PI]]) {
      const seat = box(g, 1.8, 0.08, 0.45, C.x + x, 0.44, C.z + z, '#8a5a35', ry);
      box(g, 1.8, 0.45, 0.06, C.x + x, 0.72, C.z + z + (ry ? 0.22 : -0.22), '#8a5a35', ry);
      for (const dx of [-0.8, 0.8]) box(g, 0.08, 0.44, 0.4, C.x + x + dx, 0.22, C.z + z, '#333', ry);
      this.obstacles.push(obstacle(seat));
      this.benches.push({ x: C.x + x, z: C.z + z, face: ry ? Math.PI : 0, seat: 0.48, used: 0 });
    }
    for (const [x, z, s] of [[-9, -6, 1.1], [-3, -6.5, 0.9], [8, -6, 1.2], [10, 5, 1], [-10, 6, 1.15], [3, 6.5, 0.95], [-4, 4.5, 0.8]]) this.obstacles.push(tree(g, C.x + x, C.z + z, s));
    this.area = { x0: C.x - 11, x1: C.x + 11, z0: C.z - 7.5, z1: C.z + 7.5 };
    const roles = [];
    const nb = Math.min(Math.floor(n * 0.22), 6), nChat = n >= 10 ? 3 : 0, nPair = n >= 8 ? 2 : 0;
    for (let i = 0; i < nb; i++) roles.push('bench');
    for (let i = 0; i < nChat; i++) roles.push('chat');
    for (let i = 0; i < nPair; i++) roles.push('pair');
    while (roles.length < n) roles.push(r() < 0.25 ? 'kid' : 'stroll');
    let pairLead = null, chatC = null, chatK = 0;
    for (let i = 0; i < n; i++) {
      status(i + 1);
      const role = roles[i];
      const age = role === 'kid' ? Math.round(range(r, 5, 11)) : role === 'bench' && r() < 0.6 ? Math.round(range(r, 58, 80)) : mix === 'kids' ? Math.round(range(r, 5, 12)) : ageFor(r, mix === 'kids' ? 'mixed' : mix);
      const p = person(r, { age, sex: sexFor(r, mix) });
      const ch = await this._spawn({ ...p, ...casual(r, p) }, { role, pace: age > 62 ? 0.7 : age < 12 ? 1 : range(r, 0.85, 1.1) });
      this._walkStyle(ch, age > 64 ? 'walk_old' : age > 15 && age < 40 && r() < 0.15 ? 'walk_texting' : age < 12 && r() < 0.4 ? 'walk_happy' : null);
      if (role === 'bench') {
        const b = this.benches[i % this.benches.length], k = b.used++ % 2 ? 0.45 : -0.45;
        this._sit(ch, b.x + k * Math.cos(b.face), b.z - k * Math.sin(b.face) + (b.face ? 0.05 : -0.05), b.face, b.seat, r() < 0.5 ? 'sit_talk' : 'sit_idle');
      } else if (role === 'chat') {
        if (!chatC) chatC = { x: C.x + 3, z: C.z - 4.5 };
        const a = (chatK++ / nChat) * Math.PI * 2;
        ch.placeAt(chatC.x + Math.sin(a) * 0.75, chatC.z + Math.cos(a) * 0.75, a + Math.PI);
        ch.path = { type: 'still' }; ch.setState('idle'); if (ch.body.face) ch.body.face.talk = r() < 0.5 ? 0.8 : 0;
        ch.body.face?.setExpression(pickR(r, ['smile', 'laugh', 'neutral', 'thinking']));
        this._act(ch, pickR(r, ['talk', 'talk', 'laugh', 'argue', 'shrug', 'think']), r());
      } else if (role === 'pair' && pairLead) {
        ch.crowd.follow = pairLead; pairLead = null;
        const L = ch.crowd.follow.group.position; ch.placeAt(L.x + 0.7, L.z, 0);
        ch.path = { type: 'steer', target: L.clone(), dir: null, speed: 0 };
      } else {
        if (role === 'pair') pairLead = ch;
        const s = this._randSpot(r); ch.placeAt(s.x, s.z, r() * 6.28);
        ch.crowd.wait = range(r, 0, 2);
        ch.path = { type: 'still' }; ch.setState('idle');
      }
    }
    this.rr = r;
  }
  _randSpot(r) { const a = this.area; for (let k = 0; k < 30; k++) { const x = range(r, a.x0, a.x1), z = range(r, a.z0, a.z1); if (this.obstacles.every((o) => Math.abs(x - o.center.x) > o.half.x + 0.6 || Math.abs(z - o.center.z) > o.half.z + 0.6)) return { x, z }; } return { x: this.C.x, z: this.C.z }; }
  _update_park(dt) {
    const r = this.rr;
    for (const m of this.members) {
      const c = m.crowd;
      if (c.role === 'stroll' || c.role === 'kid' || (c.role === 'pair' && !c.follow)) {
        if (m.path.type === 'still') {
          if (c.pauseAct && !m.loco.act) { if (this._act(m, c.pauseAct)) c.wait = Math.max(c.wait, 3.5); c.pauseAct = null; }
          c.wait = (c.wait ?? 0) - dt;
          if (c.wait <= 0 && m.loco.act) m.setAct(null);
          if (c.wait <= 0) {
            const s = this._randSpot(r);
            m.path = { type: 'goto', target: new THREE.Vector3(s.x, 0, s.z) };
            m.setState(c.role === 'kid' ? (r() < 0.6 ? 'jog' : 'run') : 'walk');
            c.wait = c.role === 'kid' ? range(r, 0.3, 1.5) : range(r, 1.5, 6);
            c.pauseAct = c.role === 'stroll' && r() < 0.35 ? pickR(r, ['phone', 'texting', 'look_around', 'drink']) : null;
          }
        }
      } else if (c.follow) {
        const L = c.follow, lp = L.group.position, h = L.heading;
        const side = new THREE.Vector3(-Math.cos(h), 0, Math.sin(h)); // leader's right
        m.path.target.set(lp.x + side.x * 0.65, 0, lp.z + side.z * 0.65);
        const moving = L.path.type !== 'still' && L.loco.speed > 0.2;
        if (moving) { m.path.dir = new THREE.Vector3(Math.sin(h), 0, Math.cos(h)); m.path.speed = L.loco.speed; } else { m.path.dir = null; m.path.speed = 0; if (m.loco.speed < 0.05) m.heading += Math.atan2(Math.sin(h - m.heading), Math.cos(h - m.heading)) * Math.min(1, dt * 2); }
      }
    }
  }

  // play a motion clip if the library has it (older clip files may not); returns whether it did
  _act(ch, name, phase) { if (!ch.useMocap || !ch.mocap?.clips[name]) return false; ch.setAct(name, { phase, fade: 2.5 }); return true; }
  _walkStyle(ch, name) { if (name && ch.mocap?.clips[name]) ch.setWalkStyle(name); }

  // ------------------------------------------------ seated people (benches, stands)
  // Sit `ch` with the hip joint over a seat whose top is at `seatY`. Seated clips drop the hips by
  // about 0.43 hip heights; the hip joint sits ~9 cm above the seat (scaled with the body).
  _sit(ch, x, z, face, seatY, act, phase) {
    const hipsY = ch.mocap?.hipsY ?? ch.P.H * 0.53, k = ch.P.H / 1.7;
    const natural = hipsY * (1 - 0.43) - 0.085 * k;
    ch.crowd.seat = { x, z, face, y: seatY - natural, standY: ch.crowd.standY ?? 0, standDz: ch.crowd.standDz ?? 0 };
    ch.placeAt(x, z, face);
    if (!ch.useMocap || !ch.mocap?.clips[act]) { // seated clips missing (motion capture off, or an old cached clip file): stand instead
      ch.crowd.seat = null; ch.group.position.y = ch.crowd.standY ?? 0; ch.path = { type: 'still' }; ch.setState('idle');
      this.warn = 'seated motions are not loaded, so nobody sits: reload the page (with motion capture on)';
      return;
    }
    ch.setAct(act, { phase, fade: 3 });
    if (ch.mocap) { ch.mocap.dance = ch.mocap.clips[act]; ch.mocap.danceW = 1; ch.mocap.danceT = (phase ?? ((ch._seed * 0.618) % 1)) * ch.mocap.dance.duration; } // start seated
    ch.group.position.y = ch.crowd.seat.y;
  }
  _seatHeight(m) { // follow the seated clip's weight: seated height <-> standing height (and forward step)
    const s = m.crowd.seat; if (!s) return;
    const mc = m.mocap, w = mc && mc.dance?.seated ? Math.min(1, mc.danceW) : 0;
    const sm = w * w * (3 - 2 * w);
    m.group.position.y = s.standY + (s.y - s.standY) * sm;
    const f = (1 - sm) * s.standDz;
    m.group.position.x = s.x + Math.sin(s.face) * f; m.group.position.z = s.z + Math.cos(s.face) * f;
  }

  // ------------------------------------------------ stadium
  async _make_stadium(n, mix, r, status) {
    const C = this.C, g = this.props;
    const perRow = Math.max(4, Math.min(14, Math.ceil(Math.sqrt(n * 2.2)))), rows = Math.ceil(n / perRow);
    const sp = 0.66, depth = 0.95, rise = 0.42, W = perRow * sp + 1.6;
    // pitch in front (towards -z), stand rising towards +z, people face the pitch
    flat(g, 30, 14, C.x, C.z - 8, '#4f8a3a', 0.003, stripes(1, 1, 10, '#4f8a3a', '#5b9845'));
    flat(g, 0.12, 14, C.x, C.z - 8, '#eef', 0.005); flat(g, 30, 0.12, C.x, C.z - 1.2, '#eef', 0.005);
    const z0 = C.z + 0.4;
    for (let i = 0; i < rows; i++) {
      const top = (i + 1) * rise, zc = z0 + i * depth + depth / 2;
      box(g, W, top, depth, C.x, top / 2, zc, i % 2 ? '#9a958c' : '#a6a197');
      box(g, W - 0.4, 0.06, 0.38, C.x, top + 0.42, zc + 0.18, '#b03030'); // bench seat
      box(g, W - 0.4, 0.42, 0.05, C.x, top + 0.21, zc + 0.36, '#7d2222');
    }
    box(g, W + 0.4, rows * rise + 1.2, 0.2, C.x, (rows * rise + 1.2) / 2, z0 + rows * depth + 0.1, '#8c877e'); // back wall
    for (let i = 0; i < n; i++) {
      status(i + 1);
      const row = Math.floor(i / perRow), col = i % perRow;
      const p = person(r, { age: mix === 'mixed' ? (r() < 0.12 ? Math.round(range(r, 8, 13)) : Math.round(range(r, 16, 66))) : ageFor(r, mix), sex: sexFor(r, mix) });
      const fan = r() < 0.35 ? pickR(r, ['#1d4fa0', '#e0b030', '#c02828']) : null; // team colours
      const look = casual(r, p); if (fan) look.tints = { ...look.tints, top: fan, suit: fan, dress: fan };
      const ch = await this._spawn({ ...p, ...look }, { row, col });
      const top = (row + 1) * rise, zc = z0 + row * depth + depth / 2;
      ch.crowd.standY = top; ch.crowd.standDz = 0.3; // standing: feet on the step in front of the seat
      this._sit(ch, C.x + (col - (perRow - 1) / 2) * sp + range(r, -0.04, 0.04), zc + 0.12, Math.PI, top + 0.45, this._pickSeatAct(r), r());
      ch.crowd.next = range(r, 3, 12);
    }
    this.rr = r;
  }
  _pickSeatAct(r) { const x = r(); return x < 0.5 ? 'sit_idle' : x < 0.7 ? 'sit_clap' : x < 0.85 ? 'sit_talk' : 'sit_cheer'; }
  _update_stadium(dt) {
    const r = this.rr;
    for (const m of this.members) {
      const c = m.crowd;
      c.next -= dt;
      if (c.next <= 0) {
        if (c.cheerUntil && this.t < c.cheerUntil) { c.next = 0.5; continue; }
        if (c.cheerUntil) { c.cheerUntil = 0; m.body.face?.setExpression(pickR(r, ['neutral', 'smile'])); }
        m.setAct(this.standing ? 'cheer' : this._pickSeatAct(r), { fade: 2 });
        c.next = range(r, 5, 14);
      }
      this._seatHeight(m);
    }
  }
  goal() { // everyone erupts for a few seconds, staggered
    if (this.kind !== 'stadium' && this.kind !== 'park') return;
    const r = this.rr || Math.random;
    for (const m of this.members) {
      if (this.kind === 'park' && !m.crowd.seat) continue;
      const d = range(r, 0, 0.7);
      this.later(d, () => { if (m.disposed) return; m.setAct(this.standing ? 'cheer' : 'sit_cheer', { fade: 4 }); m.body.face?.setExpression(pickR(r, ['laugh', 'shout', 'surprised', 'laugh'])); m.crowd.cheerUntil = this.t + range(r, 5, 8); m.crowd.next = 0.5; });
    }
  }
  stand(up) { // stand up and cheer / sit back down
    if (this.kind !== 'stadium') return;
    this.standing = up; const r = this.rr;
    for (const m of this.members) { const d = range(r, 0, 1.2); this.later(d, () => { if (m.disposed) return; m.setAct(up ? 'cheer' : this._pickSeatAct(r), { fade: 2.5, phase: r() }); if (up) m.body.face?.setExpression(pickR(r, ['laugh', 'shout', 'smile'])); m.crowd.next = range(r, 6, 14); }); }
  }
  halt(on) { if (this.kind === 'march' || this.kind === 'walk' || this.kind === 'school') { this.halted = on; this.speed = on ? 0 : this.kind === 'march' ? 1.3 : this.kind === 'school' ? 0.95 : 1.15; } }

  // ------------------------------------------------ per frame
  update(dt) {
    if (!this.members.length || this.busy) return;
    this.t += dt;
    if (this.queue.length) { const due = this.queue.filter((q) => q.at <= this.t); this.queue = this.queue.filter((q) => q.at > this.t); for (const q of due) q.fn(); }
    this[`_update_${this.kind}`]?.(dt);
    for (const m of this.members) m.update(dt);
    separateCharacters(this.members.filter((m) => !m.crowd.seat));
  }
}
