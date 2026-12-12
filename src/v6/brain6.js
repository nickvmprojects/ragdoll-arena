// v0.6 brain: picks moves from what it sees, like a Dark Souls enemy with a fencer's habits.
//  - keeps just outside the opponent's reach, then enters with a blow (the entry step is part of the move);
//  - reads the opponent's wind-up after a reaction time: parries, gives ground, or trades if it can land first;
//  - punishes a recovery; backs off after its own blow now and then; circles a little;
//  - attacks a fallen opponent with a downward blow;
//  - stamina gates everything (low stamina: hang back, no parries).
import { MOVES, TARGETS, movesFor } from './moves.js';
import { XB } from './ranged.js';
import { steerAround, canSee, shotClear, lobClear } from './obstacles.js';
import { terrainSteer, TER } from './terrain.js';
import { ARMOR_SETS } from '../anatomy.js';
import { v3, vsub, vlen, vflat, vnorm, vscale, vadd, vdot, clamp, qrot } from '../math.js';

// the opponent's weapon point (end of the last weapon body)
export function weaponTip(w) { const b = w.bodies[w.def.tip ?? w.bodies.length - 1], s = b.shape; return vadd(b.pos, vscale(qrot(b.q, s.axis ?? v3(0, 0, 1)), s.hl ?? 0)); }

// v0.7c: an edge or point aims where his armour isn't (plate stops a sword; reference: armoured fencing goes for the
// gaps). Weight of a blow at a part covered by plate; blunt weapons don't care.
export function hardFor(opp, part, kind) {
  if (kind === 'mace' || !opp || !opp.armor) return 1;
  const set = ARMOR_SETS[opp.armor] || [];
  return set.some((l) => l.mat === 'plate' && l.covers.some((c) => c === part || c === part + 'L' || c === part + 'R')) ? B6.plateW : 1;
}
// v0.9a: a part behind his shield is worth less (the blow lands on the board); a standing man only
export function coverFor(opp, t) {
  const s = opp && opp.shield; if (!s || s.dropped || opp.down) return 1;
  const k = t === 'belly' ? 'abdomen' : t; return s.def.cover[k] ?? 1;
}
// v0.12 creatures (and anyone much taller or shorter): a target far above or below my chest is hard to reach (a man
// at a centaur's belly and forelegs, a centaur at a man's head)
export const HEIGHT = { up: 0.35, down: 0.9, fall: 0.3, min: 0.05 };
export function heightFor(me, opp, t) {
  if (!me || !opp || !(me.mount || opp.mount)) return 1;
  const [part] = TARGETS[t] || ['chest'], P = opp.body.parts, b = P[part] || P[part + 'L'] || P.chest;
  const dy = b.pos.y - me.body.parts.chest.pos.y, over = dy > HEIGHT.up ? dy - HEIGHT.up : dy < -HEIGHT.down ? -HEIGHT.down - dy : 0;
  return Math.max(HEIGHT.min, Math.exp(-((over / HEIGHT.fall) ** 2)));
}
// a creature's body is long: distance to it is to the nearest point of its body line (pelvis to rear), flat
export function bodyPoint(o, from) {
  const p = vflat(o.body.parts.pelvis.pos);
  if (!o.mount || o.down) return p;
  const fp = o.mount.footprint(), ab = vsub(fp.b, fp.a), L2 = vdot(ab, ab);
  const t = L2 > 1e-9 ? clamp(vdot(vsub(from, fp.a), ab) / L2, 0, 1) : 0;
  return vadd(fp.a, vscale(ab, t));
}
// v0.7d: the best target for a blow: its own or one of its alternatives, weighted away from plate
export function pickTarget(opp, m, kind, rng, me = null) {
  const ts = [m.target, ...(m.alt || [])], w = ts.map((t) => hardFor(opp, (TARGETS[t] || ['chest'])[0], kind) * coverFor(opp, t) * heightFor(me, opp, t) * (t === m.target ? 1 : B6.altW));
  let r = rng() * w.reduce((a, b) => a + b, 0), i = 0; while (i < w.length - 1 && r > w[i]) { r -= w[i]; i++; }
  return { target: ts[i], w: Math.max(...w) };
}
// v0.10 ranks and reserves: rear ranks stand gap m apart and wait behind their line (brain6 reserve) until a foe comes
// within near m, or their side's fighting line is short of its first rank's size (released every `every` s, nearest
// to the fight first). Waiting men are calm (LOD), so a deep army costs about what its front rank costs.
export const RANKS = { gap: 2.2, near: 3.0, every: 0.25, hold: 3.2 };
export const B6 = {
  altW: 0.4, longRetreatP: 0.8, longIn: 0.1, longSide: 1.2,
  plateW: 0.15,
  think: 0.05, react: [0.16, 0.3], parryP: 0.55, backP: 0.25, punishP: 0.85, attackRate: 0.7, retreatP: 0.45,
  // v0.7c reaction loop (Nick: block, sidestep and counter; feet move faster than weapons): a blow read in time is
  // parried, voided with a sidestep off its line, or given ground; a parry that met his blade, or a void that made him
  // miss, is answered at once. Circling comes in quick lateral steps (reference §16: 0.1-0.2 H every 0.4-0.5 s).
  sideP: 0.3, readV: [0.45, 0.4, 0.1], readH: [0.6, 0.12, 0.2], readL: [0.3, 0.1, 0.5], lateVoid: 0.08, openAt: 0.12, openP: 0, stopP: 0, intoV: 0.25, intoP: 0.25, ripEntry: 0.3, voidT: 0.4, voidBack: 0.35, riposteP: 0.8, circleBurst: [0.4, 0.55], circleOn: 0.22, circleBurstV: 0.75,
  // v0.9a shields: share of attacks made as a shield bash (x2 on a shield man, x1.6 on a shaken man or one in recovery)
  bashShare: 0.2,
  // v0.9b against a much longer weapon (reach difference > rushOut m): rush in for rushT s at rushV m/s once his point is spent
  rushOut: 0.5, rushT: 0.8, rushV: 1.8,
  // feints against a shield (the old answer to it): a blow started high turns low (or low to high) once his shield has
  // gone to meet it; switch between feintAt s into the wind-up
  feintP: 0.35, feintAt: [0.14, 0.22],
  margin: 0.15, minD: 0.75, pointGap: 0.35, entry: 0.25, entryV: 0.9, pointAvoid: 0.3, cool: [0.9, 2.0], walkV: 0.9, circleV: 0.25, lowStam: 0.25, downD: 0.95,
};
if (typeof process !== 'undefined' && process.env && process.env.B6) Object.assign(B6, JSON.parse(process.env.B6));
// v0.8 group tunables: target choice (score ~ metres), perception, ally room, flanks, two-on-one
export const G6 = {
  pick: 0.6, viewCos: -0.2, stick: 0.8, behindW: 1.2, crowdW: 0.9, threatW: 0.6, downW: 0.8,
  lineW: 0.45, allyD: 1.3, allyK: 1.2, sideV: 0.6, flankD: 3.2, flankA: 0.9, flankV: 0.7, flankBack: 0.25, surroundA: 1.6, surroundV: 0.55, vMax: 1.5, farD: 3, farV: 1.1,
  // a man busy with someone else can't parry me: attack him more often, from closer in
  freeK: 2.5, freeCool: 0.6, freeIn: 0.15,
  // v0.9c closing speed under crossbows (m/s)
  xbowV: 1.8,
  // v0.11 a foe hidden behind a sight-blocking obstacle counts as this many m further
  hiddenW: 5,
};
if (typeof process !== 'undefined' && process.env && process.env.G6) Object.assign(G6, JSON.parse(process.env.G6));

