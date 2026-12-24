// Runs in the page (tools/gnm/landmarks.mjs, tests): a picture of a GNM head from a known camera.
import * as THREE from 'three';
import { buildGNMBody } from '../../src/body/gnmbody.js';
import { ARKIT } from '../../src/face/arkit.js';

let R = null;
export async function renderFace({ size = 640, yaw = 0, pitch = 0, fov = 30, dist = 0.75, shapes = {}, background = '#8d9aa3', keep = false, light = 0, ...u }) {
  if (!R) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }), scene = new THREE.Scene();
    const key = new THREE.DirectionalLight('#fff4e6', 2.2), fill = new THREE.DirectionalLight('#dfe8ff', 0.9); key.position.set(0.6, 1, 1.4); fill.position.set(-1, 0.3, 1);
    scene.add(key, fill, new THREE.HemisphereLight('#ffffff', '#8a8078', 1.3)); R = { renderer, scene };
  }
  const { renderer, scene } = R; renderer.setSize(size, size, false); scene.background = new THREE.Color(background);
  R.scene.children[0].position.set(0.6 * Math.cos(light) + 0.9 * Math.sin(light), 1, 1.4 * Math.cos(light)); // turn the key light
  const seed = u.seed ?? 1, { body } = await buildGNMBody({ age: 30, height: 1.7, fat: 0.4, muscle: 0.4, breast: 0.5, hips: 0.5, shoulders: 0.5, belly: 0.25, skin: 0.4, hairColor: '#2a1c12', ...u, gnm: { seed, variety: 1, ...(u.gnm || {}) } });
  if (u.hair) await (await import('../../src/body/mhbody.js')).setMHHair(body, u.hair, u.hairColor || '#2a1c12', u.hairline);
  if (u.hair) for (let k = 0; k < 200; k++) { let late = false; body.mesh.traverse((o) => { for (const m of [o.material].flat()) for (const t of [m?.map, m?.alphaMap, m?.normalMap]) if (t && !(t.image && (t.image.complete ?? true) && (t.image.naturalWidth ?? 1))) late = true; }); if (!late) break; await new Promise((r) => setTimeout(r, 25)); }
  scene.add(body.mesh); body.mesh.updateMatrixWorld(true);
  body.mesh.traverse((o) => { if (o.morphTargetInfluences) for (const [k, v] of Object.entries(shapes)) o.morphTargetInfluences[ARKIT.indexOf(k)] = v; });
  const eye = body.eyeBones.L.getWorldPosition(new THREE.Vector3()).add(body.eyeBones.R.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5), c = eye.clone(); c.y -= 0.035;
  const cam = new THREE.PerspectiveCamera(fov, 1, 0.05, 10); cam.position.set(c.x + dist * Math.sin(yaw) * Math.cos(pitch), c.y + dist * Math.sin(pitch), c.z + dist * Math.cos(yaw) * Math.cos(pitch)); cam.lookAt(c); cam.updateMatrixWorld(true);
  renderer.render(scene, cam); await new Promise((r) => setTimeout(r, 0)); renderer.render(scene, cam);
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size; canvas.getContext('2d').drawImage(renderer.domElement, 0, 0);
  const P = body.weld.P, screen = new Float32Array(P.length), v = new THREE.Vector3();
  for (let i = 0; i < P.length; i += 3) { v.fromArray(P, i).applyMatrix4(cam.matrixWorldInverse); const z = -v.z; v.applyMatrix4(cam.projectionMatrix); screen[i] = (v.x + 1) / 2 * size; screen[i + 1] = (1 - v.y) / 2 * size; screen[i + 2] = z; }
  scene.remove(body.mesh); const skin = new Float32Array(P);
  if (!keep) body.mesh.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.(); });
  return { canvas, size, screen, skin, earDepth: dist + 0.06, view: cam.matrixWorldInverse.toArray(), focal: size / 2 / Math.tan(fov * Math.PI / 360), body: keep ? body : null };
}
