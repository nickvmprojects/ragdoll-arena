// v0.14 player takeover (Nick, Dec 12: "a player takeover button when selecting a character"; PC or mobile controls;
// a follow camera and a third-person camera with Z-targeting). The player drives a fighter through the same intents the
// AI uses (walk, face, start a blow, parry, raise the shield, bash, sidestep, aim, pick up): the muscles, the physics and
// every limit (stamina, recovery, balance, wounds) are the same, so a controlled man is no stronger than an AI one.
// The page writes `input` (camera-relative stick already turned into a world direction, the facing, queued presses);
// the simulation never reads the camera. A queued press is kept for PLAYER.buffer s (a blow pressed during recovery
// starts as soon as the body can), like the input buffer of an action game.
import { movesFor } from './moves.js';
import { bodyPoint, pickTarget, Brain6 } from './brain6.js';
import { gripPoint, regrip } from '../combat.js';
import { v3, vsub, vlen, vflat, vnorm, vscale, vadd, vdot } from '../math.js';

export const PLAYER = {
  walkV: 1.1, sprintV: 1.9, blockSlow: 0.6, aimSlow: 0.25,
  buffer: 0.35,          // s a queued press waits for the body to be free
  react: 0.14,           // s a foe's blow must have been visible before the held shield goes to meet it (the AI: 0.16-0.3 s)
  dodgeT: 0.32, dodgeV: 1.7, dodgeCost: 0.04,
  autoD: 4.5, autoCos: 0.35, // the auto target: the nearest foe in front of me within autoD m
  lockD: 14,             // Z-targeting range (m); the lock breaks past lockD + 4
  pickD: 1.3,            // m from the pelvis to the dropped weapon's grip
};
// a blow's line from its move name: the direction a drag / swipe picks
const LINE = { cutHigh: 'high', smash: 'high', thrustHigh: 'high', hook: 'side', cutLow: 'low', low: 'low', thrustLow: 'low', thrust: 'thrust', ram: 'thrust', down: 'down' };
const FALLBACK = { high: ['high', 'side', 'thrust', 'low'], side: ['side', 'high', 'low', 'thrust'], low: ['low', 'side', 'thrust', 'high'], thrust: ['thrust', 'high', 'side', 'low'] };

export const blankInput = () => ({ mx: 0, mz: 0, sprint: false, face: null, lock: null, block: false, q: [] });
export const canControl = (f) => !!f && !f.out && f.brain instanceof Brain6 || !!(f && f.player);
// take a fighter over (his AI brain is kept and handed back on release)
export function takeOver(f) {
  if (!f || f.player || !(f.brain instanceof Brain6) || f.out) return null;
  const P = new PlayerBrain(f, f.brain);
  f.player = P; f.brain = P; f.reserve = false;
  // (a mantlet bearer leaves his crew: the crew carries on without him)
  if (f.crew) { const c = f.crew; c.bearers = c.bearers.filter((x) => x !== f); c.followers = c.followers.filter((x) => x !== f); f.crew = null; f.puppet.carryGuard = null; }
  if (f.puppet.calm) f.puppet.setCalm(false);
  const A = f.arena; if (A) A.emit({ type: 'player', who: f.name, text: `You take ${f.name}.`, cls: 'good' });
  return P;
}
export function release(f) {
  if (!f || !f.player) return;
  f.brain = f.player.ai; f.player = null; if (f.brain) { f.brain.t = 0; f.brain.cool = 0.5; }
  const A = f.arena; if (A) A.emit({ type: 'player', who: f.name, text: `${f.name} fights on by himself.`, cls: 'sys' });
}

