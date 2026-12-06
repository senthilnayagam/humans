// Turns worker output into a THREE.SkinnedMesh with a Mixamo-named skeleton.
import * as THREE from 'three';
import { makeSkinMaterial, makeEyeMaterial } from '../materials/skin.js';

export function makeProceduralBody(data, user) {
  const bones = [];
  const byName = {};
  for (const b of data.bones) {
    const bone = new THREE.Bone();
    bone.name = b.name;
    byName[b.name] = bone;
    bones.push(bone);
  }
  for (const b of data.bones) {
    const bone = byName[b.name];
    if (b.parent) {
      const pb = data.bones.find((x) => x.name === b.parent);
      byName[b.parent].add(bone);
      bone.position.set(b.pos[0] - pb.pos[0], b.pos[1] - pb.pos[1], b.pos[2] - pb.pos[2]);
    } else bone.position.set(...b.pos);
  }
  const root = byName.Hips;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(data.skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(data.skinWeight, 4));
  geo.setIndex(new THREE.BufferAttribute(data.index, 1));
  geo.computeBoundingSphere();

  const mat = makeSkinMaterial(data.P, user.skin, { browColor: user.hairColor });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = 'Body';
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.add(root);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  mesh.bind(skeleton);

  // Eyes as children of eye bones
  const h = data.P.headH;
  const eyeMat = makeEyeMaterial(user.irisColor || '#3a2214');
  const eyeGeo = new THREE.SphereGeometry(0.052 * h, 24, 16);
  for (const S of ['Left', 'Right']) {
    const e = new THREE.Mesh(eyeGeo, eyeMat);
    e.name = S + 'EyeBall';
    e.rotation.y = -Math.PI / 2;
    e.castShadow = false;
    byName[S + 'Eye'].add(e);
  }
  return { mesh, skeleton, bones, byName, root };
}
