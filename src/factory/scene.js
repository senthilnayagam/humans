// Motion factory: a scene is a timeline of actor events and camera shots, written by hand, by
// Claude from a description, or by the offline parser. The player runs it on the live characters.
//
// scene = {
//   duration: seconds,
//   actors: [{ who: 0 | 'name', start: [x, z], facing: degrees (0 = +z), events: [
//     { t, walk_to: [x, z], speed: 'walk'|'jog'|'run', facing },   // walk there (avoids boxes), stop, turn
//     { t, state: 'idle'|'dance' },  { t, wave: true|false },  { t, talk: true|false },
//     { t, act: 'argue'|'phone'|…|null }  (motion clip, anim/motions.js),  { t, walkStyle: 'walk_old'|…|null },
//     { t, pose: 'name' | {pose spec} | null, fade },             // keyframe pose (see anim/poses.js)
//     { t, expression: 'smile', amount },  { t, look: [x, z] | actor index },   { t, turn: degrees } ] }],
//   camera: [{ t, from: [x, y, z], to: [x, y, z] | 'actor:N', fov, ease: true }]
// }
import { MOTION_WORDS, WALK_WORDS, MOTION_LABEL, WALK_STYLES } from '../anim/motions.js';
import * as THREE from 'three';
import { POSES } from '../anim/poses.js';
import { EXPRESSIONS } from '../face/arkit.js';

const SPEED = { walk: 'walk', jog: 'jog', run: 'run' };

export class ScenePlayer {
  constructor({ chars, camera, controls }) { this.chars = chars; this.camera = camera; this.controls = controls; this.scene = null; this.t = 0; this.playing = false; }

  load(scene) { this.scene = scene; this.t = 0; this.fired = new Set(); }

  actor(who) {
    if (typeof who === 'number') return this.chars[who];
    return this.chars.find((c) => c.user.name === who || c.user.preset === who) || null;
  }

  play() {
    if (!this.scene) return;
    this.t = 0; this.fired = new Set(); this.playing = true;
    for (const a of this.scene.actors || []) {
      const ch = this.actor(a.who); if (!ch) continue;
      if (a.start) ch.placeAt(a.start[0], a.start[1], THREE.MathUtils.degToRad(a.facing || 0));
      ch.path = { type: 'still' }; ch.setState('idle'); ch.loco.gesture = null; ch.setPose(null, 0.01);
      if (ch.body.face) { ch.body.face.setExpression('neutral'); ch.body.face.talk = 0; }
    }
    this._camera(0, true);
  }
  stop() { this.playing = false; }

  update(dt) {
    if (!this.playing || !this.scene) return;
    this.t += dt;
    (this.scene.actors || []).forEach((a, ai) => {
      const ch = this.actor(a.who); if (!ch) return;
      (a.events || []).forEach((e, ei) => {
        const key = ai + ':' + ei;
        if (this.fired.has(key) || e.t > this.t) return;
        this.fired.add(key);
        this._event(ch, e);
      });
    });
    this._camera(dt, false);
    if (this.t > (this.scene.duration || 1e9)) this.playing = false;
  }

  _event(ch, e) {
    if (e.walk_to) {
      ch.setPose(null);
      ch.path = { type: 'goto', target: new THREE.Vector3(e.walk_to[0], 0, e.walk_to[1]), face: e.facing !== undefined ? THREE.MathUtils.degToRad(e.facing) : undefined };
      ch.setState(SPEED[e.speed] || 'walk');
    }
    if (e.state) { ch.path = { type: 'still' }; ch.setState(e.state); }
    if (e.act !== undefined) ch.setAct(e.act || null, { fade: 3 });
    if (e.walkStyle !== undefined) ch.setWalkStyle(e.walkStyle || null);
    if (e.wave !== undefined) ch.loco.gesture = e.wave ? 'wave' : null;
    if (e.turn !== undefined) ch.faceTo = THREE.MathUtils.degToRad(e.turn);
    if (e.pose !== undefined) ch.setPose(e.pose && (typeof e.pose === 'string' ? POSES[e.pose] || null : e.pose), e.fade ?? 0.4);
    const f = ch.body.face;
    if (f) {
      if (e.expression) f.setExpression(EXPRESSIONS[e.expression] ? e.expression : 'neutral', e.amount ?? 1);
      if (e.talk !== undefined) f.talk = e.talk ? 1 : 0;
    }
    if (e.look !== undefined) {
      const tgt = typeof e.look === 'number' ? this.chars[e.look]?.group.position : new THREE.Vector3(e.look[0], 0, e.look[1]);
      if (tgt) { const p = ch.group.position; ch.faceTo = Math.atan2(tgt.x - p.x, tgt.z - p.z); }
    }
  }

  _camera(dt, snap) {
    const shots = this.scene.camera || [];
    let cur = null; for (const s of shots) if (s.t <= this.t) cur = s;
    if (!cur) return;
    const target = typeof cur.to === 'string' && cur.to.startsWith('actor:') ? this.chars[+cur.to.slice(6)]?.group.position.clone().add(new THREE.Vector3(0, 1.2, 0)) : new THREE.Vector3(...(cur.to || [0, 1, 0]));
    if (!target) return;
    const from = new THREE.Vector3(...(cur.from || [0, 1.6, 5]));
    const k = snap || !cur.ease ? 1 : 1 - Math.exp(-dt * 2.5);
    this.camera.position.lerp(from, cur !== this._lastShot ? (cur.ease ? k : 1) : k);
    this.controls.target.lerp(target, cur !== this._lastShot && !cur.ease ? 1 : Math.max(k, 0.15));
    if (cur.fov && this.camera.fov !== cur.fov) { this.camera.fov = cur.fov; this.camera.updateProjectionMatrix(); }
    this.controls.update();
    this._lastShot = cur;
  }
}

