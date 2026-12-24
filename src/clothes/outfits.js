// Outfit presets and assembly (skinned garments + simulated cloth + hair).
import { setMHHair, wearClothes, clothesHideMask } from '../body/mhbody.js';
import { makeGarment, hideCovered } from './garments.js';
import { makeSkirt, makeLongHair, makePonytail } from '../physics/cloth.js';
import { simulateMHSkirts } from '../physics/mhcloth.js';

export const TOPS = { none: null, tee: 'tee', 'long sleeve': 'longsleeve', tank: 'tank', sweatshirt: 'hoodie', 'crop top': 'crop' };
export const BOTTOMS = { none: null, jeans: 'jeans', chinos: 'trousers', shorts: 'shorts', leggings: 'leggings', skirt: 'skirt', dress: 'dress' };
export const SHOES = { barefoot: null, sneakers: 'sneakers', 'high-tops': 'hightops' };
// realistic (MakeHuman) bodies have all of these as hair meshes; procedural bodies map the extra
// styles to their nearest shell/cloth hair
export const HAIR = ['none', 'buzz', 'short', 'crop', 'side', 'bob', 'long bob', 'ponytail', 'long', 'braid', 'afro',
  'swept', 'parted', 'fringe', 'curls', 'waves', 'straight', 'long fringe', 'updo']; // these eight grow from the scalp (body/hairgrow.js)
const PROC_HAIR = { crop: 'short', side: 'short', bob: 'short', 'long bob': 'long', braid: 'ponytail', afro: 'short', swept: 'short', parted: 'short', fringe: 'short', curls: 'short', waves: 'long', straight: 'long', 'long fringe': 'long', updo: 'ponytail' };

export const OUTFITS = {
  male: { top: 'tee', topColor: '#2f5d8a', bottom: 'jeans', bottomColor: '#2b3f66', shoes: 'sneakers', shoeColor: '#e8e4dc', stripe: false },
  female: { top: 'tank', topColor: '#d9c9b0', bottom: 'skirt', bottomColor: '#8c2f3f', shoes: 'sneakers', shoeColor: '#f2efe9', stripe: false, skirtLength: 0.55 },
  boy: { top: 'tee', topColor: '#d24b32', bottom: 'shorts', bottomColor: '#3c4a3a', shoes: 'sneakers', shoeColor: '#2d6fd0', stripe: true, stripeColor: '#f4f1ea' },
  girl: { top: 'none', topColor: '#e2a33c', bottom: 'dress', bottomColor: '#e0a039', shoes: 'sneakers', shoeColor: '#f6f2ec', stripe: false, skirtLength: 0.5 },
};

// which body parts the MakeHuman clothes in `wear` cover (by catalogue slot)
function mhWorn(body, wear) {
  const assets = body.mh?.A?.meta?.assets || [], out = { legs: false, chest: false, skirt: false };
  for (const n of wear || []) {
    const e = assets.find((a) => a.cat === 'clothes' && (a.name === n || a.label === n));
    if (!e) continue;
    if (e.slot === 'suit') out.legs = out.chest = true;
    if (e.slot === 'dress') { out.legs = out.chest = true; out.skirt = true; }
    if (e.slot === 'top') out.chest = true;
    if (e.slot === 'bottom') { out.legs = true; if (/skirt/.test(e.name)) out.skirt = true; }
  }
  return out;
}

export function applyOutfit(ch, outfit, user) {
  // remove old
  for (const g of ch.garments) { ch.body.mesh.remove(g); g.geometry.dispose(); }
  for (const c of ch.cloths) { if (c.dispose) c.dispose(); else { c.mesh.parent?.remove(c.mesh); c.mesh.geometry.dispose(); } }
  ch.garments = []; ch.cloths = [];
  const add = (type, opts) => { const g = makeGarment(ch, type, opts); if (g) { ch.body.mesh.add(g); ch.garments.push(g); } return g; };
  const o = outfit;
  const fem = ch.P.female > 0.5 && ch.P.mature > 0.5;
  // underwear for modesty when top/bottom are absent — but not under MakeHuman clothes that
  // already cover that part: tight trousers and tops showed the white briefs/bra through them
  const topT = TOPS[o.top], botT = BOTTOMS[o.bottom];
  const worn = ch.body.mh ? mhWorn(ch.body, o.wear) : { legs: false, chest: false, skirt: false };
  const under = worn.skirt ? '#2e2a2a' : '#ece6dc'; // under a MakeHuman skirt or dress: dark, not white
  if ((!botT || botT === 'skirt' || botT === 'dress') && (!worn.legs || worn.skirt)) add('briefs', { color: under });
  if (!topT && botT !== 'dress' && fem && !worn.chest) add('bra', { color: under });
  if (topT) add(topT, { color: o.topColor, stripe: o.stripe ? { color: o.stripeColor || '#f2f0ea', freq: 18 } : null });
  if (botT === 'skirt') {
    add('waistband', { color: o.bottomColor });
    ch.cloths.push(makeSkirt(ch, { length: o.skirtLength ?? 0.55, color: o.bottomColor, flare: 0.32 }));
  } else if (botT === 'dress') {
    add('dresstop', { color: o.bottomColor, sleeve: topT ? -0.2 : 0.28 });
    ch.cloths.push(makeSkirt(ch, { length: o.skirtLength ?? 0.5, color: o.bottomColor, flare: 0.42, waist: ch.landmarks.hipsY + 0.07 * ch.P.H }));
  } else if (botT) add(botT, { color: o.bottomColor, fade: botT === 'jeans' ? 0.35 : 0 });
  const shoeT = SHOES[o.shoes];
  if (shoeT) { add('socks', { color: '#f1efe9' }); add(shoeT, { color: o.shoeColor }); }
  // hair
  const hc = user.hairColor || '#151010';
  if (ch.body.mh) { // MakeHuman hair and clothes fit both the MakeHuman and the GNM body
    setMHHair(ch.body, user.hair || 'short', hc, user.hairline);
    hideCovered(ch);
    const outfitNow = ch.outfit = { ...o };
    // MakeHuman clothes (costume factory items), one per slot; hide the skin they cover
    // one outfit at a time, and only the latest: a garment still loading for the previous outfit
    // would otherwise be put on after this one
    const stale = () => ch.disposed || ch.outfit !== outfitNow; // removed or changed meanwhile
    const before = ch.dressed ? ch.dressed.catch(() => {}) : Promise.resolve();
    ch.dressed = before.then(async () => {
      if (stale()) return;
      await wearClothes(ch.body, o.wear || [], { tints: o.tints || {}, dyes: o.dyes || {} });
      hideCovered(ch, undefined, await clothesHideMask(ch.body));
      if (stale()) return;
      // MakeHuman skirts and dresses hang on a simulated cloth tube from the hips down
      for (const c of simulateMHSkirts(ch)) { ch.cloths.push(c); ch.scene?.add(c.mesh); }
    });
    return;
  }
  const hs = PROC_HAIR[user.hair] || user.hair || 'short';
  if (hs === 'buzz') add('hairCrop', { color: hc });
  if (hs === 'short') add('hairShort', { color: hc });
  if (hs === 'ponytail' || hs === 'long') {
    add('hairCap', { color: hc });
    ch.cloths.push(hs === 'long' ? makeLongHair(ch, { color: hc, length: ch.P.grow < 0.6 ? 0.3 : 0.34 }) : makePonytail(ch, { color: hc }));
  }
  hideCovered(ch);
  ch.outfit = { ...o };
}
