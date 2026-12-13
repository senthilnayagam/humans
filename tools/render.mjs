#!/usr/bin/env node
// Render a shot (exported from the Factory panel's Shot tab) to video, headlessly.
//
//   node tools/render.mjs shot01.json                      -> renders/shot01.mp4
//   node tools/render.mjs shot01.json out/take2.mp4 --from 2 --to 6
//   node tools/render.mjs shot01.json --frames             -> renders/shot01/0000.png …
//
// Options
//   --png            lossless frames into the encoder (slower, bigger) instead of JPEG q95
//   --frames         write numbered image files instead of a video (no ffmpeg needed)
//   --from S --to S  render only part of the shot (the world still simulates from 0; snapped to
//                    whole frames, so the frames match the full render's exactly)
//   --fps N  --size WxH  --duration S   override the shot's render settings
//   --headed         show the browser while rendering
//   --software       software GL (SwiftShader) for machines without a usable GPU (slow)
//   --cloth pbd      use the CPU cloth solver instead of the WebGPU one
//   --url URL        render against a running server (e.g. http://localhost:5173/) instead of
//                    starting one
//   --crf N          x264 quality (default 17; lower = better/bigger)
//
// Needs: npm install (vite, playwright), Google Chrome (or `npx playwright install chromium`),
// and ffmpeg on the PATH for video (brew install ffmpeg).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (k) => { const i = argv.indexOf(k); if (i < 0) return false; argv.splice(i, 1); return true; };
const opt = (k) => { const i = argv.indexOf(k); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const o = {
  png: flag('--png'), frames: flag('--frames'), headed: flag('--headed'), software: flag('--software'),
  from: opt('--from'), to: opt('--to'), fps: opt('--fps'), size: opt('--size'), duration: opt('--duration'),
  cloth: opt('--cloth'), url: opt('--url'), crf: opt('--crf') || '17',
};
const [shotFile, outArg] = argv;
if (!shotFile) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n')); process.exit(1); }
const cfg = JSON.parse(fs.readFileSync(shotFile, 'utf8'));
const R = { width: 1920, height: 1080, fps: 30, duration: 8, preroll: 1, quality: 'fine', ...(cfg.render || {}) };
if (o.fps) R.fps = +o.fps;
if (o.duration) R.duration = +o.duration;
if (o.size) [R.width, R.height] = o.size.split(/[x×]/).map(Number);
cfg.render = R;
const name = (cfg.name || path.basename(shotFile, '.json')).replace(/[^\w.-]+/g, '_');
const out = outArg || path.join(root, 'renders', o.frames ? name : name + '.mp4');
// --from / --to snap to whole output frames, so a partial render's frame i is exactly frame
// (first + i) of the full render (distributed rendering: split a shot at any times and join)
const first = Math.round((o.from ? +o.from : 0) * R.fps), last = Math.round(Math.min(R.duration, o.to ? +o.to : R.duration) * R.fps);
const from = first / R.fps, to = last / R.fps;
const total = Math.max(1, last - first);

const hasFfmpeg = () => new Promise((res) => { const p = spawn('ffmpeg', ['-version'], { stdio: 'ignore' }); p.on('error', () => res(false)); p.on('exit', (c) => res(c === 0)); });
if (!o.frames && !(await hasFfmpeg())) { console.error('ffmpeg not found on PATH: install it (brew install ffmpeg) or use --frames'); process.exit(1); }

let playwright;
try { playwright = await import('playwright'); } catch { console.error('playwright is not installed: run  npm install  (it is a dev dependency), then try again'); process.exit(1); }

// ---------------------------------------------------------------- server
let server = null, url = o.url;
if (!url) {
  const { createServer } = await import('vite');
  server = await createServer({ root, logLevel: 'error', server: { port: 0, strictPort: false, open: false } });
  await server.listen();
  url = server.resolvedUrls.local[0];
}
const q = new URLSearchParams({ freeze: '', norender: '', q: R.quality || 'fine' });
if (o.cloth) q.set('cloth', o.cloth);
if (cfg.stage?.anim === 'procedural') q.set('anim', 'procedural');
const pageUrl = url.replace(/\/?$/, '/') + '?' + q.toString().replace(/=(&|$)/g, '$1');

// ---------------------------------------------------------------- browser
const args = ['--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--enable-features=Vulkan'];
if (o.software) args.push('--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader');
else if (process.platform === 'darwin') args.push('--use-angle=metal');
let browser;
for (const how of [{ channel: 'chrome' }, {}]) {
  try { browser = await playwright.chromium.launch({ headless: !o.headed, args, ...how }); break; } catch (e) { if (!how.channel) { console.error('could not start a browser: install Google Chrome, or run  npx playwright install chromium\n' + e.message); await server?.close(); process.exit(1); } }
}
const page = await browser.newPage({ viewport: { width: R.width, height: R.height }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error('page error:', e.message));
page.on('console', (m) => { const t = m.text(); if (m.type() === 'error' && !/favicon|404/.test(t)) console.error('page:', t); else if (/^(shot|crowd):/.test(t)) console.log('  ' + t); });
const t0 = Date.now();
console.log(`shot "${name}": ${R.width}×${R.height} @ ${R.fps} fps, ${from}s → ${to}s (frames ${first}–${first + total - 1} of the full render)`);
console.log(`loading ${pageUrl}`);
await page.goto(pageUrl);
await page.waitForFunction(() => window.__ready === true && window.__shot, null, { timeout: 300000 });
const gpu = await page.evaluate(() => { const gl = document.querySelector('canvas')?.getContext('webgl2'); const d = gl?.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown'; });
console.log('GPU: ' + gpu);
await page.evaluate(() => { window.__shotLog = []; });
await page.evaluate(async (cfg) => { await window.__shot.apply(cfg, { onStatus: (s) => console.log(s) }); }, cfg);
console.log(`built in ${((Date.now() - t0) / 1000).toFixed(1)} s; settling ${R.preroll}s…`);
await page.evaluate(async (s) => { await window.__shot.preroll(s); window.__shot.start(); window.__shot.stop(); }, R.preroll || 0);
// simulate up to the first frame we keep
if (from > 0) { process.stdout.write(`simulating up to ${from}s…\n`); await page.evaluate((from) => window.__shot.seek(from), from); }

// ---------------------------------------------------------------- output
let ff = null, ffDone = null;
if (o.frames) fs.mkdirSync(out, { recursive: true });
else {
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(R.fps), '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', o.crf, '-preset', 'medium', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  ffDone = new Promise((res, rej) => { ff.on('exit', (c) => (c === 0 ? res() : rej(new Error('ffmpeg exited with ' + c)))); ff.on('error', rej); });
}
const type = o.png || o.frames ? 'image/png' : 'image/jpeg';
const tStart = Date.now();
for (let i = 0; i < total; i++) {
  const url = await page.evaluate(([t, type]) => window.__shot.frameAt(t, type, 0.95), [(first + i) / R.fps, type]);
  const buf = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  if (ff) { if (ff.exitCode !== null) throw new Error('ffmpeg stopped early (exit ' + ff.exitCode + ')'); if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r)); }
  else fs.writeFileSync(path.join(out, String(i).padStart(4, '0') + '.png'), buf);
  const el = (Date.now() - tStart) / 1000, eta = (el / (i + 1)) * (total - i - 1);
  process.stdout.write(`\rframe ${i + 1}/${total}  ${(el / (i + 1)).toFixed(2)} s/frame  eta ${Math.ceil(eta)} s   `);
}
process.stdout.write('\n');
if (ff) { ff.stdin.end(); await ffDone; }
await browser.close();
await server?.close();
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s → ${path.relative(process.cwd(), path.resolve(out)) || out}`);
