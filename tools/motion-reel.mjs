#!/usr/bin/env node
// Motion reel: one short shot per motion clip, each with a few random characters (age, sex, look,
// build, hair, clothes) whose faces suit the motion, then (optionally) renders them all.
//
//   node tools/motion-reel.mjs                     -> renders/motions/shots/*.json
//   node tools/motion-reel.mjs --render            -> …and renders/motions/*.mp4 (1920×1080, 30 fps)
//   node tools/motion-reel.mjs --render --only cry,walk_drunk --seed 5 --duration 6
//
// Options: --seed N (different random people), --only a,b,c (clip names), --duration S,
//          --size WxH, --fps N, --out DIR, plus anything after -- goes to tools/render.mjs
//          (e.g.  -- --software  on a machine without a GPU).
// Already-rendered clips are skipped (delete the .mp4 to redo one).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PRESETS, defaultHeight } from '../src/body/params.js';
import { MOTION_GROUPS, WALK_STYLES, MOTION_LABEL } from '../src/anim/motions.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const dd = argv.indexOf('--'); const pass = dd >= 0 ? argv.splice(dd).slice(1) : [];
const opt = (k, d) => { const i = argv.indexOf(k); if (i < 0) return d; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const flag = (k) => { const i = argv.indexOf(k); if (i < 0) return false; argv.splice(i, 1); return true; };
const seed0 = +opt('--seed', 1), only = opt('--only', '')?.split(',').filter(Boolean), duration = +opt('--duration', 6);
const [W, H] = opt('--size', '1920x1080').split(/[x×]/).map(Number), fps = +opt('--fps', 30);
const outDir = path.resolve(opt('--out', path.join(root, 'renders', 'motions'))), render = flag('--render');
const lib = JSON.parse(fs.readFileSync(path.join(root, 'public/mocap/clips.json'), 'utf8'));
const have = new Set(Object.keys(lib.clips || lib));

// ------------------------------------------------------------------ random people
function rng(s) { return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
let r = rng(seed0);
const pick = (a) => a[Math.floor(r() * a.length) % a.length], range = (a, b) => a + (b - a) * r();
const LOOKS = { 'south indian': { caucasian: 0.45, african: 0.42, asian: 0.13 }, 'north indian': { caucasian: 0.68, african: 0.17, asian: 0.15 }, indian: { caucasian: 0.55, african: 0.3, asian: 0.15 }, 'sri lankan': { caucasian: 0.45, african: 0.4, asian: 0.15 }, bengali: { caucasian: 0.5, african: 0.3, asian: 0.2 }, 'northeast indian': { caucasian: 0.15, african: 0.05, asian: 0.8 }, 'east asian': { caucasian: 0.05, african: 0, asian: 0.95 }, african: { caucasian: 0.05, african: 0.95, asian: 0 }, european: { caucasian: 1, african: 0, asian: 0 }, 'middle eastern': { caucasian: 0.8, african: 0.15, asian: 0.05 }, latino: { caucasian: 0.65, african: 0.15, asian: 0.2 } };
const LOOKS_IN = ['south indian', 'south indian', 'north indian', 'indian', 'bengali', 'sri lankan', 'northeast indian'];
const LOOKS_ANY = ['east asian', 'european', 'african', 'middle eastern', 'latino'];
const PALETTE = ['#ffffff', '#ffffff', '#c23b3b', '#3b6fc2', '#e0b030', '#3a9a5b', '#7a4fa8', '#e07a30', '#2a2a2a', '#d8c8a8', '#a0505a'];

function person(age, sex) {
  const kid = age < 13, old = age > 58, male = sex >= 0.5;
  const hair = kid ? (male ? pick(['short', 'crop', 'side']) : pick(['braid', 'ponytail', 'long', 'bob'])) :
    male ? pick(old ? ['short', 'none', 'side', 'buzz'] : ['short', 'crop', 'side', 'buzz', 'afro']) : pick(old ? ['bob', 'ponytail', 'long bob'] : ['long', 'ponytail', 'braid', 'bob', 'long bob', 'afro']);
  const hairColor = age > 64 ? pick(['#a9a49e', '#dcd8d2', '#8a8580']) : age > 46 ? pick(['#16100c', '#5d5853', '#2e1d12']) : pick(['#16100c', '#16100c', '#2e1d12', '#4a3020', '#6b4528']);
  const w = [], tints = {};
  if (male) {
    if (!kid && r() < 0.25) w.push(pick(['male_casualsuit01', 'male_casualsuit02', 'male_casualsuit04', 'male_casualsuit06', 'toigo_male_suit_3']));
    else { w.push(pick(['elvs_crude_t-shirt_male', 'namuhekam_male_polo_shirt', kid ? 'namuhekam_male_polo_shirt' : 'toigo_fisherman_sweater'])); w.push(pick(kid ? ['cortu_jeans_shorts', 'cortu_cargo_pants'] : ['cortu_cargo_pants', 'toigo_wool_pants', 'toigo_wool_pants', 'cortu_cargo_pants'])); }
    w.push(pick(kid ? ['toigo_mj_cloth_shoes', 'shoes02'] : ['shoes01', 'shoes02', 'shoes03', 'shoes04', 'shoes05', 'toigo_ankle_boots_male', 'shoes06']));
  } else {
    const d = r();
    if (d < 0.4) w.push(pick(kid ? ['toigo_shift_dress', 'toigo_halter_dress_knee_length', 'toigo_dress_with_tiered_skirt'] : ['toigo_shift_dress', 'toigo_halter_dress_midi', 'toigo_keyhole_neck_dress', 'toigo_camisole_dress_with_full_skirt', 'toigo_halter_dress_knee_length']));
    else if (!kid && d < 0.6) w.push(pick(['female_casualsuit01', 'female_casualsuit02', 'toigo_female_suit', 'female_sportsuit01']));
    else { w.push(pick(['joepal_crude_t-shirt_female', 'toigo_basic_tucked_t-shirt', kid ? 'toigo_basic_tucked_t-shirt' : 'toigo_keyhole_tank_top'])); w.push(pick(kid ? ['toigo_tiered_skirt', 'cortu_jeans_shorts'] : ['toigo_long_full_skirt', 'toigo_harem_pants', 'toigo_wool_pants', 'toigo_tiered_skirt'])); }
    w.push(pick(kid ? ['toigo_mj_cloth_shoes', 'toigo_ballet_flats'] : ['toigo_ballet_flats', 'toigo_ballet_flats_with_bows', 'toigo_ankle_boots_female', 'cortu_t-bar', 'shoes02']));
  }
  if (r() < 0.6) tints.top = pick(PALETTE);
  if (r() < 0.4) tints.dress = pick(PALETTE);
  if (male && age > 20 && r() < 0.3) w.push(pick(['wdg_scruffy_beard', 'wdg_scruffy_beard', 'rehmanpolanski_beard_viking']));
  if (age > 45 && r() < 0.3) w.push(pick(['kwnet_at_optical_glasses', 'spamrakuen_tbm_glasses_frames_01', 'frankyaye_glasses_library_male']));
  const look = r() < 0.8 ? pick(LOOKS_IN) : pick(LOOKS_ANY);
  // spec -> { preset, user, outfit } exactly as the character factory does (src/factory/spec.js)
  const preset = kid ? (male ? 'boy' : 'girl') : male ? 'male' : 'female', base = PRESETS[preset];
  const user = {
    ...base, age, sex, height: +(defaultHeight(age, sex) * range(0.95, 1.05)).toFixed(2),
    fat: kid ? range(0.2, 0.5) : range(0.12, 0.8), muscle: range(0.2, 0.7), breast: kid ? 0 : male ? 0 : range(0.3, 0.7),
    hips: base.hips, shoulders: base.shoulders, belly: kid ? 0.25 : range(0.15, old ? 0.8 : 0.55),
    skin: +range(0.2, 0.85).toFixed(2), hair, hairColor, race: LOOKS[look], look, eyes: pick(['brown', 'brown', 'brownlight']),
    name: `${look} ${kid ? (male ? 'boy' : 'girl') : male ? 'man' : 'woman'}, ${age}`, seed: Math.floor(r() * 1e6), preset,
  };
  return { body: 'realistic', preset, user, outfit: { top: 'none', bottom: 'none', shoes: 'barefoot', stripe: false, wear: w, tints } };
}
// who is in a shot: a man, a woman and a third person of any age (adults only where it fits)
function cast(n, adultsOnly) {
  const ages = [Math.round(range(20, 58)), Math.round(range(18, 55))];
  while (ages.length < n) { const x = r(); ages.push(adultsOnly ? Math.round(x < 0.5 ? range(60, 78) : range(16, 45)) : x < 0.35 ? Math.round(range(6, 12)) : x < 0.5 ? Math.round(range(13, 17)) : x < 0.8 ? Math.round(range(60, 78)) : Math.round(range(20, 45))); }
  const sexes = [1, 0, ...ages.slice(2).map(() => (r() < 0.5 ? 1 : 0))];
  const out = ages.map((a, i) => person(a, sexes[i]));
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; } // same order on every engine
  return out;
}

// ------------------------------------------------------------------ faces per motion
const FACE = {
  idle: ['neutral', 'smile', 'thinking'], idle_happy: ['smile', 'laugh'], walk: ['neutral', 'smile'], walk_female: ['smile', 'neutral'], jog: ['neutral', 'smile'], run: ['shout', 'neutral'],
  walk_old: ['neutral', 'smile', 'sleepy'], walk_happy: ['smile', 'laugh'], walk_sad: ['sad'], walk_sneak: ['smirk', 'scared'], walk_drunk: ['sleepy', 'smirk', 'laugh'], walk_injured: ['pain'], walk_texting: ['smirk', 'smile', 'neutral'],
  wave: ['smile', 'laugh'], talk: ['smile', 'neutral', 'smirk'], argue: ['angry', 'shout', 'disgusted'], phone: ['smile', 'neutral', 'surprised'], texting: ['smirk', 'smile', 'neutral'], point: ['surprised', 'neutral'],
  clap: ['smile', 'laugh'], thumbs_up: ['smile'], shrug: ['thinking', 'smirk'], bow: ['smile', 'neutral'], salute: ['neutral'], greet: ['smile'], raise_hand: ['smile', 'surprised'], think: ['thinking'],
  laugh: ['laugh'], cry: ['sad', 'pain'], angry: ['angry', 'shout'], yell: ['shout'], victory: ['laugh', 'surprised'], cheer: ['laugh', 'shout'], defeated: ['sad'], sad_idle: ['sad'], nervous: ['scared'],
  look_around: ['thinking', 'surprised', 'scared'], pick_up: ['neutral', 'thinking'], drink: ['smile', 'neutral'], fight_idle: ['angry'], punch: ['angry', 'shout'],
  kneel: ['neutral', 'sad'], pray: ['neutral', 'sleepy'], sleep: ['sleepy'],
  sit_idle: ['neutral', 'smile', 'sleepy'], sit_talk: ['smile', 'neutral'], sit_clap: ['smile', 'laugh'], sit_cheer: ['laugh', 'shout'], sit_laugh: ['laugh'], sit_disapprove: ['disgusted', 'angry'], type: ['thinking', 'neutral'],
};
const TALK = { talk: 0.9, argue: 1, phone: 0.8, sit_talk: 0.8, yell: 0, greet: 0.5 };
const ADULTS = new Set(['walk_drunk', 'fight_idle', 'punch', 'argue', 'drink']);

// ------------------------------------------------------------------ the list of shots
const items = [];
const add = (clip, group, how) => { if (have.has(clip) && (!only?.length || only.includes(clip))) items.push({ clip, group, how }); };
for (const c of ['idle', 'idle_happy']) add(c, 'gait', c === 'idle' ? 'idle' : 'act');
for (const c of ['walk', 'walk_female', 'jog', 'run']) add(c, 'gait', c);
for (const c of WALK_STYLES) add(c, 'walk style', 'walkstyle');
add('wave', 'talk and gesture', 'wave');
for (const [label, clips] of MOTION_GROUPS) for (const c of clips) add(c, label.replace('&', 'and').toLowerCase(), (lib.clips || lib)[c]?.seated ? 'seated' : 'act');
for (const c of ['sit_idle', 'sit_talk', 'sit_clap', 'sit_cheer']) if (!items.some((i) => i.clip === c)) add(c, 'seated', 'seated');
if (!items.some((i) => i.clip === 'cheer')) add('cheer', 'emotion', 'act');
for (const c of Object.keys(lib.clips || lib).filter((k) => (lib.clips || lib)[k].kind === 'dance')) add(c, 'dance', 'act');

const deg = (a) => +(a * 180 / Math.PI).toFixed(2);
function shotFor({ clip, how }, n) {
  r = rng(seed0 * 7919 + n * 104729);
  const walking = ['walk', 'walk_female', 'jog', 'run', 'walkstyle'].includes(how);
  const people = cast(3, ADULTS.has(clip));
  const faces = FACE[clip] || (clip.startsWith('dance') ? ['smile', 'laugh', 'smile', 'smirk'] : ['neutral', 'smile']);
  const sp = clip === 'sleep' ? 2.2 : ['fight_idle', 'punch', 'dance_hiphop', 'dance_salsa', 'dance_swing', 'dance_rumba', 'dance_samba', 'dance_twist'].includes(clip) ? 1.8 : 1.45;
  const characters = people.map((p, i) => {
    const c = { ...p, expression: pick(faces), talk: TALK[clip] ?? 0, gesture: null, act: null, walkStyle: null };
    if (walking) {
      const R = how === 'run' ? 3.6 : how === 'jog' ? 3.2 : 2.5, a = (i / 3) * Math.PI * 2 + 0.4;
      c.position = [+(Math.sin(a) * R).toFixed(3), +(Math.cos(a) * R).toFixed(3)];
      c.heading = deg(a + Math.PI / 2); // counter-clockwise tangent
      c.path = { type: 'circle', center: { v3: [0, 0, 0] }, radius: R, dir: 1 };
      c.state = how === 'jog' ? 'jog' : how === 'run' ? 'run' : 'walk';
      if (how === 'walkstyle' || how === 'walk_female') c.walkStyle = clip;
    } else {
      c.position = [+((i - 1) * sp).toFixed(3), clip === 'sleep' ? (i - 1) * 0.4 : 0];
      c.heading = clip === 'sleep' ? 90 : i === 1 ? 0 : (i - 1) * -8; c.path = { type: 'still' }; c.state = 'idle';
      if (how === 'wave') c.gesture = 'wave';
      else if (how === 'act' || how === 'seated') { c.act = clip; c.actPhase = +r().toFixed(3); }
      if (how === 'seated') c.seat = true;
    }
    return c;
  });
  // camera: a slow move across the group, framed for what the motion does
  let marks;
  if (walking) {
    const R = how === 'run' ? 3.6 : how === 'jog' ? 3.2 : 2.5;
    marks = [{ t: 0, pos: [-2, 2.3, R + 5.2], target: [0, 0.8, 0], fov: 34 }, { t: duration, pos: [2.2, 1.8, R + 4.2], target: [0, 0.85, 0], fov: 34 }];
  } else if (clip === 'sleep') {
    marks = [{ t: 0, pos: [-1.2, 2.9, 4.2], target: [0, 0.2, 0], fov: 34 }, { t: duration, pos: [1.3, 2.2, 3.7], target: [0, 0.25, 0], fov: 34 }];
  } else {
    const ty = how === 'seated' || ['kneel', 'pray', 'pick_up'].includes(clip) ? 0.75 : 1.0, far = sp > 1.6 ? 1.2 : 1;
    marks = [{ t: 0, pos: [1.7 * far, ty + 0.4, 4.7 * far], target: [0, ty, 0], fov: 30 }, { t: duration, pos: [-1.4 * far, ty + 0.2, 4.0 * far], target: [0, ty, 0], fov: 30 }];
  }
  marks = marks.map((m, i) => ({ ...m, name: i ? 'end' : 'start', move: 'ease', follow: null }));
  const name = `${String(n + 1).padStart(2, '0')}_${clip}`;
  return {
    version: 1, name, created: new Date().toISOString(),
    render: { width: W, height: H, fps, duration, preroll: walking ? 1.5 : 1, quality: 'fine', format: 'mp4' },
    stage: { layout: 'scene', anim: 'mocap', quality: 'fine' },
    characters, crowd: null, scene: null,
    camera: { fov: marks[0].fov, view: { pos: marks[0].pos, target: marks[0].target, fov: marks[0].fov }, marks },
    events: [],
    note: `${MOTION_LABEL[clip] || clip}: ${characters.map((c) => `${c.user.name} (${c.expression})`).join('; ')}`,
  };
}

fs.mkdirSync(path.join(outDir, 'shots'), { recursive: true });
if (!fs.existsSync(path.join(outDir, '.gitignore'))) fs.writeFileSync(path.join(outDir, '.gitignore'), '# rendered output, not source\n*\n');
const list = items.map((it, n) => { const s = shotFor(it, n); const f = path.join(outDir, 'shots', s.name + '.json'); fs.writeFileSync(f, JSON.stringify(s, null, 1)); return { ...it, shot: s, file: f }; });
fs.writeFileSync(path.join(outDir, 'index.txt'), list.map((x) => `${x.shot.name}.mp4  ${x.group}  —  ${x.shot.note}`).join('\n') + '\n');
console.log(`${list.length} shots in ${path.relative(root, path.join(outDir, 'shots'))}/ (list: ${path.relative(root, path.join(outDir, 'index.txt'))})`);
if (render) {
  let k = 0;
  for (const x of list) {
    k++;
    const mp4 = path.join(outDir, x.shot.name + '.mp4');
    if (fs.existsSync(mp4) && fs.statSync(mp4).size > 10000) { console.log(`[${k}/${list.length}] ${x.shot.name}: already rendered`); continue; }
    console.log(`[${k}/${list.length}] ${x.shot.name}`);
    const res = spawnSync(process.execPath, [path.join(root, 'tools/render.mjs'), x.file, mp4, ...pass], { stdio: 'inherit' });
    if (res.status !== 0) console.error(`  ${x.shot.name} failed (exit ${res.status})`);
  }
}
