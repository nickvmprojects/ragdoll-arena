// v0.9a shields (Nick, Dec 8: "a few types of shields like small bucklers, medium shields and great shields, each with
// its pros and cons"). A shield is one rigid body on the off hand, built from vertical planks (capsules welded into a
// 'multi' body) so weapons, bodies and other shields hit it like anything else. The hand holds it with a grip joint
// whose muscles turn it to face where the fighter wants (Joint.targetWorld): the face toward the foe in guard, across
// the line of an incoming blow when blocking. Its weight is real (it hangs on the arm, slows the arm, adds to the body)
// and its costs are explicit below.
//
// Shield frame: local Z = out of the face, Y = the shield's long axis (kept upright), X = across.
// Trade-offs (period sources: buckler 0.8-1.2 kg, 25-35 cm; Viking-age round shield 2.5-5 kg, 70-90 cm;
// scutum / pavise-type great shield 6-10 kg, about 0.6 x 1.0-1.2 m):
//   buckler  light and fast: blocks only what it is moved onto (an active parry with a fist of steel), a quick punch
//            with the boss; no cost to walking, turning or stamina; covers little, nothing passively.
//   round    the all-rounder: covers the trunk and head when raised; heavier arm, a block costs more stamina, a little
//            slower to walk and turn; the wood splits under heavy blows; a solid shove.
//   great    a wall: covers from the shins to the eyes with no effort, stands braced against heavy blows (little
//            stability lost), its bash can knock a man down; but heavy: slow walking, slow turning, slow to move to a
//            new line, more tiring, and the blow comes over or under it.
import { Body, Joint } from '../physics.js';
import { v3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, qrot, qfromBasis, clamp } from '../math.js';

const X = v3(1, 0, 0), Y = v3(0, 1, 0), Z = v3(0, 0, 1);
const orth = (v, axis, fb) => { const r = vsub(v, vscale(axis, vdot(v, axis))); return vlen(r) > 1e-4 ? vnorm(r) : fb; };
export const shieldQ = (n, up) => { const z = vnorm(n), y = orth(up, z, orth(Y, z, X)); return qfromBasis(vcross(y, z), y, z); };

// planks across a round or rectangular face (capsules along local Y; spacing under 2r so there are no gaps)
function planks(shape, W, H, r) {
  const n = Math.max(1, Math.ceil(W / (1.8 * r))), dx = W / n, parts = [];
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + dx * (i + 0.5);
    const half = shape === 'round' ? Math.sqrt(Math.max(0, (W / 2) ** 2 - x * x)) : H / 2;
    parts.push({ c: v3(x, 0, 0), axis: Y, hl: Math.max(0, half - r), r });
  }
  return parts;
}
function outline(shape, W, H) {
  if (shape === 'round') return Array.from({ length: 20 }, (_, i) => v3(W / 2 * Math.cos(i * Math.PI / 10), H / 2 * Math.sin(i * Math.PI / 10), 0));
  const c = 0.04; // slightly rounded corners
  return [v3(-W / 2 + c, H / 2, 0), v3(W / 2 - c, H / 2, 0), v3(W / 2, H / 2 - c, 0), v3(W / 2, -H / 2 + c, 0), v3(W / 2 - c, -H / 2, 0), v3(-W / 2 + c, -H / 2, 0), v3(-W / 2, -H / 2 + c, 0), v3(-W / 2, H / 2 - c, 0)];
}

