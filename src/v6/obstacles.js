// v0.11 obstacles (Nick, Dec 11: "start with obstacles, first static, but be prepared for the scenario where a group
// of characters carry a big obstacle and use it as protection against crossbow fire").
//
// An obstacle is a box (physics.js Obstacle): bodies, weapons and fallen men collide with it; it stops bolts and arrows
// (they stick in wood, glance off stone); it blocks sight (a man behind a wall is not picked as a target and can't be
// shot at directly; an arrow can still be lobbed over a low one); the animated feet and the root are kept out of it
// (a circle of the body's radius against the box, here), and the brain walks round it (wall following, brain6).
//
// Carry-ready: every type has a mass, and the carriable ones (mantlet) list handle points along their back edge and
// how many bearers they need. A carried obstacle will be the same box moved kinematically (Obstacle.vel / setPose)
// by its bearers' hands, so collision, bolts and sight work unchanged. Not built yet (Nick: after static ones are solid).
import { Obstacle } from '../physics.js';
import { v3, vadd, vsub, vscale, vdot, vlen, vflat, qrot, clamp } from '../math.js';

// he: half extents (m); mat: stone (bolts glance off) or wood (they stick, it wears); sight: blocks sight; tall: an
// arrow can't be lobbed over it; carry: { bearers, handles (local points, the back face) }; color for render.js
export const OBST = {
  wall: { name: 'stone wall', he: [1.5, 0.95, 0.28], mat: 'stone', mass: 4000, sight: true, tall: true, color: '#77716a' },
  lowwall: { name: 'low wall', he: [1.3, 0.45, 0.3], mat: 'stone', mass: 1800, sight: false, color: '#7d766c' },
  pillar: { name: 'pillar', he: [0.35, 1.6, 0.35], mat: 'stone', mass: 2500, sight: true, tall: true, color: '#857e74' },
  rock: { name: 'boulder', he: [0.8, 0.6, 0.7], mat: 'stone', mass: 3000, sight: false, color: '#6b675f' },
  crate: { name: 'crate', he: [0.5, 0.5, 0.5], mat: 'wood', mass: 120, sight: false, color: '#8a6a40' },
  // a mantlet: a big wooden board on a frame, propped up (1.9 m wide, 1.75 m tall). Carried by three men behind it
  mantlet: { name: 'mantlet', he: [0.95, 0.875, 0.07], mat: 'wood', mass: 70, sight: true, color: '#9a7646',
    carry: { bearers: 3, handles: [[-0.6, 0.0, -0.15], [0.0, 0.0, -0.15], [0.6, 0.0, -0.15]] } },
  // v0.13 a great mantlet: a wall of planks 3 m wide and 1.9 m tall on a frame, carried by four men at its back, with
  // room for a few more in its shadow
  greatMantlet: { name: 'great mantlet', he: [1.5, 0.95, 0.08], mat: 'wood', mass: 120, sight: true, color: '#94703f',
    carry: { bearers: 4, handles: [[-1.05, 0.0, -0.15], [-0.35, 0.0, -0.15], [0.35, 0.0, -0.15], [1.05, 0.0, -0.15]] } },
};
export const OB = { bodyR: 0.32, pad: 0.45, look: 2.6, sightH: 1.45 };
if (typeof process !== 'undefined' && process.env && process.env.OB) Object.assign(OB, JSON.parse(process.env.OB));

export function addObstacle(arena, kind, x, z, yaw = 0) {
  const T = OBST[kind], he = v3(...T.he);
  const o = new Obstacle({ pos: v3(x, he.y + baseH(arena.world, x, z, he, yaw), z), yaw, he, kind, mat: T.mat, def: T, hp: T.mat === 'wood' ? 1 : null });
  arena.world.obstacles.push(o);
  return o;
}

