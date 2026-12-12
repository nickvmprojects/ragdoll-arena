// v0.15 rugged terrain (Nick, Dec 12: "make terrain more rugged": slopes and hills, rough ground, ledges and ditches,
// pathing that weighs slope and roughness).
//
// A height map (metres, a grid of TER.cell) with a ground kind per cell. Everything that used to stand on y = 0 asks
// it instead: the physics' ground contacts (height and normal), the stepping feet (planted at the ground's height and
// tilted to it), the pelvis (carried over the lower foot), get-ups, creature legs, bolts and arrows hitting the ground,
// obstacles set on it, sight lines over hill crests, the renderer and the cameras. With no terrain (land 'flat') the
// world has none and every fight runs exactly as before.
//
// Ground kinds: firm, mud (slow, poor footing), rubble (slow, a step on it at speed can trip), scree (loose stones:
// poor footing, slides you downhill). Slopes: uphill is slower, downhill a little quicker; a blow that pushes a man
// downhill takes more of his balance, one that pushes him uphill less; the higher man reaches a little further down.
// Grades: up to TER.walk anything walks; banks up to TER.climb men scramble up slowly (creatures and charging beasts
// can't: a bank stops a charge); anything steeper is a ledge: nobody climbs it, and stepping off one deeper than
// TER.dropFall is a fall. The AI (brain6 / creatures.js) steers by cost and finds a way round with A* on a 1 m grid.
import { v3, vadd, vsub, vscale, vlen, vnorm, vflat, clamp, makeRng } from '../math.js';

export const TER = {
  cell: 0.5, ext: 44, navCell: 1,
  walk: 0.75, climb: 1.3, beastClimb: 0.55, beastDown: 0.8, dropFall: 0.55,
  upSlow: 1.1, downFast: 0.3, minSpeed: 0.35, scrambleV: 0.3,
  slopeFoot: 0.3, footMin: 0.62, downhillHit: 1.0, uphillHit: 0.45, highReach: 0.3, highStab: 0.45, highJ: 0.15, lowJ: 0.35,
  look: 1.4, fan: [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.8, -1.8], bendD: 2.6,
  pathEvery: 0.8, pathMax: 6000, slideK: 0.35,
};
if (typeof process !== 'undefined' && process.env && process.env.TER) Object.assign(TER, JSON.parse(process.env.TER));

// ground kinds (index = the value in the kind grid)
export const GROUNDS = [
  { key: 'firm', name: 'firm ground', speed: 1, foot: 1, cost: 0 },
  { key: 'mud', name: 'mud', speed: 0.6, foot: 0.82, stepT: 1.3, suck: 0.006, cost: 1.4, color: '#3a2a1b' },
  { key: 'rubble', name: 'rubble', speed: 0.72, foot: 0.88, trip: 0.03, cost: 1.0, color: '#625a52' },
  { key: 'scree', name: 'scree', speed: 0.82, foot: 0.78, slide: 1, trip: 0.015, cost: 0.9, color: '#8a8478' },
];
export const LANDS = { flat: 'flat ground', hills: 'rolling hills', hill: 'a hill in the middle', hillside: 'a hillside (one side above)', ditch: 'a ditch with crossings', ledge: 'a raised terrace with ramps', rough: 'mud, rubble and scree', rugged: 'rugged (all of it)' };

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function hash(i, j, s) { let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 982451653)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function noise(x, z, s) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j, u = fx * fx * (3 - 2 * fx), w = fz * fz * (3 - 2 * fz);
  const a = hash(i, j, s), b = hash(i + 1, j, s), c = hash(i, j + 1, s), d = hash(i + 1, j + 1, s);
  return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
}
const fbm = (x, z, s, o = 3) => { let t = 0, a = 1, n = 0; for (let k = 0; k < o; k++) { t += a * noise(x, z, s + k * 17); n += a; a *= 0.5; x *= 2.03; z *= 2.03; } return t / n; };

