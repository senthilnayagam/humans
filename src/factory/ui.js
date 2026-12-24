import * as THREE from 'three';
// Factory panel: Character, Costume and Motion tabs. Free text goes to Claude when an API key is
// set (kept in this browser only), otherwise to the offline parsers; every result is plain JSON
// that can be edited, saved and loaded.
import { characterSchema, fromSpec, parseOffline, askClaude, CHARACTER_SYSTEM, LOOKS, EYES } from './spec.js';
import { ScenePlayer, parseSceneOffline, sceneSchema, SCENE_SYSTEM } from './scene.js';
import { POSES } from '../anim/poses.js';
import { EXPRESSIONS } from '../face/arkit.js';
import { clothesCatalog, hairThumb } from '../body/mhbody.js';
import { HAIR } from '../clothes/outfits.js';
import { defaultHeight } from '../body/params.js';
import { Crowd, CROWDS, MIXES } from './crowd.js';
import { RESOLUTIONS, CAMERA_PATHS } from './shot.js';
import { MOTION_GROUPS, WALK_STYLES, MOTION_LABEL } from '../anim/motions.js';
import { loadClips } from '../anim/mocap.js';
import { photoTab } from './photo.js';

const css = `
#fx{position:fixed;left:10px;top:52px;width:360px;max-height:calc(100vh - 110px);display:flex;flex-direction:column;background:rgba(24,24,28,.94);color:#e9e7e2;font:12px/1.4 system-ui,sans-serif;border-radius:8px;z-index:30;box-shadow:0 6px 24px rgba(0,0,0,.3)}
#fx.min .body{display:none} #fx header{display:flex;align-items:center;gap:4px;padding:6px 8px;border-bottom:1px solid #3a3a40;cursor:default}
#fx header b{flex:1;font-size:13px} #fx .tabs button{background:none;border:0;color:#bbb;padding:4px 8px;border-radius:4px;cursor:pointer} #fx .tabs button.on{background:#3a3a44;color:#fff}
#fx .body{overflow:auto;padding:8px} #fx textarea{width:100%;box-sizing:border-box;background:#111;color:#eee;border:1px solid #444;border-radius:4px;padding:6px;font:12px system-ui;resize:vertical}
#fx textarea.json{font:11px ui-monospace,monospace;min-height:120px} #fx .row{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}
#fx button.b{background:#4a5bd8;color:#fff;border:0;border-radius:4px;padding:5px 9px;cursor:pointer} #fx button.g{background:#3a3a44;color:#eee;border:0;border-radius:4px;padding:5px 9px;cursor:pointer}
#fx .phdrop{border:1px dashed #667;border-radius:6px;min-height:70px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;cursor:pointer;color:#ccd;overflow:hidden} #fx .phdrop canvas{width:100%} #fx .phd{display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin:4px 0} #fx .phd button{width:24px;height:24px;border-radius:50%;border:2px solid #444;cursor:pointer;padding:0} #fx .phd button.on{border-color:#7c8cff} #fx .phs span{width:92px} #fx .phs input{flex:1} #fx summary{cursor:pointer;margin:4px 0}
#fx .note{color:#aab;font-size:11px;margin:4px 0} #fx .slot{margin:6px 0} #fx .slot h4{margin:6px 0 3px;font-size:11px;text-transform:uppercase;color:#99a;letter-spacing:.05em}
#fx .grid{display:flex;flex-wrap:wrap;gap:4px} #fx .it{width:62px;cursor:pointer;text-align:center;font-size:9px;color:#ccd;border:2px solid transparent;border-radius:4px;overflow:hidden}
#fx .it img{width:58px;height:58px;display:block;margin:auto;background:#222} #fx .it.on{border-color:#7c8cff} #fx input[type=text],#fx input[type=password],#fx select{background:#111;color:#eee;border:1px solid #444;border-radius:4px;padding:3px 5px}
#fx label{display:flex;align-items:center;gap:6px;margin:3px 0} #fx .grid2{display:grid;grid-template-columns:1fr 1fr;gap:2px 8px} #fx .grid2 label{justify-content:space-between} #fx .grid2 select{max-width:110px} #fx .slot .grid2{grid-template-columns:1fr} #fx .slot .grid2 select{flex:1;max-width:none} #fx .mk{display:flex;gap:2px;align-items:center;margin:2px 0} #fx .mk input{min-width:0;box-sizing:border-box} #fx .mk input[type=number]{width:44px;flex:none} #fx .mk input[type=text]{width:56px;flex:1} #fx .mk select{width:62px;flex:none} #fx .mk select[data-m=follow]{width:74px} #fx .mk button{padding:2px 4px;flex:none} #fx code{background:#111;padding:1px 4px;border-radius:3px;font-size:11px} #fx .fbtn{display:inline-flex;cursor:pointer} #fx .cico{font-size:26px;line-height:44px;height:44px} #fx button[disabled]{opacity:.5} #fx .pkrow{display:flex;align-items:center;gap:6px;margin:3px 0} #fx .pkl{width:70px;color:#ccd;text-transform:capitalize} #fx button.pk{flex:1;display:flex;align-items:center;gap:6px;background:#111;color:#eee;border:1px solid #444;border-radius:4px;padding:2px 6px 2px 2px;cursor:pointer;min-width:0;text-align:left} #fx button.pk:hover{border-color:#7c8cff} #fx .pkt{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis} #fx .pkc{color:#888} #fx .sw{width:30px;height:30px;border-radius:3px;background:#222 center/cover no-repeat;flex:none;display:flex;align-items:center;justify-content:center;color:#777} #fx .sw.eye,#fx .swb.eye{background-size:300%;background-position:81% 19%;background-repeat:no-repeat} #fx .swb.eye{height:72px;width:72px;border-radius:50%} #fx .it{overflow:hidden} #fx .pkpop{background:#1b1b20;border:1px solid #4a4a58;border-radius:6px;padding:6px;margin:2px 0 6px;max-height:300px;overflow:auto;box-shadow:0 6px 18px rgba(0,0,0,.4)} #fx .pkpop .pkf{width:100%;box-sizing:border-box;margin-bottom:6px} #fx .pkpop .it{width:76px} #fx .pkpop .it img{width:72px;height:72px} #fx .swb{width:72px;height:40px;margin:auto;border-radius:3px;display:flex;align-items:center;justify-content:center;color:#888} #fx input[type=color]{width:26px;height:22px;padding:0;border:0;background:none}`;

