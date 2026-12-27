// Pure-data body build: params -> skeleton + mesh + skin weights + colliders.
import { resolve } from './params.js';
import { buildSkeleton } from './skeleton.js';
import { buildPrims, buildColliders } from './bodyPrims.js';
import { meshSDF, skinWeights } from './mesher.js';

export function buildBodyData(user, voxel = 0.005) {
  const t0 = performance.now();
  const P = resolve(user);
  const skel = buildSkeleton(P);
  const prims = buildPrims(skel, user.footwear);
  const boneIndex = {};
  skel.bones.forEach((b, i) => (boneIndex[b.name] = i));
  const mesh = meshSDF(prims, voxel * (P.H / 1.7) ** 0.5, { clipMinY: -0.002 });
  const t1 = performance.now();
  const sw = skinWeights(mesh, boneIndex, skel.bones.length, { smooth: 3 });
  const t2 = performance.now();
  return {
    P,
    bones: skel.bones.map((b) => ({ name: b.name, parent: b.parent, pos: b.pos })),
    frames: skel.frames,
    colliders: buildColliders(skel),
    position: mesh.position, normal: mesh.normal, index: mesh.index,
    skinIndex: sw.skinIndex, skinWeight: sw.skinWeight,
    timing: { mesh: t1 - t0, weights: t2 - t1 },
  };
}
