// Skin and eye textures for the GNM body. GNM comes without textures, so both are painted here:
// skin from the tone and public/gnm/skin_masks.png (R lips, G brows and lash line, B redness).
import * as THREE from 'three';
import { skinColor } from './skin.js';
import { skinSurface } from './mhskin.js';

const byte = (x) => Math.round(Math.pow(Math.min(1, Math.max(0, x)), 1 / 2.2) * 255); // linear -> sRGB
let maskP = null;
// only the part of the masks that is not empty (the face; the body has none)
function masks() {
  return maskP || (maskP = new Promise((res, rej) => {
    const im = new Image(); im.onerror = () => { maskP = null; rej(new Error('GNM skin masks did not load')); };
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0);
      const d = g.getImageData(0, 0, im.width, im.height).data; let x1 = 0, y1 = 0;
      for (let y = 0, i = 0; y < im.height; y++) for (let x = 0; x < im.width; x++, i += 4) if (d[i] | d[i + 1] | d[i + 2]) { if (x > x1) x1 = x; y1 = y; }
      const w = x1 + 1, h = y1 + 1;
      res({ size: im.width, w, h, d: g.getImageData(0, 0, w, h).data });
    };
    im.src = import.meta.env.BASE_URL + 'gnm/skin_masks.png';
  }));
}

export async function makeGNMSkinMaterial(u) {
  const { size, w, h, d } = await masks();
  const base = skinColor(u.skin ?? 0.5), light = base.g; // lighter skin shows more redness
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); g.fillStyle = `rgb(${byte(base.r)},${byte(base.g)},${byte(base.b)})`; g.fillRect(0, 0, size, size);
  const lip = base.clone().lerp(new THREE.Color('#8a3236'), (u.sex ?? 0.5) < 0.5 ? 0.55 : 0.32).multiplyScalar(0.9);
  const red = base.clone().multiply(new THREE.Color(1.04, 0.72, 0.68));
  const brow = new THREE.Color(u.hairColor || '#1b1410').multiplyScalar(0.6);
  const img = g.createImageData(w, h), o = img.data, flush = 0.35 + 0.4 * light;
  const browK = (u.sex ?? 0.5) < 0.5 ? 0.8 : 1;
  for (let i = 0; i < w * h * 4; i += 4) {
    const L = d[i] / 255 * 0.85, B = d[i + 1] / 255 * browK, R = d[i + 2] / 255 * flush;
    for (const [k, ch] of [[0, 'r'], [1, 'g'], [2, 'b']]) {
      let v = base[ch]; v += (red[ch] - v) * R; v += (lip[ch] - v) * L; v += (brow[ch] - v) * B; o[i + k] = byte(v);
    }
    o[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return skinSurface(tex);
}

const EYES = { brown: ['#4a2a14', '#7a4a22'], blue: ['#2f5674', '#7fa6bd'], green: ['#42583a', '#8d9a5f'], grey: ['#4d5960', '#96a3a8'], hazel: ['#54401f', '#93793f'] };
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
