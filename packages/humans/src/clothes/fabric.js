// Procedural fabric textures + a triplanar (bind-space) cloth material.
import * as THREE from 'three';
import { NOISE_GLSL } from '../materials/skin.js';

const cache = {};
function canvasTex(key, draw, size = 512) {
  if (cache[key]) return cache[key];
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  return (cache[key] = t);
}
const rnd = (() => { let s = 1234567; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

// Grayscale "height" textures; brightness also modulates albedo.
export const FABRIC = {
  denim: () => canvasTex('denim', (g, n) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
    for (let y = -n; y < n * 2; y += 4) { // 2/1 twill diagonals
      g.strokeStyle = `rgba(255,255,255,${0.22 + rnd() * 0.12})`; g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, y); g.lineTo(n, y - n * 0.6); g.stroke();
    }
    for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? 0 : 255},${rnd() < 0.5 ? 0 : 255},${rnd() < 0.5 ? 0 : 255},0.06)`; g.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 6, 1); }
    for (let i = 0; i < 60; i++) { g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(0, rnd() * n, n, 1 + rnd() * 3); } // slub
  }),
  jersey: () => canvasTex('jersey', (g, n) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
    for (let x = 0; x < n; x += 4) for (let y = 0; y < n; y += 5) { // knit V loops
      g.fillStyle = `rgba(255,255,255,${0.18 + rnd() * 0.08})`;
      g.beginPath(); g.ellipse(x + 1, y + 2.5, 1.2, 2.3, 0.35, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(x + 3, y + 2.5, 1.2, 2.3, -0.35, 0, Math.PI * 2); g.fill();
    }
  }),
  fleece: () => canvasTex('fleece', (g, n) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 30000; i++) { const v = rnd() * 255 | 0; g.fillStyle = `rgba(${v},${v},${v},0.08)`; g.beginPath(); g.arc(rnd() * n, rnd() * n, 1 + rnd() * 2, 0, 7); g.fill(); }
    for (let x = 0; x < n; x += 6) { g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x, 0, 2, n); } // rib
  }),
  canvas: () => canvasTex('canvas', (g, n) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
    for (let x = 0; x < n; x += 3) { g.fillStyle = `rgba(255,255,255,${0.1 + rnd() * 0.1})`; g.fillRect(x, 0, 1.5, n); }
    for (let y = 0; y < n; y += 3) { g.fillStyle = `rgba(0,0,0,${0.08 + rnd() * 0.1})`; g.fillRect(0, y, n, 1.5); }
  }),
  hair: () => canvasTex('hair', (g, n) => {
    g.fillStyle = '#707070'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * n, v = 60 + rnd() * 195 | 0;
      g.strokeStyle = `rgba(${v},${v},${v},0.35)`; g.lineWidth = 0.6 + rnd();
      g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + rnd() * 8 - 4, n * 0.33, x + rnd() * 8 - 4, n * 0.66, x + rnd() * 6 - 3, n); g.stroke();
    }
  }),
  leather: () => canvasTex('leather', (g, n) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 9000; i++) { const v = rnd() * 255 | 0; g.fillStyle = `rgba(${v},${v},${v},0.07)`; g.beginPath(); g.arc(rnd() * n, rnd() * n, 2 + rnd() * 4, 0, 7); g.fill(); }
  }),
};

// opts: { color, kind, scale, rough, sheen, stripe:{color, freq, axis}, bumpScale, uvMode }
export function makeFabricMaterial(opts) {
  if (opts.portable || typeof document === 'undefined') return new THREE.MeshStandardMaterial({color: opts.color, side: THREE.DoubleSide, roughness: opts.rough ?? 0.85});
  const tex = opts.texture ? opts.texture(opts.kind) : FABRIC[opts.kind || 'jersey']();
  const m = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(opts.color || '#888'), roughness: opts.rough ?? 0.85, metalness: 0,
    sheen: opts.sheen ?? 0.6, sheenRoughness: 0.6, sheenColor: new THREE.Color(opts.color || '#888').lerp(new THREE.Color(1, 1, 1), 0.5),
    side: THREE.DoubleSide,
  });
  const U = {
    tFab: { value: tex }, uScale: { value: opts.scale ?? 14 }, uBump: { value: opts.bumpScale ?? 0.6 },
    uStripe: { value: new THREE.Color(opts.stripe?.color || '#ffffff') }, uStripeF: { value: opts.stripe?.freq ?? 0 },
    uFade: { value: opts.fade ?? 0 }, uUV: { value: opts.uvMode ? 1 : 0 },
  };
  // uniforms live in the onBeforeCompile closure (not userData, which GLTFExporter writes as extras)
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind; varying vec3 vBindN; varying vec2 vUv2;\nattribute vec2 clothUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position; vBindN = normal; vUv2 = clothUv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vBind; varying vec3 vBindN; varying vec2 vUv2;
uniform sampler2D tFab; uniform float uScale, uBump, uStripeF, uFade, uUV; uniform vec3 uStripe;
${NOISE_GLSL}
float fab(){
  if (uUV > 0.5) return texture2D(tFab, vUv2*uScale*0.1).r;
  vec3 n = abs(normalize(vBindN)); n = pow(n, vec3(4.0)); n /= (n.x+n.y+n.z);
  vec3 p = vBind*uScale;
  return texture2D(tFab, p.zy).r*n.x + texture2D(tFab, p.xz).r*n.y + texture2D(tFab, p.xy).r*n.z;
}
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float fh = fab();
diffuseColor.rgb *= 0.78 + 0.45*fh;
if (uStripeF > 0.0) { float s = step(0.5, fract(vBind.y*uStripeF)); diffuseColor.rgb = mix(diffuseColor.rgb, uStripe*(0.78+0.45*fh), s); }
if (uFade > 0.0) { float w = fbm(vBind*6.0); diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*1.6+0.06, clamp(w*uFade*2.0+uFade*0.3,0.0,0.7)); }
`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = bumpN(-vViewPosition, normal, fh, 0.0035*uBump);
`);
  };
  m.customProgramCacheKey = () => 'fabric1';
  return m;
}
