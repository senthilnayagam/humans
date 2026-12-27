import { makeSkirt, makePonytail, makeLongHair } from './physics/cloth.js';
export function enableCloth(person, scene, { type = 'skirt', world = {}, ...options } = {}) {
  const ch = person.runtime;
  if (!person.limits.cloth || ch.light) throw Error('Cloth needs a detailed body and cloth budget');
  const make = new Map([
    ['skirt', makeSkirt],
    ['ponytail', makePonytail],
    ['hair', makeLongHair],
  ]).get(type);
  if (!make) throw new RangeError('cloth type');
  ch.group.updateWorldMatrix(true, true);
  const cloth = make(ch, options);
  scene.add(cloth.mesh);
  const bindings = ch.colliders
    .map((c) => ({ c, bone: ch.rig.bone(c.bone), a: c.a.clone(), b: c.b.clone() }))
    .filter((d) => d.bone);
  const fx = {
    kind: 'cloth',
    mesh: cloth.mesh,
    update(dt) {
      ch.group.updateWorldMatrix(true, true);
      for (const { c, bone, a, b } of bindings) {
        const rest = ch.rig.restPos.get(bone);
        c.a.copy(a).sub(rest).applyMatrix4(bone.matrixWorld);
        c.b.copy(b).sub(rest).applyMatrix4(bone.matrixWorld);
      }
      const steps = Math.min(8, Math.ceil(dt * 60));
      for (let i = 0; i < steps; i++) cloth.step(Math.min(1 / 60, dt / steps), world);
    },
    dispose() {
      cloth.mesh.removeFromParent();
      cloth.mesh.geometry.dispose();
      cloth.mesh.material.dispose();
      person.effects.delete(fx);
    },
  };
  person.effects.add(fx);
  return fx;
}
