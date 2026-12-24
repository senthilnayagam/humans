import * as THREE from 'three';
import GUI from 'lil-gui';
import { createScene } from './scene.js';
import { buildBody } from './body/bodyClient.js';
import { PRESETS, defaultHeight } from './body/params.js';
import { makeProceduralBody, makeColliderProxy } from './character/makeBody.js';
import { DrapeWorld } from './physics/drape.js';
import { Character, separateCharacters } from './character/character.js';
import { PhysicsWorld } from './physics/world.js';
import { OUTFITS, TOPS, BOTTOMS, SHOES, HAIR } from './clothes/outfits.js';
import { loadGLB, setupImported, exportGLB, GLB_SIZES } from './io/glb.js';
import { buildGNMBody, GNM_DEFAULTS, GNM_FACE } from './body/gnmbody.js';
import { buildMHBody } from './body/mhbody.js';
import { loadClips } from './anim/mocap.js';
import { EXPRESSIONS } from './face/arkit.js';
import { FaceCapture, FaceTrack } from './face/capture.js';
import { Shot } from './factory/shot.js';
import { MOTION_GROUPS, WALK_STYLES, MOTION_LABEL } from './anim/motions.js';
import { mountFactory } from './factory/ui.js';
const clipsReady = loadClips();

const q = new URLSearchParams(location.search);
const { renderer, scene, camera, controls, sun } = createScene(document.getElementById('app'));
const statusEl = document.getElementById('status');
const helpEl = document.getElementById('help');
helpEl.innerHTML = '<b>Click</b> throw a ball &nbsp; <b>Shift+click</b> select character &nbsp; <b>R</b> ragdoll selected &nbsp; <b>G</b> get up &nbsp; drag a <b>.glb</b> onto the page to import';
const setStatus = (t) => (statusEl.textContent = t);

const pw = new PhysicsWorld(scene);
// obstacles around the stroll area
pw.addBox([3.4, 0.3, -1.2], [0.6, 0.6, 0.6], { rotY: 0.4 });
pw.addBox([3.4, 0.9, -1.2], [0.5, 0.6, 0.5], { rotY: 0.1, color: '#9a8668' });
pw.addBox([-3.6, 0.25, 1.0], [1.2, 0.5, 0.8], { rotY: -0.3, color: '#7c8a96' });
for (let i = 0; i < 4; i++) pw.addBox([-0.8 + i * 0.0, 0.09 + i * 0.18, -4.0 - i * 0.32], [2.4, 0.18 + i * 0.36, 0.32], { color: '#a49b8c', name: 'Step' });
pw.addBox([4.2, 0.35, 2.8], [1.6, 0.12, 2.4], { rotX: -0.38, color: '#8f8270', name: 'Ramp' });

const chars = [];
let selected = null;
let drapeWorld = null; // three-drape (WebGPU) cloth; null -> position-based fallback
const VOX = { fine: 0.0045, normal: 0.0055, fast: 0.0075 };
const settings = { anim: q.get('anim') === 'procedural' ? 'procedural' : 'mocap', body: { sdf: 'procedural', gnm: 'gnm' }[q.get('body')] || 'realistic', quality: q.get('q') || 'normal', layout: q.get('layout') || 'stroll', wind: 1.5, springs: 1, slowmo: false, colliders: false, skeleton: false, ballSpeed: 14 };

function onHit(ch, ball, bone) {
  const v = ball.velocity;
  ch.goRagdoll(new THREE.Vector3(v.x, v.y, v.z).multiplyScalar(ball.mass * 0.9), bone);
  setTimeout(() => { if (!ch.disposed) ch.recover(); }, 3500 + Math.random() * 1500);
}

