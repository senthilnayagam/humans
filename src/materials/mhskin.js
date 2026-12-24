// Skin and eye materials for the MakeHuman body (UV-mapped). The skin texture is painted at
// runtime from the tone and public/mh/skin_masks.png (R lips, G brows, B nails),
// so one 20 kB mask serves every skin tone and hair colour.
import * as THREE from 'three';
import { skinColor, NOISE_GLSL } from './skin.js';

const MASK_SIZE = 1024; // public/mh/skin_masks.png
let maskImg = null;
function loadMask() {
  if (!maskImg) maskImg = new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = import.meta.env.BASE_URL + 'mh/skin_masks.png'; });
  return maskImg;
}
let maskData = null;
async function masks() {
  if (maskData) return maskData;
  const im = await loadMask();
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  const g = c.getContext('2d'); g.drawImage(im, 0, 0);
  maskData = { w: im.width, h: im.height, d: g.getImageData(0, 0, im.width, im.height).data };
  return maskData;
}

function paint(tex, c, u) {
  masks().then(({ w, h, d }) => {
    const base = skinColor(u.skin ?? 0.5);
    const lip = base.clone().lerp(new THREE.Color('#7a2e30'), 0.5).multiplyScalar(0.85);
    const nail = base.clone().lerp(new THREE.Color('#f3d9cf'), 0.55);
    const brow = new THREE.Color(u.hairColor || '#1b1410').multiplyScalar(0.6);
    const g = c.getContext('2d'); const img = g.createImageData(w, h); const o = img.data;
    const s = (x) => Math.round(Math.pow(x, 1 / 2.2) * 255); // linear -> sRGB bytes
    const browK = u.age < 12 ? 0.75 : 0.97;
    for (let i = 0; i < w * h; i++) {
      const L = d[i * 4] / 255, B = Math.min(1, d[i * 4 + 1] / 255 * 1.6) * browK, N = d[i * 4 + 2] / 255;
      let r = base.r, gg = base.g, b = base.b;
      r += (lip.r - r) * L; gg += (lip.g - gg) * L; b += (lip.b - b) * L;
      r += (nail.r - r) * N; gg += (nail.g - gg) * N; b += (nail.b - b) * N;
      r += (brow.r - r) * B; gg += (brow.g - gg) * B; b += (brow.b - b) * B;
      o[i * 4] = s(r); o[i * 4 + 1] = s(gg); o[i * 4 + 2] = s(b); o[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    tex.needsUpdate = true;
  });
}

export function makeMHSkinMaterial(u) {
  // plain skin tone until the masks are painted in
  const c = document.createElement('canvas'); c.width = c.height = MASK_SIZE; // the mask's size, so the GPU texture never has to grow
  const g = c.getContext('2d'); g.fillStyle = '#' + skinColor(u.skin ?? 0.5).getHexString(); g.fillRect(0, 0, MASK_SIZE, MASK_SIZE);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const m = skinSurface(tex);
  if (u.realSkin !== false && u._hasSkins) paintSkinTexture(tex, c, u); else paint(tex, c, u);
  return m;
}

// the skin surface around a colour texture (also used by the GNM body); owns the texture
export function skinSurface(tex) {
  const m = new THREE.MeshPhysicalMaterial({
    map: tex, roughness: 0.55, metalness: 0,
    sheen: 0.3, sheenRoughness: 0.5, sheenColor: new THREE.Color(0.55, 0.22, 0.16),
    clearcoat: 0.06, clearcoatRoughness: 0.55,
  });
  // fine pore/blotch bump from bind-space noise (sticks to the skin as it moves)
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBindPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBindPos = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vBindPos;\n' + NOISE_GLSL)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float hgt = fbm(vBindPos * 900.0) * 0.5 + vnoise(vBindPos * 60.0) * 0.5;
          normal = bumpN(-vViewPosition, normal, hgt, 0.00025); }`);
  };
  m.customProgramCacheKey = () => 'mhskin1';
  // dispose the texture with the material
  const dispose = m.dispose.bind(m); m.dispose = () => { tex.dispose(); dispose(); };
  return m;
}

let eyeTex = null;
export function makeMHEyeMaterial(color) {
  if (color && color !== 'brown-legacy') return new THREE.MeshPhysicalMaterial({ map: tex('eye-' + color + '.jpg'), roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 });
  if (!eyeTex) { eyeTex = new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'mh/eye_brown.jpg'); eyeTex.colorSpace = THREE.SRGBColorSpace; }
  return new THREE.MeshPhysicalMaterial({ map: eyeTex, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 });
}

// ---------------------------------------------------------------- proxy materials (hair, brows, lashes, teeth, tongue)
const texCache = new Map();
function tex(file, srgb = true) {
  if (!texCache.has(file)) {
    const t = new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'mh/assets/' + file);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    texCache.set(file, t);
  }
  return texCache.get(file);
}
export function makeProxyMaterial(cat, entry, opts = {}) {
  const map = entry.tex ? tex(entry.tex) : null;
  if (cat === 'hair') {
    // grey strand texture tinted by the hair colour; alpha-tested (no sorting problems), both sides
    const c = new THREE.Color(opts.color || '#1b1410');
    return new THREE.MeshStandardMaterial({ map, color: c.clone().multiplyScalar(1.6), roughness: 0.55, metalness: 0, alphaTest: 0.42, side: THREE.DoubleSide, alphaToCoverage: true });
  }
  if (cat === 'eyebrows' || cat === 'eyelashes') {
    const c = new THREE.Color(opts.color || '#1b1410');
    if (cat === 'eyebrows' && (opts.age ?? 30) < 12) c.lerp(new THREE.Color('#6a5040'), 0.3);
    return new THREE.MeshStandardMaterial({ map, color: c.multiplyScalar(cat === 'eyelashes' ? 1 : 1.3), roughness: 0.8, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  if (cat === 'clothes') {
    const alpha = entry.tex && entry.tex.endsWith('.webp');
    const z = entry.zdepth ?? 50;
    return new THREE.MeshStandardMaterial({ map, color: new THREE.Color(opts.tint || '#ffffff'), roughness: 0.85, metalness: 0, side: THREE.DoubleSide,
      alphaTest: alpha ? 0.5 : 0, polygonOffset: true, polygonOffsetFactor: -Math.max(0, z - 30) / 10, polygonOffsetUnits: -Math.max(0, z - 30) / 5 });
  }
  if (cat === 'teeth') return new THREE.MeshPhysicalMaterial({ map, roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.3 });
  return new THREE.MeshPhysicalMaterial({ map, roughness: 0.5, sheen: 0.4, sheenColor: new THREE.Color(0.6, 0.2, 0.2) });
}

// Give a garment a colour of its own: its texture keeps only its light and dark (weave, folds; a bold print is softened), around
// the colour asked for. A tint multiplies, so it can't lighten or recolour dark cloth; this can.
export async function dyeClothes(mesh, hex) {
  const map = mesh.material.map; if (!map || !/^#[0-9a-f]{6}$/i.test(hex)) return;
  for (let t = 0; !(map.image?.complete && map.image.naturalWidth); t += 20) { if (t > 20000) throw new Error('a clothing texture did not load'); await new Promise((r) => setTimeout(r, 20)); }
  const w = Math.min(1024, map.image.naturalWidth), h = Math.round(w * map.image.naturalHeight / map.image.naturalWidth), c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(map.image, 0, 0, w, h); const im = g.getImageData(0, 0, w, h), d = im.data, lum = (i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2] + 4;
  // the average over the parts of the picture the garment uses
  const uv = mesh.geometry.attributes.uv; let sum = 0, sq = 0; for (let i = 0; i < uv.count; i++) { const x = Math.min(w - 1, Math.max(0, uv.getX(i) * w | 0)), y = Math.min(h - 1, Math.max(0, (map.flipY ? 1 - uv.getY(i) : uv.getY(i)) * h | 0)); const l = lum((y * w + x) * 4); sum += l; sq += l * l; }
  const mean = sum / uv.count, even = Math.min(0.75, 0.13 * mean / (Math.sqrt(Math.max(0, sq / uv.count - mean * mean)) + 1e-6)), q = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
  for (let i = 0; i < d.length; i += 4) { const k = Math.min(1.7, 1 + even * (lum(i) / mean - 1)); for (let j = 0; j < 3; j++) d[i + j] = q[j] * k; }
  g.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.flipY = map.flipY; t.wrapS = map.wrapS; t.wrapT = map.wrapT; t.anisotropy = 4;
  mesh.material.map = t; mesh.userData.dyed = true;
}

// ---------------------------------------------------------------- skin textures (MakeHuman CC0 skins)
// Blends the age band(s) x ethnic mix of one sex into a canvas texture.
const imgCache = new Map();
function img(file) {
  if (!imgCache.has(file)) imgCache.set(file, new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = import.meta.env.BASE_URL + 'mh/assets/' + file; }));
  return imgCache.get(file);
}
export function skinLayers(u) {
  const race = u.race || { caucasian: 0.55, african: 0.3, asian: 0.15 };
  const t = (race.caucasian || 0) + (race.african || 0) + (race.asian || 0) || 1;
  const a = u.age ?? 30;
  const bands = a <= 28 ? [['young', 1]] : a <= 40 ? [['young', (40 - a) / 12], ['middleage', (a - 28) / 12]] : a <= 50 ? [['middleage', 1]] : a <= 62 ? [['middleage', (62 - a) / 12], ['old', (a - 50) / 12]] : [['old', 1]];
  const sex = (u.sex ?? 0.5) >= 0.5 ? 'male' : 'female';
  const out = [];
  for (const [b, bw] of bands) for (const r of ['caucasian', 'african', 'asian']) { const w = bw * (race[r] || 0) / t; if (w > 0.02) out.push([`skin-${b}_${r}_${sex}.jpg`, w]); }
  return out;
}
export function paintSkinTexture(texture, canvas, u) {
  const layers = skinLayers(u);
  Promise.all(layers.map(([f]) => img(f))).then((ims) => {
    const g = canvas.getContext('2d');
    let acc = 0;
    ims.forEach((im, i) => { if (!im) return; const w = layers[i][1]; acc += w; g.globalAlpha = w / acc; g.drawImage(im, 0, 0, canvas.width, canvas.height); });
    g.globalAlpha = 1;
    // the skin slider darkens or lightens the blend (0.5 leaves it as painted)
    const k = u.skin ?? 0.5;
    if (Math.abs(k - 0.5) > 0.02) {
      g.globalCompositeOperation = k > 0.5 ? 'multiply' : 'screen';
      const v = Math.round(255 * (1 - Math.abs(k - 0.5) * 0.9));
      g.fillStyle = k > 0.5 ? `rgb(${v},${Math.round(v * 0.96)},${Math.round(v * 0.92)})` : `rgb(${255 - v},${255 - v},${255 - v})`;
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.globalCompositeOperation = 'source-over';
    }
    texture.needsUpdate = true;
  });
}
