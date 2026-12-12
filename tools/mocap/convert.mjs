// Convert Mixamo FBX clips (mocap/*.fbx, not in git) into public/mocap/clips.bin + clips.json.
//   (vite dev server on :5173)  node tools/mocap/convert.mjs
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const CLIPS = JSON.parse(fs.readFileSync(new URL('./clips.json', import.meta.url)));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://localhost:5173/tools/mocap/convert.html');
await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
const parts = [], manifest = { note: 'Mixamo animations (Adobe), converted by tools/mocap/convert.mjs. Rotations are rest-relative, canonical-frame world deltas (int16 x,y,z,w per bone per frame), then hips offset (float32 x,y,z per frame, in hips heights).', clips: {} };
let off = 0;
for (const [name, c] of Object.entries(CLIPS)) {
  if (!fs.existsSync('mocap/' + c.file)) { console.log('skip', name, '(no', c.file + ')'); continue; }
  const r = await page.evaluate(([u, o]) => window.convertFBX(u, o), ['/mocap/' + c.file, { loco: !!c.loco }]);
  const buf = Buffer.from(r.b64, 'base64');
  const pad = (4 - (off % 4)) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; }
  manifest.clips[name] = { ...c, ...r.meta, offset: off, bytes: buf.length };
  parts.push(buf); off += buf.length;
  console.log(name, r.meta.frames, 'frames', r.meta.bones.length, 'bones, speed', r.meta.speed, 'cycles', r.meta.cycles, 'restArm', r.meta.restArmDir);
}
fs.mkdirSync('public/mocap', { recursive: true });
fs.writeFileSync('public/mocap/clips.bin', Buffer.concat(parts));
fs.writeFileSync('public/mocap/clips.json', JSON.stringify(manifest));
console.log('wrote', off, 'bytes');
await browser.close();
