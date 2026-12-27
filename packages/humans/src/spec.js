import { PRESETS, rng, defaultHeight } from './body/params.js';
export const qualityLevels = Object.freeze({
  cinematic: 0.0045,
  high: 0.007,
  standard: 0.013,
  lightweight: 0.03,
  distant: 0.05,
});
const colors = ['#ac4936', '#225e67', '#d79739', '#637ea0', '#754d78', '#e1d6b8', '#338875', '#354764'];
export function number(value, min, max, name) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(name);
  return value;
}
export function characterSpec(input = {}) {
  const seed = number(input.seed ?? 1, 0, 4294967295, 'seed');
  if (!Number.isInteger(seed)) throw new RangeError('seed');
  const rand = rng((seed + 151) * 2654435761),
    sex = input.sex ?? Math.round(rand());
  const preset = sex ? PRESETS.male : PRESETS.female;
  const age = input.age ?? Math.floor(19 + rand() * 46);
  const spec = {
    seed,
    age,
    sex,
    height: input.height ?? defaultHeight(age, sex) + rand() * 0.12 - 0.06,
    quality: input.quality ?? 'standard',
    outfit: input.outfit ?? 'casual',
    hair: input.hair ?? 'short',
    skin: input.skin ?? 0.15 + rand() * 0.7,
    hairColor: input.hairColor ?? (age > 55 ? '#655e56' : '#241b19'),
    shirt: input.shirt ?? colors[Math.floor(rand() * colors.length)],
    pants: input.pants ?? '#283345',
    textureResolution: input.textureResolution ?? 256,
    portable: input.portable ?? false,
  };
  for (const k of ['fat', 'muscle', 'breast', 'hips', 'shoulders', 'belly']) spec[k] = input[k] ?? preset[k];
  for (const k of ['sex', 'skin', 'fat', 'muscle', 'breast', 'hips', 'shoulders', 'belly'])
    number(spec[k], 0, 1, k);
  number(age, 3, 80, 'age');
  number(spec.height, 0.8, 2.5, 'height');
  for (const k of ['hairColor', 'shirt', 'pants'])
    if (!/^#[\da-f]{6}$/i.test(spec[k])) throw new TypeError(k);
  if (
    !Object.hasOwn(qualityLevels, spec.quality) ||
    !['casual', 'uniform', 'sport'].includes(spec.outfit) ||
    !['short', 'buzz', 'none'].includes(spec.hair) ||
    ![0, 64, 128, 256, 512].includes(spec.textureResolution)
  )
    throw new RangeError('quality, outfit, hair or textureResolution');
  return Object.freeze(spec);
}