async function spawn(preset, user = {}, outfit = null, slot = chars.length, attach = true, opts = {}) {
  const u = { ...PRESETS[preset], ...user, preset };
  setStatus('building ' + preset + '…');
  const t0 = performance.now();
  let ch, tris;
  if (settings.body === 'realistic' || settings.body === 'gnm') {
    const gnm = settings.body === 'gnm';
    if (gnm) u.gnm = { ...GNM_DEFAULTS, seed: u.seed ?? slot + 1, ...(u.gnm || {}) };
    const { body, P } = await (gnm ? buildGNMBody(u) : buildMHBody({ ...u, subdiv: settings.quality === 'fast' || opts.lite ? 0 : 1 }));
    ch = new Character({ body, P, colliders: [], user: u, seed: slot + 1, source: gnm ? 'gnm' : 'mh' });
    setupImported(ch);
    ch.lite = !!opts.lite; // crowd members: no cloth simulation
    if (drapeWorld && !opts.lite) { ch.drapeWorld = drapeWorld; drapeWorld.addCharacter(ch, body.collider); }
    tris = body.main.geometry.index.count / 3;
  } else {
    const [data, coarse] = await Promise.all([buildBody(u, VOX[settings.quality]), drapeWorld ? buildBody(u, 0.016) : null]);
    const body = makeProceduralBody(data, u);
    ch = new Character({ body, P: data.P, colliders: data.colliders, user: u, seed: slot + 1 });
    ch.landmarks = null;
    if (drapeWorld) { ch.drapeWorld = drapeWorld; drapeWorld.addCharacter(ch, makeColliderProxy(coarse, body)); }
    tris = data.index.length / 3;
  }
  ch.onHit = onHit;
  ch.setMocap(await clipsReady, settings.anim === 'mocap');
  ch.dressUp(outfit || { ...OUTFITS[preset] });
  if (attach) ch.attach(scene, opts.lite ? null : pw);
  ch.stats = { tris, ms: Math.round(performance.now() - t0) };
  setStatus(`${preset}: ${ch.stats.tris.toLocaleString()} tris, built in ${ch.stats.ms} ms`);
  return ch;
}

function layoutChar(ch, i, n) {
  if (settings.layout === 'scene') return; // a factory scene places the characters
  if (settings.layout === 'lineup') {
    ch.path = { type: 'still' }; ch.placeAt((i - (n - 1) / 2) * 0.95, 0, 0); ch.setState(ch.state || 'idle');
  } else {
    const radius = 1.05 + (i % 4) * 0.58 + Math.floor(i / 4) * 0.29; // fits inside the clear area; avoidance handles the rest
    const a = i * 1.7;
    ch.path = { type: 'circle', center: new THREE.Vector3(0, 0, 0), radius, dir: i % 2 ? -1 : 1 };
    ch.placeAt(Math.cos(a) * radius, Math.sin(a) * radius, 0);
    ch.heading = Math.atan2(-Math.sin(a) * ch.path.dir, Math.cos(a) * ch.path.dir);
    ch.setState(['walk', 'walk', 'jog', 'walk', 'run'][i % 5]);
  }
  ch.obstacles = pw.clothWorld.boxes;
  ch.others = chars;
  drapeWorld?.placed();
  ch.springs.reset();
  for (const c of ch.cloths) c.reset();
}

function relayout() { chars.forEach((c, i) => layoutChar(c, i, chars.length)); }

// ---------------------------------------------------------------- placing a new character
// Clearance of a floor point from everyone else and from the props (metres; negative = inside).
function clearance(x, z, skip) {
  let d = Infinity;
  for (const c of chars) if (c !== skip) d = Math.min(d, Math.hypot(c.group.position.x - x, c.group.position.z - z) - 0.8);
  const q = new THREE.Quaternion(), v = new THREE.Vector3();
  for (const b of pw.clothWorld.boxes || []) {
    v.set(x - b.center.x, 0, z - b.center.z);
    if (b.quat) v.applyQuaternion(q.copy(b.quat).invert());
    const dx = Math.max(Math.abs(v.x) - b.half.x, 0), dz = Math.max(Math.abs(v.z) - b.half.z, 0);
    const inside = Math.abs(v.x) < b.half.x && Math.abs(v.z) < b.half.z;
    d = Math.min(d, (inside ? -Math.min(b.half.x - Math.abs(v.x), b.half.z - Math.abs(v.z)) : Math.hypot(dx, dz)) - 0.45);
  }
  return d;
}
// Put a newly added character where it touches nobody, leaving everyone else where they are.
function placeNew(ch) {
  const i = chars.indexOf(ch), n = chars.length;
  ch.obstacles = pw.clothWorld.boxes; ch.others = chars;
  if (settings.layout === 'lineup') { relayout(); return; }
  if (settings.layout === 'stroll') {
    // its own walking circle, entered at the point of that circle farthest from everyone
    layoutChar(ch, i, n);
    const r = ch.path.radius; let best = -Infinity, ba = 0;
    for (let k = 0; k < 72; k++) { const a = (k / 72) * Math.PI * 2, c = clearance(Math.cos(a) * r, Math.sin(a) * r, ch); if (c > best) { best = c; ba = a; } }
    if (best < 0) { // that circle is crowded here: any free spot, walking from there
      const p = freeSpot(ch); ch.placeAt(p.x, p.z, 0);
      ch.path = { type: 'circle', center: new THREE.Vector3(0, 0, 0), radius: Math.max(0.9, Math.hypot(p.x, p.z)), dir: ch.path.dir };
    } else ch.placeAt(Math.cos(ba) * r, Math.sin(ba) * r, 0);
    const a = Math.atan2(ch.group.position.z, ch.group.position.x);
    ch.heading = Math.atan2(-Math.sin(a) * ch.path.dir, Math.cos(a) * ch.path.dir);
  } else { // scene / free layout: stand still in the nearest free spot, facing the camera
    const p = freeSpot(ch); ch.path = { type: 'still' }; ch.placeAt(p.x, p.z, 0);
    ch.heading = Math.atan2(camera.position.x - p.x, camera.position.z - p.z); ch.setState('idle');
  }
  drapeWorld?.placed(); ch.springs.reset();
  for (const c of ch.cloths) c.reset();
}
// nearest point to the stage centre (on a widening spiral) with room to stand
function freeSpot(skip) {
  let best = null, bc = -Infinity;
  for (let k = 0; k < 400; k++) {
    const r = 0.3 * Math.sqrt(k), a = k * 2.39996, x = Math.cos(a) * r, z = Math.sin(a) * r, c = clearance(x, z, skip);
    if (c >= 0.05) return { x, z };
    if (c > bc) { bc = c; best = { x, z }; }
  }
  return best;
}

