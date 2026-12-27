import * as T from 'three';
import { buildBodyData } from './body/build.js';
import { makeProceduralBody } from './character/makeBody.js';
import { skinColor } from './materials/skin.js';
import { qualityLevels } from './spec.js';
import { Rig } from './rig/rig.js';

// One indexed surface with bind-space colours for distant actors. Remove finger
// joints and fold their weights into the hand before uploading the shared mesh.
function template(s) {
  const d = buildBodyData({ ...s, footwear: true }, qualityLevels[s.quality]),
    P = d.P;
  const bones = d.bones.filter((b) => !/Hand.+\d/.test(b.name));
  const indices = d.bones.map((b) => bones.findIndex((o) => o.name === b.name.replace(/Hand.+\d/, 'Hand')));
  const pos = d.position,
    colors = new Float32Array(pos.length);
  const skin = skinColor(s.skin),
    shirt = new T.Color(s.shirt),
    pants = new T.Color(s.pants),
    hair = new T.Color(s.hairColor),
    shoe = new T.Color('#242126');
  for (let i = 0; i < pos.length / 3; i++) {
    const y = pos[3 * i + 1],
      z = pos[3 * i + 2],
      name = d.bones[d.skinIndex[i * 4]].name;
    let color = skin;
    if (
      y > P.chinY + P.headH * ((s.hair === 'buzz' ? 0.65 : 0.58) + (z / P.headH) * 0.52) &&
      s.hair !== 'none'
    )
      color = hair;
    else if (/Arm|Hand/.test(name)) {
      if (!name.includes('Hand') && (s.outfit === 'uniform' || y > P.shoulderY - 0.08 * P.H)) color = shirt;
    } else if (y < P.ankleY * 1.32) color = shoe;
    else if (y < P.hipsBoneY + 0.025 * P.H) color = s.outfit === 'sport' && y < P.kneeY ? skin : pants;
    else if (y < P.neckBaseY) color = shirt;
    color.toArray(colors, i * 3);
  }
  for (let i = 0; i < d.skinIndex.length; i++) d.skinIndex[i] = indices[d.skinIndex[i]];
  const geo = new T.BufferGeometry();
  for (const [name, array, n] of [
    ['position', pos, 3],
    ['normal', d.normal, 3],
    ['color', colors, 3],
    ['skinWeight', d.skinWeight, 4],
    ['skinIndex', new Uint16Array(d.skinIndex), 4],
  ])
    geo.setAttribute(name, new T.BufferAttribute(array, n));
  geo.setIndex(new T.BufferAttribute(d.index, 1));
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 });
  return {
    data: { bones, P, colliders: d.colliders },
    geometry: geo,
    material,
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}

export async function model(s, pool) {
  const group = new T.Group(),
    releases = [],
    borrowed = new Set();
  const light = ['lightweight', 'distant'].includes(s.quality);
  const portable = s.portable || !s.textureResolution || typeof document === 'undefined';
  let body, data, detail;
  if (light) {
    const entry = pool.acquire(JSON.stringify({ ...s, seed: 0 }), () => template(s), releases);
    data = entry.data;
    borrowed.add(entry.geometry);
    borrowed.add(entry.material);
    body = makeProceduralBody(data, s, { ...entry, skipEyes: true });
  } else {
    detail = await import('./detail.js');
    data = buildBodyData({ ...s, footwear: true }, qualityLevels[s.quality]);
    body = makeProceduralBody(data, s, {
      material: portable ? new T.MeshStandardMaterial({ color: skinColor(s.skin) }) : undefined,
      eye: new T.MeshStandardMaterial({ color: 0x37231d }),
    });
  }
  group.add(body.mesh);
  const rig = new Rig(group, body.byName, body.bones);
  const ch = {
    body,
    group,
    rig,
    P: data.P,
    colliders: data.colliders.map((c) => ({ ...c, a: new T.Vector3(...c.a), b: new T.Vector3(...c.b) })),
    releases,
    borrowed,
    portable,
    light,
  };
  if (detail) detail.dress(ch, s, pool);
  const owned = new Set();
  group.traverse((o) => {
    for (const res of [o.geometry, o.material, o.skeleton]) if (res && !borrowed.has(res)) owned.add(res);
  });
  ch.free = () => {
    for (const r of owned) r.dispose();
    for (const release of releases) release();
    releases.length = 0;
    owned.clear();
  };
  return ch;
}
