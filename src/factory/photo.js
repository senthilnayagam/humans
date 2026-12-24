// Photo tab: a character with the face from a photo. The photo is read in this page and dropped
// again; what is kept (and saved in scene and design files) is the face's shape as GNM coefficients.
import * as THREE from 'three';
import { readPhoto, fitFace, fitMarks } from '../face/photofit.js';
import { photoColors } from '../face/photocolor.js';
import { hairThumb } from '../body/mhbody.js';
import { GNM_DEFAULTS, GNM_FACE } from '../body/gnmbody.js';
import { PRESETS } from '../body/params.js';
import { HAIR } from '../clothes/outfits.js';
import { EYES } from './spec.js';
import { exportGLB, exportFaceGLB, GLB_SIZES } from '../io/glb.js';

const SKINS = ['#f3d3bd', '#e6b894', '#d29a72', '#b97f58', '#96603f', '#6f4329', '#472a1b'];
const HAIRS = ['#16100c', '#2e1d12', '#4a3020', '#6b2f1a', '#b89a62', '#7a3420', '#5d5853', '#a9a49e', '#dcd8d2'];
const BODY = { height: ['height', 1.4, 2.05], fat: ['weight', 0, 1], muscle: ['muscle', 0, 1], belly: ['belly', 0, 1], shoulders: ['shoulders', 0, 1], hips: ['hips', 0, 1], breast: ['bust', 0, 1] };
const WEAR = { female: ['joepal_crude_t-shirt_female', 'toigo_wool_pants', 'toigo_ballet_flats'], male: ['elvs_crude_t-shirt_male', 'toigo_wool_pants', 'shoes01'] };
const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c || '');

