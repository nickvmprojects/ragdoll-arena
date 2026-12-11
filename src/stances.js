// Fighting stances, chosen by the weapon in hand. Each weapon has variants the AI moves between:
//  guard  — the default fighting stance
//  braced — wider and lower: hard to shove or knock over, slow to move (expecting a charge/shove)
//  mobile — narrower and higher: quick footwork for closing in or getting away
// Units: metres for a 1.0-height fighter (scaled by body height). Feet positions are in the
// fighter's facing frame: `lead` is the forward foot. width = side-to-side distance between the
// feet, stagger = front-to-back distance, depth = pelvis height, rearWeight = share of body weight
// on the rear foot, toe angles in radians (positive = turned outward).
export const STANCES = {
  // one-handed sword, no shield: fencing-like, sword-side foot forward for reach, weight back
  // so the front foot is light enough to lunge
  sword: {
    lead: 'R',
    guard: { width: 0.26, stagger: 0.32, depth: 0.84, rearWeight: 0.42, leadToe: 0.1, rearToe: 0.55, lean: 0.08 },
    braced: { width: 0.32, stagger: 0.32, depth: 0.82, rearWeight: 0.4, leadToe: 0.15, rearToe: 0.5, lean: 0.10 },
    mobile: { width: 0.24, stagger: 0.28, depth: 0.86, rearWeight: 0.4, leadToe: 0.1, rearToe: 0.5, lean: 0.07 },
  },
  // flanged mace: power comes from hip rotation, so the off-hand foot leads (like a boxer) and the
  // stance is squarer, wider and lower — rooted, sumo-like, built to take and deliver impacts
  mace: {
    lead: 'L',
    guard: { width: 0.30, stagger: 0.28, depth: 0.82, rearWeight: 0.45, leadToe: 0.25, rearToe: 0.45, lean: 0.12 },
    braced: { width: 0.36, stagger: 0.26, depth: 0.80, rearWeight: 0.5, leadToe: 0.3, rearToe: 0.5, lean: 0.14 },
    mobile: { width: 0.28, stagger: 0.26, depth: 0.85, rearWeight: 0.45, leadToe: 0.2, rearToe: 0.4, lean: 0.10 },
  },
  // v0.9b greatsword (two hands, middle guard) and lance (left hand and left foot forward, rear hand at the hip)
  greatsword: {
    lead: 'L',
    guard: { width: 0.3, stagger: 0.32, depth: 0.84, rearWeight: 0.45, leadToe: 0.15, rearToe: 0.55, lean: 0.08 },
    braced: { width: 0.34, stagger: 0.3, depth: 0.82, rearWeight: 0.45, leadToe: 0.2, rearToe: 0.5, lean: 0.1 },
    mobile: { width: 0.28, stagger: 0.28, depth: 0.86, rearWeight: 0.45, leadToe: 0.15, rearToe: 0.5, lean: 0.07 },
  },
  lance: {
    lead: 'L',
    guard: { width: 0.26, stagger: 0.36, depth: 0.84, rearWeight: 0.5, leadToe: 0.1, rearToe: 0.6, lean: 0.08 },
    braced: { width: 0.32, stagger: 0.36, depth: 0.82, rearWeight: 0.55, leadToe: 0.15, rearToe: 0.6, lean: 0.1 },
    mobile: { width: 0.24, stagger: 0.3, depth: 0.86, rearWeight: 0.5, leadToe: 0.1, rearToe: 0.55, lean: 0.07 },
  },
  // v0.9c crossbow: left foot forward, side-on to shoot, a tall easy stance
  crossbow: {
    lead: 'L',
    guard: { width: 0.28, stagger: 0.3, depth: 0.86, rearWeight: 0.5, leadToe: 0.15, rearToe: 0.6, lean: 0.05 },
    braced: { width: 0.32, stagger: 0.32, depth: 0.84, rearWeight: 0.5, leadToe: 0.2, rearToe: 0.6, lean: 0.08 },
    mobile: { width: 0.26, stagger: 0.28, depth: 0.87, rearWeight: 0.5, leadToe: 0.15, rearToe: 0.55, lean: 0.05 },
  },
  // unarmed (tests, or after losing the weapon): balanced boxing-like stance
  none: {
    lead: 'L',
    guard: { width: 0.26, stagger: 0.24, depth: 0.85, rearWeight: 0.5, leadToe: 0.2, rearToe: 0.4, lean: 0.07 },
    braced: { width: 0.32, stagger: 0.22, depth: 0.83, rearWeight: 0.5, leadToe: 0.3, rearToe: 0.45, lean: 0.12 },
    mobile: { width: 0.24, stagger: 0.22, depth: 0.87, rearWeight: 0.5, leadToe: 0.15, rearToe: 0.4, lean: 0.05 },
  },
};

// bending down to pick a weapon up off the floor: wide, low, leaning over (any weapon set)
STANCES.bow = STANCES.crossbow; // v0.11
export const PICKUP = { width: 0.36, stagger: 0.30, depth: 0.40, rearWeight: 0.5, leadToe: 0.25, rearToe: 0.4, lean: 0.6 };
export function stanceFor(fighter, variant = 'guard') {
  const set = STANCES[fighter.weapon && !fighter.weapon.dropped ? fighter.weapon.kind : 'none'];
  // a fighter who lost the weapon keeps his usual lead foot (switching it forces steps at once)
  const lead = fighter.weapon ? STANCES[fighter.weapon.kind].lead : set.lead;
  return { ...(variant === 'pickup' ? PICKUP : set[variant]), lead, variant };
}