// ---------------------------------------------------------------- GUI
const gui = new GUI({ title: 'Human' });
const edit = {
  preset: 'male', age: 30, sex: 1, height: 1.72, autoHeight: false, fat: 0.35, muscle: 0.5, breast: 0, hips: 0.5, shoulders: 0.5, belly: 0.3, skin: 0.5, hair: 'short', hairColor: '#1b1410',
  top: 'tee', topColor: '#2f5d8a', stripe: false, stripeColor: '#f2f0ea', bottom: 'jeans', bottomColor: '#2b3f66', skirtLength: 0.55, shoes: 'sneakers', shoeColor: '#e8e4dc',
  state: 'walk',
};
const fBody = gui.addFolder('Selected character — body');
const fOut = gui.addFolder('Selected character — outfit');
const fAct = gui.addFolder('Selected character — action');
const fFace = gui.addFolder('Selected character — face');
const fWorld = gui.addFolder('World');

fBody.add(edit, 'preset', Object.keys(PRESETS)).onChange((p) => { Object.assign(edit, PRESETS[p], OUTFITS[p]); gui.controllersRecursive().forEach((c) => c.updateDisplay()); });
const BODIES = { 'MakeHuman (realistic)': 'realistic', 'Google GNM (adults)': 'gnm', procedural: 'procedural' };
fBody.add(settings, 'body', BODIES).name('body model'); // for rebuild and add; follows the selected character
fBody.add(edit, 'age', 3, 70, 1).onChange(() => { if (edit.autoHeight) { edit.height = +defaultHeight(edit.age, edit.sex).toFixed(2); hC.updateDisplay(); } });
fBody.add(edit, 'sex', 0, 1, 0.01).name('sex (0 F – 1 M)');
const hC = fBody.add(edit, 'height', 0.85, 2.05, 0.01);
fBody.add(edit, 'autoHeight').name('height from age');
fBody.add(edit, 'fat', 0, 1, 0.01); fBody.add(edit, 'muscle', 0, 1, 0.01);
fBody.add(edit, 'breast', 0, 1, 0.01); fBody.add(edit, 'hips', 0, 1, 0.01); fBody.add(edit, 'shoulders', 0, 1, 0.01); fBody.add(edit, 'belly', 0, 1, 0.01);
fBody.add(edit, 'skin', 0, 1, 0.01).name('skin tone').onChange(() => { edit.skinHex = null; }); // the slider replaces an exact colour
fBody.add(edit, 'hair', HAIR); fBody.addColor(edit, 'hairColor');
// GNM only: the face, and the seed of everything the sliders don't set
const gnmUI = { ...GNM_DEFAULTS };
const fGnm = fBody.addFolder('GNM face and build');
const gnmChanged = () => { if (selected?.body.isGNM) rebuildSelected(); };
fGnm.add({ dice: () => { gnmUI.seed = 1 + Math.floor(Math.random() * 99999); gnmUI.photo = null; fGnm.controllers.forEach((c) => c.updateDisplay()); gnmChanged(); } }, 'dice').name('🎲 New person');
fGnm.add(gnmUI, 'seed', 1, 99999, 1).name('person number').onFinishChange(gnmChanged);
fGnm.add(gnmUI, 'variety', 0, 1.2, 0.01).name('individuality').onFinishChange(gnmChanged);
fGnm.add(gnmUI, 'legs', -2, 2, 0.01).name('leg length').onFinishChange(gnmChanged);
for (const [k, label] of Object.entries(GNM_FACE)) fGnm.add(gnmUI, k, -1, 1, 0.01).name(label).onFinishChange(gnmChanged);
fBody.add({ rebuild: () => rebuildSelected() }, 'rebuild').name('⟳ Rebuild selected');
fBody.add({ add: () => addFromEditor() }, 'add').name('＋ Add as new character');

