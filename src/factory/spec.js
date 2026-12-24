// Character / costume specs: what the factories produce and the app builds from.
// A spec can come from the form, from a free-text description (Claude, or the offline parser
// below when there is no API key), or from a saved JSON file.
import { PRESETS, defaultHeight } from '../body/params.js';
import { HAIR } from '../clothes/outfits.js';
import { EXPRESSIONS } from '../face/arkit.js';

export const EYES = ['brown', 'brownlight', 'green', 'blue', 'grey', 'deepblue', 'bluegreen', 'lightblue'];

// ethnic look -> MakeHuman's three-way mix (approximations; the skin slider fine-tunes)
export const LOOKS = {
  'south indian': { caucasian: 0.45, african: 0.42, asian: 0.13 },
  'north indian': { caucasian: 0.68, african: 0.17, asian: 0.15 },
  indian: { caucasian: 0.55, african: 0.3, asian: 0.15 },
  'sri lankan': { caucasian: 0.45, african: 0.4, asian: 0.15 },
  bengali: { caucasian: 0.5, african: 0.3, asian: 0.2 },
  'northeast indian': { caucasian: 0.15, african: 0.05, asian: 0.8 },
  'east asian': { caucasian: 0.05, african: 0, asian: 0.95 },
  'southeast asian': { caucasian: 0.15, african: 0.15, asian: 0.7 },
  african: { caucasian: 0.05, african: 0.95, asian: 0 },
  european: { caucasian: 1, african: 0, asian: 0 },
  'middle eastern': { caucasian: 0.8, african: 0.15, asian: 0.05 },
  latino: { caucasian: 0.65, african: 0.15, asian: 0.2 },
};

// JSON schema for the character tool (Claude) - also documents the spec
export function characterSchema(catalog) {
  const bySlot = {};
  for (const c of catalog) (bySlot[c.slot] ||= []).push(c.name);
  return {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'short label for the character' },
      age: { type: 'number', description: 'years, 3-80' },
      sex: { type: 'number', description: '0 female ... 1 male' },
      height: { type: 'number', description: 'metres; omit for typical height for age and sex' },
      fat: { type: 'number', description: '0 thin ... 1 heavy' }, muscle: { type: 'number', description: '0-1' },
      breast: { type: 'number', description: '0-1 (adult women)' }, hips: { type: 'number' }, shoulders: { type: 'number' }, belly: { type: 'number' },
      look: { type: 'string', enum: Object.keys(LOOKS), description: 'ethnic look' },
      skin: { type: 'number', description: '0 lighter ... 1 darker, 0.5 = typical for the look' },
      hair: { type: 'string', enum: HAIR }, hairColor: { type: 'string', description: 'hex colour, e.g. #1b1410; grey/white for old age' },
      eyes: { type: 'string', enum: EYES },
      expression: { type: 'string', enum: Object.keys(EXPRESSIONS) },
      wear: { type: 'array', description: 'costume items, at most one per slot. Slots and items: ' + Object.entries(bySlot).map(([s, n]) => `${s}: ${n.join(', ')}`).join(' | '), items: { type: 'string' } },
      tints: { type: 'object', description: 'optional hex tint per slot (e.g. {"suit":"#c8d0ff"}); white keeps the texture colours', additionalProperties: { type: 'string' } },
      notes: { type: 'string', description: 'anything the description asked for that the factory cannot do yet' },
    },
    required: ['age', 'sex', 'look', 'hair', 'wear'],
  };
}

const clamp01 = (x, d) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : d);

