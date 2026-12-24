// Import a rigged GLB (Mixamo, Ready Player Me, MakeHuman/MPFB, VRM-style, UE
// mannequin naming) and drive it with the same rig/animation/physics stack.
// Export any character (body + skinned clothes) to GLB.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { canonicalName, missingRequired } from '../rig/rig.js';
import { resolve } from '../body/params.js';
import { buildSkeleton } from '../body/skeleton.js';

export async function loadGLB(arrayBuffer, { height = null, flip = false } = {}) {
  const loader = new GLTFLoader();
  // our own Web-size exports (and many web GLBs) use EXT_meshopt_compression; Draco/KTX2 files
  // would need those decoders too
  const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
  await MeshoptDecoder.ready; loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(arrayBuffer, '');
  const root = gltf.scene;
  const skinned = [];
  root.traverse((o) => { if (o.isSkinnedMesh) skinned.push(o); });
  if (!skinned.length) throw new Error('No skinned mesh in this GLB');
  skinned.sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count);
  const main = skinned[0];
  const skeleton = main.skeleton;
  const found = skeleton.bones.map((b) => canonicalName(b.name)).filter(Boolean);
  const miss = missingRequired(found);
  if (miss.length) throw new Error(`rig is missing required bones: ${miss.join(', ')} (found ${found.length} recognised bones)`);
  // node transforms may hold an animated pose: snap every skeleton to its bind pose
  root.updateMatrixWorld(true);
  dequantizeSkins(skinned, main);
  for (const m of skinned) m.skeleton.pose();
  root.updateMatrixWorld(true);

  // normalise: feet on ground, centred, facing +Z, metres
  const container = new THREE.Group(); container.name = 'GLBBody';
  container.add(root);
  if (flip) root.rotation.y = Math.PI;
  root.updateMatrixWorld(true);
  let box = new THREE.Box3();
  for (const m of skinned) { m.computeBoundingBox?.(); box.union(new THREE.Box3().setFromObject(m, true)); }
  let size = box.getSize(new THREE.Vector3());
  let s = 1;
  if (height) s = height / size.y; else if (size.y > 10) s = 0.01; // centimetres
  root.scale.multiplyScalar(s);
  root.updateMatrixWorld(true);
  box = new THREE.Box3(); for (const m of skinned) box.union(new THREE.Box3().setFromObject(m, true));
  const c = box.getCenter(new THREE.Vector3());
  root.position.x -= c.x; root.position.z -= c.z; root.position.y -= box.min.y;
  root.updateMatrixWorld(true);
  size = box.getSize(new THREE.Vector3());
  for (const m of skinned) { m.frustumCulled = false; m.castShadow = m.receiveShadow = true; }

  const H = size.y;
  const P = resolve({ age: 30, sex: 0.5, height: H, fat: 0.4, muscle: 0.4, breast: 0.3, hips: 0.5, shoulders: 0.5, belly: 0.3 });
  const body = { mesh: container, skeleton, bones: skeleton.bones, main, extras: skinned.slice(1), isGLB: true };
  return { body, P, H };
}