export class Terrain {
  // kind: a LANDS key; o: { sides, gap, width, radius } as the arena lays its lines (two sides face along z)
  constructor(kind, seed, o = {}) {
    this.kind = kind; this.relief = kind !== 'rough'; this.seed = seed;
    const c = TER.cell, E = TER.ext, N = Math.round(2 * E / c) + 1;
    this.N = N; this.c = c; this.E = E;
    this.H = new Float32Array(N * N); this.G = new Uint8Array(N * N);
    const rng = makeRng(seed * 7919 + 13), S = (seed * 131 + 7) | 0;
    const K = o.sides ?? 2, gap = o.gap ?? 4.5, wide = Math.max(6, (o.width ?? 10) / 2), R = o.radius ?? 0;
    const hf = HEIGHTS[kind] ? HEIGHTS[kind](rng, S, { K, gap, wide, R }) : () => 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) this.H[j * N + i] = hf(-E + i * c, -E + j * c);
    // ground kinds: by noise, by slope (scree on steep ground) and by hollows (mud), per land
    const gf = GROUND_FN[kind] ? GROUND_FN[kind](rng, S, { K, gap, wide, R }) : null;
    if (gf) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = -E + i * c, z = -E + j * c, g = this.gradAt(i, j); this.G[j * N + i] = gf(x, z, this.H[j * N + i], Math.hypot(g.x, g.z)); }
    this.lo = Math.min(...this.H); this.hi = Math.max(...this.H);
    this.nav = {};
  }
  gradAt(i, j) {
    const N = this.N, H = this.H, c = this.c, i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(N - 1, j + 1);
    return { x: (H[j * N + i1] - H[j * N + i0]) / ((i1 - i0) * c), z: (H[j1 * N + i] - H[j0 * N + i]) / ((j1 - j0) * c) };
  }
  // height at (x, z): bilinear in the cell
  h(x, z) {
    const N = this.N, c = this.c;
    let fx = (x + this.E) / c, fz = (z + this.E) / c;
    fx = fx < 0 ? 0 : fx > N - 1.001 ? N - 1.001 : fx; fz = fz < 0 ? 0 : fz > N - 1.001 ? N - 1.001 : fz;
    const i = fx | 0, j = fz | 0, u = fx - i, w = fz - j, H = this.H, k = j * N + i;
    return (H[k] * (1 - u) + H[k + 1] * u) * (1 - w) + (H[k + N] * (1 - u) + H[k + N + 1] * u) * w;
  }
  // the slope (dh/dx, dh/dz) at (x, z), over d m either side
  grad(x, z, d = 0.25) { return { x: (this.h(x + d, z) - this.h(x - d, z)) / (2 * d), z: (this.h(x, z + d) - this.h(x, z - d)) / (2 * d) }; }
  normal(x, z) { const g = this.grad(x, z, 0.2); return vnorm(v3(-g.x, 1, -g.z)); }
  // ground kind at (x, z)
  ground(x, z) {
    const N = this.N, i = clamp(Math.round((x + this.E) / this.c), 0, N - 1), j = clamp(Math.round((z + this.E) / this.c), 0, N - 1);
    return GROUNDS[this.G[j * N + i]];
  }
  // grade along a horizontal unit direction d from p, over L m (rise / run; + is uphill)
  gradeAlong(p, d, L = 0.35) { return (this.h(p.x + d.x * L, p.z + d.z * L) - this.h(p.x, p.z)) / L; }
  // the steepest climb and drop met walking from a to b (sampled every 0.25 m), and the deepest step down
  profile(a, b) {
    const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz), n = Math.max(1, Math.ceil(L / 0.25));
    let up = 0, down = 0, h0 = this.h(a.x, a.z), prev = h0, drop = 0, run = h0;
    for (let k = 1; k <= n; k++) {
      const t = k / n, hk = this.h(a.x + dx * t, a.z + dz * t), g = (hk - prev) / (L / n);
      if (g > up) up = g; if (-g > down) down = -g;
      // a drop: how far the ground falls over a run of steep (ledge) cells
      if (-g > TER.climb) { drop = Math.max(drop, run - hk); } else run = hk;
      prev = hk;
    }
    return { up, down, drop, rise: prev - h0, L };
  }
  // can a walker of this kind ('man' or 'beast') go straight from a to b?
  passable(a, b, who = 'man') {
    const p = this.profile(a, b);
    if (who === 'beast') return p.up <= TER.beastClimb && p.down <= TER.beastDown; // (a beast won't go down what it can't climb back)
    return p.up <= TER.climb && !(p.drop > TER.dropFall);
  }
  // first t in (0, 1) where the segment a -> b goes under the ground (sight lines over crests), or null
  ray(a, b, step = 0.5) {
    if (!this.relief) return null;
    const L = vlen(vflat(vsub(b, a))), n = Math.max(2, Math.ceil(L / step));
    for (let k = 1; k < n; k++) { const t = k / n, p = vadd(a, vscale(vsub(b, a), t)); if (p.y < this.h(p.x, p.z) - 0.02) return t; }
    return null;
  }
  // ---------------------------------------------------------------- pathing: A* on a coarse grid
  // edges between neighbouring nav nodes: blocked (too steep up, or off a ledge) or a cost (length x slope and ground)
  navFor(who) {
    if (this.nav[who]) return this.nav[who];
    const c = TER.navCell, E = this.E, M = Math.round(2 * E / c) + 1, D = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    const cost = new Float32Array(M * M * 8);
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
      const a = v3(-E + i * c, 0, -E + j * c);
      for (let d = 0; d < 8; d++) {
        const ii = i + D[d][0], jj = j + D[d][1], k = (j * M + i) * 8 + d;
        if (ii < 0 || jj < 0 || ii >= M || jj >= M) { cost[k] = Infinity; continue; }
        const b = v3(-E + ii * c, 0, -E + jj * c);
        cost[k] = this.edgeCost(a, b, who);
      }
    }
    return (this.nav[who] = { M, c, D, cost });
  }
  edgeCost(a, b, who) {
    const p = this.profile(a, b);
    if (who === 'beast' ? p.up > TER.beastClimb || p.down > TER.beastDown : p.up > TER.climb || p.drop > TER.dropFall) return Infinity;
    const g = this.ground((a.x + b.x) / 2, (a.z + b.z) / 2);
    let k = 1 + 1.5 * Math.max(0, p.rise / p.L) + 0.4 * Math.max(0, -p.rise / p.L) + g.cost;
    if (p.up > TER.walk) k += 4; // a scramble up a bank
    if (p.down > TER.climb) k += 3; // down a steep bank
    return p.L * k;
  }
  // a path from a to b for a walker: an array of points (the first after a), or null when there is none
  path(a, b, who = 'man') {
    const nv = this.navFor(who), { M, c, D, cost } = nv, E = this.E;
    const idx = (p) => clamp(Math.round((p.z + E) / c), 0, M - 1) * M + clamp(Math.round((p.x + E) / c), 0, M - 1);
    const s = idx(a), t = idx(b);
    if (s === t) return [b];
    const g = new Float32Array(M * M).fill(Infinity), from = new Int32Array(M * M).fill(-1), shut = new Uint8Array(M * M);
    const tx = t % M, tz = (t / M) | 0, hh = (k) => Math.hypot((k % M) - tx, ((k / M) | 0) - tz) * c;
    // binary heap of [f, node]
    const heap = []; const push = (f, k) => { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    g[s] = 0; push(hh(s), s);
    let n = 0, found = false;
    while (heap.length && n++ < TER.pathMax) {
      const [, k] = pop(); if (shut[k]) continue; shut[k] = 1;
      if (k === t) { found = true; break; }
      const i = k % M, j = (k / M) | 0;
      for (let d = 0; d < 8; d++) {
        const e = cost[k * 8 + d]; if (e === Infinity) continue;
        const kk = (j + D[d][1]) * M + i + D[d][0]; if (shut[kk]) continue;
        const ng = g[k] + e; if (ng < g[kk]) { g[kk] = ng; from[kk] = k; push(ng + hh(kk), kk); }
      }
    }
    if (!found) return null;
    const pts = []; for (let k = t; k !== s && k >= 0; k = from[k]) pts.push(v3(-E + (k % M) * c, 0, -E + ((k / M) | 0) * c));
    pts.reverse(); pts[pts.length - 1] = v3(b.x, 0, b.z);
    return pts;
  }
}

