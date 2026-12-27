import { Ragdoll } from './physics/ragdoll.js';
export { G } from './physics/world.js';
export function enableRagdoll(person, world) {
  const ch = person.runtime;
  if (!person.limits.physics || ch.ragdoll || !world?.addBody) throw Error('Ragdoll unavailable');
  const rag = (ch.ragdoll = new Ragdoll({ world }, ch));
  const fx = {
    activate(impulse, bone = 'Spine2') {
      person.stand();
      person.object.updateWorldMatrix(true, true);
      rag.activate(impulse, bone);
    },
    recover() {
      rag.deactivate();
    },
    update() {},
    dispose() {
      rag.deactivate();
      ch.ragdoll = null;
      person.effects.delete(fx);
    },
  };
  person.effects.add(fx);
  return fx;
}