export function mountFactory(app) {
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const el = document.createElement('div'); el.id = 'fx';
  el.innerHTML = `<header><b>Factory</b><span class="tabs"><button data-t="build" class="on">Builder</button><button data-t="photo">Photo</button><button data-t="char">Describe</button><button data-t="cost">Costume</button><button data-t="mot">Motion</button><button data-t="crowd">Crowd</button><button data-t="shot">Shot</button><button data-t="key">⚙</button></span><button class="g" id="fxMin">–</button></header><div class="body"></div>`;
  document.body.appendChild(el);
  el.querySelector('#fxMin').onclick = () => el.classList.toggle('min');
  const body = el.querySelector('.body');
  const store = { key: localStorage.getItem('fx.key') || '', model: localStorage.getItem('fx.model') || 'claude-sonnet-5-5' };
  const player = new ScenePlayer({ chars: app.chars, camera: app.camera, controls: app.controls });
  app.player = player;
  let catalog = [];
  clothesCatalog().then((c) => { catalog = c; if (tab === 'cost' || tab === 'build') render(); });
  let tab = 'build', lastSpec = null, lastScene = null;
  const status = (t) => app.setStatus(t);
  // text from files, Claude answers or typed names goes into HTML strings below: escape it
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const thumbUrl = (name) => `${import.meta.env.BASE_URL}mh/assets/clothes-${name}-thumb.jpg`;
  const download = (obj, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' })); a.download = name; a.click(); };
  const photo = photoTab(app, { esc, download });
  const upload = (cb) => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json'; i.onchange = async () => cb(JSON.parse(await i.files[0].text())); i.click(); };

  // ---------------------------------------------------------------- builder (dropdowns)
  const OPT = {
    gender: { female: 0, male: 1 },
    age: [3, 5, 7, 9, 11, 13, 15, 17, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80],
    skin: { 'very fair': 0.1, fair: 0.28, wheatish: 0.45, medium: 0.55, dusky: 0.72, dark: 0.86, 'very dark': 1 },
    build: { thin: [0.08, 0.2, 0.15], slim: [0.22, 0.35, 0.25], average: [0.4, 0.4, 0.3], athletic: [0.3, 0.85, 0.2], stocky: [0.6, 0.65, 0.55], heavy: [0.78, 0.4, 0.8], 'very heavy': [0.95, 0.35, 0.95] },
    height: { short: 0.93, average: 1, tall: 1.07, 'very tall': 1.12 },
    hairColor: { black: '#16100c', 'dark brown': '#2e1d12', brown: '#4a3020', auburn: '#6b2f1a', blonde: '#b89a62', red: '#7a3420', 'salt & pepper': '#5d5853', grey: '#a9a49e', white: '#dcd8d2' },
  };
  const skinSwatch = (x) => { const a = [241, 211, 189], b = [62, 38, 26], t = Math.pow(x, 0.9); return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * t)).join(',')})`; };
  document.addEventListener('click', () => el.querySelector('.pkpop')?.remove());
  const crowd = new Crowd(app);
  let clipNames = null; loadClips().then((c) => { clipNames = new Set(Object.keys(c || {})); if (tab === 'mot') render(); }).catch(() => {});
  let watchT = 0;
  const cp = { kind: 'flythrough', subject: 'stage', dur: 6, replace: false };
  const watchPlay = () => { clearInterval(watchT); watchT = setInterval(() => { const sh = api.shot; if (tab !== 'shot' || !sh) return clearInterval(watchT); const T = el.querySelector('#fxShT'); if (T) { T.value = sh.t; el.querySelector('#fxShTv').textContent = sh.t.toFixed(2) + 's'; } if (!sh.playing) { clearInterval(watchT); render(); } }, 100); };
  const cs = { kind: 'walk', count: CROWDS.walk.count, mix: CROWDS.walk.mix, seed: 7, uniform: { march: '#3d4a2c', school: '#25304d' } };
  const COST_SLOTS = ['suit', 'dress', 'top', 'bottom', 'shoes', 'hat', 'glasses', 'beard'];
  const bs = { gender: 'female', age: 30, look: 'south indian', skin: 'medium', build: 'average', height: 'average', hair: 'long', hairColor: 'black', eyes: 'brown', expression: 'neutral', name: '', wear: { top: 'toigo_basic_tucked_t-shirt', bottom: 'toigo_long_full_skirt', shoes: 'toigo_ballet_flats' }, tints: {} };
  function builderSpec() {
    const sex = OPT.gender[bs.gender], [fat, muscle, belly] = OPT.build[bs.build];
    const wear = COST_SLOTS.map((s) => bs.wear[s]).filter(Boolean);
    return {
      name: bs.name || `${bs.look} ${bs.gender === 'male' ? (bs.age < 13 ? 'boy' : 'man') : bs.age < 13 ? 'girl' : 'woman'}, ${bs.age}`,
      age: bs.age, sex, look: bs.look, skin: OPT.skin[bs.skin], fat, muscle, belly: bs.age < 13 ? 0.2 : belly,
      height: +(defaultHeight(bs.age, sex) * OPT.height[bs.height]).toFixed(2),
      hair: bs.hair, hairColor: OPT.hairColor[bs.hairColor], eyes: bs.eyes, expression: bs.expression,
      wear, tints: Object.fromEntries(Object.entries(bs.tints).filter(([s, c]) => bs.wear[s] && c && c !== '#ffffff')),
    };
  }
  function randomizeBuilder() {
    const pick = (a) => a[Math.random() * a.length | 0];
    bs.gender = pick(['female', 'male']); bs.age = pick(OPT.age); bs.look = pick(Object.keys(LOOKS)); bs.skin = pick(Object.keys(OPT.skin));
    bs.build = pick(Object.keys(OPT.build)); bs.height = pick(['short', 'average', 'average', 'tall']);
    const male = bs.gender === 'male';
    bs.hair = male ? pick(['buzz', 'short', 'crop', 'side', 'afro', 'swept', 'parted', 'fringe', 'curls', 'none']) : pick(['bob', 'long bob', 'long', 'ponytail', 'braid', 'afro', 'waves', 'straight', 'long fringe', 'updo']);
    bs.hairColor = bs.age > 62 ? pick(['grey', 'white', 'salt & pepper']) : bs.age > 45 ? pick(['black', 'salt & pepper', 'dark brown']) : pick(['black', 'black', 'dark brown', 'brown', 'auburn', 'blonde']);
    bs.eyes = pick(EYES); bs.expression = pick(['neutral', 'neutral', 'smile', 'thinking', 'smirk', 'sleepy']);
    const slot = (s) => catalog.filter((c) => c.slot === s && fits(c)).map((c) => c.name);
    bs.wear = {};
    if (Math.random() < 0.25) bs.wear[male ? 'suit' : pick(['suit', 'dress'])] = pick(slot(male ? 'suit' : 'dress').length ? slot(male ? 'suit' : 'dress') : slot('suit'));
    else { bs.wear.top = pick(slot('top')); bs.wear.bottom = pick(slot('bottom')); }
    bs.wear.shoes = pick(slot('shoes'));
    if (male && bs.age > 18 && Math.random() < 0.35) bs.wear.beard = pick(slot('beard'));
    if (Math.random() < 0.2) bs.wear.glasses = pick(slot('glasses'));
    bs.tints = {}; bs.name = '';
  }
  // pick which body-shaped items a costume slot can take for this gender and age (labels/names
  // tell male/female apart; anything not marked fits both)
  const fits = (c) => {
    const n = (c.name + ' ' + c.label).toLowerCase(), male = bs.gender === 'male';
    if (male && (c.slot === 'dress' || /female|women|woman|girl|bra\b|bikini|skirt|heroine|ballet|gogo|bodice|camisole|halter|keyhole|tube top|t bar|cloche|overknee|tucked/.test(n))) return false;
    if (!male && /(^|[^e])male|\bman\b|\bmen\b|beard|moustache/.test(n)) return false;
    return true;
  };

  async function characterFromText(text) {
    if (store.key) {
      status('asking Claude for a character…');
      return askClaude({ key: store.key, model: store.model, system: CHARACTER_SYSTEM, prompt: text, tool: { name: 'make_character', description: 'Create a character spec', input_schema: characterSchema(catalog) } });
    }
    return parseOffline(text, catalog);
  }
  async function build(spec, replace) {
    lastSpec = spec;
    const { preset, user, outfit, expression } = fromSpec(spec);
    const ch = await app.spawnFromSpec(preset, user, outfit, replace);
    ch.body.face?.setExpression(expression);
    status(`built ${spec.name || preset}${spec.notes ? ' — ' + spec.notes : ''}`);
    render();
  }

  function render() {
    el.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab)); body.dataset.tab = tab;
    if (tab === 'photo') photo.render(body);
    else if (tab === 'build') {
      const sel = (key, opts, label) => `<label>${label}<select data-k="${key}">${opts.map((o) => `<option ${String(bs[key]) === String(o) ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
      const slots = {}; for (const c of catalog) if (fits(c)) (slots[c.slot] ||= []).push(c);
      const A = import.meta.env.BASE_URL + 'mh/assets/';
      // picture pickers: each item is {v, label, img?, color?}
      const pk = {
        skin: Object.entries(OPT.skin).map(([k, x]) => ({ v: k, label: k, color: skinSwatch(x) })),
        hair: HAIR.map((h) => ({ v: h, label: h, img: hairThumb(h) && import.meta.env.BASE_URL + hairThumb(h) })),
        hairColor: Object.entries(OPT.hairColor).map(([k, c]) => ({ v: k, label: k, color: c })),
        eyes: EYES.map((e) => ({ v: e, label: e, img: `${A}eye-${e}.jpg`, eye: true })),
      };
      for (const sl of COST_SLOTS) if (slots[sl]) pk['w:' + sl] = [{ v: '', label: '— none —' }, ...slots[sl].map((c) => ({ v: c.name, label: c.label, img: thumbUrl(c.name) }))];
      const cur = (key) => (key.startsWith('w:') ? bs.wear[key.slice(2)] || '' : bs[key]);
      const face = (it) => it ? (it.img ? `<span class="sw${it.eye ? ' eye' : ''}" style="background-image:url('${it.img}')"></span>` : it.color ? `<span class="sw" style="background:${it.color}"></span>` : '<span class="sw none">∅</span>') : '';
      const picker = (key, label, extra = '') => { const it = pk[key].find((x) => x.v === cur(key)) || pk[key][0]; return `<div class="pkrow"><span class="pkl">${label}</span><button class="pk" data-pk="${key}">${face(it)}<span class="pkt">${it.label}</span><span class="pkc">▾</span></button>${extra}</div>`; };
      body.innerHTML = `<div class="note">Pick from the lists and build. New characters are placed in free space, clear of the others and the props.</div>
        <div class="grid2">${sel('gender', Object.keys(OPT.gender), 'Gender')}${sel('age', OPT.age, 'Age')}${sel('look', Object.keys(LOOKS), 'Look')}${sel('build', Object.keys(OPT.build), 'Build')}
        ${sel('height', Object.keys(OPT.height), 'Height')}${sel('expression', Object.keys(EXPRESSIONS), 'Expression')}</div>
        ${picker('skin', 'Skin')}${picker('hair', 'Hair')}${picker('hairColor', 'Hair colour')}${picker('eyes', 'Eyes')}
        <label>Name <input type="text" data-k="name" value="${esc(bs.name)}" placeholder="optional" style="flex:1"></label>
        <div class="slot"><h4>Costume</h4>${COST_SLOTS.filter((s) => slots[s]).map((s) => picker('w:' + s, s, `<input type="color" data-t="${s}" value="${bs.tints[s] || '#ffffff'}" title="tint (white keeps the texture colours)">`)).join('')}</div>
        <div class="row"><button class="b" id="fxBAdd">＋ Build new</button><button class="g" id="fxBRep">⟳ Replace selected</button><button class="g" id="fxBRnd">🎲 Random</button><button class="g" id="fxBJson">→ JSON</button></div>`;
      body.querySelectorAll('[data-k]').forEach((i) => i.onchange = () => { const k = i.dataset.k; bs[k] = k === 'age' ? +i.value : i.value; if (k === 'gender') { for (const [sl, n] of Object.entries(bs.wear)) { const c = catalog.find((x) => x.name === n); if (c && !fits(c)) delete bs.wear[sl]; } render(); } });
      const choose = (key, v) => {
        if (!key.startsWith('w:')) { bs[key] = v; render(); return; }
        const s = key.slice(2); bs.wear[s] = v || undefined;
        if (v && (s === 'suit' || s === 'dress')) { delete bs.wear.top; delete bs.wear.bottom; delete bs.wear[s === 'suit' ? 'dress' : 'suit']; }
        if (v && (s === 'top' || s === 'bottom')) { delete bs.wear.suit; delete bs.wear.dress; }
        render();
      };
      body.querySelectorAll('.pk').forEach((b) => b.onclick = (ev) => {
        ev.stopPropagation();
        const open = el.querySelector('.pkpop'); const was = open?.dataset.key; open?.remove();
        if (was === b.dataset.pk) return;
        const key = b.dataset.pk, items = pk[key], v = cur(key);
        const pop = document.createElement('div'); pop.className = 'pkpop'; pop.dataset.key = key;
        pop.innerHTML = `${items.length > 12 ? '<input type="text" class="pkf" placeholder="filter…">' : ''}<div class="grid">${items.map((it, n) => `<div class="it ${it.v === v ? 'on' : ''}" data-i="${n}" title="${it.label}">${it.eye ? `<div class="swb eye" style="background-image:url('${it.img}')"></div>` : it.img ? `<img loading="lazy" src="${it.img}" onerror="this.style.visibility='hidden'">` : `<div class="swb" style="background:${it.color || '#222'}">${it.color ? '' : '∅'}</div>`}${it.label.slice(0, 24)}</div>`).join('')}</div>`;
        b.parentElement.after(pop);
        pop.onclick = (e) => { e.stopPropagation(); const t = e.target.closest('.it'); if (t) { pop.remove(); choose(key, items[+t.dataset.i].v); } };
        const f = pop.querySelector('.pkf');
        if (f) { f.oninput = () => { const q = f.value.toLowerCase(); pop.querySelectorAll('.it').forEach((d) => d.style.display = items[+d.dataset.i].label.toLowerCase().includes(q) ? '' : 'none'); }; f.focus(); }
        pop.querySelector('.it.on')?.scrollIntoView({ block: 'nearest' });
      });
      body.querySelectorAll('input[data-t]').forEach((i) => i.oninput = () => { bs.tints[i.dataset.t] = i.value; });
      const go = (replace) => build(builderSpec(), replace).catch((e) => status('builder: ' + e.message));
      body.querySelector('#fxBAdd').onclick = () => go(false);
      body.querySelector('#fxBRep').onclick = () => go(true);
      body.querySelector('#fxBRnd').onclick = () => { randomizeBuilder(); render(); };
      body.querySelector('#fxBJson').onclick = () => { lastSpec = builderSpec(); tab = 'char'; render(); };
    } else if (tab === 'char') {
      body.innerHTML = `<div class="note">Describe a character: age, look, build, hair, clothes, mood.${store.key ? ' Claude writes the spec.' : ' No API key set: a simple offline parser is used (set a key under ⚙ for Claude).'}</div>
        <textarea id="fxText" rows="4" placeholder="65-year-old Tamil fisherman, thin, grey stubble, white shirt and lungi, tired"></textarea>
        <div class="row"><button class="b" id="fxAdd">＋ Generate new</button><button class="g" id="fxRep">⟳ Replace selected</button></div>
        <div class="note">Spec (edit and rebuild, or save for later):</div><textarea class="json" id="fxSpec">${lastSpec ? esc(JSON.stringify(lastSpec, null, 1)) : ''}</textarea>
        <div class="row"><button class="g" id="fxBuild">Build from JSON</button><button class="g" id="fxSave">⬇ Save</button><button class="g" id="fxLoad">⬆ Load</button></div>
        <div class="note">Looks: ${Object.keys(LOOKS).join(', ')}. Eyes: ${EYES.join(', ')}.</div>`;
      const go = async (replace) => { try { const spec = await characterFromText(body.querySelector('#fxText').value); await build(spec, replace); } catch (e) { status('factory: ' + e.message); } };
      body.querySelector('#fxAdd').onclick = () => go(false);
      body.querySelector('#fxRep').onclick = () => go(true);
      body.querySelector('#fxBuild').onclick = async () => { try { await build(JSON.parse(body.querySelector('#fxSpec').value), true); } catch (e) { status('spec: ' + e.message); } };
      body.querySelector('#fxSave').onclick = () => lastSpec && download(lastSpec, (lastSpec.name || 'character').replace(/\W+/g, '_') + '.json');
      body.querySelector('#fxLoad').onclick = () => upload((s) => build(s, false));
    } else if (tab === 'cost') {
      const ch = app.selected();
      const worn = new Set(ch?.outfit?.wear || []);
      const slots = {};
      for (const c of catalog) (slots[c.slot] ||= []).push(c);
      body.innerHTML = `<div class="note">${ch?.body.mh ? 'Click items to dress the selected character (one per slot; a suit or dress replaces top and bottom).' : 'Select a realistic-body character.'}</div>
        <div class="row"><button class="g" id="fxStrip">Remove all</button><button class="g" id="fxSaveC">⬇ Save costume</button><button class="g" id="fxLoadC">⬆ Load costume</button></div>` +
        Object.entries(slots).map(([s, items]) => `<div class="slot"><h4>${s}</h4><label>tint <input type="color" data-tint="${s}" value="${(ch?.outfit?.tints || {})[s] || '#ffffff'}"></label><div class="grid">${items.map((c) => `<div class="it ${worn.has(c.name) ? 'on' : ''}" data-n="${c.name}" data-s="${s}" title="${c.label}"><img loading="lazy" src="${thumbUrl(c.name)}" onerror="this.style.visibility='hidden'">${c.label.slice(0, 22)}</div>`).join('')}</div></div>`).join('');
      const apply = (wear, tints) => { const c = app.selected(); if (!c?.body.mh) return; c.dressUp({ ...c.outfit, top: 'none', bottom: 'none', shoes: 'barefoot', wear, tints }); c.dressed?.then(render); };
      body.querySelectorAll('.it').forEach((d) => d.onclick = () => {
        const c = app.selected(); if (!c) return;
        const s = d.dataset.s, n = d.dataset.n, bySlot = Object.fromEntries((c.outfit.wear || []).map((w) => [catalog.find((x) => x.name === w)?.slot, w]));
        if (bySlot[s] === n) delete bySlot[s]; else bySlot[s] = n;
        if (s === 'suit') { delete bySlot.top; delete bySlot.bottom; delete bySlot.dress; }
        if (s === 'dress') { delete bySlot.top; delete bySlot.bottom; delete bySlot.suit; }
        if (s === 'top' || s === 'bottom') { delete bySlot.suit; delete bySlot.dress; }
        apply(Object.values(bySlot).filter(Boolean), c.outfit.tints || {});
      });
      body.querySelectorAll('[data-tint]').forEach((i) => i.onchange = () => { const c = app.selected(); if (!c) return; apply(c.outfit.wear || [], { ...(c.outfit.tints || {}), [i.dataset.tint]: i.value }); });
      body.querySelector('#fxStrip').onclick = () => apply([], {});
      body.querySelector('#fxSaveC').onclick = () => { const c = app.selected(); c && download({ wear: c.outfit.wear || [], tints: c.outfit.tints || {} }, 'costume.json'); };
      body.querySelector('#fxLoadC').onclick = () => upload((j) => apply(j.wear || [], j.tints || {}));
    } else if (tab === 'shot') {
      const sh = api.shot; if (!sh) { body.innerHTML = '<div class="note">loading…</div>'; return; }
      const R = sh.render, resKey = Object.keys(RESOLUTIONS).find((k) => RESOLUTIONS[k][0] === R.width && RESOLUTIONS[k][1] === R.height) || '1920×1080';
      const followOpts = [['', 'fixed'], ...app.chars.map((c, i) => [String(i), `rides with ${esc(c.user.name || c.user.preset || 'char ' + (i + 1))}`]), ...(crowd.active ? [['crowd', 'rides with the crowd']] : [])];
      const fsel = (v, attrs) => `<select ${attrs}>${followOpts.map(([k, l]) => `<option value="${k}" ${String(v ?? '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
      const msel = (v, attrs) => `<select ${attrs}>${[['ease', 'ease'], ['linear', 'glide'], ['cut', 'cut']].map(([k, l]) => `<option value="${k}" ${v === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
      const crowdActs = crowd.active ? ({ crossing: [['go', 'cross now']], march: [['halt', 'halt'], ['fwd', 'forward']], walk: [['halt', 'stop'], ['fwd', 'walk']], school: [['halt', 'stop'], ['fwd', 'walk']], stadium: [['goal', 'goal!'], ['up', 'everyone up'], ['down', 'sit down']] }[crowd.kind] || []) : [];
      body.innerHTML = `<div class="note">A shot is the characters, the crowd, the scene timeline and a camera track. Mark camera views at times, preview, then export the JSON and render it from the command line.</div>
        <div class="grid2"><label>Name <input type="text" data-r="name" value="${esc(sh.name)}" style="width:96px"></label>
        <label>Size <select data-r="res">${(RESOLUTIONS[resKey][0] === R.width && RESOLUTIONS[resKey][1] === R.height ? '' : `<option selected>${R.width}×${R.height}</option>`) + Object.keys(RESOLUTIONS).map((k) => `<option ${k === resKey && RESOLUTIONS[k][0] === R.width && RESOLUTIONS[k][1] === R.height ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        <label>FPS <select data-r="fps">${[...new Set([24, 25, 30, 60, R.fps])].sort((a, b) => a - b).map((f) => `<option ${f === R.fps ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
        <label>Seconds <input type="number" data-r="duration" min="1" max="600" step="0.5" value="${R.duration}" style="width:64px"></label></div>
        <label>Time <input type="range" id="fxShT" min="0" max="${R.duration}" step="0.05" value="${Math.min(sh.t, R.duration)}" style="flex:1"><b id="fxShTv">${sh.t.toFixed(2)}s</b></label>
        <div class="slot"><h4>Camera marks</h4>
          ${sh.marks.length ? sh.marks.map((m, i) => `<div class="mk" data-i="${i}"><input type="number" step="0.1" min="0" value="${m.t}" data-m="t" title="time (s)"><input type="text" value="${esc(m.name)}" data-m="name">${msel(m.move, 'data-m="move" title="how the camera gets here from the previous mark"')}${fsel(m.follow, 'data-m="follow"')}<button class="g" data-mk="go" title="look through it">👁</button><button class="g" data-mk="set" title="replace with the current view">⟲</button><button class="g" data-mk="del">✕</button></div>`).join('') : '<div class="note">No marks yet: frame a view with the mouse, set the time, and add it.</div>'}
          <div class="row">${fsel('', 'id="fxShF"')}${msel('ease', 'id="fxShM"')}<button class="b" id="fxShAdd">＋ Mark this view at ${sh.t.toFixed(1)}s</button></div></div>
        <div class="slot"><h4>Camera path</h4>
          <label>Move <select id="fxCpK">${Object.entries(CAMERA_PATHS).map(([k, l]) => `<option value="${k}" ${k === cp.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Around <select id="fxCpS">${[['stage', 'everyone (fixed)'], ...app.chars.map((c, i) => [String(i), esc(c.user.name || c.user.preset || 'char ' + (i + 1))]), ...(crowd.active ? [['crowd', 'the crowd']] : [])].map(([k, l]) => `<option value="${k}" ${String(cp.subject) === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <div class="row"><label>For <input type="number" id="fxCpD" min="1" max="120" step="0.5" value="${cp.dur}" style="width:52px">s from ${sh.t.toFixed(1)}s</label><label><input type="checkbox" id="fxCpR" ${cp.replace ? 'checked' : ''}> replace marks</label></div>
          <div class="row"><button class="b" id="fxCpGo">🎥 Make camera path</button><button class="g" id="fxCpPrev" title="generate and play it">▶ Try it</button></div></div>
        ${crowdActs.length || sh.events.length ? `<div class="slot"><h4>Crowd actions</h4>${sh.events.map((e, i) => `<div class="mk" data-e="${i}"><input type="number" step="0.1" min="0" value="${+e.t || 0}" data-ev="t">${esc(e.crowd)}<button class="g" data-evdel="${i}">✕</button></div>`).join('')}
          ${crowdActs.length ? `<div class="row"><select id="fxShA">${crowdActs.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><button class="g" id="fxShAddA">＋ at ${sh.t.toFixed(1)}s</button></div>` : ''}</div>` : ''}
        <div class="row"><button class="b" id="fxShPlay">${sh.playing ? '■ Stop' : '▶ Preview'}</button><button class="g" id="fxShRe" title="rebuild everything from the shot, exactly as the command line will, then play">⟲ Rebuild & play</button></div>
        <div class="row"><button class="g" id="fxShExp">⬇ Export shot JSON</button><button class="g" id="fxShImpB">⬆ Import shot JSON</button><input type="file" id="fxShImp" accept=".json,application/json" hidden></div>
        <div class="note">Render on your machine (in the project folder):<br><code>node tools/render.mjs ${esc(sh.name)}.json</code><br>→ <code>renders/${esc(sh.name)}.mp4</code>, ${R.width}×${R.height}, ${R.fps} fps, ${R.duration}s. Options: <code>--png</code> <code>--frames</code> <code>--headed</code> <code>--from 2 --to 5</code>.</div>`;
      const T = body.querySelector('#fxShT');
      T.oninput = () => { sh.stop(); sh.t = +T.value; body.querySelector('#fxShTv').textContent = sh.t.toFixed(2) + 's'; sh._cameraNow(sh.t); body.querySelector('#fxShAdd').textContent = `＋ Mark this view at ${sh.t.toFixed(1)}s`; };
      T.onchange = () => render();
      body.querySelectorAll('[data-r]').forEach((x) => x.onchange = () => {
        const k = x.dataset.r;
        if (k === 'name') sh.name = x.value.replace(/[^\w.-]+/g, '_') || 'shot';
        else if (k === 'res') [R.width, R.height] = RESOLUTIONS[x.value] || x.value.split('×').map(Number);
        else R[k] = +x.value;
        render();
      });
      const fval = (v) => (v === '' ? null : v === 'crowd' ? 'crowd' : +v);
      body.querySelector('#fxShAdd').onclick = () => { sh.addMark(sh.t, { follow: fval(body.querySelector('#fxShF').value), move: body.querySelector('#fxShM').value }); render(); };
      body.querySelectorAll('.mk[data-i]').forEach((row) => {
        const i = +row.dataset.i, m = sh.marks[i];
        row.querySelectorAll('[data-m]').forEach((x) => x.onchange = () => {
          const k = x.dataset.m;
          if (k === 't') { m.t = +x.value; sh.marks.sort((a, b) => a.t - b.t); if (m.t > R.duration) R.duration = Math.ceil(m.t + 1); }
          else if (k === 'follow') { const w = sh._world(m); m.follow = fval(x.value); const a = m.follow !== null ? sh._anchor(m.follow) : new THREE.Vector3(); m.pos = w.pos.sub(a).toArray(); m.target = w.target.sub(a).toArray(); }
          else m[k] = x.value;
          render();
        });
        row.querySelector('[data-mk="go"]').onclick = () => { sh.stop(); sh.t = m.t; sh._cameraNow(m.t); render(); };
        row.querySelector('[data-mk="set"]').onclick = () => { sh.marks.splice(i, 1); sh.addMark(m.t, { follow: m.follow, move: m.move, name: m.name }); render(); };
        row.querySelector('[data-mk="del"]').onclick = () => { sh.marks.splice(i, 1); render(); };
      });
      const cpRead = () => { cp.kind = body.querySelector('#fxCpK').value; const v = body.querySelector('#fxCpS').value; cp.subject = v === 'stage' || v === 'crowd' ? v : +v; cp.dur = +body.querySelector('#fxCpD').value || 6; cp.replace = body.querySelector('#fxCpR').checked; };
      ['#fxCpK', '#fxCpS', '#fxCpD', '#fxCpR'].forEach((q) => body.querySelector(q).onchange = cpRead);
      const makePath = () => { cpRead(); const t0 = cp.replace ? 0 : +sh.t.toFixed(2); const n = sh.cameraPath(cp.kind, { subject: cp.subject, t0, dur: cp.dur, replace: cp.replace }); status(`camera path: ${cp.kind}, ${n} marks from ${t0}s for ${cp.dur}s`); return t0; };
      body.querySelector('#fxCpGo').onclick = () => { try { makePath(); } catch (e) { status(e.message); } render(); };
      body.querySelector('#fxCpPrev').onclick = () => { try { const t0 = makePath(); sh.start(); sh.t = t0; } catch (e) { status(e.message); } render(); watchPlay(); };
      body.querySelectorAll('[data-ev]').forEach((x) => x.onchange = () => { sh.events[+x.closest('[data-e]').dataset.e].t = +x.value; sh.events.sort((a, b) => a.t - b.t); render(); });
      body.querySelectorAll('[data-evdel]').forEach((x) => x.onclick = () => { sh.events.splice(+x.dataset.evdel, 1); render(); });
      body.querySelector('#fxShAddA')?.addEventListener('click', () => { sh.events.push({ t: +sh.t.toFixed(2), crowd: body.querySelector('#fxShA').value }); sh.events.sort((a, b) => a.t - b.t); render(); });
      body.querySelector('#fxShPlay').onclick = () => { if (sh.playing) sh.stop(); else sh.start(); render(); watchPlay(); };
      body.querySelector('#fxShRe').onclick = async () => { const cfg = sh.export(); try { await sh.apply(cfg); sh.start(); } catch (e) { status('shot: ' + e.message); console.error(e); } render(); watchPlay(); };
      body.querySelector('#fxShExp').onclick = () => { download(sh.export(), sh.name + '.json'); status(`shot exported: ${sh.name}.json — put it in the project folder and run node tools/render.mjs ${sh.name}.json`); };
      body.querySelector('#fxShImpB').onclick = () => body.querySelector('#fxShImp').click();
      body.querySelector('#fxShImp').onchange = async (ev) => { const f = ev.target.files[0]; if (!f) return; try { await sh.apply(JSON.parse(await f.text())); } catch (e) { status('shot: ' + e.message); console.error(e); } render(); };
    } else if (tab === 'crowd') {
      const d = CROWDS[cs.kind];
      const acts = { crossing: [['go', '🚦 Cross now']], march: [['halt', '✋ Halt'], ['fwd', '▶ Forward']], walk: [['halt', '✋ Stop'], ['fwd', '▶ Walk']], school: [['halt', '✋ Stop'], ['fwd', '▶ Walk']], stadium: [['goal', '⚽ Goal!'], ['up', '🙌 Everyone up'], ['down', '🪑 Sit down']], park: [] }[cs.kind] || [];
      const uni = cs.kind === 'march' || cs.kind === 'school';
      body.innerHTML = `<div class="note">Crowds are built on their own lot beside the stage, from light characters (MakeHuman clothes, no cloth simulation) so dozens can run at once. Building takes a moment per person.</div>
        <div class="grid">${Object.entries(CROWDS).map(([k, c]) => `<div class="it ${k === cs.kind ? 'on' : ''}" data-crowd="${k}" title="${c.note}"><div class="cico">${{ walk: '🚶‍♀️🚶🚶‍♂️', crossing: '🚸', march: '🪖', school: '🎒', park: '🌳', stadium: '🏟️' }[k]}</div>${c.label}</div>`).join('')}</div>
        <div class="note">${d.note}</div>
        <label>People <input type="range" min="2" max="60" value="${cs.count}" data-c="count" style="flex:1"><b id="fxCN">${cs.count}</b></label>
        <label>Who <select data-c="mix">${MIXES.map((m) => `<option ${m === cs.mix ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
        ${uni ? `<label>Uniform colour <input type="color" data-c="uniform" value="${cs.uniform[cs.kind]}"></label>` : ''}
        <label>Variation <input type="number" data-c="seed" value="${cs.seed}" style="width:70px"> <button class="g" id="fxCSeed">🎲</button></label>
        <div class="row"><button class="b" id="fxCGo" ${crowd.busy ? 'disabled' : ''}>${crowd.busy ? 'Building…' : '＋ Create crowd'}</button><button class="g" id="fxCClr">✕ Clear</button><button class="g" id="fxCView">👁 View</button></div>
        ${crowd.active && crowd.kind === cs.kind && acts.length ? `<div class="row">${acts.map(([a, l]) => `<button class="g" data-act="${a}">${l}</button>`).join('')}</div>` : ''}
        ${crowd.active ? `<div class="note">On the lot now: ${crowd.members.length} people, ${CROWDS[crowd.kind].label.toLowerCase()}.</div>` : ''}`;
      body.querySelectorAll('[data-crowd]').forEach((x) => x.onclick = () => { cs.kind = x.dataset.crowd; cs.count = CROWDS[cs.kind].count; cs.mix = CROWDS[cs.kind].mix; render(); });
      body.querySelectorAll('[data-c]').forEach((x) => x[x.type === 'range' ? 'oninput' : 'onchange'] = () => {
        const k = x.dataset.c; if (k === 'uniform') cs.uniform[cs.kind] = x.value; else cs[k] = k === 'mix' ? x.value : +x.value;
        if (k === 'count') body.querySelector('#fxCN').textContent = x.value;
      });
      body.querySelector('#fxCSeed').onclick = () => { cs.seed = Math.random() * 1e5 | 0; render(); };
      body.querySelector('#fxCGo').onclick = async () => { const p = crowd.create(cs.kind, { count: cs.count, mix: cs.mix, seed: cs.seed, uniform: cs.uniform[cs.kind] }); render(); try { await p; } catch (e) { status('crowd: ' + e.message); console.error(e); } render(); };
      body.querySelector('#fxCClr').onclick = () => { crowd.clear(); status('crowd cleared'); render(); };
      body.querySelector('#fxCView').onclick = () => crowd._view(crowd.kind || cs.kind);
      body.querySelectorAll('[data-act]').forEach((x) => x.onclick = () => { const a = x.dataset.act; if (a === 'go') crowd.go(); else if (a === 'halt') crowd.halt(true); else if (a === 'fwd') crowd.halt(false); else if (a === 'goal') crowd.goal(); else if (a === 'up') crowd.stand(true); else if (a === 'down') crowd.stand(false); });
    } else if (tab === 'mot') {
      body.innerHTML = `<div class="note">Describe the action for the characters in the set (by number: character 1, 2…). ${store.key ? 'Claude writes the timeline and camera.' : 'Offline parser: walk, run, wave, dance, talk, poses, expressions.'}</div>
        <textarea id="fxMot" rows="4" placeholder="Character 1 walks to the centre, waves at character 2 and smiles. Character 2 turns, puts hands on hips and laughs. Slow push-in on character 1."></textarea>
        <div class="row"><button class="b" id="fxGen">Generate scene</button><button class="g" id="fxPlay">▶ Play</button><button class="g" id="fxStop">■ Stop</button></div>
        <textarea class="json" id="fxScene">${lastScene ? JSON.stringify(lastScene, null, 1) : ''}</textarea>
        <div class="row"><button class="g" id="fxLoadJ">Use JSON</button><button class="g" id="fxSaveS">⬇ Save scene</button><button class="g" id="fxLoadS">⬆ Load scene</button></div>
        <div class="slot"><h4>Pose the selected character</h4><div class="row">${Object.keys(POSES).map((p) => `<button class="g" data-p="${p}">${p}</button>`).join('')}<button class="g" data-p="">release</button></div></div>
        <div class="slot"><h4>Expression</h4><div class="row">${Object.keys(EXPRESSIONS).map((p) => `<button class="g" data-e="${p}">${p}</button>`).join('')}</div></div>
        <div class="slot"><h4>Motion clips for the selected character</h4>${clipNames ? MOTION_GROUPS.map(([g, list]) => { const have = list.filter((k) => clipNames.has(k)); return have.length ? `<div class="note">${g}</div><div class="row">${have.map((k) => `<button class="g" data-act="${k}">${MOTION_LABEL[k] || k}</button>`).join('')}</div>` : ''; }).join('') + '<div class="row"><button class="g" data-act="">■ stop clip</button></div>' : '<div class="note">loading the motion library…</div>'}</div>
        <div class="slot"><h4>Walk style</h4><div class="row"><button class="g" data-ws="">normal</button>${WALK_STYLES.filter((k) => clipNames?.has(k)).map((k) => `<button class="g" data-ws="${k}">${MOTION_LABEL[k] || k}</button>`).join('')}</div></div>`;
      const set = (s) => { lastScene = s; player.load(s); body.querySelector('#fxScene').value = JSON.stringify(s, null, 1); status(`scene ready: ${s.duration}s, ${s.actors.length} actor(s)${s.notes ? ' — ' + s.notes : ''}`); };
      body.querySelector('#fxGen').onclick = async () => {
        const text = body.querySelector('#fxMot').value;
        try {
          if (store.key) { status('asking Claude for a scene…'); set(await askClaude({ key: store.key, model: store.model, system: SCENE_SYSTEM + `\nThere are ${app.chars.length} characters: ` + app.chars.map((c, i) => `${i}: ${c.user.name || c.user.preset} (age ${c.user.age})`).join(', '), prompt: text, tool: { name: 'make_scene', description: 'Create a scene timeline', input_schema: sceneSchema() } })); }
          else set(parseSceneOffline(text, app.chars.length));
        } catch (e) { status('motion: ' + e.message); }
      };
      body.querySelector('#fxPlay').onclick = () => { if (!player.scene && lastScene) player.load(lastScene); app.setLayoutFree(); player.play(); };
      body.querySelector('#fxStop').onclick = () => player.stop();
      body.querySelector('#fxLoadJ').onclick = () => { try { set(JSON.parse(body.querySelector('#fxScene').value)); } catch (e) { status('scene: ' + e.message); } };
      body.querySelector('#fxSaveS').onclick = () => lastScene && download(lastScene, 'scene.json');
      body.querySelector('#fxLoadS').onclick = () => upload(set);
      body.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { const c = app.selected(); if (!c) return; c.path = { type: 'still' }; c.setState('idle'); c.setPose(b.dataset.p || null); });
      body.querySelectorAll('[data-e]').forEach((b) => b.onclick = () => app.selected()?.body.face?.setExpression(b.dataset.e));
      body.querySelectorAll('[data-act]').forEach((b) => b.onclick = () => { const c = app.selected(); if (!c) return status('select a character first'); c.setAct(b.dataset.act || null, { fade: 3 }); status(b.dataset.act ? `${c.user.name || c.user.preset}: ${MOTION_LABEL[b.dataset.act] || b.dataset.act}` : 'clip stopped'); });
      body.querySelectorAll('[data-ws]').forEach((b) => b.onclick = () => { const c = app.selected(); if (!c) return status('select a character first'); c.setWalkStyle(b.dataset.ws || null); status(`walk style: ${MOTION_LABEL[b.dataset.ws] || 'normal'}${c.path.type === 'still' ? ' — shows when the character walks (stroll layout, or walk_to in a scene)' : ''}`); });
    } else {
      body.innerHTML = `<div class="note">Claude API key (stored only in this browser's localStorage; sent only to api.anthropic.com). Without one, the offline parsers are used.</div>
        <label>key <input type="password" id="fxKey" value="${esc(store.key)}" style="flex:1"></label><label>model <input type="text" id="fxModel" value="${esc(store.model)}" style="flex:1"></label>
        <div class="row"><button class="b" id="fxKeySave">Save</button><button class="g" id="fxKeyClear">Clear key</button></div>`;
      body.querySelector('#fxKeySave').onclick = () => { store.key = body.querySelector('#fxKey').value.trim(); store.model = body.querySelector('#fxModel').value.trim() || 'claude-sonnet-5-5'; localStorage.setItem('fx.key', store.key); localStorage.setItem('fx.model', store.model); status('factory: settings saved'); };
      body.querySelector('#fxKeyClear').onclick = () => { store.key = ''; localStorage.removeItem('fx.key'); render(); };
    }
  }
  el.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => { tab = b.dataset.t; render(); });
  render();
  const api = { player, render, crowd, photo, openPhoto: (file) => { tab = 'photo'; el.classList.remove('min'); render(); return photo.open(file); }, onSelect: () => { if (tab === 'cost' || tab === 'photo') render(); }, builder: { state: bs, spec: builderSpec, randomize: randomizeBuilder } };
  return api;
}
