// Dev-only page (served by Vite) that converts Mixamo FBX clips into rest-relative,
// canonical-frame bone rotations (see src/rig/rig.js). Driven by tools/mocap/convert.mjs.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { canonicalName } from '../../src/rig/rig.js';
import { resolve } from '../../src/body/params.js';
import { buildSkeleton } from '../../src/body/skeleton.js';

const FPS = 30;

window.convertFBX = async (url, opts = {}) => {
  const obj = await new FBXLoader().loadAsync(url);
  const clip = obj.animations[0];
  // first skeleton only (skinned exports carry the bones twice)
  const map = {}, order = [];
  obj.traverse((o) => { if (!o.isBone) return; const c = canonicalName(o.name); if (c && !map[c]) { map[c] = o; order.push(o); } });
  const names = new Map(Object.entries(map).map(([k, b]) => [b, k]));
  obj.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const worldOf = (b) => { m.multiplyMatrices(rootInv, b.matrixWorld); m.decompose(p, q, s); return { p: p.clone(), q: q.clone() }; };
  const rest = new Map(order.map((b) => [b, worldOf(b)]));

  // alignment to the canonical A-pose (same rule as io/glb.js setupImported)
  const ref = buildSkeleton(resolve({ age: 30, sex: 0.5, height: 1.7, fat: 0.4, muscle: 0.4, breast: 0, hips: 0.5, shoulders: 0.5, belly: 0.3 }));
  const refDir = (a, b) => new THREE.Vector3(...ref.byName[b].pos).sub(new THREE.Vector3(...ref.byName[a].pos)).normalize();
  const align = new Map();
  const explicit = {};
  // spine, neck and head too: a clip's rest posture (Mixamo's T-pose leans the neck forward) is
  // taken out, so the clip's absolute posture lands on every rig
  Object.assign(explicit, { Spine: ['Spine', 'Spine1'], Spine1: ['Spine1', 'Spine2'], Spine2: ['Spine2', 'Neck'], Neck: ['Neck', 'Head'], Head: ['Head', 'HeadTop_End'] });
  for (const S of ['Left', 'Right']) Object.assign(explicit, { [S + 'Arm']: [S + 'Arm', S + 'ForeArm'], [S + 'ForeArm']: [S + 'ForeArm', S + 'Hand'], [S + 'UpLeg']: [S + 'UpLeg', S + 'Leg'], [S + 'Leg']: [S + 'Leg', S + 'Foot'] });
  for (const b of order) {
    let par = b.parent; while (par && !names.has(par)) par = par.parent;
    const pa = par ? align.get(par).clone() : new THREE.Quaternion();
    let a = pa;
    const e = explicit[names.get(b)];
    if (e && map[e[0]] && map[e[1]]) {
      const restDir = rest.get(map[e[1]]).p.clone().sub(rest.get(map[e[0]]).p).normalize();
      a = new THREE.Quaternion().setFromUnitVectors(restDir.applyQuaternion(pa), refDir(e[0], e[1])).multiply(pa);
    }
    align.set(b, a);
  }
  const hipsRest = rest.get(map.Hips).p, hipsY = hipsRest.y;
  const restArm = rest.get(map.LeftForeArm).p.clone().sub(rest.get(map.LeftArm).p).normalize();

  // sample
  const mixer = new THREE.AnimationMixer(obj);
  mixer.clipAction(clip).play();
  const frames = Math.max(1, Math.round(clip.duration * FPS));
  const canon = order.map((b) => names.get(b));
  const Q = new Int16Array(frames * order.length * 4), R = new Float32Array(frames * 3);
  const feet = { Left: [], Right: [] };
  const d = new THREE.Quaternion();
  for (let f = 0; f < frames; f++) {
    mixer.setTime(Math.min(f / FPS, clip.duration - 1e-4));
    obj.updateMatrixWorld(true);
    order.forEach((b, i) => {
      const w = worldOf(b);
      const r = rest.get(b);
      d.copy(w.q).multiply(r.q.clone().invert()).multiply(align.get(b).clone().invert());
      if (d.w < 0) { d.x = -d.x; d.y = -d.y; d.z = -d.z; d.w = -d.w; }
      const o = (f * order.length + i) * 4;
      Q[o] = Math.round(d.x * 32767); Q[o + 1] = Math.round(d.y * 32767); Q[o + 2] = Math.round(d.z * 32767); Q[o + 3] = Math.round(d.w * 32767);
      if (names.get(b) === 'Hips') { R[f * 3] = (w.p.x - hipsRest.x) / hipsY; R[f * 3 + 1] = (w.p.y - hipsRest.y) / hipsY; R[f * 3 + 2] = (w.p.z - hipsRest.z) / hipsY; }
    });
    for (const S of ['Left', 'Right']) feet[S].push(worldOf(map[S + 'Foot']).p.toArray());
  }
  // locomotion: stance-foot speed (in-place clips carry the travel in the feet) and phase origin
  let speed = 0, phase0 = 0, cycles = 1;
  if (opts.loco && frames > 4) {
    // only frames where a foot is really on the ground (runs have flight phases)
    const v = [];
    for (const S of ['Left', 'Right']) {
      const a = feet[S], ymin = Math.min(...a.map((p) => p[1]));
      for (let f = 0; f < frames; f++) {
        const p0 = a[(f - 1 + frames) % frames], p1 = a[(f + 1) % frames];
        if (a[f][1] < ymin + 0.02 * hipsY && p0[1] < ymin + 0.03 * hipsY && p1[1] < ymin + 0.03 * hipsY) v.push(-(p1[2] - p0[2]) * FPS / 2);
      }
    }
    v.sort((a, b) => a - b);
    speed = v[Math.floor(v.length / 2)] / hipsY;   // hips heights per second
    let best = -1e9; for (let f = 0; f < frames; f++) if (feet.Left[f][2] > best) { best = feet.Left[f][2]; phase0 = f / frames; }
    // gait cycles in the clip: left-foot-forward peaks (circular, lightly smoothed)
    const z = feet.Left.map((p) => p[2]), zs = z.map((_, f) => (z[(f - 1 + frames) % frames] + 2 * z[f] + z[(f + 1) % frames]) / 4);
    const lo = Math.min(...zs), hi = Math.max(...zs), th = lo + (hi - lo) * 0.6;
    cycles = 0;
    for (let f = 0; f < frames; f++) { const a = zs[(f - 1 + frames) % frames], b = zs[f], c = zs[(f + 1) % frames]; if (b > th && b >= a && b > c) cycles++; }
    cycles = Math.max(1, cycles);
  }
  const bytes = new Uint8Array(Q.byteLength + R.byteLength);
  bytes.set(new Uint8Array(Q.buffer), 0); bytes.set(new Uint8Array(R.buffer), Q.byteLength);
  let bin = ''; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return { meta: { fps: FPS, frames, bones: canon, hipsY: +(hipsY / 100).toFixed(4), speed: +speed.toFixed(4), phase0: +phase0.toFixed(4), cycles, restArmDir: restArm.toArray().map((x) => +x.toFixed(3)) }, b64: btoa(bin) };
};
window.__ready = true;
