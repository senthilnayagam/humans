#!/usr/bin/env node
// Turn pictures of faces into dressed 3D characters (GNM), export them as GLB and draw character sheets.
//
//   node tools/characters.mjs photos/                       every picture in the folder -> photos/../characters_out/
//   node tools/characters.mjs photos/ --init                write photos/../looks.json to fill in, build nothing
//   node tools/characters.mjs a.jpg b.png --body female     single pictures
//   node tools/characters.mjs photos/ --redraw              sheets again, from the GLB files made earlier
//
// For each picture, in its own folder:
//   NAME.glb  NAME_face.glb  NAME.design.json (opens in Factory -> Photo -> Load design)
//   sheets/overview.png turnaround.png head.png expressions.png poses.png
// and a likeness score: the face tracker looks at the photo and at the model from the same side.
// 10 = the best the tracker can tell (hair in the photo disturbs it: an exact copy gets about 5), 0 = no closer than an average face. Face shape only, not hair or skin.
// and index.html with all of them. `npm run dev` shows them in 3D at http://localhost:5173/characters
// The sheets are drawn from the exported NAME.glb.
//
// The face, skin, hair, lip and eye colours, brows and beard come from the picture. The body, hair
// style and clothes do not: set them in looks.json, per picture name or under "*" for all:
//   { "*": { "body": "female" },
//     "asha": { "body": "female", "hair": "bob", "wear": ["toigo_shift_dress", "toigo_ballet_flats"],
//               "colors": { "dress": "#7a2030" }, "skin": "#b97f58", "height": 1.66 } }
// Also: hairColor, eyes, lips, brows (0..2), beard (true, false or { moustache, chin, cheeks } 0..1),
// likeness (0..1.6), age (18..90), fat, muscle, belly, shoulders, hips, breast (0..1).
//
// Options
//   --out DIR        where the results go
//   --looks FILE     default: looks.json next to or inside the folder of pictures
//   --body B         female or male, for pictures whose look does not say
//   --only a,b       only these picture names
//   --sheets LIST    overview,turnaround,head,expressions,poses (default: all), or none
//   --poses LIST     poses and moments of motions, e.g. "salute,talk@0.8"      --expressions LIST   e.g. smile,sad
//   --size S         GLB size: compact (default), web or full
//   --jobs N         characters built at the same time (default 3)
//   --list           print the hair styles, eyes, clothes, poses and expressions there are
//   --url URL        use a running dev server instead of starting one
//
// Needs: npm install, Google Chrome, and a network connection the first time (the face tracker is
// downloaded; pictures are not sent anywhere). Use pictures of people who agree to it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { remember } from './characters/serve.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2), die = (m) => { console.error(m); process.exit(1); };
const flag = (k) => { const i = argv.indexOf(k); if (i < 0) return false; argv.splice(i, 1); return true; };
const opt = (k) => { const i = argv.indexOf(k); if (i < 0) return undefined; const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) die(`${k} needs a value`); argv.splice(i, 2); return v; };
const words = (s) => s?.split(',').map((x) => x.trim()).filter(Boolean);
const o = { init: flag('--init'), redraw: flag('--redraw'), list: flag('--list'), help: flag('--help'), out: opt('--out'), looks: opt('--looks'), body: opt('--body'), only: words(opt('--only')), sheets: words(opt('--sheets')), poses: words(opt('--poses')), expressions: words(opt('--expressions')), size: opt('--size') || 'compact', jobs: +(opt('--jobs') || 3), url: opt('--url') };
const unknown = argv.find((a) => a.startsWith('--')); if (unknown) die(`unknown option ${unknown}`);
if (o.help || (!argv.length && !o.list)) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n')); process.exit(o.help ? 0 : 1); }
const ALL = ['overview', 'turnaround', 'head', 'expressions', 'poses'];
if (!['compact', 'web', 'full'].includes(o.size)) die('--size must be compact, web or full');
if (!(o.jobs >= 1 && o.jobs <= 8)) die('--jobs must be from 1 to 8');
const sheets = o.sheets?.[0] === 'none' ? [] : o.sheets || ALL; for (const s of sheets) if (!ALL.includes(s)) die(`no sheet "${s}": choose from ${ALL.join(', ')}`);
const poses = o.poses || ['hands on hips', 'talk@0.8', 'think@1.6', 'greet@1.6', 'clap@1.6', 'shrug@0.8', 'salute@1.6', 'phone@2'];
const expressions = o.expressions || ['neutral', 'smile', 'laugh', 'thinking', 'surprised', 'sad', 'angry', 'smirk'];