// guard: off-hand place (root frame, like GUARDS.l), hand direction (the grip bar), face direction (root frame)
// block: time to move to a new line (s), hold, standoff of the face in front of the target (m), height range of
//        the shield's centre (x hs), stamina per block, brace (how hard it stands: divides the stability a blocked
//        blow drains, multiplies the attacker's rebound), coverage (how much a part behind it is worth less as a target)
// through: share of a blocked blow's energy that reaches the forearm behind the board, over throughArea cm² (blunt)
// costs: slow (share off walking speed), turn (share off turning rate), regen (stamina regen factor), armK (share
//        of a blocked blow's push the arm gives)
// wood: joules of blows the board takes before it splits (Infinity: steel only dents)
export const SHIELDS = {
  buckler: {
    name: 'steel buckler', short: 'buckler', shape: 'round', W: 0.32, H: 0.32, r: 0.035, mass: 1.1, color: '#a9adb4', rim: '#6c7078', boss: 0.07,
    guard: { l: [0.08, 1.2, 0.44], dir: [0, 1, 0.25], face: [0.05, 0.05, 1] },
    block: { T: 0.11, hold: 0.32, ret: 0.18, standoff: 0.36, yMin: 0.7, yMax: 1.65, cost: 0.03, brace: 0.9, reach: 0.62 },
    cover: { head: 1, chest: 0.85, abdomen: 1, arm: 1, thigh: 1, shin: 1 },
    blockP: 0.5, slow: 0, turn: 0, regen: 1, armK: 1.0, through: 0.35, throughArea: 6, openK: 0.6, wood: Infinity, mat: 'steel',
    bash: { name: 'punch', body: 4, reach: 0.75, T: 0.42, active: [0.16, 0.26], out: 0.3, cost: 0.05, adv: 0.15 },
  },
  round: {
    name: 'round shield', short: 'round shield', shape: 'round', W: 0.72, H: 0.72, r: 0.045, mass: 3.6, color: '#8a5a32', rim: '#4a3a2a', boss: 0.08,
    guard: { l: [0.1, 1.16, 0.32], dir: [0, 1, 0.2], face: [0.1, 0.1, 1] },
    block: { T: 0.17, hold: 0.4, ret: 0.25, standoff: 0.26, yMin: 0.75, yMax: 1.45, cost: 0.05, brace: 1.5, reach: 0.56 },
    cover: { head: 0.55, chest: 0.3, abdomen: 0.35, arm: 0.7, thigh: 0.8, shin: 1 },
    blockP: 0.75, slow: 0.07, turn: 0.1, regen: 0.9, armK: 0.7, through: 0.2, throughArea: 14, openK: 1, wood: 700, mat: 'wood',
    bash: { name: 'shield bash', body: 11, reach: 0.8, T: 0.55, active: [0.22, 0.34], out: 0.25, cost: 0.09, adv: 0.25 },
  },
  great: {
    name: 'great shield', short: 'great shield', shape: 'rect', W: 0.62, H: 1.1, r: 0.045, mass: 7.5, color: '#7a4b2a', rim: '#3e2e20', boss: 0,
    guard: { l: [0.06, 1.0, 0.3], dir: [-1, 0.1, 0.15], face: [0.08, 0.05, 1] },
    block: { T: 0.28, hold: 0.5, ret: 0.35, standoff: 0.22, yMin: 0.85, yMax: 1.2, cost: 0.06, brace: 2.6, reach: 0.5 },
    cover: { head: 0.6, chest: 0.15, abdomen: 0.15, arm: 0.4, thigh: 0.3, shin: 0.6 },
    blockP: 0.85, slow: 0.2, turn: 0.35, regen: 0.8, armK: 0.45, through: 0.1, throughArea: 30, openK: 1.2, wood: 1400, mat: 'wood',
    bash: { name: 'shield charge', body: 16, reach: 0.85, T: 0.7, active: [0.28, 0.44], out: 0.2, cost: 0.14, adv: 0.35 },
  },
};
for (const S of Object.values(SHIELDS)) { S.parts = planks(S.shape, S.W, S.H, S.r); S.outline = outline(S.shape, S.W, S.H); }
// bashMass: the mass behind a bash besides the board unless the shield's bash.body says (arm, shoulder, the body
// leaning in); bashK: share of it the reaction reads; bashShield: how much of a bash on a shield goes into his footing;
// bashHit: share of a bash's momentum that drains a body it lands on (a shove more than a blow)
// boardMax: the board's own mass in the solver (kg); the rest of a heavy shield's weight hangs on the forearm as a
// force (a 7.5 kg board on a 0.5 kg hand is a 15:1 mass ratio the joint solver can't hold still: the board shook at
// 12 rad/s and the hand missed its target by 30 cm)
export const SH = { boardMax: 1.6, absW: 0, on: 1, gripT: 120, gripKp: 30, grip: 0.06, logEvery: 0.8, blockStab: 0.5, rebound: 1.0, armJ: 6, bashMass: 8, bashK: 0.6, bashShield: 5, bashHit: 0.5, blockV: 2.5, throughMin: 4,
  // the shield opens as its man strikes (side, drop in m x openK over the blow's active window, lead s before it), turns
  // with the trunk (twK of the key's twist), and sags when tired (stamina under tiredAt: sag m per 4 kg)
  open: { twK: 0.65, side: 0.2, drop: 0.14, lead: 0.12, back: 0.25, tiredAt: 0.35, sag: 0.25 } };
