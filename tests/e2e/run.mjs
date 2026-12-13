#!/usr/bin/env node
// Browser regression tests: starts Vite, opens the app headless (fixed 60 Hz clock, CPU cloth so
// results repeat), and runs every test in tests/e2e/*.e2e.mjs.
//   node tests/e2e/run.mjs [name-filter] [--software] [--headed]
// Needs playwright (a dev dependency) and Google Chrome or `npx playwright install chromium`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..');
const args = process.argv.slice(2), software = args.includes('--software') || !!process.env.TEST_SOFTWARE_GL, headed = args.includes('--headed');
const filter = args.find((a) => !a.startsWith('--'));
const { chromium } = await import('playwright');
const { createServer } = await import('vite');
const server = await createServer({ root, logLevel: 'error', server: { port: 0, open: false } });
await server.listen();
const url = server.resolvedUrls.local[0];
const launchArgs = ['--ignore-gpu-blocklist'];
if (software) launchArgs.push('--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader');
else if (process.platform === 'darwin') launchArgs.push('--use-angle=metal');
let browser;
for (const how of [{ channel: 'chrome' }, {}]) { try { browser = await chromium.launch({ headless: !headed, args: launchArgs, ...how }); break; } catch (e) { if (!how.channel) throw e; } }

const tests = [];
for (const f of fs.readdirSync(here).filter((f) => f.endsWith('.e2e.mjs')).sort()) {
  const mod = await import(pathToFileURL(path.join(here, f)).href);
  for (const t of mod.tests) tests.push({ ...t, file: f });
}
const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
// tests start from the plain four-preset line-up (?who=…); a test can ask for other URL flags
const open = async (extra = '&who=male,female,boy,girl') => {
  await page.goto(url.replace(/\/?$/, '/') + '?freeze&norender&cloth=pbd' + extra);
  await page.waitForFunction(() => window.__ready === true && window.__shot, null, { timeout: 300000 });
};
let pass = 0, fail = 0;
for (const t of tests) {
  if (filter && !t.name.includes(filter)) continue;
  const t0 = Date.now();
  try {
    pageErrors.length = 0;
    await open(t.query);
    await t.run(page, { url });
    if (pageErrors.length) throw new Error('page errors: ' + pageErrors.join(' | '));
    pass++; console.log(`ok   ${t.name}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  } catch (e) { fail++; console.log(`FAIL ${t.name}\n     ${e.message.split('\n').join('\n     ')}`); }
}
await browser.close(); await server.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
