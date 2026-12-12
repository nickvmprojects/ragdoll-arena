// v0.17 sim worker, the mirror: the page builds the same arena from the same seed (construction is deterministic) and
// never steps it. The worker steps the real one and sends snapshots: every body's pose, the obstacles, the bolts, the
// force arrows, a few numbers per fighter (out, down, kills, charge, blood...), the health of fighters who were just
// hurt, and the new log lines. The page draws the mirror between the last two snapshots (smooth at the screen's rate
// whatever the sim's pace). Everything here is view only: the sim never reads the mirror.
import { SCENARIOS6, Arena6, LAND, customArena } from './sim6.js';
import { mFromQuat } from '../math.js';

// ---- the arena both sides build (the page's scenario choice, as plain data) ----
export function buildArena(spec) {
  LAND.kind = spec.land || 'flat';
  if (spec.scenario === 'custom') return customArena(spec.seed, spec.sides, spec.ranks, spec.terrain);
  if (spec.kits && spec.scenario === 'duel') return new Arena6(spec.seed, { fighters: 2, kits: spec.kits });
  return SCENARIOS6[spec.scenario](spec.seed, ...(spec.args || []));
}
// a fingerprint of the arena as built: body count, shapes, first poses (the two sides must agree before mirroring)
export function buildPrint(A) {
  let h = 0x811c9dc5;
  const mix = (x) => { h = Math.imul(h ^ (Math.round(x * 1e4) | 0), 16777619); };
  mix(A.world.bodies.length); mix(A.fighters.length); mix(A.world.obstacles.length); mix(A.dt * 1e4);
  for (const b of A.world.bodies) { mix(b.pos.x); mix(b.pos.y); mix(b.pos.z); mix(b.q.w); mix(b.mass || 0); }
  return h >>> 0;
}

// FNV-1a over the float bits of every body's position, orientation and velocities, plus the log length (the same as
// tools/v16_bench.mjs stateHash): equal = the fight replays bit-identically
export function stateHash(A) {
  const f = new Float64Array(1), u = new Uint32Array(f.buffer); let h = 0x811c9dc5;
  const mix = (x) => { f[0] = x; h = Math.imul(h ^ u[0], 16777619); h = Math.imul(h ^ u[1], 16777619); };
  for (const b of A.world.bodies) { for (const v of [b.pos, b.vel, b.angVel]) { mix(v.x); mix(v.y); mix(v.z); } const q = b.q; mix(q.x); mix(q.y); mix(q.z); mix(q.w); }
  return (h >>> 0).toString(16) + ':' + A.log.length;
}

// per-fighter numbers sent with every snapshot
const FN = 24;
const XS = ['', 'loaded', 'aim', 'reload', 'idle', 'span', 'shoot', 'hold', 'nock', 'draw'];
const num = (x) => (x == null ? NaN : +x);

