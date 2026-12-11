// v0.6 moves: authored key poses with timing windows (Dark Souls style), followed by the muscles.
// Coordinates are in the fighter's root frame for a 1.0-height fighter: x = left, y = up (absolute height),
// z = forward. h = weapon hand (the grip), b = blade / haft direction (out of the fist), tw = trunk twist
// (+ = right shoulder forward), ln = trunk lean forward, dp = pelvis drop (m), l = off hand.
// A key with `aim` is re-aimed at runtime so the weapon's sweet spot meets the named target on the opponent.
// Phases: windup until active[0], active until active[1], then recovery. adv = an entry step taken with the blow
// (the root moves d metres over [t0, t1]; the feet step to keep up).
// Timings are from the reference clips (REFERENCE_footage.md): the mace strikes ~0.2 s from the chamber, a cut
// ~0.15-0.25 s from its top; wind-ups are short and compact.

export const GUARDS = {
  sword: { h: [-0.12, 1.14, 0.32], b: [0.38, 0.8, 0.47], l: [0.2, 1.08, 0.22], tw: 0.12, ln: 0.08, pole: [-0.6, -1, -0.2] },
  mace: { h: [-0.26, 1.2, 0.26], b: [-0.13, 0.96, -0.24], l: [0.16, 1.22, 0.34], tw: -0.05, ln: 0.12, pole: [-0.3, -1, 0] },
  // v0.9b two-handed: the greatsword in a middle guard, point at his face (both hands near the centreline); the lance
  // low, right hand at the hip, point at his chest (the left hand is put on the haft at runtime)
  greatsword: { h: [-0.06, 1.1, 0.3], b: [0.12, 0.6, 0.79], l: [0.0, 1.0, 0.22], tw: 0.05, ln: 0.08, pole: [-0.6, -1, -0.2] },
  lance: { h: [0.0, 1.04, 0.06], b: [0.06, 0.16, 0.98], l: [0.05, 1.14, 0.5], tw: -0.3, ln: 0.08, pole: [-0.7, -1, -0.3] },
  // v0.9c crossbow carried ready at the chest, nose up a little, left hand under the fore-stock (put there at runtime);
  // the aim and spanning poses are built at runtime (src/v6/ranged.js XB)
  crossbow: { h: [-0.1, 1.18, 0.24], b: [0.12, 0.3, 0.95], l: [0.05, 1.2, 0.5], tw: -0.2, ln: 0.06, pole: [-0.7, -1, -0.3] },
  none: { h: [-0.14, 1.25, 0.3], b: [0, 0.3, 1], l: [0.14, 1.25, 0.32], tw: 0, ln: 0.1, pole: [-0.7, -1, -0.2] },
  // v0.11 a bow carried low in front, arrow pointing at the ground ahead (the string hand on it at runtime)
  bow: { h: [-0.12, 1.08, 0.36], b: [0.1, -0.25, 0.96], l: [0.05, 1.12, 0.1], tw: -0.25, ln: 0.05, pole: [-0.7, -1, -0.3] },
};

