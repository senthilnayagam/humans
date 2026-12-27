import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
const args = ['--ignore-gpu-blocklist', '--enable-precise-memory-info'];
if (process.platform === 'darwin') args.push('--use-angle=metal');
const browser = await chromium.launch({ channel: 'chrome', args }).catch(() => chromium.launch({ args }));
const report = {
  browser: browser.version(),
  cpu: os.cpus()[0].model,
  platform: os.platform(),
  viewport: { width: 800, height: 520 },
  results: [],
};
try {
  for (const id of process.argv.slice(2).length
    ? process.argv.slice(2)
    : [
        'portrait',
        'gait',
        'passenger',
        'driver',
        'platform',
        'crowd',
        'dense',
        'tracking',
        'webgpu',
        'offline',
      ]) {
    const page = await browser.newPage({ viewport: report.viewport, offline: true });
    const errors = [];
    page.on('pageerror', (e) => {
      console.error(e);
      errors.push(e.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.error(msg.text());
        errors.push(msg.text());
      }
    });
    page.on('request', (r) => {
      if (/^http/.test(r.url())) errors.push(r.url());
    });
    await page.goto(new URL('../dist/' + id + '.html', import.meta.url).href);
    await page.waitForFunction(() => window.metrics, null, { timeout: 90000 });
    const stats = await page.evaluate(() => {
      const { actor, renderer } = window.demo;
      const gl = renderer.getContext?.();
      const ext = gl?.getExtension?.('WEBGL_debug_renderer_info');
      if (ext) metrics.gpu = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      if (!metrics.triangles) throw Error('Empty scene');
      if (actor.people?.some((p) => !p.object.matrixWorld.elements.every(Number.isFinite)))
        throw Error('Invalid transform');
      return metrics;
    });
    console.log(stats);
    report.results.push(stats);
    await page.screenshot({ path: 'dist/' + id + '.png' });
    await page.evaluate(() => {
      demo.actor.dispose();
      demo.renderer.setAnimationLoop(null);
      demo.renderer.dispose();
    });
    await page.close();
    if (errors.length) throw Error(errors.join('\n'));
  }
  if (!process.argv[2]) fs.writeFileSync('benchmark.json', JSON.stringify(report, null, 2) + '\n');
} finally {
  await browser.close();
}
