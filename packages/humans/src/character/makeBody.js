// Turns worker output into a THREE.SkinnedMesh with a Mixamo-named skeleton.
import * as THREE from 'three';
import { makeSkinMaterial, makeEyeMaterial } from '../materials/skin.js';

export function makeProceduralBody(data, user, options = {}) {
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

  const geo = options.geometry || new THREE.BufferGeometry();
  if (!options.geometry) {
    geo.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(data.skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(data.skinWeight, 4));
    geo.setIndex(new THREE.BufferAttribute(data.index, 1));
    geo.computeBoundingSphere();
  }

  const mat = options.material || makeSkinMaterial(data.P, user.skin, { browColor: user.hairColor });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = 'Body';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.add(root);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  mesh.bind(skeleton);

  // Eyes as children of eye bones
  const h = data.P.headH;
  if (!options.skipEyes) {
    const eyeMat = options.eye || makeEyeMaterial(user.irisColor || '#3a2214');
    const eyeGeo = new THREE.SphereGeometry(0.052 * h, 24, 16);
    for (const S of ['Left', 'Right']) {
      const e = new THREE.Mesh(eyeGeo, eyeMat);
      e.name = S + 'EyeBall';
      e.rotation.y = -Math.PI / 2;
      e.castShadow = false;
      byName[S + 'Eye'].add(e);
    }
  }
  return { mesh, skeleton, bones, byName, root };
}

// Coarse copy of the body, skinned to the same skeleton and never drawn: the cloth solver's
// collider (a 1.6 cm mesh is ~10x fewer triangles than the drawn body, so skinning and the
// search tree stay cheap).
export function makeColliderProxy(data, body) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(data.skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(data.skinWeight, 4));
  // hands and fingers are left out: thinner than the cloth's edges, they snag a skirt and carry it
  // along (three-drape's notes describe this); skirt wearers hold their arms a little out instead
  const isHand = data.bones.map((b) => /Hand/.test(b.name));
  const keep = [];
  for (let f = 0; f < data.index.length; f += 3) {
    let hand = 0;
    for (let e = 0; e < 3; e++) if (isHand[data.skinIndex[data.index[f + e] * 4]]) hand++;
    if (hand < 3) keep.push(data.index[f], data.index[f + 1], data.index[f + 2]);
  }
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(keep), 1));
  const proxy = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial({ visible: false }));
  proxy.name = 'ClothCollider';
  proxy.visible = false;
  proxy.frustumCulled = false;
  proxy.bind(body.skeleton, new THREE.Matrix4());
  body.mesh.add(proxy);
  return proxy;
}