export class PlayerBrain {
  constructor(f, ai) { this.f = f; this.ai = ai; this.input = blankInput(); this.dodgeT = 0; this.stats = { blows: 0, parries: 0, blocks: 0, bashes: 0, dodges: 0, shots: 0, pickups: 0 }; }
  foes() { const f = this.f; return f.arena && f.team != null ? f.arena.foesOf(f) : [f.opponent].filter((o) => o && !o.out); }
  now() { const f = this.f; return f.arena ? f.arena.time : f.world.time; }
  // a press waiting in the buffer (consumed by take)
  has(kind) { return this.input.q.find((x) => x.kind === kind && this.now() - x.t <= PLAYER.buffer); }
  take(x) { const q = this.input.q, i = q.indexOf(x); if (i >= 0) q.splice(i, 1); }
  // the man I fight: the locked one, else the nearest standing foe in front of me (a downed one if nobody stands)
  autoTarget(fwd) {
    const f = this.f, me = vflat(f.body.parts.pelvis.pos);
    let best = null, bs = 1e9;
    for (const o of this.foes()) {
      const t = vsub(bodyPoint(o, me), me), d = vlen(t), c = d > 1e-3 ? vdot(t, fwd) / d : 1;
      if (d > PLAYER.autoD * 2.5 || (c < PLAYER.autoCos && d > 1.2)) continue;
      const s = d + 2 * (1 - c) + (o.down ? 1.5 : 0);
      if (s < bs) { bs = s; best = o; }
    }
    return best;
  }
  // a foe whose blow at me is under way (the soonest to land): what a parry or the shield answers
  threat(minT = 0) {
    const f = this.f, me = vflat(f.body.parts.pelvis.pos);
    let th = null, soon = 9;
    for (const o of this.foes()) {
      const m = o.puppet.move; if (!m || m.parry || m.name === 'knocked' || m.phase === 'recover' || m.foe !== f || o.down || m.t < minT) continue;
      if (vlen(vsub(bodyPoint(o, me), me)) > m.def.reach + (m.def.adv ? m.def.adv[2] : 0) + 0.5) continue;
      const left = m.def.active[0] - m.t; if (left < soon) { soon = left; th = o; }
    }
    return th;
  }
  think(dt) {
    const f = this.f, pp = f.puppet, I = this.input, now = this.now();
    // stale presses go
    I.q = I.q.filter((x) => now - x.t <= PLAYER.buffer);
    this.dodgeT = Math.max(0, this.dodgeT - dt);
    if (f.down || f.out) { pp.wantV = v3(); return; }
    const yaw = pp.root.yaw, fwd = v3(Math.sin(yaw), 0, Math.cos(yaw));
    // ---- the target: locked, else automatic (Z-targeting is the page's toggle; a lock past range breaks)
    const me = vflat(f.body.parts.pelvis.pos);
    if (I.lock && (I.lock.out || vlen(vsub(bodyPoint(I.lock, me), me)) > PLAYER.lockD + 4)) I.lock = null;
    const lookF = I.face != null ? v3(Math.sin(I.face), 0, Math.cos(I.face)) : fwd;
    const tgt = I.lock || this.autoTarget(lookF);
    this.target = tgt;
    if (tgt) f.opponent = tgt;
    // ---- facing: the lock, the crossbow's mark, else where the page says (mouse / camera / stick)
    const x = pp.xbow, aiming = x && x.state === 'aim';
    const faceAt = (o) => { const t = vsub(bodyPoint(o, me), me); if (vlen(t) > 1e-3) pp.wantYaw = Math.atan2(t.x, t.z); };
    if (aiming && x.target) faceAt(x.target);
    else if (I.lock) faceAt(I.lock);
    else if (I.face != null) pp.wantYaw = I.face;
    // ---- feet: the stick (world direction, length 0..1), sprint, slower behind a raised shield or while aiming
    let mv = v3(I.mx, 0, I.mz); const mL = vlen(mv); if (mL > 1) mv = vscale(mv, 1 / mL);
    const shieldUp = I.block && pp.hasShield();
    let sp = I.sprint && !shieldUp && !aiming && pp.stamina > 0.1 ? PLAYER.sprintV : PLAYER.walkV;
    if (shieldUp) sp *= PLAYER.blockSlow; if (aiming || (x && x.state === 'reload')) sp *= aiming ? PLAYER.aimSlow : 1;
    if (I.sprint && sp === PLAYER.sprintV && mL > 0.3) pp.rushT = Math.max(pp.rushT ?? 0, 0.1);
    pp.wantV = vscale(mv, sp);
    // a sidestep / void: a quick step the way the stick points (back if it's centred)
    const dz = this.has('dodge');
    if (dz && this.dodgeT <= 0 && pp.state === 'stand' && !(pp.stagger > 0) && pp.stamina > PLAYER.dodgeCost && (!pp.move || pp.move.parry || pp.move.phase === 'recover')) {
      this.take(dz); this.dodgeT = PLAYER.dodgeT; this.dodgeDir = mL > 0.2 ? vnorm(mv) : vscale(fwd, -1);
      pp.stamina -= PLAYER.dodgeCost; this.stats.dodges++;
      if (pp.move && pp.move.parry) pp.move = null;
    }
    if (this.dodgeT > 0) { pp.dodge = Math.max(pp.dodge ?? 0, 0.1); pp.wantV = vscale(this.dodgeDir, PLAYER.dodgeV); }
    // ---- ranged: F aims at the target (it looses itself once the aim is steady, as the AI's does); F again lowers it
    const sh = this.has('shoot');
    if (sh && x && f.weapon && !f.weapon.dropped && f.weapon.def.ranged) {
      if (x.state === 'aim') { this.take(sh); pp.lowerAim(); }
      else if (x.state === 'unspanned') { this.take(sh); x.state = 'reload'; }
      else if (x.state === 'loaded' && tgt && !tgt.down) { if (pp.startAim(tgt)) { this.take(sh); this.stats.shots++; } }
      else if (x.state === 'loaded' && !tgt) this.take(sh);
    }
    // a blow put the half-spanned bow aside: carry on spanning when nobody is close
    if (x && x.state === 'unspanned' && !this.has('strike') && (!tgt || vlen(vsub(bodyPoint(tgt, me), me)) > 2.5)) x.state = 'reload';
    // ---- pick up my own dropped weapon (within reach of where I stand)
    const pk = this.has('pickup');
    if (pk) { this.take(pk); this.pickUp(); }
    // ---- the shield: held, it goes to meet any blow at me that has been visible for PLAYER.react s; strike while it's
    // held is a bash
    if (shieldUp) {
      const th = this.threat(PLAYER.react), om = th && th.puppet.move;
      if (om && (!pp.block || pp.block.vs !== om.id) && pp.startBlock(th)) this.stats.blocks++;
    }
    // ---- a parry (no shield): on the press, against the blow coming at me (or his weapon as it is)
    const pr = this.has('parry');
    if (pr) {
      if (!pp.hasShield() && f.weapon && !f.weapon.dropped) {
        const th = this.threat(0); if (th) f.opponent = th;
        if (pp.canParry() && pp.startParry()) { this.take(pr); this.stats.parries++; }
        if (th && tgt) f.opponent = tgt;
      } else this.take(pr);
    }
    // ---- a blow: the drag / swipe picks its line; on a man on the ground, the downward blow
    const st = this.has('strike');
    if (st && !(this.dodgeT > 0)) {
      if (shieldUp && tgt && pp.canBash()) { if (pp.startBash(tgt)) { this.take(st); this.stats.bashes++; } }
      else if (this.strike(st.line, tgt)) this.take(st);
    }
  }
  // the move for a line: the same move set the AI uses (scaled for body size and weapon)
  moveFor(line, tgt) {
    const f = this.f, set = movesFor(f) || {};
    const me = vflat(f.body.parts.pelvis.pos), d = tgt ? vlen(vsub(bodyPoint(tgt, me), me)) : 9;
    if (tgt && tgt.down && set.down && d < set.down.reach + 0.6) return 'down';
    const names = Object.keys(set).filter((n) => !set[n].down);
    if (line === 'auto' || !FALLBACK[line]) {
      // like the AI's choice in range: a blow that reaches, weighted away from his plate and shield
      const ok = names.filter((n) => d <= set[n].reach + (set[n].adv ? set[n].adv[2] : 0) + 0.25);
      const pool = ok.length ? ok : names;
      if (!tgt) return pool.find((n) => LINE[n] === 'thrust') || pool[0];
      let best = pool[0], bw = -1;
      for (const n of pool) { const w = pickTarget(tgt, set[n], f.weapon ? f.weapon.kind : 'none', () => 0, f).w / set[n].active[0]; if (w > bw) { bw = w; best = n; } }
      return best;
    }
    for (const l of FALLBACK[line]) { const n = names.find((k) => LINE[k] === l); if (n) return n; }
    return names[0];
  }
  strike(line, tgt) {
    const f = this.f, pp = f.puppet;
    if (!f.weapon || f.weapon.dropped || pp.xbowBusy()) return false;
    const name = this.moveFor(line, tgt); if (!name) return false;
    const set = movesFor(f), m = set[name];
    if (!pp.canAct()) return false;
    if (pp.ripostable()) pp.move = null;
    const target = tgt ? (line === 'auto' ? pickTarget(tgt, m, f.weapon.kind, () => 0.5, f).target : m.target) : m.target;
    if (!pp.startMove(name, target)) return false;
    pp.move.player = true; this.stats.blows++;
    return true;
  }
  // my own weapon from the ground: the hand closes on it if it lies within reach (one hand free, not on the ground)
  pickUp() {
    const f = this.f, pp = f.puppet, w = f.weapon;
    if (!w || !w.dropped || f.down || pp.state !== 'stand' || pp.armRuined('R') || pp.move) return false;
    const g = gripPoint(w), me = f.body.parts.pelvis.pos;
    if (vlen(vflat(vsub(g, me))) > PLAYER.pickD * (f.body.hs ?? 1)) { this.tooFar = this.now(); return false; }
    // lift it into the hand (it keeps its turn; the grip's muscles bring it into line, as after any re-grip)
    const hand = f.body.parts.handR, d = vsub(hand.pos, g);
    for (const b of w.bodies) { b.pos = vadd(b.pos, d); b.vel = vscale(hand.vel, 1); b.angVel = v3(); }
    pp.wh = 'R'; w.hand = 'R'; regrip(f);
    pp.settle = Math.max(pp.settle ?? 0, 0.35); this.stats.pickups++;
    return true;
  }
}
