// Combat: weapons as physical objects, attempted attack motions, combat AI, stamina.
// Attacks are *intentions*: a sequence of hand/blade targets that the arm muscles try to reach.
// Whether a swing lands, glances, gets blocked or throws the attacker off balance is up to physics.
import { Body, Joint } from './physics.js';
import {
  v3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, vflat, vlerp,
  qmul, qconj, qrot, qfromBasis, qfromRotVec, qtoRotVec, qaxis, clamp, wrapAngle,
} from './math.js';

const AXIS_Z = v3(0, 0, 1);
const orth = (v, axis) => { const r = vsub(v, vscale(axis, vdot(v, axis))); return vlen(r) > 1e-6 ? vnorm(r) : null; };
const deg = Math.PI / 180;

// ------------------------------------------------------------------ weapons
// Weapon parts are bodies in the fighter's collision group (they never hit their own wielder).
// The hand holds the grip with a strength-limited joint: a hard enough impact twists it in the hand.
export const WEAPONS = {
  sword: {
    name: 'iron arming sword', short: 'sword',
    parts: [
      { part: 'hilt', c: 0.0, hl: 0.07, r: 0.022, mass: 0.55, color: '#6b5a44' },
      { part: 'blade', c: 0.47, hl: 0.37, r: 0.016, mass: 0.65, color: '#c8ccd2' },
    ],
    weld: 0.08, length: 0.92, sweet: 0.72, // sweet: the striking zone, metres from the hand (the last third of the blade)
  },
  mace: {
    name: 'steel flanged mace', short: 'mace',
    parts: [
      // v0.7: 1.4 kg (was 1.8 with a 1.2 kg head: 2.3x the sword's inertia about the hand; real flanged maces are
      // 1.0-1.6 kg with a 0.7-1.0 kg head, about 1.6x an arming sword's)
      { part: 'handle', c: 0.20, hl: 0.26, r: 0.018, mass: 0.5, color: '#5d4a36' },
      { part: 'head', c: 0.55, hl: 0.0, r: 0.05, mass: 0.9, color: '#9aa0a8' },
    ],
    weld: 0.50, length: 0.62, sweet: 0.55, // the flanged head (0.62 m overall: the reference clips show 0.6-0.7 m)
  },
  // v0.9b two-handed weapons. two: the off hand's place on the haft (m from the weapon hand along the weapon; negative =
  // toward the pommel / butt). selfSkip: more of the wielder's body the weapon never touches (both arms hold it; the
// long hilt or the butt rides along the belly and hip: colliding there pushed the arms about all the time).
  // A longsword-type greatsword (Oakeshott XIIa/XX, 1.3-1.5 m, 1.8-2.5 kg) held with the left hand at the pommel.
  greatsword: {
    name: 'steel greatsword', short: 'greatsword', two: { at: -0.2 }, selfSkip: ['handL', 'forearmL', 'abdomen', 'pelvis'],
    parts: [
      { part: 'hilt', c: -0.09, hl: 0.15, r: 0.022, mass: 0.85, color: '#5a4a3a' },
      { part: 'blade', c: 0.62, hl: 0.55, r: 0.017, mass: 1.35, color: '#cdd1d8' },
    ],
    weld: 0.08, length: 1.18, sweet: 0.95,
  },
  // a lance on foot: an ash war spear / short pike, 2.6 m, 2.3 kg; the right hand at the rear third, the left hand
  // forward. (No horses yet: the couched lance comes with mounts.)
  lance: {
    name: 'ash lance', short: 'lance', two: { at: 0.45, slide: [0.25, 0.85] }, selfSkip: ['handL', 'forearmL', 'upperArmL', 'upperArmR', 'abdomen', 'pelvis'],
    parts: [
      { part: 'shaft', c: 0.55, hl: 1.18, r: 0.019, mass: 1.95, color: '#a07a4e' },
      { part: 'head', c: 1.88, hl: 0.12, r: 0.02, mass: 0.35, color: '#bcc2ca' },
    ],
    weld: 1.73, length: 2.0, sweet: 1.9,
  },
  // v0.9c a crossbow (steel-prod belt-and-claw type, ~3.5 kg): held at the shoulder, right hand at the trigger, left
  // under the fore-stock. ranged: bolt mass (kg) and speed (m/s): 75 g at 48 m/s = 86 J; reload s (spanning with a
  // belt hook or goat's foot: 5-8 s); nut: where the bolt sits (m along the stock); spread: aim scatter (rad, 1 sigma).
  // Swung in close it is a club.
  crossbow: {
    // (the butt reaches 0.26 m behind the trigger hand into the shoulder; the left hand 0.2 m in front of it)
    name: 'steel crossbow', short: 'crossbow', two: { at: 0.2 }, selfSkip: ['handL', 'forearmL', 'upperArmL', 'upperArmR', 'chest', 'head', 'abdomen'], tip: 0,
    ranged: { boltMass: 0.075, speed: 48, reload: 6, nut: 0.15, spread: 0.012 }, gripLim: 1.0, 
    parts: [
      { part: 'stock', c: 0.08, hl: 0.34, r: 0.028, mass: 2.4, color: '#6e4b2e' },
      { part: 'prod', c: 0.4, hl: 0.3, r: 0.015, mass: 1.1, color: '#8c9096', axis: [1, 0, 0] },
    ],
    weld: 0.4, length: 0.45, sweet: 0.4,
  },
  // v0.11 a war bow (Nick, Dec 11: "like crossbows, but they shoot upward at an angle, less accurate, a chaotic
  // element"): held in the right hand (the stave upright, the arrow along the hand's +Z), the left hand draws the string
  // to the cheek (two.at: behind the bow hand). Quick to nock and draw (~2 s), much less accurate than a crossbow.
  // ranged.arc: past minD m the archer lobs: launch angle a0 + k x distance (rad, at most max), the arrow flies at the
  // speed that carries it there under real gravity (a slow, high, visible arc that lets men walk out from under it and
  // into it), and strikes with hitV m/s: the speed of a war arrow coming down at the end of a long-range shot (the
  // arena is a compressed battlefield). vJit: launch speed scatter (1 sigma, share), so arrows land long and short.
  // v0.11 a giant's club: an oak trunk with a knotted head, 2 m, 14 kg, swung with the mace's moves (kindAs) scaled to his
  // size; reachAdd: how much further it reaches than a mace in the same hand
  club: {
    name: 'oak club', short: 'club', kindAs: 'mace', club: true, reachAdd: 0.55,
    parts: [
      { part: 'handle', c: 0.4, hl: 0.5, r: 0.045, mass: 5.0, color: '#6a4a2a' },
      { part: 'head', c: 1.1, hl: 0.2, r: 0.12, mass: 9.0, color: '#5e4426' },
    ],
    weld: 0.95, length: 1.3, sweet: 1.1,
  },
  bow: {
    name: 'yew war bow', short: 'bow', two: { at: -0.55 }, selfSkip: ['handL', 'forearmL', 'upperArmL', 'upperArmR', 'chest', 'head', 'abdomen'], tip: 0,
    ranged: { boltMass: 0.07, speed: 46, reload: 2.2, maxD: 32, nut: 0.04, spread: 0.03, tol: 0.045, arrow: true, aimH: [-0.12, 1.42, 0.55],
      arc: { minD: 7, a0: 0.38, k: 0.012, max: 0.75, hitV: 40, vJit: 0.025 } },
    gripLim: 1.0,
    parts: [
      { part: 'stock', c: 0.0, hl: 0.06, r: 0.016, mass: 0.3, color: '#5b3c22' },
      { part: 'prod', c: 0.02, hl: 0.78, r: 0.012, mass: 0.45, color: '#8a5a2e', axis: [0, 1, 0] },
    ],
    weld: 0.02, length: 0.1, sweet: 0.05,
  },
};
// v0.9b the off hand on a two-handed weapon: a point joint on the haft (the hand turns freely about it; its pull is
// limited, so a hard blow or a fall tears it off and the hand takes the haft again when it can)
export const TWOHAND = { maxForce: 900, near: 0.07, offTone: 0.15, smoothT: 0.06 };
if (typeof process !== 'undefined' && process.env && process.env.TWOHAND) Object.assign(TWOHAND, JSON.parse(process.env.TWOHAND));
export function gripPoint2(w, near = null) {
  const g = w.bodies[0].worldPoint(w.gripLb), ax = qrot(w.bodies[0].q, AXIS_Z), sl = w.def.two.slide;
  const at = near && sl ? clamp(vdot(vsub(near, g), ax), sl[0], sl[1]) : w.def.two.at;
  return vadd(g, vscale(ax, at));
}
export function takeGrip2(f) {
  const w = f.weapon, hand = f.body.parts.handL;
  if (!w || w.dropped || w.grip2 || !w.def.two) return;
  const g = new Joint(hand, w.bodies[0], hand.pos, { name: 'grip2', maxTorque: 0, passiveTorque: 0.3 });
  g.la = v3(0, 0, 0); g.lb = w.bodies[0].localPoint(gripPoint2(w, hand.pos)); g.maxForce = TWOHAND.maxForce;
  f.world.addJoint(g); w.grip2 = g;
  for (const b of w.bodies) for (const pb of [hand, f.body.parts.forearmL]) { b.noCollide.add(pb); pb.noCollide.add(b); }
}
export function dropGrip2(f) { const w = f.weapon; if (w && w.grip2) { f.world.removeJoint(w.grip2); w.grip2 = null; } }

export const WEAPON_SELF = { on: true, skip: ['handR', 'forearmR'], gripLim: 0.52 };
if (typeof process !== 'undefined' && process.env && process.env.WSELF) Object.assign(WEAPON_SELF, JSON.parse(process.env.WSELF));