export const MOVES = {
  sword: {
    // diagonal descending cut from the right shoulder (oberhau)
    cutHigh: { reach: 1.05, cost: 0.2, poise: 0.3, active: [0.36, 0.56], adv: [0.2, 0.5, 0.36], end: 1.20, target: 'head', alt: ['arm'],
      keys: [
        { t: 0.28, h: [-0.24, 1.48, 0.12], b: [-0.35, 0.8, -0.5], tw: 0.3, ln: 0.02 },
        { t: 0.38, h: [-0.12, 1.5, 0.3], b: [0.36, 0.91, 0.2], tw: 0.15, ln: 0.08 },
        { t: 0.46, h: [-0.02, 1.3, 0.48], b: [0.14, 0.71, 0.69], tw: -0.15, ln: 0.16, dp: 0.03, aim: true },
        { t: 0.56, h: [0.1, 1.05, 0.4], b: [0.77, -0.06, 0.64], tw: -0.3, ln: 0.2, dp: 0.04 },
        { t: 0.87, h: [0.0, 1.05, 0.32], b: [0.43, 0.6, 0.68], tw: -0.1, ln: 0.12 },
      ] },
    // straight thrust with a step (the point leads)
    // (v0.7d: alt targets: the brain may aim the same blow at a gap in his armour: the forearm of his weapon arm,
    // the nearest target and bare under most armour; the thrust's keys can't reach down to the belly)
    thrust: { reach: 1.15, cost: 0.15, poise: 0.2, active: [0.26, 0.5], adv: [0.12, 0.42, 0.42], end: 1.05, target: 'chest', alt: ['arm'],
      keys: [
        { t: 0.2, h: [-0.16, 1.18, 0.2], b: [0.25, 0.62, 0.75], tw: 0.25, ln: 0.04 },
        { t: 0.38, h: [-0.05, 1.3, 0.54], b: [0.03, 0.51, 0.86], tw: 0.35, ln: 0.2, dp: 0.05, aim: true },
        { t: 0.48, h: [-0.05, 1.3, 0.54], b: [0.03, 0.51, 0.86], tw: 0.35, ln: 0.2, dp: 0.05 },
        { t: 0.78, h: [-0.12, 1.16, 0.38], b: [0.26, 0.79, 0.55], tw: 0.15, ln: 0.1 },
      ] },
    // rising-to-level cut at the lead leg
    cutLow: { reach: 1.0, cost: 0.18, poise: 0.25, active: [0.34, 0.54], adv: [0.18, 0.46, 0.22], end: 1.15, target: 'thigh',
      keys: [
        { t: 0.26, h: [-0.38, 1.25, 0.05], b: [-0.52, 0.82, -0.22], tw: 0.35, ln: 0.05 },
        { t: 0.36, h: [-0.2, 1.15, 0.3], b: [-0.07, 0.43, 0.9], tw: 0.1, ln: 0.18, dp: 0.04 },
        { t: 0.44, h: [0.0, 0.98, 0.45], b: [0.56, -0.42, 0.72], tw: -0.2, ln: 0.3, dp: 0.08, aim: true },
        { t: 0.54, h: [0.15, 0.95, 0.32], b: [0.97, -0.05, 0.24], tw: -0.35, ln: 0.3, dp: 0.08 },
        { t: 0.86, h: [-0.04, 1.08, 0.32], b: [0.34, 0.73, 0.59], tw: 0, ln: 0.14 },
      ] },
    // downward thrust at a fallen opponent
    down: { reach: 1.0, cost: 0.15, poise: 0.2, active: [0.32, 0.58], end: 1.20, target: 'downChest', down: true,
      keys: [
        { t: 0.26, h: [-0.14, 1.45, 0.24], b: [-0.52, -0.37, 0.77], tw: 0.2, ln: 0.1 },
        { t: 0.44, h: [-0.08, 1.02, 0.4], b: [0.22, -0.45, 0.87], tw: 0.2, ln: 0.45, dp: 0.15, aim: true },
        { t: 0.56, h: [-0.08, 1.0, 0.4], b: [0.22, -0.45, 0.87], tw: 0.2, ln: 0.45, dp: 0.15 },
        { t: 0.90, h: [-0.1, 1.12, 0.36], b: [0.25, 0.74, 0.63], tw: 0.1, ln: 0.15 },
      ] },
  },
  mace: {
    // overhead smash from the shoulder chamber
    smash: { reach: 0.95, cost: 0.22, poise: 0.4, active: [0.3, 0.5], adv: [0.15, 0.45, 0.3], end: 1.15, target: 'head',
      keys: [
        { t: 0.22, h: [-0.24, 1.52, 0.1], b: [0.42, 0.26, -0.87], tw: 0.2, ln: 0.0 },
        { t: 0.32, h: [-0.12, 1.6, 0.26], b: [0.17, 0.92, -0.34], tw: 0.05, ln: 0.1 },
        { t: 0.4, h: [-0.02, 1.3, 0.48], b: [0.23, 0.35, 0.91], tw: -0.15, ln: 0.2, dp: 0.04, aim: true },
        { t: 0.5, h: [0.04, 1.0, 0.4], b: [0.38, -0.44, 0.81], tw: -0.25, ln: 0.25, dp: 0.05 },
        { t: 0.84, h: [-0.22, 1.22, 0.24], b: [-0.09, 0.99, -0.1], tw: -0.05, ln: 0.14 },
      ] },
    // forehand hook at the head / shoulder
    hook: { reach: 0.95, cost: 0.2, poise: 0.35, active: [0.3, 0.5], adv: [0.12, 0.42, 0.25], end: 1.10, target: 'head',
      keys: [
        { t: 0.2, h: [-0.38, 1.2, 0.05], b: [-0.52, 0.82, -0.22], tw: 0.35, ln: 0.04 },
        { t: 0.32, h: [-0.3, 1.3, 0.28], b: [-0.4, 0.91, 0.1], tw: 0.15, ln: 0.1 },
        { t: 0.4, h: [-0.02, 1.34, 0.48], b: [0.66, 0.56, 0.5], tw: -0.25, ln: 0.15, dp: 0.03, aim: true },
        { t: 0.5, h: [0.18, 1.28, 0.3], b: [0.78, 0.56, -0.26], tw: -0.4, ln: 0.15, dp: 0.03 },
        { t: 0.82, h: [-0.12, 1.3, 0.15], b: [-0.39, 0.81, -0.43], tw: -0.1, ln: 0.12 },
      ] },
    // low swing at the lead knee
    low: { reach: 0.9, cost: 0.2, poise: 0.3, active: [0.3, 0.5], adv: [0.12, 0.42, 0.2], end: 1.15, target: 'shin',
      keys: [
        { t: 0.22, h: [-0.38, 1.28, 0.05], b: [-0.3, 0.91, -0.3], tw: 0.3, ln: 0.05 },
        { t: 0.33, h: [-0.25, 1.1, 0.3], b: [-0.25, 0.15, 0.96], tw: 0.1, ln: 0.25, dp: 0.06 },
        { t: 0.41, h: [0.0, 0.92, 0.42], b: [0.84, -0.12, 0.52], tw: -0.25, ln: 0.35, dp: 0.1, aim: true },
        { t: 0.5, h: [0.12, 0.98, 0.3], b: [0.98, 0.16, 0.12], tw: -0.4, ln: 0.3, dp: 0.1 },
        { t: 0.84, h: [-0.14, 1.25, 0.15], b: [-0.16, 0.98, -0.09], tw: -0.1, ln: 0.14 },
      ] },
    down: { reach: 0.95, cost: 0.18, poise: 0.3, active: [0.32, 0.56], end: 1.20, target: 'downChest', down: true,
      keys: [
        { t: 0.24, h: [-0.2, 1.55, 0.12], b: [0.49, 0.67, -0.56], tw: 0.15, ln: 0.05 },
        { t: 0.44, h: [-0.04, 1.0, 0.45], b: [0.22, -0.54, 0.81], tw: -0.1, ln: 0.45, dp: 0.15, aim: true },
        { t: 0.56, h: [-0.04, 1.0, 0.4], b: [0.22, -0.63, 0.75], tw: -0.1, ln: 0.45, dp: 0.15 },
        { t: 0.92, h: [-0.16, 1.3, 0.12], b: [-0.3, 0.67, -0.68], tw: 0, ln: 0.15 },
      ] },
  },
  // v0.9b greatsword: the sword's cuts and thrust, bigger and slower (wind-ups ~25% longer, more reach, more stamina;
  // a two-handed blow carries ~2x a one-handed sword's energy and stands its ground in a clash)
  greatsword: {
    cutHigh: { reach: 1.3, cost: 0.27, poise: 0.45, active: [0.44, 0.66], adv: [0.24, 0.6, 0.4], end: 1.45, target: 'head', alt: ['arm'],
      keys: [
        { t: 0.32, h: [-0.18, 1.5, 0.08], b: [-0.3, 0.82, -0.49], tw: 0.35, ln: 0.0 },
        { t: 0.46, h: [-0.08, 1.52, 0.28], b: [0.3, 0.93, 0.2], tw: 0.15, ln: 0.08 },
        { t: 0.56, h: [0.0, 1.32, 0.46], b: [0.12, 0.7, 0.7], tw: -0.15, ln: 0.18, dp: 0.04, aim: true },
        { t: 0.66, h: [0.08, 1.05, 0.4], b: [0.7, -0.1, 0.7], tw: -0.3, ln: 0.22, dp: 0.05 },
        { t: 1.05, h: [-0.04, 1.08, 0.3], b: [0.3, 0.6, 0.74], tw: -0.05, ln: 0.12 },
      ] },
    thrust: { reach: 1.4, cost: 0.2, poise: 0.3, active: [0.32, 0.58], adv: [0.14, 0.5, 0.45], end: 1.2, target: 'chest', alt: ['arm', 'belly'],
      keys: [
        { t: 0.24, h: [-0.1, 1.12, 0.14], b: [0.12, 0.45, 0.88], tw: 0.25, ln: 0.04 },
        { t: 0.44, h: [-0.03, 1.22, 0.5], b: [0.02, 0.3, 0.95], tw: 0.3, ln: 0.2, dp: 0.05, aim: true },
        { t: 0.56, h: [-0.03, 1.22, 0.5], b: [0.02, 0.3, 0.95], tw: 0.3, ln: 0.2, dp: 0.05 },
        { t: 0.92, h: [-0.06, 1.12, 0.32], b: [0.12, 0.6, 0.79], tw: 0.1, ln: 0.1 },
      ] },
    cutLow: { reach: 1.25, cost: 0.24, poise: 0.35, active: [0.42, 0.64], adv: [0.2, 0.55, 0.3], end: 1.4, target: 'thigh',
      keys: [
        { t: 0.3, h: [-0.3, 1.3, 0.05], b: [-0.45, 0.85, -0.25], tw: 0.35, ln: 0.05 },
        { t: 0.44, h: [-0.15, 1.15, 0.3], b: [-0.07, 0.43, 0.9], tw: 0.1, ln: 0.18, dp: 0.04 },
        { t: 0.54, h: [0.0, 0.98, 0.44], b: [0.56, -0.42, 0.72], tw: -0.2, ln: 0.3, dp: 0.08, aim: true },
        { t: 0.64, h: [0.12, 0.95, 0.32], b: [0.97, -0.05, 0.24], tw: -0.35, ln: 0.3, dp: 0.08 },
        { t: 1.02, h: [-0.04, 1.08, 0.3], b: [0.3, 0.6, 0.74], tw: 0, ln: 0.14 },
      ] },
    down: { reach: 1.15, cost: 0.18, poise: 0.25, active: [0.36, 0.62], end: 1.3, target: 'downChest', down: true,
      keys: [
        { t: 0.3, h: [-0.1, 1.48, 0.22], b: [-0.4, -0.37, 0.84], tw: 0.2, ln: 0.1 },
        { t: 0.48, h: [-0.05, 1.05, 0.42], b: [0.15, -0.5, 0.85], tw: 0.2, ln: 0.45, dp: 0.15, aim: true },
        { t: 0.6, h: [-0.05, 1.02, 0.42], b: [0.15, -0.5, 0.85], tw: 0.2, ln: 0.45, dp: 0.15 },
        { t: 0.98, h: [-0.06, 1.1, 0.32], b: [0.12, 0.6, 0.79], tw: 0.1, ln: 0.15 },
      ] },
  },
  // v0.9b lance on foot: thrusts from the hip (the rear hand drives, the front hand guides), high at the face, low at
  // the lead leg; the point keeps him 2 m off, but inside it the lance has nothing (the man gives ground)
  lance: {
    thrust: { reach: 2.15, cost: 0.15, poise: 0.25, active: [0.26, 0.48], adv: [0.12, 0.42, 0.3], end: 0.95, target: 'chest', alt: ['belly', 'arm'],
      keys: [
        { t: 0.18, h: [-0.03, 1.0, -0.08], b: [0.05, 0.14, 0.99], tw: -0.40, ln: 0.04 },
        { t: 0.36, h: [0.07, 1.08, 0.4], b: [0.02, 0.1, 1.0], tw: -0.32, ln: 0.2, dp: 0.05, aim: true },
        { t: 0.46, h: [0.07, 1.08, 0.4], b: [0.02, 0.1, 1.0], tw: -0.32, ln: 0.2, dp: 0.05 },
        { t: 0.74, h: [0.00, 1.0, 0.06], b: [0.06, 0.16, 0.98], tw: -0.36, ln: 0.1 },
      ] },
    thrustHigh: { reach: 2.1, cost: 0.16, poise: 0.25, active: [0.28, 0.5], adv: [0.12, 0.44, 0.3], end: 1.0, target: 'head',
      keys: [
        { t: 0.2, h: [-0.03, 1.12, -0.06], b: [0.05, 0.3, 0.95], tw: -0.40, ln: 0.04 },
        { t: 0.38, h: [0.07, 1.22, 0.38], b: [0.02, 0.24, 0.97], tw: -0.32, ln: 0.18, dp: 0.03, aim: true },
        { t: 0.48, h: [0.07, 1.22, 0.38], b: [0.02, 0.24, 0.97], tw: -0.32, ln: 0.18, dp: 0.03 },
        { t: 0.78, h: [0.00, 1.0, 0.06], b: [0.06, 0.16, 0.98], tw: -0.36, ln: 0.1 },
      ] },
    thrustLow: { reach: 2.05, cost: 0.15, poise: 0.2, active: [0.28, 0.5], adv: [0.12, 0.44, 0.25], end: 1.0, target: 'thigh',
      keys: [
        { t: 0.2, h: [-0.03, 0.95, -0.06], b: [0.05, -0.05, 1.0], tw: -0.40, ln: 0.08 },
        { t: 0.38, h: [0.07, 0.95, 0.38], b: [0.02, -0.22, 0.97], tw: -0.32, ln: 0.25, dp: 0.06, aim: true },
        { t: 0.48, h: [0.07, 0.95, 0.38], b: [0.02, -0.22, 0.97], tw: -0.32, ln: 0.25, dp: 0.06 },
        { t: 0.78, h: [0.00, 1.0, 0.06], b: [0.06, 0.16, 0.98], tw: -0.36, ln: 0.1 },
      ] },
    down: { reach: 2.0, cost: 0.14, poise: 0.2, active: [0.3, 0.54], end: 1.05, target: 'downChest', down: true,
      keys: [
        { t: 0.22, h: [-0.01, 1.3, 0.0], b: [0.04, -0.3, 0.95], tw: -0.39, ln: 0.1 },
        { t: 0.42, h: [0.07, 1.15, 0.36], b: [0.02, -0.45, 0.89], tw: -0.32, ln: 0.3, dp: 0.1, aim: true },
        { t: 0.52, h: [0.07, 1.15, 0.36], b: [0.02, -0.45, 0.89], tw: -0.32, ln: 0.3, dp: 0.1 },
        { t: 0.84, h: [0.00, 1.0, 0.06], b: [0.06, 0.16, 0.98], tw: -0.36, ln: 0.1 },
      ] },
  },
};
// v0.9c a crossbow in close is a club: an overhead smash with the bow end (both hands on it) and a ram with the nose
moveCrossbow();
MOVES.bow = MOVES.crossbow; // (an archer caught in close swings the bow: v0.11)
function moveCrossbow() {
  MOVES.crossbow = {
    smash: { reach: 0.85, cost: 0.24, poise: 0.35, active: [0.36, 0.56], adv: [0.18, 0.5, 0.28], end: 1.25, target: 'head', alt: ['chest'],
      keys: [
        { t: 0.26, h: [-0.16, 1.5, 0.06], b: [0.2, 0.7, -0.68], tw: 0.1, ln: 0.0 },
        { t: 0.38, h: [-0.08, 1.58, 0.22], b: [0.1, 0.95, -0.28], tw: 0.0, ln: 0.1 },
        { t: 0.46, h: [-0.02, 1.32, 0.42], b: [0.1, 0.4, 0.91], tw: -0.15, ln: 0.2, dp: 0.04, aim: true },
        { t: 0.56, h: [0.0, 1.05, 0.38], b: [0.15, -0.45, 0.88], tw: -0.2, ln: 0.25, dp: 0.05 },
        { t: 0.92, h: [-0.1, 1.18, 0.24], b: [0.12, 0.3, 0.95], tw: -0.2, ln: 0.1 },
      ] },
    ram: { reach: 0.8, cost: 0.16, poise: 0.3, active: [0.26, 0.46], adv: [0.12, 0.42, 0.3], end: 1.0, target: 'chest', alt: ['head'],
      keys: [
        { t: 0.18, h: [-0.12, 1.2, 0.08], b: [0.1, 0.25, 0.96], tw: -0.05, ln: 0.04 },
        { t: 0.36, h: [-0.04, 1.3, 0.46], b: [0.05, 0.2, 0.98], tw: -0.25, ln: 0.22, dp: 0.05, aim: true },
        { t: 0.46, h: [-0.04, 1.3, 0.46], b: [0.05, 0.2, 0.98], tw: -0.25, ln: 0.22, dp: 0.05 },
        { t: 0.78, h: [-0.1, 1.18, 0.24], b: [0.12, 0.3, 0.95], tw: -0.2, ln: 0.1 },
      ] },
    down: { reach: 0.9, cost: 0.18, poise: 0.3, active: [0.34, 0.58], end: 1.2, target: 'downChest', down: true,
      keys: [
        { t: 0.26, h: [-0.12, 1.55, 0.12], b: [0.15, 0.75, -0.64], tw: 0.05, ln: 0.05 },
        { t: 0.46, h: [-0.04, 1.02, 0.42], b: [0.12, -0.6, 0.79], tw: -0.1, ln: 0.45, dp: 0.15, aim: true },
        { t: 0.58, h: [-0.04, 1.0, 0.4], b: [0.12, -0.65, 0.75], tw: -0.1, ln: 0.45, dp: 0.15 },
        { t: 0.95, h: [-0.1, 1.18, 0.24], b: [0.12, 0.3, 0.95], tw: -0.2, ln: 0.12 },
      ] },
  };
}
// parry: built at runtime from the incoming weapon (see Puppet.parryPose); these are only its timings
export const PARRY = { t: 0.16, hold: 0.32, end: 0.85, cost: 0.1 };
// target points on the opponent: body part, height fraction along it
export const TARGETS = { head: ['head', 0], chest: ['chest', 0], belly: ['pelvis', 0], arm: ['forearm', 0], thigh: ['thigh', 0], shin: ['shin', 0], downChest: ['chest', 0] };
// v0.11 body types: a move set with each blow's reach scaled for the fighter's size (arm and entry step scale with
// height, the weapon doesn't). The entry step itself is scaled where it is walked (puppet locomote), so adv stays.
const SCALED = new Map();
export function movesFor(f) {
  const kind = f && f.weapon ? f.weapon.kind : 'none', base = MOVES[kind];
  const hs = (f && f.body && f.body.hs) || 1;
  const add = (f && f.weapon && f.weapon.def.reachAdd) || 0;
  if (!base || (Math.abs(hs - 1) < 0.02 && !add)) return base;
  const key = kind + ':' + hs.toFixed(2) + ':' + add;
  let s = SCALED.get(key);
  if (!s) {
    s = {};
    for (const [n, m] of Object.entries(base)) s[n] = { ...m, reach: Math.max(0.5, m.reach + (0.7 + (m.adv ? m.adv[2] : 0)) * (hs - 1) + add) };
    SCALED.set(key, s);
  }
  return s;
}