// ---------------------------------------------------------------- offline: simple sentences -> scene
export function parseSceneOffline(text, nActors) {
  const scene = { duration: 0, actors: [], camera: [{ t: 0, from: [0, 1.7, 6], to: [0, 1, 0], fov: 40 }] };
  const sentences = text.split(/[.;\n]+/).map((s) => s.trim()).filter(Boolean);
  const acts = new Map();
  const get = (i) => { if (!acts.has(i)) acts.set(i, { who: i, start: [(i - (nActors - 1) / 2) * 1.2, 0], facing: 0, events: [], t: 0 }); return acts.get(i); };
  for (const s of sentences) {
    const l = s.toLowerCase();
    const m = l.match(/(?:character|actor|person)\s*(\d+)/);
    const a = get(m ? Math.min(nActors - 1, +m[1] - 1) : 0);
    const ev = (e, d) => { a.events.push({ t: a.t, ...e }); a.t += d; };
    const style = WALK_WORDS.find(([re]) => re.test(l))?.[1];
    if (/run/.test(l)) ev({ walk_to: [a.start[0], 4], speed: 'run' }, 3);
    else if (/walk|goes|comes|approach|shuffl|sneak|stagger|limp/.test(l)) { if (style) ev({ walkStyle: style }, 0); ev({ walk_to: [a.start[0] * 0.3, 2], speed: 'walk' }, 4); if (style) ev({ walkStyle: null }, 0); }
    const clip = MOTION_WORDS.find(([re]) => re.test(l))?.[1];
    if (clip && clip !== 'talk') { ev({ act: clip }, 3); ev({ act: null }, 0.5); }
    if (/wave/.test(l)) { ev({ wave: true }, 2); ev({ wave: false }, 0); }
    if (/danc/.test(l)) { ev({ state: 'dance' }, 5); ev({ state: 'idle' }, 0); }
    if (/talk|speak|say/.test(l)) { ev({ talk: true }, 3); ev({ talk: false }, 0); }
    for (const p of Object.keys(POSES)) if (l.includes(p) || (p === 'sit on chair' && /\bsits?\b/.test(l)) || (p === 'kneel' && /kneel/.test(l))) { ev({ pose: p }, 3); break; }
    for (const e of Object.keys(EXPRESSIONS)) if (l.includes(e)) ev({ expression: e }, 0.5);
    if (/laugh/.test(l)) ev({ expression: 'laugh' }, 1.5);
  }
  scene.actors = [...acts.values()].map(({ t, ...a }) => a);
  scene.duration = Math.max(6, ...[...acts.values()].map((a) => a.t + 2));
  return scene;
}

export function sceneSchema() {
  return {
    type: 'object',
    properties: {
      duration: { type: 'number' },
      actors: { type: 'array', items: { type: 'object', properties: {
        who: { type: 'integer', description: 'index of the character in the scene (0-based)' },
        start: { type: 'array', items: { type: 'number' }, description: '[x, z] metres; the open floor is about -3..3 by -3..3' },
        facing: { type: 'number', description: 'degrees, 0 faces +z (towards the default camera), 90 faces +x' },
        events: { type: 'array', items: { type: 'object', description: 'one of: {t, walk_to:[x,z], speed:"walk|jog|run", facing} {t, state:"idle|dance"} {t, wave:bool} {t, talk:bool} {t, act:"' + Object.keys(MOTION_LABEL).filter((k) => !k.startsWith('walk_')).join('|') + '" or null (full-body motion clip; end it with act:null)} {t, walkStyle:"' + WALK_STYLES.join('|') + '" or null} {t, pose:"' + Object.keys(POSES).join('|') + '" or a pose spec or null, fade} {t, expression:"' + Object.keys(EXPRESSIONS).join('|') + '", amount} {t, look:[x,z] or actor index} {t, turn:degrees}' } },
      }, required: ['who', 'events'] } },
      camera: { type: 'array', items: { type: 'object', description: '{t, from:[x,y,z], to:[x,y,z] or "actor:N", fov (degrees), ease:bool}' } },
      notes: { type: 'string' },
    },
    required: ['duration', 'actors'],
  };
}

export const SCENE_SYSTEM = `You are the motion factory of a movie previsualisation tool. Turn the user's description into a scene timeline by calling make_scene.
Characters are realistic humans already in the set; refer to them by index. World: metres, y up; the default camera looks from +z towards the origin; boxes stand around the edge of a 6 m clear floor.
Use walk_to for movement (the character steers itself and stops), poses for held body positions (pose specs: bones with dir [x,y,z] in character space where x = character's left, y = up, z = forward, or rot [pitch,yaw,roll] for spine/neck/head; root.drop lowers the hips), expressions and talk for faces, and camera shots like a director: establishing wide shot, then closer shots, cuts or eased moves.
Keep times realistic (walking ~1.3 m/s). Mention in notes anything you could only approximate.`;
