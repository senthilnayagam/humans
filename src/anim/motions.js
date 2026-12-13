// The motion-capture library as the app presents it: every clip beyond the basic gait, grouped,
// labelled, with the words the offline scene parser recognises. Clip data itself is in
// public/mocap (tools/mocap/clips.json lists the files; Mixamo clips, Adobe's terms).
//   kind 'act'   full-body action, played with Character.setAct(name)   (seated: hips on a seat)
//   kind 'walk'  a walking style replacing the normal walk, Character.setWalkStyle(name)
//   kind 'dance' joins the dance pool (state 'dance' picks one per character)
export const MOTION_GROUPS = [
  ['Talk & gesture', ['talk', 'argue', 'phone', 'texting', 'point', 'clap', 'thumbs_up', 'shrug', 'bow', 'salute', 'greet', 'raise_hand', 'think']],
  ['Emotion', ['laugh', 'cry', 'angry', 'yell', 'victory', 'cheer', 'defeated', 'sad_idle', 'nervous']],
  ['Actions', ['look_around', 'pick_up', 'drink', 'fight_idle', 'punch']],
  ['Kneel & lie', ['kneel', 'pray', 'sleep']],
  ['Seated', ['sit_idle', 'sit_talk', 'sit_clap', 'sit_cheer', 'sit_laugh', 'sit_disapprove', 'type']],
];
export const WALK_STYLES = ['walk_old', 'walk_happy', 'walk_sad', 'walk_sneak', 'walk_drunk', 'walk_injured', 'walk_texting'];

export const MOTION_LABEL = {
  talk: 'talking', argue: 'arguing', phone: 'on the phone', texting: 'texting', point: 'pointing', clap: 'clapping', thumbs_up: 'thumbs up', shrug: 'shrug', bow: 'bow', salute: 'salute', greet: 'greeting', raise_hand: 'raise hand', think: 'thinking',
  laugh: 'laughing', cry: 'crying', angry: 'angry', yell: 'yelling', victory: 'victory', cheer: 'fist pump', defeated: 'defeated', sad_idle: 'sad', nervous: 'nervous',
  look_around: 'look around', pick_up: 'pick up', drink: 'drinking', fight_idle: 'fight stance', punch: 'punch',
  kneel: 'kneel', pray: 'praying', sleep: 'sleeping (floor)',
  sit_idle: 'sit', sit_talk: 'sit & talk', sit_clap: 'sit & clap', sit_cheer: 'sit & cheer', sit_laugh: 'sit & laugh', sit_disapprove: 'sit & disapprove', type: 'typing (seated)',
  walk_old: 'old', walk_happy: 'happy', walk_sad: 'sad', walk_sneak: 'sneaking', walk_drunk: 'drunk', walk_injured: 'injured (limp)', walk_texting: 'texting',
};

// words in a scene description -> clip (offline parser; first match wins, so order matters)
export const MOTION_WORDS = [
  [/argu/, 'argue'], [/\b(phone|call(s|ing)?)\b/, 'phone'], [/\btext/, 'texting'], [/point/, 'point'], [/\bclap/, 'clap'],
  [/thumbs?[- ]up/, 'thumbs_up'], [/shrug/, 'shrug'], [/\bbows?\b|\bbowing/, 'bow'], [/salut/, 'salute'], [/greet|namaste|hello/, 'greet'],
  [/raises? (a |his |her )?hand/, 'raise_hand'], [/think|ponder/, 'think'], [/\bcr(y|ies|ying)\b|\bweep/, 'cry'], [/angry|furious/, 'angry'],
  [/yell|shout|scream/, 'yell'], [/celebrat|victor|wins?\b/, 'victory'], [/fist pump|cheer/, 'cheer'], [/defeat|frustrat|loses?\b/, 'defeated'],
  [/\bsad\b|upset/, 'sad_idle'], [/nervous|anxious/, 'nervous'], [/looks? around/, 'look_around'], [/picks? up/, 'pick_up'], [/drink/, 'drink'],
  [/punch|hits?\b/, 'punch'], [/fight|box/, 'fight_idle'], [/pray/, 'pray'], [/sleep|lies down|asleep/, 'sleep'],
  [/types?\b|typing|computer/, 'type'], [/\btalk|speak|says?\b|chat/, 'talk'],
];
export const WALK_WORDS = [[/old|elderly|shuffl/, 'walk_old'], [/sneak|tiptoe|creep/, 'walk_sneak'], [/drunk|stagger/, 'walk_drunk'], [/limp|injur|hurt/, 'walk_injured'], [/happ|cheerful|bounc/, 'walk_happy'], [/sad|gloom|dejected/, 'walk_sad'], [/texting/, 'walk_texting']];