// Quantised GLBs (our Web size, gltfpack) store each skinned mesh in its own integer units and keep
// the way back (D: scale + offset) in that skin's inverse bind matrices. Skins that share bones then
// disagree about the bind pose, so skeleton.pose() can't satisfy them all. Bake D into float
// positions and take it out of the inverse bind matrices, so every skin has the same bind pose.
function dequantizeSkins(skinned, main) {
  const bySkel = new Map();
  for (const m of skinned) { if (!bySkel.has(m.skeleton)) bySkel.set(m.skeleton, []); bySkel.get(m.skeleton).push(m); }
  const isQuantized = (skel) => bySkel.get(skel).some((m) => !(m.geometry.attributes.position.array instanceof Float32Array));
  // The size comes from the file's own pose: its skinning matrices take stored units to world units.
  // (The offset doesn't matter for the first skin: loadGLB puts the body on the ground, centred.)
  const sizeOf = (skel) => {
    const scale = (m) => Math.cbrt(Math.abs(m.determinant())), M = new THREE.Matrix4();
    const s = skel.bones.map((b, i) => scale(M.multiplyMatrices(b.matrixWorld, skel.boneInverses[i]))).sort((x, y) => x - y);
    let top = skel.bones[0]; while (top.parent?.isBone) top = top.parent;
    return s[s.length >> 1] / (top.parent ? scale(top.parent.matrixWorld) : 1); // pose() is relative to the armature
  };
  const bind = new Map(); // bone -> inverse bind matrix without D
  const done = new Set(), v = new THREE.Vector3();
  for (const skel of new Set([main.skeleton, ...bySkel.keys()])) {
    if (isQuantized(skel)) {
      const shared = skel.bones.findIndex((b) => bind.has(b));
      const D = new THREE.Matrix4();
      if (shared >= 0) D.copy(bind.get(skel.bones[shared])).invert().multiply(skel.boneInverses[shared]);
      else D.makeScale(...Array(3).fill(sizeOf(skel)));
      const inv = D.clone().invert(), linear = new THREE.Matrix3().setFromMatrix4(D);
      const bake = (attr, fn) => {
        const out = new Float32Array(attr.count * 3);
        for (let i = 0; i < attr.count; i++) fn(v.fromBufferAttribute(attr, i)).toArray(out, i * 3);
        return new THREE.BufferAttribute(out, 3);
      };
      for (const { geometry: g } of bySkel.get(skel)) {
        if (done.has(g)) continue; done.add(g);
        g.setAttribute('position', bake(g.attributes.position, (p) => p.applyMatrix4(D)));
        const morphs = g.morphAttributes.position; // offsets when relative: scaled, not moved
        if (morphs) g.morphAttributes.position = morphs.map((a) => bake(a, (p) => (g.morphTargetsRelative ? p.applyMatrix3(linear) : p.applyMatrix4(D))));
        g.boundingBox = g.boundingSphere = null;
      }
      skel.boneInverses = skel.boneInverses.map((m) => m.clone().multiply(inv));
    }
    skel.bones.forEach((b, i) => { if (!bind.has(b)) bind.set(b, skel.boneInverses[i]); });
  }
}