// Self-collision is on while the fighter stands. On the floor it is off (a sword pinned under the back
// or a mace under the hip made the get-up fail 2 times in 3). When the fighter is up again it comes
// back on only once the weapon is clear of the body, so nothing is pushed out with a jolt.
const wsSeg = (b) => { const s = b.shape, a = qrot(b.q, s.axis ?? AXIS_Z), hl = s.hl ?? 0; return [vsub(b.pos, vscale(a, hl)), vadd(b.pos, vscale(a, hl)), s.r ?? 0.06]; };
function wsDist(p1, q1, p2, q2) {
  const d1 = vsub(q1, p1), d2 = vsub(q2, p2), r = vsub(p1, p2), a = vdot(d1, d1), e = vdot(d2, d2), f = vdot(d2, r);
  let s = 0, t = 0;
  if (a < 1e-9 && e < 1e-9) return vlen(r);
  if (a < 1e-9) t = clamp(f / e, 0, 1);
  else {
    const c = vdot(d1, r);
    if (e < 1e-9) s = clamp(-c / a, 0, 1);
    else {
      const b = vdot(d1, d2), den = a * e - b * b;
      s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0; t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  return vlen(vsub(vadd(p1, vscale(d1, s)), vadd(p2, vscale(d2, t))));
}
export function weaponSelfCollide(f) {
  const w = f.weapon;
  if (!w || w.dropped) return;
  const hand = f.body.parts.handR, want = WEAPON_SELF.on && !f.down;
  if (!want) { if (w.selfOn) { for (const b of w.bodies) b.group = hand.group; w.selfOn = false; } return; }
  if (w.selfOn) return;
  for (const b of w.bodies) {
    const [a1, b1, r1] = wsSeg(b);
    for (const [nm, pb] of Object.entries(f.body.parts)) {
      if ((w.hand === 'L' ? ['handL', 'forearmL'] : WEAPON_SELF.skip).includes(nm) || (w.def.selfSkip && w.def.selfSkip.includes(nm))) continue;
      const [a2, b2, r2] = wsSeg(pb);
      if (wsDist(a1, b1, a2, b2) < r1 + r2 + 0.01) return; // still overlapping: wait
    }
  }
  for (const b of w.bodies) b.group = 1000 + hand.group;
  w.selfOn = true;
}

export function makeWeapon(world, fighter, key) {
  const def = WEAPONS[key], kind = def.kindAs || key; // (v0.11 a giant's club fights with the mace's moves: kindAs)
  const hand = fighter.body.parts.handR;
  const q = hand.q; // weapon axis = hand local +Z (out of the fist)
  const axis = qrot(q, AXIS_Z);
  const bodies = [];
  for (const p of def.parts) {
    const b = new Body({
      name: `${kind}-${p.part}`, mass: p.mass, group: hand.group, friction: 0.35,
      shape: { type: 'capsule', r: p.r, hl: p.hl, axis: p.axis ? v3(...p.axis) : AXIS_Z },
      pos: vadd(hand.pos, vscale(axis, p.c)), q,
      userData: { weapon: true, kind, part: p.part, owner: fighter, color: p.color },
      angDamp: 0.02,
    });
    if (p.part === 'shaft') b.noKinLeg = true; // v0.11 (see physics collide)
    if (key === 'lance') b.noMountLeg = true; // v0.12 a long two-handed weapon's head jams in a creature's animated leg (solver glitches): it passes
    bodies.push(world.addBody(b));
  }
  // the weapon collides with its own wielder's body (it can't pass through the chest or lodge in the
  // armpit), except the gripping hand and forearm, which hold it
  // (see weaponSelfCollide: only while standing)
  for (const b of bodies) {
    for (const nm of [...WEAPON_SELF.skip, ...(def.selfSkip || [])]) { const pb = fighter.body.parts[nm]; if (pb) { b.noCollide.add(pb); pb.noCollide.add(b); } }
    for (const o of bodies) if (o !== b) b.noCollide.add(o);
  }
  // weld the parts together
  const weld = new Joint(bodies[0], bodies[1], vadd(hand.pos, vscale(axis, def.weld)), {
    name: `${kind}-weld`, limits: { x: [0, 0], y: [0, 0], z: [0, 0] }, maxTorque: 2000, kp: 60,
  });
  weld.target = { x: 0, y: 0, z: 0, w: 1 };
  world.addJoint(weld);
  // the grip: hand muscles hold the weapon's orientation in the hand
  // a cone of about ±30° (WEAPON_SELF.gripLim rad): an impact can twist the weapon in the hand that far,
  // but the haft can't fold back toward the wielder (real fighters hold the wrist locked)
  const gl = def.gripLim ?? WEAPON_SELF.gripLim;
  const grip = new Joint(hand, bodies[0], hand.pos, { name: 'grip', maxTorque: 70 * (fighter.stats.strength ?? 1), kp: 40, passiveTorque: 4, limits: gl ? { x: [-gl, gl], y: [-gl, gl], z: [-gl, gl] } : undefined });
  grip.target = { x: 0, y: 0, z: 0, w: 1 };
  world.addJoint(grip);
  return { kind, def, bodies, grip, weld, holder: fighter, gripLb: grip.lb, gripOpts: { maxTorque: grip.maxTorque, kp: 40, passiveTorque: 4, limits: grip.limits } };
}

// ------------------------------------------------------------------ dropping and picking up
// Nick (Dec 7): a fighter who falls over loses the weapon and fights on barehanded until he gets it
// back. DROP.chance: share of falls that make the hand let go (1 = every fall).
export const DROP = { chance: 1, fetchD: 4.0, safeD: 1.4, grabD: 0.12, alignT: 0.6 };
if (typeof process !== 'undefined' && process.env && process.env.DROP) Object.assign(DROP, JSON.parse(process.env.DROP));
export const gripPoint = (w) => w.bodies[0].worldPoint(w.gripLb);
export function dropWeapon(f) {
  const w = f.weapon;
  if (!w || w.dropped) return false;
  f.world.removeJoint(w.grip); dropGrip2(f);
  w.dropped = true; w.selfOn = false; w.dropT = f.world.time;
  for (const b of w.bodies) b.group = 5000 + f.body.parts.handR.group; // a loose object: it collides with everyone
  f.events.push({ t: f.world.time, type: 'drop', who: f.name, text: `${f.name} loses his grip on the ${w.def.short}.`, cls: 'warn' });
  return true;
}
// the hand closes on the grip: a new grip joint at the weapon's handle; the hand muscles then turn the
// weapon into line over ~alignT s (no limits until it is inside the usual cone, so nothing snaps)
export function regrip(f) {
  const w = f.weapon, hand = f.body.parts.handR;
  const g = new Joint(hand, w.bodies[0], gripPoint(w), { name: 'grip', ...w.gripOpts, limits: undefined });
  g.la = v3(0, 0, 0); g.lb = w.gripLb; g.qRest = { x: 0, y: 0, z: 0, w: 1 };
  g.target = { x: 0, y: 0, z: 0, w: 1 }; g.maxTorque = w.gripOpts.maxTorque * 0.5;
  f.world.addJoint(g);
  w.grip = g; w.dropped = false; w.regripT = f.world.time;
  for (const b of w.bodies) b.group = hand.group; // self-collision comes back once clear (weaponSelfCollide)
  f.events.push({ t: f.world.time, type: 'pickup', who: f.name, text: `${f.name} picks up his ${w.def.short}.`, cls: 'sys' });
}
// v0.6c: the other hand takes the weapon (the weapon arm is ruined). The grip joint moves to that hand; the weapon
// stops colliding with that hand and forearm; limits come back through settleGrip once it sits in line.
export function takeGrip(f, side) {
  const w = f.weapon, hand = f.body.parts['hand' + side], fore = f.body.parts['forearm' + side];
  if (!w || w.dropped) return;
  f.world.removeJoint(w.grip);
  for (const b of w.bodies) for (const pb of [hand, fore]) { b.noCollide.add(pb); pb.noCollide.add(b); }
  const g = new Joint(hand, w.bodies[0], gripPoint(w), { name: 'grip', ...w.gripOpts, limits: undefined });
  g.la = v3(0, 0, 0); g.lb = w.gripLb; g.qRest = { x: 0, y: 0, z: 0, w: 1 };
  g.target = { x: 0, y: 0, z: 0, w: 1 }; g.maxTorque = w.gripOpts.maxTorque * 0.5;
  f.world.addJoint(g);
  w.grip = g; w.hand = side; w.regripT = f.world.time;
}
// after a re-grip: limits on once the weapon sits inside the cone, then full strength
export function settleGrip(f) {
  const w = f.weapon;
  if (!w || w.dropped || w.regripT == null) return;
  const rv = qtoRotVec(w.grip.relRot()), ang = vlen(rv), lim = w.gripOpts.limits;
  if (!w.grip.limits && lim && ang < lim.x[1] * 0.9) { w.grip.limits = lim; w.grip.maxTorque = w.gripOpts.maxTorque; w.regripT = null; }
  else if (f.world.time - w.regripT > 3) { w.grip.maxTorque = w.gripOpts.maxTorque; }
}

// ------------------------------------------------------------------ the clinch (v0.5d)
// Reference footage (§1, §6, §8, §10): after an entry the fight either separates or goes into a clinch
// for 2-5 s. The off hand grabs the foe's weapon arm near the wrist, pulls it out of line, and short
// blows, knees/kicks and a shove follow; then they separate back to measure.
// The grab is a real joint between my hand and his forearm. It holds at most CLINCH.gripF newtons
// (scaled by strength and fatigue): a hard enough yank tears it loose.
export const CLINCH = { on: true, p: 0.45, pUnarmed: 0.8, enterD: 1.5, gap: 0.5, reachT: 2.5, grabD: 0.075, gripF: 650, slipT: 0.3, heldArm: 0.6, durMin: 2, durMax: 4.5, counterP: 0.5, shoveP: 0.5, pull: 0.22, cool: [0.35, 0.7] };
if (typeof process !== 'undefined' && process.env && process.env.CLINCH) Object.assign(CLINCH, JSON.parse(process.env.CLINCH));
// the point on a capsule's axis nearest to p
function segNearest(b, p) {
  const a = qrot(b.q, b.shape.axis ?? AXIS_Z), hl = b.shape.hl ?? 0;
  const s = clamp(vdot(vsub(p, b.pos), a), -hl, hl);
  return vadd(b.pos, vscale(a, s));
}
// the grab target: the wrist end of his weapon forearm
export function grabPoint(opp) {
  const fa = opp.body.parts.forearmR, a = qrot(fa.q, fa.shape.axis ?? AXIS_Z);
  return vsub(fa.pos, vscale(a, (fa.shape.hl ?? 0) * 0.7)); // forearm local +Y runs elbow-ward; the wrist end is -Y
}
export function makeGrab(f, opp) {
  const hand = f.body.parts.handL, fa = opp.body.parts.forearmR;
  const j = new Joint(hand, fa, hand.pos, { name: 'grab', maxTorque: 0, passiveTorque: 0.3 });
  j.maxForce = CLINCH.gripF * (f.stats.strength ?? 1) * (f.fatigueScale ?? 1) * (f.body.joints.wristL.injuryScale ?? 1);
  // the hand is held where it touched his forearm (anchor at the hand's centre, fixed in both bodies)
  f.world.addJoint(j);
  hand.noCollide.add(fa); fa.noCollide.add(hand);
  f.events.push({ t: f.world.time, type: 'grab', who: f.name, text: `${f.name} seizes ${opp.name}'s right arm.`, cls: 'sys' });
  return j;
}
export function releaseGrab(f, why = null) {
  const c = f.brain && f.brain.clinch;
  if (!c) return;
  if (c.grab) {
    f.world.removeJoint(c.grab);
    const hand = f.body.parts.handL, fa = c.opp.body.parts.forearmR;
    hand.noCollide.delete(fa); fa.noCollide.delete(hand);
    if (why) f.events.push({ t: f.world.time, type: 'release', who: f.name, text: why, cls: 'sys' });
  }
  if (c.opp.brain && c.opp.brain.grabbedBy === f) c.opp.brain.grabbedBy = null;
  f.brain.clinch = null;
}

// ------------------------------------------------------------------ arm IK
// Places the wrist at W with the elbow bulging toward `bulge`, then orients the hand so the
// weapon points along `blade` with its true edge facing `edge`. Returns world orientations.
function armIK(S, W, bulge, blade, edge, L1, L2, wristLim = null, edgeW = 0, mem = null, perpK = 0) {
  const d = vsub(W, S);
  let D = vlen(d);
  const dir = D > 1e-6 ? vscale(d, 1 / D) : v3(0, -1, 0);
  D = clamp(D, 0.08, (L1 + L2) * 0.995);
  const cosA = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  let p = orth(bulge, dir) || orth(v3(0, -1, 0), dir) || v3(1, 0, 0);
  const Wr = vadd(S, vscale(dir, D));
  if (perpK > 0) {
    // v0.5h (mace): the hand holds the haft square to the forearm (hammer grip; the wrist adds only a little),
    // so the blade direction is reached by where the elbow goes: turn the elbow about the shoulder-wrist
    // line until the forearm is square to the wanted haft direction, staying near the asked-for side
    const q = vcross(dir, p);
    let best = Infinity, bp = p;
    for (let i = -12; i <= 12; i++) {
      const th = i * Math.PI / 12, pp = vadd(vscale(p, Math.cos(th)), vscale(q, Math.sin(th)));
      const Ei = vadd(S, vadd(vscale(dir, L1 * cosA), vscale(pp, L1 * sinA))), fa = vnorm(vsub(Wr, Ei));
      const c = Math.abs(vdot(fa, vnorm(blade))) + perpK * (1 - Math.cos(th)) + (mem && mem.th != null ? 0.1 * (1 - Math.cos(th - mem.th)) : 0);
      if (c < best) { best = c; bp = pp; if (mem) mem.thNew = th; }
    }
    p = bp; if (mem) mem.th = mem.thNew;
  }
  const E = vadd(S, vadd(vscale(dir, L1 * cosA), vscale(p, L1 * sinA)));
  const basis = (Y, Zhint) => {
    const Zw = orth(Zhint, Y) || orth(v3(0, 0, 1), Y) || v3(1, 0, 0);
    return qfromBasis(vcross(Y, Zw), Y, Zw);
  };
  const Yu = vnorm(vsub(S, E));
  const upperQ = basis(Yu, vscale(p, -1));
  // forearm: same hinge axis as the upper arm (the elbow only bends one way), then twisted about
  // its own length (pronation) toward the weapon direction, within the real ~±70° range
  const Yf = vnorm(vsub(E, Wr));
  const Xh = qrot(upperQ, v3(1, 0, 0));
  let Zf0 = vcross(Xh, Yf);
  Zf0 = vlen(Zf0) > 1e-6 ? vnorm(Zf0) : orth(v3(0, 0, 1), Yf);
  const want = orth(blade, Yf);
  let tw = 0;
  if (want) tw = clamp(Math.atan2(vdot(vcross(Zf0, want), Yf), vdot(Zf0, want)), -1.2, 1.2);
  const foreAt = (t) => { const Zf = vadd(vscale(Zf0, Math.cos(t)), vscale(vcross(Yf, Zf0), Math.sin(t))); return qfromBasis(vcross(Yf, Zf), Yf, Zf); };
  const handQ = (() => {
    const Zh = vnorm(blade);
    const Yh = orth(vscale(edge, -1), Zh) || orth(Yf, Zh) || v3(0, 1, 0);
    return qfromBasis(vcross(Yh, Zh), Yh, Zh);
  })();
  // edge-aware pronation: the wrist can barely roll the blade about its own length (it only flexes
  // and deviates), so the edge comes from the forearm's twist. Pick the twist whose wrist-limited hand
  // pose best matches both the blade direction and the edge (Brain.edgeIK; 0 = old blade-only twist).
  if (wristLim && edgeW > 0) {
    const Zd = qrot(handQ, v3(0, 0, 1)), Yd = qrot(handQ, v3(0, 1, 0));
    let best = Infinity, bt = tw;
    for (let i = 0; i <= 24; i++) {
      const t = -1.2 + 0.1 * i, fq = foreAt(t);
      const rv = qtoRotVec(qmul(qconj(fq), handQ)), L = wristLim;
      const hq = qmul(fq, qfromRotVec(v3(clamp(rv.x, L.x[0] * 0.92, L.x[1] * 0.92), clamp(rv.y, L.y[0] * 0.92, L.y[1] * 0.92), clamp(rv.z, L.z[0] * 0.92, L.z[1] * 0.92))));
      const eb = 1 - vdot(qrot(hq, v3(0, 0, 1)), Zd), ee = 1 - vdot(qrot(hq, v3(0, 1, 0)), Yd);
      const cost = eb + edgeW * ee + 0.02 * (t - tw) * (t - tw) + (mem && mem.tw != null ? (Brain.edgeHold ?? 0.1) * (t - mem.tw) * (t - mem.tw) : 0);
      if (cost < best) { best = cost; bt = t; }
    }
    tw = bt;
    if (mem) mem.tw = tw;
  }
  const foreQ = foreAt(tw);
  return { upperQ, foreQ, handQ, E };
}

// ------------------------------------------------------------------ attacks
// Swings are described in a plane through the shoulder aimed at the target:
//   a = toward the target, b = the direction the swing travels.
// Each key: hand at shoulder + r*(cos phi*a + sin phi*b); blade along (cos theta*a + sin theta*b);
// the edge faces the direction of travel. Times are seconds at agility 1.
const SWING_KEYS = { // compact chambers, like real technique (big wind-ups throw the body around)
  windup: { phi: -80, theta: -125, r: 0.38 },
  strike: { phi: -10, theta: 40, r: 0.56 },
  follow: { phi: 40, theta: 95, r: 0.45 },
};
export function setSwingKeys(k) { Object.assign(SWING_KEYS.windup, k.windup || {}); Object.assign(SWING_KEYS.follow, k.follow || {}); }
export const ATTACKS = {
  horizontal: { label: 'slashes at', kind: 'swing', plane: 'horizontal', weapons: ['sword', 'mace'], range: [0.75, 1.3], windup: 0.42, strike: 0.24, follow: 0.22, recover: 0.35, cost: 0.06, aim: ['chest', 'head', 'upperArmL', 'abdomen'] },
  diagonal: { label: 'hacks at', kind: 'swing', plane: 'diagonal', weapons: ['sword', 'mace'], range: [0.75, 1.3], windup: 0.45, strike: 0.24, follow: 0.24, recover: 0.38, cost: 0.07, aim: ['head', 'chest', 'upperArmL'] },
  overhead: { label: 'brings down a blow at', kind: 'swing', plane: 'overhead', weapons: ['mace', 'sword'], range: [0.7, 1.2], windup: 0.5, strike: 0.26, follow: 0.24, recover: 0.42, cost: 0.09, aim: ['head', 'chest'] },
  backhand: { label: 'swings back at', kind: 'swing', plane: 'backhand', weapons: ['sword', 'mace'], range: [0.75, 1.25], windup: 0.36, strike: 0.22, follow: 0.2, recover: 0.32, cost: 0.05, aim: ['head', 'chest', 'upperArmR'] },
  legcut: { label: 'cuts low at', kind: 'swing', plane: 'low', weapons: ['sword'], range: [0.75, 1.25], windup: 0.4, strike: 0.24, follow: 0.22, recover: 0.36, cost: 0.06, aim: ['thighL', 'thighR', 'shinL'] },
  thrust: { label: 'thrusts at', kind: 'thrust', weapons: ['sword'], range: [0.7, 1.35], windup: 0.3, strike: 0.2, follow: 0.12, recover: 0.3, cost: 0.05, aim: ['chest', 'abdomen', 'head'] },
  // v0.5e (Nick: the mace man walks onto the sword point): out-reached, he first beats the blade out of
  // line with a short downward-across blow at it, then goes in behind it (aim 'blade' = the point on his
  // blade at my striking distance)
  beat: { label: 'beats aside', kind: 'swing', plane: 'diagonal', weapons: ['mace'], range: [0.6, 1.1], windup: 0.32, strike: 0.2, follow: 0.12, recover: 0.2, cost: 0.03, aim: ['blade'], noPick: true },
  jab: { label: 'punches at', kind: 'jab', weapons: ['sword', 'mace', 'none'], range: [0.5, 0.8], windup: 0.15, strike: 0.15, follow: 0.05, recover: 0.2, cost: 0.03, aim: ['head', 'chest'] },
  shove: { label: 'shoves', kind: 'shove', weapons: ['sword', 'mace', 'none'], range: [0.5, 0.85], windup: 0.22, strike: 0.25, follow: 0.1, recover: 0.3, cost: 0.06, aim: ['chest'] },
  kick: { label: 'kicks at', kind: 'kick', weapons: ['sword', 'mace', 'none'], range: [0.5, 1.0], windup: 0.2, strike: 0.25, follow: 0.1, recover: 0.4, cost: 0.08, aim: ['abdomen', 'thighL'] },
};
export const PART_NAMES = {
  pelvis: 'lower body', abdomen: 'belly', chest: 'upper body', head: 'head',
  upperArmL: 'left upper arm', upperArmR: 'right upper arm', forearmL: 'left lower arm', forearmR: 'right lower arm',
  handL: 'left hand', handR: 'right hand', thighL: 'left upper leg', thighR: 'right upper leg',
  shinL: 'left lower leg', shinR: 'right lower leg', footL: 'left foot', footR: 'right foot', blade: 'weapon',
};

// ------------------------------------------------------------------ the brain
export class Brain {
  static recoverAt = 'recover';
  // the weapon in hand (null once dropped)
  get W() { const w = this.f.weapon; return w && !w.dropped ? w : null; }
  get wk() { const w = this.W; return w ? w.kind : 'none'; }
  get reach() { const w = this.W; return 0.55 * this.f.body.hs + (w ? w.def.length * 0.75 : 0.2); }
  constructor(fighter, rng) {
    this.f = fighter; this.rng = rng;
    this.action = null;      // current attack/defence being attempted
    this.cooldown = 1.0 + rng() * 0.8;
    this.plan = null;        // chosen attack waiting to get in range
    this.planTime = 0;
    this.guardUp = 0;
    this.retreat = 0;
    this.attacks = 0;
    const hs = fighter.body.hs;
    this.L1 = 0.27 * hs; this.L2 = 0.26 * hs;
  }

  // ---------------------------------------------------------------- measure (distance)
  // Distances are shoulder-to-target. A swing's blade sweeps through the line to the target lying
  // almost along it (hand ~0.41 hs out), so the point of the blade that lands is the one at the
  // target's distance: aim for the weapon's sweet spot (`sweet`, the last third of a sword, the head
  // of a mace), not the hilt. The step that starts the attack (a lunge with the front foot) covers
  // the last part of the distance, so attacks are launched from just out of reach.
  strikeD(name, downed = false) {
    const a = ATTACKS[name], hs = this.f.body.hs, w = this.W;
    let d;
    if (a.kind === 'swing') d = (w && w.kind === 'mace' && Brain.maceSwingR != null ? Brain.maceSwingR : (Brain.swingR ?? 0.41)) * hs + (w ? w.def.sweet : 0.2);
    else if (a.kind === 'thrust') d = 0.6 * hs + (w ? w.def.length * 0.85 : 0.2);
    else return (a.range[0] + a.range[1]) / 2 * (a.kind === 'kick' ? 1 : 0.9);
    // a target on the floor: the trunk bends down into the blow; reach for it with the tip
    if (downed) d += (Brain.downReach ?? 0.05) * hs;
    return d;
  }
  lungeMax() { return (Brain.lunge ?? 0.35) * this.f.body.hs; }
  weaponAttack(a) { return a.kind === 'swing' || a.kind === 'thrust'; }
  // the farthest distance from which I can land a weapon blow (with the lunge)
  threat() {
    const w = this.W; if (!w) return 0.9;
    if (this._threat == null || this._threatW !== w) this._threatW = w, this._threat = null;
    if (this._threat == null) this._threat = Math.max(...Object.entries(ATTACKS).filter(([, a]) => a.weapons.includes(w.kind) && this.weaponAttack(a)).map(([n]) => this.strikeD(n))) + this.lungeMax();
    return this._threat;
  }
  // distance to wait at: just outside the reach of both weapons
  waitD(opp) {
    const ot = opp.brain && opp.brain.threat ? opp.brain.threat() : 1.3;
    return Math.max(this.threat(), ot) + (Brain.waitMargin ?? 0.2);
  }

  // where to stand and where to face (called by the motor controller each tick)
  intent(dt) {
    const f = this.f, ctrl = f.ctrl, P = f.body.parts;
    if (!f.opponent) return null; // no foe assigned (test scenarios set goals themselves)
    const opp = !f.opponent.out ? f.opponent : null;
    if (!opp) { ctrl.goal = null; ctrl.speedBoost = 1; ctrl.closing = false; return null; }
    const me = vflat(P.pelvis.pos), them = vflat(opp.body.parts.pelvis.pos);
    const to = vsub(them, me), dist = vlen(to), dir = vnorm(to);
    this.dist = dist;
    if (Brain.spacing === false) return this.intentOld(dt, opp, me, dist, dir);
    if (this.fetch) {
      // stand beside the weapon, a little behind and to its left, so the right hand reaches it
      const gp = vflat(gripPoint(f.weapon)), hs = f.body.hs, yaw = ctrl.yaw;
      const fw = v3(Math.sin(yaw), 0, Math.cos(yaw)), lf = v3(Math.cos(yaw), 0, -Math.sin(yaw));
      ctrl.goal = vadd(gp, vadd(vscale(fw, -(Brain.fetchBack ?? 0.22) * hs), vscale(lf, (Brain.fetchSide ?? 0.2) * hs)));
      ctrl.closing = false; ctrl.speedBoost = 1;
      if (ctrl.riseGrace > -(Brain.fetchSettle ?? 0.5)) ctrl.goal = null; // just up: find the feet first
      return opp;
    }
    // everything is decided in shoulder-to-target distance, then turned into a pelvis goal
    const aim = this.plan ? this.plan.aim : 'chest';
    const dAim = this.distToAim(opp, aim);
    let wantD = this.waitD(opp), closing = false;
    // hold ground: a foe walking into my reach is not a reason to back away (that kept the mace out
    // forever); only back off when inside my own shortest blow, or when retreating
    if ((Brain.holdGround ?? true) && !this.plan && !opp.down && dAim < wantD) wantD = Math.max(dAim, this.strikeD(this.wk === 'mace' ? 'overhead' : this.wk === 'none' ? 'jab' : 'thrust') - 0.1 * f.body.hs);
    if (this.plan) {
      const pa = ATTACKS[this.plan.name];
      if (this.weaponAttack(pa)) {
        const sd = this.strikeD(this.plan.name, opp.down);
        wantD = this.inRange ? dAim : sd + (opp.down ? 0 : this.plan.name === 'beat' ? -0.08 * f.body.hs : (Brain.approachWin != null ? Brain.approachWin * f.body.hs : this.lungeMax() * (Brain.approachFrac ?? 0.6)));
      } else wantD = this.inRange ? dAim : this.strikeD(this.plan.name);
      closing = !this.inRange && dAim > wantD + (Brain.closeTol ?? 0.1);
    }
    if (this.action && this.action.phase !== 'recover') wantD = dAim; // hold position mid-attack
    // winded (just up off the floor, or worn out): stand and catch breath instead of walking about;
    // a step on empty muscles is how fighters fell again a second after getting up
    if (f.stamina < (Brain.windedStam ?? 0.12) && !this.action && !this.fetch) { this.winded = true; }
    else if (f.stamina > (Brain.windedStam ?? 0.12) + 0.08) this.winded = false;
    if (this.winded && !this.action) { ctrl.goal = null; ctrl.closing = false; ctrl.speedBoost = 1; return opp; }
    if (this.clinch) {
      // in the clinch: chest to chest (reference: 0.35-0.7 m pelvis to pelvis)
      ctrl.goal = vadd(me, vscale(dir, dist - CLINCH.gap * f.body.hs));
      ctrl.closing = !!CLINCH.walk && this.clinch.phase === 'reach'; ctrl.speedBoost = 1;
      return opp;
    }
    if (this.retreat > 0) { wantD = this.waitD(opp) + 0.2; this.retreat -= dt; }
    if (opp.down && (Brain.downSide ?? true)) {
      // a foe on the floor: stand beside his hips, not at his feet (his crouch rises toward his feet,
      // straight into whoever stands there) and not over his head
      const op = opp.body.parts, axis = vflat(vsub(op.chest.pos, op.pelvis.pos));
      if (vlen(axis) > 0.05) {
        const ax = vnorm(axis), side0 = v3(ax.z, 0, -ax.x), rel = vsub(me, them);
        const side = vdot(rel, side0) >= 0 ? side0 : vscale(side0, -1);
        let spot = vadd(them, vadd(vscale(side, (Brain.downGap ?? 0.85) * f.body.hs), vscale(ax, 0.1 * f.body.hs)));
        // v0.5i (Nick: "the standing opponent should seize the opportunity"; Domas never got a blow in): the
        // spot beside his hips was 1.5 m from his pelvis, out of reach of every blow (shoulder to target
        // 1.5-1.9 m against a 1.1 m window), so the fighter stood planning a blow that never came. With a
        // blow chosen, stand beside the part it's aimed at, at the distance from which it lands.
        if ((Brain.downAim ?? 0) && this.plan && this.weaponAttack(ATTACKS[this.plan.name]) && opp.body.parts[this.plan.aim]) {
          const ap = opp.body.parts[this.plan.aim].pos, S = f.body.parts.chest.worldPoint(f.body.joints.shoulderR.la);
          const v = S.y - (Brain.downDrop ?? 0.35) * f.body.hs - ap.y, sd = this.strikeD(this.plan.name, true);
          const hd = Math.sqrt(Math.max(0.04, sd * sd - v * v)) * (Brain.downAim ?? 0.9);
          // the shoulder sits ~0.12 hs to the right of the pelvis: stand so the weapon shoulder is the one at hd
          spot = vadd(vflat(ap), vadd(vscale(side, Math.max(hd, (Brain.downMin ?? 0.4) * f.body.hs)), vscale(v3(side.z, 0, -side.x), 0.12 * f.body.hs)));
        }
        ctrl.goal = spot; ctrl.closing = false; ctrl.speedBoost = 1;
        // v0.5i: walk to him (a downed man can't strike back; careful fighting footwork took 20 s for 1 m)
        // (only while clear of his body: walking steps beside a body tripped the walker)
        { let near = 9; for (const pb of Object.values(op)) near = Math.min(near, vlen(vsub(vflat(pb.pos), me))); ctrl.downWalk = !!Brain.downWalk && near > (Brain.downWalkClear ?? 0) * f.body.hs; }
        return opp;
      }
    }
    ctrl.downWalk = false;
    let want = dist - dAim + wantD;
    want = Math.max(want, (opp.down ? (Brain.downGap ?? 0.85) : (Brain.minGap ?? 0.75)) * f.body.hs); // no grappling yet: don't stand chest to chest (or on a fallen body)
    const circle = vscale(v3(dir.z, 0, -dir.x), Math.sin(f.world.time * 0.35 + f.seedPhase) * 0.25);
    ctrl.goal = vadd(me, vadd(vscale(dir, dist - want), this.action || opp.down ? v3() : circle));
    ctrl.closing = closing || (this.retreat > 0 && Brain.retreatWalk);
    ctrl.speedBoost = this.plan && (this.plan.charge || this.plan.rush) && dist > want + 0.3 ? (Brain.chargeBoost ?? 1.3) : 1;
    return opp;
  }
  intentOld(dt, opp, me, dist, dir) {
    const f = this.f, ctrl = f.ctrl;
    // preferred distance: just outside my reach while waiting, in range when attacking
    let want = this.reach + (Brain.waitGap ?? 0.45);
    if (this.plan) { const pa = ATTACKS[this.plan.name], rs = pa.kind === 'swing' ? (Brain.swingRange ?? 0.85) : 1; want = this.inRange ? dist : (pa.range[0] + pa.range[1]) * rs / 2 + 0.15; }
    if (this.action && this.action.phase !== 'recover') want = dist; // hold position mid-attack
    if (this.retreat > 0) { want = this.reach + 0.9; this.retreat -= dt; }
    if (opp.down) want = Math.min(want, this.reach + 0.1); // close in on a downed opponent
    want = Math.max(want, (Brain.minGap ?? 1.0) * f.body.hs); // no grappling yet: don't stand chest to chest
    const circle = vscale(v3(dir.z, 0, -dir.x), Math.sin(f.world.time * 0.35 + f.seedPhase) * 0.25);
    ctrl.goal = vadd(me, vadd(vscale(dir, dist - want), this.action ? v3() : circle));
    ctrl.closing = false;
    ctrl.speedBoost = this.plan && this.plan.charge && dist > want + 0.3 ? (Brain.chargeBoost ?? 1.3) : 1;
    return opp;
  }

  think(dt) {
    const f = this.f, opp = f.opponent;
    if (this.clinch && (!opp || opp.out || f.down || f.out || opp.down)) releaseGrab(f, f.down || f.out ? null : `${f.name} lets go of ${this.clinch.opp.name}.`);
    if (!opp || opp.out || f.down) { if (this.action && f.down) this.action = null; this.plan = null; return; }
    this.cooldown -= dt; this.sinceAction = (this.sinceAction ?? 9) + dt;
    // seized: grab back at his weapon arm (footage part 4: both fighters holding each other's sword arm)
    if (this.grabbedBy && !this.clinch && !this.counterTried && !this.action && f.stamina > 0.2 && (f.ctrl.debug.cpOut ?? 0) < 0.03 * f.body.hs) { this.counterTried = true; if (this.rng() < CLINCH.counterP) this.startClinch(this.grabbedBy); }
    if (!this.grabbedBy) this.counterTried = false;
    if (this.clinch) { this.clinchThink(dt); if (this.clinch) { this.driveBody(); return; } }
    const tired = f.stamina < 0.15;
    // defence: see an attack coming
    const oa = opp.brain && opp.brain.action;
    if (!this.action && oa && oa.name !== 'beat' && (oa.phase === 'windup' || oa.phase === 'strike') && this.dist < opp.brain.reach + 0.3 && !this.reacted) {
      this.reacted = true;
      const r = this.rng(), aware = 0.35 + 0.25 * (f.stats.agility ?? 1);
      if (r < aware * 0.6) this.startAction('block', opp);
      else if (r < aware && !this.clinch && !this.grabbedBy) this.retreat = 0.5;
    }
    if (!oa) this.reacted = false;
    // stance: braced when a shove/kick/charge is coming, mobile when closing in, guard otherwise
    const threat = oa && ['shove', 'kick'].includes(oa.def.kind) && oa.phase !== 'recover';
    const charging = opp.brain && opp.brain.plan && opp.brain.plan.charge;
    this.stanceVariant = threat || charging ? 'braced' : (this.plan && this.dist > ATTACKS[this.plan.name].range[1] + 0.3) || this.retreat > 0 ? 'mobile' : 'guard';
    // lost weapon: go and get it back when the foe isn't standing over it
    this.fetch = false; this.picking = false;
    if (!this.W && f.weapon && f.weapon.dropped && Brain.fetch === true && !this.action) {
      const gp = gripPoint(f.weapon), me = vflat(f.body.parts.pelvis.pos), hs = f.body.hs;
      const dMe = vlen(vsub(vflat(gp), me));
      const dOpp = opp && !opp.out && !opp.down ? vlen(vsub(vflat(gp), vflat(opp.body.parts.pelvis.pos))) : 9;
      if (dMe < DROP.fetchD && dOpp > DROP.safeD * (this.fetchOn ? 0.8 : 1)) {
        this.fetch = this.fetchOn = true; this.plan = null;
        const c = f.ctrl.debug.support ? vlen(vsub(vflat(gp), f.ctrl.debug.support)) : dMe;
        this.pickOn = c < (this.pickOn ? 0.8 : 0.55) * hs;
        this.picking = this.pickOn;
        this.fetchT = (this.fetchT ?? 0) + dt;
        if (f.world.time - (f.weapon.dropT ?? 0) > 1 && vlen(vsub(f.body.parts.handR.pos, gp)) < DROP.grabD) { regrip(f); this.fetch = this.fetchOn = this.picking = false; this.fetchT = 0; this._threat = null; }
      } else this.fetchOn = false;
    }
    if (this.fetch) this.stanceVariant = this.picking ? 'pickup' : 'guard';
    this.driveBody();
    if (this.action || tired || this.fetch) return;
    if (f.injury && f.injury.daze > 0) { this.plan = null; return; } // dazed: no attacks for a moment
    if (Brain.noAttack || (Brain.onlyFirst && this.f !== this.f.world.__first)) return;
    // no ground attacks yet: a fighter whose opponent is down waits on guard instead of swinging at
    // the air above them
    if (opp.down && (Brain.attackDowned === false || (Brain.spacing === false && !Brain.attackDowned))) { this.plan = null; return; }
    // out-reached (mace against sword): walking in through the longer weapon's reach just gets me hit.
    // Wait outside it for an opening (the other's blow has just gone past: follow-through, recovery or
    // the pause after it) and then go in at once with a short blow from the chamber. If no opening
    // comes for `openWait` s, go in anyway.
    const outreached = (Brain.punish ?? true) && !opp.down && opp.brain && opp.brain.threat && opp.brain.threat() > this.threat() + 0.15;
    if (outreached && !this.plan) {
      const oa2 = opp.brain.action, ob = opp.brain;
      const open = (oa2 && (oa2.phase === 'follow' || oa2.phase === 'recover')) || (!oa2 && ob.cooldown > 0.35 && ob.sinceAction < 0.6);
      this.waitOpen = (this.waitOpen ?? 0) + dt;
      // his blade just knocked out of line by my beat: that's an opening too
      const beaten = f.world.time - (this.beatT ?? -9) < (Brain.beatOpen ?? 0.7);
      if ((open || beaten) && this.cooldown < 0.6) {
        const name = this.wk === 'mace' ? (this.rng() < 0.6 ? 'overhead' : 'diagonal') : this.wk === 'none' ? (this.rng() < 0.5 ? 'shove' : 'kick') : 'thrust';
        this.plan = { name, charge: beaten && (Brain.beatCharge ?? true), rush: true, aim: this.rng.pick(ATTACKS[name].aim) };
        this.planTime = 0; this.inRange = false; this.waitOpen = 0; this.cooldown = 0; this.beatT = -9;
      } else if (this.wk === 'mace' && (Brain.beat ?? true) && opp.weapon && !opp.weapon.dropped && this.cooldown <= 0 && f.world.time - (this.lastBeatT ?? -9) > (Brain.beatCool ?? 0) && (Brain.beatInLine ? this.dist < opp.brain.threat() + (Brain.beatEdge ?? 0.25) && this.distToAim(opp, 'blade') < this.strikeD('beat') + (Brain.beatInLine ?? 0.1) * f.body.hs && this.pointInLine(opp) : ((this.dist < opp.brain.threat() + (Brain.beatEdge ?? 0.25) && (this.waitOpen > (Brain.beatWait ?? 1.2) || this.distToAim(opp, 'blade') < this.strikeD('beat') + 0.1 * f.body.hs)) || this.waitOpen > (Brain.openWait ?? 4)))) {
        // no opening, and his point is in my face (or he walked in on me): knock it aside first
        this.plan = { name: 'beat', charge: false, aim: 'blade' }; this.lastBeatT = f.world.time;
        this.planTime = 0; this.inRange = false;
      } else if (this.waitOpen < (Brain.openWait ?? 4)) return;
    }
    if (!this.plan && this.cooldown <= 0) {
      this.waitOpen = 0;
      // pick an attack: weighted by what suits the weapon and the distance
      // a downed foe: blows that can reach the floor (overhead, a downward hack, a stab)
      const opts = Object.entries(ATTACKS).filter(([n, a]) => a.weapons.includes(this.wk) && !a.noPick && (!opp.down || Brain.spacing === false || ['overhead', 'diagonal', 'thrust'].includes(n) || (this.wk === 'none' && n === 'kick')));
      const w = opts.map(([name, a]) => {
        let k = 1;
        if (a.kind === 'swing') k = 3; if (name === 'overhead' && this.wk === 'mace') k = 4;
        if (name === 'thrust') k = 3;
        if (a.kind === 'kick') k = 0.6; if (a.kind === 'jab') k = 0.7;
        if (a.kind === 'shove') k = opp.ctrl.debug.cpOut > 0 || opp.ctrl.mode === 'step' ? 2 : 0.5;
        if (this.dist < a.range[0]) k *= 2; // already close: favour close attacks
        if (Brain.spacing !== false && !this.weaponAttack(a) && this.dist > a.range[1] + 0.15) k = 0; // out at weapon range: kicks, punches and shoves only when already close
        return k;
      });
      let r = this.rng() * w.reduce((s, x) => s + x, 0), i = 0;
      while (r > w[i]) { r -= w[i]; i++; }
      const name = opts[i][0];
      const canCharge = ['shove', 'overhead', 'horizontal'].includes(name) && this.dist > this.reach + 0.8;
      let aimAt = this.rng.pick(ATTACKS[name].aim);
      if (opp.down && Brain.spacing !== false) { // on the floor: the nearest of the big targets
        const S = f.body.parts.chest.pos;
        aimAt = ['head', 'chest', 'abdomen', 'thighL', 'thighR'].map((k) => [k, vlen(vsub(opp.body.parts[k].pos, S)) + this.rng() * 0.15]).sort((x, y) => x[1] - y[1])[0][0];
      }
      this.plan = { name, charge: canCharge && this.rng() < 0.25, aim: aimAt };
      this.planTime = 0; this.inRange = false;
    }
    if (this.plan && Brain.spacing !== false) {
      this.planTime += dt;
      const a = ATTACKS[this.plan.name];
      // a stomp/kick at a foe on the floor: measured along the floor from my hips
      const lowKick = opp.down && !this.weaponAttack(a);
      const d = lowKick ? vlen(vsub(vflat(opp.body.parts[this.plan.aim].pos), vflat(f.body.parts.pelvis.pos))) : this.distToAim(opp, this.plan.aim);
      let lo, hi;
      // too close for the sweet spot: a shortened blow (hand nearer the body, elbow bent) still lands it, down to rMin of the arm's reach
      if (this.weaponAttack(a)) { const sd = this.strikeD(this.plan.name, opp.down); lo = sd - (a.kind === 'swing' ? (1 - (Brain.rMin ?? 0.55)) * (Brain.swingR ?? 0.41) * f.body.hs : 0.12 * f.body.hs); hi = sd + (opp.down ? (Brain.downHi ?? 0.1) * f.body.hs : this.plan.name === 'beat' ? 0.03 * f.body.hs : Brain.entryMax != null && (!this.plan.rush || Brain.entryRush) ? Brain.entryMax * f.body.hs : this.lungeMax()); }
      else if (lowKick) { lo = 0.3 * f.body.hs; hi = 0.95 * f.body.hs; }
      else { lo = a.range[0] - 0.15; hi = a.range[1]; }
      if (this.plan.charge && Brain.entryMax == null) hi += 0.35;
      this.dbgPlan = { d, lo, hi };
      // v0.5g loaded guard: near measure the weapon goes up into the blow's chamber and waits there,
      // so the blow itself is a short, fast delivery (footage §2, §10: the guard is the wind-up)
      if ((Brain.loadD ?? -1) >= 0 && this.weaponAttack(a) && this.plan.name !== 'beat' && !opp.down) {
        const on = d <= hi + (this.plan.loaded ? Brain.loadD + 0.15 : Brain.loadD) * f.body.hs;
        if (on && !this.plan.loaded) this.plan.loadT = 0;
        this.plan.loaded = on;
        if (on) this.plan.loadT += dt;
      }
      if (this.planTime > (this.plan.rush ? (Brain.rushTimeout ?? 3) : (Brain.planTimeout ?? 6))) this.plan = null;
      else if (d >= lo && d <= hi) {
        const c = f.ctrl, toO = vflat(vsub(opp.body.parts.pelvis.pos, f.body.parts.pelvis.pos));
        const facing = Math.abs(wrapAngle(Math.atan2(toO.x, toO.z) - c.yaw)) < (Brain.faceTol ?? 0.35);
        const sd0 = this.weaponAttack(a) ? this.strikeD(this.plan.name, opp.down) : 0;
        const gapLeft = this.weaponAttack(a) && (!opp.down || Brain.downEntry) ? d - sd0 : 0;
        this.plan.inT = (this.plan.inT ?? 0) + dt;
        const patient = this.plan.inT < (Brain.stepPatience ?? 1.5); // the careful step-in didn't happen: commit with a lunge instead
        if ((Brain.stepFirst ?? true) && patient && (!this.plan.rush || Brain.rushStep !== false) && gapLeft > (Brain.stepGap ?? 0.1) * f.body.hs) {
          // out of measure: a deliberate step in first (weight onto the rear foot, the front foot
          // goes forward), then the blow from where it lands. Slower than a lunge, but the body stays
          // balanced over its feet.
          this.inRange = true;
          // v0.5e (Nick: "walks all the way face to face before striking"): the footwork's own weight
          // shifts and settle time kept vetoing the step-in, so a fighter hovered at the edge of his
          // window for 6-10 s until the foe walked onto him. Now the step-in takes over from footwork,
          // and any forward step already under way becomes the entry.
          const eager = Brain.eagerEntry ?? true;
          const sw = c.swing, toward = sw && sw.fixedEnd ? vdot(vsub(vflat(sw.fixedEnd), vflat(sw.start)), vnorm(toO)) : 0;
          if (eager && c.mode === 'stand' && c.unweight && !c.requestDelib && !this.plan.stepReq) c.unweight = null;
          if (c.mode === 'stand' && !c.unweight && !c.requestDelib && facing && (c.debug.cpOut ?? 0) === 0 && c.settle <= (eager ? 0.15 : 0)) {
            c.requestDelib = { side: c.stance.lead, delta: vscale(v3(Math.sin(c.yaw), 0, Math.cos(c.yaw)), Math.min(gapLeft, this.lungeMax())) };
            this.plan.stepReq = true;
          } else if ((Brain.enterBlow ?? true) && (this.plan.stepReq || (eager && toward > 0.04 * f.body.hs)) && this.weaponAttack(a) && c.mode === 'step' && c.swing && c.swing.deliberate && !c.swing.catch && facing) {
            // enter with the blow (footage §1, §10): the weapon rises to the chamber while the front foot
            // is in the air; the cut goes once the foot is down (a cut during the step tips the body)
            const plan = this.plan;
            this.startAction(plan.name, opp, plan.aim);
            this.action.holdLand = true; this.action.entry = true;
            this.plan = null;
          }
        } else if ((c.mode === 'stand' && c.bothPlanted && facing && (c.debug.cpOut ?? 0) < 0.01 * f.body.hs)
          // a rush through the opening: the short blow from the chamber goes as soon as it's in range,
          // even with a foot still moving, as long as the body isn't tipping
          || (this.plan.rush && (Brain.rushAnyFoot ?? true) && (c.mode === 'stand' || c.mode === 'step') && facing && (c.debug.cpOut ?? 0) < 0.03 * f.body.hs && gapLeft < 0.08 * f.body.hs)) {
          const plan = this.plan;
          c.unweight = null; // a weight shift for footwork gives way to the blow
          this.startAction(plan.name, opp, plan.aim);
          if (a.kind === 'swing' && gapLeft < 0) this.action.rScale = clamp(1 + gapLeft / ((Brain.swingR ?? 0.41) * f.body.hs), Brain.rMin ?? 0.55, 1);
          // the lunge: the front foot steps in as the blow starts, covering what's left of the distance
          if (this.weaponAttack(a)) {
            const sd = this.strikeD(plan.name, opp.down), len = clamp(d - sd, 0, this.lungeMax());
            // (a lunge step during the swing tips the body over too often: off unless Brain.stepFirst is false)
            this.action.lunge = len > 0.04 * f.body.hs && !opp.down && Brain.stepFirst === false ? len : 0; // no lunging over a body on the floor (it trips)
          }
          this.plan = null;
        } else this.inRange = true; // in range: stop moving and let the feet settle before striking
      } else this.inRange = false;
    } else if (this.plan) {
      this.planTime += dt;
      const a = ATTACKS[this.plan.name];
      const d = this.distToAim(opp, this.plan.aim);
      const early = this.plan.charge ? 0.35 : 0; // a charging fighter launches the attack on the way in
      const rs = a.kind === 'swing' ? (Brain.swingRange ?? 0.85) : 1; // swings launched from closer in (the blade's sweet spot, not its tip)
      if ((d >= a.range[0] * rs - 0.15 && d <= a.range[1] * rs + early) || this.planTime > (Brain.planTimeout ?? 6)) {
        if (this.planTime > (Brain.planTimeout ?? 6)) this.plan = null;
        else if (f.ctrl.mode === 'stand' && (f.ctrl.settle <= 0.1 || (Brain.plantInRange ?? 1)) && f.ctrl.bothPlanted) { this.startAction(this.plan.name, opp, this.plan.aim); this.plan = null; }
        else this.inRange = true; // in range: stop moving and let the feet settle before striking
      }
    }
  }

  // the legs and hips power the attack: weight back and hips coiled in the wind-up, weight driven
  // onto the front foot and hips uncoiling in the strike; the feet stay planted meanwhile
  driveBody() {
    const c = this.f.ctrl, a = this.action;
    c.holdFeet = !!(a && a.name !== 'block') || !!((Brain.plantInRange ?? 1) && this.plan && this.inRange); // in range: plant the feet and strike
    c.weightBias = null; c.hipTwist = 0;
    if (!a || a.name === 'block' || Brain.noDrive) return;
    if (a.holdLand && c.mode === 'step') return; // the step carries the weight; the drive starts on landing
    const k = a.def.kind, back = a.def.plane === 'backhand' ? -1 : 1;
    if (a.phase === 'windup') { c.weightBias = 0.3; c.hipTwist = k === 'swing' ? -0.22 * back : k === 'thrust' ? -0.12 : 0; }
    else if (a.phase === 'strike') { c.weightBias = 0.72; c.hipTwist = k === 'swing' ? 0.18 * back : k === 'thrust' ? 0.1 : 0; }
    else if (a.phase === 'follow') { c.weightBias = 0.65; c.hipTwist = k === 'swing' ? 0.18 * back : 0; }
  }

  // after a blow: into the clinch, or step back out of measure (footage: nobody stays planted in range)
  afterBlow(act) {
    const f = this.f, opp = act.opp;
    if (act.name === 'beat') { this.beatT = f.world.time; this.cooldown = 0; return; } // straight in behind it
    if (CLINCH.on && Brain.clinch !== false && opp && opp.brain && opp.body.parts.forearmR && !opp.down && !opp.out && act.name !== 'block' && f.stamina > 0.3) {
      const d = vlen(vflat(vsub(opp.body.parts.pelvis.pos, f.body.parts.pelvis.pos)));
      const steady = (f.ctrl.debug.cpOut ?? 0) < 0.02 * f.body.hs && f.ctrl.mode === 'stand';
      if (steady && d < CLINCH.enterD * f.body.hs && this.rng() < (this.W ? CLINCH.p : CLINCH.pUnarmed)) { this.startClinch(opp); return; }
    }
    if (this.rng() < (Brain.exitP ?? 0.35)) this.retreat = 0.6;
  }
  startClinch(opp) {
    this.clinch = { opp, phase: 'reach', t: 0, slip: 0, dur: CLINCH.durMin + this.rng() * (CLINCH.durMax - CLINCH.durMin) };
    this.plan = null; this.retreat = 0;
    this.clinches = (this.clinches ?? 0) + 1;
    this.f.events.push({ t: this.f.world.time, type: 'clinch', who: this.f.name, text: `${this.f.name} closes in and reaches for ${opp.name}'s arm.`, cls: 'sys' });
  }
  clinchThink(dt) {
    const f = this.f, c = this.clinch, opp = c.opp, hs = f.body.hs;
    c.t += dt;
    const hand = f.body.parts.handL.pos, fa = opp.body.parts.forearmR;
    if (c.phase === 'reach') {
      const dd = vlen(vsub(segNearest(fa, hand), hand)) - (fa.shape.r ?? 0.04) - (f.body.parts.handL.shape.r ?? 0.04);
      // close in with quick steps of the front foot (the rear foot follows by itself as the stance reforms)
      const ctl = f.ctrl, gapNow = vlen(vflat(vsub(opp.body.parts.pelvis.pos, f.body.parts.pelvis.pos)));
      if ((CLINCH.stepIn ?? 0) > 0 && ctl.mode === 'stand' && !ctl.unweight && !ctl.requestStep && (ctl.debug.cpOut ?? 0) < 0.01 * hs && c.t - (c.stepT ?? -9) > (CLINCH.stepEvery ?? 0.45) && gapNow > (CLINCH.gap + 0.15) * hs) {
        const dir = vnorm(vflat(vsub(opp.body.parts.pelvis.pos, f.body.parts.pelvis.pos)));
        ctl.requestStep = { side: ctl.stance.lead, delta: vscale(dir, Math.min(gapNow - CLINCH.gap * hs, (CLINCH.stepIn ?? 0.3) * hs)), T: 0.28 / Math.sqrt(f.stats.agility ?? 1) };
        c.stepT = c.t;
      }
      if (dd < CLINCH.grabD) {
        c.grab = makeGrab(f, opp); c.phase = 'hold'; c.t = 0;
        if (opp.brain) opp.brain.grabbedBy = f;
        this.cooldown = Math.max(this.cooldown, CLINCH.cool[0]);
        this.grabs = (this.grabs ?? 0) + 1;
      } else {
        const why = c.t > CLINCH.reachT ? 'time' : this.action ? 'action' : (f.ctrl.debug.cpOut ?? 0) > (CLINCH.abortCp ?? 0.1) * hs && f.ctrl.swing && f.ctrl.swing.catch ? 'balance' : vlen(vflat(vsub(opp.body.parts.pelvis.pos, f.body.parts.pelvis.pos))) > (CLINCH.enterD + 0.3) * hs ? 'far' : null;
        if (why) { f.events.push({ t: f.world.time, type: 'clinchfail', why, hidden: true, text: `${f.name} can't get hold of ${opp.name} (${why}).` }); releaseGrab(f); this.retreat = 0.6; }
      }
      return;
    }
    // holding: the grip slips when he pulls harder than it holds
    const off = vlen(vsub(f.body.parts.handL.pos, fa.worldPoint(c.grab.lb)));
    c.slip = c.grab.saturated ? c.slip + dt : Math.max(0, c.slip - dt);
    if (c.slip > CLINCH.slipT || off > 0.06) { releaseGrab(f, `${opp.name} tears his arm free of ${f.name}'s grip.`); this.retreat = 0.6; return; }
    if (c.t > c.dur || f.stamina < 0.15) {
      // break off: shove him away, or let go and step back out
      const shove = this.rng() < CLINCH.shoveP && !this.action;
      releaseGrab(f, `${f.name} lets go of ${opp.name}.`);
      if (shove) this.startAction('shove', opp, 'chest'); else this.retreat = 0.8;
      return;
    }
    // short blows in the clinch: shortened cuts (elbow bent), the pommel, a kick
    if (this.action || this.cooldown > 0 || f.stamina < 0.15 || (f.injury && f.injury.daze > 0) || Brain.noAttack) return;
    const opts = this.W ? [['diagonal', 3], ['overhead', 2], ['horizontal', 1], ['kick', 1]] : [['kick', 2], ['shove', 1]];
    let r = this.rng() * opts.reduce((a, o) => a + o[1], 0), i = 0;
    while (r > opts[i][1]) { r -= opts[i][1]; i++; }
    const name = opts[i][0];
    if (name === 'shove') { releaseGrab(f, null); this.startAction('shove', opp, 'chest'); return; }
    this.startAction(name, opp, this.rng.pick(ATTACKS[name].aim));
    if (ATTACKS[name].kind === 'swing') this.action.rScale = Brain.rMin ?? 0.55;
  }

  // v0.5h: his point is in line with me (aimed within ~25° of my chest): only then is there something to beat aside
  pointInLine(opp) {
    const w = opp.weapon; if (!w || w.dropped) return false;
    const g = gripPoint(w), ax = qrot(w.bodies[0].q, AXIS_Z), to = vnorm(vsub(this.f.body.parts.chest.pos, g));
    return vdot(ax, to) > Math.cos((Brain.inLineDeg ?? 25) * deg);
  }
  distToAim(opp, aim) {
    const S = this.f.body.parts.chest.worldPoint(this.f.body.joints.shoulderR.la);
    // a foe on the floor: the attacker bends over to strike, bringing the shoulder down
    if (opp.down && Brain.spacing !== false) S.y -= (Brain.downDrop ?? 0.35) * this.f.body.hs;
    return vlen(vsub(this.aimPos(opp, aim), S));
  }
  // where an aim is: a body part, or ('blade') the point on his weapon at my beat's striking distance
  aimPos(opp, aim) {
    if (aim !== 'blade') return opp.body.parts[aim].pos;
    const w = opp.weapon;
    if (!w || w.dropped) return opp.body.parts.handR.pos;
    const S = this.f.body.parts.chest.worldPoint(this.f.body.joints.shoulderR.la), b0 = w.bodies[0];
    const ax = qrot(b0.q, AXIS_Z), g = gripPoint(w), sd = this.strikeD('beat') * (Brain.beatAimK ?? 0.85), L = w.def.length;
    let best = g, bd = Infinity;
    for (let k = 3; k <= 10; k++) { const p = vadd(g, vscale(ax, L * k / 10)), e = Math.abs(vlen(vsub(p, S)) - sd); if (e < bd) { bd = e; best = p; } }
    return best;
  }

  startAction(name, opp, aim = 'chest') {
    const ag = Math.sqrt(this.f.stats.agility ?? 1);
    const a = name === 'block' ? { kind: 'block', windup: 0.18, strike: 0.35, follow: 0.05, recover: 0.2, cost: 0.02 } : ATTACKS[name];
    this.action = { name, def: a, phase: 'windup', t: 0, opp, aim, ag, logged: false, loaded: !!(this.plan && this.plan.loaded && this.plan.loadT > (Brain.loadMinT ?? 0.25) && this.plan.name === name) };
    this.f.stamina = Math.max(0, this.f.stamina - a.cost);
    if (name !== 'block') {
      this.attacks++;
      this.f.events.push({ t: this.f.world.time, type: 'attempt', who: this.f.name, text: `${this.f.name} ${a.label} ${opp.name}'s ${PART_NAMES[aim]}${this.plan && this.plan.charge ? ' after a running start' : ''}.`, cls: 'sys', attack: name });
      if (a.kind === 'kick') this.f.ctrl.requestKick = { target: opp.body.parts[aim], T: (a.windup + a.strike + a.follow) / ag };
    }
  }

  // a blow called off before it goes: back to guard, a moment's pause, then re-measure
  abortAction(act) {
    const f = this.f;
    act.aborted = true; this.action = null; this.sinceAction = 0;
    this.aborts = (this.aborts ?? 0) + 1;
    this.cooldown = (0.4 + this.rng() * 0.6) * (Brain.cooldownScale ?? 1) / act.ag;
    f.events.push({ t: f.world.time, type: 'abort', who: f.name, text: `${f.name} checks his blow: ${act.opp.name} is out of reach.`, cls: 'sys' });
  }

  // set arm and spine muscle targets (called by the controller each tick)
  upperBody(dt) {
    const f = this.f, P = f.body.parts, J = f.body.joints, hs = f.body.hs;
    const yaw = f.ctrl.yaw;
    const fwd = v3(Math.sin(yaw), 0, Math.cos(yaw)), left = v3(Math.cos(yaw), 0, -Math.sin(yaw)), up = v3(0, 1, 0);
    const SR = P.chest.worldPoint(J.shoulderR.la), SL = P.chest.worldPoint(J.shoulderL.la);
    let twist = 0, bend = 0.04, kp = Brain.guardKp ?? 12; // a relaxed guard: contact deflects the arm, not the body
    let right = null, leftHand = null;
    const act = this.action;
    const opp = act ? act.opp : (f.opponent && !f.opponent.out ? f.opponent : null);
    const tgt = act ? this.aimPos(opp, act.aim) : opp ? opp.body.parts.head.pos : vadd(SR, vscale(fwd, 1));

    // default guard: sword or mace held forward, point toward the opponent's face; left fist up
    const toT = vnorm(vsub(tgt, SR));
    // v0.5e (Nick: the idle blade rests inches from the foe): the guard hand is held nearer the body and
    // the point rides higher, so the blow has to travel (Brain.guardFwd / guardRise; were 0.3 / 0.35)
    right = { W: vadd(SR, vadd(vadd(vscale(fwd, (Brain.guardFwd ?? 0.2) * hs), vscale(up, -0.2 * hs)), vscale(left, 0.08 * hs))), blade: vnorm(vadd(toT, vscale(up, Brain.guardRise ?? 0.7))), edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, -0.6)) };
    leftHand = { W: vadd(SL, vadd(vadd(vscale(fwd, 0.28 * hs), vscale(up, -0.08 * hs)), vscale(left, -0.06 * hs))), blade: vnorm(vadd(fwd, vscale(up, 0.3))), edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, 0.5)) };
    // mace: held chambered over the shoulder, head behind the neck (reference footage, Dec 7): the guard
    // is the wind-up, so the blow comes from there in ~0.2 s instead of a telegraphed swing
    if (this.wk === 'mace' && (Brain.maceChamber ?? true)) right = this.chamberPose(SR, tgt, up, left, hs);
    const pl = !act && this.plan && this.plan.loaded && opp ? this.plan : null;
    // (the mace is already held in its chamber; its other blows load from there)
    if (pl && !this.picking && !this.clinch && !(this.wk === 'mace' && (Brain.maceChamber ?? true) && ['overhead', 'diagonal'].includes(ATTACKS[pl.name].plane))) {
      const pa = { def: ATTACKS[pl.name], opp, aim: pl.aim, name: pl.name };
      const pose = this.attackPose(pa, 'windup', 0, SR, SL, this.aimPos(opp, pl.aim), fwd, left, up, hs);
      if (pose.right) right = pose.right;
      if ((Brain.loadTwist ?? 0.5) > 0) twist = (pose.twist ?? 0) * (Brain.loadTwist ?? 0.5); // coiled, but not fully
    }
    if (this.picking && f.weapon && f.weapon.dropped) {
      const gp = gripPoint(f.weapon);
      right = { W: vadd(gp, vscale(up, 0.02)), blade: vnorm(vsub(gp, SR)), edge: fwd, bulge: vadd(vscale(left, -1), vscale(up, -0.3)) };
      bend = Brain.pickBend ?? 1.3;
    }

    if (this.clinch && this.clinch.opp) {
      // the off hand: reaching for his weapon wrist, then holding it out of line (out to my left and down)
      const cl = this.clinch;
      if (cl.phase === 'reach') { const gp = grabPoint(cl.opp); leftHand = { W: gp, blade: vnorm(vsub(gp, SL)), edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, 0.5)) }; }
      else leftHand = { W: vadd(SL, vadd(vadd(vscale(fwd, 0.3 * hs), vscale(left, CLINCH.pull * hs)), vscale(up, -0.15 * hs))), blade: fwd, edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, 0.5)) };
      this.clinchLeft = true;
    } else this.clinchLeft = false;
    if (act) {
      const d = act.def, ag = act.ag;
      if (act.lunge && !act.lunged && f.ctrl.mode === 'stand' && (d.kind === 'swing' ? act.phase === 'windup' : act.phase === 'strike')) {
        // step in with the front foot: the foot lands as the blade comes round (swings) or as the point goes out (thrusts)
        act.lunged = true;
        const lead = f.ctrl.stance.lead;
        f.ctrl.unweight = null;
        f.ctrl.requestStep = { side: lead, delta: vscale(fwd, act.lunge), T: Math.max(0.22, d.windup * 0.75) / act.ag };
      }
      act.t += dt;
      const tm = ag * (Brain.tempo ?? 1); // tempo < 1: slower, more deliberate attacks
      const wu = Brain.windupScale ?? 1; // < 1: a shorter, less telegraphed wind-up
      // from the mace's chamber the overhead and diagonal blows need almost no wind-up
      const ch = this.wk === 'mace' && (Brain.maceChamber ?? true) && d.kind === 'swing' ? (['overhead', 'diagonal'].includes(d.plane) ? (Brain.chamberWindup ?? 0.25) : (Brain.chamberWindupOther ?? 0.7)) : 1;
      const lw = act.loaded ? (Brain.loadedWindup ?? 1) : 1; // from a loaded guard the arm is already in the chamber
      const durs = { windup: d.windup * wu * Math.min(ch, lw) / tm, strike: d.strike / tm, follow: d.follow / tm, recover: d.recover / tm };
      // an entry: the chamber is held until the stepping foot is down (at most landWait s longer)
      const waitLand = act.holdLand && act.phase === 'windup' && f.ctrl.mode === 'step' && act.t < durs.windup + (Brain.landWait ?? 0.4);
      // v0.5g launch gate: the cut only goes if the target is where the blade will be. Out of reach at the
      // end of the wind-up (he stepped back, or the entry step fell short), the chamber is held a moment
      // and then the blow is called off instead of cutting the air (Brain.gateTol hs, Brain.gateHold s)
      let gate = null;
      if (Brain.gateTol != null && act.phase === 'windup' && act.t > durs.windup && !waitLand && this.weaponAttack(d) && act.name !== 'beat' && !this.clinch && !act.opp.down && !act.opp.out) {
        const err = this.distToAim(act.opp, act.aim) - this.strikeD(act.name, false);
        const tol = typeof Brain.gateTol === 'object' ? (Brain.gateTol[this.wk] ?? 0.2) : Brain.gateTol;
        if (err > tol * hs) { act.gateT = (act.gateT ?? 0) + dt; gate = act.gateT < (Brain.gateHold ?? 0.4) ? 'hold' : 'abort'; }
        act.gateErr = err;
      }
      if (gate === 'abort') this.abortAction(act);
      else if (act.t > durs[act.phase] && !waitLand && gate !== 'hold') {
        act.t = 0;
        act.phase = { windup: 'strike', strike: 'follow', follow: 'recover', recover: 'done' }[act.phase];
        if (act.phase === 'strike' && act.def.kind === 'swing' && Brain.stepIn && f.ctrl.mode === 'stand') {
          // a committed blow: step in with the front foot as the blade comes round, when the target
          // has drifted (or stepped) out of the blade's sweet spot
          const d = this.distToAim(act.opp, act.aim), sweet = (Brain.sweet ?? 0.95) * f.body.hs;
          if (d > sweet) {
            const lead = f.ctrl.stance.lead, yaw = f.ctrl.yaw, len = Math.min(d - sweet, Brain.stepInMax ?? 0.3);
            f.ctrl.requestStep = { side: lead, delta: vscale(v3(Math.sin(yaw), 0, Math.cos(yaw)), len), T: 0.24 / act.ag };
          }
        }
        if (act.phase === 'strike' && act.def.kind === 'thrust' && f.ctrl.mode === 'stand' && act.lunge == null) {
          // the lunge: the front foot shoots forward as the point goes out
          const lead = f.ctrl.stance.lead, yaw = f.ctrl.yaw;
          f.ctrl.requestStep = { side: lead, delta: vscale(v3(Math.sin(yaw), 0, Math.cos(yaw)), 0.22 * hs), T: 0.22 / act.ag };
        }
        if (act.phase === Brain.recoverAt && act.lunged && f.ctrl.mode === 'stand' && Brain.lungeRecover !== 0) {
          // recover from the lunge: the front foot comes back (or the rear foot follows up), so the
          // stance is whole again instead of left long and narrow
          const lead = f.ctrl.stance.lead, rear = lead === 'L' ? 'R' : 'L';
          const back = (Brain.lungeRecover ?? 1) > 0;
          f.ctrl.unweight = null;
          f.ctrl.requestStep = { side: back ? lead : rear, delta: vscale(fwd, (back ? -1 : 1) * act.lunge * Math.abs(Brain.lungeRecover ?? 1)), T: 0.3 / act.ag };
        }
        if (act.phase === 'done') {
          this.action = null; this.sinceAction = 0;
          this.cooldown = (0.5 + this.rng() * 1.0) * (Brain.cooldownScale ?? 1) / ag + (f.stamina < 0.4 ? 0.8 : 0);
          if (act.opp && act.opp.down && !act.opp.out) this.cooldown *= Brain.downCool ?? 1; // v0.5i: press a downed foe
          if (this.clinch) this.cooldown = CLINCH.cool[0] + this.rng() * (CLINCH.cool[1] - CLINCH.cool[0]);
          else this.afterBlow(act);
        }
      }
      if (this.action) {
        const u = clamp(act.t / durs[act.phase], 0, 1);
        const pose = this.attackPose(act, act.phase, u, SR, SL, tgt, fwd, left, up, hs);
        if (pose.right && !Brain.noArmMove) right = pose.right;
        if (pose.left && !Brain.noArmMove && !(this.clinch && this.clinch.grab)) leftHand = pose.left;
        twist = Brain.noTwist ? 0 : (pose.twist ?? 0); bend = pose.bend ?? bend; kp = Brain.noArmMove ? kp : (pose.kp ?? 22);
      }
    }
    // spine: twist into the swing, bend toward low targets. Trunk rotation builds at a human rate
    // (snapping it in spins the whole body on its feet: foot friction only resists ~70 N*m of twist)
    const maxRate = (Brain.twistRate ?? 3) * dt;
    this.twistS = (this.twistS ?? 0) + clamp(twist - (this.twistS ?? 0), -maxRate, maxRate);
    twist = this.twistS;
    J.lowerBack.kp = J.upperBack.kp = Brain.spineKp ?? 12;
    J.lowerBack.target = qmul(qaxis(v3(0, 1, 0), twist * 0.4), qaxis(v3(1, 0, 0), 0.02 + bend * 0.4));
    J.upperBack.target = qmul(qaxis(v3(0, 1, 0), twist * 0.6), qaxis(v3(1, 0, 0), 0.02 + bend * 0.6));
    J.neck.target = qaxis(v3(1, 0, 0), -0.12 - bend);
    // v0.5e: deliberate arms. Joint set points move at most this fast (deg/s); a blow is still quick.
    const R = Brain.armRate ?? { guard: 300, windup: 450, strike: 1100, follow: 700, recover: 400 };
    this.armRate = R ? (R[act ? act.phase : pl ? 'windup' : 'guard'] ?? R.guard) : 0; this.armDt = dt;
    this.setArm('R', SR, right, kp);
    this.setArm('L', SL, leftHand, this.clinchLeft ? (Brain.clinchKp ?? 30) : Math.min(kp, 30));
    const tense = act && act.phase !== 'recover' && !Brain.noTense ? 1 : (Brain.guardStrength ?? 0.6);
    for (const n of ['shoulderR', 'elbowR', 'wristR', 'shoulderL', 'elbowL', 'wristL']) J[n].strengthScale *= tense;
    // a seized arm: his hand on my wrist takes most of its leverage
    if (this.grabbedBy) for (const n of ['shoulderR', 'elbowR', 'wristR']) J[n].strengthScale *= CLINCH.heldArm;
  }

  setArm(side, S, t, kp) {
    const J = this.f.body.joints, P = this.f.body.parts;
    const ik = armIK(S, t.W, t.bulge, t.blade, t.edge, this.L1, this.L2, J[`wrist${side}`].limits, side === 'R' && (!Brain.edgeStrikeOnly || (this.action && this.action.phase !== 'windup')) ? (Brain.edgeIK ?? 0.7) : 0, (this.ikMem ??= {})[side] ??= {}, side === 'R' && this.wk === 'mace' ? (Brain.macePerp ?? 0) : 0);
    // trim each joint's target to what that joint can actually do (no muscle fighting a limit)
    // v0.5e: a rotation near 180° has two rotation-vector spellings (one each way round). Clamping
    // the "other" spelling against the limits gave a totally different pose, so the shoulder target
    // jumped ~150° in one tick in the mace's overhead chamber and the arm whipped the mace round like a
    // nunchaku. Use the spelling (and its clamped result) nearest this joint's last target.
    const reach = (j, parentQ, childQ, lim = j.limits) => {
      const rv = qtoRotVec(qmul(qconj(parentQ), childQ)), L = lim;
      const cl = (r) => v3(clamp(r.x, L.x[0] * 0.92, L.x[1] * 0.92), clamp(r.y, L.y[0] * 0.92, L.y[1] * 0.92), clamp(r.z, L.z[0] * 0.92, L.z[1] * 0.92));
      let c = cl(rv);
      if (Brain.ikUnwrap ?? true) {
        // cost: how much the limits distort the spelling (the reachable one wins), plus a little
        // continuity with the last target so the choice doesn't chatter
        const a = vlen(rv), ref = j._tgtRv ?? c, kc = Brain.ikCont ?? 0.25;
        if (a > 1.2) {
          const r2 = vscale(rv, (a - 2 * Math.PI) / a), c2 = cl(r2);
          if (vlen(vsub(c2, r2)) + kc * vlen(vsub(c2, ref)) < vlen(vsub(c, rv)) + kc * vlen(vsub(c, ref))) c = c2;
        }
        // and a muscle can only move its set point so fast (deg/s by phase; Brain.armRate). The wrist is
        // the slowest: the hand holds a heavy head, so the forearm and shoulder swing it, not the wrist.
        const rate = (this.armRate ?? 0) * (j === J[`wrist${side}`] ? (Brain.wristRateK ?? 0.6) : 1);
        if (rate > 0 && j._tgtRv) {
          const dlt = vsub(c, j._tgtRv), L = vlen(dlt), mx = rate * deg * (this.armDt ?? 1 / 240);
          if (L > mx) c = vadd(j._tgtRv, vscale(dlt, mx / L));
        }
        j._tgtRv = c;
      }
      return qmul(parentQ, qfromRotVec(c));
    };
    const upperQ = reach(J[`shoulder${side}`], P.chest.q, ik.upperQ);
    const foreQ = reach(J[`elbow${side}`], upperQ, ik.foreQ);
    // a mace is held with a locked wrist (hammer grip, reference clips §3): the hand's set point stays in a
    // narrower range so the haft follows the forearm instead of flopping about the wrist
    const wl = J[`wrist${side}`].limits, mk = side === 'R' && this.wk === 'mace' ? (Brain.maceWristK ?? 0.5) : 1;
    const handQ = reach(J[`wrist${side}`], foreQ, ik.handQ, mk < 1 ? { x: [wl.x[0] * mk, wl.x[1] * mk], y: wl.y, z: [wl.z[0] * mk, wl.z[1] * mk] } : wl);
    // arms ride with the torso: targets are relative to the actual chest (not fixed in the world),
    // so a rocking torso isn't fought by the arms and the weapon's inertia
    J[`shoulder${side}`].targetWorld = null; J[`elbow${side}`].targetWorld = null; J[`wrist${side}`].targetWorld = null;
    J[`shoulder${side}`].target = qmul(qconj(P.chest.q), upperQ);
    J[`elbow${side}`].target = qmul(qconj(upperQ), foreQ);
    J[`wrist${side}`].target = qmul(qconj(foreQ), handQ);
    J[`shoulder${side}`].kp = kp; J[`elbow${side}`].kp = kp; J[`wrist${side}`].kp = kp;
  }

  // the overhead wind-up key, aimed at the target: hand above the shoulder, head of the weapon behind it
  chamberPose(SR, tgt, up, left, hs) {
    const a = vnorm(vsub(tgt, SR)), b = orth(vscale(up, -1), a) || vscale(up, -1), K = SWING_KEYS.windup;
    const phi = K.phi * deg, theta = K.theta * deg, r = K.r * hs;
    const W = vadd(SR, vadd(vscale(a, r * Math.cos(phi)), vscale(b, r * Math.sin(phi))));
    const blade = vnorm(vadd(vscale(a, Math.cos(theta)), vscale(b, Math.sin(theta))));
    const edge = vnorm(vadd(vscale(a, -Math.sin(theta)), vscale(b, Math.cos(theta))));
    // v0.5e: the hand sits almost straight above the shoulder here, so a "down" elbow bulge is parallel to
    // the arm's own line and the elbow's side was decided by noise: it flipped between solutions and the
    // whole arm whipped the mace round. The elbow points forward and out (the right side), as in the clips.
    const bulge = (Brain.chamberBulgeFix ?? true) ? vadd(vscale(a, 0.6), vscale(left, -0.8)) : vadd(vscale(up, -1), vscale(b, -0.5));
    return { W, blade, edge, bulge };
  }

  attackPose(act, phase, u, SR, SL, tgt, fwd, left, up, hs) {
    const d = act.def;
    const a = vnorm(vsub(tgt, SR));
    const k = phase === 'strike' ? (Brain.strikeKp ?? 55) : phase === 'windup' ? 28 : 22;
    if (act.name === 'beat' && (Brain.beatPath ?? true)) {
      // the beat: the mace head is driven straight through his blade, from above-right to below-left,
      // knocking the point out of line (the haft stays in line with the forearm: hammer grip)
      if (phase === 'recover') return { twist: 0 };
      if (phase === 'follow' && !act.beatEnd) act.beatEnd = tgt;
      const P = act.beatEnd ?? tgt, sweep = vnorm(vadd(vscale(left, 0.75), vscale(up, -0.65))), wl = WEAPONS.mace.sweet;
      const off = phase === 'windup' ? -0.32 : phase === 'strike' ? -0.32 + 0.64 * u : 0.32;
      const H = vadd(P, vscale(sweep, off * hs));
      let hd = vsub(H, SR); hd = vlen(hd) > 1e-6 ? vnorm(hd) : a;
      const W = vsub(H, vscale(hd, wl)), r = vlen(vsub(W, SR)), maxR = 0.52 * hs;
      const Wc = r > maxR ? vadd(SR, vscale(vsub(W, SR), maxR / r)) : W;
      return { right: { W: Wc, blade: vnorm(vsub(H, Wc)), edge: sweep, bulge: vadd(vscale(a, 0.3), vscale(left, -0.8)) }, twist: phase === 'windup' ? -0.3 : 0.3, kp: k };
    }
    if (d.kind === 'swing') {
      let b;
      if (d.plane === 'horizontal' || d.plane === 'low') b = orth(left, a);
      else if (d.plane === 'backhand') b = orth(vscale(left, -1), a);
      else if (d.plane === 'diagonal') b = orth(vadd(left, vscale(up, -0.9)), a);
      else b = orth(vscale(up, -1), a); // overhead
      if (!b) b = left;
      if (phase === 'recover') return { twist: 0.5 * (1 - u) * (d.plane === 'backhand' ? -1 : 1) }; // arm returns to guard
      const from = { windup: SWING_KEYS.windup, strike: SWING_KEYS.windup, follow: SWING_KEYS.follow }[phase];
      const to = { windup: SWING_KEYS.windup, strike: SWING_KEYS.follow, follow: SWING_KEYS.follow }[phase];
      // during the strike the hand sweeps windup -> follow-through, passing the strike key mid-way
      const lerp = (x, y) => x + (y - x) * (phase === 'windup' ? 1 : u);
      const phi = lerp(from.phi, to.phi) * deg, r = lerp(from.r, to.r) * hs * (act.rScale ?? 1);
      let theta = lerp(from.theta, to.theta) * deg;
      // v0.5h: the mace's haft can't sweep 220° about a locked wrist in 0.25 s: the commanded blade was ~100°
      // off what the wrist could reach, so the head trailed the hand and passed 0.4-0.7 m off the aim.
      // The mace's blow is radial instead: the haft uncocks from the chamber into line with the arm by
      // the middle of the strike and the head travels on an arc around the shoulder through the target.
      if (this.wk === 'mace' && (Brain.maceRadial ?? 0) && phase !== 'windup') {
        const cock = (SWING_KEYS.windup.theta - SWING_KEYS.windup.phi) * deg;
        theta = phi + (phase === 'strike' ? cock * Math.max(0, 1 - u / (Brain.uncockU ?? 0.5)) : 0);
      }
      const back = d.plane === 'backhand' ? -1 : 1;
      const W = vadd(SR, vadd(vscale(a, r * Math.cos(phi)), vscale(b, r * Math.sin(phi))));
      const blade = vnorm(vadd(vscale(a, Math.cos(theta)), vscale(b, Math.sin(theta))));
      const edge = vnorm(vadd(vscale(a, -Math.sin(theta)), vscale(b, Math.cos(theta))));
      const twistAmt = { windup: -0.6, strike: -0.6 + 1.1 * u, follow: 0.5, recover: 0.5 * (1 - u) }[phase] * back;
      return {
        right: { W, blade, edge, bulge: vadd(vscale(up, -1), vscale(b, -0.5)) },
        twist: twistAmt, bend: act.opp.down && Brain.spacing !== false ? (Brain.downBend ?? 0.45) : d.plane === 'low' ? 0.35 : 0.04, kp: phase === 'recover' ? 22 : k,
      };
    }
    if (d.kind === 'thrust') {
      const W = phase === 'windup' ? vadd(SR, vadd(vadd(vscale(a, 0.05 * hs), vscale(up, -0.22 * hs)), vscale(left, -0.12 * hs)))
        : phase === 'strike' || phase === 'follow' ? vadd(SR, vscale(a, 0.6 * hs))
          : vadd(SR, vadd(vscale(a, 0.3 * hs), vscale(up, -0.15 * hs)));
      return { right: { W, blade: a, edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, -0.5)) }, twist: phase === 'windup' ? -0.4 : phase === 'strike' ? 0.3 : 0, kp: k };
    }
    if (d.kind === 'jab') {
      const aL = vnorm(vsub(tgt, SL));
      const W = phase === 'strike' || phase === 'follow' ? vadd(SL, vscale(aL, 0.56 * hs)) : vadd(SL, vadd(vscale(aL, 0.15 * hs), vscale(up, -0.05)));
      return { left: { W, blade: aL, edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, 0.4)) }, twist: phase === 'strike' ? -0.35 : 0, kp: k };
    }
    if (d.kind === 'shove') {
      const out = phase === 'strike' || phase === 'follow' ? 0.62 : 0.18;
      const WR = vadd(SR, vadd(vscale(a, out * hs), vscale(up, -0.12 * hs)));
      const aL = vnorm(vsub(tgt, SL));
      const WL = vadd(SL, vadd(vscale(aL, out * hs), vscale(up, -0.12 * hs)));
      return {
        right: { W: WR, blade: up, edge: vscale(a, 1), bulge: vadd(vscale(up, -1), vscale(left, -0.7)) },
        left: { W: WL, blade: up, edge: vscale(aL, 1), bulge: vadd(vscale(up, -1), vscale(left, 0.7)) },
        bend: 0.15, kp: k,
      };
    }
    if (d.kind === 'block') {
      // weapon raised across the body, between me and the incoming blow
      const W = vadd(SR, vadd(vadd(vscale(fwd, 0.32 * hs), vscale(up, 0.12 * hs)), vscale(left, 0.12 * hs)));
      return { right: { W, blade: vnorm(vadd(left, vscale(up, 0.6))), edge: fwd, bulge: vadd(vscale(up, -1), vscale(left, -0.8)) }, kp: 45 };
    }
    return {}; // kick: legs are handled by the footwork controller; arms keep guard
  }
}

