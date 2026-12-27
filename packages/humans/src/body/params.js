// Body parameters, presets, and the age/sex proportion model.
// Units: metres. Character faces +Z, up +Y, its left is +X.

export const PRESETS = {
  male:   { age: 30, sex: 1, height: 1.72, fat: 0.35, muscle: 0.5, breast: 0.0, hips: 0.5, shoulders: 0.55, belly: 0.3, skin: 0.55, hair: 'short', hairColor: '#1b1410', seed: 11 },
  female: { age: 28, sex: 0, height: 1.60, fat: 0.4, muscle: 0.3, breast: 0.5, hips: 0.6, shoulders: 0.45, belly: 0.2, skin: 0.45, hair: 'ponytail', hairColor: '#160f0b', seed: 23 },
  boy:    { age: 8, sex: 1, height: 1.27, fat: 0.35, muscle: 0.2, breast: 0.0, hips: 0.5, shoulders: 0.5, belly: 0.35, skin: 0.5, hair: 'short', hairColor: '#120d0a', seed: 37 },
  girl:   { age: 7, sex: 0, height: 1.21, fat: 0.35, muscle: 0.2, breast: 0.0, hips: 0.5, shoulders: 0.5, belly: 0.35, skin: 0.4, hair: 'long', hairColor: '#140e0a', seed: 41 },
};

// Indian skin-tone ramp (sRGB), light -> deep. `skin` param 0..1 samples it.
export const SKIN_RAMP = ['#f1c9a5', '#e2b088', '#cf9a70', '#b98157', '#9c6840', '#7d4f2e', '#5e3a22', '#45291a'];

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

function table(age, pts) { // piecewise-linear lookup [[age, v], ...]
  if (age <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (age <= pts[i][0]) { const [a0, v0] = pts[i - 1], [a1, v1] = pts[i]; return lerp(v0, v1, (age - a0) / (a1 - a0)); }
  }
  return pts[pts.length - 1][1];
}

// Average height for age/sex (Indian growth references, rounded), used when the
// user picks "auto" height after changing age.
export function defaultHeight(age, sex) {
  const m = table(age, [[3, 0.95], [6, 1.15], [9, 1.32], [12, 1.48], [15, 1.63], [18, 1.70], [60, 1.70]]);
  const f = table(age, [[3, 0.94], [6, 1.14], [9, 1.31], [12, 1.48], [15, 1.55], [18, 1.57], [60, 1.57]]);
  return lerp(f, m, sex);
}

// Resolve user params into proportion numbers. Everything downstream reads `P`.
export function resolve(u) {
  const age = clamp(u.age, 3, 80);
  const H = u.height;
  const grow = smooth(3, 18, age);            // 0 toddler .. 1 adult
  const mature = smooth(10, 17, age);         // puberty: sexual dimorphism
  const sx = lerp(0.5, u.sex, mature);        // kids are nearly androgynous
  const male = sx, female = 1 - sx;
  const fat = clamp(u.fat, 0, 1), mus = clamp(u.muscle, 0, 1) * lerp(0.4, 1, mature);
  const headsTall = table(age, [[3, 4.9], [6, 5.6], [9, 6.0], [12, 6.5], [15, 7.0], [18, 7.35], [80, 7.35]]);
  const headH = H / headsTall;

  const P = {
    age, H, grow, mature, male, female, fat, mus, headH, headsTall,
    breast: clamp(u.breast, 0, 1) * female * mature,
    belly: clamp(u.belly, 0, 1),
    hipsW: clamp(u.hips, 0, 1),
    shouldersW: clamp(u.shoulders, 0, 1),
  };
  const fatW = lerp(0.85, 1.35, fat);         // girth multiplier for soft tissue
  P.fatW = fatW;

  // Vertical landmarks
  P.top = H;
  P.chinY = H - headH;
  P.neckLen = headH * lerp(0.30, 0.42, grow);
  P.neckBaseY = P.chinY - P.neckLen * 0.62;   // sternal notch height
  P.shoulderY = P.neckBaseY - headH * 0.17;   // glenohumeral joint centre
  P.hipY = H * lerp(0.425, 0.50, grow);       // hip joint centre
  P.kneeY = P.hipY * 0.535;
  P.ankleY = H * lerp(0.048, 0.043, grow);
  P.hipsBoneY = P.hipY + H * 0.025;
  P.torso = P.neckBaseY - P.hipsBoneY;
  P.waistY = P.hipsBoneY + P.torso * lerp(0.36, 0.40, female);
  P.headJointY = P.chinY + headH * 0.22;

  // Widths (half-widths, joint centres)
  P.shoulderX = H * lerp(0.094, lerp(0.096, 0.108, male), grow) * lerp(0.93, 1.07, P.shouldersW);
  P.hipX = H * lerp(0.050, lerp(0.056, 0.050, male), grow) * lerp(0.95, 1.06, P.hipsW);
  P.ankleX = P.hipX + H * 0.012;

  // Limb lengths
  const armK = lerp(0.95, 1.0, grow);
  P.upperArm = H * 0.186 * armK;
  P.foreArm = H * 0.146 * armK;
  P.hand = H * lerp(0.112, 0.108, grow);
  P.footL = H * lerp(0.158, 0.150, grow) * lerp(0.95, 1.03, male);
  P.armAbduct = 48 * Math.PI / 180;           // A-pose angle from vertical

  // Girths (radii)
  P.thighR = H * 0.050 * fatW * lerp(0.97, 1.03, mus) * lerp(1.04, 0.96, male);
  P.kneeR = H * 0.0275 * lerp(0.95, 1.08, fat);
  P.calfR = H * 0.032 * lerp(0.92, 1.18, fat) * lerp(0.96, 1.06, mus);
  P.ankleR = H * 0.0145;
  P.upperArmR = H * 0.026 * lerp(0.88, 1.25, fat) * lerp(0.93, 1.2, mus * male + mus * 0.4);
  P.elbowR = H * 0.0195;
  P.foreArmR = H * 0.022 * lerp(0.93, 1.12, mus) * lerp(0.95, 1.08, fat);
  P.wristR = H * 0.0118 * lerp(0.95, 1.08, male);
  P.neckR = H * lerp(0.036, lerp(0.029, 0.035, male), grow) * lerp(0.95, 1.1, fat);

  P.waistHalfW = H * lerp(0.078, lerp(0.071, 0.083, male), grow) * fatW;
  P.waistHalfD = H * lerp(0.062, lerp(0.050, 0.056, male), grow) * lerp(0.9, 1.45, fat);
  P.pelvisHalfW = H * lerp(0.085, lerp(0.098, 0.088, male), grow) * lerp(0.94, 1.08, P.hipsW) * lerp(0.92, 1.18, fat);
  P.pelvisHalfD = H * lerp(0.062, 0.062, male) * lerp(0.9, 1.25, fat);
  P.chestHalfW = H * lerp(0.082, lerp(0.080, 0.092, male), grow) * lerp(0.95, 1.12, fat) * lerp(0.96, 1.05, mus);
  P.chestHalfD = H * lerp(0.064, lerp(0.058, 0.064, male), grow) * lerp(0.95, 1.18, fat);
  return P;
}

// Small deterministic RNG for per-character variation.
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296); };
}
