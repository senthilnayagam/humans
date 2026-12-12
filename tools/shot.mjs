// usage: node tools/shot.mjs "<query>" out.png [w h]
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
const [,, query, out, w = 1400, h = 900] = process.argv;
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const logs = [];
page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
await page.goto('http://localhost:5173/' + query);
try { await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 }); } catch (e) { logs.push('TIMEOUT'); }
if (process.env.ADV) await page.evaluate((s) => window.__advance(s), +process.env.ADV);
if (process.env.EVAL) console.log('EVAL', JSON.stringify(await page.evaluate(process.env.EVAL)));
if (process.env.CAM) await page.evaluate((c) => window.__cam(...c.split(',').map(Number)), process.env.CAM);
await page.waitForTimeout(+(process.env.WAIT || 1500));
await page.screenshot({ path: out });
console.log(logs.filter(l => !l.includes('GPU stall') && !l.includes('[vite]')).slice(-25).join('\n'));
await browser.close();