fOut.add(edit, 'top', Object.keys(TOPS)); fOut.addColor(edit, 'topColor'); fOut.add(edit, 'stripe'); fOut.addColor(edit, 'stripeColor');
fOut.add(edit, 'bottom', Object.keys(BOTTOMS)); fOut.addColor(edit, 'bottomColor'); fOut.add(edit, 'skirtLength', 0.2, 0.95, 0.01).name('skirt/dress length');
fOut.add(edit, 'shoes', Object.keys(SHOES)); fOut.addColor(edit, 'shoeColor');
fOut.add({ apply: () => redressSelected() }, 'apply').name('✓ Apply outfit (fast)');

fAct.add(edit, 'state', ['idle', 'walk', 'jog', 'run', 'wave', 'dance']).onChange((s) => { if (!selected) return; selected.loco.gesture = s === 'wave' ? 'wave' : null; selected.setState(s === 'wave' ? 'idle' : s); if (s === 'idle' || s === 'wave' || s === 'dance') selected.path = { type: 'still' }; else if (selected.path.type === 'still' && settings.layout === 'stroll') layoutChar(selected, chars.indexOf(selected), chars.length); });
// motion library: an action clip (full body) and a walking style for the selected character
const motionPick = { act: '—', walkStyle: 'normal' };
const actOpts = { '— none —': '—' }; for (const [g, list] of MOTION_GROUPS) for (const k of list) actOpts[`${g}: ${MOTION_LABEL[k] || k}`] = k;
const walkOpts = { normal: 'normal' }; for (const k of WALK_STYLES) walkOpts[MOTION_LABEL[k] || k] = k;
fAct.add(motionPick, 'act', actOpts).name('action clip').onChange((k) => { if (!selected) return; if (k !== '—' && !selected.mocap?.clips[k]) return setStatus(`"${MOTION_LABEL[k] || k}" isn't in the loaded motion library`); selected.setAct(k === '—' ? null : k); });
fAct.add(motionPick, 'walkStyle', walkOpts).name('walk style').onChange((k) => { if (!selected) return; if (k !== 'normal' && !selected.mocap?.clips[k]) return setStatus(`"${MOTION_LABEL[k] || k}" walk isn't in the loaded motion library`); selected.setWalkStyle(k === 'normal' ? null : k); });
fAct.add({ rag: () => selected?.goRagdoll(new THREE.Vector3(0, 30, -60).applyAxisAngle(new THREE.Vector3(0, 1, 0), selected.heading)) }, 'rag').name('Ragdoll (R)');
fAct.add({ up: () => selected?.recover() }, 'up').name('Get up (G)');
const exportOpts = { size: 'compact' };
fAct.add(exportOpts, 'size', Object.fromEntries(Object.entries(GLB_SIZES).map(([k, v]) => [v, k]))).name('GLB size');
fAct.add({ ex: () => exportSelected() }, 'ex').name('⬇ Export GLB');
fAct.add({ del: () => removeSelected() }, 'del').name('✕ Remove');

// face: expression presets, a few direct shapes, gaze, talking, live capture and recorded tracks
const faceUI = { expression: 'neutral', amount: 1, talk: false, jawOpen: 0, smile: 0, blink: 0, browsUp: 0, lookX: 0, lookY: 0, mirror: true };
const capture = new FaceCapture(); capture.onStatus = (t) => setStatus(t);
let lastTrack = null;
const fc = () => selected?.body.face;
const noFace = () => { setStatus('this character has no face rig (realistic bodies at normal or fine quality have one)'); return null; };
fFace.add(faceUI, 'expression', Object.keys(EXPRESSIONS)).onChange((v) => (fc() || noFace())?.setExpression(v, faceUI.amount));
fFace.add(faceUI, 'amount', 0, 1, 0.01).onChange((v) => fc()?.setExpression(faceUI.expression, v));
fFace.add(faceUI, 'talk').onChange((v) => { const f = fc(); if (f) f.talk = v ? 1 : 0; });
const shape = (key, names) => fFace.add(faceUI, key, 0, 1, 0.01).onChange((v) => { const f = fc(); if (f) for (const n of names) f.set(n, v); });
shape('jawOpen', ['jawOpen']); shape('smile', ['mouthSmileLeft', 'mouthSmileRight']); shape('blink', ['eyeBlinkLeft', 'eyeBlinkRight']); shape('browsUp', ['browInnerUp', 'browOuterUpLeft', 'browOuterUpRight']);
const look = () => { const f = fc(); if (!f) return; const x = faceUI.lookX, y = faceUI.lookY;
  f.set('eyeLookOutLeft', Math.max(0, x)); f.set('eyeLookInRight', Math.max(0, x)); f.set('eyeLookInLeft', Math.max(0, -x)); f.set('eyeLookOutRight', Math.max(0, -x));
  for (const S of ['Left', 'Right']) { f.set('eyeLookUp' + S, Math.max(0, y)); f.set('eyeLookDown' + S, Math.max(0, -y)); } };
