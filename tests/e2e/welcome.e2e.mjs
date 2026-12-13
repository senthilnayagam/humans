// The first view: with no ?who the demo loads public/scenes/welcome.json — a cast in MakeHuman
// clothes, each doing something different (no plain procedural outfits, no two alike).
import assert from 'node:assert/strict';

export const tests = [{
  name: 'welcome scene: the default cast is dressed and each does something different',
  query: '',
  async run(page) {
    const r = await page.evaluate(async () => {
      const cfg = await (await fetch('/scenes/welcome.json')).json();
      return {
        want: cfg.characters.length,
        chars: __app.chars.map((c) => ({ name: c.user.name, wear: (c.outfit?.wear || []).length, act: c.loco.act || c.loco.gesture || c.walkStyle || null, seated: !!c.seated })),
        props: __shot.props?.children.length || 0,
      };
    });
    assert.equal(r.chars.length, r.want, 'every cast member is built');
    for (const c of r.chars) assert.ok(c.wear >= 2, `${c.name} wears MakeHuman clothes`);
    const acts = r.chars.map((c) => c.act).filter(Boolean);
    assert.equal(new Set(acts).size, acts.length, 'no two do the same thing: ' + acts.join(', '));
    assert.ok(acts.length >= r.want - 1, 'nearly everyone has an action');
    assert.ok(r.chars.some((c) => c.seated) && r.props > 0, 'the seated one has a chair');
  },
}];