// ---- worker side ----
export class MirrorSrc {
  constructor(A) {
    this.A = A; this.nb = A.world.bodies.length; this.no = A.world.obstacles.length; this.logN = 0;
    this.fi = new Map(A.fighters.map((f, i) => [f, i])); this.bi = new Map(A.world.bodies.map((b, i) => [b, i]));
    this.vic = A.fighters.map(() => 0); this.healthT = -9; this.dirty = new Set();
    this.lost = 0; // log values the page can't rebuild (dropped; counted for the checks)
  }
  // a log line with fighters and bodies as indices (structured clone copies the rest)
  enc(v, d = 0) {
    if (v == null || typeof v !== 'object') return v;
    const fi = this.fi.get(v); if (fi != null) return { __f: fi };
    const bi = this.bi.get(v); if (bi != null) return { __b: bi };
    if (d > 4) { this.lost++; return null; }
    if (Array.isArray(v)) return v.map((x) => this.enc(x, d + 1));
    const p = Object.getPrototypeOf(v);
    if (p !== Object.prototype && p !== null) { if (v instanceof Map || v instanceof Set) { this.lost++; return null; } }
    const o = {}; for (const k in v) { const x = v[k]; if (typeof x !== 'function') o[k] = this.enc(x, d + 1); }
    return o;
  }
  snap(forces = true) {
    const A = this.A, B = A.world.bodies, O = A.world.obstacles, F = A.fighters;
    if (B.length !== this.nb || O.length !== this.no) throw new Error(`mirror: bodies ${this.nb} -> ${B.length}, obstacles ${this.no} -> ${O.length}`);
    const pose = new Float64Array(7 * (B.length + O.length));
    let k = 0;
    for (const b of [...B, ...O]) { const p = b.pos, q = b.q; pose[k++] = p.x; pose[k++] = p.y; pose[k++] = p.z; pose[k++] = q.x; pose[k++] = q.y; pose[k++] = q.z; pose[k++] = q.w; }
    const fv = new Float64Array(FN * F.length), xb = {};
    F.forEach((f, i) => {
      const o = i * FN, pp = f.puppet, inj = f.injury, x = pp && pp.xbow;
      fv[o] = f.out ? 1 : 0; fv[o + 1] = f.down ? 1 : 0; fv[o + 2] = f.dead ? 1 : 0; fv[o + 3] = f.frozen ? 1 : 0; fv[o + 4] = f.reserve ? 1 : 0;
      fv[o + 5] = f.kills ?? NaN; fv[o + 6] = f.ffKills ?? NaN; fv[o + 7] = f.weapon && f.weapon.dropped ? 1 : 0; fv[o + 8] = f.shield && f.shield.dropped ? 1 : 0;
      fv[o + 9] = f.aura ? f.aura.charge : NaN; fv[o + 10] = f.weapon && f.weapon.charge != null ? f.weapon.charge : NaN;
      fv[o + 11] = pp ? pp.root.yaw : 0; fv[o + 12] = pp ? num(pp.gy) : NaN;
      fv[o + 13] = inj ? inj.blood : NaN; fv[o + 14] = inj ? inj.bleedRate : NaN; fv[o + 15] = inj ? num(inj.global) : NaN;
      fv[o + 16] = f.yielded ? 1 : 0; fv[o + 17] = f.killedBy ? this.fi.get(f.killedBy) : -1; fv[o + 18] = f.outT ?? NaN;
      fv[o + 19] = pp ? num(pp.stab) : NaN; fv[o + 20] = pp && pp.calm ? 1 : 0; fv[o + 21] = f.player ? 1 : 0; fv[o + 22] = f.shield ? f.shield.split ?? NaN : NaN; fv[o + 23] = pp ? num(pp.stamina) : NaN;
      if (x) xb[i] = { state: x.state, prog: x.prog };
      if (f.victims && f.victims.length !== this.vic[i]) { this.vic[i] = f.victims.length; (this.vics ??= {})[i] = [...f.victims]; }
    });
    // new log lines; the fighters they hurt get their health sent (and every fighter's, twice a sim second)
    const log = [];
    for (; this.logN < A.log.length; this.logN++) {
      const e = A.log[this.logN];
      for (const w of [e.victim, e.attacker, e.killer]) if (w && this.fi.has(w)) this.dirty.add(this.fi.get(w));
      if (typeof e.who === 'string') { const i = F.findIndex((f) => f.name === e.who); if (i >= 0) this.dirty.add(i); }
      log.push(this.enc(e));
    }
    if (A.time - this.healthT > 0.5) { this.healthT = A.time; F.forEach((f, i) => this.dirty.add(i)); }
    let health = null;
    if (this.dirty.size) {
      health = {};
      for (const i of this.dirty) {
        const f = F[i], H = f.health; if (!H) continue;
        const parts = {};
        for (const [pk, p] of Object.entries(H.parts)) parts[pk] = [p.severed ? 1 : 0, p.layers.map((l) => l.state)];
        const mounts = []; for (const b of Object.values(f.body.parts)) mounts.push(b.mount ? 1 : 0);
        health[i] = { parts, mounts, lost: f.lost ? [...f.lost] : null };
      }
      this.dirty.clear();
    }
    const bl = A.bolts ? A.bolts.drawList() : [], bolts = new Float32Array(bl.length * 7);
    bl.forEach(([p, q, ar], i) => { bolts.set([p.x, p.y, p.z, q.x, q.y, q.z, ar ? 1 : 0], i * 7); });
    const fo = forces && A.forces ? [...A.forces.values()].map((x) => ({ t: x.t, F: x.F, p: x.p, dir: x.dir, color: x.color })) : null;
    const vics = this.vics; this.vics = null;
    return { t: A.time, frame: A.frame, pose, fv, xb, vics, log, health, bolts, forces: fo, over: A.over || null };
  }
}