fFace.add(faceUI, 'lookX', -1, 1, 0.01).name('look left/right').onChange(look);
fFace.add(faceUI, 'lookY', -1, 1, 0.01).name('look up/down').onChange(look);
fFace.add({ cam: () => { const f = fc() || noFace(); if (f) capture.start(f, 'webcam').catch((e) => setStatus('webcam: ' + e.message)); } }, 'cam').name('● Face capture: webcam');
fFace.add({ vid: () => { const f = fc() || noFace(); if (!f) return; const i = document.createElement('input'); i.type = 'file'; i.accept = 'video/*'; i.onchange = () => i.files[0] && capture.start(f, i.files[0]).catch((e) => setStatus('video: ' + e.message)); i.click(); } }, 'vid').name('● Face capture: video file');
fFace.add(faceUI, 'mirror').name('mirror (webcam)').onChange((v) => (capture.mirror = v));
fFace.add({ rec: () => { if (capture.recording) { lastTrack = capture.record(false); setStatus(`recorded ${lastTrack?.frames.length || 0} face frames`); } else { capture.record(true); setStatus('recording face… press again to stop'); } } }, 'rec').name('⏺ Record / stop');
fFace.add({ stop: () => { capture.stop(); setStatus('face capture stopped'); } }, 'stop').name('■ Stop capture');
fFace.add({ play: () => { const f = fc() || noFace(); if (f && lastTrack) { f.track = new FaceTrack(lastTrack); setStatus('playing recorded face track'); } } }, 'play').name('▶ Play recording on selected');
fFace.add({ save: () => { if (!lastTrack) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(lastTrack)], { type: 'application/json' })); a.download = 'face-track.json'; a.click(); } }, 'save').name('⬇ Save recording (JSON)');

fWorld.add(settings, 'layout', ['stroll', 'lineup']).onChange(relayout);
fWorld.add(settings, 'anim', ['mocap', 'procedural']).name('animation').onChange((v) => chars.forEach((c) => c.setMocap(null, v === 'mocap')));
fWorld.add(settings, 'quality', Object.keys(VOX)).name('mesh quality (new builds)');
fWorld.add(settings, 'wind', 0, 8, 0.1).onChange((v) => { pw.clothWorld.wind.set(v, 0, v * 0.35); drapeWorld?.wind.set(v, 0, v * 0.35); });
fWorld.add(settings, 'springs', 0, 2, 0.05).name('jiggle').onChange((v) => chars.forEach((c) => (c.springs.strength = v)));
fWorld.add(settings, 'ballSpeed', 4, 30, 1).name('ball speed');
fWorld.add(settings, 'slowmo').name('slow motion');
fWorld.add(settings, 'colliders').name('show colliders');
fWorld.add(settings, 'skeleton').name('show skeleton').onChange(updateHelpers);
fWorld.add({ imp: () => fileInput.click() }, 'imp').name('⬆ Import rigged GLB');
fWorld.add({ clr: () => [...pw.balls].forEach((b) => pw.removeBall(b)) }, 'clr').name('clear balls');
fAct.open(); fBody.close(); fOut.close();