// spec -> { preset, user, outfit } for spawn()
export function fromSpec(spec) {
  const sex = clamp01(spec.sex, 0.5), age = Math.max(3, Math.min(80, spec.age ?? 30));
  const preset = age < 13 ? (sex >= 0.5 ? 'boy' : 'girl') : sex >= 0.5 ? 'male' : 'female';
  const base = PRESETS[preset];
  const user = {
    ...base, age, sex,
    height: spec.height || +defaultHeight(age, sex).toFixed(2),
    fat: clamp01(spec.fat, base.fat), muscle: clamp01(spec.muscle, base.muscle), breast: clamp01(spec.breast, age < 13 ? 0 : base.breast),
    hips: clamp01(spec.hips, base.hips), shoulders: clamp01(spec.shoulders, base.shoulders), belly: clamp01(spec.belly, base.belly),
    skin: clamp01(spec.skin, 0.5), hair: HAIR.includes(spec.hair) ? spec.hair : base.hair, hairColor: spec.hairColor || base.hairColor,
    race: LOOKS[spec.look] || LOOKS.indian, look: spec.look || 'indian', eyes: EYES.includes(spec.eyes) ? spec.eyes : 'brown',
    name: spec.name || '', seed: Math.random() * 1e6 | 0,
  };
  const outfit = { top: 'none', bottom: 'none', shoes: 'barefoot', stripe: false, wear: spec.wear || [], tints: spec.tints || {} };
  return { preset, user, outfit, expression: spec.expression || 'neutral' };
}

