// v0.16 performance bench (headless, Node). For each scenario: CPU ms per simulated second (median of reps), GC
// pause ms per sim s, MB allocated per sim s (from V8's GC profiler), peak heap, and a hash of every body's state
// at the end (same hash as the baseline = the fight replays bit-identically = zero change to what players see).
// Usage: node tools/v16_bench.mjs [label] [secs=6] [reps=3] [only=comma list]   -> prints a table, writes perf/<label>.json
// Compare two runs: node tools/v16_compare.mjs base label
import { SCENARIOS6, LAND, customArena } from '../src/v6/sim6.js';
import v8 from 'node:v8';
import { mkdirSync, writeFileSync } from 'node:fs';

const [label = 'run', secs = '6', reps = '3', only = ''] = process.argv.slice(2);
// the suite: small to the 25v25 cap Nick set (Dec 11); rugged checks terrain; bestiary checks creatures
export const SUITE = {
  duel: { make: (s) => SCENARIOS6.duel(s) },
  '5v5': { make: (s) => SCENARIOS6['5v5'](s) },
  '8v8x': { make: (s) => SCENARIOS6['8v8x'](s) },
  '8v8x-rugged': { land: 'rugged', make: (s) => SCENARIOS6['8v8x'](s) },
  bestiary: { make: (s) => SCENARIOS6.bestiary(s) },
  '12v12': { make: (s) => customArena(s, [{ n: 12, kit: 'mixedX' }, { n: 12, kit: 'mixed' }]) },
  '25v25': { make: (s) => customArena(s, [{ n: 25, kit: 'mixedX' }, { n: 25, kit: 'mixed' }]) },
};
const WARM = 2; // sim seconds before timing starts (spawn, walk-in, JIT warm-up)

// FNV-1a over the float bits of every body's position, orientation and velocities
export function stateHash(A) {
  const f = new Float64Array(1), u = new Uint32Array(f.buffer); let h = 0x811c9dc5;
  const mix = (x) => { f[0] = x; h = Math.imul(h ^ u[0], 16777619); h = Math.imul(h ^ u[1], 16777619); };
  for (const b of A.world.bodies) { for (const v of [b.pos, b.vel, b.angVel]) { mix(v.x); mix(v.y); mix(v.z); } const q = b.q || b.rot || b.orient; if (q) { mix(q.x ?? q[0]); mix(q.y ?? q[1]); mix(q.z ?? q[2]); mix(q.w ?? q[3]); } }
  return (h >>> 0).toString(16) + ':' + A.log.length;
}

function once(key, sec) {
  const S = SUITE[key];
  LAND.kind = S.land || 'flat';
  const A = S.make(1);
  for (let i = 0; i < WARM / A.dt; i++) A.step();
  const prof = new v8.GCProfiler(); prof.start();
  let peak = 0;
  const t0 = performance.now(), c0 = process.cpuUsage();
  const n = Math.round(sec / A.dt);
  for (let i = 0; i < n; i++) { A.step(); if ((i & 255) === 0) peak = Math.max(peak, process.memoryUsage().heapUsed); }
  const ms = performance.now() - t0, cu = process.cpuUsage(c0), cpuMs = (cu.user + cu.system) / 1000;
  const g = prof.stop(); let gcMs = 0; const gcN = g.statistics.length;
  // allocated = heap growth between GCs: sum of (used before this GC - used after the previous one)
  let alloc = 0, prevAfter = null;
  for (const s of g.statistics) {
    gcMs += s.cost / 1000; // µs
    const before = s.beforeGC.heapStatistics.usedHeapSize, after = s.afterGC.heapStatistics.usedHeapSize;
    if (prevAfter != null) alloc += Math.max(0, before - prevAfter);
    prevAfter = after;
  }
  return { ms: ms / sec, cpuMs: cpuMs / sec, gcMs: gcMs / sec, gcN: gcN / sec, allocMB: alloc / 1048576 / sec, peakMB: peak / 1048576, hash: stateHash(A), fighters: A.fighters.length, bodies: A.world.bodies.length };
}

const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const out = {};
for (const key of Object.keys(SUITE)) {
  if (only && !only.split(',').includes(key)) continue;
  const runs = [];
  for (let r = 0; r < +reps; r++) runs.push(once(key, +secs));
  const row = { fighters: runs[0].fighters, bodies: runs[0].bodies };
  for (const k of ['ms', 'cpuMs', 'gcMs', 'gcN', 'allocMB', 'peakMB']) row[k] = +med(runs.map((x) => x[k])).toFixed(k === 'gcN' ? 1 : 1);
  row.spread = +((Math.max(...runs.map((x) => x.ms)) - Math.min(...runs.map((x) => x.ms))) / row.ms * 100).toFixed(0); // % between fastest and slowest rep
  row.realtimeX = +(1000 / row.ms).toFixed(2);
  row.hash = runs[0].hash; row.stable = runs.every((x) => x.hash === row.hash);
  out[key] = row;
  console.log(key.padEnd(12), JSON.stringify(row));
}
mkdirSync('perf', { recursive: true });
writeFileSync(`perf/${label}.json`, JSON.stringify({ label, secs: +secs, reps: +reps, when: new Date().toISOString(), node: process.version, rows: out }, null, 1));