function userFromEdit() {
  const { age, sex, height, fat, muscle, breast, hips, shoulders, belly, skin, skinHex, lipHex, brows, browShape, hairline, beard, eyes, hair, hairColor, name } = edit;
  return { age, sex, height, fat, muscle, breast, hips, shoulders, belly, skin, skinHex, lipHex, brows, browShape, hairline, beard, eyes, hair, hairColor, name, gnm: { ...gnmUI }, seed: Math.random() * 1e6 | 0 };
}
function outfitFromEdit() {
  const { top, topColor, stripe, stripeColor, bottom, bottomColor, skirtLength, shoes, shoeColor } = edit;
  return { top, topColor, stripe, stripeColor, bottom, bottomColor, skirtLength, shoes, shoeColor };
}
function factoryOnSelect() { try { window.__factory?.onSelect?.(); } catch {} }
function select(ch) {
  selected = ch;
  if (!ch) return;
  if (ch.source !== 'glb') {
    Object.assign(edit, { skinHex: null, lipHex: undefined, brows: undefined, browShape: undefined, hairline: undefined, beard: undefined, eyes: undefined, name: undefined }, ch.user);
    settings.body = ch.body.isGNM ? 'gnm' : ch.body.isMH ? 'realistic' : 'procedural';
    if (ch.user.gnm) Object.assign(gnmUI, GNM_DEFAULTS, ch.user.gnm);
  }
  Object.assign(edit, ch.outfit || {});
  edit.state = ch.loco.gesture === 'wave' ? 'wave' : (ch.state || 'idle');
  motionPick.act = ch.loco.act || '—'; motionPick.walkStyle = ch.walkStyle || 'normal';
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
  factoryOnSelect();
  setStatus(`selected: ${ch.user.name || ch.user.preset || 'imported'}${ch.stats ? ` — ${ch.stats.tris.toLocaleString()} tris` : ''}`);
}
async function rebuildSelected() {
  if (!selected || selected.source === 'glb') return;
  const old = selected;
  // a newer rebuild of the same character supersedes this one
  const token = (old._rebuildToken = (old._rebuildToken || 0) + 1);
  const ch = await spawn(edit.preset, userFromEdit(), outfitFromEdit(), chars.indexOf(old), false);
  // discard if the character was removed/replaced meanwhile, or a newer rebuild started
  const i = chars.indexOf(old);
  if (i < 0 || old.disposed || old._rebuildToken !== token) { ch.dispose(); setStatus('rebuild discarded (character changed meanwhile)'); return; }
  ch.attach(scene, pw);
  ch.state = old.state; ch.springs.strength = settings.springs;
  chars[i] = ch;
  ch.group.position.copy(old.group.position); ch.heading = old.heading; ch.path = old.path; ch.setState(old.state || 'idle');
  for (const c of ch.cloths) c.reset();
  old.dispose();
  if (selected === old) select(ch);
  updateHelpers();
}
async function addFromEditor() {
  const ch = await spawn(edit.preset, userFromEdit(), outfitFromEdit(), chars.length);
  chars.push(ch); placeNew(ch); select(ch); updateHelpers();
}
function redressSelected() {
  if (!selected) return;
  selected.user.hair = edit.hair; selected.user.hairColor = edit.hairColor;
  selected.dressUp(outfitFromEdit());
  for (const c of selected.cloths) c.reset();
}
function removeSelected() {
  if (!selected) return;
  const i = chars.indexOf(selected);
  if (i >= 0) chars.splice(i, 1);
  selected.dispose(); select(chars[0] || null); updateHelpers();
}
async function exportSelected() {
  if (!selected) return;
  setStatus('exporting…');
  const size = exportOpts.size;
  try {
    const blob = await exportGLB(selected, size);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `human_${selected.user.preset || 'imported'}${size === 'full' ? '' : '_' + size}.glb`; a.click();
    setStatus(`exported GLB, ${(blob.size / 1e6).toFixed(1)} MB (${GLB_SIZES[size]}; body + skinned clothes; simulated cloth/hair is not included)`);
  } catch (e) { console.error(e); setStatus('export failed: ' + e.message); }
}

// ---------------------------------------------------------------- GLB import
const fileInput = Object.assign(document.createElement('input'), { type: 'file', accept: '.glb,.gltf,.vrm' });
fileInput.onchange = () => fileInput.files[0] && importFile(fileInput.files[0]);
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) (f.type.startsWith('image/') ? window.__factory.openPhoto(f) : importFile(f)); });
async function importFile(file) {
  try {
    setStatus('importing ' + file.name + '…');
    const { body, P } = await loadGLB(await file.arrayBuffer(), {});
    const ch = new Character({ body, P, colliders: [], user: { preset: file.name, hair: 'none' }, seed: chars.length + 1, source: 'glb' });
    setupImported(ch);
    ch.onHit = onHit;
    ch.setMocap(await clipsReady, settings.anim === 'mocap');
    if (drapeWorld) { ch.drapeWorld = drapeWorld; drapeWorld.addCharacter(ch, body.main); }
    ch.dressUp({ top: 'none', bottom: 'none', shoes: 'barefoot' });
    ch.attach(scene, pw);
    chars.push(ch); placeNew(ch); select(ch); updateHelpers();
    setStatus(`imported ${file.name}: ${Object.keys(ch.rig.map).length} bones mapped`);
  } catch (err) { console.error(err); setStatus('import failed: ' + err.message); }
}

// ---------------------------------------------------------------- input
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
  ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  if (e.shiftKey) {
    // pick the character whose colliders are closest to the ray
    let best = null, bd = 0.25;
    for (const ch of chars) for (const c of ch.colliders) {
      const d = ray.ray.distanceSqToSegment(c.a, c.b);
      if (Math.sqrt(d) - c.r < bd) { bd = Math.sqrt(d) - c.r; best = ch; }
    }
    if (best) select(best);
    return;
  }
  const from = camera.position.clone().addScaledVector(ray.ray.direction, 0.5);
  pw.throwBall(from, ray.ray.direction, settings.ballSpeed);
});
window.addEventListener('keydown', (e) => {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (e.key === 'r' && selected) selected.goRagdoll(new THREE.Vector3(0, 30, -60).applyAxisAngle(new THREE.Vector3(0, 1, 0), selected.heading));
  if (e.key === 'g' && selected) selected.recover();
});

