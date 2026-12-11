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
};
export const OB = { bodyR: 0.32, pad: 0.45, look: 2.6, sightH: 1.45 };
if (typeof process !== 'undefined' && process.env && process.env.OB) Object.assign(OB, JSON.parse(process.env.OB));

export function addObstacle(arena, kind, x, z, yaw = 0) {
  const T = OBST[kind], he = v3(...T.he);
  const o = new Obstacle({ pos: v3(x, he.y, z), yaw, he, kind, mat: T.mat, def: T, hp: T.mat === 'wood' ? 1 : null });
  arena.world.obstacles.push(o);
  return o;
}

// battlefield layouts. Placed in the gap between the lines (two sides face each other along z) or round the middle
// (3-4 sides): rows of cover in no man's land, so each side has to come round or over them
export const TERRAIN = { open: 'open field', walls: 'walls', ruins: 'ruins', mantlets: 'mantlets', rocks: 'rocks and crates' };
export function layTerrain(arena, kind, opts = {}) {
  if (!kind || kind === 'open') return;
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
export function pushOut(p, r, obstacles) {
  let q = p, pushed = null;
  for (const o of obstacles) {
    if (o.carried) continue;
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
  const obs = arena.world.obstacles; if (!obs.length) return true;
  for (const o of obs) { if (!o.def.sight) continue; const t = o.ray(a, b); if (t != null && t > 0.02 && t < 0.98) return false; }
  return true;
}
export function canSee(arena, f, o) {
  if (!arena.world.obstacles.length) return true;
  const a = vadd(vflat(f.body.parts.pelvis.pos), v3(0, OB.sightH * f.body.hs, 0)), b = o.body.parts.chest.pos;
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
export function shotClear(arena, a, b) {
  const obs = arena.world.obstacles; if (!obs.length) return true;
  for (const o of obs) { const t = o.ray(a, b, 0.05); if (t != null && t > 0.02 && t < 0.98) return false; }
  return true;
}

// wall following: if walking `want` (m/s, ground) from p runs into a box within OB.look m, slide along its face
// toward the side that keeps closest to the wanted direction
export function steerAround(arena, p, want, mem = null) {
  const obs = arena.world.obstacles, sp = vlen(want); if (!obs.length || sp < 0.05) return want;
  const dir = vscale(want, 1 / sp), end = vadd(p, vscale(dir, OB.look));
  let best = null, bt = 2;
  for (const o of obs) {
    if (o.carried) continue;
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