// ---------------------------------------------------------------- pictures and looks
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif' };
const files = [];
for (const a of argv) {
  if (!fs.existsSync(a)) die(`not found: ${a}`);
  if (fs.statSync(a).isDirectory()) { const l = fs.readdirSync(a).filter((f) => MIME[path.extname(f).toLowerCase()] && !f.startsWith('.')).sort(); if (!l.length) die(`no pictures in ${a}`); files.push(...l.map((f) => path.join(a, f))); }
  else if (MIME[path.extname(a).toLowerCase()]) files.push(a); else die(`${a}: use jpg, png, webp or avif`);
}
// "asha-rao__studio__2.jpg" is "asha-rao", unless two pictures would then share a name
const stem = (f) => path.basename(f, path.extname(f)), short = (f) => stem(f).split('__')[0], safe = (s) => s.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^\.+/, '') || 'picture';
let items = files.map((file) => ({ file, id: safe(files.filter((f) => short(f) === short(file)).length > 1 ? stem(file) : short(file)) }));
const twice = items.find((a, i) => items.findIndex((b) => b.id === a.id) !== i); if (twice) die(`two pictures are called "${twice.id}": rename one`);
const known = new Set(items.map((i) => i.id));
if (o.only) { for (const n of o.only) if (!known.has(n)) die(`--only: no picture called "${n}"`); items = items.filter((i) => o.only.includes(i.id)); }
for (const i of items) i.title = i.id.split(/[-_]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const folder = argv.length ? (fs.statSync(argv[0]).isDirectory() ? path.resolve(argv[0]) : path.dirname(path.resolve(argv[0]))) : root, isDir = argv.length && fs.statSync(argv[0]).isDirectory(), beside = isDir ? path.dirname(folder) : folder;
const looksFile = o.looks || [path.join(beside, 'looks.json'), path.join(folder, 'looks.json')].find((f) => fs.existsSync(f));
if (o.init) {
  const f = o.looks || path.join(beside, 'looks.json'); if (fs.existsSync(f)) die(`${f} exists already`);
  fs.writeFileSync(f, JSON.stringify({ '*': {}, ...Object.fromEntries(items.map((i) => [i.id, { body: o.body || 'female or male', hair: 'short' }])) }, null, 2) + '\n'); console.log(`wrote ${f}`); process.exit(0);
}
let looks = {}; if (looksFile) { try { looks = JSON.parse(fs.readFileSync(looksFile, 'utf8')); } catch (e) { die(`${looksFile}: ${e.message}`); } }
for (const k of Object.keys(looks)) if (k !== '*' && !known.has(k)) console.warn(`${path.basename(looksFile)}: no picture called "${k}"`);
const out = path.resolve(o.out || path.join(beside, 'characters_out'));

// ---------------------------------------------------------------- server and browser
const { chromium } = await import('playwright').catch(() => die('playwright is not installed: run  npm install'));
let server = null, url = o.url;
if (!url) { const { createServer } = await import('vite'); server = await createServer({ root, logLevel: 'error', server: { port: 0, open: false, hmr: false, watch: null } }); await server.listen(); url = server.resolvedUrls.local[0]; }
const args = ['--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])];
const browser = await chromium.launch({ channel: 'chrome', args }).catch(() => chromium.launch({ args })).catch(() => die('could not start a browser: install Google Chrome, or run  npx playwright install chromium'));
const finish = async (code) => { await browser.close(); await server?.close(); process.exit(code); };
const PAGE = '/tools/characters/page.js';
async function newPage() {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('  page error: ' + e.message));
  await page.goto(url.replace(/\/?$/, '/') + '?freeze&norender&cloth=pbd&body=gnm&who=male'); await page.waitForFunction(() => window.__ready === true && window.__app, null, { timeout: 120000 });
  return page;
}
const call = (page, fn, ...a) => page.evaluate(async ([m, fn, a]) => (await import(m))[fn](...a), [PAGE, fn, a]);

try {
  const first = await newPage(), L = await call(first, 'lists');
  if (o.list) { for (const k of ['hair', 'eyes', 'poses', 'motions', 'expressions']) console.log(`${k}: ${L[k].join(', ')}`); for (const [k, v] of Object.entries(L.clothes)) console.log(`clothes, ${k}: ${v.map((c) => c.name).join(', ')}`); await finish(0); }
  let bad = 0; const no = (m) => { console.error(m); bad++; };
  for (const p of poses) if (p.includes('@') ? !(L.motions.includes(p.split('@')[0]) && +p.split('@')[1] > 0 && +p.split('@')[1] <= 20) : !L.poses.includes(p)) no(`no pose "${p}": see --list`);
  for (const e of expressions) if (!L.expressions.includes(e)) no(`no expression "${e}": see --list`);
  for (const i of items) { // everything is checked before the first character is built
    i.look = { ...(o.body ? { body: o.body } : {}), ...looks['*'], ...looks[i.id] }; i.dir = path.join(out, i.id);
    if (o.redraw) { if (!fs.existsSync(path.join(i.dir, i.id + '.glb')) || !fs.existsSync(path.join(i.dir, i.id + '.design.json'))) no(`${i.id}: nothing to redraw in ${i.dir}`); }
    else for (const m of await call(first, 'checkLook', i.look)) no(`${i.id}: ${m}`);
  }
  if (bad) { console.error('nothing was built. Set the looks in looks.json (see --help), or use --body.'); await finish(1); }

  // -------------------------------------------------------------- the characters
  const results = [], queue = [...items], spare = [first], t0 = Date.now();
  async function one(i, page) {
    const t = Date.now(), at = (f) => path.join(i.dir, f), glb = at(i.id + '.glb'), r = { id: i.id, title: i.title, source: path.relative(out, path.resolve(i.file)), files: [], sheets: [], warn: [] };
    fs.mkdirSync(at('sheets'), { recursive: true });
    await page.route('**/__in/photo', (q) => q.fulfill({ body: fs.readFileSync(i.file), contentType: MIME[path.extname(i.file).toLowerCase()] }));
    await page.route('**/__in/model.glb', (q) => q.fulfill({ body: fs.readFileSync(glb), contentType: 'model/gltf-binary' }));
    let user;
    if (!o.redraw) {
      const b = await call(page, 'build', '/__in/photo', i.look, i.title); user = b.user; r.warn = b.warn; r.error = b.error;
      for (const [kind, f] of [['body', i.id + '.glb'], ['face', i.id + '_face.glb']]) { fs.writeFileSync(at(f), Buffer.from(await call(page, 'exportFile', kind, o.size), 'base64')); r.files.push(f); }
      const d = i.id + '.design.json'; fs.writeFileSync(at(d), JSON.stringify({ type: 'gnm-design', user, outfit: b.outfit })); r.files.push(d);
    } else { user = JSON.parse(fs.readFileSync(at(i.id + '.design.json'), 'utf8')).user; r.files = [i.id + '.glb', i.id + '_face.glb', i.id + '.design.json'].filter((f) => fs.existsSync(at(f))); }
    if (user.gnm?.photo) try { r.likeness = await call(page, 'compare', '/__in/photo', user); } catch (e) { r.likeness = null; r.warn.push('likeness not scored: ' + e.message.split('\n')[0].replace(/^page\.evaluate: (Error: )?/, '')); }
    if (sheets.length) {
      const m = await call(page, 'open', '/__in/model.glb'); if (m.shapes < 52) r.warn.push('the exported file has no face shapes: expressions will all look the same');
      for (const s of sheets) fs.writeFileSync(at(`sheets/${s}.png`), Buffer.from(await call(page, 'drawSheet', s, i.title, s === 'poses' ? poses : expressions, user), 'base64'));
    }
    r.sheets = ALL.filter((s) => fs.existsSync(at(`sheets/${s}.png`)));
    r.seconds = +((Date.now() - t) / 1000).toFixed(1); return r;
  }
  await Promise.all(Array.from({ length: Math.min(o.jobs, items.length) }, async () => {
    for (let i; (i = queue.shift());) { // a fresh page each time: nothing carries over from one character to the next
      let page;
      try { page = spare.pop() || await newPage(); const r = await one(i, page); results.push(r); console.log(`${results.length}/${items.length}  ${i.id}  ${r.seconds} s${r.likeness ? `  likeness ${r.likeness.score}/10` : ''}${r.warn.length ? '  (' + r.warn.join('; ') + ')' : ''}`); }
      catch (e) { const m = e.message.replace(/^page\.evaluate: (Error: )?/, '').split('\n')[0]; results.push({ id: i.id, title: i.title, failed: m }); console.error(`${results.length}/${items.length}  ${i.id}  FAILED: ${m}`); }
      await page?.close().catch(() => {});
    }
  }));

  // -------------------------------------------------------------- index of everything in the output folder
  const saved = path.join(out, 'characters.json'); let all = {}; try { all = JSON.parse(fs.readFileSync(saved, 'utf8')); } catch { /* first run */ }
  for (const r of results) if (!r.failed) all[r.id] = { ...all[r.id], ...r }; fs.mkdirSync(out, { recursive: true });
  for (const k of Object.keys(all)) if (!fs.existsSync(path.join(out, k))) delete all[k];
  fs.writeFileSync(saved, JSON.stringify(all, null, 1));
  try { remember(out); } catch { /* only for the viewer */ }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), link = (k, f) => encodeURIComponent(k) + '/' + f.split('/').map(encodeURIComponent).join('/');
  fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Characters</title>
<style>body{margin:0;padding:32px;background:#dfe3e6;color:#22282d;font:16px/1.5 "Helvetica Neue",Arial,sans-serif}h1{margin:0 0 4px}p{color:#56616a;margin:0 0 24px}section{border-top:1px solid #b9c1c7;padding:20px 0 28px}h2{margin:0 0 6px}a{color:#1f5673}.f a{margin-right:16px}.s{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;margin-top:12px}img{width:100%;display:block}</style>
<h1>Characters</h1><p>3D models with a face shape estimated from one picture each. A resemblance, not a scan.</p>
${Object.values(all).sort((a, b) => a.id.localeCompare(b.id)).map((r) => `<section><h2>${esc(r.title)}</h2><div class="f">${r.files.map((f) => `<a href="${link(r.id, f)}">${esc(f)}</a>`).join('')}</div><div class="s">${r.sheets.map((s) => `<a href="${link(r.id, `sheets/${s}.png`)}"><img loading="lazy" src="${link(r.id, `sheets/${s}.png`)}" alt="${esc(r.title)}: ${s}"></a>`).join('')}</div></section>`).join('\n')}`);
  const failed = results.filter((r) => r.failed); console.log(`${results.length - failed.length} of ${items.length} done in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${path.join(out, 'index.html')}\nto look at them in 3D: npm run dev, then http://localhost:5173/characters`);
  await finish(failed.length ? 1 : 0);
} catch (e) { console.error(e.message); await finish(1); }
