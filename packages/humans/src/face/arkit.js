// ARKit's 52 face blendshapes, built from MakeHuman's 34 expression units (CC0).
// Each shape is a weighted sum of units, optionally masked to one side (L/R: the character's
// left is +x) or to the upper/lower lip (U/D, around the mouth joint).
// Eye-look shapes turn the eye bones instead (see face.js); tongueOut moves the tongue mesh.
export const ARKIT = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
  'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthLeft',
  'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker', 'mouthRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight',
  'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'noseSneerLeft', 'noseSneerRight', 'tongueOut',
];

// shape -> [[unit, weight, mask]]
const LR = (unit, w = 1) => [[[unit, w, 'L']], [[unit, w, 'R']]];
const both = (u, w = 1) => [[u, w, null]];
export const RECIPE = {
  browDownLeft: [['eyebrows-left-down', 1, null]], browDownRight: [['eyebrows-right-down', 1, null]],
  browInnerUp: [['eyebrows-left-inner-up', 1, null], ['eyebrows-right-inner-up', 1, null]],
  browOuterUpLeft: [['eyebrows-left-extern-up', 1, null]], browOuterUpRight: [['eyebrows-right-extern-up', 1, null]],
  cheekPuff: [['mouth-compression', 0.5, null], ['mouth-protusion', 0.35, null]],
  cheekSquintLeft: [['eye-left-slit', 0.45, null], ['mouth-corner-puller', 0.25, 'L']],
  cheekSquintRight: [['eye-right-slit', 0.45, null], ['mouth-corner-puller', 0.25, 'R']],
  eyeBlinkLeft: [['eye-left-closure', 1, null]], eyeBlinkRight: [['eye-right-closure', 1, null]],
  eyeSquintLeft: [['eye-left-slit', 1, null]], eyeSquintRight: [['eye-right-slit', 1, null]],
  eyeWideLeft: [['eye-left-opened-up', 1, null]], eyeWideRight: [['eye-right-opened-up', 1, null]],
  jawForward: [['mouth-protusion', 0.4, 'D']],
  jawOpen: both('mouth-open'),
  mouthClose: [['mouth-compression', 0.6, null]],
  mouthDimpleLeft: [['mouth-retraction', 1, 'L']], mouthDimpleRight: [['mouth-retraction', 1, 'R']],
  mouthFrownLeft: [['mouth-depression', 1, 'L']], mouthFrownRight: [['mouth-depression', 1, 'R']],
  mouthFunnel: [['mouth-pursing', 0.6, null], ['mouth-eversion', 0.5, null]],
  mouthLowerDownLeft: [['mouth-parling', 1, 'LD']], mouthLowerDownRight: [['mouth-parling', 1, 'RD']],
  mouthPressLeft: [['mouth-compression', 1, 'L']], mouthPressRight: [['mouth-compression', 1, 'R']],
  mouthPucker: [['mouth-pursing', 1, null]],
  mouthRollLower: [['mouth-compression', 0.8, 'D']], mouthRollUpper: [['mouth-compression', 0.8, 'U']],
  mouthShrugLower: [['mouth-elevation', 1, null]], mouthShrugUpper: [['mouth-upward-retraction', 0.4, null]],
  mouthSmileLeft: [['mouth-corner-puller', 1, 'L']], mouthSmileRight: [['mouth-corner-puller', 1, 'R']],
  mouthStretchLeft: [['mouth-depression-retraction', 1, 'L']], mouthStretchRight: [['mouth-depression-retraction', 1, 'R']],
  mouthUpperUpLeft: [['mouth-upward-retraction', 1, 'L']], mouthUpperUpRight: [['mouth-upward-retraction', 1, 'R']],
  noseSneerLeft: [['nose-left-elevation', 1, null], ['nose-left-dilatation', 0.5, null]],
  noseSneerRight: [['nose-right-elevation', 1, null], ['nose-right-dilatation', 0.5, null]],
  // no matching unit: built from geometry in face.js (mouth/jaw sideways) or left neutral
  mouthLeft: 'shift+x', mouthRight: 'shift-x', jawLeft: 'jaw+x', jawRight: 'jaw-x',
};

