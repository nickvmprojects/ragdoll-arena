// v0.9c crossbows (Nick, Dec 8: "especially crossbows"). A bolt at 48 m/s moves 0.2-0.4 m per step, more than a limb is
// wide, so it is never a solver body (INTELLIGENCE §4u): each bolt is integrated by hand (gravity, a little drag) after
// the world step, and the segment it travelled is tested against every body capsule and every shield plank; the
// nearest hit wins. A hit on a body becomes a pending hit like a blow (src/v6/sim6.js settleHits: the bolt's own mass
// and speed decide the energy, the layers decide the wound: plate turns it, mail and padding slow it, flesh doesn't).
// A hit on a shield bites into the board (wood wear) and sticks there; steel rings it off. Bolts that went in stay
// in the body and are drawn; spent bolts fall and lie on the ground.
//
// The shooter (src/v6/puppet.js xbow*): raises the crossbow to the shoulder, aims at his man's chest with lead for
// his walk and holdover for the drop, and looses once the PHYSICAL stock has been on the aim line for a moment (a
// shaken arm, a blow or a hurried shot misses); then spans it again, bow down at his feet, for ~6 s.
import { closestSegSeg, v3, vadd, vsub, vscale, vdot, vlen, vnorm, vflat, qrot, qconj, clamp } from '../math.js';
import { wearShield } from './shields.js';


// aim: raiseT (s to bring it up), tol (rad: the stock within this of the aim line counts as on it), holdT (s on the
// line before loosing), maxT (s: loose anyway), minD / maxD (m: shooting range), lineW (m: no ally this close to the
// line of fire), leadK (share of his walk the shooter leads), drag (1/m), recoil (share of the bolt's momentum that
// kicks the stock), reload pose and walking speed while spanning (slow), bolt life on the ground / in a body (s)
export const XB = {
  raiseT: 0.45, tol: 0.035, steadyW: 1.0, holdT: 0.18, maxT: 2.2, minD: 2.5, maxD: 25, lineW: 0.6, leadK: 0.8, drag: 0.004, recoil: 0.3,
  corrK: 2, corrMax: 0.6, gripK: 2, gripKp: 50, grip2F: 400, offTone: 0.6, slow: 0.5, groundLife: 20, stuckLife: 1e9, hitR: 0.004, closeD: 1.9, backOff: 6, backV: 0.7, rearGap: 4.5, arcSafe: 1.4, maxErr: 0.2,
  // root-frame keys (1.0-height rig): the guard carry, the aim (butt in the shoulder, cheek on the stock) and the
  // spanning pose (nose down at the feet, bent over it)
  aimH: [-0.15, 1.4, 0.36], aimPole: [-1, -0.2, 0], reloadH: [-0.05, 0.98, 0.34], reloadB: [0.0, -0.82, 0.57], reloadLn: 0.32, reloadDp: 0.07,
};
if (typeof process !== 'undefined' && process.env && process.env.XB) Object.assign(XB, JSON.parse(process.env.XB));
const G = 9.81;
let BOLT_ID = 0;