// ---------------------------------------------------------------- the lands
// Two sides stand along x facing each other across z (side 0 at -z); 3-4 sides on a ring of radius R round (0, 0).
const HEIGHTS = {
  hills: (rng, S) => (x, z) => 2.4 * (fbm(x / 9 + 3.1, z / 9 - 1.7, S, 3) - 0.5) + 0.5 * (noise(x / 3.2, z / 3.2, S + 5) - 0.5),
  hill: (rng, S) => { const h = rng.range(2.0, 2.4), r = rng.range(3.6, 4.2); return (x, z) => h * Math.exp(-(x * x + z * z) / (2 * r * r)) + 0.25 * (noise(x / 3, z / 3, S) - 0.5); },
  // side 1 (+z) stands up the slope: 2.6 m higher over ~8 m (about 25 degrees in the middle)
  hillside: (rng, S, o) => (x, z) => { if (o.K > 2) return HEIGHTS.hill(rng, S, o)(x, z); const zz = z + 0.6 * (noise(x / 6, 0.5, S) - 0.5); return 2.6 * smooth(-3.5, 4.5, zz) + 0.2 * (noise(x / 3, z / 3, S + 1) - 0.5); },
  // a ditch across no man's land: 1.2 m deep, banks of about 48 degrees, crossings filled in
  ditch: (rng, S, o) => {
    const xs = [];
    // (one crossing off to a side on a narrow field, so the ditch lies right between the lines; more on a wide one)
    const n = o.K > 2 ? o.K : Math.max(1, Math.round(o.wide / 7));
    for (let k = 0; k < n; k++) xs.push(o.K > 2 ? (2 * Math.PI * (k + 0.5)) / o.K : n === 1 ? (rng() < 0.5 ? -1 : 1) * o.wide * rng.range(0.5, 0.75) : -o.wide + (2 * o.wide) * (k + 0.5) / n + rng.range(-1, 1));
    return (x, z) => {
      let d, cross;
      if (o.K > 2) { const r = Math.hypot(x, z), a = Math.atan2(-x, -z); d = Math.abs(r - Math.max(2.6, o.R * 0.55)); cross = Math.min(...xs.map((b) => { let q = Math.abs(a - b) % (2 * Math.PI); if (q > Math.PI) q = 2 * Math.PI - q; return q * r; })); }
      else { d = Math.abs(z - 0.5 * (noise(x / 7, 0.3, S) - 0.5)); cross = Math.min(...xs.map((b) => Math.abs(x - b))); }
      // (banks nearly straight: a smoothstep's middle would be half again as steep as its average, a ledge)
      const bank = 0.75 * clamp((d - 0.6) / 1.25, 0, 1) + 0.25 * smooth(0.6, 1.85, d);
      const depth = 1.2 * (1 - bank) * smooth(1.2, 2.2, cross);
      return -depth + 0.12 * (noise(x / 2.5, z / 2.5, S + 2) - 0.5);
    };
  },
  // a terrace 1.1 m up with a near-vertical face, reached by ramps (side 1 / the middle stands on it)
  ledge: (rng, S, o) => {
    const n = o.K > 2 ? o.K : 2, ramps = [];
    for (let k = 0; k < n; k++) ramps.push(o.K > 2 ? (2 * Math.PI * k) / o.K : (k ? 1 : -1) * o.wide * rng.range(0.45, 0.7));
    return (x, z) => {
      let up, rampU = 0;
      if (o.K > 2) {
        const r = Math.hypot(x, z), a = Math.atan2(-x, -z), Rm = Math.max(2.4, o.R * 0.42);
        up = r < Rm ? 1 : 0;
        for (const b of ramps) { let q = Math.abs(a - b) % (2 * Math.PI); if (q > Math.PI) q = 2 * Math.PI - q; if (q * r < 1.5) rampU = Math.max(rampU, 1 - smooth(Rm, Rm + 4, r)); }
      } else {
        const zz = z - 0.9 - 0.4 * (noise(x / 5, 0.7, S) - 0.5);
        up = zz > 0 ? 1 : 0; // (a sheer face: one cell of the height map)
        for (const b of ramps) if (Math.abs(x - b) < 1.5) rampU = Math.max(rampU, smooth(-4.2, 0, zz));
      }
      return 1.25 * Math.max(up, rampU) + 0.08 * (noise(x / 2.5, z / 2.5, S + 3) - 0.5);
    };
  },
  rough: (rng, S) => (x, z) => 0.1 * (noise(x / 2.2, z / 2.2, S) - 0.5),
  rugged: (rng, S, o) => { const hl = HEIGHTS.hills(rng, S), dt = HEIGHTS.ditch(rng, S + 9, { ...o, wide: Math.min(o.wide, 7) }); return (x, z) => 0.7 * hl(x, z) + (o.K > 2 || Math.abs(x) < 7 ? dt(x, z) : 0); },
};
const GROUND_FN = {
  hills: (rng, S) => (x, z, h, g) => (g > 0.42 ? 3 : h < -0.55 && noise(x / 3, z / 3, S + 8) > 0.45 ? 1 : 0),
  hill: (rng, S) => (x, z, h, g) => (g > 0.38 && noise(x / 2.5, z / 2.5, S + 8) > 0.4 ? 3 : 0),
  hillside: (rng, S) => (x, z, h, g) => (g > 0.4 && noise(x / 2.5, z / 2.5, S + 8) > 0.42 ? 3 : 0),
  ditch: (rng, S) => (x, z, h, g) => (h < -0.95 && g < 0.5 ? 1 : 0),
  ledge: (rng, S) => (x, z, h, g) => (g > 1.6 && noise(x / 1.5, z / 1.5, S + 4) > 0.45 ? 2 : 0), // (fallen stones at the foot)
  rough: (rng, S) => (x, z) => (noise(x / 3.4, z / 3.4, S + 11) > 0.75 ? 1 : noise(x / 2.8, z / 2.8, S + 23) > 0.78 ? 2 : noise(x / 3, z / 3, S + 37) > 0.8 ? 3 : 0),
  rugged: (rng, S) => (x, z, h, g) => (h < -0.95 && g < 0.5 ? 1 : g > 0.45 ? 3 : noise(x / 3.4, z / 3.4, S + 11) > 0.8 ? 1 : noise(x / 2.8, z / 2.8, S + 23) > 0.79 ? 2 : 0),
};

