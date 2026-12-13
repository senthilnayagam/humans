// Skin, eye and hair materials. Detail is painted procedurally in *bind space*
// (the rest-pose position before skinning), so it sticks to the body as it moves
// and no UVs are needed.
import * as THREE from 'three';
import { SKIN_RAMP, clamp } from '../body/params.js';

// fixed-seed noise so every load (and every render) draws the same texture
let _rs = 12345; const _rnd = () => ((_rs = (_rs * 1664525 + 1013904223) >>> 0) / 4294967296);

export const NOISE_GLSL = /* glsl */`
vec3 hash33(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p,p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx)*2.-1.; }
float vnoise(vec3 p){
  vec3 i=floor(p), f=fract(p); vec3 u=f*f*(3.-2.*f);
  return mix(mix(mix(dot(hash33(i),f),dot(hash33(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),
                 mix(dot(hash33(i+vec3(0,1,0)),f-vec3(0,1,0)),dot(hash33(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
             mix(mix(dot(hash33(i+vec3(0,0,1)),f-vec3(0,0,1)),dot(hash33(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),
                 mix(dot(hash33(i+vec3(0,1,1)),f-vec3(0,1,1)),dot(hash33(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z);
}
float fbm(vec3 p){ float a=.5, s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.03; a*=.5; } return s; }
// perturb normal from a scalar height using screen derivatives
vec3 bumpN(vec3 pos, vec3 n, float h, float scale){
  vec3 dpx=dFdx(pos), dpy=dFdy(pos);
  float dhx=dFdx(h), dhy=dFdy(h);
  vec3 r1=cross(dpy,n), r2=cross(n,dpx);
  float det=dot(dpx,r1);
  vec3 g=sign(det)*(dhx*r1+dhy*r2)*scale;
  return normalize(abs(det)*n - g);
}
`;

export function skinColor(t) {
  t = clamp(t, 0, 1) * (SKIN_RAMP.length - 1);
  const i = Math.min(SKIN_RAMP.length - 2, Math.floor(t));
  return new THREE.Color(SKIN_RAMP[i]).lerp(new THREE.Color(SKIN_RAMP[i + 1]), t - i);
}