// ---------------------------------------------------------------- offline parser (no API key)
const WORDS = (t) => t.toLowerCase();
export function parseOffline(text, catalog) {
  const t = WORDS(text), has = (...w) => w.some((x) => t.includes(x));
  const spec = { wear: [] };
  const num = t.match(/(\d{1,2})\s*(-|\s)?\s*(year|yr|y\/o|yo)/) || t.match(/\bage[d]?\s*(\d{1,2})/) || t.match(/(?:^|[\s,(])(\d{1,2})(?=[\s,).]|$)/);
  spec.age = num ? +num[1] : has('baby', 'toddler') ? 3 : has('boy', 'girl', 'child', 'kid') ? 8 : has('teen') ? 15 : has('old', 'elderly', 'grandfather', 'grandmother', 'grandpa', 'grandma', 'aged') ? 68 : has('middle-aged', 'middle aged') ? 45 : 30;
  spec.sex = has('woman', 'female', 'girl', 'lady', 'mother', 'grandmother', 'grandma', 'she ', 'her ', 'wife', 'aunt') ? 0 : 1;
  spec.look = Object.keys(LOOKS).sort((a, b) => b.length - a.length).find((k) => t.includes(k)) ||
    (has('tamil', 'kerala', 'malayali', 'telugu', 'kannada', 'chennai') ? 'south indian' : has('punjabi', 'delhi', 'rajasthani', 'kashmiri') ? 'north indian' : has('chinese', 'japanese', 'korean') ? 'east asian' : has('white') ? 'european' : 'indian');
  spec.fat = has('fat', 'heavy', 'plump', 'chubby', 'pot belly', 'paunch') ? 0.75 : has('thin', 'skinny', 'lean', 'slim') ? 0.15 : 0.4;
  spec.muscle = has('muscular', 'athletic', 'strong', 'bodybuilder') ? 0.85 : has('frail', 'weak') ? 0.1 : 0.4;
  spec.belly = has('pot belly', 'paunch', 'belly') ? 0.8 : 0.3;
  spec.skin = has('fair', 'pale', 'light-skinned', 'light skinned') ? 0.25 : has('dark', 'dusky', 'dark-skinned') ? 0.75 : 0.5;
  spec.hair = has('bald') ? 'none' : has('afro') ? 'afro' : has('curly', 'curls') ? 'curls' : has('hair bun', 'updo', 'hair in a bun') ? 'updo' : has('wavy hair', 'long wavy') ? 'waves' : has('fringe', 'bangs') ? (spec.sex ? 'fringe' : 'long fringe') : has('swept back', 'slicked back', 'swept-back', 'slicked-back') ? 'swept' : has('side parting', 'parted hair') ? 'parted' : has('braid', 'plait') ? 'braid' : has('ponytail') ? 'ponytail' : has('long hair', 'long-haired') ? 'long' : has('bob') ? 'bob' : has('crew cut', 'buzz', 'shaved') ? 'buzz' : has('short hair') ? 'short' : spec.sex ? 'short' : 'long';
  spec.hairColor = has('grey hair', 'gray hair', 'grey-haired', 'white hair', 'silver') || spec.age > 62 ? '#a9a49e' : has('blonde', 'blond') ? '#b89a62' : has('red hair', 'ginger') ? '#7a3420' : has('brown hair') ? '#4a3020' : '#16100c';
  spec.expression = Object.keys(EXPRESSIONS).find((e) => t.includes(e)) || (has('happy', 'cheerful', 'smiling') ? 'smile' : has('tired', 'sleepy') ? 'sleepy' : has('worried', 'sad', 'upset') ? 'sad' : has('angry', 'furious') ? 'angry' : 'neutral');
  // costume: pick catalog items whose label words appear, plus a sensible default per sex
  const bySlot = {};
  for (const c of catalog) {
    const words = c.label.split(' ').filter((w) => w.length > 3);
    const score = words.filter((w) => t.includes(w)).length;
    if (score && (!bySlot[c.slot] || score > bySlot[c.slot].score)) bySlot[c.slot] = { name: c.name, score };
  }
  if (has('beard', 'bearded')) bySlot.beard ||= { name: has('scruffy', 'stubble') ? 'wdg_scruffy_beard' : 'rehmanpolanski_beard_viking' };
  if (has('moustache', 'mustache')) bySlot.beard ||= { name: 'rehmanpolanski_moustache_viking' };
  if (has('glasses', 'spectacles', 'specs')) bySlot.glasses ||= { name: 'kwnet_at_optical_glasses' };
  if (has('suit', 'office', 'formal', 'businessman', 'lawyer', 'manager')) bySlot.suit ||= { name: spec.sex ? 'toigo_male_suit_tie_and_jacket' : 'toigo_female_suit' };
  if (has('dress', 'gown', 'frock')) bySlot.dress ||= { name: spec.age < 13 ? 'toigo_dress_with_tiered_skirt' : 'toigo_halter_dress_midi' };
  if (has('dhoti', 'lungi', 'harem')) bySlot.bottom ||= { name: 'toigo_harem_pants' };
  if (has('kimono', 'robe')) bySlot.suit ||= { name: 'mindfront_kimono' };
  if (!bySlot.suit && !bySlot.dress) {
    if (!bySlot.top) bySlot.top = { name: spec.sex ? 'namuhekam_male_polo_shirt' : 'toigo_basic_tucked_t-shirt' };
    if (!bySlot.bottom) bySlot.bottom = { name: spec.sex ? 'cortu_cargo_pants' : 'toigo_long_full_skirt' };
  }
  if (!bySlot.shoes && !has('barefoot')) bySlot.shoes = { name: spec.sex ? 'shoes03' : 'toigo_ballet_flats' };
  if (bySlot.suit) { delete bySlot.top; delete bySlot.bottom; delete bySlot.dress; }
  if (bySlot.dress) { delete bySlot.top; delete bySlot.bottom; }
  spec.wear = Object.values(bySlot).map((b) => b.name);
  spec.name = text.trim().split(/[,.]/)[0].slice(0, 40);
  return spec;
}

// ---------------------------------------------------------------- Claude (optional)
export async function askClaude({ key, model, system, prompt, tool }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model, max_tokens: 4000, system, tools: [tool], tool_choice: { type: 'tool', name: tool.name }, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  const use = j.content?.find((c) => c.type === 'tool_use');
  if (!use) throw new Error('no structured answer');
  return use.input;
}

export const CHARACTER_SYSTEM = `You are the character factory of a movie previsualisation tool. Turn the user's description into a character spec by calling make_character.
Bodies are realistic MakeHuman humans; ages 3-80. Pick costume items only from the catalogue in the schema (one per slot; a suit or dress replaces top and bottom).
Approximate costumes the catalogue lacks with the closest items plus tints (e.g. a white kurta: a long top or tunic tinted white; a saree or lungi: a long skirt or harem pants with a tint) and say what was approximated in notes.
Indian characters are the common case: choose the look (south/north Indian etc.) and skin that fit. Use grey hair for the elderly.`;