// helpers for code that may run with or without terrain
export const groundH = (world, x, z) => (world && world.terrain ? world.terrain.h(x, z) : 0);

// ---------------------------------------------------------------- the AI's feet on rough land
// Whatever the brain decided (want, m/s horizontal), go where the ground allows: toward a man across a ditch or below
// a ledge, follow an A* path (refreshed every TER.pathEvery s); otherwise keep off edges and banks it can't take,
// and, when not yet in the fight, bend round mud, rubble and steep ground. who: 'man' or 'beast'.
const rotY = (d, a) => { const c = Math.cos(a), s = Math.sin(a); return v3(d.x * c + d.z * s, 0, -d.x * s + d.z * c); };
export function terrainSteer(f, want, mem, who = 'man', opp = f.opponent) {
  const T = f.world.terrain, sp = Math.hypot(want.x, want.z); if (!T || sp < 0.05) return want;
  const p = vflat(f.puppet.root.p), dir = v3(want.x / sp, 0, want.z / sp), now = f.world.time;
  let D = 99;
  if (opp && !opp.out) {
    const op = vflat(opp.body.parts.pelvis.pos), to = vsub(op, p); D = vlen(to);
    if (D > 2.2 && (to.x * dir.x + to.z * dir.z) / D > 0.3) {
      if (mem.o !== opp || now - (mem.t ?? -9) > TER.pathEvery || vlen(vsub(mem.op, op)) > 1.5) {
        mem.t = now; mem.o = opp; mem.op = op; mem.ok = T.passable(p, op, who);
        mem.path = mem.ok ? null : T.path(p, op, who); if (!mem.ok) mem.paths = (mem.paths ?? 0) + 1;
      }
      if (!mem.ok && mem.path && mem.path.length) {
        const P = mem.path;
        while (P.length > 1 && vlen(vsub(P[0], p)) < 1.1) P.shift();
        let tgt = P[0];
        for (let k = 1; k < Math.min(5, P.length); k++) { if (T.passable(p, P[k], who)) tgt = P[k]; else break; }
        const d = vsub(tgt, p), L = vlen(d);
        if (L > 0.05) return vscale(d, sp / L);
      }
    }
  }
  // the fan: the wanted way first, then wider and wider; blocked ways are skipped; cost (bad ground, uphill) only
  // matters away from the fight
  const bend = D > TER.bendD;
  let best = null, bc = Infinity;
  for (const a of TER.fan) {
    const d = rotY(dir, a), q = v3(p.x + d.x * TER.look, 0, p.z + d.z * TER.look);
    if (!T.passable(p, q, who)) continue;
    if (!bend) { best = a; break; }
    const m = v3((p.x + q.x) / 2, 0, (p.z + q.z) / 2), up = Math.max(0, T.gradeAlong(p, d, TER.look));
    const c = Math.abs(a) * 1.1 + 0.45 * (T.ground(m.x, m.z).cost + T.ground(q.x, q.z).cost) + 1.5 * up + (up > TER.walk ? 3 : 0);
    if (c < bc) { bc = c; best = a; }
  }
  if (best == null) return v3();
  return best === 0 ? want : vscale(rotY(dir, best), sp);
}
