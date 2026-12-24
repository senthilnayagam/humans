// Starting colours for a character from a photo (readPhoto result): skin, hair and eyes. They carry
// the photo's light with them, so they are only suggestions; the panel lets people change them.
import * as THREE from 'three';
import { skinColor } from '../materials/skin.js';

const CHEEKS = [50, 280, 205, 425, 101, 330, 151, 108, 337], TOP = 10, CHIN = 152, IRIS = [[468, 469, 471], [473, 474, 476]];
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];
const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const luma = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

export function photoColors(photo) {
  const { canvas, width: W, height: H, points: p } = photo, g = canvas.getContext('2d', { willReadFrequently: true }), at = (i) => [p[i * 2], p[i * 2 + 1]];
  const patch = (x, y, r) => {
    const x0 = Math.max(0, Math.round(x - r)), y0 = Math.max(0, Math.round(y - r)), w = Math.min(W, Math.round(x + r) + 1) - x0, h = Math.min(H, Math.round(y + r) + 1) - y0; if (w < 1 || h < 1) return null;
    const d = g.getImageData(x0, y0, w, h).data, c = [[], [], []]; for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) c[k].push(d[i + k]); return c.map(median);
  };
  const r = Math.max(1, photo.faceWidth * 0.025);
  // skin: the middle of the better lit half of cheeks and forehead
  const s = CHEEKS.map((i) => patch(...at(i), r)).filter(Boolean).sort((a, b) => luma(a) - luma(b)), lit = s.slice(s.length >> 1), skin = lit[lit.length >> 1] || [190, 140, 110];
  // hair: up from the forehead until the colour changes; not if that is just the background
  const [tx, ty] = at(TOP), [cx, cy] = at(CHIN), up = [tx - cx, ty - cy], off = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), hairs = [];
  const spot = (k, side) => { const x = tx + up[0] * k - up[1] * side, y = ty + up[1] * k + up[0] * side; return x < 0 || y < 0 || x >= W || y >= H ? null : patch(x, y, r * 0.7); };
  const behind = [[2, 2], [W - 3, 2], [2, H * 0.3], [W - 3, H * 0.3]].map(([x, y]) => patch(x, y, r));
  for (const side of [-0.2, -0.12, -0.05, 0.05, 0.12, 0.2]) for (let k = 0.02; k < 0.4; k += 0.03) {
    const a = spot(k, side); if (!a) break; if (off(a, skin) < 70 && luma(a) > luma(skin) * 0.55) continue;
    const c = spot(k + 0.05, side); if (c && off(c, skin) > 45 && !behind.some((q) => q && off(q, c) < 28)) hairs.push(c); break;
  }
  hairs.sort((a, b) => luma(a) - luma(b));
  const hair = hairs.length >= 3 ? hairs[hairs.length >> 2] : null;
  // The skin's own colour: people's skin lies along a ramp from light to dark, so most of a stronger
  // tint is the photo's light. Hair, eyes and lips are freed from that light the same way.
  const lin = (c) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace), lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const seen = lin(skin), want = lum(seen) * 0.72; let lo = 0, hi = 1; for (let k = 0; k < 20; k++) { const t = (lo + hi) / 2; if (lum(skinColor(t)) > want) lo = t; else hi = t; }
  const ramp = skinColor(lo), own = new THREE.Color(...['r', 'g', 'b'].map((k) => Math.pow(ramp[k], 0.7) * Math.pow(seen[k] * want / lum(seen), 0.3))); own.multiplyScalar(want / lum(own));
  const cast = ['r', 'g', 'b'].map((k) => own[k] / want / (seen[k] / lum(seen))), free = (c, dim = 1) => { const q = lin(c); return new THREE.Color(...['r', 'g', 'b'].map((k, i) => Math.min(1, q[k] * cast[i] * dim))); };
  // eyes: a ring between pupil and rim, below the lid's shadow
  const ring = []; for (const [c, a, b] of IRIS) { const [x, y] = at(c), R = Math.hypot(at(a)[0] - at(b)[0], at(a)[1] - at(b)[1]) / 2; if (R < 3) continue; for (const t of [0.2, 0.6, 2.54, 2.94]) { const q = patch(x + Math.cos(t) * R * 0.68, y + Math.sin(t) * R * 0.68, R * 0.1); if (q) ring.push(q); } }
  let eyes = null;
  if (ring.length) {
    const q = free([0, 1, 2].map((k) => median(ring.map((q) => q[k])))), l = q.getHSL({}, THREE.SRGBColorSpace), h = l.h * 360;
    eyes = l.l < 0.16 ? 'brown' : l.s < 0.07 ? (l.l > 0.45 ? 'grey' : 'brown') : h > 170 && h < 270 && l.s > 0.14 ? (l.l > 0.5 ? 'lightblue' : 'blue') : h > 75 && h <= 170 && l.s > 0.12 ? 'green' : l.l > 0.38 ? 'brownlight' : 'brown';
  }
  // lips, and how dark brows and beard areas are next to the skin
  const mid = (list, r2 = r * 0.6) => { const q = list.map((i) => patch(...at(i), r2)).filter(Boolean); return q.length ? [0, 1, 2].map((k) => median(q.map((c) => c[k]))) : skin; };
  const rel = (list, r2) => lum(lin(mid(list, r2))) / lum(seen), dark = (v, a, b) => +Math.min(1, Math.max(0, (a - v) / (a - b))).toFixed(2);
  const beard = { moustache: dark(rel([165, 391, 167, 393]), 0.6, 0.12), chin: dark(rel([199, 200, 208, 428]), 0.55, 0.12), cheeks: dark(Math.max(rel([172, 136, 192]), rel([397, 365, 416])), 0.5, 0.1) };
  beard.cheeks = Math.min(beard.cheeks, Math.max(beard.moustache, beard.chin)); // darker cheeks alone are shade
  if (Math.min(beard.moustache, beard.cheeks) > 0.6) for (const k of Object.keys(beard)) beard[k] = Math.max(beard.moustache, beard.cheeks, beard.chin); // a full beard is one piece
  const brows = +(0.95 + 0.75 * dark(rel([105, 334, 66, 296], r * 0.35), 0.55, 0.1)).toFixed(2);
  const css = (c) => '#' + c.getHexString();
  return { skin: css(own), hair: hair && css(free(hair, 0.55)), eyes, lips: css(free(mid([84, 314, 181, 405, 37, 267], r * 0.35), 0.8)), brows, beard }; // hair is mostly highlights in a photo
}