if (typeof process !== 'undefined' && process.env && process.env.SH) Object.assign(SH, JSON.parse(process.env.SH));

export function makeShield(world, f, kind) {
  const S = SHIELDS[kind], hand = f.body.parts.handL;
  const fwd = qrot(f.body.parts.pelvis.q, Z), q = shieldQ(fwd, Y);
  const b = new Body({
    name: `${kind}-shield`, mass: Math.min(S.mass, SH.boardMax), group: hand.group, friction: 0.5,
    shape: { type: 'multi', parts: S.parts, he: v3(S.W / 2, S.H / 2, S.r) },
    pos: vadd(hand.pos, vscale(fwd, SH.grip)), q,
    userData: { shield: true, kind, owner: f, color: S.color, rim: S.rim, outline: S.outline, boss: S.boss },
    angDamp: 0.05,
  });
  world.addBody(b);
  // the hand holds the grip behind the boss; the grip muscles turn the board (targetWorld), wrist and forearm in one
  const grip = new Joint(hand, b, hand.pos, { name: 'shieldGrip', maxTorque: SH.gripT * (f.stats.strength ?? 1), kp: SH.gripKp, passiveTorque: 6 });
  grip.targetWorld = q;
  world.addJoint(grip);
  return { kind, def: S, body: b, bodies: [b], grip, holder: f, wear: 0, split: 0 };
}

// the shield lets go (the arm is ruined, or the board breaks): a loose object
export function dropShield(f, why) {
  const s = f.shield; if (!s || s.dropped) return;
  f.world.removeJoint(s.grip); s.dropped = true; s.body.group = 5000 + f.body.parts.handL.group; s.body.lying = true;
  // (v0.11: a dropped board never meets its own man's body: dropped inside his arms it was thrown out at > 40 m/s)
  for (const b of Object.values(f.body.parts)) { s.body.noCollide.add(b); b.noCollide.add(s.body); }
  const text = why === 'broken' ? `${f.name}'s ${s.def.short} breaks apart!` : `${f.name} lets his ${s.def.short} fall.`;
  f.events.push({ t: f.world.time, type: 'shieldDrop', who: f.name, why, text, cls: 'warn' });
}

// a blow taken on the board: wood splits (an edge bites in, a blunt head cracks it), steel dents. Returns a log phrase.
export function wearShield(f, E, sharp) {
  const s = f.shield, S = s.def; if (!s || s.dropped) return null;
  if (S.wood === Infinity) { if (E > 60 && !s.dented) { s.dented = true; return `denting the ${S.short}`; } return null; }
  s.wear += E * (sharp ? 0.8 : 1);
  const r = s.wear / S.wood, was = s.split;
  s.split = r >= 1 ? 3 : r >= 0.66 ? 2 : r >= 0.33 ? 1 : 0;
  if (s.split === 3) { dropShield(f, 'broken'); return null; }
  if (s.split > was) return s.split === 1 ? `cracking the ${S.short}` : `splitting the ${S.short}`;
  return sharp && E > 25 ? `biting into the ${S.short}` : null;
}