// After the Character exists: alignment to the canonical A-pose, a body source
// for garments/cloth in character space, and estimated colliders.
export function setupImported(ch) {
  const rig = ch.rig, P = ch.P;
  // canonical reference directions from a procedural skeleton of the same height
  const ref = buildSkeleton(resolve({ age: 30, sex: 0.5, height: P.H, fat: 0.4, muscle: 0.4, breast: 0, hips: 0.5, shoulders: 0.5, belly: 0.3 }));
  const refDir = (a, b) => new THREE.Vector3(...ref.byName[b].pos).sub(new THREE.Vector3(...ref.byName[a].pos)).normalize();
  const setAlign = (bone, a, b) => {
    if (!rig.has(a) || !rig.has(b)) return;
    const restDir = rig.restOf(b).clone().sub(rig.restOf(a)).normalize();
    // relative to the parent's alignment
    const parentAlign = rig.align.get(rig.bone(bone).parent) || new THREE.Quaternion();
    const inherited = restDir.clone().applyQuaternion(parentAlign);
    const q = new THREE.Quaternion().setFromUnitVectors(inherited, refDir(a, b));
    rig.align.set(rig.bone(bone), q.multiply(parentAlign));
  };
  // propagate: every bone inherits its parent's alignment unless set explicitly
  const explicit = [];
  for (const S of ['Left', 'Right']) explicit.push([S + 'Arm', S + 'Arm', S + 'ForeArm'], [S + 'ForeArm', S + 'ForeArm', S + 'Hand'], [S + 'UpLeg', S + 'UpLeg', S + 'Leg'], [S + 'Leg', S + 'Leg', S + 'Foot']);
  const exMap = new Map(explicit.map((e) => [e[0], e]));
  for (const b of rig.bones) {
    const name = rig.names.get(b);
    const parent = b.parent && b.parent.isBone ? b.parent : null;
    rig.align.set(b, parent ? rig.align.get(parent).clone() : new THREE.Quaternion());
    if (name && exMap.has(name)) { const [bn, a, c] = exMap.get(name); setAlign(bn, a, c); }
  }
  ch.loco._cache();

  // body source in character space (welded) for garments + cloth pins
  const main = ch.body.main;
  ch.group.updateMatrixWorld(true);
  const toChar = new THREE.Matrix4().copy(ch.group.matrixWorld).invert().multiply(main.matrixWorld);
  // geometry is bind-space; at rest bind == current, so char = toChar * v
  const g0 = main.geometry;
  const bindWorld = main.bindMatrix.clone();
  if (ch.body.weld) {
    // MakeHuman body: its welded surface comes with it (no re-welding, render -> welded map known)
    const W = ch.body.weld, n = W.P.length / 3;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(W.P), 3));
    g.setIndex(new THREE.BufferAttribute(W.index, 1));
    g.applyMatrix4(toChar);
    // garments are built over a copy with the nipples flattened (a membrane over the marked
    // vertices), so clothes don't show them; the skin under opaque clothes is hidden anyway
    flatten(g.attributes.position.array, W.index, W.flag, 60);
    g.computeVertexNormals();
    ch.bodySource = {
      pos: g.attributes.position.array, nor: g.attributes.normal.array,
      si: W.SI, sw: W.SW, index: W.index, nV: n, renderMap: W.renderMap,
      charToGeo: new THREE.Matrix4().copy(toChar).invert(),
      charToBindWorld: bindWorld.clone().multiply(new THREE.Matrix4().copy(toChar).invert()),
      glb: true,
    };
  } else {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', g0.attributes.position.clone());
    g.setAttribute('skinIndex', g0.attributes.skinIndex.clone());
    g.setAttribute('skinWeight', g0.attributes.skinWeight.clone());
    if (g0.index) g.setIndex(g0.index.clone());
    const w = mergeVertices(g, 1e-5);
    w.applyMatrix4(toChar);
    w.computeVertexNormals();
    const { si, sw } = decodeSkin(w.attributes.skinIndex, w.attributes.skinWeight);
    ch.bodySource = {
      pos: w.attributes.position.array, nor: w.attributes.normal.array,
      si, sw, index: w.index.array, nV: w.attributes.position.count,
      // char -> geometry (bind) space for garment vertices
      charToGeo: new THREE.Matrix4().copy(toChar).invert(),
      // char -> "bind world" for CPU skinning (boneMatrix * boneInverse * bindMatrix * v)
      charToBindWorld: bindWorld.clone().multiply(new THREE.Matrix4().copy(toChar).invert()),
      glb: true,
    };
  }
  // the garment code binds with the body mesh's bindMatrix
  ch.body.mesh.geometry = null;
  ch.body.bindMesh = main;

  // colliders: per bone segment, radius = median distance of dominant vertices
  const src = ch.bodySource;
  const boneIdx = new Map(ch.body.skeleton.bones.map((b, i) => [b, i]));
  const segs = [
    ['Hips', 'LeftUpLeg', 'RightUpLeg'], ['Spine', 'Spine', 'Spine1'], ['Spine2', 'Spine2', 'Neck'], ['Neck', 'Neck', 'Head'], ['Head', 'Head', 'HeadTop_End'],
    ...['Left', 'Right'].flatMap((S) => [[S + 'Arm', S + 'Arm', S + 'ForeArm'], [S + 'ForeArm', S + 'ForeArm', S + 'Hand'], [S + 'UpLeg', S + 'UpLeg', S + 'Leg'], [S + 'Leg', S + 'Leg', S + 'Foot'], [S + 'Foot', S + 'Foot', S + 'ToeBase']]),
  ];
  const cols = [];
  const p = new THREE.Vector3(), ab = new THREE.Vector3();
  for (const [bone, ja, jb] of segs) {
    if (!rig.has(bone) || !rig.hasJoint(ja) || !rig.hasJoint(jb)) continue;
    if (cols.some((c) => rig.bone(c.bone) === rig.bone(bone))) continue; // aliased spine bones
    const bi = boneIdx.get(rig.bone(bone));
    const A = rig.restOf(ja).clone(), B = rig.restOf(jb).clone();
    if (A.distanceTo(B) < 1e-4) continue;
    const ds = [];
    for (let i = 0; i < src.nV; i++) {
      if (src.si[i * 4] !== bi || src.sw[i * 4] < 0.5) continue;
      p.fromArray(src.pos, i * 3);
      ab.copy(B).sub(A); const t = Math.max(0, Math.min(1, p.clone().sub(A).dot(ab) / ab.lengthSq()));
      ds.push(p.distanceTo(A.clone().addScaledVector(ab, t)));
    }
    ds.sort((a, b) => a - b);
    const r = ds.length ? ds[Math.floor(ds.length * 0.5)] : 0.04 * P.H;
    if (bone === 'Hips') { A.y += 0.02 * P.H; B.y += 0.02 * P.H; }
    cols.push({ bone, a: A.toArray(), b: B.toArray(), r: Math.max(0.015, r * 0.95) });
  }
  ch.colliderDefs = cols.map((c) => ({ ...c, boneObj: rig.bone(c.bone), a: new THREE.Vector3(...c.a), b: new THREE.Vector3(...c.b) }));
  ch.colliders = ch.colliderDefs.map((c) => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), r: c.r, bone: c.bone }));
  const neck = cols.find((c) => c.bone === 'Neck'); P.neckR = Math.min(0.036 * P.H, Math.max(0.026 * P.H, neck ? neck.r : 0.03 * P.H)); if (neck) neck.r = P.neckR;
  const head = rig.restOf('HeadTop_End').y - THREE.MathUtils.lerp(rig.restOf('Neck').y, rig.restOf('Head').y, P.neckLine || 0);
  P.headH = head * 0.92;
  ch.update(0);
}