// the nut (where the bolt sits) and the stock's axis, in the world
export function xbowNut(w) {
  const b = w.bodies[0], ax = qrot(b.q, v3(0, 0, 1));
  return { p: vadd(w.bodies[0].worldPoint(w.gripLb ?? v3(0, 0, 0)), vscale(ax, w.def.ranged.nut)), ax };
}
// a gaussian from the fighter's own rng (Box-Muller)
function gauss(rng) { const u = Math.max(1e-9, rng()), v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

export class Bolts {
  constructor(arena) { this.A = arena; this.fly = []; this.stuck = []; this.stats = { shot: 0, hitBody: 0, hitShield: 0, ground: 0, wound: 0 }; }
  // loose a bolt from f's crossbow along its physical stock (plus the spread), with the stock's own motion
  fire(f, rng) {
    const w = f.weapon, R = w.def.ranged, { p, ax } = xbowNut(w);
    // scatter: two perpendicular deviations of spread (1 sigma)
    const u = vnorm(Math.abs(ax.y) < 0.9 ? v3(-ax.z, 0, ax.x) : v3(1, 0, 0)), vv = vnorm(v3(ax.y * u.z - ax.z * u.y, ax.z * u.x - ax.x * u.z, ax.x * u.y - ax.y * u.x));
    const dir = vnorm(vadd(ax, vadd(vscale(u, gauss(rng) * R.spread), vscale(vv, gauss(rng) * R.spread))));
    // v0.11 a lobbed arrow leaves at the speed the archer chose for the distance (x.shotV), give or take vJit
    const x = f.puppet.xbow, sp0 = x && x.shotV ? x.shotV * (1 + (R.arc ? R.arc.vJit : 0) * gauss(rng)) : R.speed;
    const vel = vadd(vscale(dir, sp0), vscale(w.bodies[0].vel, 0.5)); // (half the stock's own motion: the prod pushes against it)
    const b = { id: ++BOLT_ID, p, v: vel, owner: f, team: f.team, age: 0, m: R.boltMass, live: true, target: x && x.target, from: p, arrow: !!R.arrow, hitV: x && x.shotV && R.arc ? R.arc.hitV : null };
    this.fly.push(b); this.stats.shot++;
    // the stock kicks back a little
    w.bodies[0].applyImpulse(vscale(dir, -R.boltMass * sp0 * XB.recoil * (R.arrow ? 0.3 : 1)), v3());
    return b;
  }
  step(dt) {
    const A = this.A, keep = [];
    for (const b of this.fly) {
      b.age += dt;
      const sp = vlen(b.v);
      b.v = vadd(b.v, v3(-b.v.x * XB.drag * sp * dt, (-G - b.v.y * XB.drag * sp) * dt, -b.v.z * XB.drag * sp * dt));
      const p0 = b.p, p1 = vadd(p0, vscale(b.v, dt));
      let best = null;
      const test = (q0, q1, r, what) => {
        const c = closestSegSeg(p0, p1, q0, q1);
        if (c.d2 < (r + XB.hitR) ** 2 && (!best || c.s < best.s)) best = { s: c.s, c, what, q0, q1, r };
      };
      if (b.live) for (const f of A.fighters) {
        if (f === b.owner && b.age < 0.3) continue;
        // a quick reject: the segment's distance from his pelvis
        const pc = closestSegSeg(p0, p1, f.body.parts.pelvis.pos, f.body.parts.pelvis.pos);
        if (pc.d2 > 2.2 * 2.2) continue;
        for (const pb of Object.values(f.body.parts)) { if (pb.hidden || (f.lost && f.lost.has(pb.userData.part))) continue; const [q0, q1, r] = pb.segment(); test(q0, q1, r, { f, body: pb }); }
        if (f.shield) for (const [q0, q1, r] of f.shield.body.segments()) test(q0, q1, r, { f, body: f.shield.body, shield: true });
      }
      // v0.11 obstacles: a box in the way (nearest hit wins, like a body)
      for (const o of A.world.obstacles) { const t = o.ray(p0, p1); if (t != null && (!best || t < best.s)) best = { s: t, obstacle: o }; }
      // the ground
      // (v0.15 the height of the ground under each end: a hillside in the way stops a flat shot)
      const T = A.world.terrain, g0 = T ? T.h(p0.x, p0.z) : 0, g1 = T ? T.h(p1.x, p1.z) : 0, a0 = p0.y - g0, a1 = p1.y - g1;
      if (a1 <= 0 && (!best || (a0 > 0 && a0 / (a0 - a1) < best.s))) best = { s: a0 > 0 ? a0 / (a0 - a1) : 0, ground: true };
      if (!best) { b.p = p1; if (b.age < 6) keep.push(b); continue; }
      const at = vadd(p0, vscale(vsub(p1, p0), best.s));
      const gAt = T ? T.h(at.x, at.z) : 0;
      if (best.ground) { this.stick(b, null, v3(at.x, gAt + 0.01, at.z)); if (b.live) this.stats.ground++; continue; }
      if (best.obstacle) { this.onObstacle(b, best.obstacle, at); continue; }
      if (!b.live) { this.stick(b, null, v3(at.x, gAt + 0.01, at.z)); continue; } // a spent bolt just drops
      const { f: victim, body, shield } = best.what;
      if (shield) { this.onShield(b, victim, body, at); continue; }
      this.onBody(b, victim, body, at, best);
    }
    this.fly = keep;
    // stuck bolts go after a while (ground) or with a frozen corpse (never)
    if (A.frame % 240 === 0) this.stuck = this.stuck.filter((s) => A.time - s.t < (s.body ? XB.stuckLife : XB.groundLife));
  }
  // a bolt that comes to rest: in a body or board (local frame), or lying on the ground
  stick(b, body, at, dir = null) {
    const d = vnorm(dir ?? b.v);
    if (body) this.stuck.push({ body, lp: body.localPoint(at), ld: qrot(qconj(body.q), d), t: this.A.time, arrow: b.arrow });
    // (v0.11 an arrow that came down steeply stands in the ground at its angle)
    else this.stuck.push({ body: null, p: at, d: b.arrow ? vnorm(v3(d.x, Math.max(d.y, -0.9), d.z)) : vnorm(v3(d.x, 0, d.z)), t: this.A.time, arrow: b.arrow });
  }
  // v0.11 a bolt or arrow on an obstacle: it sticks in wood (drawn there), glances off stone and drops
  onObstacle(b, o, at) {
    if (b.live) this.stats.hitCover = (this.stats.hitCover ?? 0) + 1;
    if (o.mat === 'wood') { this.stuck.push({ body: null, obstacle: o, lp: o.local(vadd(at, vscale(vnorm(b.v), 0.05))), ld: qrot(qconj(o.q), vnorm(b.v)), t: this.A.time, arrow: b.arrow }); return; }
    b.live = false; b.v = vadd(vscale(b.v, -0.12), v3(0, 1.2, 0)); b.p = vsub(at, vscale(vnorm(b.v), 0.02)); this.fly.push(b);
  }
  onShield(b, victim, board, at) {
    const A = this.A, S = victim.shield.def, sp = vlen(vsub(b.v, board.pointVel(vsub(at, board.pos)))), E = 0.5 * b.m * sp * sp;
    this.stats.hitShield++;
    const wear = wearShield(victim, E, true);
    const pp = victim.puppet; if (!victim.down) pp.push(b.m * sp, b.v);
    const steel = S.mat === 'steel';
    if (steel) { b.live = false; b.v = vscale(b.v, -0.15); b.p = at; this.fly.push(b); }
    else this.stick(b, board, vadd(at, vscale(vnorm(b.v), 0.03)));
    pp.boltsOnShield = (pp.boltsOnShield ?? 0) + 1;
    A.emit({ type: 'boltShield', attacker: b.owner, victim, E, covered: !!pp.cover, dist: vlen(vflat(vsub(at, b.from))), text: `${b.owner.name}'s ${b.arrow ? 'arrow' : 'bolt'} ${steel ? 'rings off' : 'thuds into'} ${victim.name}'s ${S.short}${wear ? ', ' + wear : ''}.`, cls: 'sys' });
  }
  onBody(b, victim, body, at, best) {
    const A = this.A;
    const rv = vsub(b.v, body.pointVel(vsub(at, body.pos))), spd = vlen(rv);
    // where the bolt meets the surface (bisect along its path for distance to the axis = radius) and the surface's
    // normal there (from the axis out); the closest points of two crossing lines give no normal
    const { q0, q1, r } = best, P0 = b.p, d = vsub(at, P0);
    const dist = (u) => { const c = closestSegSeg(vadd(P0, vscale(d, u)), vadd(P0, vscale(d, u)), q0, q1); return Math.sqrt(c.d2); };
    let lo = 0, hi = 1;
    if (dist(0) > r) { for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; if (dist(mid) > r) lo = mid; else hi = mid; } }
    const entry = vadd(P0, vscale(d, hi)), ce = closestSegSeg(entry, entry, q0, q1);
    let n = vsub(entry, ce.c2); n = vlen(n) > 1e-5 ? vnorm(n) : vscale(vnorm(rv), -1);
    at = entry;
    const vn = Math.max(0, -vdot(rv, n)), vt = vlen(vsub(rv, vscale(n, -vn))), cos = clamp(vn / Math.max(spd, 1e-3), 0, 1);
    // a glancing bolt carries less into the body (the effective speed falls with the angle; the tangential part slides)
    // (v0.11 a lobbed arrow strikes like a war arrow at the end of a long shot: b.hitV, see combat.js bow)
    const speed = Math.max(spd, b.hitV ?? 0) * Math.sqrt(Math.max(cos, 0.3));
    this.stats.hitBody++;
    A.pending.set('bolt:' + b.id, { t0: A.time, attacker: b.owner, victim, striker: { userData: { bolt: true }, mass: b.m }, struck: body, feature: b.arrow ? 'arrow' : 'bolt', speed, slide: vt, point: at,
      impulse: null, dir: vnorm(rv), bolt: b, boltMass: b.m, dist: vlen(vflat(vsub(at, b.from))) });
    // it stays in if it got through the armour (decided when the hit settles), else it falls away: stick it now and
    // let settleHits drop it (see boltSettled)
    this.stick(b, body, vadd(at, vscale(vnorm(rv), 0.04)), rv);
    b.stuck = this.stuck[this.stuck.length - 1];
  }
  // called by the arena once the hit is resolved: a bolt that didn't get through falls to the ground
  boltSettled(h, r) {
    const through = r && r.effects.some((e) => !e.layer.armor && ['through', 'tear', 'cutbone', 'tearOrgan'].includes(e.effect));
    if (through) { this.stats.wound++; return; }
    const s = h.bolt.stuck; if (!s) return;
    const i = this.stuck.indexOf(s); if (i >= 0) this.stuck.splice(i, 1);
    const at = s.body.worldPoint(s.lp);
    this.fly.push({ ...h.bolt, p: at, v: vadd(vscale(vnorm(h.bolt.v), -3), v3(0, 1, 0)), live: false, age: 0 });
  }
  // world segments to draw: [tail, head] of every bolt in flight or stuck (0.38 m bolt; a stuck one shows its back part)
  drawList() {
    const out = [];
    for (const b of this.fly) { const d = vnorm(b.v), L = b.arrow ? 0.75 : 0.38; out.push([vsub(b.p, vscale(d, L)), b.p, b.arrow]); }
    for (const s of this.stuck) {
      const L = s.arrow ? 0.75 : 0.38;
      if (s.body) { const p = s.body.worldPoint(s.lp), d = qrot(s.body.q, s.ld); out.push([vsub(p, vscale(d, L * 0.7)), p, s.arrow]); }
      else if (s.obstacle) { const p = s.obstacle.world(s.lp), d = qrot(s.obstacle.q, s.ld); out.push([vsub(p, vscale(d, L * 0.7)), p, s.arrow]); }
      else if (s.arrow) out.push([vsub(s.p, vscale(s.d, L * 0.75)), s.p, true]);
      else out.push([vsub(s.p, vscale(s.d, L * 0.5)), vadd(s.p, vscale(s.d, L * 0.5)), s.arrow]);
    }
    return out;
  }
}
