// Skin and eye textures for the GNM body. GNM comes without textures, so both are painted here:
// skin from the tone and public/gnm/skin_masks.png (R lips, G brows and lash line, B redness).
import * as THREE from 'three';
import { skinColor } from './skin.js';
import { skinSurface } from './mhskin.js';
import { browTexels, browAt, goodBrows } from '../face/browline.js';

const byte = (x) => Math.round(Math.pow(Math.min(1, Math.max(0, x)), 1 / 2.2) * 255); // linear -> sRGB
const maskP = {};
// only the part of the masks that is not empty (the face; the body has none)
function masks(file) {
  return maskP[file] || (maskP[file] = new Promise((res, rej) => {
    const im = new Image(); im.onerror = () => { delete maskP[file]; rej(new Error(`GNM ${file} did not load`)); };
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0);
      const d = g.getImageData(0, 0, im.width, im.height).data; let x1 = 0, y1 = 0;
      for (let y = 0, i = 0; y < im.height; y++) for (let x = 0; x < im.width; x++, i += 4) if (d[i] | d[i + 1] | d[i + 2]) { if (x > x1) x1 = x; y1 = y; }
      const w = x1 + 1, h = y1 + 1;
      res({ size: im.width, w, h, d: g.getImageData(0, 0, w, h).data });
    };
    im.src = import.meta.env.BASE_URL + 'gnm/' + file;
  }));
}

// u.lipHex: exact lip colour; u.brows: 0..2, 1 = as painted; u.beard: { moustache, chin, cheeks } 0..1
// u.browShape: a person's own brows (src/face/browline.js); A: the GNM pack, needed for them
export async function makeGNMSkinMaterial(u, A) {
  const { size, w, h, d } = await masks('skin_masks.png'), bd = u.beard || {}, B = [bd.moustache, bd.chin, bd.cheeks].map((v) => Math.min(1, Math.max(0, +v || 0))), bm = B.some(Boolean) ? await masks('beard_masks.png') : null;
  const base = u.skinHex ? new THREE.Color(u.skinHex) : skinColor(u.skin ?? 0.5), light = base.g; // lighter skin shows more redness
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); g.fillStyle = `rgb(${byte(base.r)},${byte(base.g)},${byte(base.b)})`; g.fillRect(0, 0, size, size);
  const lip = u.lipHex ? new THREE.Color(u.lipHex) : base.clone().lerp(new THREE.Color('#8a3236'), (u.sex ?? 0.5) < 0.5 ? 0.55 : 0.32).multiplyScalar(0.9);
  const red = base.clone().multiply(new THREE.Color(1.04, 0.72, 0.68));
  const brow = new THREE.Color(u.hairColor || '#1b1410').multiplyScalar(0.6);
  const own = A && goodBrows(u.browShape), top = own ? browTexels(A, size) : null;
  const W = Math.max(w, bm?.w || 0, top?.w || 0), H = Math.max(h, bm?.h || 0, top?.h || 0), browIn = own ? new Float32Array(W * H).fill(-1) : null;
  if (top) for (let q = 0; q < top.at.length; q += 4) { const [tx, ty, x, y] = top.at.subarray(q, q + 4), k = ty * W + tx; if (y > 1611) browIn[k] = browAt(own, x, y); }
  const img = g.createImageData(W, H), o = img.data, flush = 0.35 + 0.4 * light;
  const browK = ((u.sex ?? 0.5) < 0.5 ? 0.8 : 1) * (u.brows ?? 1), wide = 1 / Math.max(1, u.brows ?? 1); // stronger brows also fill out at the edges
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) {
    const j = x < w && y < h ? (y * w + x) * 4 : -1, k = bm && x < bm.w && y < bm.h ? (y * bm.w + x) * 4 : -1;
    const L = j < 0 ? 0 : d[j] / 255 * (u.lipHex ? 0.95 : 0.85), mine = browIn ? browIn[i >> 2] : -1, G = mine >= 0 ? mine : j < 0 ? 0 : Math.min(1, Math.pow(d[j + 1] / 255, wide) * browK), R = j < 0 ? 0 : d[j + 2] / 255 * flush;
    // a light beard is mostly skin seen between hairs, a full one covers it
    let hair = 0; if (k >= 0) for (let q = 0; q < 3; q++) hair = Math.max(hair, Math.min(1, bm.d[k + q] / 255 * (1 + 1.7 * B[q])) * Math.min(0.97, B[q] * 1.1));
    for (const [q, ch] of [[0, 'r'], [1, 'g'], [2, 'b']]) {
      let v = base[ch]; v += (red[ch] - v) * R; v += (lip[ch] - v) * L; v += (brow[ch] - v) * hair; v += (brow[ch] - v) * G; o[i + q] = byte(v);
    }
    o[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return skinSurface(tex);
}

const EYES = { brown: ['#4a2a14', '#7a4a22'], blue: ['#2f5674', '#7fa6bd'], green: ['#42583a', '#8d9a5f'], grey: ['#4d5960', '#96a3a8'], hazel: ['#54401f', '#93793f'],
  brownlight: ['#6b4522', '#a3743c'], deepblue: ['#1d3f66', '#4f86b5'], bluegreen: ['#2c5a5c', '#7aa9a0'], lightblue: ['#5b86a3', '#aecbdb'] };
// front view of the eyeball: the texture spans its diameter; `iris` = iris radius / eye radius
export function makeGNMEyeMaterial(color, iris) {
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), m = S / 2, r = iris * m, [dark, light] = EYES[color] || EYES.brown;
  const white = g.createRadialGradient(m, m, r, m, m, m); white.addColorStop(0, '#ece7e0'); white.addColorStop(0.5, '#e6dcd3'); white.addColorStop(1, '#cfa99c');
  g.fillStyle = white; g.fillRect(0, 0, S, S);
  const ring = g.createRadialGradient(m, m, 0, m, m, r * 1.06); ring.addColorStop(0, light); ring.addColorStop(0.55, light); ring.addColorStop(0.86, dark); ring.addColorStop(0.94, '#15100d'); ring.addColorStop(1, 'rgba(21,16,13,0)');
  g.fillStyle = ring; g.beginPath(); g.arc(m, m, r * 1.06, 0, 7); g.fill();
  // iris fibres, always the same ones
  let s = 9; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.lineWidth = 1;
  for (let i = 0; i < 260; i++) { const a = rnd() * 6.2832, r0 = r * (0.36 + rnd() * 0.1), r1 = r * (0.6 + rnd() * 0.32); g.strokeStyle = rnd() < 0.5 ? 'rgba(0,0,0,.22)' : 'rgba(255,240,210,.16)'; g.beginPath(); g.moveTo(m + Math.cos(a) * r0, m + Math.sin(a) * r0); g.lineTo(m + Math.cos(a) * r1, m + Math.sin(a) * r1); g.stroke(); }
  g.fillStyle = '#070505'; g.beginPath(); g.arc(m, m, r * 0.38, 0, 7); g.fill();
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const mat = new THREE.MeshPhysicalMaterial({ map, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04 });
  const dispose = mat.dispose.bind(mat); mat.dispose = () => { map.dispose(); dispose(); };
  return mat;
}
