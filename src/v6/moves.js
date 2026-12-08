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
  sword: { h: [-0.12, 1.14, 0.36], b: [0.08, 0.5, 1], l: [0.14, 1.02, 0.14], tw: 0.12, ln: 0.08, pole: [-0.6, -1, -0.2] },
  mace: { h: [-0.2, 1.22, 0.22], b: [-0.1, 0.75, -0.65], l: [0.16, 1.22, 0.34], tw: -0.05, ln: 0.12, pole: [-0.3, -1, 0] },
  none: { h: [-0.14, 1.25, 0.3], b: [0, 0.3, 1], l: [0.14, 1.25, 0.32], tw: 0, ln: 0.1, pole: [-0.7, -1, -0.2] },
};

export const MOVES = {
  sword: {
    // diagonal descending cut from the right shoulder (oberhau)
    cutHigh: { reach: 1.05, cost: 0.2, poise: 0.3, active: [0.36, 0.56], adv: [0.2, 0.5, 0.28], end: 1.20, target: 'head',
      keys: [
        { t: 0.28, h: [-0.2, 1.56, 0.04], b: [-0.35, 0.8, -0.5], tw: 0.3, ln: 0.02 },
        { t: 0.38, h: [-0.12, 1.5, 0.3], b: [-0.15, 0.85, 0.5], tw: 0.15, ln: 0.08 },
        { t: 0.46, h: [-0.02, 1.3, 0.48], b: [0.2, 0.2, 1], tw: -0.15, ln: 0.16, dp: 0.03, aim: true },
        { t: 0.56, h: [0.1, 1.05, 0.4], b: [0.6, -0.6, 0.5], tw: -0.3, ln: 0.2, dp: 0.04 },
        { t: 0.87, h: [0.0, 1.05, 0.32], b: [0.3, 0.1, 1], tw: -0.1, ln: 0.12 },
      ] },
    // straight thrust with a step (the point leads)
    thrust: { reach: 1.15, cost: 0.15, poise: 0.2, active: [0.26, 0.5], adv: [0.12, 0.42, 0.32], end: 1.05, target: 'chest',
      keys: [
        { t: 0.2, h: [-0.14, 1.18, 0.12], b: [0.05, 0.12, 1], tw: 0.25, ln: 0.04 },
        { t: 0.38, h: [-0.05, 1.3, 0.54], b: [0.04, 0.04, 1], tw: 0.35, ln: 0.2, dp: 0.05, aim: true },
        { t: 0.48, h: [-0.05, 1.3, 0.54], b: [0.04, 0.04, 1], tw: 0.35, ln: 0.2, dp: 0.05 },
        { t: 0.78, h: [-0.12, 1.16, 0.38], b: [0.08, 0.4, 1], tw: 0.15, ln: 0.1 },
      ] },
    // rising-to-level cut at the lead leg
    cutLow: { reach: 1.0, cost: 0.18, poise: 0.25, active: [0.34, 0.54], adv: [0.18, 0.46, 0.22], end: 1.15, target: 'thigh',
      keys: [
        { t: 0.26, h: [-0.38, 1.25, 0.05], b: [-0.6, 0.4, -0.6], tw: 0.35, ln: 0.05 },
        { t: 0.36, h: [-0.2, 1.15, 0.3], b: [-0.3, -0.1, 0.9], tw: 0.1, ln: 0.18, dp: 0.04 },
        { t: 0.44, h: [0.0, 0.98, 0.45], b: [0.5, -0.5, 0.7], tw: -0.2, ln: 0.3, dp: 0.08, aim: true },
        { t: 0.54, h: [0.15, 0.95, 0.32], b: [0.8, -0.3, 0.2], tw: -0.35, ln: 0.3, dp: 0.08 },
        { t: 0.86, h: [-0.04, 1.08, 0.32], b: [0.2, 0.3, 1], tw: 0, ln: 0.14 },
      ] },
    // downward thrust at a fallen opponent
    down: { reach: 1.0, cost: 0.15, poise: 0.2, active: [0.32, 0.58], end: 1.20, target: 'downChest', down: true,
      keys: [
        { t: 0.26, h: [-0.12, 1.5, 0.2], b: [0, -0.2, 1], tw: 0.2, ln: 0.1 },
        { t: 0.44, h: [-0.08, 1.02, 0.4], b: [0, -0.85, 0.5], tw: 0.2, ln: 0.45, dp: 0.15, aim: true },
        { t: 0.56, h: [-0.08, 1.0, 0.4], b: [0, -0.85, 0.5], tw: 0.2, ln: 0.45, dp: 0.15 },
        { t: 0.90, h: [-0.1, 1.12, 0.36], b: [0.05, 0.3, 1], tw: 0.1, ln: 0.15 },
      ] },
  },
  mace: {
    // overhead smash from the shoulder chamber
    smash: { reach: 0.95, cost: 0.22, poise: 0.4, active: [0.3, 0.5], adv: [0.15, 0.45, 0.3], end: 1.15, target: 'head',
      keys: [
        { t: 0.22, h: [-0.18, 1.68, -0.04], b: [-0.1, 0.55, -0.85], tw: 0.2, ln: 0.0 },
        { t: 0.32, h: [-0.12, 1.6, 0.26], b: [-0.05, 0.95, 0.2], tw: 0.05, ln: 0.1 },
        { t: 0.4, h: [-0.02, 1.3, 0.48], b: [0.05, -0.1, 1], tw: -0.15, ln: 0.2, dp: 0.04, aim: true },
        { t: 0.5, h: [0.04, 1.0, 0.4], b: [0.1, -0.85, 0.5], tw: -0.25, ln: 0.25, dp: 0.05 },
        { t: 0.84, h: [-0.15, 1.25, 0.2], b: [-0.1, 0.9, 0.2], tw: -0.05, ln: 0.14 },
      ] },
    // forehand hook at the head / shoulder
    hook: { reach: 0.95, cost: 0.2, poise: 0.35, active: [0.3, 0.5], adv: [0.12, 0.42, 0.25], end: 1.10, target: 'head',
      keys: [
        { t: 0.2, h: [-0.38, 1.2, 0.05], b: [-0.6, 0.4, -0.6], tw: 0.35, ln: 0.04 },
        { t: 0.32, h: [-0.3, 1.3, 0.28], b: [-0.8, 0.5, 0.2], tw: 0.15, ln: 0.1 },
        { t: 0.4, h: [-0.02, 1.34, 0.48], b: [0.8, 0.1, 0.6], tw: -0.25, ln: 0.15, dp: 0.03, aim: true },
        { t: 0.5, h: [0.18, 1.28, 0.3], b: [0.9, 0.0, -0.3], tw: -0.4, ln: 0.15, dp: 0.03 },
        { t: 0.82, h: [-0.12, 1.3, 0.15], b: [-0.2, 0.9, 0.1], tw: -0.1, ln: 0.12 },
      ] },
    // low swing at the lead knee
    low: { reach: 0.9, cost: 0.2, poise: 0.3, active: [0.3, 0.5], adv: [0.12, 0.42, 0.2], end: 1.15, target: 'shin',
      keys: [
        { t: 0.22, h: [-0.38, 1.28, 0.05], b: [-0.6, 0.5, -0.6], tw: 0.3, ln: 0.05 },
        { t: 0.33, h: [-0.25, 1.1, 0.3], b: [-0.4, -0.3, 0.85], tw: 0.1, ln: 0.25, dp: 0.06 },
        { t: 0.41, h: [0.0, 0.92, 0.42], b: [0.6, -0.55, 0.55], tw: -0.25, ln: 0.35, dp: 0.1, aim: true },
        { t: 0.5, h: [0.12, 0.98, 0.3], b: [0.85, -0.3, 0.1], tw: -0.4, ln: 0.3, dp: 0.1 },
        { t: 0.84, h: [-0.14, 1.25, 0.15], b: [-0.15, 0.9, 0.1], tw: -0.1, ln: 0.14 },
      ] },
    down: { reach: 0.95, cost: 0.18, poise: 0.3, active: [0.32, 0.56], end: 1.20, target: 'downChest', down: true,
      keys: [
        { t: 0.24, h: [-0.16, 1.72, 0.0], b: [-0.05, 0.6, -0.8], tw: 0.15, ln: 0.05 },
        { t: 0.44, h: [-0.04, 1.0, 0.45], b: [0.0, -0.9, 0.4], tw: -0.1, ln: 0.45, dp: 0.15, aim: true },
        { t: 0.56, h: [-0.04, 1.0, 0.4], b: [0.0, -0.95, 0.3], tw: -0.1, ln: 0.45, dp: 0.15 },
        { t: 0.92, h: [-0.16, 1.3, 0.12], b: [-0.1, 0.9, -0.2], tw: 0, ln: 0.15 },
      ] },
  },
};
// parry: built at runtime from the incoming weapon (see Puppet.parryPose); these are only its timings
export const PARRY = { t: 0.16, hold: 0.32, end: 0.85, cost: 0.1 };
// target points on the opponent: body part, height fraction along it
export const TARGETS = { head: ['head', 0], chest: ['chest', 0], thigh: ['thigh', 0], shin: ['shin', 0], downChest: ['chest', 0] };