// ---- page side ----
export class Mirror {
  constructor(A) {
    this.A = A; this.B = A.world.bodies; this.O = A.world.obstacles; this.snaps = []; this.pending = [];
    A.emit = () => {}; // (the mirror never makes log lines of its own: the worker's arrive in snapshots)
    this.boltList = []; A.bolts.drawList = () => this.boltList;
    this.forceMap = new Map(); A.forces = this.forceMap;
  }
  dec(v) {
    if (v == null || typeof v !== 'object') return v;
    if (v.__f != null) return this.A.fighters[v.__f];
    if (v.__b != null) return this.B[v.__b];
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = this.dec(v[i]); return v; }
    for (const k in v) v[k] = this.dec(v[k]);
    return v;
  }
  push(s) {
    for (const e of s.log) this.pending.push(this.dec(e));
    this.snaps.push(s); if (this.snaps.length > 8) this.snaps.shift();
  }
  get newest() { return this.snaps.length ? this.snaps[this.snaps.length - 1].t : 0; }
  get oldest() { return this.snaps.length ? this.snaps[0].t : 0; }
  // show the arena as it was at sim time t (between the two snapshots round it). Returns the log lines now due.
  show(t) {
    const S = this.snaps; if (!S.length) return [];
    let i = S.length - 1; while (i > 0 && S[i - 1].t > t) i--;
    const s1 = S[i], s0 = i > 0 ? S[i - 1] : s1;
    const a = s1.t > s0.t ? Math.max(0, Math.min(1, (t - s0.t) / (s1.t - s0.t))) : 1;
    this.pose(s0.pose, s1.pose, a);
    // discrete state from every snapshot up to the shown time, in order (health, victims, the rest from the latest)
    const due = a >= 1 ? s1 : s0;
    for (const s of S) { if (s.t > due.t) break; if (!s.applied) { this.state(s); s.applied = true; } }
    this.A.world.time = Math.min(t, s1.t);
    const out = [];
    while (this.pending.length && (this.pending[0].t == null || this.pending[0].t <= t + 1e-9)) out.push(this.pending.shift());
    return out;
  }
  pose(P0, P1, a) {
    const B = this.B, O = this.O, nb = B.length;
    for (let i = 0, k = 0; i < nb + O.length; i++, k += 7) {
      const b = i < nb ? B[i] : O[i - nb], p = b.pos;
      p.x = P0[k] + (P1[k] - P0[k]) * a; p.y = P0[k + 1] + (P1[k + 1] - P0[k + 1]) * a; p.z = P0[k + 2] + (P1[k + 2] - P0[k + 2]) * a;
      // nlerp along the short way round
      let x0 = P0[k + 3], y0 = P0[k + 4], z0 = P0[k + 5], w0 = P0[k + 6];
      const x1 = P1[k + 3], y1 = P1[k + 4], z1 = P1[k + 5], w1 = P1[k + 6];
      if (x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1 < 0) { x0 = -x0; y0 = -y0; z0 = -z0; w0 = -w0; }
      let x = x0 + (x1 - x0) * a, y = y0 + (y1 - y0) * a, z = z0 + (z1 - z0) * a, w = w0 + (w1 - w0) * a;
      const n = 1 / Math.hypot(x, y, z, w); x *= n; y *= n; z *= n; w *= n;
      const q = b.q;
      if (i < nb) { q.x = x; q.y = y; q.z = z; q.w = w; b.R = mFromQuat(q); }
      else { b.q = { x, y, z, w }; b.yaw = 2 * Math.atan2(y, w); }
    }
  }
  state(s) {
    const A = this.A, F = A.fighters, v = s.fv;
    F.forEach((f, i) => {
      const o = i * FN, pp = f.puppet, inj = isNaN(v[o + 13]) ? f.injury : (f.injury ??= {});
      f.out = !!v[o]; f.down = !!v[o + 1]; f.dead = !!v[o + 2]; f.frozen = !!v[o + 3]; f.reserve = !!v[o + 4];
      f.kills = isNaN(v[o + 5]) ? undefined : v[o + 5]; f.ffKills = isNaN(v[o + 6]) ? undefined : v[o + 6];
      if (f.weapon) f.weapon.dropped = !!v[o + 7]; if (f.shield) { f.shield.dropped = !!v[o + 8]; f.shield.split = isNaN(v[o + 22]) ? undefined : v[o + 22]; }
      if (f.aura) f.aura.charge = v[o + 9]; if (f.weapon && !isNaN(v[o + 10])) f.weapon.charge = v[o + 10];
      if (pp) { pp.root.yaw = v[o + 11]; if (!isNaN(v[o + 12])) pp.gy = v[o + 12]; if (!isNaN(v[o + 19])) pp.stab = v[o + 19]; if (!isNaN(v[o + 23])) pp.stamina = v[o + 23]; pp.calm = !!v[o + 20]; }
      if (inj) { inj.blood = v[o + 13]; inj.bleedRate = v[o + 14]; if (!isNaN(v[o + 15])) inj.global = v[o + 15]; }
      f.yielded = !!v[o + 16]; f.killedBy = v[o + 17] >= 0 ? F[v[o + 17]] : f.killedBy && null; f.outT = isNaN(v[o + 18]) ? undefined : v[o + 18];
      const x = s.xb[i]; if (x && pp && pp.xbow) Object.assign(pp.xbow, x);
    });
    if (s.vics) for (const [i, names] of Object.entries(s.vics)) F[i].victims = names;
    if (s.health) for (const [i, h] of Object.entries(s.health)) {
      const f = F[i];
      for (const [pk, [sev, states]] of Object.entries(h.parts)) { const p = f.health.parts[pk]; if (!p) continue; p.severed = !!sev || undefined; states.forEach((st, j) => { if (p.layers[j]) p.layers[j].state = st; }); }
      Object.values(f.body.parts).forEach((b, j) => { b.mount = !!h.mounts[j]; });
      if (h.lost) f.lost = new Set(h.lost);
    }
    const bl = s.bolts, L = [];
    for (let k = 0; k < bl.length; k += 7) L.push([{ x: bl[k], y: bl[k + 1], z: bl[k + 2] }, { x: bl[k + 3], y: bl[k + 4], z: bl[k + 5] }, !!bl[k + 6]]);
    this.boltList = L;
    if (s.forces) { this.forceMap.clear(); s.forces.forEach((x, k) => this.forceMap.set(k, x)); }
    if (s.over) A.over = s.over;
    A.frame = s.frame;
  }
}
