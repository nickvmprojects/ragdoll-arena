// v0.6 smoke test: stand / walk scenarios, print pelvis height, tilt, falls, tracking error, assist
import { SCENARIOS6 } from '../src/v6/sim6.js';
const scn = process.argv[2] || 'stand', secs = +(process.argv[3] || 6), seed = +(process.argv[4] || 1);
const A = SCENARIOS6[scn](seed);
let li = 0;
for (let i = 0; i < secs * 240; i++) {
  A.step();
  while (li < A.log.length) { const e = A.log[li++]; if (!e.hidden) console.log(A.time.toFixed(2), e.text); }
  if (i % 120 === 0) {
    const s = A.fighters.map((f) => { const p = f.body.parts.pelvis, pp = f.puppet; return `${f.name[0]} y${p.pos.y.toFixed(2)} x${p.pos.x.toFixed(2)} z${p.pos.z.toFixed(2)} ry${pp.rigPelvis ? pp.rigPelvis.y.toFixed(2) : '-'} st${pp.state} aF${(pp.aF ?? 0).toFixed(0)} aT${(pp.aT ?? 0).toFixed(0)} L${pp.feet.L.load.toFixed(0)} R${pp.feet.R.load.toFixed(0)} steps${pp.stepCount}`; });
    console.log(A.time.toFixed(1), s.join(' | '));
  }
}
for (const f of A.fighters) { const m = f.puppet.m; const n = Math.max(1, m.n); console.log(f.name, 'err deg', Object.entries(m.err).map(([k, v]) => k + ' ' + (v / n * 57.3).toFixed(1)).join(', '), 'aF', (m.aF / n).toFixed(0), 'aT', (m.aT / n).toFixed(0)); }