// v0.15 on terrain a box sits on the lowest ground under its footprint (sunk into the rest)
export function baseH(world, x, z, he, yaw) {
  const T = world.terrain; if (!T) return 0;
  const c = Math.cos(yaw), s = Math.sin(yaw); let lo = T.h(x, z);
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) { const lx = a * he.x, lz = b * he.z; lo = Math.min(lo, T.h(x + lx * c + lz * s, z - lx * s + lz * c)); }
  return lo;
}
// battlefield layouts. Placed in the gap between the lines (two sides face each other along z) or round the middle
// (3-4 sides): rows of cover in no man's land, so each side has to come round or over them
export const TERRAIN = { open: 'open field', walls: 'walls', ruins: 'ruins', mantlets: 'mantlets', carried: 'carried mantlets', rocks: 'rocks and crates' };
export function layTerrain(arena, kind, opts = {}) {
  if (!kind || kind === 'open') return;
  // v0.13 every side with men enough carries a mantlet into the fight (the men nearest the middle of its line)
  if (kind === 'carried') { const teams = [...new Set(arena.fighters.map((f) => f.team))]; for (const t of teams) makeCrew(arena, t, 7); return; }
  const K = opts.sides ?? 2, gap = opts.gap ?? 8, wide = Math.max(4, (opts.width ?? 8) / 2), rng = arena.rng;
  const add = (k, x, z, yaw = 0) => addObstacle(arena, k, x, z, yaw);
  if (K <= 2) {
    if (kind === 'walls') { for (let x = -wide; x <= wide + 0.1; x += 4.4) add(rng() < 0.5 ? 'wall' : 'lowwall', x + rng.range(-0.4, 0.4), rng.range(-0.6, 0.6), rng.range(-0.15, 0.15)); }
    else if (kind === 'mantlets') { // a mantlet a little in front of each line, facing the enemy (cover for the crossbows behind)
      for (const s of [-1, 1]) for (let x = -wide + 1.5; x <= wide - 1.4; x += 3.6) add('mantlet', x + rng.range(-0.3, 0.3), s * (gap / 2 - 1.6), s < 0 ? 0 : Math.PI);
    } else if (kind === 'ruins') {
      for (let i = 0; i < Math.round(wide * 0.9) + 2; i++) add(['pillar', 'lowwall', 'crate', 'pillar', 'wall'][i % 5], rng.range(-wide, wide), rng.range(-gap * 0.28, gap * 0.28), rng.range(0, Math.PI));
    } else if (kind === 'rocks') {
      for (let i = 0; i < Math.round(wide * 0.8) + 2; i++) add(i % 2 ? 'rock' : 'crate', rng.range(-wide, wide), rng.range(-gap * 0.3, gap * 0.3), rng.range(0, Math.PI));
    }
  } else { // round the middle: a ring of cover between the sides, a pillar in the centre
    const R = Math.max(2.2, (opts.radius ?? 6) * 0.45);
    add('pillar', 0, 0);
    const n = kind === 'ruins' ? 2 * K : K;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * (i + 0.5)) / n, k = kind === 'walls' ? (i % 2 ? 'lowwall' : 'wall') : kind === 'mantlets' ? 'mantlet' : kind === 'rocks' ? (i % 2 ? 'rock' : 'crate') : ['pillar', 'lowwall', 'crate'][i % 3];
      add(k, -R * Math.sin(a), -R * Math.cos(a), a + Math.PI / 2);
    }
  }
}

