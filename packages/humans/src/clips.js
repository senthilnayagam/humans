import { AnimationClip, PropertyBinding } from 'three';

// Sample after procedural locomotion so unchanged keys also override the gait.
// The adapter owns the cloned clips. Only explicitly keyed properties are written.
export function useClips(person, clips, { adapt = (clip) => clip } = {}) {
  const actions = new Map();
  for (const clip of clips) {
    const mapped = adapt(clip.clone(), person.rig);
    if (!(mapped instanceof AnimationClip) || !mapped.validate())
      throw new TypeError('Expected a valid AnimationClip');
    const tracks = mapped.tracks.map((track) => ({
      binding: PropertyBinding.create(person.object, track.name),
      sampler: track.createInterpolant(),
    }));
    actions.set(mapped.name, { tracks, duration: mapped.duration });
  }
  let current,
    time = 0;
  const fx = {
    play(name) {
      if (!actions.has(name)) throw new RangeError(name);
      current = actions.get(name);
      time = 0;
    },
    stop() {
      current = null;
    },
    update(dt) {
      if (!current) return;
      time = (time + dt) % (current.duration || 1);
      for (const { binding, sampler } of current.tracks) binding.setValue(sampler.evaluate(time), 0);
    },
    dispose() {
      current = null;
      for (const { tracks } of actions.values()) for (const { binding } of tracks) binding.unbind();
      actions.clear();
      person.effects.delete(fx);
    },
  };
  person.effects.add(fx);
  return fx;
}
export const serializeClips = (clips) => clips.map((c) => AnimationClip.toJSON(c));
export const parseClips = (json) => json.map((c) => AnimationClip.parse(c));
