// Runs in the app's page for tools/characters.mjs: photo -> dressed GNM character -> GLB files, and
// character sheets drawn from the exported GLB (read back in, so the sheets show what the file holds).
import * as THREE from 'three';
import { readPhoto, fitFace, fitMarks } from '../../src/face/photofit.js';
import { photoColors } from '../../src/face/photocolor.js';
import { GNM_DEFAULTS } from '../../src/body/gnmbody.js';
import { HAIR_STYLES, clothesCatalog } from '../../src/body/mhbody.js';
import { PRESETS } from '../../src/body/params.js';
import { EYES } from '../../src/factory/spec.js';
import { MOTION_LABEL } from '../../src/anim/motions.js';
import { POSES } from '../../src/anim/poses.js';
import { ARKIT, EXPRESSIONS } from '../../src/face/arkit.js';
import { exportGLB, exportFaceGLB } from '../../src/io/glb.js';

export const WEAR = { female: ['joepal_crude_t-shirt_female', 'toigo_wool_pants', 'toigo_ballet_flats'], male: ['elvs_crude_t-shirt_male', 'toigo_wool_pants', 'shoes01'] };
const HAIR = { female: 'long', male: 'short' };
const app = () => window.__app, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clear = () => { while (app().chars.length) { app().select(0); app().removeSelected(); } };

// textures load on their own: an export or a picture taken before they arrive would miss them
async function textures(ch) {
  const waiting = () => { let n = 0; ch.group.traverse((o) => { for (const m of [o.material].flat()) if (m) for (const v of Object.values(m)) if (v?.isTexture && !v.isRenderTargetTexture) { const i = v.image; if (!i || (i instanceof HTMLImageElement && !(i.complete && i.naturalWidth))) n++; } }); return n; };
  for (let t = 0; waiting(); t += 50) { if (t > 30000) throw new Error('some textures did not load'); await sleep(50); }
}

