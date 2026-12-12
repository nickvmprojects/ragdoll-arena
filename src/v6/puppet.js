// v0.6 puppet: the active-ragdoll controller. Every physics step it
//   1. moves the root (position, heading) and plans footsteps (procedural stepping, never shuffling),
//   2. builds the wanted pose from the stance, the footsteps and the move in progress (key poses, src/v6/moves.js),
//   3. solves the rig (src/v6/rig.js) and sets every joint's target, feed-forward velocity and muscle tone,
//   4. applies the bounded balance assist (see DESIGN_v0.6.md §6),
//   5. watches for falls, and runs the ragdoll and get-up states.
// Hits, clashes, poise and stamina come in through onHit / onClash (called by the arena).
import { Rig, jointTarget, angVel } from './rig.js';
import { MOVES, GUARDS, PARRY, TARGETS, movesFor } from './moves.js';
import { stanceFor } from '../stances.js';
import { gripPoint, dropWeapon, takeGrip, gripPoint2, takeGrip2, dropGrip2, TWOHAND } from '../combat.js';
import { SHIELDS, SH, dropShield, shieldQ } from './shields.js';
import { XB, xbowNut } from './ranged.js';
import { pushOut, OB } from './obstacles.js';
import { TER, GROUNDS } from './terrain.js';
import { v3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, vflat, vlerp, qmul, qconj, qrot, qaxis, qyaw, qtoRotVec, qident, qslerp, qfromBasis, qfromRotVec, clamp, wrapAngle } from '../math.js';
const qslerpS = (a, b, t) => qslerp(a, b, t);

const G = 9.81, Y = v3(0, 1, 0), Xa = v3(1, 0, 0), Za = v3(0, 0, 1);
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const cr = (p0, p1, p2, p3, u) => { // Catmull-Rom
  const u2 = u * u, u3 = u2 * u;
  const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
  return v3(f(p0.x, p1.x, p2.x, p3.x), f(p0.y, p1.y, p2.y, p3.y), f(p0.z, p1.z, p2.z, p3.z));
};
const arr = (a) => v3(a[0], a[1], a[2]);
const mirX = (v) => v3(-v.x, v.y, v.z); // a right-hand key for the left hand
const LODGHOST = 1.0; // s a woken calm fighter still passes through his own side (physics collide)
const clampLen = (v, m) => { const L = vlen(v); return L > m ? vscale(v, m / L) : v; };

