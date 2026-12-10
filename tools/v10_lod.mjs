// v0.10 LOD check: one fight of a scenario; CPU per sim second in 5 s windows, share of standing fighters that are calm,
// solver glitches, falls, outs. Usage: node tools/v10_lod.mjs [scenario=10v10v10] [secs=30] [seed=1]  (env LOD='{"on":0}')
import { SCENARIOS6 } from '../src/v6/sim6.js';
const [scn = '10v10v10', secs = 30, seed = 1] = process.argv.slice(2);
const A = SCENARIOS6[scn](+seed);
let calmS = 0, upS = 0, w0 = performance.now(), wt = 0, falls = 0, li = 0; const row = [];
while (A.time < +secs && !A.over) {
  A.step();
  if (A.frame % 12 === 0) for (const f of A.fighters) if (!f.out && !f.down) { upS++; if (f.puppet.calm) calmS++; }
  while (li < A.log.length) if (A.log[li++].type === 'fall') falls++;
  if (A.time - wt >= 5) { const now = performance.now(); row.push(`${Math.round(A.time)}s:${Math.round((now - w0) / (A.time - wt))}ms`); w0 = now; wt = A.time; }
}
console.log(JSON.stringify({ scn, seed: +seed, t: +A.time.toFixed(1), over: A.over ? A.over.winner : null, out: A.fighters.filter((f) => f.out).length, falls, glitches: A.glitches ?? 0, calmPct: Math.round(100 * calmS / Math.max(1, upS)), cpu: row.join(' ') }));