// every name and number in a look, checked before any time is spent on building
const NUMBERS = { height: [1.4, 2.05], age: [18, 90], fat: [0, 1], muscle: [0, 1], belly: [0, 1], shoulders: [0, 1], hips: [0, 1], breast: [0, 1], likeness: [0, 1.6], brows: [0, 2] };
const KEYS = new Set([...Object.keys(NUMBERS), 'body', 'hair', 'hairColor', 'skin', 'lips', 'eyes', 'beard', 'wear', 'colors', 'tints', 'name']);
export async function checkLook(look) {
  const bad = [], hex = (k) => { if (look[k] != null && !/^#[0-9a-f]{6}$/i.test(look[k])) bad.push(`${k} must be a colour like #a06040`); };
  const cat = await clothesCatalog(), slots = new Set(cat.map((c) => c.slot));
  for (const k of Object.keys(look)) if (!KEYS.has(k)) bad.push(`unknown setting "${k}"`);
  if (!Object.hasOwn(WEAR, look.body)) bad.push('body must be female or male');
  if (look.hair != null && look.hair !== 'none' && !HAIR_STYLES.includes(look.hair)) bad.push(`hair "${look.hair}" is not one of none, ${HAIR_STYLES.join(', ')}`);
  if (look.eyes != null && !EYES.includes(look.eyes)) bad.push(`eyes "${look.eyes}" is not one of ${EYES.join(', ')}`);
  for (const k of ['skin', 'hairColor', 'lips']) hex(k);
  for (const [k, [a, b]] of Object.entries(NUMBERS)) if (look[k] != null && !(typeof look[k] === 'number' && look[k] >= a && look[k] <= b)) bad.push(`${k} must be a number from ${a} to ${b}`);
  if (look.wear != null && !Array.isArray(look.wear)) bad.push('wear must be a list of clothes');
  else for (const n of look.wear || []) if (!cat.some((c) => c.name === n)) bad.push(`no clothes called "${n}"`);
  for (const [k, v] of [...Object.entries(look.tints || {}), ...Object.entries(look.colors || {})]) if (!slots.has(k) || !/^#[0-9a-f]{6}$/i.test(v)) bad.push(`colour for "${k}": use a slot (${[...slots].join(', ')}) and a colour like #a06040`);
  const b = look.beard; if (b != null && typeof b !== 'boolean' && !(typeof b === 'object' && Object.entries(b).every(([k, v]) => ['moustache', 'chin', 'cheeks'].includes(k) && v >= 0 && v <= 1))) bad.push('beard must be true, false or { "moustache": 0..1, "chin": 0..1, "cheeks": 0..1 }');
  return bad;
}
export async function lists() { return { hair: ['none', ...HAIR_STYLES], eyes: EYES, clothes: Object.groupBy(await clothesCatalog(), (c) => c.slot), poses: Object.keys(POSES), motions: Object.keys(MOTION_LABEL).filter((k) => !k.startsWith('walk_')), expressions: Object.keys(EXPRESSIONS) }; }

// photo -> character in the scene. The look's settings win over what was read from the photo.
export async function build(url, look, title) {
  clear();
  const photo = await readPhoto(await (await fetch(url)).blob()), fit = await fitFace(photo), marks = await fitMarks(photo, fit), c = photoColors(photo), sex = look.body, warn = [];
  if (photo.faceWidth < 90) warn.push('the face is small in this picture');
  if (Math.max(Math.abs(photo.yaw), Math.abs(photo.pitch)) > 0.45) warn.push('the head is turned far to the side, up or down');
  if (photo.faces > 1) warn.push(`${photo.faces} faces in the picture: used the biggest`);
  if (fit.error > 1) warn.push(`weak match (${fit.error.toFixed(1)} mm)`);
  if (!c.hair && !look.hairColor) warn.push('hair colour not found, used near black');
  const pick = Object.fromEntries(['height', 'age', 'fat', 'muscle', 'belly', 'shoulders', 'hips', 'breast'].filter((k) => look[k] != null).map((k) => [k, look[k]]));
  const beard = look.beard === false ? null : look.beard && typeof look.beard === 'object' ? look.beard : look.beard === true || sex === 'male' ? c.beard : null;
  const user = { ...PRESETS[sex], ...pick, name: title, skinHex: look.skin || c.skin, hair: look.hair || HAIR[sex], hairColor: look.hairColor || c.hair || '#16100c', eyes: look.eyes || c.eyes || 'brown', lipHex: look.lips || c.lips, brows: look.brows ?? c.brows, browShape: look.brows == null ? marks.browShape : null, hairline: marks.hairline, beard, gnm: { ...GNM_DEFAULTS, variety: 0, photo: fit.c, likeness: look.likeness ?? 1 } };
  const outfit = { top: 'none', bottom: 'none', shoes: 'barefoot', stripe: false, wear: look.wear || WEAR[sex], tints: look.tints || {}, dyes: look.colors || {} };
  const ch = await app().spawnFromSpec(sex, user, outfit, false, 'gnm');
  ch.path = { type: 'still' }; ch.setState('idle'); await ch.dressed;
  if (user.hair !== 'none' && !ch.body.proxies?.hair) throw new Error('the hair did not load');
  await textures(ch); await window.__advanceAsync(0.5);
  return { error: +fit.error.toFixed(2), warn, user, outfit };
}

// ---------------------------------------------------------------- likeness
// How far apart two tracked faces are: RMS distance of the landmarks after moving, turning and scaling
// one onto the other, in % of the face's width.
export function apart(a, b, n = 468) {
  const mid = (p) => { let x = 0, y = 0; for (let i = 0; i < n; i++) { x += p[i * 2] / n; y += p[i * 2 + 1] / n; } return [x, y]; }, [ax, ay] = mid(a), [bx, by] = mid(b);
  let re = 0, im = 0, bb = 0, x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < n; i++) { const p = a[i * 2] - ax, q = a[i * 2 + 1] - ay, u = b[i * 2] - bx, v = b[i * 2 + 1] - by; re += p * u + q * v; im += q * u - p * v; bb += u * u + v * v; x0 = Math.min(x0, p); x1 = Math.max(x1, p); }
  re /= bb; im /= bb; let e = 0;
  for (let i = 0; i < n; i++) { const u = b[i * 2] - bx, v = b[i * 2 + 1] - by; e += (a[i * 2] - ax - (re * u - im * v)) ** 2 + (a[i * 2 + 1] - ay - (im * u + re * v)) ** 2; }
  return 100 * Math.sqrt(e / n) / (x1 - x0);
}
// the head with these coefficients, seen by the tracker as the photo was: same turn, same expression
async function seenFrom(photo, expression, user, coefs, far) {
  const size = 720, fov = 2 * Math.atan(0.19 / far) * 180 / Math.PI;
  const { renderFace } = await import('../gnm/renderface.js'); let yaw = -photo.yaw, pitch = photo.pitch - 0.13, r; // the camera moves, not the head; a level head reads 0.13
  for (let k = 0; k < 3; k++) {
    const f = await renderFace({ ...user, hair: undefined, gnm: { ...user.gnm, photo: coefs }, shapes: expression, yaw, pitch, fov, dist: far, size }); r = await readPhoto(f.canvas);
    const dy = photo.yaw - r.yaw, dp = photo.pitch - r.pitch; if (k === 2 || Math.hypot(dy, dp) < 0.02) break; yaw -= dy; pitch += dp;
  }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < 468; i++) { x0 = Math.min(x0, r.points[i * 2]); x1 = Math.max(x1, r.points[i * 2]); y0 = Math.min(y0, r.points[i * 2 + 1]); y1 = Math.max(y1, r.points[i * 2 + 1]); }
  const m = 0.38 / size; // metres per pixel at the face
  return { points: r.points, camera: [yaw, pitch], off: Math.hypot(photo.yaw - r.yaw, photo.pitch - r.pitch), at: [((x0 + x1) / 2 - size / 2) * m, (size / 2 - (y0 + y1) / 2) * m, (y1 - y0) * m] };
}
// Distance changes a face's proportions and a photo doesn't say how far away it was taken: use the
// distance that fits best (for every face that is compared).
export async function seenLike(photo, expression, user, coefs) {
  let best = null; for (const far of [0.5, 0.9, 1.6, 3]) { const r = await seenFrom(photo, expression, user, coefs, far); r.apart = apart(photo.points, r.points); r.far = far; if (!best || r.apart < best.apart) best = r; }
  return best;
}
// An exact copy of a face still reads this far apart, as the tracker and the fitted expression are not
// exact (measured: mean over renders of 18 bald faces, each compared with its own model). Hair in the
// photo moves the landmarks too: with it an exact copy reads about 0.87, a score of 5 or so. Giving the
// model hair does not help, as it is never the same hair.
const SAME = 0.34;
// 10: as close as an exact copy reads at best; 0: no closer to the photo than the average face is
export async function compare(url, user) {
  const photo = await readPhoto(await (await fetch(url)).blob()), { expression } = await fitFace(photo);
  const seen = await seenLike(photo, expression, user, user.gnm.photo), own = seen.apart, average = (await seenLike(photo, expression, user, user.gnm.photo.map(() => 0))).apart;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < 468; i++) { x0 = Math.min(x0, photo.points[i * 2]); x1 = Math.max(x1, photo.points[i * 2]); y0 = Math.min(y0, photo.points[i * 2 + 1]); y1 = Math.max(y1, photo.points[i * 2 + 1]); }
  const r3 = (v) => +v.toFixed(3);
  return { score: Math.round(20 * Math.min(1, Math.max(0, (average - own) / Math.max(0.1, average - SAME)))) / 2, // steps of a half: the measurement is no finer
     own: r3(own), average: r3(average), camera: [...seen.camera.map(r3), seen.far], at: seen.at.map((v) => +v.toFixed(4)), roll: r3(photo.roll), face: [x0 / photo.width, y0 / photo.height, (x1 - x0) / photo.width, (y1 - y0) / photo.height].map(r3), aspect: r3(photo.width / photo.height), expression: Object.fromEntries(Object.entries(expression).filter(([, v]) => v > 0.02).map(([k, v]) => [k, +v.toFixed(2)])) };
}