// Skin attributes as plain arrays: indices as integers, weights as floats that
// sum to 1. Goes through the attribute accessors so normalized UNSIGNED_BYTE /
// UNSIGNED_SHORT weights (common in GLB) are decoded, not read as 0..255.
export function decodeSkin(idxAttr, wAttr) {
  const n = idxAttr.count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let c = 0; c < 4; c++) {
      si[i * 4 + c] = idxAttr.getComponent(i, c);
      const v = Math.max(0, wAttr.getComponent(i, c));
      sw[i * 4 + c] = v; sum += v;
    }
    if (sum > 0) for (let c = 0; c < 4; c++) sw[i * 4 + c] /= sum;
    else { sw[i * 4] = 1; }
  }
  return { si, sw };
}

// size: 'full'    three.js's GLTFExporter as is (every facial-expression target stored in full,
//                  PNG textures): biggest, opens anywhere
//       'compact' expression targets stored sparse (only the vertices they move) and textures as
//                  WebP: lossless geometry, about a third of the size; opens in Blender 4.x, Unity,
//                  Unreal, three.js
//       'web'     compact + meshopt compression (quantised, a few % of the size): three.js, Babylon,
//                  Unity glTFast; Blender can't open it
export const GLB_SIZES = { compact: 'Compact (Blender-safe)', web: 'Web (smallest, meshopt)', full: 'Full (uncompressed)' };
export async function exportGLB(ch, size = 'full') {
  const snap = snapshotRestPose(ch);
  let res;
  try { res = await new GLTFExporter().parseAsync(snap, { binary: true, onlyVisible: true }); }
  finally { for (const g of snap.ownedGeometries || []) g.dispose(); }
  if (size !== 'full') res = await compactGLB(res, size);
  return new Blob([res], { type: 'model/gltf-binary' });
}