// ---------------------------------------------------------------- debug helpers
const helpers = new THREE.Group(); scene.add(helpers);
function updateHelpers() {
  helpers.clear();
  if (settings.skeleton) for (const ch of chars) helpers.add(new THREE.SkeletonHelper(ch.body.mesh));
}
const capMat = new THREE.MeshBasicMaterial({ color: 0xff5533, wireframe: true, transparent: true, opacity: 0.35 });
const capMeshes = [];
function drawColliders() {
  let k = 0;
  if (settings.colliders) for (const ch of chars) for (const c of ch.colliders) {
    let m = capMeshes[k];
    if (!m) { m = new THREE.Mesh(new THREE.CapsuleGeometry(1, 1, 4, 8), capMat); capMeshes.push(m); scene.add(m); }
    const L = c.a.distanceTo(c.b);
    m.visible = true;
    m.position.copy(c.a).add(c.b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.b.clone().sub(c.a).normalize());
    m.scale.set(c.r, (L + 2 * c.r) / 3 / 1, c.r);
    m.geometry.dispose(); m.geometry = new THREE.CapsuleGeometry(1, Math.max(0.001, L / c.r), 3, 8);
    m.scale.set(c.r, c.r, c.r);
    k++;
  }
  for (; k < capMeshes.length; k++) capMeshes[k].visible = false;
}

// ---------------------------------------------------------------- startup
pw.onStep.push((h) => { for (const ch of chars) ch.stepPhysics(h, pw.clothWorld); });
(async () => {
  if (q.get('cloth') !== 'pbd') drapeWorld = await DrapeWorld.create(pw);
  if (drapeWorld) drapeWorld.wind.set(settings.wind, 0, settings.wind * 0.35);
  // first view: a small cast in MakeHuman clothes, each doing something different
  // (public/scenes/welcome.json, a shot file); ?who=male,female,... gives the plain preset line-up
  let welcome = null;
  if (!q.get('who')) {
    await null; // `shot` is created below, after this function starts
    try { welcome = await (await fetch(import.meta.env.BASE_URL + 'scenes/welcome.json')).json(); await shot.apply(welcome, { onStatus: setStatus }); }
    catch (e) { console.warn('welcome scene:', e.message); welcome = null; }
  }
  if (!welcome) {
    const names = (q.get('who') || 'male,female,boy,girl').split(',');
    const built = await Promise.all(names.map((n, i) => spawn(n, {}, null, i)));
    chars.push(...built);
    relayout();
  }
  // let cloth settle before showing
  for (let i = 0; i < 90; i++) { for (const ch of chars) ch.update(1 / 60); pw.step(1 / 60); }
  select(chars[0]);
  if (welcome) { const v = welcome.camera.view; camera.position.set(...v.pos); controls.target.set(...v.target); camera.fov = v.fov; camera.updateProjectionMatrix(); }
  else { camera.position.set(0, 2.4, 8.5); controls.target.set(0, 0.9, 0); }
  if (q.get('cam') === 'close') { camera.position.set(1.6, 1.5, 3.4); controls.target.set(0, 1.0, 0); }
  // solver cloth starts from the pose after the settle loop (attached earlier, its pins and the
  // body colliders would jump the whole distance walked in its first step)
  if (drapeWorld) { for (const ch of chars) for (const c of ch.cloths) if (c.ready) c.reset(); drapeWorld.placed(); }
  await Promise.all(chars.flatMap((c) => c.cloths.map((k) => k.ready)).filter(Boolean));
  setStatus(`${chars.length} characters — ${chars.reduce((a, c) => a + c.stats.tris, 0).toLocaleString()} body tris — cloth: ${drapeWorld ? `three-drape on WebGPU (${drapeWorld.precision})` : 'position-based (no WebGPU)'}`);
  window.__ready = true;
})();
window.__app = { chars, pw, settings, renderer, sun, scene, camera, controls, spawn, spawnFromSpec, relayout, clearance, freeSpot, select: (i) => select(chars[i]), importFile, rebuildSelected, removeSelected };
// factories (character / costume / motion)
async function spawnFromSpec(preset, user, outfit, replace, bodyKind = 'realistic') {
  const prevBody = settings.body; settings.body = bodyKind;
  const old = replace ? selected : null;
  let ch;
  try { ch = await spawn(preset, user, outfit, old ? chars.indexOf(old) : chars.length, !old); } finally { settings.body = prevBody; }
  if (old && chars.includes(old)) {
    ch.attach(scene, pw); ch.springs.strength = settings.springs;
    chars[chars.indexOf(old)] = ch; ch.group.position.copy(old.group.position); ch.heading = old.heading; ch.path = old.path; ch.setState(old.state || 'idle');
    old.dispose();
  } else { chars.push(ch); placeNew(ch); }
  select(ch); updateHelpers();
  return ch;
}
// crowd members: coarse body, MakeHuman clothes only (no cloth simulation), no ragdoll
async function spawnLite({ preset, user, outfit, expression }, slot) {
  const prevBody = settings.body; settings.body = 'realistic';
  try {
    const ch = await spawn(preset, user, outfit, 1000 + slot, false, { lite: true });
    await ch.dressed; ch.body.face?.setExpression(expression);
    return ch;
  } finally { settings.body = prevBody; }
}
const factory = mountFactory({ chars, camera, controls, setStatus, selected: () => selected, spawnFromSpec, spawnLite, scene, sun,
  setLayoutFree: () => { settings.layout = 'scene'; } });
