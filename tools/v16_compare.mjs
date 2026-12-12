// v0.16 scorecard: compares a candidate run against the baseline across the three harnesses.
//  speed   (perf/<label>.json, v16_bench):   CPU ms per sim s, GC ms per sim s, MB allocated per sim s, peak heap
//  screen  (perf/br-<label>.json, v16_browser): fps, p95 frame time, jank %, sim speed vs real time
//  feel    (perf/fid-<label>.json, v16_fidelity): replay hash identical? else each experience stat vs baseline in
//          standard errors (|z| < 2 = same; flags the stats that moved)
// Usage: node tools/v16_compare.mjs base candidate [hours spent]
import { existsSync, readFileSync } from 'node:fs';
const [a = 'base', b, hours] = process.argv.slice(2);
const load = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
const pct = (x, y) => (y - x) / x * 100, f1 = (x) => (x >= 0 ? '+' : '') + x.toFixed(1) + '%';
let gains = [];
const S0 = load(`perf/${a}.json`), S1 = load(`perf/${b}.json`);
if (S0 && S1) {
  console.log('SPEED (headless, lower is better)          ms/sim s        GC ms/sim s     alloc MB/sim s   replay');
  for (const k of Object.keys(S1.rows)) {
    const x = S0.rows[k], y = S1.rows[k]; if (!x) continue;
    const g = -pct(x.ms, y.ms); gains.push(g);
    console.log(' ' + k.padEnd(12), `${x.ms} -> ${y.ms} (${f1(-g)})`.padEnd(30), `${x.gcMs} -> ${y.gcMs}`.padEnd(16), `${x.allocMB} -> ${y.allocMB}`.padEnd(17), x.hash === y.hash ? 'IDENTICAL' : 'differs');
  }
  const m = gains.reduce((p, q) => p + q, 0) / gains.length;
  console.log(` mean speed gain ${m.toFixed(1)}%` + (hours ? `, ${(m / +hours).toFixed(1)}% per hour of work` : ''));
}
const B0 = load(`perf/br-${a}.json`), B1 = load(`perf/br-${b}.json`);
if (B0 && B1) {
  console.log('SCREEN (Chromium)          fps            p95 ms          jank %         sim speed');
  for (const k of Object.keys(B1.rows)) {
    const x = B0.rows[k], y = B1.rows[k]; if (!x) continue;
    console.log(' ' + k.padEnd(12), `${x.fps} -> ${y.fps}`.padEnd(15), `${x.p95} -> ${y.p95}`.padEnd(15), `${x.jank} -> ${y.jank}`.padEnd(14), `${x.simX} -> ${y.simX}`, y.errors ? ` ERRORS ${y.errors}` : '');
  }
}
const F0 = load(`perf/fid-${a}.json`), F1 = load(`perf/fid-${b}.json`);
if (F0 && F1) {
  console.log('FEEL (experience stats, z = difference in standard errors; |z| >= 2 flagged; with ~70 stats tested, 2-3 flags are expected by chance, so a flag on a key stat or |z| >= 3 is what counts)');
  for (const k of Object.keys(F1.rows)) {
    const x = F0.rows[k], y = F1.rows[k]; if (!x) continue;
    const moved = [];
    for (const m of Object.keys(y)) {
      if (m === 'raw' || m === 'n' || !x[m]) continue;
      const se = Math.hypot(x[m].se, y[m].se), z = se ? (y[m].mean - x[m].mean) / se : y[m].mean === x[m].mean ? 0 : Infinity;
      if (Math.abs(z) >= 2) moved.push(`${m} ${x[m].mean}->${y[m].mean} (z ${z.toFixed(1)})`);
    }
    const same = JSON.stringify(x.raw.map((r) => [r.seed, r.tEnd, r.falls, r.wounds])) === JSON.stringify(y.raw.map((r) => [r.seed, r.tEnd, r.falls, r.wounds]));
    // the stats a player notices most, always shown with their z
    const key = ['tEnd', 'falls', 'wounds', 'kills', 'glitches', 'move', 'parries', 'shake'].map((m) => { if (!x[m]) return ''; const se = Math.hypot(x[m].se, y[m].se), z = se ? (y[m].mean - x[m].mean) / se : 0; return `${m} ${x[m].mean}->${y[m].mean} (${z >= 0 ? '+' : ''}${z.toFixed(1)})`; }).join(', ');
    console.log(' ' + k.padEnd(12), same ? 'every fight identical' : moved.length ? 'MOVED: ' + moved.join('; ') : 'fights differ, stats the same', '\n   ' + key);
  }
}