export const P6 = {
  kp: { legs: 30, trunk: 30, armR: 40, armL: 30 },
  clampTargets: 1,
  ffSwing: 1,
  ffMax: 30, // rad/s: cap on feed-forward joint velocity
  ff: { legs: 0, trunk: 0.5, armR: 1, armL: 1 }, // share of the rig's own joint velocity fed forward (legs: 0, it fed back through the root and bounced)
  assist: { on: 1, Fh: 0.3, Fv: 0.35, kp: 40, kd: 12, kpy: 60, kdy: 14, T: 260, kT: 900, dT: 110, Tc: 0, getUpFv: 0.8 },
  walk: { vMax: 1.1, acc: 2.5, yawRate: 3.5, stepT: 0.25, entryT: 0.2, stepH: 0.07, thresh: 0.07, threshIdle: 0.1, yawThresh: 0.35, lead: 0.22, maxStride: 0.8, minGap: 0.14, slip: 0.015, vBack: 0.45, vSide: 0.35, maxWidth: 9, maxSpan: 9, vStagger: 0.9, reach: 0.55, vDodge: 1.7, vDodgeBack: 0.8, dodgeAcc: 12, rushK: 1.7 },
  follow: { stand: 3, stagger: 9, dead: 0.05 },
  weakLeg: { raise: 0 },
  // v0.7 (Nick, Dec 8: animated legs): while standing, the pelvis and legs are animated (kinematic: they follow the
  // stepping rig exactly, hit and push others, are never pushed back); the upper body stays physical. Balance is a
  // stability meter (1 = steady): blows, clashes, body pushes, a trunk knocked over and leg wounds drain it, by
  // impulse over footing; below staggerAt the fighter is driven back a few steps; at 0 the whole body goes ragdoll.
  // Footing: both feet down and wide = 1; one foot in the air, mid-blow, hurt legs or tired = less.
  anim: { on: 1, maxV: 4, maxW: 25 },
  stab: { J: 90, regen: 0.35, wait: 0.5, staggerAt: 0.3, staggerT: 0.45, staggerV: 0.7, clashK: 0.6, pushK: 0.25, headK: 1.3, legK: 1.3, armK: 0.35,
    tilt0: 0.5, tiltK: 1.6, woundK: 0.8, stepFoot: 0.7, moveFoot: 0.8, pushV: 1.0, sep: 0.42,
    // v0.7d: a shaken fighter (meter under steadyAt) sets his feet: he barely steps, makes no adjusting steps and
    // starts no blows; the meter refills sooner and faster while both feet are down (most meter falls were small
    // hits on a fighter already near empty, caught mid-step)
    steadyAt: 0.5, steadyV: 0.3, steadyWait: 0.25, steadyRegen: 1.8, steadyThresh: 1.8, quietDrain: 0.04, hitJ0: 3 },
  // v0.6c (Nick: wounds do nothing): how much of a limb is left (min of its joints' injury strength) changes how
  // it moves. Weapon arm: blows slow down (rate), the arm follows its pose more loosely (kp, motor), a ruined arm
  // (broken bone, cut through, severed, or use < ruinUse) hands the weapon to the other hand (switchT s) or drops
  // it. Legs: slower walking, shorter strides, a limp (quick off the bad leg).
  wound: { on: 1, tendons: 1, rateMin: 0.45, offHand: 0.8, kpMin: 0.35, motorMin: 0.5, ruinUse: 0.3, switchT: 0.7, legV: 0.35, legStride: 0.5, limpFast: 0.75, limpSlow: 1.3, hangTone: 0.12 },
  // v0.6c (Nick: clashes don't push the fighters): a clash's impulse goes back through the arm and body. The
  // weapon arm gives (its muscles slacken for a moment) in proportion to the impulse over the arm's strength; the
  // trunk leans with it; a big one rocks the fighter back a step, a huge one against a weak grip disarms.
  clash: { on: 1, armJ: 4, armMax: 0.8, leanK: 0.035, leanMax: 0.25, poiseK: 0.15, staggerJ: 14, staggerT: 0.2, disarmJ: 26, dispK: 0.08, dispMax: 0.7 },
  // v0.6b (Nick: stances stiff): a less crouched guard, and a living stance while holding (a slow weight shift
  // between the feet and a small bounce), so the fighter is never a statue
  // v0.7c blocks (Nick: "they need to react to each other's stances to block hits and counteract"): the parry reads
  // the line of his blow (the target it is aimed at and the blade's angle at contact), sets the blade across it once
  // (no chasing the weapon around), and a parry that met his blade can turn straight into a riposte
  block: { on: 1, out: 0.28, reach: 0.62, ripDelay: 0.06, fromRecover: 0.12 },
  guard: { on: 1, stagger: { sword: 0.72, mace: 0.62, none: 0.6, greatsword: 0.7, lance: 0.78, crossbow: 0.6, bow: 0.55 }, width: { sword: 0.32, mace: 0.34, none: 0.3, greatsword: 0.34, lance: 0.3, crossbow: 0.32, bow: 0.3 }, depth: { sword: 0.845, mace: 0.86, none: 0.87, greatsword: 0.85, lance: 0.85, crossbow: 0.88, bow: 0.88 }, rearToe: 1.0, rearWeight: 0.5, hipOff: 0.55, baseK: 0.3 },
  // the guard is never still (reference: something every 0.3-0.5 s, a real adjusting step every 0.5-1 s)
  // (sink/adjust in H; an adjusting step moves one foot to a new spot in the guard, 0.03-0.08 H off its ideal, so
  // the step itself is 0.05-0.15 H; offsets fade while walking or attacking)
  fidget: { on: 1, every: [0.3, 0.5], sink: 0.015, sinkT: 0.4, heel: 0.3, heelT: 0.35, pivot: 0.12, pivotT: 0.4, adjustP: 0.5, adjustEvery: [0.5, 1.0], adjust: [0.03, 0.08], fade: 1.5 },
  // reference §13 (animator's tutorial): the pelvis settles onto the front foot after contact and the knees squash
  // after a lunge or hop; the trunk leans along the travel during a step
  // (HEMA lesson §14: head nearly level, no upper-body lurch; with quicker steps the old hip sway whipped the arms)
  gait: { land: 0.006, landBig: 0.012, landT: 0.14, travelLean: 0.05, shift: 0.02 },
  // v0.7b footwork (Nick: still stiff): with animated legs a taller stance costs no balance any more
  stance: { depthAdd: 0, rearHeel: 0.35, toe: 0.17, stepBob: 0.006, stepYaw: 0.03, heelOff: 0.35, heelStrike: 0.2, widthK: 1, bob: 0.008, bobHz: 1.3, shift: 0.025, shiftHz: 0.35 },
  fall: { tilt: 0.85, chestTilt: 1.15, lowH: 0.5, air: 0.5 },
  react: { flinchJ: 1.5, staggerJ: 10, downJ: 34, poiseJ: 0.35, poiseRegen: 0.6, poiseWait: 1.5, staggerT: 0.55, flinchT: 0.16, interruptJ: 6 },
  stamina: { regen: 0.22, regenBusy: 0.06, step: 0.004 },
  rag: { tone: 0.08, settleV: 0.35, minT: 1.2 },
  getUp: { sideT: 0.45, proneT: 0.5, kneesT: 0.7, kneelT: 1.0, riseT: 0.8, kneelH: 0.5, T: 1, Tc: 160, standH: 0.74, riseWait: 0.8, okH: 0.6, okTilt: 0.6, kneelTurn: true, settle: 0.6 },
};
if (typeof process !== 'undefined' && process.env && process.env.P6) {
  const o = JSON.parse(process.env.P6);
  for (const [k, v] of Object.entries(o)) { if (typeof v === 'object' && P6[k]) Object.assign(P6[k], v); else P6[k] = v; }
}
const LOWER = ['pelvis', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'];
const REGION0 = (n) => /hip|knee|ankle/.test(n) ? 'legs' : /Back|neck/.test(n) ? 'trunk' : /R$/.test(n) ? 'armR' : 'armL';
const REGIONS = new Map(), REGION = (n) => { let r = REGIONS.get(n); if (r === undefined) REGIONS.set(n, r = REGION0(n)); return r; }; // (v0.16 memo: regexes per joint per step)
let MOVE_ID = 0;

// a move in progress: key poses in the root frame, sampled every step
class MoveRun {
  constructor(name, def, start, opts = {}) {
    this.id = ++MOVE_ID; this.name = name; this.def = def; this.t = 0; this.phase = 'windup';
    const end = { t: def.end, ...opts.guardKey };
    this.keys = [{ ...start, t: 0 }, ...def.keys.map((k) => ({ ...k, h: arr(k.h), b: vnorm(arr(k.b)) })), end];
    this.aimOff = v3(); this.aimLocked = false;
    this.aimKey = this.keys.find((k) => k.aim);
    this.parry = !!opts.parry;
  }
  get active() { return this.def.active; }
  sample() {
    const K = this.keys, t = this.t;
    let i = 0; while (i < K.length - 2 && t >= K[i + 1].t) i++;
    const a = K[i], b = K[i + 1], u = clamp((t - a.t) / Math.max(1e-3, b.t - a.t), 0, 1), s = smooth(u);
    const h = cr(K[Math.max(0, i - 1)].h, a.h, b.h, K[Math.min(K.length - 1, i + 2)].h, u);
    const bl = vnorm(vlerp(a.b, b.b, s));
    const num = (k) => (a[k] ?? 0) + ((b[k] ?? 0) - (a[k] ?? 0)) * s;
    // aim weight: ramps in to the aimed key, holds through the next key, fades out by the end
    let w = 0;
    if (this.aimKey) {
      const ta = this.aimKey.t, ia = K.indexOf(this.aimKey), tf = K[Math.min(K.length - 1, ia + 1)].t, te = K[K.length - 1].t;
      w = t < ta ? smooth(t / ta) : t < tf ? 1 : 1 - smooth((t - tf) / Math.max(0.05, te - tf));
    }
    return { h: vadd(h, vscale(this.aimOff, w)), b: bl, tw: num('tw'), ln: num('ln'), dp: num('dp'), l: a.l && b.l ? vlerp(a.l, b.l, s) : null };
  }
}

export class Puppet {
  constructor(f) {
    this.f = f;
    const P = f.body.parts;
    this.hs = f.body.hs;
    // v0.11 body types: agility (walk, turn, blow tempo) and endurance (stamina) from the race
    this.agi = f.race ? f.race.agi : 1; this.endu = f.race ? f.race.endu : 1;
    this.rig = new Rig(this.hs);
    this.mass = Object.values(P).reduce((s, b) => s + b.mass, 0) + (f.weapon ? f.weapon.bodies.reduce((s, b) => s + b.mass, 0) : 0) + (f.shield ? f.shield.def.mass : 0);
    const fwd = qrot(P.pelvis.q, Za);
    this.root = { p: vflat(P.pelvis.pos), v: v3(), yaw: Math.atan2(fwd.x, fwd.z) };
    this.feet = {};
    for (const s of ['L', 'R']) {
      const fp = P['foot' + s];
      const fz = qrot(fp.q, Za);
      this.feet[s] = { p: v3(fp.pos.x, 0, fp.pos.z), yaw: Math.atan2(fz.x, fz.z), step: null, load: 0 };
      // the plant point is under the ankle, not the foot's centre
      this.feet[s].p = vsub(this.feet[s].p, qrot(qyaw(this.feet[s].yaw), vscale(v3(0, 0, 0.05), this.hs)));
      this.feet[s].p.y = this.gh(this.feet[s].p);
    }
    this.gy = this.gh(this.root.p); // v0.15 the ground under the pelvis (terrain.js; 0 on flat ground)
    this.wantV = v3(); this.wantYaw = this.root.yaw;
    this.move = null; this.lastQ = null;
    this.tone = { legs: 1, trunk: 1, armR: 1, armL: 1 };
    this.stab = 1; this.stabT = 9; this.pushV = v3(); this.anim = false; this.drains = { hit: 0, clash: 0, push: 0, tilt: 0, wound: 0 };
    this.wh = 'R'; // the hand holding the weapon (the other takes it if this arm is ruined)
    this.dip = { legs: 0, trunk: 0, armR: 0, armL: 0 };
    this.poise = 1; this.poiseT = 0; this.stamina = 1; this.stagger = 0;
    this.state = 'stand'; this.downT = 0; this.air = 0;
    this.lean = v3(); // a flinch leans the trunk away from the blow (root frame x/z)
    this.debug = {}; this.goal = null;
    this.fOff = { L: v3(), R: v3() }; this.fg = null; this.fgNext = 0.4; this.adjNext = 0.8; this.fgN = { sink: 0, heel: 0, pivot: 0, adjust: 0 };
    let sd = 0; for (const c of f.name) sd = (sd * 31 + c.charCodeAt(0)) >>> 0; this.rs = sd || 1;
    this.stepCount = 0;
    // v0.9c a crossbow: loaded, aiming or spanning (src/v6/ranged.js)
    this.xbow = f.weapon && f.weapon.def.ranged ? { state: 'loaded', t: 0, prog: 0, shots: 0 } : null;
    // v0.11 heavy bodies (orcs, giants) take blows and pushes in proportion to their mass past 100 kg (men unchanged)
    // v0.12 a creature (creatures.js): its whole mass, its man's pelvis lifted onto the animal body
    this.lift = 0;
    if (f.mount) { this.mass = f.creature.mass + (f.weapon ? f.weapon.bodies.reduce((s, b) => s + b.mass, 0) : 0) + (f.shield ? f.shield.def.mass : 0); this.lift = f.mount.lift; this.agi = Math.max(this.agi, 1); }
    this.massK = Math.max(1, this.mass / 100);
    this.m = { n: 0, err: { legs: 0, trunk: 0, armR: 0, armL: 0 }, aF: 0, aT: 0, aFmax: 0, aTmax: 0, standN: 0, width: 0, tilt: 0 };
  }
  // v0.7c guard from Nick's sparring reference (REFERENCE_footage.md §12; H = stature ~1.75 hs): feet 0.35-0.6 H
  // apart front to back and 0.15-0.25 H sideways, pelvis at 85-90% of standing (the long stance lowers it, not bent
  // knees), rear foot turned out 45-90°, weight slightly back
  stance() {
    const st = stanceFor(this.f, 'guard'), G = P6.guard, k = this.f.weapon && !this.f.weapon.dropped ? this.f.weapon.kind : 'none';
    if (G.on) Object.assign(st, { stagger: G.stagger[k], width: G.width[k], depth: G.depth[k], rearToe: G.rearToe, rearWeight: G.rearWeight });
    st.depth += P6.stance.depthAdd; st.width *= P6.stance.widthK; return st;
  }
  guard() { if (this.carryGuard) return this.carryGuard; return GUARDS[this.f.weapon && !this.f.weapon.dropped ? this.f.weapon.kind : 'none']; }
  R() { return qyaw(this.root.yaw); }
  toW(p, R = this.R()) { const hs = this.hs; return vadd(v3(this.root.p.x, this.lift + this.gy, this.root.p.z), qrot(R, v3(p.x * hs, p.y * hs, p.z * hs))); }
  toL(w, R = this.R()) { const hs = this.hs; const l = qrot(qconj(R), vsub(w, v3(this.root.p.x, this.lift + this.gy, this.root.p.z))); return v3(l.x / hs, l.y / hs, l.z / hs); }
  // v0.15 terrain: ground height and kind at a point (flat: 0 and firm)
  gh(p) { const T = this.f.world.terrain; return T ? T.h(p.x, p.z) : 0; }
  gnd(p = this.root.p) { const T = this.f.world.terrain; return T ? T.ground(p.x, p.z) : GROUNDS[0]; }
  footOffset(s, st) {
    const lead = st.lead === s, sx = s === 'L' ? 1 : -1;
    const z = lead ? st.stagger * st.rearWeight : -st.stagger * (1 - st.rearWeight);
    const o = this.fOff && this.fOff[s];
    return { p: v3(sx * st.width / 2 + (o ? o.x : 0), 0, z + (o ? o.z : 0)), yaw: sx * (lead ? st.leadToe : st.rearToe) };
  }
  // ---------------------------------------------------------------- animated legs + stability meter (v0.7)
  setAnim(on) {
    if (this.anim === on) return;
    this.anim = on;
    for (const k of LOWER) if (!(this.f.lost && this.f.lost.has(k)) && !this.f.body.parts[k].hidden) this.f.body.parts[k].setKinematic(on);
  }
  // v0.10 level of detail (Nick, Dec 8: full physics only for fighters in the fight). A calm fighter (no standing foe
  // near, not in a move, not hit lately: sim6 LOD) is animated whole: every part, his weapon and shield follow the rig
  // as kinematic bodies (no muscles, no joints to solve). He still blocks, pushes and can be hit; anything that
  // needs physics (a move, a hit, a stagger, a foe close) hands him back to the muscles with his current velocities.
  setCalm(on) {
    if (!!this.calm === on) return;
    this.calm = on; const f = this.f, P = f.body.parts;
    for (const k in P) if (!LOWER.includes(k) && !P[k].mount && !P[k].hidden && !(f.lost && f.lost.has(k))) P[k].setKinematic(on);
    for (const k in P) { P[k].calm = on; if (!on) P[k].ghostT = f.world.time + LODGHOST; }
    if (on) {
      const att = [];
      if (f.weapon && !f.weapon.dropped && f.weapon.grip) for (const b of f.weapon.bodies) att.push([b, f.weapon.grip.a]);
      if (f.shield && !f.shield.dropped && f.shield.grip) att.push([f.shield.body, f.shield.grip.a]);
      this.calmAtt = att.map(([b, h]) => ({ b, h, lp: qrot(qconj(h.q), vsub(b.pos, h.pos)), lq: qmul(qconj(h.q), b.q) }));
      for (const a of this.calmAtt) { a.b.setKinematic(true); a.b.calm = true; }
    } else {
      for (const a of this.calmAtt || []) { a.b.setKinematic(false); a.b.calm = false; a.b.ghostT = f.world.time + LODGHOST; }
      this.calmAtt = null;
    }
  }
  calmWake() { return !!(this.move || this.stagger > 0 || this.state !== 'stand' || this.block || this.bash || this.switching || this.xbowBusy() || (this.cover && this.cover.until > this.time) || this.f.down || this.f.out); }
  animateCalm(dt) {
    const P = this.f.body.parts, A = P6.anim, rig = this.rig;
    const go = (b, tp, tq) => {
      b.vel = clampLen(vscale(vsub(tp, b.pos), 1 / dt), A.maxV);
      let dq = qmul(tq, qconj(b.q)); if (dq.w < 0) dq = { x: -dq.x, y: -dq.y, z: -dq.z, w: -dq.w };
      b.angVel = clampLen(vscale(qtoRotVec(dq), 1 / dt), A.maxW);
    };
    for (const k in P) { if (LOWER.includes(k) || P[k].mount || (this.f.lost && this.f.lost.has(k))) continue; const tp = rig.P[k], tq = rig.Q[k]; if (tp && tq) go(P[k], tp, tq); }
    for (const a of this.calmAtt || []) {
      const hk = a.h.userData.part, hp = rig.P[hk] || a.h.pos, hq = rig.Q[hk] || a.h.q;
      go(a.b, vadd(hp, qrot(hq, a.lp)), qmul(hq, a.lq));
    }
  }
  // the lower body follows the rig: velocities that land each part on its rig pose this step (rate-limited, so a
  // hand-over from the physical get-up blends in)
  animateLegs(dt) {
    const P = this.f.body.parts, A = P6.anim, rig = this.rig;
    for (const k of LOWER) {
      if (this.f.lost && this.f.lost.has(k)) continue;
      const b = P[k], tp = rig.P[k], tq = rig.Q[k]; if (!tp || !tq || b.hidden) continue;
      b.vel = clampLen(vscale(vsub(tp, b.pos), 1 / dt), A.maxV);
      let dq = qmul(tq, qconj(b.q)); if (dq.w < 0) dq = { x: -dq.x, y: -dq.y, z: -dq.z, w: -dq.w };
      b.angVel = clampLen(vscale(qtoRotVec(dq), 1 / dt), A.maxW);
    }
  }
  footing() {
    const S = P6.stab, sp = this.feet.L.step || this.feet.R.step;
    // v0.7c: only the middle of a swing is weak footing (a foot just lifting or landing still takes weight)
    const stepping = sp ? Math.sin(Math.PI * clamp(sp.t / sp.T, 0, 1)) : 0;
    const legs = Math.min(this.limbUse('legL'), this.limbUse('legR'));
    const mv = this.move && !this.move.parry && this.move.phase !== 'windup' ? S.moveFoot : 1;
    // v0.7c: a long base along the line holds a push better (why fencers stand long): planted span in H, 0.2 H -> x0.9, 0.4 H -> x1.05
    const span = sp ? 0 : vlen(vflat(vsub(this.feet.L.p, this.feet.R.p))) / (1.75 * this.hs);
    const base = P6.guard.on ? 1 + P6.guard.baseK * clamp(span - 0.35, -0.3, 0.15) : 1;
    return this.massK * base * (1 - (1 - S.stepFoot) * stepping) * mv * (0.35 + 0.65 * legs) * (0.7 + 0.3 * this.stamina) * this.groundFoot();
  }
  // v0.15 footing from the ground: its kind (mud, scree) and how steep it is
  groundFoot() {
    const T = this.f.world.terrain; if (!T) return 1;
    const p = this.root.p, g = T.grad(p.x, p.z);
    return Math.max(TER.footMin, T.ground(p.x, p.z).foot * (1 - TER.slopeFoot * Math.min(1, Math.hypot(g.x, g.z))));
  }
  // take stability; src for the metrics; dir (world, horizontal) is where the push goes
  drain(amount, src, dir = null) {
    if (!(amount > 0) || this.f.down) return;
    // v0.15 a push downhill takes more of the balance, one uphill less
    const T = this.f.world.terrain;
    if (T && dir && (src === 'hit' || src === 'clash' || src === 'push')) {
      const g = T.grad(this.root.p.x, this.root.p.z), gm = Math.hypot(g.x, g.z), dl = Math.hypot(dir.x, dir.z);
      if (gm > 0.04 && dl > 1e-6) { const a = -(dir.x * g.x + dir.z * g.z) / (gm * dl), s = Math.min(1, gm); amount *= a > 0 ? 1 + TER.downhillHit * a * s : 1 - TER.uphillHit * -a * s; }
      // the high ground: standing above the man I fight, his blows and binds move me less (and more if I'm below)
      const o = this.f.opponent;
      if (o && !o.down && o.puppet) { const dh = clamp(this.gy - (o.puppet.gy ?? 0), -1, 1); if (Math.abs(dh) > 0.1) amount *= 1 - TER.highStab * dh; }
    }
    this.stab -= amount; if (amount > (P6.stab.quietDrain ?? 0)) this.stabT = 0; this.drains[src] = (this.drains[src] ?? 0) + amount;
    if (dir) this.lastPush = vnorm(vflat(dir));
    const S = P6.stab;
    if (this.stab <= 0) { this.fall('stability', src !== 'tilt'); this.fallSrc = src; return 'down'; }
    if (this.stab < S.staggerAt && !(this.stagger > 0)) {
      this.stagger = S.staggerT;
      this.staggerV = vscale(this.lastPush ?? vscale(v3(Math.sin(this.root.yaw), 0, Math.cos(this.root.yaw)), -1), S.staggerV);
      if (this.move) this.rebase('stagger');
      this.f.events.push({ t: this.f.world.time, type: 'stagger', who: this.f.name, why: src, text: `${this.f.name} staggers.`, cls: 'warn', hidden: true });
      return 'stagger';
    }
    return null;
  }
  // v0.7d: shaken (meter low but not staggering): set the feet, don't start blows
  unsteady() { return !!(this.anim && P6.stab.steadyAt && this.stab < P6.stab.steadyAt && !(this.stagger > 0) && !this.f.down); }
  // ---------------------------------------------------------------- v0.9a shields
  hasShield() { const s = this.f.shield; return !!(s && !s.dropped); }
  shieldDef() { return this.hasShield() ? this.f.shield.def : null; }
  // block: move the shield onto the line of his blow (read once, like the parry), hold it there, bring it back.
  // Runs on the off hand alone: the weapon hand stays free (block and strike).
  canBlock() { return this.hasShield() && this.state === 'stand' && !this.f.down && !(this.stagger > 0) && !this.bash && !(this.block && this.block.t < this.block.T + this.block.hold * 0.5) && !this.armRuined('L'); }
  startBlock(opp) {
    const S = this.shieldDef(); if (!S || !this.canBlock() || this.stamina < S.block.cost * 0.5) return null;
    const om = opp && opp.puppet.move; if (!om || om.parry || !om.def.target) return null;
    const f = this.f, R = this.R(), B = S.block, op = opp.puppet, oR = op.R(), om_ = op.wh === 'L' ? mirX : (v) => v;
    // where his blow is going and where his hand will be when it gets there (as in parryKeys)
    const T = op.targetPoint(f, om.def.target);
    const ak = om.aimKey || om.keys.find((k) => k.t >= om.def.active[0]) || om.keys[1];
    const ob = vnorm(qrot(oR, om_(ak.b))), hc = vsub(T, vscale(ob, opp.weapon ? opp.weapon.def.sweet : 0.3));
    let out = vsub(hc, T); out = vlen(out) > 1e-3 ? vnorm(out) : vnorm(vsub(opp.body.parts.chest.pos, T));
    // the face turns toward the blow but stays in front of me (a shield can't guard my back)
    const fwd = qrot(R, Za), toO = vnorm(vflat(vsub(opp.body.parts.chest.pos, f.body.parts.chest.pos)));
    out = vnorm(vadd(vscale(out, 0.6), vscale(vadd(fwd, toO), 0.3)));
    let C = vadd(T, vscale(out, B.standoff));
    C = v3(C.x, clamp(C.y, B.yMin * this.hs + this.lift + this.gy, B.yMax * this.hs + this.lift + this.gy), C.z);
    // the hand within reach of the shoulder
    let hand = vsub(C, vscale(out, SH.grip));
    const sh = f.body.parts.upperArmL.pos, dv = vsub(hand, sh), L = vlen(dv), mx = B.reach * this.hs; if (L > mx) hand = vadd(sh, vscale(dv, mx / L));
    this.stamina -= B.cost;
    this.block = { t: 0, T: B.T, hold: B.hold, ret: B.ret, hl: this.toL(hand, R), n: qrot(qconj(R), out), foe: opp, vs: om.id, met: false };
    this.blocks = (this.blocks ?? 0) + 1;
    return this.block;
  }
  blockMet() { const b = this.block; return !!(b && b.met && this.time - b.metT < 0.5 && this.time - b.metT > 0.05); }
  // bash: a short punch / shove of the shield with an entry step (the weapon hand holds its guard)
  canBash() { return this.hasShield() && this.canAct() && !this.move && !this.bash && !(this.block && this.block.t < this.block.T + this.block.hold) && !this.unsteady() && !this.armRuined('L'); }
  startBash(opp) {
    const S = this.shieldDef(); if (!S || !this.canBash() || this.stamina < S.bash.cost) return null;
    this.stamina -= S.bash.cost; this.block = null;
    this.bash = { t: 0, def: S.bash, foe: opp, id: ++MOVE_ID, landed: false };
    this.bashes = (this.bashes ?? 0) + 1;
    return this.bash;
  }
  bashActive() { const b = this.bash; return !!(b && b.t >= b.def.active[0] && b.t <= b.def.active[1] + 0.04); }
  // the off hand's target when it holds a shield (guard, block or bash) and the way the face points (world)
  shieldHand(R, dt, k) {
    const f = this.f, S = f.shield.def, G = S.guard, opp = f.opponent, SO = SH.open;
    let hl = arr(G.l), n = qrot(R, vnorm(arr(G.face)));
    // the shield goes round with the trunk (a blow turns the shield side back), opens out of the way of my own blow
    // (wind-up end through the strike: out to the side and down) and sags when the arm is tired
    const tw = (k ? k.tw : 0) * SO.twK, ct = Math.cos(tw), st_ = Math.sin(tw);
    hl = v3(hl.x * ct - hl.z * st_, hl.y, hl.x * st_ + hl.z * ct);
    const mv = this.move;
    if (mv && !mv.parry && mv.name !== 'knocked' && mv.def.active[0] > 0) {
      const a = mv.def.active, w = mv.t < a[0] - SO.lead ? 0 : mv.t < a[0] ? smooth((mv.t - a[0] + SO.lead) / SO.lead) : mv.t < a[1] ? 1 : 1 - smooth((mv.t - a[1]) / SO.back);
      hl = vadd(hl, vscale(v3(SO.side, -SO.drop, -SO.back * 0), w * S.openK));
    }
    const tired = clamp((SO.tiredAt - this.stamina) / SO.tiredAt, 0, 1);
    if (tired > 0) hl = vadd(hl, v3(0, -SO.sag * tired * S.mass / 4, -0.05 * tired));
    if (opp && !opp.out) { const to = vnorm(vsub(opp.body.parts.chest.pos, f.body.parts.chest.pos)); n = vnorm(vadd(vscale(n, 0.5), vscale(vflat(to), 0.5))); }
    const bk = this.block;
    if (bk) {
      bk.t += dt;
      const u = bk.t < bk.T ? smooth(bk.t / bk.T) : bk.t < bk.T + bk.hold ? 1 : 1 - smooth((bk.t - bk.T - bk.hold) / bk.ret);
      if (bk.t > bk.T + bk.hold + bk.ret) this.block = null;
      else { hl = vlerp(hl, bk.hl, u); n = vnorm(vlerp(n, qrot(R, bk.n), u)); }
    }
    const bs = this.bash;
    if (bs) {
      bs.t += dt; const D = bs.def, a = D.active;
      // pull in a little, drive out through the active window, come back
      const k = bs.t < a[0] ? -0.08 * smooth(bs.t / a[0]) : bs.t < a[1] ? -0.08 + (D.out + 0.08) * smooth((bs.t - a[0]) / (a[1] - a[0])) : D.out * (1 - smooth((bs.t - a[1]) / (D.T - a[1])));
      hl = vadd(hl, v3(-0.05 * Math.max(0, k), 0, k));
      if (bs.t >= D.T) this.bash = null;
    }
    // v0.9c a crossbowman is aiming at me: the board goes up between us (head and chest), its face toward him
    const cv = this.cover;
    this.coverW = clamp((this.coverW ?? 0) + dt * (cv && cv.until > this.time && !bk && !bs ? 1 : -1) / S.block.T, 0, 1);
    if (this.coverW > 0 && cv && !cv.from.out) {
      const to = vnorm(vsub(cv.from.body.parts.chest.pos, f.body.parts.chest.pos)), toF = vnorm(vflat(to)), fwd = qrot(R, Za);
      const out = vnorm(vadd(toF, vscale(fwd, 0.4)));
      let C = vadd(f.body.parts.chest.pos, vscale(out, 0.3)); C = v3(C.x, clamp(1.36 * this.hs, S.block.yMin * this.hs, S.block.yMax * this.hs) + this.lift + this.gy, C.z);
      let hand = vsub(C, vscale(out, SH.grip));
      const sh = f.body.parts.upperArmL.pos, dv = vsub(hand, sh), L = vlen(dv), mx = S.block.reach * this.hs; if (L > mx) hand = vadd(sh, vscale(dv, mx / L));
      const u = smooth(this.coverW);
      hl = vlerp(hl, this.toL(hand, R), u); n = vnorm(vlerp(n, vnorm(vadd(to, v3(0, 0.1, 0))), u));
    }
    this.shieldN = n;
    return { p: this.toW(hl, R), dir: qrot(R, vnorm(arr(G.dir))), pole: vnorm(qrot(R, v3(0.7, -1, -0.2))) };
  }
  // the grip muscles turn the board to face n, long axis up; a hurt arm holds it more weakly
  driveShield() {
    const s = this.f.shield; if (!s || s.dropped) return;
    if (this.f.down || !this.shieldN) { s.grip.targetWorld = null; s.grip.wFF = null; s.grip.target = { x: 0, y: 0, z: 0, w: 1 }; return; }
    s.grip.target = null; s.grip.targetWorld = shieldQ(this.shieldN, Y);
    // the grip turns the board in the world, not relative to a hand that may be shaking (cancel the hand's spin)
    if (SH.absW) s.grip.wFF = vscale(this.f.body.parts.handL.angVel, -SH.absW);
    // the rest of its weight hangs on the forearm (see SH.boardMax)
    const extra = s.def.mass - s.body.mass; if (extra > 0) { const fa = this.f.body.parts.forearmL; fa.force = vadd(fa.force, v3(0, -extra * 9.81, 0)); }
    s.grip.strengthScale = (0.3 + 0.7 * this.limbUse('armL')) * (this.f.fatigueScale ?? 1);
  }
  // a push on the body (blow or bump): the animated root takes it as velocity
  push(J, dir) { if (!dir || this.f.down) return; this.pushV = vadd(this.pushV, vscale(vflat(dir), J * P6.stab.pushV / this.mass)); }
  // ---------------------------------------------------------------- wounds (v0.6c)
  limbUse(name) { // 0..1 strength left: armL/armR/legL/legR
    const J = this.f.injury && this.f.injury.joint; if (!J || !P6.wound.on) return 1;
    const s = name.slice(-1);
    if (name.startsWith('arm')) return Math.min(J['shoulder' + s] ?? 1, J['elbow' + s] ?? 1, J['wrist' + s] ?? 1, s === this.wh && this.f.weapon && !this.f.weapon.dropped ? (J[s === 'R' ? 'grip' : 'gripL'] ?? 1) : 1);
    return Math.min(J['hip' + s] ?? 1, J['knee' + s] ?? 1, J['ankle' + s] ?? 1);
  }
  armRuined(s) { // a broken or cut bone, a severed part, or almost no strength left
    const H = this.f.health && this.f.health.parts; if (!H || !P6.wound.on) return false;
    for (const k of ['upperArm', 'forearm', 'hand']) {
      const p = H[k + s]; if (!p) continue;
      if (p.severed) return true;
      if (p.layers.some((l) => !l.armor && l.mat === 'bone' && l.state !== 'ok' && l.state !== 'bruised' && l.state !== 'dented')) return true;
      // v0.7d: the forearm or hand muscle cut through (the tendons): the fingers can't close on the grip
      if (P6.wound.tendons && k !== 'upperArm' && p.layers.some((l) => !l.armor && l.mat === 'muscle' && l.state === 'cut')) return true;
    }
    return this.limbUse('arm' + s) < P6.wound.ruinUse;
  }
  // called after every wound: a ruined weapon arm hands the weapon to the other hand, or lets it fall
  onWound() {
    const f = this.f, w = f.weapon;
    // v0.9a: a ruined shield arm lets the shield fall; a ruined weapon arm drops the shield so the off hand can take the weapon
    if (this.hasShield() && (this.armRuined('L') || (w && !w.dropped && !this.switching && this.armRuined(this.wh) && this.wh === 'R' && !this.armRuined('L')))) { dropShield(f, 'arm'); this.block = null; this.bash = null; }
    if (!w || w.dropped || this.switching) return;
    if (!this.armRuined(this.wh)) return;
    const other = this.wh === 'R' ? 'L' : 'R';
    if (!this.armRuined(other) && !f.down) { this.switching = { t: 0, to: other }; this.move = null; return; }
    dropWeapon(f);
  }
  // v0.9b the off hand closes on a two-handed weapon's haft once it is there (and lets go when down or switching)
  updateGrip2() {
    const f = this.f, w = f.weapon; if (!w || !w.def.two) return;
    const want = !w.dropped && !f.down && !this.switching && this.wh === 'R' && !this.armRuined('L');
    if (!want) { dropGrip2(f); return; }
    if (!w.grip2 && vlen(vsub(f.body.parts.handL.pos, gripPoint2(w, w.def.two.slide ? f.body.parts.handL.pos : null))) < TWOHAND.near * this.hs) takeGrip2(f);
    // sliding grip: the hand's anchor moves along the shaft to where the hand is (only the sideways pull holds)
    if (w.grip2 && w.def.two.slide) w.grip2.lb = w.bodies[0].localPoint(gripPoint2(w, f.body.parts.handL.pos));
  }
  // the off hand reaches for the handle; once there (or after switchT) it takes the grip
  updateSwitch(dt) {
    const sw = this.switching, f = this.f, w = f.weapon; if (!sw) return;
    sw.t += dt;
    if (!w || w.dropped || f.down) { this.switching = null; return; }
    const hand = f.body.parts['hand' + sw.to], gp = gripPoint(w);
    if (sw.t > P6.wound.switchT || (sw.t > 0.25 && vlen(vsub(hand.pos, gp)) < 0.08 * this.hs)) {
      takeGrip(f, sw.to); this.wh = sw.to; this.switching = null; this.settle = Math.max(this.settle ?? 0, 0.3);
      f.events.push({ t: f.world.time, type: 'switch', who: f.name, text: `${f.name} takes the ${w.def.short} in his ${sw.to === 'L' ? 'left' : 'right'} hand.`, cls: 'warn' });
    }
  }
  // ---------------------------------------------------------------- v0.9c crossbow
  xbowReady() { const x = this.xbow, w = this.f.weapon; return !!(x && x.state === 'loaded' && w && !w.dropped && w.def.ranged && this.wh === 'R' && !this.armRuined('L') && !this.armRuined('R')); }
  xbowBusy() { const x = this.xbow; return !!(x && (x.state === 'aim' || x.state === 'reload') && this.f.weapon && !this.f.weapon.dropped); }
  startAim(target) {
    if (!this.xbowReady() || !this.canAct() || this.move || this.unsteady() || this.f.down) return null;
    const x = this.xbow; x.state = 'aim'; x.t = 0; x.on = 0; x.target = target; x.corr = x.keepCorr ?? v3(); this.aims = (this.aims ?? 0) + 1;
    return x;
  }
  lowerAim() { const x = this.xbow; if (x && x.state === 'aim') { x.state = 'loaded'; x.t = 0; } }
  // where to point: his chest, led for his walk over the flight time, held over for the drop
  aimDir() {
    const x = this.xbow, w = this.f.weapon, tg = x.target, { p } = xbowNut(w), R = w.def.ranged;
    const T0 = tg.down ? tg.body.parts.chest.pos : vadd(tg.body.parts.chest.pos, v3(0, 0.05, 0));
    // (the flight time to where he will be: two passes; drag takes a few % off the bolt's speed)
    const tv = vscale(vflat(tg.body.parts.pelvis.vel), XB.leadK);
    let tof = vlen(vsub(T0, p)) / R.speed;
    for (let k = 0; k < 2; k++) { const D = vlen(vsub(vadd(T0, vscale(tv, tof)), p)); tof = D / (R.speed * (1 - XB.drag * D / 2)); }
    const T = vadd(vadd(T0, vscale(tv, tof)), v3(0, 0.5 * G * tof * tof, 0));
    x.shotV = null;
    // v0.11 a bow lobs past arc.minD: launch angle from the distance, speed that carries the arrow there under gravity
    // (two passes for the lead over the longer flight)
    const A = R.arc;
    if (A) {
      let Tg = vadd(T0, vscale(tv, tof));
      for (let k = 0; k < 3; k++) {
        const dh = vsub(Tg, p), D = Math.hypot(dh.x, dh.z), dy = dh.y;
        if (D < A.minD) break;
        const th = Math.min(A.max, A.a0 + A.k * D), c = Math.cos(th), den = 2 * c * c * (D * Math.tan(th) - dy);
        if (den <= 0.05) break;
        const v = Math.min(R.speed, Math.sqrt(G * D * D / den)), fl = D / (v * c);
        x.shotV = v; x.arcTh = th;
        Tg = vadd(T0, vscale(tv, fl));
        const h = vnorm(v3(Tg.x - p.x, 0, Tg.z - p.z)); x.arcDir = vnorm(v3(h.x * c, Math.sin(th), h.z * c));
      }
      if (x.shotV) return x.arcDir;
    }
    return vnorm(vsub(T, p));
  }
  updateXbow(dt) {
    const x = this.xbow, f = this.f, w = f.weapon; if (!x) return;
    if (!w || w.dropped || !w.def.ranged) { x.state = 'empty'; return; }
    x.t += dt;
    if (x.state === 'reload') {
      if (f.down) return; // nothing gets spanned on the ground
      const rate = (0.4 + 0.6 * Math.min(this.limbUse('armL'), this.limbUse('armR'))) * (f.fatigueScale ?? 1);
      x.prog += dt * rate;
      if (x.prog >= w.def.ranged.reload) { x.state = 'loaded'; x.t = 0; f.events.push({ t: f.world.time, type: 'spanned', who: f.name, hidden: true }); }
      return;
    }
    if (x.state !== 'aim') return;
    const tg = x.target;
    if (!tg || tg.out || f.down || !this.xbowReady2()) { this.lowerAim(); return; }
    x.dir = this.aimDir();
    // the eye along the stock: the shooter corrects for where the bow really points (the arms sag under its weight and
    // the two hands pull on it), an integral correction on the pose's aim line
    const ax = xbowNut(w).ax;
    if (x.t > XB.raiseT * 0.6) { x.corr = vadd(x.corr ?? v3(), vscale(vsub(x.dir, ax), XB.corrK * dt)); const cl = vlen(x.corr); if (cl > XB.corrMax) x.corr = vscale(x.corr, XB.corrMax / cl); }
    if (x.t < XB.raiseT) return;
    const err = Math.acos(clamp(vdot(ax, x.dir), -1, 1));
    x.err = err; x.on = err < (w.def.ranged.tol ?? XB.tol) && vlen(w.bodies[0].angVel) < XB.steadyW ? (x.on ?? 0) + dt : Math.max(0, (x.on ?? 0) - 2 * dt);
    // (v0.11 a shot that is still way off the line when time runs out is not loosed: lower and aim again)
    if (x.t > XB.maxT && err > XB.maxErr) { this.lowerAim(); return; }
    if (x.on >= XB.holdT || x.t > XB.maxT) {
      x.fire = true; x.state = 'reload'; x.prog = 0; x.t = 0; x.shots++; x.lastErr = err; x.firedAt = tg;
      f.events.push({ t: f.world.time, type: 'loose', who: f.name, at: tg.name, err, aimT: x.t, hurried: x.on < XB.holdT, hidden: true });
    }
  }
  // aiming, the hand turns the stock onto the aim line in the world (the wrist and fingers: in this body the stock would
  // otherwise sit square to the forearm like a sword, and a shoulder-fired stock can't get there within the wrist's range)
  driveXbow() {
    const x = this.xbow, w = this.f.weapon; if (!x || !w || w.dropped || !w.grip) return;
    if (x.state === 'aim' && x.dir && x.t > XB.raiseT * 0.5 && !this.f.down) {
      const z = x.dir, y0 = w.def.ranged.arrow ? Y : qrot(w.bodies[0].q, Y), yv = vsub(y0, vscale(z, vdot(y0, z))), y = vlen(yv) > 1e-3 ? vnorm(yv) : Xa; // (keep its roll: only the pointing matters; v0.11 a bow is held with its stave upright)
      w.grip.targetWorld = qfromBasis(vcross(y, z), y, z);
      w.grip.maxTorque = w.gripOpts.maxTorque * XB.gripK; w.grip.kp = XB.gripKp;
      if (w.grip2) w.grip2.maxForce = XB.grip2F;
    } else if (w.grip.targetWorld) { w.grip.targetWorld = null; w.grip.maxTorque = w.gripOpts.maxTorque; w.grip.kp = w.gripOpts.kp; if (w.grip2) w.grip2.maxForce = TWOHAND.maxForce; }
  }
  xbowReady2() { const w = this.f.weapon; return !!(w && !w.dropped && this.wh === 'R' && !this.armRuined('L') && !this.armRuined('R')); }
  // a blow spoils the aim (flinch or worse) or the spanning (a stagger or fall starts it again, a flinch costs a little)
  xbowHit(tier) {
    const x = this.xbow; if (!x || tier === 'none' || tier === 'bump') return;
    if (x.state === 'aim') { this.lowerAim(); this.aimSpoiled = (this.aimSpoiled ?? 0) + 1; }
    if (x.state === 'reload') x.prog = tier === 'flinch' ? Math.max(0, x.prog - 1.5) : 0;
  }
  // the crossbow's keys: up at the shoulder on the aim line, or down at the feet while spanning
  xbowKey(k, R, dt) {
    const x = this.xbow, f = this.f; if (!f.weapon || f.weapon.dropped || this.wh !== 'R') return;
    if (x.state === 'aim' && x.dir) {
      const u = smooth(x.t / XB.raiseT), bL = qrot(qconj(R), vnorm(vadd(x.dir, x.corr ?? v3())));
      k.h = vlerp(k.h, arr(f.weapon.def.ranged.aimH ?? XB.aimH), u); k.b = vnorm(vlerp(k.b, bL, u)); k.pole = vnorm(vlerp(arr(this.guard().pole), arr(XB.aimPole), u)); k.tw += (-0.25 - k.tw) * u; k.ln += (0.02 - k.ln) * u;
    } else if (x.state === 'reload' && !f.weapon.def.ranged.arrow) { // (a bow is nocked and drawn from the carry: no spanning pose)
      const T = f.weapon.def.ranged.reload, u = smooth(Math.min(x.t / 0.4, (T - x.prog) / 0.4, 1));
      const bob = 0.03 * Math.sin(x.prog * 2.2) * u; // hauling the string back: the body rocks over the bow
      k.h = vlerp(k.h, vadd(arr(XB.reloadH), v3(0, bob, 0)), u); k.b = vnorm(vlerp(k.b, arr(XB.reloadB), u)); k.ln += XB.reloadLn * u; k.dp = (k.dp ?? 0) + (XB.reloadDp + bob) * u;
    }
  }
  // ---------------------------------------------------------------- actions (called by the brain)
  // (a parry that met his blade may turn straight into a riposte: the reaction loop, v0.7c)
  canAct() { return !this.xbowBusy() && !this.switching && !(this.displaced > 0) && this.state === 'stand' && this.stagger <= 0 && !(this.settle > 0) && (!this.move || this.move.phase === 'recover' && this.move.t > this.move.def.end - 0.2 || this.ripostable()); }
  ripostable() { const m = this.move; return !!(P6.block.on && m && m.parry && m.met && m.t > m.metT + P6.block.ripDelay && !(this.displaced > 0)); }
  startMove(name, target = null) {
    const f = this.f, set = movesFor(f);
    let def = set && set[name];
    if (def && target && target !== def.target) def = { ...def, target };
    if (!def || !this.canAct() || this.stamina < def.cost * 0.5 || (this.unsteady() && !def.down && !this.ripostable())) return null;
    this.stamina -= def.cost / this.endu;
    this.move = new MoveRun(name, def, this.currentKey(), { guardKey: this.guardKey() });
    this.move.foe = f.opponent; // v0.8: the blow stays on the man it was started at, whoever the brain looks at next
    return this.move;
  }
  // v0.7d: a parry can also come out of the tail of my own blow (after it was met or landed, or late in its
  // recovery): the attacker whose blow was parried can still cover against the riposte. Not while the weapon is
  // knocked aside (that opening is what a beat or a strong parry buys).
  canParry() {
    if (this.xbowBusy()) return false;
    if (this.canAct()) return true;
    const mv = this.move;
    if (this.switching || this.displaced > 0 || this.state !== 'stand' || this.stagger > 0 || this.settle > 0 || !mv || mv.parry || mv.name === 'knocked') return false;
    return mv.phase === 'recover' && mv.t > (mv.rebT ?? mv.def.active[1]) + P6.block.fromRecover;
  }
  startParry() {
    if (!this.canParry() || this.stamina < PARRY.cost * 0.5) return null;
    this.stamina -= PARRY.cost;
    const def = { reach: 0, cost: PARRY.cost, poise: 0.3, active: [PARRY.t * 0.6, PARRY.hold], end: PARRY.end, keys: [] };
    this.move = new MoveRun('parry', def, this.currentKey(), { guardKey: this.guardKey(), parry: true });
    this.move.foe = this.f.opponent;
    return this.move;
  }
  guardKey() { const g = this.guard(); return { h: arr(g.h), b: vnorm(arr(g.b)), tw: g.tw, ln: g.ln, dp: 0 }; }
  currentKey() {
    const rh = this.rig.P['hand' + this.wh];
    if (!rh || !this.last) return this.guardKey();
    const R = this.R(), m = this.wh === 'L' ? mirX : (v) => v;
    return { h: m(this.toL(rh, R)), b: m(vnorm(qrot(qconj(R), this.last.blade))), tw: this.last.tw, ln: this.last.ln, dp: this.last.dp };
  }
  knock(hold) {
    const f = this.f, w = f.weapon, R = this.R(), m = this.wh === 'L' ? mirX : (v) => v;
    if (!w || w.dropped) return;
    const hp = f.body.parts['hand' + this.wh].pos, bl = qrot(w.bodies[0].q, Za);
    const last = this.last ?? { tw: 0, ln: 0, dp: 0 };
    const k0 = { t: 0, h: m(this.toL(hp, R)), b: m(vnorm(qrot(qconj(R), bl))), tw: last.tw, ln: last.ln, dp: last.dp };
    const def = { reach: 0, cost: 0, poise: 0, active: [-1, -1], end: hold + 0.4, keys: [] };
    const mv = new MoveRun('knocked', def, k0, { guardKey: this.guardKey() });
    mv.keys = [k0, { ...k0, t: hold }, { ...this.guardKey(), t: hold + 0.4 }];
    this.move = mv;
  }
  // recoil: the move stops where the weapon physically is and returns to guard (a parried or landed blow)
  rebase(why) {
    const mv = this.move; if (!mv) return;
    const f = this.f, w = f.weapon, R = this.R();
    const hp = f.body.parts['hand' + this.wh].pos, bl = w ? qrot(w.bodies[0].q, Za) : this.last.blade, m = this.wh === 'L' ? mirX : (v) => v;
    const k0 = { t: mv.t, h: m(this.toL(hp, R)), b: m(vnorm(qrot(qconj(R), bl))), tw: this.last.tw, ln: this.last.ln, dp: this.last.dp };
    const back = why === 'clash' ? 0.45 : 0.35;
    mv.keys = [{ ...k0, t: mv.t - 0.01 }, k0, { ...this.guardKey(), t: mv.t + back }];
    mv.def = { ...mv.def, active: [-1, -1], end: mv.t + back, adv: null };
    mv.aimKey = null; mv.aimOff = v3(); mv.phase = 'recover'; mv[why] = true; mv.rebT = mv.t;
  }
  // ---------------------------------------------------------------- reactions
  onHit(J, dir, part, src) {
    if (this.f.down) return;
    if (this.anim) return this.onHitStab(J, dir, part, src);
    const r = P6.react, k = /head/.test(part) ? 1.4 : /thigh|shin|foot/.test(part) ? 1.25 : 1;
    const armor = this.move && this.move.phase !== 'recover' ? (this.move.def.poise ?? 0) : 0;
    const drain = J * k / (r.poiseJ * this.mass);
    this.poise -= Math.max(0, drain - armor * 0.5 * drain);
    this.poiseT = 0;
    const reg = REGION(/arm|hand/.test(part) ? (part.endsWith('L') ? 'xL' : 'xR') : /thigh|shin|foot/.test(part) ? 'hip' : 'Back');
    let tier = 'none';
    const limb = /arm|hand/.test(part); // a blow to the arm rocks the arm, not the stance
    if (!limb && (J * k > r.downJ || this.poise < -0.6)) tier = 'down';
    else if (!limb && (J * k > r.staggerJ || this.poise < 0)) tier = 'stagger';
    else if (J * k > r.flinchJ) tier = 'flinch';
    if (tier === 'flinch' || tier === 'stagger') { this.dip[reg] = Math.max(this.dip[reg], 0.55); this.dip.trunk = Math.max(this.dip.trunk, 0.3); this.flinchT = P6.react.flinchT; }
    if (tier === 'stagger') {
      this.stagger = r.staggerT * (1 + Math.max(0, -this.poise)); if (this.poise < 0) this.poise = 0.35;
      if (this.move && !(this.move.phase === 'active' && armor >= 0.35)) this.rebase('stagger');
      this.f.events.push({ t: this.f.world.time, type: 'stagger', who: this.f.name, text: `${this.f.name} staggers.`, cls: 'warn', hidden: true });
    }
    if (tier === 'down') this.fall('knocked down', true);
    this.lastTier = tier;
    return tier;
  }
  onHitStab(J, dir, part, src) {
    const S = P6.stab, r = P6.react;
    const Jt = J / this.massK; // (v0.11 a heavy body: an orc or a giant shrugs off what knocks a man about)
    const k = /head/.test(part) ? S.headK : /thigh|shin|foot/.test(part) ? S.legK : /arm|hand/.test(part) ? S.armK : 1;
    const armor = this.move && this.move.phase !== 'recover' ? (this.move.def.poise ?? 0) : 0;
    this.push(J * (/arm|hand/.test(part) ? 0.3 : 1), dir);
    const t = this.drain(Math.max(0, J - (S.hitJ0 ?? 0)) * k * (1 - 0.5 * armor) / (S.J * this.footing()), 'hit', dir);
    let tier = t ?? (Jt * k > r.flinchJ ? 'flinch' : 'none');
    // v0.7d: a solid hit on the body while winding up spoils the blow (the stop-hit: timing beats strength)
    const mv = this.move;
    if (tier !== 'down' && mv && !mv.parry && mv.phase === 'windup' && Jt * (/arm|hand/.test(part) ? 0.6 : 1) > r.interruptJ) { this.rebase('hit'); this.spoiled = (this.spoiled ?? 0) + 1; }
    const reg = REGION(/arm|hand/.test(part) ? (part.endsWith('L') ? 'xL' : 'xR') : /thigh|shin|foot/.test(part) ? 'hip' : 'Back');
    if (tier === 'flinch' || tier === 'stagger') { this.dip[reg] = Math.max(this.dip[reg], 0.55); this.dip.trunk = Math.max(this.dip.trunk, 0.3); this.flinchT = r.flinchT; }
    this.xbowHit(tier);
    this.lastTier = tier;
    return tier;
  }
  // a weapon clash: J the impulse the contact passed (N·s), dir the way it pushes my weapon (world)
  onClash(speed, J = 0, dir = null, share = 0.5) {
    const mv = this.move, C = P6.clash, f = this.f;
    if (mv && !mv.parry && (mv.phase === 'active' || mv.phase === 'windup') && speed > 2.0) this.rebase('clash');
    if (!J || f.down || !P6.clash.on) return;
    const use = Math.max(0.15, this.limbUse('arm' + this.wh)), str = f.stats.strength ?? 1;
    // the arm gives: its muscles slacken for a moment, so the weapon and arm are knocked back by the impulse
    // the side whose weapon was struck (share > 0.5) takes the displacement, and needs time to bring it back
    const k2 = 2 * share, reg = 'arm' + this.wh, give = clamp(k2 * J / (C.armJ * use * str), 0, C.armMax);
    this.dip[reg] = Math.max(this.dip[reg], give);
    this.displaced = Math.max(this.displaced ?? 0, clamp(k2 * J * C.dispK / (use * str), 0, C.dispMax));
    J *= k2;
    // knocked aside: the weapon arm stays where the blow put it for `displaced` s, then comes back to guard
    if (share > 0.55 && this.displaced > 0.08 && !f.down) this.knock(this.displaced);
    // the body takes the rest through the shoulder: the trunk leans with the push, poise drains
    if (dir) { const l = qrot(qconj(this.R()), vflat(dir)); const k = Math.min(C.leanMax, J * C.leanK / use); this.lean = vadd(this.lean, v3(l.x * k, 0, l.z * k)); }
    this.clashLog = { t: f.world.time, J, give };
    if (this.anim) { this.drain(P6.stab.clashK * J / (use * P6.stab.J * this.footing()), 'clash', dir ? vscale(dir, 1) : null); }
    else this.poise -= C.poiseK * J / (P6.react.poiseJ * this.mass) / use;
    this.poiseT = 0;
    if (!this.anim && J / use > C.staggerJ && !(mv && !mv.parry && mv.phase === 'active')) {
      this.stagger = Math.max(this.stagger, C.staggerT);
      f.events.push({ t: f.world.time, type: 'stagger', who: f.name, why: 'clash', hidden: true });
    }
    if (J > C.disarmJ * Math.max(0.3, use) * str && f.weapon && !f.weapon.dropped && !this.switching) {
      dropWeapon(f);
      f.events.push({ t: f.world.time, type: 'disarm', who: f.name, text: `The blow tears the ${f.weapon.def.short} from ${f.name}'s hand!`, cls: 'warn' });
    }
  }
  fall(why, hit = false) {
    if (this.f.down) return;
    const f = this.f;
    f.down = true; this.state = 'down'; dropGrip2(f); if (this.xbow && this.xbow.state === 'aim') this.xbow.state = 'loaded'; this.downT = 0; this.move = null; this.block = null; this.bash = null; this.stagger = 0; this.getUp = null;
    this.setAnim(false); this.pushV = v3();
    if (f.mount) f.mount.onFall();
    f.events.push({ t: f.world.time, type: 'fall', who: f.name, why, how: why === 'ledge' ? this.ledgeHow : undefined, text: why === 'ledge' ? `${f.name} tumbles off the edge!` : hit ? `${f.name} is knocked to the ground!` : `${f.name} falls over.`, cls: 'warn' });
  }
  // ---------------------------------------------------------------- per step
  update(dt) {
    const f = this.f, P = f.body.parts;
    this.time = f.world.time;
    this.readLoads();
    // stamina and poise
    const busy = this.move || this.stagger > 0;
    const shR = this.hasShield() ? this.f.shield.def.regen : 1;
    this.stamina = clamp(this.stamina + dt * (busy ? P6.stamina.regenBusy : P6.stamina.regen) * shR * this.endu, 0, 1);
    this.poiseT += dt; if (this.poiseT > P6.react.poiseWait) this.poise = Math.min(1, this.poise + P6.react.poiseRegen * dt);
    f.fatigueScale = 0.75 + 0.25 * Math.sqrt(this.stamina);
    f.stamina = this.stamina;
    for (const k in this.dip) this.dip[k] = Math.max(0, this.dip[k] - dt * (this.displaced > 0 && k === 'arm' + this.wh ? 0.8 : 3));
    this.displaced = Math.max(0, (this.displaced ?? 0) - dt);
    if (f.out && this.state !== 'down') this.fall('unconscious');
    // a lost leg (thigh or shin): nothing to stand on
    if (f.lost && this.state !== 'down' && !f.mount && ['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'].some((k) => f.lost.has(k))) this.fall('maimed', true);
    if (this.state === 'down') return f.mount ? (this.downT += dt, f.mount.updateDown(dt), this.measure(dt)) : this.updateDown(dt);
    this.stagger = Math.max(0, this.stagger - dt);
    if (this.move) {
      const mv = this.move, Wd = P6.wound;
      // a hurt weapon arm (or the off hand) is slower through the whole blow
      if (mv.rate == null) mv.rate = (Wd.rateMin + (1 - Wd.rateMin) * this.limbUse('arm' + this.wh)) * (this.wh === 'L' ? Wd.offHand : 1) * Math.sqrt(this.agi);
      mv.t += dt * mv.rate;
      const a = mv.def.active;
      mv.phase = mv.t < a[0] ? 'windup' : mv.t < a[1] ? 'active' : 'recover';
      if (mv.t >= mv.def.end) this.move = null;
    }
    this.updateSwitch(dt);
    this.updateGrip2();
    this.updateXbow(dt);
    if (P6.anim.on && !this.anim) this.setAnim(true);
    // the meter refills after a quiet moment (slower on hurt legs or when tired); its top drops with leg wounds
    const S = P6.stab, legs = Math.min(this.limbUse('legL'), this.limbUse('legR'));
    this.stabT += dt;
    const shaken = this.unsteady(), planted = !this.feet.L.step && !this.feet.R.step;
    if (this.anim && this.stabT > (shaken ? S.steadyWait : S.wait)) this.stab = Math.min(0.4 + 0.6 * legs, this.stab + S.regen * dt * (0.5 + 0.5 * legs) * (0.6 + 0.4 * this.stamina) * (shaken && planted ? S.steadyRegen : 1));
    if (this.anim && legs < (this.legsWas ?? 1)) this.drain((this.legsWas - legs) * S.woundK / Math.sqrt(this.massK), 'wound'); // (v0.11 a giant's leg cut shakes him less)
    this.legsWas = legs;
    if (this.state === 'down') return;
    if (this.calm && this.calmWake()) this.setCalm(false);
    this.locomote(dt);
    const pose = this.buildPose(dt);
    if (this.calm && this.anim) {
      this.rig.dtK = dt * 240; this.rig.solve(pose); this.lastQ = { ...this.rig.Q };
      this.animateLegs(dt); this.animateCalm(dt); if (f.mount) f.mount.animate(dt); this.measure(dt);
      return;
    }
    this.drive(pose, dt);
    this.driveShield();
    this.driveXbow();
    if (this.anim) { this.animateLegs(dt); if (f.mount) f.mount.animate(dt); this.trunkCheck(dt); }
    else { this.assist(dt, this.balance()); this.checkFall(dt); }
    this.measure(dt);
  }
  balance() {
    const f = this.f, inj = f.injury, J = inj && inj.joint;
    const leg = J ? Math.max(0.15, Math.min(1, (Math.min(J.hipL ?? 1, J.kneeL ?? 1, J.ankleL ?? 1) + Math.min(J.hipR ?? 1, J.kneeR ?? 1, J.ankleR ?? 1)) / 2)) : 1;
    const daze = inj && inj.daze > 0 ? 0.4 : 1;
    const st = this.stagger > 0 ? 0.45 : 1;
    return leg * daze * st * (inj ? inj.global ?? 1 : 1) * (0.8 + 0.2 * this.stamina);
  }
  readLoads() {
    const f = this.f;
    for (const s of ['L', 'R']) this.feet[s].load = 0;
    this.groundParts = new Map();
    for (const c of f.world.contacts) {
      if (!c.b || !c.b.isGround || !c.ln) continue;
      const part = c.a.userData && c.a.userData.part;
      if (!part || f.body.parts[part] !== c.a) continue;
      const F = c.ln / (f.world.h ?? 1 / 240);
      this.groundParts.set(c.a, (this.groundParts.get(c.a) ?? 0) + F);
      if (part === 'footL') this.feet.L.load += F; else if (part === 'footR') this.feet.R.load += F;
    }
  }
  // ---------------------------------------------------------------- locomotion
  locomote(dt) {
    const W = P6.walk, root = this.root, f = this.f, pel = f.body.parts.pelvis;
    const p0 = { ...root.p }; // (v0.15 where this step began: terrain bounds)
    // follow the physical pelvis: the body is pushed, the plan accepts it instead of fighting back
    const k = this.stagger > 0 ? P6.follow.stagger : P6.follow.stand;
    // (only the part of the error past a dead zone: small steady offsets are the assist's job, else the plan drifts)
    const err = vsub(vflat(pel.pos), vflat(this.rigPelvis ?? pel.pos)), eL = vlen(err), dz = this.stagger > 0 ? 0 : P6.follow.dead;
    // (animated legs: the root is the truth; following the pelvis would feed the hips' own step sway back into the plan)
    if (eL > dz && !this.anim) root.p = vadd(root.p, vscale(err, Math.min(1, k * dt) * (eL - dz) / eL));
    this.settle = Math.max(0, (this.settle ?? 0) - dt);
    if (this.settle > 0) this.wantV = v3();
    if (this.anim) { root.p = vadd(root.p, vscale(this.pushV, dt)); this.pushV = vscale(this.pushV, Math.max(0, 1 - dt * 6)); }
    const cr = f.creature;
    let want = this.stagger > 0 ? (this.anim ? (this.staggerV ?? v3()) : clampLen(vflat(pel.vel), W.vStagger)) : clampLen(this.wantV, this.agi * W.vMax * (cr ? cr.speed : 1) * ((this.rushT ?? 0) > 0 ? (cr ? cr.rush : P6.walk.rushK) : 1) * (1 - (this.shieldDef()?.slow ?? 0)) * (this.xbow && this.xbow.state === 'reload' ? 1 - XB.slow : 1) * (0.6 + 0.4 * this.balance()) * (P6.wound.legV + (1 - P6.wound.legV) * Math.min(this.limbUse('legL'), this.limbUse('legR'))));
    if (this.unsteady()) want = clampLen(want, P6.stab.steadyV);
    if (this.stagger <= 0) { // backing up and side-stepping are slower than walking forward
      const fw = v3(Math.sin(root.yaw), 0, Math.cos(root.yaw)), sd = v3(fw.z, 0, -fw.x);
      const a = vdot(want, fw), b = vdot(want, sd);
      const vS = (this.dodge > 0 ? W.vDodge : W.vSide) * this.agi; // a sidestep is quick (Nick: feet move faster than weapons)
      want = vadd(vscale(fw, a < 0 ? Math.max(a, -(this.dodge > 0 ? W.vDodgeBack : W.vBack) * this.agi) : a), vscale(sd, clamp(b, -vS, vS)));
    }
    // the entry step taken with a blow
    const mv = this.move;
    if (mv && mv.def.adv && this.stagger <= 0) {
      const [t0, t1, d] = mv.def.adv;
      if (mv.t > t0 && mv.t < t1) { const u = (mv.t - t0) / (t1 - t0); want = vadd(want, vscale(v3(Math.sin(root.yaw), 0, Math.cos(root.yaw)), d / (t1 - t0) * 1.57 * Math.sin(Math.PI * u) * this.hs)); }
    }
    // v0.9a the step behind a shield bash
    const bs = this.bash;
    if (bs && this.stagger <= 0 && bs.t < bs.def.active[1]) { const u = bs.t / bs.def.active[1]; want = vadd(want, vscale(v3(Math.sin(root.yaw), 0, Math.cos(root.yaw)), bs.def.adv / bs.def.active[1] * 1.57 * Math.sin(Math.PI * u) * this.hs)); }
    this.dodge = Math.max(0, (this.dodge ?? 0) - dt); this.rushT = Math.max(0, (this.rushT ?? 0) - dt);
    const T = f.world.terrain;
    if (T && this.stagger <= 0) want = vscale(want, this.terrainSpeed(want));
    const dv = vsub(want, root.v), acc = (this.stagger > 0 ? 8 : W.acc * (cr && cr.acc ? cr.acc : 1) + ((mv && mv.def.adv) || bs ? 6 : 0) + (this.dodge > 0 ? W.dodgeAcc : 0)) * dt;
    root.v = vadd(root.v, clampLen(dv, acc));
    root.p = vadd(root.p, vscale(root.v, dt));
    const dy = wrapAngle(this.wantYaw - root.yaw);
    const yr = this.agi * W.yawRate * (cr ? cr.turn : 1) * (1 - (this.shieldDef()?.turn ?? 0));
    root.yaw = wrapAngle(root.yaw + clamp(dy, -yr * dt, yr * dt));
    if (T && this.terrainBounds(p0, dt) === 'down') return;
    // v0.11 obstacles: the body can't walk into a box (pushed back out; the speed into it is lost)
    const obs = f.world.obstacles;
    // (v0.12 a creature: its rear is kept out of boxes too)
    if (obs.length && f.mount) { const fp = f.mount.footprint(), mid = vscale(vadd(fp.a, fp.b), 0.5); for (const q of [mid, fp.b]) { const r = pushOut(q, fp.r * 0.8, obs); if (r.pushed) root.p = vadd(root.p, r.pushed); } }
    if (obs.length) { const r = pushOut(root.p, OB.bodyR * this.hs, obs, f); if (r.pushed) { root.p = r.p; const L = vlen(r.pushed), n = vscale(r.pushed, 1 / L), vn = vdot(root.v, n); if (vn < 0) root.v = vsub(root.v, vscale(n, vn)); } }
    this.steps(dt);
    if (T) this.updateGy(dt);
  }
  // ---------------------------------------------------------------- v0.15 terrain
  // how fast the ground lets me go the way I want: uphill slower (a bank a slow scramble), downhill a little quicker,
  // mud, rubble and scree slower
  terrainSpeed(want) {
    const T = this.f.world.terrain, sp = vlen(want); if (sp < 0.03) return 1;
    const p = this.root.p, d = vscale(want, 1 / sp), gr = T.gradeAlong(p, d, 0.35);
    const k = gr > 0 ? (gr > TER.walk ? TER.scrambleV : Math.max(TER.minSpeed, 1 - TER.upSlow * gr)) : 1 + TER.downFast * Math.min(-gr, 0.5);
    return k * T.ground(p.x, p.z).speed;
  }
  // nobody walks up a ledge, creatures and beasts not up a bank (a charge ends against it); stepping off a ledge
  // deeper than TER.dropFall is a fall; scree slides you down the slope
  terrainBounds(p0, dt) {
    const T = this.f.world.terrain, f = this.f, root = this.root, hs = this.hs;
    const d = vflat(vsub(root.p, p0)), L = vlen(d);
    const g = T.grad(root.p.x, root.p.z), gm = Math.hypot(g.x, g.z);
    const gd = T.ground(root.p.x, root.p.z);
    if (gd.slide && gm > 0.15) { const k = TER.slideK * gd.slide * Math.min(1, gm) * dt; root.p = v3(root.p.x - g.x / gm * k, 0, root.p.z - g.z / gm * k); }
    if (L < 1e-6) return;
    const dir = vscale(d, 1 / L), gr = T.gradeAlong(p0, dir, 0.3), beast = !!f.creature;
    const lim = beast ? TER.beastClimb : TER.climb;
    const block = (u) => { // take the part of the motion along u (horizontal unit) away, and the speed into it
      const vu = vdot(d, u); if (vu > 0) root.p = vsub(root.p, vscale(u, vu));
      const wv = vdot(root.v, u); if (wv > 0) root.v = vsub(root.v, vscale(u, wv));
    };
    if (gr > lim) {
      const u = gm > 1e-4 ? v3(g.x / gm, 0, g.z / gm) : dir;
      const fast = vlen(root.v);
      block(u);
      if (beast && fast > 2.2 && f.world.time - (this.bankT ?? -9) > 1.5) { this.bankT = f.world.time; this.drain(0.25, 'ground'); f.events.push({ t: f.world.time, type: 'bank', who: f.name, text: `${f.name}'s charge founders against the bank.`, cls: 'warn' }); }
      return;
    }
    if (beast && gr < -TER.beastDown) { const u = gm > 1e-4 ? v3(-g.x / gm, 0, -g.z / gm) : dir; block(u); if (vlen(root.v) > 2.2 && f.world.time - (this.bankT ?? -9) > 1.5) { this.bankT = f.world.time; f.events.push({ t: f.world.time, type: 'bank', who: f.name, text: `${f.name} pulls up short at the edge.`, cls: 'warn' }); } return; }
    if (gr < -TER.climb) {
      const drop = T.profile(p0, v3(p0.x + dir.x * 0.9, 0, p0.z + dir.z * 0.9)).drop;
      if (drop > TER.dropFall * hs) {
        // nobody walks off a ledge of his own accord (the player may); driven over it (staggering, shoved), he falls
        const driven = this.stagger > 0 || vlen(this.pushV) > 0.25;
        if (beast || !(driven || this.f.player)) { const u = gm > 1e-4 ? v3(-g.x / gm, 0, -g.z / gm) : dir; block(u); return; }
        this.ledgeHow = this.stagger > 0 ? 'stagger' : this.f.player ? 'player' : 'shoved'; this.fall('ledge', true); return 'down';
      }
    }
  }
  // the pelvis is carried over the lower foot (and never above the ground under it)
  updateGy(dt) {
    const f = this.f, hs = this.hs;
    let low = Infinity, sum = 0, n = 0;
    if (f.mount) { for (const g of f.mount.legs) { if (f.mount.lost(g)) continue; const y = g.step && g.step.to ? Math.min(g.step.from.y, g.step.to.y ?? g.step.from.y) : g.foot.y; sum += y; n++; low = Math.min(low, y); } }
    else for (const s of ['L', 'R']) { const ft = this.feet[s], sp = ft.step, y = sp ? Math.min(sp.from.y, sp.to ? sp.to.y : sp.from.y) : ft.p.y; low = Math.min(low, y); }
    const hr = this.gh(this.root.p);
    const tgt = f.mount ? (n ? Math.min(hr + 0.15 * hs, sum / n + 0.1 * hs) : hr) : Math.min(hr, low + 0.12 * hs);
    this.gy += (tgt - this.gy) * Math.min(1, dt * 10);
  }
  rnd(a = 0, b = 1) { this.rs = (Math.imul(this.rs, 1664525) + 1013904223) >>> 0; return a + (b - a) * (this.rs / 4294967296); }
  // v0.7c the guard is never still (reference §12: something every 0.3-0.5 s): a knee sink, a heel lift, a rear-foot
  // pivot on the ball, or a small adjusting step to a new spot in the guard
  fidget(dt) {
    const F = P6.fidget, H = 1.75; if (!F.on || !this.anim) return;
    const stepping = this.feet.L.step || this.feet.R.step;
    const quiet = !this.move && this.stagger <= 0 && !stepping && vlen(this.root.v) < 0.15 && this.state === 'stand' && !this.unsteady() && !(this.xbow && this.xbow.state === 'aim');
    if (this.fg) { this.fg.t += dt; if (this.fg.t >= this.fg.T || !quiet) this.fg = null; }
    if (!quiet) { const k = Math.max(0, 1 - dt * F.fade); for (const s of ['L', 'R']) this.fOff[s] = vscale(this.fOff[s], k); return; }
    if (this.fg || this.time < this.fgNext) return;
    this.fgNext = this.time + this.rnd(F.every[0], F.every[1]);
    const st = this.stance(), rear = st.lead === 'L' ? 'R' : 'L';
    if (this.time >= this.adjNext && this.rnd() < F.adjustP) {
      this.adjNext = this.time + this.rnd(F.adjustEvery[0], F.adjustEvery[1]);
      const s = this.rnd() < 0.5 ? 'L' : 'R', m = this.rnd(F.adjust[0], F.adjust[1]) * H, a = this.rnd(0, 2 * Math.PI);
      // mostly along the line (in and out of the guard), a little sideways
      this.fOff[s] = v3(0.35 * m * Math.sin(a), 0, m * Math.cos(a)); this.fOff[s === 'L' ? 'R' : 'L'] = vscale(this.fOff[s === 'L' ? 'R' : 'L'], 0.5);
      this.fgN.adjust++; this.adjustFoot = s; return;
    }
    const r = this.rnd();
    if (r < 0.4) this.fg = { kind: 'sink', t: 0, T: F.sinkT, a: F.sink * H * this.rnd(0.6, 1.2) };
    else if (r < 0.75) this.fg = { kind: 'heel', t: 0, T: F.heelT, s: this.rnd() < 0.6 ? st.lead : rear, a: F.heel * this.rnd(0.6, 1.2) };
    else this.fg = { kind: 'pivot', t: 0, T: F.pivotT, s: rear, a: F.pivot * (this.rnd() < 0.5 ? -1 : 1) * this.rnd(0.5, 1) };
    this.fgN[this.fg.kind]++;
  }
  steps(dt) {
    if (this.f.mount) return this.f.mount.gait(dt); // v0.12 a creature walks on its own legs
    this.fidget(dt);
    const W = P6.walk, st = this.stance(), R = this.R(), root = this.root, hs = this.hs;
    // the follow foot may lift as the first one lands (reference: the pair overlaps)
    const busy = ['L', 'R'].find((s) => this.feet[s].step && this.feet[s].step.t < 0.8 * this.feet[s].step.T);
    const ideal = (s, ahead) => {
      const o = this.footOffset(s, st);
      const p = vadd(vadd(root.p, vscale(root.v, ahead)), qrot(R, vscale(o.p, hs)));
      return { p: v3(p.x, this.gh(p), p.z), yaw: root.yaw + o.yaw };
    };
    if (!busy && (this.time - (this.lastStepEnd ?? -1)) > 0.04) {
      const speed = vlen(root.v), thr = (speed > 0.15 || this.stagger > 0 ? W.thresh : W.threshIdle) * (this.unsteady() ? P6.stab.steadyThresh : 1);
      let best = null, bestE = thr;
      for (const s of ['L', 'R']) {
        if (this.feet[s].step) continue;
        const ft = this.feet[s], id = ideal(s, W.lead);
        let e = vlen(vsub(id.p, ft.p)) + 0.15 * Math.max(0, Math.abs(wrapAngle(id.yaw - ft.yaw)) - 0.1);
        if (Math.abs(wrapAngle(id.yaw - ft.yaw)) > W.yawThresh) e = Math.max(e, thr + 0.01);
        if (speed > 0.1) e += 0.04 * Math.sign(vdot(qrot(R, this.footOffset(s, st).p), root.v)); // the foot on the side of travel leads
        if (s === this.lastStep && speed < 0.1) e -= 0.01;
        if (s === this.adjustFoot && e > 0.03) e = Math.max(e, thr + 0.005);
        if (e > bestE) { bestE = e; best = s; }
      }
      if (best) {
        const entry = this.move && this.move.def.adv && this.move.phase !== 'recover';
        let T = entry || this.dodge > 0 ? W.entryT : this.stagger > 0 ? W.entryT : W.stepT;
        // a limp: the good foot hurries (the bad leg can't hold the body long), the bad one swings slowly
        const uB = this.limbUse('leg' + best), uO = this.limbUse('leg' + (best === 'L' ? 'R' : 'L'));
        if (uO < 0.8 && uO < uB) T *= 1 - (1 - P6.wound.limpFast) * clamp((uB - uO) / 0.4, 0, 1);
        else if (uB < 0.8 && uB < uO) T *= 1 + (P6.wound.limpSlow - 1) * clamp((uO - uB) / 0.4, 0, 1);
        T *= this.gnd(this.feet[best].p).stepT ?? 1; // (v0.15 mud holds the foot)
        if (best === this.adjustFoot) this.adjustFoot = null;
        this.feet[best].step = { s: best, t: 0, T, from: { ...this.feet[best].p }, fromYaw: this.feet[best].yaw, entry: !!entry };
        this.stepCount++;
      }
    }
    for (const s of ['L', 'R']) {
      const ft = this.feet[s], sp = ft.step;
      if (!sp) {
        // a planted foot is wherever the real foot is: the stance leg's targets then push the pelvis through it
        if (!this.anim && (ft.load > 60 || this.time - (this.lastStepEnd ?? -1) < 0.05)) { const pp = this.physPlant(s); if (vlen(vsub(pp.p, ft.p)) > W.slip) { ft.p = pp.p; ft.yaw = pp.yaw; } }
        continue;
      }
      sp.t += dt;
      const u = clamp(sp.t / sp.T, 0, 1);
      if (u < 0.75) { // retarget until late in the swing
        const id = ideal(s, Math.max(0, sp.T - sp.t) + W.lead * 0.5);
        // never cross over or crowd the other foot (in the root frame)
        const o = this.feet[s === 'L' ? 'R' : 'L'];
        let l = qrot(qconj(R), vsub(id.p, root.p)); const lo = qrot(qconj(R), vsub(o.p, root.p));
        const sx = s === 'L' ? 1 : -1;
        if ((l.x - lo.x) * sx < W.minGap * hs) l.x = lo.x + sx * W.minGap * hs;
        if ((l.x - lo.x) * sx > W.maxWidth * hs) l.x = lo.x + sx * W.maxWidth * hs; // no splits: never wider than this
        if (Math.abs(l.z - lo.z) > W.maxSpan * hs) l.z = lo.z + Math.sign(l.z - lo.z) * W.maxSpan * hs;
        let tgt = vadd(root.p, qrot(R, l));
        { const d = vsub(tgt, vadd(root.p, vscale(root.v, Math.max(0, sp.T - sp.t)))); const L = vlen(vflat(d)); if (L > W.reach * hs) tgt = vadd(vsub(tgt, d), vscale(d, W.reach * hs / L)); }
        const d = vsub(tgt, sp.from), mS = W.maxStride * hs * (P6.wound.legStride + (1 - P6.wound.legStride) * this.limbUse('leg' + s)); if (vlen(d) > mS) tgt = vadd(sp.from, vscale(vnorm(d), mS));
        sp.to = v3(tgt.x, this.gh(tgt), tgt.z); sp.toYaw = id.yaw;
      }
      const s2 = smooth(u);
      const p = vlerp(sp.from, sp.to, s2);
      p.y = sp.from.y + (sp.to.y - sp.from.y) * s2 + Math.sin(Math.PI * u) * (W.stepH + 0.08 * vlen(vflat(vsub(sp.to, sp.from)))) * hs;
      if (this.f.world.terrain) p.y = Math.max(p.y, this.gh(p) + 0.03 * hs * Math.sin(Math.PI * u)); // (over a crest between)
      ft.p = p; ft.yaw = sp.fromYaw + wrapAngle(sp.toYaw - sp.fromYaw) * s2;
      ft.pitch = 0.25 * Math.sin(Math.PI * u);
      if (u >= 1) { ft.step = null; const pp = this.anim ? { p: v3(sp.to.x, this.gh(sp.to), sp.to.z), yaw: sp.toYaw } : this.physPlant(s); this.landOn(pp.p); ft.p = pp.p; ft.yaw = pp.yaw; ft.pitch = 0; this.lastStep = s; this.lastStepEnd = this.time; this.landAmp = sp.entry || vlen(vsub(sp.to, sp.from)) > 0.3 * hs ? P6.gait.landBig : P6.gait.land; }
    }
  }
  physPlant(s) {
    const fp = this.f.body.parts['foot' + s], fz = qrot(fp.q, Za), yaw = Math.atan2(fz.x, fz.z);
    const p = vsub(fp.pos, qrot(qyaw(yaw), vscale(v3(0, 0.035, 0.05), this.hs)));
    return { p: v3(p.x, this.gh(p), p.z), yaw };
  }
  // v0.15 a foot landing on rubble or scree at speed can turn: a little of the meter (a lot when running)
  landOn(p) {
    const T = this.f.world.terrain; if (!T || !this.anim) return;
    const g = T.ground(p.x, p.z); if (!g.trip && !g.suck) return;
    const v = vlen(vflat(this.root.v)) / P6.walk.vMax;
    const a = (g.trip ?? 0) * v * v + (g.suck ?? 0);
    if (a > 0.002) { this.drain(a, 'ground'); this.groundDrain = (this.groundDrain ?? 0) + a; }
  }
  // ---------------------------------------------------------------- the wanted pose
  buildPose(dt) {
    const f = this.f, st = this.stance(), R = this.R(), hs = this.hs, root = this.root;
    const g = this.guard();
    let k = { h: arr(g.h), b: vnorm(arr(g.b)), tw: g.tw, ln: g.ln + (st.lean ?? 0), dp: 0, l: arr(g.l) };
    const mv = this.move;
    if (mv) {
      if (mv.parry) this.parryKeys(mv);
      else if (mv.aimKey && mv.phase === 'windup') this.aim(mv);
      const s = mv.sample();
      k = { ...k, h: s.h, b: s.b, tw: s.tw, ln: s.ln + (st.lean ?? 0) * 0.5, dp: s.dp ?? 0 };
    }
    if (this.xbow && !mv) this.xbowKey(k, R, dt);
    // weight shift: during a step the pelvis moves a little over the standing foot
    const stepping = ['L', 'R'].find((s) => this.feet[s].step);
    let shift = v3();
    if (stepping) {
      const other = this.feet[stepping === 'L' ? 'R' : 'L'];
      const u = this.feet[stepping].step.t / this.feet[stepping].step.T;
      shift = vscale(vflat(vsub(other.p, root.p)), (this.anim ? P6.gait.shift : 0.18) * Math.sin(Math.PI * clamp(u, 0, 1)));
    }
    // flinch lean (root frame), decays
    this.lean = vscale(this.lean, Math.max(0, 1 - dt * 5));
    // a hurt knee or hip can't hold a deep stance: stand taller (straighter legs need less knee torque)
    const jInj = f.injury && f.injury.joint, legW = jInj ? Math.min(...['L', 'R'].map((sd) => Math.min(jInj['knee' + sd] ?? 1, jInj['hip' + sd] ?? 1))) : 1;
    const tall = P6.weakLeg.raise * clamp((1 - legW - 0.1) / 0.5, 0, 1);
    // alive while holding: bounce and weight shift fade in when nothing else moves the body
    const Sx = P6.stance, idle = !mv && this.stagger <= 0 && !stepping && !(this.xbow && this.xbow.state === 'aim') ? 1 : 0; // (v0.9c: a shooter holds still)
    this.life = (this.life ?? 0) + (idle - (this.life ?? 0)) * Math.min(1, dt * 3);
    const tl = this.time, bob = Sx.bob * Math.sin(2 * Math.PI * Sx.bobHz * tl) * this.life;
    const sh = Sx.shift * Math.sin(2 * Math.PI * Sx.shiftHz * tl + (this.f.name.length)) * this.life;
    const fwdV = v3(Math.sin(root.yaw), 0, Math.cos(root.yaw));
    // through a step the pelvis rises over the standing leg and settles as the foot lands; the hips turn with the step
    let stepBob = 0, stepYaw = 0;
    if (stepping && this.anim) { const sp = this.feet[stepping].step, u = clamp(sp.t / sp.T, 0, 1); stepBob = Sx.stepBob * Math.sin(Math.PI * u) - 0.5 * Sx.stepBob * Math.sin(Math.PI * clamp((u - 0.7) / 0.3, 0, 1)); const fz = vdot(vsub(this.feet[stepping].p, sp.from), v3(Math.sin(root.yaw), 0, Math.cos(root.yaw))); stepYaw = (stepping === 'L' ? -1 : 1) * Math.sign(fz) * Sx.stepYaw * Math.sin(Math.PI * u); }
    this.stepYaw = stepYaw;
    // after contact the weight drops onto the landing foot and the knees take it (more after an entry or long step)
    const Gt = P6.gait, sinceLand = this.time - (this.lastStepEnd ?? -9);
    const land = this.anim && sinceLand < Gt.landT ? -(this.landAmp ?? Gt.land) * Math.sin(Math.PI * sinceLand / Gt.landT) : 0;
    const fg = this.fg, fgU = fg ? clamp(fg.t / fg.T, 0, 1) : 0, fgW = Math.sin(Math.PI * fgU);
    const sink = fg && fg.kind === 'sink' ? -fg.a * fgW : 0;
    const pelvisPos = vadd(vadd(v3(root.p.x, (st.depth + tall - k.dp + bob + stepBob + land + sink) * hs + this.lift + this.gy + (f.mount ? f.mount.bob : 0), root.p.z), shift), vscale(fwdV, sh * hs));
    this.rigPelvis = pelvisPos;
    const twS = this.wh === 'L' ? -1 : 1;
    const hipOff = P6.guard.on ? P6.guard.hipOff : 0.25;
    // (v0.12 a creature's pelvis sits square on the animal body: the whole twist is in the back)
    const pelYaw = f.mount ? root.yaw : root.yaw + (this.stepYaw ?? 0) + twS * k.tw * 0.35 + (st.lead === 'R' ? hipOff : -hipOff * 0.9);
    const pelvisQ = qmul(qyaw(pelYaw), qaxis(Xa, (f.mount ? 0 : 0.1) + this.lean.z));
    const twU = f.mount ? clamp(twS * k.tw, -0.95, 0.95) : twS * k.tw * 0.65 - (st.lead === 'R' ? hipOff : -hipOff * 0.9);
    // the trunk leans along the travel while stepping (root-frame forward speed; a sidestep leans less)
    const vf = this.anim && stepping ? clamp(vdot(root.v, fwdV) / P6.walk.vMax, -1, 1) : 0;
    this.travelLean = (this.travelLean ?? 0) + (Gt.travelLean * vf - (this.travelLean ?? 0)) * Math.min(1, dt * 8);
    const lowerBack = qmul(qaxis(Y, twU * 0.5), qaxis(Xa, k.ln * 0.5 - (f.mount ? 0 : 0.1) + this.travelLean));
    const upperBack = qmul(qaxis(Y, twU * 0.5), qaxis(Xa, k.ln * 0.5));
    const opp = f.opponent;
    const look = opp ? vnorm(vsub(opp.body.parts.head.pos, f.body.parts.head.pos)) : qrot(R, Za);
    const feet = {}, knee = {};
    // feet: the rear heel rides up (weight on the ball of the rear foot, a straighter rear leg); a stepping foot peels
    // off heel first and lands heel first. Pitch turns about the toe so the toe stays on the ground.
    for (const s of ['L', 'R']) {
      const ft = this.feet[s], sp = ft.step;
      let pitch = ft.pitch || 0;
      if (this.anim) {
        const rear = s !== st.lead;
        if (sp) { const u = clamp(sp.t / sp.T, 0, 1); pitch += Sx.heelOff * Math.sin(Math.PI * clamp(u / 0.4, 0, 1)) * (u < 0.4 ? 1 : 0) - Sx.heelStrike * Math.sin(Math.PI * clamp((u - 0.65) / 0.35, 0, 1)); }
        else if (rear) pitch += Sx.rearHeel;
        if (!sp && fg && fg.kind === 'heel' && fg.s === s) pitch += fg.a * fgW;
      }
      let p = ft.p;
      if (pitch > 0) { const fw = v3(Math.sin(ft.yaw), 0, Math.cos(ft.yaw)), L = Sx.toe * hs; p = vadd(p, vadd(vscale(fw, L * (1 - Math.cos(pitch))), v3(0, L * Math.sin(pitch), 0))); }
      // a pivot on the ball of the foot: the heel swings, the toe stays
      let yaw = ft.yaw;
      if (!sp && fg && fg.kind === 'pivot' && fg.s === s) { const dy = fg.a * fgW, L = Sx.toe * hs, fw0 = v3(Math.sin(ft.yaw), 0, Math.cos(ft.yaw)); yaw = ft.yaw + dy; p = vadd(p, vscale(vsub(fw0, v3(Math.sin(yaw), 0, Math.cos(yaw))), L)); }
      feet[s] = { p, yaw, pitch, tilt: this.footTilt(p, sp) }; knee[s] = qrot(qyaw(yaw), Za);
    }
    // the weapon hand follows the keys (mirrored for the left hand); the other hand keeps its guard place, or hangs
    // if its arm is ruined; while switching hands the off hand reaches for the handle
    const wh = this.wh, oh = wh === 'R' ? 'L' : 'R', m = wh === 'L' ? mirX : (v) => v;
    const blade = vnorm(qrot(R, m(k.b)));
    const pole = vnorm(qrot(R, m(k.pole ? k.pole : arr(g.pole))));
    const hands = {
      [wh]: { p: this.toW(m(k.h), R), blade, pole },
      [oh]: { p: this.toW(m(k.l), R), dir: qrot(R, vnorm(m(v3(-0.2, 0.3, 1)))), pole: vnorm(qrot(R, m(v3(0.7, -1, -0.2)))) },
    };
    if (this.switching && f.weapon && !f.weapon.dropped) {
      const to = this.switching.to;
      hands[to] = { p: gripPoint(f.weapon), dir: qrot(f.weapon.bodies[0].q, Za), pole: vnorm(qrot(R, to === 'L' ? v3(0.7, -1, -0.2) : v3(-0.7, -1, -0.2))) };
    }
    if (oh === 'L' && this.hasShield()) hands.L = this.shieldHand(R, dt, k);
    // v0.9b a two-handed weapon: the off hand rides on the haft where the rig puts the weapon (and closes on it when there)
    const W2 = f.weapon && !f.weapon.dropped && f.weapon.def.two;
    if (W2 && wh === 'R' && !this.switching && !this.armRuined('L')) {
      // (a lance's front hand slides along the shaft: it stays near its own place, the haft runs through it)
      // (the hand goes to the real haft, which hangs and lags behind the pose: aiming at the pose's haft left it 20-30 cm off)
      const pw = f.weapon, ax = qrot(pw.bodies[0].q, Za);
      const lW = this.toW(arr(g.l), R);
      // (v0.9c a crossbow: the left hand holds the fore-stock where the POSE puts it and carries its weight; following
      // the real stock fed the stock's own droop back into the hand and the bow wandered 50-70 degrees off the aim)
      const xa = this.xbow && this.xbow.state === 'aim' && this.xbow.dir, p = xa ? vadd(gripPoint(pw), vscale(this.xbow.dir, W2.at)) : f.weapon.def.ranged ? vadd(hands.R.p, vscale(hands.R.blade, W2.at)) : gripPoint2(pw, W2.slide ? lW : null);
      // (smoothed: the haft trembles and the hand needn't chase every tremble; the hand turns freely on the haft, so its
      // direction is the comfortable off-hand one, not the haft's: pointing it along a greatsword's grip twisted the arm)
      this.l2 = this.l2 ? vlerp(this.l2, p, Math.min(1, dt / TWOHAND.smoothT)) : p;
      hands.L = { p: this.l2, dir: qrot(R, vnorm(v3(0.2, 0.3, 1))), pole: vnorm(qrot(R, v3(0.8, -1, W2.at > 0 ? -0.6 : 0))) };
    }
    if (this.armRuined(oh) && !(this.switching && this.switching.to === oh)) hands[oh] = { p: this.toW(v3(oh === 'L' ? 0.22 : -0.22, 0.88, 0.05), R), dir: qrot(R, v3(0, -0.2, 1)), pole: vnorm(qrot(R, v3(oh === 'L' ? 1 : -1, 0, -0.3))) };
    this.last = { blade, tw: k.tw, ln: k.ln - (st.lean ?? 0) * (mv ? 0.5 : 1), dp: k.dp };
    return { pelvisPos, pelvisQ, lowerBack, upperBack, look, feet, knee, hands };
  }
  // v0.15 a planted foot lies flat on the slope (a swinging one levels out in the air)
  footTilt(p, sp) {
    const T = this.f.world.terrain; if (!T) return null;
    const n = T.normal(p.x, p.z), a = Math.acos(clamp(n.y, -1, 1)); if (a < 0.02) return null;
    const k = sp ? 1 - Math.sin(Math.PI * clamp(sp.t / sp.T, 0, 1)) : 1;
    return qaxis(v3(n.z, 0, -n.x), a * k);
  }
  // the blow is re-aimed during the wind-up so the sweet spot meets the target (with a little lead)
  aim(mv) {
    const f = this.f, opp = mv.foe ?? f.opponent; if (!opp || !f.weapon) return;
    const tp = this.targetPoint(opp, mv.def.target);
    const lead = Math.max(0, mv.aimKey.t - mv.t);
    const T = vadd(tp, vscale(vflat(opp.body.parts.pelvis.vel), lead));
    const R = this.R();
    // where the root will be at the aimed key (entry step included)
    let adv = 0;
    if (mv.def.adv) { const [t0, t1, d] = mv.def.adv; adv = d * clamp((mv.aimKey.t - Math.max(t0, mv.t)) / (t1 - t0), 0, 1); }
    const fwd = v3(Math.sin(this.root.yaw), 0, Math.cos(this.root.yaw));
    const m = this.wh === 'L' ? mirX : (v) => v;
    const blade = vnorm(qrot(R, m(mv.aimKey.b)));
    const handW = vadd(this.toW(m(mv.aimKey.h), R), vscale(fwd, adv * this.hs));
    const want = vsub(T, vscale(blade, f.weapon.def.sweet));
    const off = m(qrot(qconj(R), vsub(want, handW)));
    off.x /= this.hs; off.y /= this.hs; off.z /= this.hs;
    const dh = opp.puppet ? (this.gy - (opp.puppet.gy ?? 0)) / this.hs : 0; // (v0.15 reaching down to a man below, up to one above)
    mv.aimOff = v3(clamp(off.x, -0.3, 0.3), clamp(off.y, -0.45 - 0.6 * this.lift / this.hs - 0.6 * Math.max(0, dh), 0.35 + 0.3 * Math.max(0, -dh)), clamp(off.z, -0.35, 0.3)); // (v0.12 a creature leans down to strike a man)
  }
  targetPoint(opp, name) {
    const [part] = TARGETS[name] || ['chest'];
    const P = opp.body.parts, me = this.f.body.parts.pelvis.pos;
    if (part === 'forearm') return P['forearm' + (opp.puppet.wh ?? 'R')].pos; // his weapon arm
    if (part === 'thigh' || part === 'shin') {
      const L = P[part + 'L'], Rr = P[part + 'R'];
      return vlen(vsub(L.pos, me)) < vlen(vsub(Rr.pos, me)) ? L.pos : Rr.pos;
    }
    return P[part].pos;
  }
  // a parry: put the middle of the blade across the line of the incoming weapon
  parryKeys(mv) {
    const f = this.f, opp = mv.foe ?? f.opponent, R = this.R();
    if (!opp || !opp.weapon || !f.weapon) return;
    const om = opp.puppet.move;
    if (P6.block.on && om && !om.parry && om.def.target && om.phase !== 'recover') {
      if (mv.pkFor === om.id) return; // read once per blow: the block is set, not chased
      mv.pkFor = om.id;
      const op = opp.puppet, oR = op.R(), om_ = op.wh === 'L' ? mirX : (v) => v;
      // where his blow is going (the part he aims at) and how his blade lies when it gets there
      const T = op.targetPoint(f, om.def.target);
      const ak = om.aimKey || om.keys.find((k) => k.t >= om.def.active[0]) || om.keys[1];
      const ob = vnorm(qrot(oR, om_(ak.b)));
      const hc = vsub(T, vscale(ob, opp.weapon.def.sweet)); // his hand at contact
      let out = vsub(hc, T); out = vlen(out) > 1e-3 ? vnorm(out) : vnorm(vsub(opp.body.parts.chest.pos, T));
      const P = vadd(T, vscale(out, P6.block.out));
      let bl = vcross(out, ob); if (vlen(bl) < 0.2) bl = vcross(out, Y);
      bl = vnorm(bl); if (bl.y < -0.2 || (Math.abs(bl.y) < 0.2 && vdot(bl, qrot(R, Xa)) < 0)) bl = vscale(bl, -1);
      bl = vnorm(vadd(bl, vscale(Y, 0.25)));
      let hand = vsub(P, vscale(bl, f.weapon.def.kind === 'mace' ? 0.3 : 0.38 * this.hs));
      // within arm's reach of the shoulder
      const sh = f.body.parts['upperArm' + this.wh] ? f.body.parts['upperArm' + this.wh].pos : f.body.parts.chest.pos;
      const dv = vsub(hand, sh), L = vlen(dv), mx = P6.block.reach * this.hs; if (L > mx) hand = vadd(sh, vscale(dv, mx / L));
      const m = this.wh === 'L' ? mirX : (v) => v;
      const key = { h: m(this.toL(hand, R)), b: m(vnorm(qrot(qconj(R), bl))), tw: 0, ln: 0.1, dp: 0.02 };
      const k0 = mv.keys[0];
      mv.keys = [k0, { ...key, t: PARRY.t }, { ...key, t: PARRY.hold }, mv.keys[mv.keys.length - 1]];
      mv.read = om.name;
      return;
    }
    const ow = opp.weapon;
    const sweet = vadd(ow.bodies[0].pos, vscale(qrot(ow.bodies[0].q, Za), ow.def.sweet));
    const chest = f.body.parts.chest.pos;
    let line = vsub(sweet, chest); const d = vlen(line); line = vnorm(line);
    const P = vadd(chest, vscale(line, clamp(d - 0.1, 0.35, 0.55)));
    const oAxis = qrot(ow.bodies[0].q, Za);
    let bl = vcross(line, oAxis); if (vlen(bl) < 0.2) bl = vcross(line, Y);
    bl = vnorm(bl); if (bl.y < -0.2 || (Math.abs(bl.y) < 0.2 && vdot(bl, qrot(R, Xa)) < 0)) bl = vscale(bl, -1);
    bl = vnorm(vadd(bl, vscale(Y, 0.3)));
    const hand = vsub(P, vscale(bl, f.weapon.def.kind === 'mace' ? 0.3 : 0.42 * this.hs));
    const key = { h: this.toL(hand, R), b: vnorm(qrot(qconj(R), bl)), tw: 0, ln: 0.1, dp: 0.02 };
    const k0 = mv.keys[0];
    mv.keys = [k0, { ...key, t: PARRY.t }, { ...key, t: PARRY.hold }, mv.keys[mv.keys.length - 1]];
  }
  // ---------------------------------------------------------------- muscles
  drive(pose, dt) {
    const f = this.f; this.rig.dtK = dt * 240; const rig = this.rig.solve(pose);
    const Q = rig.Q;
    const useArm = { L: this.limbUse('armL'), R: this.limbUse('armR') }, ruined = { L: this.armRuined('L'), R: this.armRuined('R') };
    const w = {};
    if (this.lastQ) for (const k in Q) w[k] = angVel(Q[k], this.lastQ[k], dt);
    this.lastQ = { ...Q };
    for (const [n, j] of Object.entries(f.body.joints)) {
      const reg = REGION(n);
      j.tau = null;
      // a joint in a cut-off piece is slack
      if (f.lost && (f.lost.has(j.a.userData.part) || f.lost.has(j.b.userData.part))) { j.target = null; j.wFF = null; j.motorScale = 0; j.strengthScale = 0; continue; }
      j.target = jointTarget(Q, j);
      // a target past the joint's limits only makes the muscle push on the stop: keep it just inside
      if (j.limits && P6.clampTargets) {
        const r = qtoRotVec(j.target); let out = false;
        for (const ax of ['x', 'y', 'z']) { const L = j.limits[ax]; if (!L) continue; const m = 0.03; const c = clamp(r[ax], L[0] + m, L[1] - m); if (c !== r[ax]) { r[ax] = c; out = true; } }
        if (out) j.target = qfromRotVec(r);
      }
      const a = j.a.userData.part, b = j.b.userData.part;
      // (legs: only the swinging leg gets its rig velocity fed forward; on a planted leg it fed back through the root)
      const ffK = reg === 'legs' ? (this.feet[n.slice(-1)] && this.feet[n.slice(-1)].step ? P6.ffSwing : 0) : P6.ff[reg];
      j.wFF = w[b] && ffK ? clampLen(vscale(vsub(w[b], w[a]), ffK), P6.ffMax) : null;
      const Wd = P6.wound, armSide = reg === 'armR' ? 'R' : reg === 'armL' ? 'L' : null;
      const use = armSide ? useArm[armSide] : 1, hang = armSide && ruined[armSide] && !(this.switching && this.switching.to === armSide) && armSide !== this.wh;
      j.kp = P6.kp[reg] * (Wd.kpMin + (1 - Wd.kpMin) * use);
      if (j.wFF && armSide) j.wFF = vscale(j.wFF, use);
      j.motorScale = (hang ? Wd.hangTone : this.tone[reg]) * (1 - this.dip[reg]) * (armSide === this.wh ? (f.bindScale ?? 1) : 1) * (Wd.motorMin + (1 - Wd.motorMin) * use);
      j.strengthScale = (j.injuryScale ?? 1) * (f.fatigueScale ?? 1);
      // v0.9b the off hand on a two-handed haft follows the weapon (the weapon arm leads): a stiff second arm fought
      // the first through the haft and shook both
      if (armSide === 'L' && f.weapon && f.weapon.grip2) j.motorScale *= f.weapon.def.ranged ? XB.offTone : TWOHAND.offTone;
    }
  }
  // ---------------------------------------------------------------- the balance assist
  assist(dt, bal, opts = {}) {
    const A = P6.assist; if (!A.on) return;
    const f = this.f, P = f.body.parts, pel = P.pelvis, M = this.mass, hs = this.hs;
    const tgt = this.rigPelvis;
    const eH = vflat(vsub(tgt, pel.pos)), vH = vsub(vflat(this.root.v), vflat(pel.vel));
    let Fh = clampLen(vscale(vadd(vscale(eH, A.kp), vscale(vH, A.kd)), M), A.Fh * M * G * bal);
    const Fv = clamp(M * (A.kpy * (tgt.y - pel.pos.y) - A.kdy * pel.vel.y), -0.1 * M * G, (opts.Fv ?? A.Fv) * M * G * Math.max(bal, opts.minBal ?? 0));
    // pushed through whatever of this fighter is on the ground (the feet when standing): internal, like the legs
    const sup = opts.anyPart ? this.groundParts : new Map([[P.footL, this.feet.L.load], [P.footR, this.feet.R.load]]);
    let tot = 0; for (const v of sup.values()) tot += v;
    const sf = clamp(tot / (M * G * 0.3), 0, 1);
    const F = vscale(vadd(Fh, v3(0, Fv, 0)), sf);
    if (sf > 0) {
      pel.addForceAt(F, pel.pos);
      for (const [b, v] of sup) if (v > 0) b.addForceAt(vscale(F, -v / tot), b.pos);
    }
    // the hidden part: a torque holding the pelvis to the rig's heading and uprightness
    const qd = this.rig.Q.pelvis;
    const e = qtoRotVec(qmul(qd, qconj(pel.q)));
    const wd = this.lastW ? this.lastW : v3();
    const T = clampLen(vsub(vscale(e, A.kT), vscale(vsub(pel.angVel, wd), A.dT)), A.T * (opts.Tscale ?? bal));
    pel.torque = vadd(pel.torque, T);
    const Tc = opts.chest ?? A.Tc;
    if (Tc) {
      const ch = P.chest, ec = qtoRotVec(qmul(this.rig.Q.chest, qconj(ch.q)));
      ch.torque = vadd(ch.torque, clampLen(vsub(vscale(ec, A.kT * 0.5), vscale(ch.angVel, A.dT * 0.5)), Tc * bal));
    }
    this.aF = vlen(F); this.aT = vlen(T);
  }
  // the physical trunk knocked far over its pelvis drains the meter (a strong push on the chest topples)
  trunkCheck(dt) {
    const P = this.f.body.parts, S = P6.stab;
    const tilt = Math.acos(clamp(qrot(P.chest.q, Y).y, -1, 1)), want = Math.acos(clamp(qrot(this.rig.Q.chest, Y).y, -1, 1));
    const over = tilt - want - S.tilt0;
    if (over > 0) this.drain(over * S.tiltK * dt, 'tilt', vsub(P.chest.pos, P.pelvis.pos));
  }
  checkFall(dt) {
    const P = this.f.body.parts, Fl = P6.fall;
    const tilt = Math.acos(clamp(qrot(P.pelvis.q, Y).y, -1, 1)), ct = Math.acos(clamp(qrot(P.chest.q, Y).y, -1, 1));
    const grounded = this.feet.L.load + this.feet.R.load > 50;
    this.air = grounded ? 0 : this.air + dt;
    const py = P.pelvis.pos.y - this.gh(P.pelvis.pos);
    if (tilt > Fl.tilt || ct > Fl.chestTilt || py < Fl.lowH * this.hs || this.air > Fl.air) this.fall(tilt > Fl.tilt || ct > Fl.chestTilt ? 'tipped' : py < Fl.lowH * this.hs ? 'low' : 'air');
  }
  // ---------------------------------------------------------------- down: ragdoll, then get up
  updateDown(dt) {
    const f = this.f, P = f.body.parts;
    if (this.shieldN) { this.shieldN = null; this.driveShield(); }
    this.downT += dt;
    const gu = this.getUp;
    if (!gu) {
      for (const [n, j] of Object.entries(f.body.joints)) {
        j.tau = null; j.wFF = null; j.target = j.relRot(); j.kp = 10;
        j.motorScale = P6.rag.tone; j.strengthScale = (j.injuryScale ?? 1);
      }
      this.aF = 0; this.aT = 0;
      const v = vlen(P.pelvis.vel);
      if (this.downT > P6.rag.minT && v < P6.rag.settleV && !f.out && !(f.cannotStand && f.cannotStand())) this.startGetUp();
      this.measure(dt);
      return;
    }
    // the get-up: a sequence of key poses (roll to the front, hands and knees, one knee, stand) that the muscles
    // follow, with the assist pushing through whatever touches the ground (hands, knees, feet)
    gu.t += dt;
    const ph = gu.phases[gu.i], u = clamp(gu.t / ph.T, 0, 1), s = smooth(u);
    const K = P6.getUp, st = this.stance(), hs = this.hs, pel = P.pelvis;
    if (ph.turn && f.opponent) { const d = vsub(f.opponent.body.parts.pelvis.pos, pel.pos); this.wantYaw = Math.atan2(d.x, d.z); this.root.yaw = wrapAngle(this.root.yaw + clamp(wrapAngle(this.wantYaw - this.root.yaw), -1.5 * dt, 1.5 * dt)); }
    const h = this.root.yaw, R = qyaw(h), fwd = v3(Math.sin(h), 0, Math.cos(h)), left = v3(Math.cos(h), 0, -Math.sin(h));
    const pose = this.getUpPose(ph.name, R, fwd, left, st);
    // feet that have to move get there first, as steps from where they were when the phase began; the pelvis
    // rises once they are under it (kneel, rise)
    if (!gu.feet0) gu.feet0 = { L: this.physPlant('L'), R: this.physPlant('R') };
    const stepU = smooth(u / 0.55);
    for (const sd of ['L', 'R']) {
      const ft = pose.rig.feet[sd], f0 = gu.feet0[sd], d = vlen(vsub(ft.p, f0.p));
      if (d < 0.08 || ph.name === 'side' || ph.name === 'prone') continue;
      const p = vlerp(f0.p, ft.p, stepU); p.y = f0.p.y + (ft.p.y - f0.p.y) * stepU + Math.sin(Math.PI * clamp(u / 0.55, 0, 1)) * Math.min(0.12, 0.3 * d) * hs;
      pose.rig.feet[sd] = { ...ft, p };
    }
    const sP = ph.name === 'kneel' || ph.name === 'rise' ? smooth((u - 0.35) / 0.65) : s;
    this.gy = this.gh(this.root.p); // (v0.15 heights from the ground under him)
    const tgtH = pose.h * hs + this.gy;
    this.rigPelvis = v3(this.root.p.x, gu.h0 + (tgtH - gu.h0) * sP, this.root.p.z);
    pose.rig.pelvisPos = this.rigPelvis;
    pose.rig.pelvisQ = qslerpS(gu.q0, pose.q, ph.name === 'rise' ? sP : s);
    this.root.v = v3();
    const ramp = clamp((gu.tAll + gu.t) / 0.6, 0.3, 1);
    for (const k in this.tone) this.tone[k] = 0.5 + 0.5 * ramp;
    this.drive(pose.rig, dt);
    this.assist(dt, ramp, { anyPart: true, Fv: P6.assist.getUpFv, minBal: ramp, Tscale: ramp * K.T, chest: K.Tc });
    this.measure(dt);
    // the rise waits (up to riseWait s) for the pelvis to come up before handing over to the stance
    const pTilt = Math.acos(clamp(qrot(pel.q, Y).y, -1, 1));
    const waitRise = ph.name === 'rise' && (pel.pos.y - this.gy < K.standH * hs || pTilt > K.okTilt) && gu.t < ph.T + K.riseWait;
    if (u >= 1 && !waitRise) {
      gu.tAll += gu.t; gu.t = 0; gu.i++;
      gu.h0 = this.rigPelvis.y; gu.q0 = pose.q; gu.feet0 = null;
      if (gu.i >= gu.phases.length) this.endGetUp();
    }
  }
  getUpPose(name, R, fwd, left, st) {
    const hs = this.hs, g = this.guard(), L = (x, y, z) => this.toW(v3(x, y, z), R);
    const lie = (front) => { const Yb = fwd, Zb = front; return qfromBasis(vcross(Yb, Zb), Yb, Zb); };
    const footAt = (x, z, pitch) => { const p = L(x, 0, z); return { p: v3(p.x, this.gh(p), p.z), yaw: this.root.yaw, pitch }; };
    const kneeF = { L: vnorm(vadd(fwd, v3(0, -0.6, 0))), R: vnorm(vadd(fwd, v3(0, -0.6, 0))) };
    const onG = (p) => (this.f.world.terrain ? v3(p.x, this.gh(p) + 0.06 * hs, p.z) : p); // (v0.15 the palms on the ground where they are)
    const handsDown = (z) => ({ R: { p: onG(L(-0.18, 0.06, z)), blade: vnorm(vadd(fwd, vscale(left, -0.6))), pole: vnorm(v3(0, 1, 0)) }, L: { p: onG(L(0.18, 0.06, z)), dir: fwd, pole: v3(0, 1, 0) } });
    const guardHands = { R: { p: L(...g.h), blade: vnorm(qrot(R, arr(g.b))), pole: vnorm(qrot(R, arr(g.pole))) }, L: { p: L(0.18, 1.0, 0.25), dir: fwd, pole: vnorm(qrot(R, v3(0.7, -1, -0.2))) } };
    const base = { lowerBack: qident(), upperBack: qident(), look: vnorm(vadd(fwd, v3(0, -0.4, 0))) };
    if (name === 'side') return { h: 0.14, q: lie(left), rig: { ...base, feet: { L: footAt(0.1, -0.85, 0.3), R: footAt(-0.1, -0.85, 0.3) }, knee: { L: fwd, R: fwd }, hands: handsDown(0.1) } };
    if (name === 'prone') return { h: 0.14, q: lie(v3(0, -1, 0)), rig: { ...base, feet: { L: footAt(0.1, -0.85, 1.2), R: footAt(-0.1, -0.85, 1.2) }, knee: { L: v3(0, -1, 0), R: v3(0, -1, 0) }, hands: handsDown(0.25) } };
    if (name === 'knees') return { h: 0.42, q: qmul(qyaw(this.root.yaw), qaxis(Xa, 1.2)), rig: { ...base, lowerBack: qaxis(Xa, 0.1), feet: { L: footAt(0.12, -0.42, 1.3), R: footAt(-0.12, -0.42, 1.3) }, knee: kneeF, hands: handsDown(0.42) } };
    const lead = st.lead, lx = lead === 'L' ? 0.12 : -0.12;
    if (name === 'kneel') {
      const feet = { [lead]: footAt(lx, 0.3, 0), [lead === 'L' ? 'R' : 'L']: footAt(-lx, -0.4, 1.0) };
      return { h: P6.getUp.kneelH, q: qmul(qyaw(this.root.yaw), qaxis(Xa, 0.25)), rig: { ...base, upperBack: qaxis(Xa, 0.1), look: fwd, feet, knee: { [lead]: fwd, [lead === 'L' ? 'R' : 'L']: kneeF.L }, hands: guardHands } };
    }
    // rise: into the stance
    const feet = {};
    for (const sd of ['L', 'R']) { const o = this.footOffset(sd, st); feet[sd] = footAt(o.p.x, sd === lead ? 0.3 : -0.25, 0); feet[sd].yaw = this.root.yaw + o.yaw; }
    return { h: st.depth, q: qmul(qyaw(this.root.yaw + (lead === 'R' ? 0.25 : -0.2)), qaxis(Xa, 0.1)), rig: { ...base, look: fwd, feet, knee: { L: qrot(qyaw(feet.L.yaw), Za), R: qrot(qyaw(feet.R.yaw), Za) }, hands: guardHands } };
  }
  startGetUp() {
    const f = this.f, P = f.body.parts, pel = P.pelvis;
    const up = qrot(P.chest.q, Za).y; // the chest's front: up = lying on the back
    const spine = vflat(vsub(P.head.pos, pel.pos));
    this.root.p = vflat(pel.pos);
    this.root.yaw = Math.atan2(spine.x, spine.z);
    const K = P6.getUp;
    const phases = [];
    if (up > 0.3) phases.push({ name: 'side', T: K.sideT }, { name: 'prone', T: K.proneT });
    else if (up > -0.5) phases.push({ name: 'prone', T: K.proneT });
    phases.push({ name: 'knees', T: K.kneesT }, { name: 'kneel', T: K.kneelT, turn: K.kneelTurn }, { name: 'rise', T: K.riseT, turn: true });
    this.getUp = { t: 0, tAll: 0, i: 0, phases, h0: pel.pos.y, q0: pel.q };
    this.lastQ = null;
    f.events.push({ t: f.world.time, type: 'getupStart', who: f.name, hidden: true });
  }
  endGetUp() {
    const f = this.f, P = f.body.parts, pel = P.pelvis, hs = this.hs, K = P6.getUp;
    for (const k in this.tone) this.tone[k] = 1;
    const tilt = Math.acos(clamp(qrot(pel.q, Y).y, -1, 1));
    if (tilt < K.okTilt && pel.pos.y - this.gh(pel.pos) > K.okH * hs) {
      f.down = false; this.state = 'stand'; this.getUp = null; this.poise = 0.6; this.settle = K.settle; this.stab = Math.max(this.stab, 0.6); this.stabT = 0; this.pushV = v3();
      for (const s of ['L', 'R']) { const pp = this.physPlant(s); this.feet[s].p = pp.p; this.feet[s].yaw = pp.yaw; this.feet[s].pitch = 0; this.feet[s].step = null; }
      this.root.p = vflat(pel.pos); this.gy = this.gh(this.root.p);
      f.events.push({ t: f.world.time, type: 'getup', who: f.name, text: `${f.name} gets back up.`, cls: 'good' });
    } else { // failed: lie back and try again
      f.events.push({ t: f.world.time, type: 'getupFail', who: f.name, hidden: true, tilt, h: pel.pos.y });
      this.getUp = null; this.downT = 0; this.failedGetUps = (this.failedGetUps ?? 0) + 1;
    }
  }
  // ---------------------------------------------------------------- numbers for the review tools
  measure(dt) {
    const m = this.m, f = this.f, P = f.body.parts, Q = this.rig.Q;
    if (!Q.pelvis || this.state === 'down' && !this.getUp) return;
    m.n++;
    const sums = { legs: [0, 0], trunk: [0, 0], armR: [0, 0], armL: [0, 0] };
    for (const [k, b] of Object.entries(P)) {
      if ((f.lost && f.lost.has(k)) || b.mount || b.hidden || !Q[k]) continue;
      const reg = /thigh|shin|foot/.test(k) ? 'legs' : /pelvis|abdomen|chest|head/.test(k) ? 'trunk' : /R$/.test(k) ? 'armR' : 'armL';
      sums[reg][0] += vlen(qtoRotVec(qmul(Q[k], qconj(b.q)))); sums[reg][1]++;
    }
    for (const k in sums) m.err[k] += sums[k][0] / sums[k][1];
    m.aF += this.aF ?? 0; m.aT += this.aT ?? 0; m.aFmax = Math.max(m.aFmax, this.aF ?? 0); m.aTmax = Math.max(m.aTmax, this.aT ?? 0);
    if (this.state === 'stand' && !this.move) {
      m.standN++;
      m.width += vlen(vflat(vsub(P.footL.pos, P.footR.pos)));
      m.tilt += Math.acos(clamp(qrot(P.chest.q, Y).y, -1, 1));
    }
    this.debug = { cp: P.pelvis.pos, support: this.rigPelvis, pelvisDes: this.rigPelvis };
  }
}
