// v0.6 brain: picks moves from what it sees, like a Dark Souls enemy with a fencer's habits.
//  - keeps just outside the opponent's reach, then enters with a blow (the entry step is part of the move);
//  - reads the opponent's wind-up after a reaction time: parries, gives ground, or trades if it can land first;
//  - punishes a recovery; backs off after its own blow now and then; circles a little;
//  - attacks a fallen opponent with a downward blow;
//  - stamina gates everything (low stamina: hang back, no parries).
import { MOVES } from './moves.js';
import { v3, vsub, vlen, vflat, vnorm, vscale, vadd, vdot, clamp, qrot } from '../math.js';

// the opponent's weapon point (end of the last weapon body)
export function weaponTip(w) { const b = w.bodies[w.bodies.length - 1], s = b.shape; return vadd(b.pos, vscale(qrot(b.q, s.axis ?? v3(0, 0, 1)), s.hl ?? 0)); }

export const B6 = {
  think: 0.1, react: [0.16, 0.3], parryP: 0.55, backP: 0.25, punishP: 0.85, attackRate: 0.7, retreatP: 0.45,
  margin: 0.15, minD: 0.75, pointGap: 0.35, entry: 0.25, entryV: 0.9, pointAvoid: 0.3, cool: [0.9, 2.0], walkV: 0.9, circleV: 0.25, lowStam: 0.25, downD: 0.95,
};
if (typeof process !== 'undefined' && process.env && process.env.B6) Object.assign(B6, JSON.parse(process.env.B6));