// Expression presets (ARKit weights). Names are what the factories and text prompts use.
export const EXPRESSIONS = {
  neutral: {},
  smile: { mouthSmileLeft: 0.75, mouthSmileRight: 0.75, cheekSquintLeft: 0.35, cheekSquintRight: 0.35, eyeSquintLeft: 0.15, eyeSquintRight: 0.15 },
  laugh: { mouthSmileLeft: 1, mouthSmileRight: 1, jawOpen: 0.45, cheekSquintLeft: 0.6, cheekSquintRight: 0.6, eyeSquintLeft: 0.45, eyeSquintRight: 0.45, browInnerUp: 0.2 },
  sad: { browInnerUp: 0.8, mouthFrownLeft: 0.6, mouthFrownRight: 0.6, mouthShrugLower: 0.35, eyeSquintLeft: 0.1, eyeSquintRight: 0.1, eyeLookDownLeft: 0.25, eyeLookDownRight: 0.25 },
  angry: { browDownLeft: 0.9, browDownRight: 0.9, noseSneerLeft: 0.4, noseSneerRight: 0.4, mouthPressLeft: 0.5, mouthPressRight: 0.5, eyeSquintLeft: 0.35, eyeSquintRight: 0.35, mouthFrownLeft: 0.3, mouthFrownRight: 0.3 },
  surprised: { browInnerUp: 0.9, browOuterUpLeft: 0.8, browOuterUpRight: 0.8, eyeWideLeft: 0.8, eyeWideRight: 0.8, jawOpen: 0.4, mouthFunnel: 0.2 },
  scared: { browInnerUp: 1, browOuterUpLeft: 0.4, browOuterUpRight: 0.4, eyeWideLeft: 1, eyeWideRight: 1, mouthStretchLeft: 0.6, mouthStretchRight: 0.6, jawOpen: 0.2 },
  disgusted: { noseSneerLeft: 0.8, noseSneerRight: 0.8, mouthUpperUpLeft: 0.6, mouthUpperUpRight: 0.6, browDownLeft: 0.4, browDownRight: 0.4, eyeSquintLeft: 0.4, eyeSquintRight: 0.4, mouthFrownLeft: 0.3, mouthFrownRight: 0.3 },
  thinking: { browDownLeft: 0.3, browInnerUp: 0.3, mouthPressLeft: 0.4, mouthRollLower: 0.2, eyeLookUpLeft: 0.35, eyeLookUpRight: 0.35, eyeLookOutLeft: 0.25, eyeLookInRight: 0.25 },
  smirk: { mouthSmileLeft: 0.6, mouthDimpleLeft: 0.3, browOuterUpLeft: 0.25, eyeSquintRight: 0.15 },
  pain: { browInnerUp: 0.7, browDownLeft: 0.5, browDownRight: 0.5, eyeSquintLeft: 0.8, eyeSquintRight: 0.8, mouthStretchLeft: 0.6, mouthStretchRight: 0.6, noseSneerLeft: 0.4, noseSneerRight: 0.4, jawOpen: 0.15 },
  shout: { jawOpen: 0.85, browDownLeft: 0.6, browDownRight: 0.6, mouthStretchLeft: 0.4, mouthStretchRight: 0.4, mouthUpperUpLeft: 0.4, mouthUpperUpRight: 0.4, eyeSquintLeft: 0.3, eyeSquintRight: 0.3 },
  sleepy: { eyeBlinkLeft: 0.6, eyeBlinkRight: 0.6, browInnerUp: 0.15, jawOpen: 0.05 },
  kiss: { mouthPucker: 1, eyeBlinkLeft: 0.7, eyeBlinkRight: 0.7 },
  tongue: { jawOpen: 0.5, tongueOut: 1, eyeSquintLeft: 0.3, eyeSquintRight: 0.3 },
};
