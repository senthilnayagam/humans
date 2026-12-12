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
  paint(tex, c, u);
  // dispose the texture with the material
  const dispose = m.dispose.bind(m); m.dispose = () => { tex.dispose(); dispose(); };
  return m;
}

let eyeTex = null;
export function makeMHEyeMaterial() {
  if (!eyeTex) { eyeTex = new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'mh/eye_brown.jpg'); eyeTex.colorSpace = THREE.SRGBColorSpace; }
  return new THREE.MeshPhysicalMaterial({ map: eyeTex, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 });
}