export class Brain6 {
  constructor(f, rng) {
    this.f = f; this.rng = rng; this.t = rng.range(0, B6.think); this.seen = new Map(); this.retreat = 0; this.circle = rng.range(-1, 1);
    this.cool = rng.range(0.5, 1.5); this.attacks = 0;
  }
  moveSet() { return MOVES[this.f.weapon ? this.f.weapon.kind : 'none'] || {}; }
  think(dt) {
    const f = this.f, pp = f.puppet, opp = f.opponent;
    this.cool -= dt; this.retreat -= dt;
    this.t -= dt; if (this.t > 0) return; this.t = B6.think;
    if (!opp || f.down || f.out) { pp.wantV = v3(); return; }
    const me = vflat(f.body.parts.pelvis.pos), them = vflat(opp.body.parts.pelvis.pos);
    const toward = vsub(them, me), d = vlen(toward), dir = vnorm(toward);
    pp.wantYaw = Math.atan2(dir.x, dir.z);
    const side = v3(dir.z, 0, -dir.x);
    if (opp.out) { pp.wantV = v3(); return; }
    // disarmed: keep out of his reach and circle (no pick-up yet)
    if (!f.weapon || f.weapon.dropped) {
      const oR = Math.max(...Object.values(MOVES[opp.weapon ? opp.weapon.kind : 'none'] || { x: { reach: 0.8 } }).map((m) => m.reach + (m.adv ? m.adv[2] : 0)));
      const keep = oR + 0.6;
      pp.wantV = vadd(d < keep ? vscale(dir, -B6.walkV) : v3(), vscale(side, this.circle * B6.circleV * 2));
      return;
    }
    const set = this.moveSet(), om = opp.puppet.move, mm = pp.move;
    // my entry: keep walking in through the wind-up of a blow started from outside his point
    if (mm && !mm.parry && this.entering === mm.id && mm.phase !== 'recover') { pp.wantV = d > mm.def.reach + (mm.def.adv ? mm.def.adv[2] : 0) - 0.05 ? vscale(dir, B6.entryV) : v3(); return; }
    // how far his point sticks out toward me (it sits in front of his body at face height in most guards)
    const tip = opp.weapon && !opp.weapon.dropped && !opp.down ? weaponTip(opp.weapon) : null;
    const pointFwd = tip ? vdot(vflat(vsub(tip, opp.body.parts.pelvis.pos)), vscale(dir, -1)) : 0;
    const pointD = tip ? vlen(vsub(tip, f.body.parts.head.pos)) : 9;
    const myReach = Math.max(...Object.values(set).filter((m) => !m.down).map((m) => m.reach + (m.adv ? m.adv[2] : 0)));
    const oppSet = MOVES[opp.weapon ? opp.weapon.kind : 'none'] || {};
    const oppReach = Math.max(...Object.values(oppSet).filter((m) => !m.down).map((m) => m.reach + (m.adv ? m.adv[2] : 0)));
    // the opponent is down: walk up and strike down at him
    if (opp.down) {
      const want = B6.downD;
      pp.wantV = d > want + 0.1 ? vscale(dir, B6.walkV * 0.8) : d < want - 0.15 ? vscale(dir, -0.4) : v3();
      if (d < want + 0.2 && pp.canAct() && this.cool <= 0 && set.down) { if (pp.startMove('down')) { this.cool = 0.6; this.attacks++; } }
      return;
    }
    // reading his wind-up (once per move, after a reaction time)
    if (om && !om.parry && om.phase !== 'recover' && d < om.def.reach + (om.def.adv ? om.def.adv[2] : 0) + 0.3) {
      let s = this.seen.get(om.id);
      if (!s) { s = { at: om.t + this.rng.range(B6.react[0], B6.react[1]), done: false }; this.seen.set(om.id, s); }
      if (!s.done && om.t >= s.at) {
        s.done = true;
        const r = this.rng();
        const stam = pp.stamina > B6.lowStam;
        if (stam && r < B6.parryP && pp.canAct()) { pp.startParry(); return; }
        if (r < B6.parryP + B6.backP) { this.retreat = 0.5; }
      }
    }
    // after my own blow, or out of breath: give ground
    if (this.retreat > 0 || (pp.stamina < B6.lowStam && d < oppReach + 0.2)) {
      pp.wantV = vadd(vscale(dir, -B6.walkV * 0.8), vscale(side, this.circle * B6.circleV));
      return;
    }
    // punish a recovery, or attack at my rate when in range
    const inRange = (m) => d <= m.reach + (m.adv ? m.adv[2] : 0) + 0.05;
    const punish = om && om.phase === 'recover' && !om.parry && this.rng() < B6.punishP;
    // a shorter weapon holds outside his point and enters with the blow (walking in through the wind-up)
    const safeD = pointFwd + B6.pointGap;
    const entryOK = (m) => d <= m.reach + (m.adv ? m.adv[2] : 0) + B6.entry;
    let choices = Object.entries(set).filter(([, m]) => !m.down && inRange(m) && pp.stamina > m.cost * 0.7);
    let entering = false;
    if (!choices.length && d > safeD - 0.1) { choices = Object.entries(set).filter(([, m]) => !m.down && entryOK(m) && pp.stamina > m.cost * 0.7); entering = choices.length > 0; }
    if (choices.length && pp.canAct() && this.cool <= 0 && (punish || this.rng() < B6.attackRate * B6.think * (0.4 + 0.6 * pp.limbUse('arm' + pp.wh)))) {
      const [name] = choices[Math.floor(this.rng() * choices.length)];
      if (pp.startMove(name)) {
        this.attacks++; this.entering = entering ? pp.move.id : null; this.cool = this.rng.range(B6.cool[0], B6.cool[1]);
        if (this.rng() < B6.retreatP) this.pendingRetreat = true;
        return;
      }
    }
    if (this.pendingRetreat && !pp.move) { this.pendingRetreat = false; this.retreat = this.rng.range(0.3, 0.7); }
    // footwork: hold just outside his reach (inside mine if I'm longer), circle a little
    let hold = Math.max(B6.minD, Math.min(myReach - 0.05, oppReach + B6.margin));
    if (tip && pointFwd > 0.3) hold = Math.max(hold, safeD);
    if (this.rng() < 0.05) this.circle = this.rng.range(-1, 1);
    let v = v3();
    if (d > hold + 0.08) v = vscale(dir, clamp((d - hold) * 2, 0.2, 1) * B6.walkV);
    else if (d < hold - 0.12) v = vscale(dir, -0.5);
    // never walk face-first onto his point: drop the forward part of the walk and give ground
    if (pointD < B6.pointAvoid + 0.1) { const fw = vdot(v, dir); if (fw > 0) v = vsub(v, vscale(dir, fw)); if (pointD < B6.pointAvoid) v = vadd(v, vscale(dir, -0.45)); }
    pp.wantV = vadd(v, vscale(side, this.circle * B6.circleV));
  }
}