// keep a ground point (the root) out of every box, the body's radius away; returns the push (to cancel velocity into it)
export function pushOut(p, r, obstacles, f = null) {
  let q = p, pushed = null;
  for (const o of obstacles) {
    if (o.carried && (!f || f.crew === o.carried)) continue; // (v0.13 a carried board: its own crew walk at it; others are kept out)
    const l = o.local(q), h = o.he, ex = Math.abs(l.x) - h.x - r, ez = Math.abs(l.z) - h.z - r;
    if (ex >= 0 || ez >= 0) continue;
    // corners: round them (a circle against the box's footprint)
    const cx = clamp(l.x, -h.x, h.x), cz = clamp(l.z, -h.z, h.z), dx = l.x - cx, dz = l.z - cz, d = Math.hypot(dx, dz);
    let nl;
    if (d > 1e-6 && (Math.abs(l.x) > h.x || Math.abs(l.z) > h.z)) { if (d >= r) continue; nl = v3((dx / d) * (r - d), 0, (dz / d) * (r - d)); }
    else nl = ex > ez ? v3(Math.sign(l.x || 1) * -ex, 0, 0) : v3(0, 0, Math.sign(l.z || 1) * -ez);
    const nw = qrot(o.q, nl);
    q = vadd(q, nw); pushed = pushed ? vadd(pushed, nw) : nw;
  }
  return { p: q, pushed };
}

// is the sight line between two points clear of sight-blocking boxes?
export function seeLine(arena, a, b) {
  const T = arena.world.terrain; if (T && T.relief && T.ray(a, b) != null) return false; // (v0.15 a hill crest between)
  const obs = arena.world.obstacles; if (!obs.length) return true;
  for (const o of obs) { if (!o.def.sight) continue; const t = o.ray(a, b); if (t != null && t > 0.02 && t < 0.98) return false; }
  return true;
}
export function canSee(arena, f, o) {
  const T = arena.world.terrain;
  if (!arena.world.obstacles.length && !(T && T.relief)) return true;
  const a = vadd(vflat(f.body.parts.pelvis.pos), v3(0, OB.sightH * f.body.hs + f.puppet.gy, 0)), b = T && T.relief ? o.body.parts.head.pos : o.body.parts.chest.pos;
  return seeLine(arena, a, b);
}
// can an arrow be lobbed from a to b at elevation th? (two straight legs through the arc's top; tall boxes only)
export function lobClear(arena, a, b, th) {
  const obs = arena.world.obstacles; if (!obs.length) return true;
  const mid = vscale(vadd(a, b), 0.5), D = vlen(vflat(vsub(b, a))), top = vadd(mid, v3(0, D * Math.tan(th) / 4, 0));
  for (const o of obs) { if (!o.def.tall) continue; for (const [p, q] of [[a, top], [top, b]]) { const t = o.ray(p, q); if (t != null && t > 0.02 && t < 0.98) return false; } }
  return true;
}
// a flat shot (crossbow, close bow shot): is the line clear of every box? (cover of any height stops a bolt)
export function shotClear(arena, a, b, ignore = null) {
  const T = arena.world.terrain; if (T && T.relief && T.ray(a, b, 0.4) != null) return false; // (v0.15 the ground in the way)
  const obs = arena.world.obstacles; if (!obs.length) return true;
  for (const o of obs) { if (o === ignore) continue; const t = o.ray(a, b, 0.05); if (t != null && t > 0.02 && t < 0.98) return false; }
  return true;
}