export async function compactGLB(buffer, size = 'compact') {
  // loaded on demand: none of this is needed until someone exports
  const [{ WebIO }, { ALL_EXTENSIONS }, F, { MeshoptEncoder, MeshoptDecoder }] = await Promise.all([
    import('@gltf-transform/core'), import('@gltf-transform/extensions'), import('@gltf-transform/functions'), import('meshoptimizer'),
  ]);
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.readBinary(new Uint8Array(buffer));
  const steps = [F.dedup(), F.sparse(), F.textureCompress({ targetFormat: 'webp', quality: 90 })];
  if (size === 'web') steps.push(F.meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  await doc.transform(...steps);
  return io.writeBinary(doc);
}

// Synchronously clone the character in its rest (bind) pose, then restore the
// live character. The clone owns its bones, so the animation loop running
// during the async serialisation cannot change what gets exported.
export function snapshotRestPose(ch) {
  const rig = ch.rig;
  const ident = new Map(); for (const bn of rig.bones) ident.set(bn, new THREE.Quaternion());
  const savedAlign = new Map(rig.align); for (const bn of rig.bones) rig.align.set(bn, new THREE.Quaternion());
  const pos = ch.group.position.clone(), rot = ch.group.rotation.y;
  let snap;
  try {
    ch.group.position.set(0, 0, 0); ch.group.rotation.set(0, 0, 0);
    rig.apply(ident, new THREE.Vector3());
    // bones outside the rig (moving-hair chains, eyes) and face shapes back to rest as well, so the
    // file opens in its bind pose with a neutral face, not mid-swing or mid-expression
    for (const b of ch.body.hairDyn?.bones || []) b.quaternion.identity();
    for (const b of Object.values(ch.body.eyeBones || {})) if (b?.isBone) b.quaternion.identity(); // eye rest is identity (FaceRig.applyBones)
    ch.group.updateMatrixWorld(true);
    snap = SkeletonUtils.clone(ch.group);
  } finally {
    for (const [bn, q] of savedAlign) rig.align.set(bn, q);
    ch.group.position.copy(pos); ch.group.rotation.set(0, rot, 0);
    ch.body.hairDyn?.reset();
    ch.update(0);
  }
  // a MakeHuman skirt drawn by the cloth simulation is cut out of its garment: export it whole
  const whole = new Map((ch.cloths || []).filter((c) => c.fullIndex).map((c) => [c.garment.geometry, c.fullIndex]));
  snap.traverse((o) => {
    if (whole.has(o.geometry)) {
      const index = whole.get(o.geometry);
      o.geometry = o.geometry.clone(); o.geometry.setIndex(index.clone());
      (snap.ownedGeometries || (snap.ownedGeometries = [])).push(o.geometry);
    }
    o.userData = {}; // no runtime data in GLB extras
    if (o.morphTargetInfluences) o.morphTargetInfluences.fill(0);
    // export the full body, not the copy with faces hidden under clothes
    if (o.isSkinnedMesh && o.name === 'Body' && ch._fullIndex) {
      o.geometry = o.geometry.clone();
      o.geometry.setIndex(new THREE.BufferAttribute(ch._fullIndex.slice(), 1));
      (snap.ownedGeometries || (snap.ownedGeometries = [])).push(o.geometry);
    }
  });
  snap.updateMatrixWorld(true);
  return snap;
}

// Laplacian membrane over the flagged vertices (their unflagged neighbours stay put)
function flatten(P, index, flag, iters) {
  const n = P.length / 3;
  const ids = []; for (let i = 0; i < n; i++) if (flag[i]) ids.push(i);
  if (!ids.length) return;
  const nb = new Map(ids.map((i) => [i, new Set()]));
  for (let f = 0; f < index.length; f += 3) for (let e = 0; e < 3; e++) {
    const a = index[f + e], b = index[f + (e + 1) % 3];
    if (flag[a]) nb.get(a).add(b); if (flag[b]) nb.get(b).add(a);
  }
  for (let it = 0; it < iters; it++) for (const i of ids) {
    let x = 0, y = 0, z = 0, k = 0;
    for (const j of nb.get(i)) { x += P[j * 3]; y += P[j * 3 + 1]; z += P[j * 3 + 2]; k++; }
    if (k) { P[i * 3] = x / k; P[i * 3 + 1] = y / k; P[i * 3 + 2] = z / k; }
  }
}
