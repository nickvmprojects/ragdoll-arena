// v0.6 brain: picks moves from what it sees, like a Dark Souls enemy with a fencer's habits.
//  - keeps just outside the opponent's reach, then enters with a blow (the entry step is part of the move);
//  - reads the opponent's wind-up after a reaction time: parries, gives ground, or trades if it can land first;
//  - punishes a recovery; backs off after its own blow now and then; circles a little;
//  - attacks a fallen opponent with a downward blow;
//  - stamina gates everything (low stamina: hang back, no parries).
import { MOVES, TARGETS } from './moves.js';
import { ARMOR_SETS } from '../anatomy.js';
import { v3, vsub, vlen, vflat, vnorm, vscale, vadd, vdot, clamp, qrot } from '../math.js';

// the opponent's weapon point (end of the last weapon body)
export function weaponTip(w) { const b = w.bodies[w.bodies.length - 1], s = b.shape; return vadd(b.pos, vscale(qrot(b.q, s.axis ?? v3(0, 0, 1)), s.hl ?? 0)); }

// v0.7c: an edge or point aims where his armour isn't (plate stops a sword; reference: armoured fencing goes for the
// gaps). Weight of a blow at a part covered by plate; blunt weapons don't care.
export function hardFor(opp, part, kind) {
  if (kind === 'mace' || !opp || !opp.armor) return 1;
  const set = ARMOR_SETS[opp.armor] || [];
  return set.some((l) => l.mat === 'plate' && l.covers.some((c) => c === part || c === part + 'L' || c === part + 'R')) ? B6.plateW : 1;
}
export const B6 = {
  plateW: 0.15,
  think: 0.1, react: [0.16, 0.3], parryP: 0.55, backP: 0.25, punishP: 0.85, attackRate: 0.7, retreatP: 0.45,
  // v0.7c reaction loop (Nick: block, sidestep and counter; feet move faster than weapons): a blow read in time is
  // parried, voided with a sidestep off its line, or given ground; a parry that met his blade, or a void that made him
  // miss, is answered at once. Circling comes in quick lateral steps (reference §16: 0.1-0.2 H every 0.4-0.5 s).
  sideP: 0.3, voidT: 0.4, voidBack: 0.35, riposteP: 0.8, circleBurst: [0.4, 0.55], circleOn: 0.22, circleBurstV: 0.75,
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
        if (r < B6.parryP + B6.sideP && !mm) {
          // void: step off the line of his blow, to his outside (away from his weapon hand) unless a wall of his
          // horizontal swing comes from there
          const oh = opp.puppet.wh === 'L' ? -1 : 1, horiz = om.name === 'hook' || om.name === 'cutHigh' || om.name === 'cutLow';
          this.voidDir = (horiz ? -oh : oh) * (this.rng() < 0.8 ? 1 : -1); this.voidT = B6.voidT; this.voidVs = om.id;
          pp.dodge = B6.voidT; this.dodges = (this.dodges ?? 0) + 1;
        } else if (r < B6.parryP + B6.sideP + B6.backP) { this.retreat = 0.5; }
      }
    }
    // stepping off the line (side, a little back), and answering a miss or a met parry at once
    if (this.voidT > 0) { this.voidT -= B6.think; pp.wantV = vadd(vscale(side, this.voidDir * 1.4), vscale(dir, -B6.voidBack)); pp.dodge = Math.max(pp.dodge ?? 0, 0.1); return; }
    if (pp.ripostable() || (om && om.id === this.voidVs && om.phase === 'recover' && pp.canAct())) {
      this.voidVs = null;
      if (this.rng() < B6.riposteP) {
        const opts = Object.entries(set).filter(([, m]) => !m.down && d <= m.reach + (m.adv ? m.adv[2] : 0) + 0.15);
        if (opts.length) {
          const kind = f.weapon ? f.weapon.kind : 'none', sc = ([, m]) => m.active[0] / hardFor(opp, (TARGETS[m.target] || ['chest'])[0], kind) ** 0.3;
          opts.sort((a, b) => sc(a) - sc(b)); // the quickest blow that reaches (and isn't wasted on plate)
          const name = opts[0][0]; if (pp.ripostable()) pp.move = null;
          if (pp.startMove(name)) { pp.move.riposte = true; this.attacks++; this.ripostes = (this.ripostes ?? 0) + 1; this.cool = this.rng.range(B6.cool[0], B6.cool[1]); this.entering = d > opts[0][1].reach ? pp.move.id : null; return; }
        }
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
      const kind = f.weapon ? f.weapon.kind : 'none', wts = choices.map(([, m]) => hardFor(opp, (TARGETS[m.target] || ['chest'])[0], kind));
      let r = this.rng() * wts.reduce((a, b) => a + b, 0), ci = 0; while (ci < wts.length - 1 && r > wts[ci]) { r -= wts[ci]; ci++; }
      const [name] = choices[ci];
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
    // circling in bursts: a quick lateral step, a pause (someone's feet are always moving)
    this.burst = (this.burst ?? 0) - B6.think;
    if (this.burst <= 0) this.burst = this.rng.range(B6.circleBurst[0], B6.circleBurst[1]);
    const burstOn = this.burst < B6.circleOn;
    let v = v3();
    if (d > hold + 0.08) v = vscale(dir, clamp((d - hold) * 2, 0.2, 1) * B6.walkV);
    else if (d < hold - 0.12) v = vscale(dir, -0.5);
    // never walk face-first onto his point: drop the forward part of the walk and give ground
    if (pointD < B6.pointAvoid + 0.1) { const fw = vdot(v, dir); if (fw > 0) v = vsub(v, vscale(dir, fw)); if (pointD < B6.pointAvoid) v = vadd(v, vscale(dir, -0.45)); }
    pp.wantV = vadd(v, vscale(side, burstOn ? Math.sign(this.circle || 1) * B6.circleBurstV : this.circle * B6.circleV * 0.4));
    if (burstOn) pp.dodge = Math.max(pp.dodge ?? 0, 0.1);
  }
}