// wall following: if walking `want` (m/s, ground) from p runs into a box within OB.look m, slide along its face
// toward the side that keeps closest to the wanted direction
export function steerAround(arena, p, want, mem = null, f = null) {
  const obs = arena.world.obstacles, sp = vlen(want); if (!obs.length || sp < 0.05) return want;
  const dir = vscale(want, 1 / sp), end = vadd(p, vscale(dir, OB.look));
  let best = null, bt = 2;
  for (const o of obs) {
    if (o.carried && (!f || f.crew === o.carried)) continue;
    const t = o.ray(v3(p.x, 0.3, p.z), v3(end.x, 0.3, end.z), OB.pad + OB.bodyR - 0.1);
    if (t != null && t < bt) { bt = t; best = o; }
  }
  if (!best) return want;
  // the face we would meet: from the box's centre toward me, in its frame
  const l = best.local(p), h = best.he, ux = Math.abs(l.x) / (h.x + 0.01), uz = Math.abs(l.z) / (h.z + 0.01);
  const nL = ux > uz ? v3(Math.sign(l.x || 1), 0, 0) : v3(0, 0, Math.sign(l.z || 1)), n = qrot(best.q, nL);
  let t = v3(-n.z, 0, n.x);
  // which way round: kept per box once chosen (else it dithers when walking straight at a face); first choice: the way
  // the wanted direction leans, or (head on) toward the nearer end of the face
  let sgn = mem && mem.o === best ? mem.s : 0;
  if (!sgn) {
    const dd = vdot(t, dir);
    if (Math.abs(dd) > 0.25) sgn = Math.sign(dd);
    else { const along = ux > uz ? l.z : l.x, tl = ux > uz ? v3(0, 0, 1) : v3(1, 0, 0); sgn = Math.sign(vdot(qrot(best.q, tl), t) * (along || 1)); }
    if (mem) { mem.o = best; mem.s = sgn; }
  }
  t = vscale(t, sgn);
  // (keep a little of the wanted direction once clear of the corner, and lean off the face as it gets close)
  const close = clamp(1 - bt, 0, 1);
  const out = vadd(vscale(t, 0.85 + 0.15 * close), vscale(n, 0.25 * close));
  const L = vlen(out);
  return vscale(out, sp / L);
}