window.__factory = factory;
// shots: export / rebuild / camera marks / headless frames (tools/render.mjs)
const shot = new Shot({
  chars, camera, controls, settings, factory, setStatus, scene, canvas: renderer.domElement,
  clearChars: async () => { for (const c of chars.splice(0)) c.dispose(); selected = null; updateHelpers(); },
  // a shot loaded successfully: the old characters go, the newly built ones (not yet in `chars`) take over
  replaceChars: async (list) => { for (const c of chars.splice(0, chars.length, ...list)) c.dispose(); select(chars[0] || null); updateHelpers(); },
  spawnChar: async (c, i) => {
    const prevBody = settings.body; settings.body = c.body || 'realistic';
    try { const ch = await spawn(c.preset || c.user?.preset, c.user || {}, c.outfit || null, i, true); ch.springs.strength = settings.springs; ch.obstacles = pw.clothWorld.boxes; ch.others = chars; ch.onHit = onHit; return ch; }
    finally { settings.body = prevBody; }
  },
  relayout: () => relayout(),
  advance: (sec) => window.__advanceAsync(sec),
  render: () => window.__render(),
});
factory.shot = shot; window.__shot = shot;
window.__advance = (sec) => { for (let t = 0; t < sec; t += 1 / 60) { factory.player.update(1 / 60); factory.crowd.update(1 / 60); for (const ch of chars) ch.update(1 / 60); separateCharacters(chars); pw.step(1 / 60); drapeWorld?.step(1 / 60); } };
// awaits each cloth step (the WebGPU solver is asynchronous): for tests and captures
window.__advanceAsync = async (sec) => { for (let t = 0; t < sec - 1e-9; t += 1 / 60) { const h = Math.min(1 / 60, sec - t); factory.player.update(h); factory.crowd.update(h); for (const ch of chars) ch.update(h); separateCharacters(chars); pw.step(h); await drapeWorld?.step(h); } };
window.__drape = () => drapeWorld;
scene.onBeforeRender = () => { for (const ch of chars) for (const c of ch.cloths) c.beforeRender?.(); };
window.__render = () => { const r = drapeWorld?.showResolved(); renderer.render(scene, camera); r?.(); };
window.__settings = settings;

const timer = new THREE.Timer();
renderer.setAnimationLoop(() => {
  timer.update();
  let dt = Math.min(0.05, timer.getDelta());
  if (settings.slowmo) dt *= 0.25;
  if (q.get('freeze') === null) {
    factory.player.update(dt);
    factory.crowd.update(dt);
    shot.step(dt);
    for (const ch of chars) ch.update(dt);
    separateCharacters(chars);
    pw.step(dt);
    drapeWorld?.step(dt); // not awaited: three-drape overlaps a step with the last one's readback
  }
  drawColliders();
  controls.update();
  // draw characters in the pose their cloth was solved against (see DrapeWorld.showResolved)
  const restorePose = drapeWorld && !settings.noSync ? drapeWorld.showResolved() : null;
  if (!q.has('norender')) renderer.render(scene, camera); // ?norender: headless tests on a software GPU
  restorePose?.();
});
window.THREE = THREE;
window.__cam = (x, y, z, tx, ty, tz) => { camera.position.set(x, y, z); controls.target.set(tx, ty, tz); controls.update(); };
window.__rag = (i) => { const c = chars[i]; c.goRagdoll(new THREE.Vector3(0, 20, -50).applyAxisAngle(new THREE.Vector3(0, 1, 0), c.heading)); };