export class Brain6 {
  constructor(f, rng) {
    this.f = f; this.rng = rng; this.t = rng.range(0, B6.think); this.seen = new Map(); this.retreat = 0; this.circle = rng.range(-1, 1);
    this.cool = rng.range(0.5, 1.5); this.attacks = 0;
  }
  moveSet() { return movesFor(this.f) || {}; }
  think(dt) {
    this.cool -= dt * (this.f.race && this.f.race.aggro || 1); this.retreat -= dt; // (v0.11 race aggression: giants and orcs swing more often)
    this.t -= dt; if (this.t > 0) return; this.t = B6.think;
    this.decide();
    // v0.11 obstacles: whatever was decided, walk round boxes in the way (wall following, obstacles.js)
    const f = this.f, pp = f.puppet;
    if (f.world.obstacles.length && !f.down && !f.crew && vlen(pp.wantV) > 0.05) pp.wantV = steerAround(f.arena || { world: f.world }, vflat(f.body.parts.pelvis.pos), pp.wantV, this.around ??= {}, f);
    // v0.15 rugged terrain: round ditches, ledges and bad ground (terrain.js)
    if (f.world.terrain && !f.down && !f.crew && vlen(pp.wantV) > 0.05) pp.wantV = terrainSteer(f, pp.wantV, this.tpath ??= {}, f.creature ? 'beast' : 'man');
  }
  decide() {
    const f = this.f;
    if (f.crew && f.crew.drive(f)) return; // v0.13 carrying a mantlet (or walking behind one): obstacles.js MantletCrew
    this.coverCheck();
    if (f.team == null || !f.arena) { if (this.shoot()) return; return this.fence(); }
    // v0.8 group fights: pick the man to fight (and turn to one who is attacking me), then fence him, then fix the
    // footwork for the crowd (allies' room, not being flanked, surrounding a lone foe)
    if (f.reserve && this.reserve()) return;
    this.group();
    const v0 = f.puppet.wantV;
    if (this.shoot()) return;
    if (this.lanceCharge()) return;
    this.fence();
    if (!f.down && !f.out && f.opponent) this.steer(v0);
  }
  // ---------------------------------------------------------------- v0.13 a mounted lance: the ride-past charge
  // A centaur with a lance doesn't fence (men get inside the point). It rides away to room, wheels, lines up on a man,
  // charges with the point down and thrusts as it arrives (its speed is in the blow), rides on past his side, and
  // wheels round for the next pass. A man already down is left to the others.
  lanceCharge() {
    const f = this.f, pp = f.puppet, cr = f.creature, A = f.arena;
    if (!cr || cr.beast || !f.weapon || f.weapon.dropped || f.weapon.kind !== 'lance' || f.down || f.out) { this.lc = null; return false; }
    const now = A.time, me = vflat(f.body.parts.pelvis.pos), yaw = pp.root.yaw, fwd = v3(Math.sin(yaw), 0, Math.cos(yaw));
    const foes = A.foesOf(f).filter((o) => !o.out && !o.down);
    if (!foes.length) { this.lc = null; return false; }
    const L = (this.lc ??= { state: 'wheel', t0: now, target: null, passes: 0, hits: 0 });
    const runV = G6.farV * cr.speed * cr.rush, hs = f.body.hs ?? 1;
    const pos = (o) => vflat(o.body.parts.pelvis.pos);
    const pick = () => foes.reduce((a, b) => { const sc = (o) => { const d = vsub(pos(o), me), D = vlen(d); return Math.abs(D - 8) + 4 * (1 - vdot(d, fwd) / Math.max(D, 1e-3)); }; return sc(a) < sc(b) ? a : b; });
    if (!L.target || L.target.out || L.target.down) { L.target = pick(); if (L.state === 'charge') { L.state = 'past'; L.t0 = now; } }
    const tg = L.target, tp = pos(tg), to = vsub(tp, me), D = vlen(to), dir = D > 1e-3 ? vscale(to, 1 / D) : fwd;
    f.opponent = tg;
    const go = (wantYaw, k, rush) => { pp.wantYaw = wantYaw; pp.wantV = vscale(fwd, k); if (rush) pp.rushT = Math.max(pp.rushT ?? 0, 0.1); };
    if (L.state === 'wheel') {
      // ride out to room (6.5-11 m), then turn in toward him; charge once lined up
      if (D < 6.5 * hs) { const away = Math.atan2(-dir.x, -dir.z) + (L.side ?? 0.5); go(away, runV * 0.9, true); }
      else go(Math.atan2(dir.x, dir.z), vdot(dir, fwd) > 0.7 ? runV * 0.55 : G6.farV * cr.speed * 0.8, false);
      if (D > 5.5 * hs && D < 16 * hs && vdot(dir, fwd) > 0.9) {
        // the ride line passes beside him (the lance side), not through him
        L.state = 'charge'; L.t0 = now; L.thrust = false; L.passes++; L.side = (this.rng() < 0.5 ? 1 : -1) * 0.5;
        f.events.push({ t: now, type: 'charge', who: f.name, text: `${f.name} lowers his lance and charges at ${tg.name}!`, cls: 'warn' });
      }
      if (now - L.t0 > 9) { L.target = pick(); L.t0 = now; }
      return true;
    }
    if (L.state === 'charge') {
      // aim at a point just to his right (the lance is couched on my right side: the point meets him, the body passes)
      const side = v3(dir.z, 0, -dir.x), aimP = vsub(tp, vscale(side, 0.55 * hs));
      const ta = vsub(aimP, me), along = vdot(to, fwd);
      // (committed once the point is going in or he is close: ride straight on, don't home round him)
      if (L.thrust || along < 1.6 * hs) L.lock ??= yaw; else L.lock = null;
      go(L.lock ?? Math.atan2(ta.x, ta.z), runV, true);
      const set = movesFor(f), th = set && set.thrust, v = Math.max(0.5, vdot(pp.root.v, fwd));
      // thrust so the point arrives with me: the strike lands ~0.32 s in, I close at v
      if (!L.thrust && th && along < th.reach + v * 0.32 && along > 0.6 && pp.canAct()) {
        if (pp.startMove('thrust', this.rng() < 0.7 ? 'chest' : 'belly')) { L.thrust = true; pp.move.charge = true; this.attacks++; }
      }
      if (along < -0.5 || now - L.t0 > 5) { L.state = 'past'; L.t0 = now; L.lock = null; }
      return true;
    }
    // past: ride straight on a few metres, then wheel round for another pass (maybe at another man)
    go(yaw, runV * 0.8, true);
    if (now - L.t0 > 0.9 || D > 5 * hs) { L.state = 'wheel'; L.t0 = now; L.side = (this.rng() < 0.5 ? 1 : -1) * 0.6; if (this.rng() < 0.4) L.target = null; }
    return true;
  }
  // ---------------------------------------------------------------- v0.9c crossbows
  foes() { const f = this.f; return f.arena && f.team != null ? f.arena.foesOf(f) : [f.opponent].filter((o) => o && !o.out); }
  allies() { const f = this.f; return f.arena && f.team != null ? f.arena.alliesOf(f) : []; }
  // a shield man raises the board toward a crossbowman who is aiming at him, unless a man in front of him is
  // swinging at him (the board can't be in both places: that is the trade-off)
  coverCheck() {
    const f = this.f, pp = f.puppet; if (!pp.hasShield() || f.down) return;
    let shooter = null;
    for (const o of this.foes()) { const x = o.puppet.xbow; if (x && x.state === 'aim' && x.target === f && x.t > 0.1) { shooter = o; break; } }
    if (!shooter) return;
    const me = f.body.parts.pelvis.pos;
    const pressed = this.foes().some((o) => o !== shooter && !o.down && o.puppet.move && !o.puppet.move.parry && o.puppet.move.foe === f && vlen(vflat(vsub(o.body.parts.pelvis.pos, me))) < 2.2);
    if (pressed && this.rng() < 0.8) return;
    pp.cover = { from: shooter, until: f.arena ? f.arena.time + 0.3 : f.world.time + 0.3 };
    this.covers = (this.covers ?? 0) + 1;
  }
  // is the line from me to him clear of my own men (within XB.lineW of it)?
  lineClear(o) {
    const f = this.f, a = vflat(f.body.parts.chest.pos), b = vflat(o.body.parts.chest.pos), d = vsub(b, a), L = vlen(d); if (L < 1e-3) return true;
    const u = vscale(d, 1 / L);
    for (const al of this.allies()) {
      if (al.down) continue;
      const r = vsub(vflat(al.body.parts.chest.pos), a), along = vdot(r, u);
      if (along > 0.3 && along < L - 0.3 && vlen(vsub(r, vscale(u, along))) < XB.lineW) return false;
    }
    return true;
  }
  // v0.11 a lobbed arrow goes over my own men: what matters is nobody of mine standing near where it comes down
  // (it lands long or short by a metre or two). Within arc.minD a bow shoots flat like a crossbow.
  clearShot(o, d) {
    const f = this.f, A = f.weapon.def.ranged.arc, ar = f.arena || { world: f.world };
    // (v0.11 obstacles: a flat shot needs a clear line; a lob needs to clear the tall ones on its way up and down)
    // (v0.13 a shot at a carried mantlet: the man behind it can't be seen, the bolt goes into the board)
    const board = this.atBoard === o && o.crew && o.crew.state === 'carry' ? o.crew.o : null;
    if (!A || d < A.minD) return this.lineClear(o) && shotClear(ar, f.body.parts.chest.pos, o.body.parts.chest.pos, board);
    if (!lobClear(ar, f.body.parts.chest.pos, o.body.parts.chest.pos, Math.min(A.max, A.a0 + A.k * d))) return false;
    const tp = vflat(o.body.parts.pelvis.pos);
    for (const al of this.allies()) { if (al.down) continue; if (vlen(vsub(vflat(al.body.parts.pelvis.pos), tp)) < XB.arcSafe) return false; }
    return true;
  }
  // the crossbowman: shoot from range, back off while spanning, club in close. Returns true when it set the move.
  shoot() {
    const f = this.f, pp = f.puppet, x = pp.xbow;
    if (!x || !f.weapon || f.weapon.dropped || !f.weapon.def.ranged || f.down || f.out || x.state === 'empty') return false;
    const me = vflat(f.body.parts.pelvis.pos), foes = this.foes(), maxD = f.weapon.def.ranged.maxD ?? XB.maxD;
    if (!foes.length) { pp.lowerAim(); pp.wantV = v3(); return true; }
    const info = foes.map((o) => { const t = vsub(vflat(o.body.parts.pelvis.pos), me), d = vlen(t); return { o, d, dir: d > 1e-6 ? vscale(t, 1 / d) : v3(0, 0, 1) }; });
    const standing = info.filter((i) => !i.o.down);
    const near = (standing.length ? standing : info).reduce((a, b) => (b.d < a.d ? b : a));
    const face = (i) => { pp.wantYaw = Math.atan2(i.dir.x, i.dir.z); f.opponent = i.o; };
    // in close: lower the bow (a half-spanned bow is put aside) and fight with it as a club
    if (near.d < XB.closeD && !near.o.down) { pp.lowerAim(); if (x.state === 'reload') x.state = 'unspanned'; this.shooting = false; return false; }
    if (x.state === 'unspanned') x.state = 'reload';
    if (x.state === 'reload') {
      face(near);
      // give ground from the nearest foe while spanning (slowly: the bow is at my feet), else stand and span
      pp.wantV = near.d < XB.backOff && !near.o.down ? vscale(near.dir, -XB.backV) : v3();
      this.spans = (this.spans ?? 0) + 1; return true;
    }
    if (x.state === 'aim') {
      const tg = info.find((i) => i.o === x.target);
      if (!tg || tg.d > maxD + 2 || tg.d < XB.minD * 0.8 || !this.clearShot(tg.o, tg.d)) { pp.lowerAim(); this.lowered = (this.lowered ?? 0) + 1; }
      else { face(tg); pp.wantV = v3(); return true; }
    }
    // loaded: pick a mark (near, standing, with a clear line, not behind a shield facing me)
    let best = null, bs = 1e9;
    for (const i of info) {
      if (i.d < XB.minD || i.d > maxD) continue;
      if (!this.clearShot(i.o, i.d)) continue;
      const sh = i.o.shield && !i.o.shield.dropped && !i.o.down, facing = vdot(i.dir, v3(Math.sin(i.o.puppet.root.yaw), 0, Math.cos(i.o.puppet.root.yaw))) < -0.3;
      const sc = i.d + (i.o.down ? 6 : 0) + (sh && facing ? 4 * (i.o.shield.def.blockP ?? 1) : 0) + (i.o === x.lastTarget ? -1 : 0);
      if (sc < bs) { bs = sc; best = i; }
    }
    if (best && pp.canAct() && pp.startAim(best.o)) { face(best); pp.wantV = v3(); x.lastTarget = best.o; this.shooting = true; return true; }
    if (best) { face(best); pp.wantV = v3(); return true; } // (busy for a moment: hold)
    // v0.13 nothing in sight but a mantlet coming on: shoot into it (a bolt through the planks may still find a man;
    // mostly it sticks, and the crew hear it)
    if (!f.weapon.def.ranged.arc) {
      const bi = info.filter((i) => i.o.crew && i.o.crew.state === 'carry' && i.d >= XB.minD && i.d <= maxD).sort((a, b) => a.d - b.d)[0];
      if (bi) { this.atBoard = bi.o; if (this.clearShot(bi.o, bi.d) && pp.canAct() && pp.startAim(bi.o)) { face(bi); pp.wantV = v3(); x.lastTarget = bi.o; this.shooting = true; this.boardShots = (this.boardShots ?? 0) + 1; return true; } this.atBoard = null; }
    }
    // nobody to shoot: too far (walk up to range), or my own men in the way (step aside to clear the line)
    face(near);
    if (near.d > maxD) { pp.wantV = vscale(near.dir, B6.walkV * 0.8); return true; }
    if (near.d >= XB.minD) { const side = v3(near.dir.z, 0, -near.dir.x); pp.wantV = vscale(side, (this.circle >= 0 ? 1 : -1) * 0.6); return true; }
    // closer than minD but not yet in club range: back off to shooting range
    pp.wantV = vscale(near.dir, -B6.walkV); return true;
  }
  // ---------------------------------------------------------------- v0.10 reserves
  // a man in a rear rank waits RANKS.hold m behind the nearest man of his fighting line (on the side away from the
  // nearest foe), facing the enemy, until he is released (sim6 reserves) or a foe comes within RANKS.near m
  reserve() {
    const f = this.f, A = f.arena, pp = f.puppet, me = vflat(f.body.parts.pelvis.pos);
    if (f.down) return false;
    let foe = null, fd = 1e9;
    for (const o of A.foesOf(f)) { if (o.down) continue; const d = vlen(vsub(vflat(o.body.parts.pelvis.pos), me)); if (d < fd) { fd = d; foe = o; } }
    if (!foe || fd < RANKS.near) { f.reserve = false; return false; }
    let lead = null, ld = 1e9;
    for (const a of A.alliesOf(f)) { if (a.reserve || a.rear || a.down) continue; const d = vlen(vsub(vflat(a.body.parts.pelvis.pos), me)); if (d < ld) { ld = d; lead = a; } }
    const fp = vflat(foe.body.parts.pelvis.pos), toFoe = vnorm(vsub(fp, me));
    f.opponent = foe; pp.wantYaw = Math.atan2(toFoe.x, toFoe.z);
    if (!lead) { pp.wantV = v3(); return true; }
    const lp = vflat(lead.body.parts.pelvis.pos), away = vnorm(vsub(lp, fp));
    const slot = vadd(lp, vscale(away, RANKS.hold * f.rank)), err = vsub(slot, me), L = vlen(err);
    pp.wantV = L > 0.5 ? vscale(err, Math.min(B6.walkV, L) / L) : v3();
    return true;
  }
  // ---------------------------------------------------------------- v0.8 groups
  group() {
    const f = this.f, A = f.arena, pp = f.puppet, now = A.time;
    const foes = A.foesOf(f);
    if (!foes.length || f.down || f.out) { if (!foes.length) f.opponent = null; this.blocked = null; return; }
    const me = vflat(f.body.parts.pelvis.pos), fwd = v3(Math.sin(pp.root.yaw), 0, Math.cos(pp.root.yaw));
    const info = foes.map((o) => { const t = vsub(bodyPoint(o, me), me), d = vlen(t); return { o, d, dir: d > 1e-6 ? vscale(t, 1 / d) : fwd, cos: d > 1e-6 ? vdot(fwd, t) / d : 1 }; });
    const mm = pp.move;
    // a foe winding a blow at me: seen (in front of me, or the man I already watch) he is turned to and read
    let threat = null, soon = 9;
    for (const x of info) {
      const m = x.o.puppet.move;
      if (!m || m.parry || m.name === 'knocked' || m.phase === 'recover' || m.foe !== f || x.o.down) continue;
      if (x.d > m.def.reach + (m.def.adv ? m.def.adv[2] : 0) + 0.4) continue;
      if (x.o !== f.opponent && x.cos < G6.viewCos) { this.unseen = (this.unseen ?? 0) + (this.unseenId === m.id ? 0 : 1); this.unseenId = m.id; continue; }
      const left = m.def.active[0] - m.t; if (left < soon) { soon = left; threat = x.o; }
    }
    if (threat && threat !== f.opponent && (!mm || mm.parry || mm.phase === 'recover')) {
      f.opponent = threat; this.pickT = now; this.lastD = null; this.switches = (this.switches ?? 0) + 1; this.threatSwitch = (this.threatSwitch ?? 0) + 1;
    } else if (!f.opponent || f.opponent.out || now - (this.pickT ?? -9) > G6.pick) {
      // who to fight: near, in front of me, already mine, attacking me, not already taken by my allies, (a downed foe in reach)
      const allies = A.alliesOf(f);
      let best = null, bs = 1e9;
      for (const x of info) {
        const taken = allies.filter((a) => a.opponent === x.o && !a.down).length;
        const sc = x.d + G6.behindW * (1 - x.cos) / 2 - (x.o === f.opponent ? G6.stick : 0) + G6.crowdW * taken
          - (x.o.opponent === f && !x.o.down ? G6.threatW : 0) - (x.o.down && x.d < 2 ? G6.downW : 0) + (x.o.down && x.d >= 2 ? 1.5 : 0)
          + ((A.world.obstacles.length || (A.world.terrain && A.world.terrain.relief)) && x.d > 2 && !canSee(A, f, x.o) ? G6.hiddenW : 0); // v0.11 a foe out of sight behind a wall
        if (sc < bs) { bs = sc; best = x.o; }
      }
      if (best !== f.opponent) { this.lastD = null; this.switches = (this.switches ?? 0) + 1; }
      f.opponent = best; this.pickT = now;
    }
    const opp = f.opponent; if (!opp) return;
    const tx = info.find((x) => x.o === opp);
    // an ally between me and my man: no blow (friendly fire), step round him
    this.blocked = null;
    for (const a of A.alliesOf(f)) {
      if (a.down) continue;
      const r = vsub(vflat(a.body.parts.pelvis.pos), me), along = vdot(r, tx.dir);
      if (along > 0.15 && along < tx.d + 0.1 && vlen(vsub(r, vscale(tx.dir, along))) < G6.lineW) { this.blocked = a; break; }
    }
    // the nearest other foe on my flank (standing, near): step so he lines up behind my man
    this.flank = null;
    for (const x of info) if (x.o !== opp && !x.o.down && x.d < G6.flankD && vdot(x.dir, tx.dir) < Math.cos(G6.flankA) && (!this.flank || x.d < this.flank.d)) this.flank = x;
  }
  steer(v0) {
    const f = this.f, pp = f.puppet, A = f.arena, opp = f.opponent, mm = pp.move;
    if (this.voidT > 0 || (mm && !mm.parry && this.entering === mm.id && mm.phase !== 'recover')) return;
    const me = vflat(f.body.parts.pelvis.pos), toO = vsub(bodyPoint(opp, me), me), dO = vlen(toO), dir = dO > 1e-6 ? vscale(toO, 1 / dO) : v3(0, 0, 1), side = v3(dir.z, 0, -dir.x);
    let v = pp.wantV, add = v3();
    for (const a of A.alliesOf(f)) { // room for my allies
      const r = vsub(me, vflat(a.body.parts.pelvis.pos)), d = vlen(r);
      if (d < G6.allyD && d > 1e-3) add = vadd(add, vscale(r, G6.allyK * (G6.allyD - d) / d));
      // two on one: spread round him (the man in front holds him, the other comes from the side)
      if (a.opponent === opp && !a.down && !opp.down && dO < 3) {
        const ra = vsub(vflat(a.body.parts.pelvis.pos), vflat(opp.body.parts.pelvis.pos));
        const cosAt = vdot(vscale(toO, -1), ra) / Math.max(1e-3, dO * vlen(ra));
        if (cosAt > Math.cos(G6.surroundA)) { const sg = vdot(side, vsub(vflat(a.body.parts.pelvis.pos), me)) > 0 ? -1 : 1; add = vadd(add, vscale(side, sg * G6.surroundV)); }
      }
    }
    if (this.blocked) { const sg = vdot(side, vsub(vflat(this.blocked.body.parts.pelvis.pos), me)) > 0 ? -1 : 1; add = vadd(add, vscale(side, sg * G6.sideV)); }
    if (this.flank) { // don't stand between two foes: step away from the flanker's side and give a little ground
      const sg = vdot(side, this.flank.dir) > 0 ? -1 : 1, k = clamp((G6.flankD - this.flank.d) / 1.5, 0.3, 1);
      add = vadd(add, vadd(vscale(side, sg * G6.flankV * k), vscale(dir, -G6.flankBack * k)));
    }
    // far from the fight: close at a brisk walk
    if (dO > G6.farD && !opp.down) { const fw = vdot(v, dir); if (fw < G6.farV) v = vadd(v, vscale(dir, G6.farV - fw)); }
    // v0.9c under crossbows: run in (no sense walking into bolts)
    if (dO > G6.farD && !opp.down && A.foesOf(f).some((o) => o.puppet.xbow && o.puppet.xbow.state !== 'empty' && !o.down)) { pp.rushT = Math.max(pp.rushT ?? 0, 0.1); const fw = vdot(v, dir); if (fw < G6.xbowV) v = vadd(v, vscale(dir, G6.xbowV - fw)); this.charging = true; }
    v = vadd(v, add);
    // v0.12 a creature closes at its own pace, and charges in from afar (its weight does the rest: sim6 bumps)
    const cr = f.creature;
    if (cr && dO > G6.farD && !opp.down) { pp.rushT = Math.max(pp.rushT ?? 0, 0.1); const fw = vdot(v, dir), cv = G6.farV * cr.speed * cr.rush; if (fw < cv) v = vadd(v, vscale(dir, cv - fw)); this.charging = true; }
    const L = vlen(v), vM = (this.charging ? G6.xbowV : G6.vMax) * (cr ? cr.speed * (this.charging ? cr.rush : 1) : 1); this.charging = false; if (L > vM) v = vscale(v, vM / L);
    pp.wantV = v;
  }
  fence() {
    const f = this.f, pp = f.puppet, opp = f.opponent;
    if (!opp || f.down || f.out) { pp.wantV = v3(); return; }
    const me = vflat(f.body.parts.pelvis.pos), them = bodyPoint(opp, me);
    const toward = vsub(them, me), d = vlen(toward), dir = vnorm(toward);
    pp.wantYaw = Math.atan2(dir.x, dir.z);
    const side = v3(dir.z, 0, -dir.x);
    if (opp.out) { pp.wantV = v3(); return; }
    // disarmed: keep out of his reach and circle (no pick-up yet)
    if (!f.weapon || f.weapon.dropped) {
      const oR = Math.max(...Object.values(movesFor(opp) || { x: { reach: 0.8 } }).map((m) => m.reach + (m.adv ? m.adv[2] : 0)));
      const keep = oR + 0.6;
      pp.wantV = vadd(d < keep ? vscale(dir, -B6.walkV) : v3(), vscale(side, this.circle * B6.circleV * 2));
      return;
    }
    let set = this.moveSet(); const om = opp.puppet.move, mm = pp.move;
    // v0.15 the higher man reaches a little further down at the lower one (and the lower one falls short)
    if (f.world.terrain && set) { const dh = clamp((pp.gy ?? 0) - (opp.puppet.gy ?? 0), -1, 1); if (Math.abs(dh) > 0.12) { const k = TER.highReach * dh, s2 = {}; for (const [n, m] of Object.entries(set)) s2[n] = m && m.reach ? { ...m, reach: Math.max(0.4, m.reach + k) } : m; set = s2; } }
    // v0.9a a feint: once his shield has gone to meet the blow (or anyway, half the time), turn it onto the other line
    const fm = pp.move, fe = this.feint;
    if (fe && fm && fm.id === fe.id && fm.phase === 'windup' && fm.t >= fe.at) {
      this.feint = null;
      const ob = opp.puppet.block, committed = ob && ob.vs === fm.id;
      if (committed || this.rng() < 0.5) {
        const was = fm.name; pp.move = null; pp.stamina += fm.def.cost * 0.5;
        if (pp.startMove(fe.to, pickTarget(opp, set[fe.to], f.weapon.kind, this.rng, f).target)) { pp.move.feint = was; this.feints = (this.feints ?? 0) + 1; this.entering = null; return; }
      }
    } else if (fe && (!fm || fm.id !== fe.id)) this.feint = null;
    // v0.9a: drive in behind the shield through a bash
    if (pp.bash && pp.bash.t < pp.bash.def.active[1]) { pp.wantV = d > 0.55 ? vscale(dir, B6.entryV) : v3(); return; }
    // my entry: keep walking in through the wind-up of a blow started from outside his point
    if (mm && !mm.parry && this.entering === mm.id && mm.phase !== 'recover') { pp.wantV = d > mm.def.reach + (mm.def.adv ? mm.def.adv[2] : 0) - 0.05 ? vscale(dir, B6.entryV) : v3(); return; }
    // how far his point sticks out toward me (it sits in front of his body at face height in most guards)
    const tip = opp.weapon && !opp.weapon.dropped && !opp.down ? weaponTip(opp.weapon) : null;
    const pointFwd = tip ? vdot(vflat(vsub(tip, opp.body.parts.pelvis.pos)), vscale(dir, -1)) : 0;
    const pointD = tip ? vlen(vsub(tip, f.body.parts.head.pos)) : 9;
    const myReach = Math.max(...Object.values(set).filter((m) => !m.down).map((m) => m.reach + (m.adv ? m.adv[2] : 0)));
    const oppSet = movesFor(opp) || {};
    const oppReach = Math.max(...Object.values(oppSet).filter((m) => !m.down).map((m) => m.reach + (m.adv ? m.adv[2] : 0)));
    // the opponent is down: walk up and strike down at him
    if (opp.down) {
      const want = B6.downD;
      pp.wantV = d > want + 0.1 ? vscale(dir, B6.walkV * 0.8) : d < want - 0.15 ? vscale(dir, -0.4) : v3();
      if (d < want + 0.2 && !this.blocked && pp.canAct() && this.cool <= 0 && set.down) { if (pp.startMove('down')) { this.cool = 0.6; this.attacks++; } }
      return;
    }
    // reading his wind-up (once per move, after a reaction time). v0.7d (Nick: "react to each other's stances to
    // block and counter; sidestepping is a big part; feet move faster than weapons"): the answer depends on the line
    // of his blow. A vertical blow (overhead, descending cut, thrust) is as often voided with a quick sidestep off its
    // line as parried; a horizontal one is parried or given ground (stepping sideways walks into it). The chosen
    // answer is tried until his blow lands (a parry out of my own recovery as soon as the arm is free).
    if (om && !om.parry && om.phase !== 'recover' && d < om.def.reach + (om.def.adv ? om.def.adv[2] : 0) + 0.3) {
      let s = this.seen.get(om.id);
      if (!s) { s = { at: om.t + this.rng.range(B6.react[0], B6.react[1]), done: false }; this.seen.set(om.id, s); }
      if (!s.done && om.t >= s.at) {
        // v0.7d stop-hit: the longer weapon meets a man entering from outside its point with a thrust into the entry
        if (!s.pick && pp.canAct() && myReach > oppReach + 0.08 && d > om.def.reach + 0.05 && set.thrust && d <= set.thrust.reach + B6.entry && this.rng() < B6.stopP) {
          s.pick = 'stop'; s.done = true; (this.reads ??= []).push({ id: om.id, vs: om.name, pick: 'stop', s });
          if (pp.startMove('thrust', 'chest')) { s.did = true; this.attacks++; this.stops = (this.stops ?? 0) + 1; this.cool = this.rng.range(B6.cool[0], B6.cool[1]); this.entering = null; return; }
        }
        // v0.9a: a shield man puts the shield in the way (it leaves the weapon hand free)
        const SD = pp.shieldDef();
        if (!s.pick && SD && pp.stamina > B6.lowStam * 0.5 && this.rng() < SD.blockP) { s.pick = 'block'; (this.reads ??= []).push({ id: om.id, vs: om.name, pick: 'block', s }); }
        if (!s.pick) {
          const low = om.def.target === 'thigh' || om.def.target === 'shin', horiz = om.name === 'hook';
          const P = low ? B6.readL : horiz ? B6.readH : B6.readV, r = this.rng();
          const stam = pp.stamina > B6.lowStam;
          s.pick = stam && r < P[0] ? 'parry' : r < P[0] + P[1] ? 'void' : r < P[0] + P[1] + P[2] ? 'back' : 'none';
          if (s.pick === 'void' && !stam && this.rng() < 0.5) s.pick = 'back';
          (this.reads ??= []).push({ id: om.id, vs: om.name, pick: s.pick, s });
        }
        const late = om.phase !== 'windup';
        if (s.pick === 'block') {
          if (pp.startBlock(opp)) { s.done = true; s.did = true; this.shieldBlocks = (this.shieldBlocks ?? 0) + 1; }
          else if (om.t > om.def.active[0] - B6.lateVoid) s.pick = pp.canParry() ? 'parry' : 'back';
        }
        if (s.pick === 'parry') {
          if (pp.canParry() && pp.startParry()) { s.done = true; s.did = true; this.parries = (this.parries ?? 0) + 1; return; }
          // too busy to get the blade there in time: get the body off the line instead
          if (om.t > om.def.active[0] - B6.lateVoid) s.pick = !mm || mm.phase === 'recover' ? 'void' : 'back';
        }
        if (s.pick === 'void') {
          if (!mm || mm.phase === 'recover' || mm.parry) {
            // void: step off the line of his blow, to his outside (away from his weapon hand) unless a wall of his
            // horizontal swing comes from there
            const oh = opp.puppet.wh === 'L' ? -1 : 1, horiz = om.name === 'hook' || om.name === 'cutHigh' || om.name === 'cutLow' || om.name === 'low';
            this.voidDir = (horiz ? -oh : oh) * (this.rng() < 0.8 ? 1 : -1); this.voidT = B6.voidT; this.voidVs = om.id;
            pp.dodge = B6.voidT; this.dodges = (this.dodges ?? 0) + 1; s.done = true; s.did = true;
          } else if (late) s.done = true;
        } else if (s.pick !== 'parry') { s.done = true; if (s.pick === 'back') this.retreat = 0.5; }
      }
    }
    // stepping off the line (side, a little back), and answering a miss or a met parry at once
    if (this.voidT > 0) {
      this.voidT -= B6.think; pp.wantV = vadd(vscale(side, this.voidDir * 1.4), vscale(dir, -B6.voidBack)); pp.dodge = Math.max(pp.dodge ?? 0, 0.1);
      if (!(om && om.id === this.voidVs && om.phase === 'recover')) return;
    }
    // the answer: after a parry that met his blade, after a void that made him miss, or while his weapon is knocked
    // aside by a clash, the quickest blow that reaches (with an entry step if needed) goes in at once
    const opening = opp.puppet.displaced > B6.openAt && opp.puppet.move && opp.puppet.move.name === 'knocked';
    // v0.9a: a blow taken on the shield is answered like a parry (once per block)
    const shieldAns = pp.blockMet() && !pp.block.answered && pp.canAct();
    if (shieldAns) pp.block.answered = true;
    if (!this.blocked && (pp.ripostable() || shieldAns || (om && om.id === this.voidVs && om.phase === 'recover' && pp.canAct()) || (opening && pp.canAct()))) {
      const was = pp.ripostable() ? 'parry' : shieldAns ? 'block' : opening ? 'open' : 'void';
      this.voidVs = null;
      if (this.rng() < (was === 'open' ? B6.openP : B6.riposteP)) {
        const kind = f.weapon ? f.weapon.kind : 'none';
        const reachOf = (m) => m.reach + (m.adv ? m.adv[2] : 0);
        let opts = Object.entries(set).filter(([, m]) => !m.down && d <= reachOf(m) + 0.15);
        if (!opts.length) opts = Object.entries(set).filter(([, m]) => !m.down && d <= reachOf(m) + B6.ripEntry);
        if (opts.length) {
          const sc = ([, m]) => m.active[0] / pickTarget(opp, m, kind, () => 0, f).w ** 0.3;
          opts.sort((a, b) => sc(a) - sc(b)); // the quickest blow that reaches (and isn't wasted on plate)
          const name = opts[0][0]; if (pp.ripostable()) pp.move = null;
          if (pp.startMove(name, pickTarget(opp, opts[0][1], kind, this.rng, f).target)) {
            pp.move.riposte = true; this.attacks++; this.ripostes = (this.ripostes ?? 0) + 1; this.ripBy = this.ripBy ?? {}; this.ripBy[was] = (this.ripBy[was] ?? 0) + 1;
            this.cool = this.rng.range(B6.cool[0], B6.cool[1]); this.entering = d > reachOf(opts[0][1]) - 0.05 ? pp.move.id : null; return;
          }
        }
      }
    }
    // v0.7d attack into his approach: the longer weapon thrusts as he steps into its reach (before his blow starts,
    // a stop-hit after it has started is too late: a mace lands 0.3 s after it starts, a thrust 0.26 s + travel)
    const closing = this.lastD != null ? (this.lastD - d) / B6.think : 0; this.lastD = d;
    if (!this.blocked && myReach > oppReach + 0.08 && set.thrust && !om && closing > B6.intoV && d <= set.thrust.reach + (set.thrust.adv ? set.thrust.adv[2] : 0) && d > oppReach - 0.1
      && pp.canAct() && this.cool <= 0 && pp.stamina > set.thrust.cost && this.rng() < B6.intoP) {
      if (pp.startMove('thrust', pickTarget(opp, set.thrust, f.weapon.kind, this.rng, f).target)) { this.attacks++; this.intos = (this.intos ?? 0) + 1; this.cool = this.rng.range(B6.cool[0], B6.cool[1]); this.entering = null; return; }
    }
    // v0.9b out-reached by far (a lance): wait outside his point, then rush in the moment it is spent (his thrust
    // recovering, his weapon knocked aside, or my block / parry met it); a shield man walks in behind his shield
    const outreach = oppReach - myReach;
    if (outreach > B6.rushOut && !opp.down) {
      const spent = (om && !om.parry && om.name !== 'knocked' && om.phase === 'recover') || opp.puppet.displaced > 0.1 || pp.blockMet() || (mm && mm.parry && mm.met);
      if (spent && pp.stamina > B6.lowStam && !(this.rush > 0)) { this.rush = B6.rushT; this.rushes = (this.rushes ?? 0) + 1; }
    }
    if (this.rush > 0) {
      this.rush -= B6.think; pp.rushT = 0.1;
      if (d > myReach - 0.15) { pp.wantV = vscale(dir, B6.rushV); return; }
    }
    const shieldIn = outreach > B6.rushOut && pp.hasShield() && pp.stamina > B6.lowStam;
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
    // v0.8: his attention is on someone else (he faces another man or is in a blow at him)
    const free = f.arena && f.team != null && opp.opponent !== f && !opp.down;
    if (choices.length && !this.blocked && pp.canAct() && this.cool <= 0 && (punish || this.rng() < B6.attackRate * (free ? G6.freeK : 1) * B6.think * (0.4 + 0.6 * pp.limbUse('arm' + pp.wh)))) {
      const kind = f.weapon ? f.weapon.kind : 'none', wts = choices.map(([, m]) => pickTarget(opp, m, kind, () => 0, f).w);
      let r = this.rng() * wts.reduce((a, b) => a + b, 0), ci = 0; while (ci < wts.length - 1 && r > wts[ci]) { r -= wts[ci]; ci++; }
      const [name, cm] = choices[ci];
      // v0.9a shield bash instead of a blow now and then (more against a shield, a shaken man or one in recovery):
      // a punch with the buckler, a shove behind the board that walks in from outside his point
      const SDb = pp.shieldDef();
      if (SDb && pp.canBash() && d < SDb.bash.reach + SDb.bash.adv + B6.entry && d > 0.45
        && this.rng() < B6.bashShare * (opp.shield && !opp.shield.dropped ? 2 : 1) * (opp.puppet.unsteady() || punish ? 1.6 : 1) && pp.startBash(opp)) {
        this.cool = this.rng.range(B6.cool[0], B6.cool[1]) * 0.8; this.bashTries = (this.bashTries ?? 0) + 1; return;
      }
      if (pp.startMove(name, pickTarget(opp, cm, kind, this.rng, f).target)) {
        if (opp.shield && !opp.shield.dropped && this.rng() < B6.feintP) {
          const hi = (m) => ['head', 'chest', 'arm'].includes(m.target), alt = Object.entries(set).filter(([n, m]) => !m.down && n !== name && hi(m) !== hi(pp.move.def) && pp.stamina > m.cost);
          if (alt.length) this.feint = { id: pp.move.id, at: this.rng.range(B6.feintAt[0], B6.feintAt[1]), to: alt[Math.floor(this.rng() * alt.length)][0] };
        }
        this.attacks++; this.entering = entering ? pp.move.id : null; this.cool = this.rng.range(B6.cool[0], B6.cool[1]) * (free ? G6.freeCool : 1); if (free) this.freeBlows = (this.freeBlows ?? 0) + 1;
        if (this.rng() < (myReach > oppReach + 0.08 ? B6.longRetreatP : B6.retreatP)) this.pendingRetreat = true;
        return;
      }
    }
    if (this.pendingRetreat && !pp.move) { this.pendingRetreat = false; this.retreat = this.rng.range(0.3, 0.7); }
    // footwork: hold just outside his reach (inside mine if I'm longer), circle a little
    let hold = Math.max(B6.minD, Math.min(myReach - 0.05, oppReach + B6.margin));
    // v0.7e (Nick: "use the weapon's range to its full potential"): the longer weapon keeps him at the end of its
    // point and gives ground (back and to the side, quick feet) as soon as he steps inside his own reach
    const longer = myReach > oppReach + 0.08;
    if (longer && (!mm || mm.phase === 'recover' || mm.parry) && d < oppReach + B6.longIn && pp.stamina > B6.lowStam) {
      pp.wantV = vadd(vscale(dir, -B6.walkV), vscale(side, Math.sign(this.circle || 1) * B6.longSide)); pp.dodge = Math.max(pp.dodge ?? 0, 0.1);
      return;
    }
    if (tip && pointFwd > 0.3 && !shieldIn) hold = Math.max(hold, safeD);
    if (shieldIn) hold = Math.max(B6.minD, myReach - 0.1);
    if (free) hold = Math.max(B6.minD, Math.min(hold, myReach - G6.freeIn)); // his point is on someone else: come in
    if (this.rng() < 0.05) this.circle = this.rng.range(-1, 1);
    // circling in bursts: a quick lateral step, a pause (someone's feet are always moving)
    this.burst = (this.burst ?? 0) - B6.think;
    if (this.burst <= 0) this.burst = this.rng.range(B6.circleBurst[0], B6.circleBurst[1]);
    const burstOn = this.burst < B6.circleOn;
    let v = v3();
    if (d > hold + 0.08) v = vscale(dir, clamp((d - hold) * 2, 0.2, 1) * B6.walkV);
    else if (d < hold - 0.12) v = vscale(dir, -0.5);
    // never walk face-first onto his point: drop the forward part of the walk and give ground
    if (pointD < B6.pointAvoid + 0.1 && !shieldIn) { const fw = vdot(v, dir); if (fw > 0) v = vsub(v, vscale(dir, fw)); if (pointD < B6.pointAvoid) v = vadd(v, vscale(dir, -0.45)); }
    pp.wantV = vadd(v, vscale(side, burstOn ? Math.sign(this.circle || 1) * B6.circleBurstV : this.circle * B6.circleV * 0.4));
    if (burstOn) pp.dodge = Math.max(pp.dodge ?? 0, 0.1);
  }
}
