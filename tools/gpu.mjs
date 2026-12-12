// Like probe.mjs but with WebGPU enabled (software SwiftShader adapter where there is no GPU).
// usage: node tools/gpu.mjs "<query>" "<async js expression>"
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
const [,, query = '', code = '1'] = process.argv;
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +(process.env.W || 1100), height: +(process.env.H || 750) } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 300)); });
await page.goto('http://localhost:5173/' + query);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 300000 });
const out = await page.evaluate(code);
console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1));
if (process.env.OUT) { await page.waitForTimeout(500); await page.screenshot({ path: process.env.OUT }); }
await browser.close();