// v0.5g deliberate strikes (Nick, Dec 7). Set a value to null (or the old number) for v0.5f behaviour.
//   entryMax   hs   an entry step is launched only from at most this far beyond striking distance (was the
//                   whole lunge, 0.35: the step moves the shoulders only about half its length, so blows fell short)
//   entryRush        the mace's rush through an opening uses the same limit
//   loadD      hs   within this of the launch window the weapon goes up into the blow's chamber and waits
//   loadedWindup     wind-up time multiplier for a blow that starts from the loaded chamber
//   gateTol    hs   at the end of the wind-up the target must be within this beyond striking distance, per
//                   weapon (the strike's weight drive covers ~0.3 hs for a sword, less for the mace);
//                   otherwise the chamber is held gateHold s, then the blow is called off
//   cooldownScale, exitP, beatCool, beatWait: a calmer pace (pause after a blow, step out more often, fewer beats)
// v0.5h: maceRadial = the mace's blow uncocks into line with the arm by mid-strike (the head travels on
//   an arc through the target instead of trailing the hand); beatInLine = beat the blade aside only when
//   his point is aimed at me (within inLineDeg) and within this many hs of my beat's reach (was: every
//   time a wait ran out, about 70% of what the mace did). macePerp (elbow placement for a square haft)
//   and maceSwingR (closer mace launch) were tried and left off.
Object.assign(Brain, { maceRadial: 1, beatInLine: 0.1 });
// v0.5i (Nick: "the standing opponent should be able to seize the opportunity to strike at the downed fighter"):
//   downAim = stand beside the part the blow is aimed at, this fraction of the blow's reach away (was a fixed
//   spot 0.85 hs from his hips: out of reach); downWalk = walk there instead of careful fighting steps;
//   downHi = launch window beyond striking distance (hs); downCool = shorter pause between blows;
//   downDrop/downBend = the shoulder really drops ~0.15 hs (the reach was planned for 0.35), so bend more.
// v0.5j (Nick: "still hesitating too much ... fights should be much shorter and filled with trading blows"):
//   shorter pause after a blow (cooldownScale 2 -> 0.8), stay in to trade (exitP 0.6 -> 0.3), the mace stops
//   waiting for an opening after 1.5 s (openWait 4), entries from a little further (entryMax 0.18 -> 0.22),
//   wait just inside reach rather than outside it (waitMargin 0.2 -> -0.35 m).
Object.assign(Brain, { downAim: 0.9, downWalk: true, downHi: 0.2, downCool: 0.4, downDrop: 0.15, downBend: 0.8 });
Object.assign(Brain, { entryMax: 0.18, entryRush: true, loadD: 0.25, loadMinT: 0.25, loadedWindup: 0.35, gateTol: { sword: 0.35, mace: 0.18, none: 0.2 }, gateHold: 0.4, exitP: 0.6, beatCool: 6, beatWait: 2.5, cooldownScale: 2 });
// v0.5k: the v0.5j line above used to sit before this v0.5g line, which overwrote its cooldownScale, exitP and
//   entryMax: the v0.5j build shipped with only openWait and waitMargin. Order matters: newest last.
Object.assign(Brain, { cooldownScale: 0.8, exitP: 0.3, openWait: 1.5, entryMax: 0.22, waitMargin: -0.35 });
// v0.5k (Nick: "fights should be much shorter and filled with trading blows, not just staredowns"):
//   approachWin = closing in with a blow planned, aim for this far beyond striking distance (hs), inside the
//   entry window (entryMax). Before, the goal was sd + 0.6 x lunge = 0.21 hs, outside the 0.18 hs window, so a
//   fighter could stop short and wait for the foe to come to him. closeTol = stop closing within this (m; was 0.1).
Object.assign(Brain, { approachWin: 0.1, closeTol: 0.03 });

// ------------------------------------------------------------------ stamina
// Muscle work drains stamina; resting restores it. Low stamina weakens every muscle.
export function updateStamina(f, dt) {
  let power = 0;
  for (const j of Object.values(f.body.joints)) {
    const w = vsub(j.b.angVel, j.a.angVel);
    power += Math.abs(j.lastMotorTorque * vlen(w)) * 0.5 + j.lastMotorTorque * 0.05; // work + holding cost
  }
  f.power = power;
  const capacity = (Brain.staminaJ ?? 20000) * (f.stats.endurance ?? 1); // joules of hard work before exhaustion
  const recover = 0.05 * (f.stats.endurance ?? 1);  // fraction per second when calm
  const restful = power < 400 ? 1 : 0.2;
  f.stamina = clamp(f.stamina - power * dt / capacity + recover * restful * dt * (1 - f.stamina * 0.5), 0, 1);
  f.fatigueScale = 0.55 + 0.45 * Math.sqrt(f.stamina);
}