// P: resolved params (for facial landmark positions in bind space)
export function makeSkinMaterial(P, tone, opts = {}) {
  const base = skinColor(tone);
  const m = new THREE.MeshPhysicalMaterial({
    color: base, roughness: 0.52, metalness: 0,
    sheen: 0.35, sheenRoughness: 0.45, sheenColor: new THREE.Color(0.55, 0.22, 0.16),
    clearcoat: 0.08, clearcoatRoughness: 0.5,
  });
  const h = P.headH, cy = P.chinY;
  const U = {
    uLip: { value: new THREE.Vector4(0, cy + 0.186 * h, 0.40 * h, h) },
    uEye: { value: new THREE.Vector4(0.105 * h, cy + 0.505 * h, 0.335 * h, h) },
    uLipTint: { value: new THREE.Color().copy(base).multiplyScalar(0.72).lerp(new THREE.Color(0.45, 0.12, 0.12), 0.35) },
    uBrow: { value: new THREE.Color(opts.browColor || '#120c08') },
    uBrowAmt: { value: opts.brows ?? 1 },
    uFlush: { value: new THREE.Color(0.75, 0.25, 0.2) },
    uScale: { value: 1 / P.H * 1.7 },
  };
  // uniforms live in the onBeforeCompile closure (not userData, which GLTFExporter writes as extras)
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind; varying vec3 vBindN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position; vBindN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vBind; varying vec3 vBindN;
uniform vec4 uLip, uEye; uniform vec3 uLipTint, uBrow, uFlush; uniform float uBrowAmt, uScale;
${NOISE_GLSL}
float ellipse(vec3 p, vec3 c, vec3 r){ return length((p-c)/r); }
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 p = vBind; float h = uLip.w;
  vec3 ap = vec3(abs(p.x), p.y, p.z);
  // mottling + subtle redness
  float mott = fbm(p*uScale*18.0);
  diffuseColor.rgb *= 1.0 + mott*0.06;
  // lips
  float lip = 1.0 - smoothstep(0.75, 1.05, ellipse(p, uLip.xyz, vec3(0.095*h, 0.05*h, 0.06*h)));
  lip *= smoothstep(uLip.z - 0.04*h, uLip.z + 0.01*h, p.z);
  diffuseColor.rgb = mix(diffuseColor.rgb, uLipTint, lip*0.85);
  // brows: band above each eye with hair-stroke noise
  vec3 bc = vec3(uEye.x*1.02, uEye.y + 0.085*h, uEye.z + 0.04*h);
  vec3 q = ap - bc;
  float arch = q.y - 0.03*h*(1.0 - pow(q.x/(0.075*h),2.0));
  float band = (1.0 - smoothstep(0.006*h, 0.013*h, abs(arch + 0.006*h))) * (1.0 - smoothstep(0.06*h, 0.085*h, abs(q.x + 0.008*h)));
  band *= step(0.0, p.z - uEye.z);
  float strokes = 0.6 + 0.4*vnoise(vec3(q.x*900.0/h*0.02, q.y*120.0/h*0.02, 0.0)*vec3(40.0,4.0,1.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, uBrow, clamp(band*strokes*uBrowAmt, 0.0, 1.0)*0.9);
  // eye area shading (sockets / lash line)
  float lash = 1.0 - smoothstep(0.85, 1.25, ellipse(ap, vec3(uEye.x, uEye.y + 0.004*h, uEye.z + 0.045*h), vec3(0.062*h, 0.024*h, 0.04*h)));
  diffuseColor.rgb *= 1.0 - lash*0.22;
  // flush: cheeks, nose tip, ears, knees, elbows, knuckles
  float fl = 0.0;
  fl += (1.0 - smoothstep(0.0, 1.0, ellipse(ap, vec3(0.16*h, uLip.y + 0.13*h, uLip.z - 0.08*h), vec3(0.07*h, 0.06*h, 0.08*h))))*0.5;
  fl += (1.0 - smoothstep(0.0, 1.0, ellipse(p, vec3(0.0, uLip.y + 0.14*h, uLip.z + 0.07*h), vec3(0.04*h)))) * 0.6;
  fl += (1.0 - smoothstep(0.0, 1.0, ellipse(ap, vec3(0.325*h, uEye.y - 0.05*h, uEye.z - 0.36*h), vec3(0.05*h, 0.13*h, 0.08*h)))) * 0.5;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*uFlush*1.6, clamp(fl,0.0,1.0)*0.18);
}
`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float hp = fbm(vBind*uScale*420.0)*0.5 + vnoise(vBind*uScale*1400.0)*0.25;
  normal = bumpN(-vViewPosition, normal, hp, 0.00025);
}
`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor *= 0.92 + 0.16*vnoise(vBind*uScale*60.0);
`);
  };
  m.customProgramCacheKey = () => 'skin1';
  return m;
}

export function makeEyeMaterial(irisHex = '#3b2416') {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#efe9e2'; g.fillRect(0, 0, 256, 256);
  // equirect sphere map: iris around +Z which maps to u=0.25 in three's SphereGeometry
  // (we rotate the mesh instead and draw iris at the texture centre)
  const cx = 128, cy = 128;
  const grad = g.createRadialGradient(cx, cy, 4, cx, cy, 30);
  const iris = new THREE.Color(irisHex);
  grad.addColorStop(0, '#050302');
  grad.addColorStop(0.28, '#050302');
  grad.addColorStop(0.32, '#' + iris.clone().multiplyScalar(1.3).getHexString());
  grad.addColorStop(0.85, '#' + iris.getHexString());
  grad.addColorStop(1, '#' + iris.clone().multiplyScalar(0.4).getHexString());
  g.fillStyle = grad; g.beginPath(); g.ellipse(cx, cy, 30, 60, 0, 0, Math.PI * 2); g.fill();
  for (let i = 0; i < 70; i++) { // iris fibres
    const a = _rnd() * Math.PI * 2;
    g.strokeStyle = `rgba(255,220,180,${0.05 + _rnd() * 0.08})`;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * 9, cy + Math.sin(a) * 18); g.lineTo(cx + Math.cos(a) * 28, cy + Math.sin(a) * 56); g.stroke();
  }
  g.strokeStyle = 'rgba(180,60,50,0.15)';
  for (let i = 0; i < 25; i++) { g.beginPath(); const y = _rnd() * 256; g.moveTo(0, y); g.bezierCurveTo(30, y + 10, 50, y - 5, 80, y + _rnd() * 10); g.stroke(); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.03 });
}