export function photoTab(app, { esc, download }) {
  const S = { busy: '', photo: null, colors: null, fit: null, gender: 'female', message: '', size: 'compact', fine: false };
  let host = null, again = null, running = false;
  const target = () => { const c = app.selected(); return c?.body.isGNM ? c : null; };
  const say = (t) => { S.message = t; app.setStatus(t); draw(); };

  async function open(file) {
    if (S.busy) return;
    S.busy = 'Reading the photo…'; S.message = ''; draw();
    try {
      const photo = await readPhoto(file), fit = await fitFace(photo); Object.assign(fit, await fitMarks(photo, fit));
      Object.assign(S, { photo, fit, colors: photoColors(photo) });
      const turn = Math.max(Math.abs(photo.yaw), Math.abs(photo.pitch));
      S.message = photo.faceWidth < 90 ? 'The face is small in this photo; a closer one gives a better match.' : turn > 0.45 ? 'The head is turned quite far; a photo facing the camera gives a better match.' : photo.faces > 1 ? 'More than one face: the biggest one was used.' : 'Face found. Choose female or male, then create.';
    } catch (e) { console.error(e); S.message = e.message; }
    S.busy = ''; draw();
  }

  // one build at a time; changes made meanwhile are built together afterwards
  async function rebuild(patch, gnm) {
    const c = target(); if (!c) return;
    again = { ...(again || {}), ...patch, gnm: { ...(again?.gnm || {}), ...gnm } };
    if (running) return; running = true;
    try {
      while (again && target()) {
        const p = again, old = target(); again = null;
        const face = old.body.face, ch = await app.spawnFromSpec(old.user.preset, { ...old.user, ...p, gnm: { ...old.user.gnm, ...p.gnm } }, old.outfit, true, 'gnm');
        if (face && ch.body.face) { ch.body.face.base.set(face.base); ch.body.face.setExpression(face.expression, face.amount); ch.body.face.talk = face.talk; if (face.holdHead) steady(ch); }
      }
    } catch (e) { console.error(e); say('build failed: ' + e.message); } finally { running = false; again = null; draw(); }
  }

  // while standing idle, look ahead instead of around, so the face can be judged
  const steady = (ch) => { ch.body.face.holdHead = () => ch.state === 'idle' && !ch.loco.act && !ch.loco.gesture && !ch.isRagdoll; };

  async function create(replace) {
    if (!S.fit || S.busy) return;
    S.busy = 'Building the character…'; draw();
    try {
      const c = S.colors, look = { skinHex: c.skin, ...(c.hair ? { hairColor: c.hair } : {}), eyes: c.eyes || 'brown', lipHex: c.lips, brows: c.brows, browShape: S.fit.browShape, hairline: S.fit.hairline, ...((replace && target() ? target().user.sex >= 0.5 : S.gender === 'male') ? { beard: c.beard } : { beard: null }) }, gnm = { photo: S.fit.c, likeness: 1 };
      let ch;
      if (replace && target()) { const o = target(); ch = await app.spawnFromSpec(o.user.preset, { ...o.user, ...look, gnm: { ...o.user.gnm, ...gnm, ...Object.fromEntries(Object.keys(GNM_FACE).map((k) => [k, 0])) } }, o.outfit, true, 'gnm'); }
      else {
        const p = PRESETS[S.gender];
        ch = await app.spawnFromSpec(S.gender, { ...p, ...look, name: 'photo character', gnm: { ...GNM_DEFAULTS, variety: 0, ...gnm } }, { top: 'none', bottom: 'none', shoes: 'barefoot', stripe: false, wear: WEAR[S.gender], tints: {} }, false, 'gnm');
        ch.path = { type: 'still' }; ch.setState('idle'); ch.heading = Math.atan2(app.camera.position.x - ch.group.position.x, app.camera.position.z - ch.group.position.z);
      }
      steady(ch); await ch.dressed; view(true); S.message = 'Done. Adjust the look below.';
    } catch (e) { console.error(e); S.message = 'build failed: ' + e.message; }
    S.busy = ''; app.setStatus(S.message); draw();
  }

  function view(face) {
    const c = target(); if (!c) return;
    const H = c.P.H, y = face ? H * 0.93 : H * 0.52, d = face ? 1.05 : 3.4, p = c.group.position, a = c.heading;
    app.controls.target.set(p.x, y, p.z); app.camera.position.set(p.x + Math.sin(a) * d, y + (face ? 0.03 : 0.25), p.z + Math.cos(a) * d); app.controls.update();
  }

  async function save(kind) {
    const c = target(); if (!c || S.busy) return;
    const name = (c.user.name || 'character').replace(/\W+/g, '_');
    if (kind === 'design') return download({ type: 'gnm-design', user: c.user, outfit: c.outfit }, name + '.design.json');
    S.busy = 'Exporting…'; draw();
    try {
      const blob = await (kind === 'face' ? exportFaceGLB : exportGLB)(c, S.size), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `${name}${kind === 'face' ? '_face' : ''}.glb`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      S.message = `Exported ${a.download}, ${(blob.size / 1e6).toFixed(1)} MB`;
    } catch (e) { console.error(e); S.message = 'export failed: ' + e.message; }
    S.busy = ''; app.setStatus(S.message); draw();
  }
  async function load(file) {
    try {
      const j = JSON.parse(await file.text()); if (j?.type !== 'gnm-design' || !j.user || typeof j.user !== 'object') throw new Error('this is not a character design file');
      const preset = Object.hasOwn(PRESETS, j.user.preset) ? j.user.preset : 'female';
      const ch = await app.spawnFromSpec(preset, j.user, j.outfit || null, false, 'gnm'); ch.path = { type: 'still' }; ch.setState('idle'); steady(ch); await ch.dressed; view(true); say('design loaded');
    } catch (e) { say('design: ' + e.message); }
  }
  const choose = (accept, cb) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.onchange = () => i.files[0] && cb(i.files[0]); i.click(); };

  function draw() { if (host?.isConnected && host.dataset.tab === 'photo') render(host); }
  function render(body) {
    host = body; const c = target(), u = c?.user, g = u?.gnm || {}, A = import.meta.env.BASE_URL + 'mh/assets/';
    // an open slider or colour picker must not be redrawn under the pointer
    if (body.contains(document.activeElement) && /^(range|color)$/.test(document.activeElement.type) && !S.busy && body.querySelector('#fxPhLook') && c) { body.querySelector('#fxPhMsg').textContent = S.message; return; }
    const off = S.busy ? 'disabled' : '', slider = (attr, label, v, min, max) => `<label class="phs"><span>${label}</span><input type="range" ${attr} min="${min}" max="${max}" step="0.01" value="${+v || 0}"></label>`;
    const dots = (key, list, cur) => `<div class="phd">${list.map((h) => `<button data-c="${key}" data-v="${h}" style="background:${h}" class="${h === cur ? 'on' : ''}" title="${h}"></button>`).join('')}<input type="color" data-col="${key}" value="${isHex(cur) ? cur : list[2]}" title="any colour"></div>`;
    body.innerHTML = `<div class="note">Make a character with the face from a photo. The photo stays in this browser; it is not uploaded or saved. Use pictures of people who agree to it.</div>
      <div id="fxPhDrop" class="phdrop" tabindex="0" role="button">${S.photo ? '<canvas id="fxPhPrev"></canvas>' : 'Drop a photo here, or click to choose<br><small>one face, looking at the camera, mouth closed, hair off the forehead</small>'}</div>
      <div class="note" id="fxPhMsg" aria-live="polite">${esc(S.busy || S.message)}</div>
      ${S.fit ? `<div class="row"><select id="fxPhSex" aria-label="body">${['female', 'male'].map((k) => `<option ${k === S.gender ? 'selected' : ''}>${k}</option>`).join('')}</select><button class="b" id="fxPhNew" ${off}>＋ Create character</button>${c ? `<button class="g" id="fxPhPut" ${off}>Put face on selected</button>` : ''}</div>` : ''}
      ${c ? `<div id="fxPhLook"><div class="slot"><h4>Face</h4>
        ${g.photo ? slider('data-g="likeness"', 'likeness', g.likeness ?? 1, 0, 1.6) : ''}
        <details id="fxPhFine" ${S.fine ? 'open' : ''}><summary>Fine-tune the face</summary>${Object.entries(GNM_FACE).map(([k, l]) => slider(`data-g="${k}"`, l, g[k], -1, 1)).join('')}</details></div>
        <div class="slot"><h4>Skin colour</h4>${dots('skinHex', S.colors && g.photo ? [S.colors.skin, ...SKINS] : SKINS, u.skinHex)}</div>
        <div class="slot"><h4>Hair</h4><div class="grid">${HAIR.map((h) => `<div class="it ${u.hair === h ? 'on' : ''}" data-hair="${h}" title="${h}">${hairThumb(h) ? `<img loading="lazy" src="${import.meta.env.BASE_URL}${hairThumb(h)}">` : '<div style="height:58px;line-height:58px;font-size:18px">∅</div>'}${h}</div>`).join('')}</div>${dots('hairColor', S.colors?.hair && g.photo ? [S.colors.hair, ...HAIRS] : HAIRS, u.hairColor)}</div>
        <div class="slot"><h4>Eyes</h4><div class="phd">${EYES.map((e) => `<button data-c="eyes" data-v="${e}" class="${(u.eyes || 'brown') === e ? 'on' : ''}" title="${e}" style="background:center/190% url('${A}eye-${e}.jpg')"></button>`).join('')}</div></div>
        <div class="slot"><h4>Body shape</h4>${Object.entries(BODY).map(([k, [l, a, b]]) => slider(`data-u="${k}"`, l, u[k], a, b)).join('')}${slider('data-g="legs"', 'leg length', g.legs, -2, 2)}</div>
        <div class="note">Clothes, beards, hats and glasses are in the Costume tab.</div>
        <div class="row"><button class="g" id="fxPhF">View face</button><button class="g" id="fxPhB">View body</button></div>
        <div class="slot"><h4>Export</h4><label>File size <select id="fxPhSize">${Object.entries(GLB_SIZES).map(([k, v]) => `<option value="${k}" ${k === S.size ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <div class="row"><button class="b" id="fxPhXF" ${off}>⬇ Face GLB</button><button class="g" id="fxPhXB" ${off}>⬇ Whole body GLB</button><button class="g" id="fxPhXD">⬇ Save design</button></div></div></div>` : ''}
      <div class="row"><button class="g" id="fxPhLoad">⬆ Load design</button></div>`;
    const $ = (q) => body.querySelector(q), all = (q, f) => body.querySelectorAll(q).forEach(f), on = (q, f) => { const e = $(q); if (e) e.onclick = f; };
    const drop = $('#fxPhDrop'); drop.onclick = () => choose('image/*', open); drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drop.click(); } };
    if (S.photo) preview($('#fxPhPrev'));
    if ($('#fxPhSex')) $('#fxPhSex').onchange = (e) => { S.gender = e.target.value; };
    on('#fxPhNew', () => create(false)); on('#fxPhPut', () => create(true)); on('#fxPhF', () => view(true)); on('#fxPhB', () => view(false));
    on('#fxPhXF', () => save('face')); on('#fxPhXB', () => save('body')); on('#fxPhXD', () => save('design')); on('#fxPhLoad', () => choose('.json', load));
    if ($('#fxPhSize')) $('#fxPhSize').onchange = (e) => { S.size = e.target.value; };
    if ($('#fxPhFine')) $('#fxPhFine').ontoggle = (e) => { S.fine = e.target.open; };
    all('[data-g]', (i) => { i.onchange = () => { i.blur(); rebuild({}, { [i.dataset.g]: +i.value }); }; });
    all('[data-u]', (i) => { i.onchange = () => { i.blur(); rebuild({ [i.dataset.u]: +i.value }); }; });
    all('[data-c]', (i) => { i.onclick = () => rebuild({ [i.dataset.c]: i.dataset.v }); });
    all('[data-col]', (i) => { i.onchange = () => { i.blur(); rebuild({ [i.dataset.col]: i.value }); }; });
    all('[data-hair]', (i) => { i.onclick = () => rebuild({ hair: i.dataset.hair }); });
  }
  // the photo around the face, with the points that were found
  function preview(cv) {
    const { canvas, points: p, faceWidth: w } = S.photo; let x = 0, y = 0; for (let i = 0; i < 468; i++) { x += p[i * 2] / 468; y += p[i * 2 + 1] / 468; }
    const s = w * 2, k = 320 / s; cv.width = 320; cv.height = 240; const g = cv.getContext('2d'); g.drawImage(canvas, 160 - x * k, 120 - y * k, canvas.width * k, canvas.height * k);
    g.fillStyle = 'rgba(124,220,255,.75)'; for (let i = 0; i < 468; i += 2) g.fillRect(160 + (p[i * 2] - x) * k - 0.7, 120 + (p[i * 2 + 1] - y) * k - 0.7, 1.4, 1.4);
  }
  return { render, open, create, state: S, rebuild, load, busy: () => running || !!S.busy };
}
