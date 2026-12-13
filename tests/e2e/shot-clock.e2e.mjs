// Full vs partial renders through the real app: timed crowd actions must happen on the same
// simulation step and the world must be in the same state at every shared frame, at every fps
// (regression: seeking past an action fired it at the seek destination, 1.5 s late).
import assert from 'node:assert/strict';

const EVENTS = [
  { t: 0, crowd: 'up' }, { t: 0.5, crowd: 'goal' }, { t: 0.51, crowd: 'down' },
  { t: 1.0, crowd: 'goal' }, { t: 1.0, crowd: 'halt' }, { t: 1.2, crowd: 'go' }, { t: 1.35, crowd: 'fwd' }, { t: 1.8, crowd: 'up' },
];

// rebuild the shot from scratch in a fresh page, exactly as tools/render.mjs does
async function run(page, url, cfg, fps, fromSec, toSec, pixelsAt = []) {
  await page.goto(url.replace(/\/?$/, '/') + '?freeze&norender&cloth=pbd');
  await page.waitForFunction(() => window.__ready === true && window.__shot, null, { timeout: 300000 });
  return page.evaluate(async ({ cfg, fps, fromSec, toSec, pixelsAt }) => {
    const sh = __shot, crowd = __factory.crowd;
    await sh.apply(cfg);
    const log = [];
    for (const m of ['goal', 'stand', 'go', 'halt']) { const f = crowd[m].bind(crowd); crowd[m] = (...a) => { log.push(`${m}(${a.join()})@${sh.clock.k}`); return f(...a); }; }
    await sh.preroll(cfg.render.preroll); sh.start(); sh.stop();
    const state = () => [...__app.chars, ...crowd.members].map((c) => {
      const hips = c.rig.bone ? c.rig.bone('Hips') : null;
      return [c.group.position.x, c.group.position.y, c.group.position.z, c.heading, c.mocap?.danceW ?? 0, c.mocap?.danceT ?? 0, c.loco.act ?? '', hips ? hips.quaternion.x : 0].map((v) => (typeof v === 'number' ? v.toFixed(6) : v)).join(',');
    }).join('|');
    const first = Math.round(fromSec * fps), last = Math.round(toSec * fps), frames = {}, pixels = {};
    if (first > 0) await sh.seek(first / fps);
    for (let i = first; i < last; i++) {
      if (pixelsAt.includes(i)) pixels[i] = await sh.frameAt(i / fps, 'image/png');
      else await sh.seek(i / fps);
      frames[i] = { k: sh.clock.k, fired: log.length, state: state() };
    }
    return { log, frames, pixels };
  }, { cfg, fps, fromSec, toSec, pixelsAt });
}

async function shotConfig(page, url) {
  await page.evaluate(async () => { await __factory.crowd.create('stadium', { count: 6, seed: 5 }); __factory.crowd._view('stadium'); __shot.addMark(0); });
  const cfg = await page.evaluate(() => __shot.export());
  cfg.characters = cfg.characters.slice(0, 1); // keep the run short: one stage character + the crowd
  cfg.events = EVENTS; cfg.render = { ...cfg.render, width: 320, height: 200, preroll: 0.25, duration: 2 };
  void url;
  return cfg;
}

export const tests = [24, 25, 30, 50, 60].map((fps) => ({
  name: `partial render matches full render at ${fps} fps (events, state${fps === 24 ? ', pixels' : ''})`,
  async run(page, { url }) {
    const cfg = await shotConfig(page, url);
    const from = 1.4, to = 1.9, px = fps === 24 ? [Math.round(from * fps), Math.round(1.8 * fps)] : [];
    const full = await run(page, url, cfg, fps, 0, to, px);
    const part = await run(page, url, cfg, fps, from, to, px);
    const lastK = Math.max(...Object.values(part.frames).map((f) => f.k));
    // every action fired on the same step, in the same order
    assert.deepEqual(part.log, full.log.filter((x) => +x.split('@')[1] <= lastK));
    assert.ok(full.log.some((x) => x.startsWith('goal()@30')), 'goal at 0.5 s fired on step 30: ' + full.log.join(' '));
    // the world is identical at every frame both renders produced
    for (const [i, f] of Object.entries(part.frames)) assert.deepEqual(f, full.frames[i], `frame ${i}`);
    for (const i of px) assert.ok(part.pixels[i] === full.pixels[i], `frame ${i} pixels differ`);
  },
}));