const base64 = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
export const exportFile = async (kind, size) => base64(await (kind === 'face' ? exportFaceGLB : exportGLB)(app().chars[0], size));

// ---------------------------------------------------------------- the studio: the exported file on a plain backdrop
const BG = '#dfe3e6', INK = '#22282d', SOFT = '#66717a', PPU = 2;
let studio = null, model = null;
function setUp() {
  if (studio) return studio;
  const { scene, sun, renderer } = app();
  for (const o of scene.children) if (!o.isLight && !o.isDirectionalLight && o !== sun.target) o.visible = false; // ground and props
  scene.background = new THREE.Color(BG); scene.fog = null; scene.environmentIntensity = 0.42; for (const o of scene.children) if (o.isHemisphereLight) o.intensity = 0.4;
  sun.position.set(-1.8, 4.2, 4.6); sun.target.position.set(0, 0.9, 0); sun.intensity = 1.8; const s = sun.shadow.camera; s.left = s.bottom = -1.6; s.right = s.top = 1.6; s.updateProjectionMatrix();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.ShadowMaterial({ opacity: 0.22 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps the colours of the model
  return (studio = { scene, renderer, floor, cam: new THREE.PerspectiveCamera(20, 1, 0.05, 60) });
}
export async function open(url) {
  clear(); setUp();
  await app().importFile(new File([await (await fetch(url)).blob()], 'model.glb'));
  const ch = app().chars[0]; if (!ch) throw new Error('the exported file could not be read back');
  ch.path = { type: 'still' }; ch.placeAt(0, 0, 0); ch.setState('idle');
  const faces = []; ch.group.traverse((o) => { if (o.isMesh && o.morphTargetInfluences?.length) faces.push(o); });
  model = { ch, faces, H: ch.P.H, bones: Object.fromEntries(['Head', 'LeftEye', 'RightEye'].map((n) => [n, ch.rig.has(n) ? ch.rig.bone(n) : ch.body.skeleton.bones.find((b) => b.name === n)])) };
  await textures(ch); await window.__advanceAsync(0.3);
  return { height: +model.H.toFixed(3), shapes: Math.max(0, ...faces.map((f) => f.morphTargetInfluences.length)), names: faces.map((f) => f.name) };
}
function express(name) {
  const e = EXPRESSIONS[name]; if (!e) throw new Error(`no expression "${name}"`);
  for (const f of model.faces) for (let i = 0; i < f.morphTargetInfluences.length; i++) { const n = Object.entries(f.morphTargetDictionary || {}).find(([, v]) => v === i)?.[0] ?? ARKIT[i]; f.morphTargetInfluences[i] = e[n] || 0; }
}
// rest pose with the arms lowered to an A: the neutral stance of a model sheet
const STAND = { mask: 'full', root: { drop: 0 }, bones: { LeftArm: { dir: [0.42, -0.9, 0] }, LeftForeArm: { dir: [0.36, -0.93, 0.08] }, RightArm: { dir: [-0.42, -0.9, 0] }, RightForeArm: { dir: [-0.36, -0.93, 0.08] }, LeftUpLeg: { dir: [0.06, -1, 0] }, RightUpLeg: { dir: [-0.06, -1, 0] }, LeftLeg: { dir: [0.03, -1, -0.02] }, RightLeg: { dir: [-0.03, -1, -0.02] }, Spine: { rot: [0, 0, 0] }, Spine1: { rot: [0, 0, 0] }, Spine2: { rot: [0, 0, 0] }, Neck: { rot: [0, 0, 0] }, Head: { rot: [0, 0, 0] } } };
async function take(pose) {
  const { ch } = model, [name, sec] = typeof pose === 'string' ? pose.split('@') : [pose]; ch.placeAt(0, 0, 0); ch.setAct(null); ch.setPose(null, 0.01);
  if (sec !== undefined) { ch.setAct(name, { phase: 0, fade: 50 }); await window.__advanceAsync(+sec); } // a moment of a recorded motion
  else { ch.setPose(name, 0.01); await window.__advanceAsync(0.5); } ch.group.updateMatrixWorld(true);
}
// One picture of the model turned by `turn` degrees. view: 'body' (whole figure, one scale) or 'head'.
function shoot(w, h, { turn = 0, view = 'body', tilt = 0, room = 1.12 }) {
  const { scene, renderer, cam } = studio, { ch, H, bones } = model;
  ch.group.position.set(0, 0, 0); ch.group.rotation.set(0, turn * Math.PI / 180, 0); ch.group.updateMatrixWorld(true);
  const c = new THREE.Vector3(), t = tilt * Math.PI / 180; let tall;
  if (view === 'body') { c.set(0, H * 0.5, 0); tall = H * room; }
  else { bones.Head.getWorldPosition(c); c.y += H * 0.03; tall = H * 0.225 * room; }
  cam.fov = 14; cam.aspect = w / h; const d = tall / 2 / Math.tan(cam.fov * Math.PI / 360);
  cam.position.set(c.x, c.y + d * Math.sin(t), c.z + d * Math.cos(t)); cam.lookAt(c); cam.updateProjectionMatrix();
  renderer.setPixelRatio(1); renderer.setSize(w * PPU, h * PPU, false); renderer.render(scene, cam);
  return renderer.domElement;
}

function sheet(w, h, title, sub) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = BG; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high'; g.textBaseline = 'alphabetic';
  g.fillStyle = INK; g.font = '600 46px "Helvetica Neue", Arial, sans-serif'; g.fillText(title, 60, 84);
  g.fillStyle = SOFT; g.font = '24px "Helvetica Neue", Arial, sans-serif'; g.fillText(sub, 60, 122);
  return { c, g };
}
const label = (g, text, x, y) => { g.fillStyle = SOFT; g.font = '24px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.fillText(text, x, y); g.textAlign = 'left'; };
const png = (c) => c.toDataURL('image/png').split(',')[1];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const ANGLES = [['front', 0], ['three-quarter', -45], ['side', -90], ['back three-quarter', -135], ['back', 180]];

export const SHEETS = {
  async turnaround(title) {
    const W = 3300, top = 170, h = 1180, w = 620, { c, g } = sheet(W, top + h + 70, title, `Turnaround · ${model.H.toFixed(2)} m to the top of the hair`); await take(STAND); express('neutral');
    const room = 1.08, px = h / (model.H * room), y0 = top + h / 2 + model.H / 2 * px;
    ANGLES.forEach(([n, a], i) => { g.drawImage(shoot(w, h, { turn: a, room }), 130 + i * w, top, w, h); label(g, cap(n), 130 + i * w + w / 2, top + h + 40); });
    g.strokeStyle = 'rgba(34,40,45,.16)'; g.lineWidth = 1; g.fillStyle = SOFT; g.font = '20px "Helvetica Neue", Arial, sans-serif'; // height lines
    for (let m = 0; m <= model.H + 0.01; m += 0.5) { const y = Math.round(y0 - m * px) + 0.5; g.beginPath(); g.moveTo(110, y); g.lineTo(W - 60, y); g.stroke(); g.fillText(m.toFixed(1) + ' m', 48, y + 7); }
    return png(c);
  },
  async head(title) {
    const w = 620, h = 720, { c, g } = sheet(60 * 2 + w * 4, 170 + (h + 60) * 2, title, 'Head'); await take(STAND); express('neutral');
    [['front', 0], ['three-quarter left', -40], ['side left', -90], ['back', 180], ['three-quarter right', 40], ['side right', 90], ['from above', 0, 28], ['from below', 0, -24]].forEach(([n, a, t], i) => {
      const x = 60 + (i % 4) * w, y = 160 + (i / 4 | 0) * (h + 60); g.drawImage(shoot(w, h, { turn: a, tilt: t || 0, view: 'head', room: 1.25 }), x, y, w, h); label(g, cap(n), x + w / 2, y + h + 36);
    });
    return png(c);
  },
  async expressions(title, list) {
    const w = 560, h = 610, rows = Math.ceil(list.length / 4), { c, g } = sheet(120 + w * 4, 170 + (h + 60) * rows, title, 'Expressions'); await take(STAND);
    list.forEach((n, i) => { const x = 60 + (i % 4) * w, y = 160 + (i / 4 | 0) * (h + 60); express(n); g.drawImage(shoot(w, h, { turn: -12, view: 'head', room: 1.15 }), x, y, w, h); label(g, cap(n), x + w / 2, y + h + 36); });
    express('neutral'); return png(c);
  },
  async poses(title, list) {
    const w = 580, h = 860, rows = Math.ceil(list.length / 4), { c, g } = sheet(120 + w * 4, 170 + (h + 60) * rows, title, 'Poses');
    for (let i = 0; i < list.length; i++) { const x = 60 + (i % 4) * w, y = 160 + (i / 4 | 0) * (h + 60); await take(list[i]); g.drawImage(shoot(w, h, { turn: -25, room: 1.45 }), x, y, w, h); label(g, cap(list[i].split('@')[0].replace(/_/g, ' ')), x + w / 2, y + h + 36); }
    model.ch.setAct(null); model.ch.setPose(null, 0.01); return png(c);
  },
  async overview(title, _list, user) {
    const { c, g } = sheet(2400, 1500, title, 'Model overview'); await take(STAND); express('neutral');
    g.drawImage(shoot(700, 1260, { turn: -25 }), 60, 170, 700, 1260); g.drawImage(shoot(980, 1000, { turn: -8, view: 'head', room: 1.15 }), 780, 170, 980, 1000);
    [[-90, 'neutral'], [0, 'smile'], [180, 'neutral']].forEach(([a, e], i) => { express(e); g.drawImage(shoot(520, 420, { turn: a, view: 'head', room: 1.2 }), 1810, 170 + i * 430, 520, 420); }); express('neutral');
    const sw = [['Skin', user.skinHex], ['Hair', user.hairColor], ['Lips', user.lipHex]]; sw.forEach(([n, v], i) => { const x = 800 + i * 220; g.fillStyle = v; g.fillRect(x, 1220, 190, 110); g.fillStyle = INK; g.font = '600 24px "Helvetica Neue", Arial, sans-serif'; g.fillText(n, x, 1366); g.fillStyle = SOFT; g.font = '22px "Helvetica Neue", Arial, sans-serif'; g.fillText(v, x, 1396); });
    g.fillStyle = INK; g.font = '600 24px "Helvetica Neue", Arial, sans-serif'; g.fillText('Details', 1470, 1240); g.fillStyle = SOFT; g.font = '22px "Helvetica Neue", Arial, sans-serif';
    [`Eyes: ${user.eyes}`, `Hair: ${user.hair}`, `Height: ${user.height?.toFixed?.(2)} m`].forEach((t, i) => g.fillText(t, 1470, 1276 + i * 32));
    return png(c);
  },
};
export const drawSheet = (name, title, list, user) => SHEETS[name](title, list, user);
