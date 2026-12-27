import * as T from 'three';
import { makeGarment, hideCovered } from './clothes/garments.js';
import { makeEyeMaterial } from './materials/skin.js';
export * from './body/build.js';
export * from './body/params.js';
export * from './body/skeleton.js';
export * from './character/makeBody.js';
export * from './clothes/garments.js';
export * from './materials/skin.js';

export function dress(ch, s, pool) {
  const size = s.textureResolution;
  ch.texture = (kind) =>
    pool.acquire(
      'fabric:' + kind + size,
      () => {
        const data = new Uint8Array(size * size * 4);
        for (let i = 0; i < size * size; i++) {
          const x = i % size,
            y = Math.floor(i / size);
          const v = 128 + Math.sin((kind === 'denim' ? x + y : x) * 2.1) * 38 + Math.cos(y * 3) * 24;
          data.set([v, v, v, 255], i * 4);
        }
        const tex = new T.DataTexture(data, size, size);
        tex.wrapS = tex.wrapT = T.RepeatWrapping;
        tex.needsUpdate = true;
        return tex;
      },
      ch.releases,
    );
  if (!ch.portable) {
    const mat = pool.acquire(
      'eye:' + size,
      () => {
        const eye = makeEyeMaterial();
        if (size < 256) {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = size;
          canvas.getContext('2d').drawImage(eye.map.image, 0, 0, size, size);
          eye.map.image = canvas;
        }
        eye.addEventListener('dispose', () => eye.map.dispose());
        return eye;
      },
      ch.releases,
    );
    for (const side of ['Left', 'Right']) {
      const eye = ch.body.byName[side + 'Eye'].children[0];
      eye.material.dispose();
      eye.material = mat;
      ch.borrowed.add(mat);
    }
  }
  ch.garments = [];
  const add = (type, color) => {
    const mesh = makeGarment(ch, type, { color });
    if (mesh) {
      ch.group.add(mesh);
      ch.garments.push(mesh);
    }
  };
  add(s.outfit === 'uniform' ? 'longsleeve' : 'tee', s.shirt);
  add(s.outfit === 'sport' ? 'shorts' : s.outfit === 'uniform' ? 'trousers' : 'jeans', s.pants);
  add('socks', '#343238');
  add('sneakers', '#292728');
  if (s.hair !== 'none') add(s.hair === 'buzz' ? 'hairCrop' : 'hairShort', s.hairColor);
  hideCovered(ch);
}