// ---------------------------------------------------------------- v0.13 the carried mantlet (a pavise wall)
// Nick: "a group of characters carry a big obstacle and use it as protection against crossbow fire". A crew: bearers
// (3, at the handles on its back face) walk it toward the enemy at a slow, steady pace, and followers walk in its
// shadow behind them. The board is the same Obstacle, moved kinematically: it still stops bolts and arrows (they stay
// stuck in it as it moves), blocks sight and shoves men in its way (gently: contactF). It waits for a bearer who has
// fallen behind; it is thrown down when the enemy is close (or too few bearers are left standing), and then the crew
// fight as anyone else, the board left standing as cover.
export const CARRY = { v: 0.8, turn: 0.5, back: 0.5, lift: 0.08, setD: 2.6, lagSlow: 0.3, lagStop: 0.9, followBack: 0.8, followGap: 0.66, formT: 7, formD: 0.6, pushF: 1500 };
// bearers' guard while carrying: the off hand forward on the board's handle, the weapon held upright by the side
export const CARRY_GUARD = { h: [-0.2, 1.02, 0.18], b: [0.05, 0.98, 0.15], l: [0.18, 1.12, 0.38], tw: 0.0, ln: 0.04, pole: [-0.7, -1, -0.3] };
export class MantletCrew {
  constructor(arena, o, bearers, followers = []) {
    this.A = arena; this.o = o; this.bearers = bearers; this.followers = followers; this.state = 'form'; this.t = 0;
    this.yaw = o.yaw; this.v = 0;
    o.carried = this; o.contactF = CARRY.pushF;
    o.crewGroups = new Set([...bearers, ...followers].flatMap((f) => [f.body.parts.pelvis.group, ...(f.weapon ? f.weapon.bodies.map((b) => b.group) : []), ...(f.shield ? [f.shield.body.group] : [])]));
    for (const f of bearers) { f.crew = this; f.puppet.carryGuard = CARRY_GUARD; }
    for (const f of followers) f.crew = this;
    o.setPose(v3(o.pos.x, o.he.y + CARRY.lift + baseH(arena.world, o.pos.x, o.pos.z, o.he, o.yaw), o.pos.z), o.yaw);
  }
  // a crew member's spot (ground point) behind the board
  slot(f) {
    const o = this.o, hs = f.body.hs ?? 1, i = this.bearers.indexOf(f);
    if (i >= 0) { const hx = o.def.carry.handles[i % o.def.carry.handles.length][0]; return o.world(v3(hx, -o.pos.y, -(o.he.z + CARRY.back * hs))); }
    const per = Math.max(2, o.def.carry.bearers - 1), j = this.followers.indexOf(f), n = Math.max(1, this.followers.length), row = Math.floor(j / per), k = j % per, m = Math.min(per, n - row * per);
    const x = (k - (m - 1) / 2) * CARRY.followGap;
    return o.world(v3(x, -o.pos.y, -(o.he.z + CARRY.back + CARRY.followBack * (row + 1))));
  }
  standing() { return this.bearers.filter((f) => !f.out && !f.down); }
  update(dt) {
    const o = this.o, A = this.A; this.t += dt;
    // forming up: everyone to his spot first (or a few seconds at most)
    if (this.state === 'form') {
      const all = [...this.bearers, ...this.followers].filter((f) => !f.out && !f.down);
      if (this.t > CARRY.formT || all.every((f) => vlen(vsub(vflat(f.puppet.root.p), this.slot(f))) < CARRY.formD)) { this.state = 'carry'; this.A.emit({ type: 'mantlet', who: this.bearers[0].name, text: `${this.bearers[0].name}'s crew lift the ${o.def.name} and advance behind it.`, cls: 'sys' }); }
      return;
    }
    if (this.state !== 'carry') return;
    const up = this.standing();
    if (up.length < 2) return this.setDown(up.length ? 'dropped' : 'lost');
    const foes = A.foesOf(up[0]).filter((x) => !x.out);
    if (!foes.length) return this.setDown('done');
    const fwd = v3(Math.sin(this.yaw), 0, Math.cos(this.yaw)), front = vadd(vflat(o.pos), vscale(fwd, o.he.z));
    // the nearest foe (to the board's front)
    let near = null, dN = 1e9;
    for (const x of foes) { const d = vlen(vsub(vflat(x.body.parts.pelvis.pos), front)); if (d < dN) { dN = d; near = x; } }
    if (dN < CARRY.setD) return this.setDown('reached', near);
    // head for the nearest standing shooter if any (that is what the board is for), else the nearest foe
    const shooters = foes.filter((x) => x.puppet.xbow && !x.down);
    const goal = (shooters.length ? shooters : foes).reduce((a, b) => (vlen(vsub(vflat(a.body.parts.pelvis.pos), front)) < vlen(vsub(vflat(b.body.parts.pelvis.pos), front)) ? a : b));
    const to = vsub(vflat(goal.body.parts.pelvis.pos), vflat(o.pos)), want = Math.atan2(to.x, to.z);
    const dy = wrapA(want - this.yaw);
    this.yaw = wrapA(this.yaw + clamp(dy, -CARRY.turn * dt, CARRY.turn * dt));
    // wait for the slowest bearer (a man who fell or was shoved off his handle)
    const lag = Math.max(...up.map((f) => vlen(vsub(vflat(f.puppet.root.p), this.slot(f)))));
    const k = clamp(1 - (lag - CARRY.lagSlow) / (CARRY.lagStop - CARRY.lagSlow), 0, 1) * (Math.abs(dy) < 0.5 ? 1 : 0.35);
    this.v += (CARRY.v * k - this.v) * Math.min(1, dt * 2);
    const nf = v3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const p = vadd(o.pos, vscale(nf, this.v * dt));
    o.vel = vscale(nf, this.v); o.angVel = v3(0, clamp(dy, -CARRY.turn, CARRY.turn), 0);
    o.setPose(v3(p.x, o.he.y + CARRY.lift + baseH(this.A.world, p.x, p.z, o.he, this.yaw), p.z), this.yaw);
  }
  // the board goes down where it is (left standing as cover); the crew are free
  setDown(why, foe) {
    const o = this.o; this.state = 'set';
    o.carried = null; o.crewGroups = null; o.vel = v3(); o.angVel = v3();
    o.setPose(v3(o.pos.x, o.he.y + baseH(this.A.world, o.pos.x, o.pos.z, o.he, this.yaw), o.pos.z), this.yaw);
    for (const f of [...this.bearers, ...this.followers]) { f.crew = null; f.puppet.carryGuard = null; if (f.brain) f.brain.t = 0; }
    const who = this.bearers[0];
    if (why === 'reached' || why === 'dropped') this.A.emit({ type: 'mantlet', who: who.name, text: why === 'reached' ? `${who.name}'s crew throw down their mantlet before ${foe.name} and charge!` : `${who.name}'s crew drop their mantlet: too few are left to carry it.`, cls: 'warn' });
  }
  // the brain of a crew member while it is carried: hold his spot, face the way it goes (true: nothing else to decide)
  drive(f) {
    if ((this.state !== 'carry' && this.state !== 'form') || f.down || f.out) return false;
    const pp = f.puppet, me = vflat(f.body.parts.pelvis.pos), s = this.slot(f), d = vsub(s, me), D = vlen(d);
    // (far from his spot: walk there facing it, a man sidesteps slowly; close: face the way the board goes)
    pp.wantYaw = D > 0.7 ? Math.atan2(d.x, d.z) : this.yaw;
    const carryV = vscale(v3(Math.sin(this.yaw), 0, Math.cos(this.yaw)), this.v);
    const fix = D > 0.03 ? vscale(d, Math.min(1.6, D * 3) / D) : v3();
    pp.wantV = vadd(carryV, fix);
    if (this.bearers.includes(f)) pp.carryGuard = CARRY_GUARD;
    return true;
  }
}
const wrapA = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

// a crew with its board: the side's men nearest the middle of its line carry it (3) and the rest of `n` walk behind
export function makeCrew(arena, team, n = 99) {
  const men = arena.fighters.filter((f) => f.team === team && !f.creature && !(f.puppet && f.puppet.xbow) && !f.reserve);
  const foes = arena.fighters.filter((f) => f.team !== team);
  if (men.length < 3 || !foes.length) return null;
  const c = (fs) => vscale(fs.reduce((a, f) => vadd(a, vflat(f.body.parts.pelvis.pos)), v3()), 1 / fs.length);
  const mine = c(men), theirs = c(foes), dir = vsub(theirs, mine), D = vlen(dir), u = vscale(dir, 1 / D);
  const yaw = Math.atan2(u.x, u.z), at = vadd(mine, vscale(u, 1.1));
  const kind = men.length >= 6 ? 'greatMantlet' : 'mantlet', nb = OBST[kind].carry.bearers;
  const o = addObstacle(arena, kind, at.x, at.z, yaw);
  const byD = men.slice().sort((a, b) => vlen(vsub(vflat(a.body.parts.pelvis.pos), at)) - vlen(vsub(vflat(b.body.parts.pelvis.pos), at)));
  const bearers = byD.slice(0, nb).sort((a, b) => vdot(vsub(vflat(a.body.parts.pelvis.pos), at), v3(u.z, 0, -u.x)) - vdot(vsub(vflat(b.body.parts.pelvis.pos), at), v3(u.z, 0, -u.x)));
  const crew = new MantletCrew(arena, o, bearers, byD.slice(nb, nb + Math.max(0, n - nb)));
  (arena.crews ??= []).push(crew);
  // (at the start the crew stand formed up behind it: everyone shifted to his spot, body, weapon, feet and all)
  if (arena.time === 0) for (const f of [...crew.bearers, ...crew.followers]) {
    const d = vsub(crew.slot(f), vflat(f.body.parts.pelvis.pos)), pp = f.puppet;
    const mv = (b) => { b.pos = vadd(b.pos, d); b.updateDerived && b.updateDerived(); };
    for (const b of Object.values(f.body.parts)) mv(b);
    if (f.weapon) for (const b of f.weapon.bodies) mv(b);
    if (f.shield) mv(f.shield.body);
    if (pp) { pp.root.p = vadd(pp.root.p, d); pp.root.yaw = yaw; pp.wantYaw = yaw; for (const s of ['L', 'R']) if (pp.feet && pp.feet[s]) pp.feet[s].p = vadd(pp.feet[s].p, d); if (pp.rigPelvis) pp.rigPelvis = vadd(pp.rigPelvis, d); }
  }
  return crew;
}
