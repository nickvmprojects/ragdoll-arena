// v0.7c footwork vs reference (REFERENCE_footage.md §12/§13). H = stature ~1.75 hs.
// Usage: node tools/v6_footwork.mjs [seeds=4] [secs=20]
import { Arena6 } from '../src/v6/sim6.js';
import { qrot, vsub, vlen, vdot, v3 } from '../src/math.js';
const NS = +(process.argv[2] ?? 4), SECS = +(process.argv[3] ?? 20);
const S = {};
for (let seed = 1; seed <= NS; seed++) {
  const A = new Arena6(seed, { fighters: 2 });
  const prev = new Map();
  for (let i = 0; i < 240 * SECS; i++) {
    A.step();
    for (const f of A.fighters) {
      const pp = f.puppet, P = f.body.parts, H = 1.75 * pp.hs;
      const s = S[f.name] ??= { t: 0, still: 0, n: 0, len: 0, wid: 0, rearToe: 0, pelH: 0, pelMin: 9, pelMax: 0, steps: 0, air: 0, overlap: 0, both: 0, slide: 0, slideN: 0, fid0: null, stillRun: 0, stillMax: 0, stillRuns: [] };
      if (f.down || pp.state !== 'stand' || !pp.anim) { prev.delete(f); continue; }
      s.t += 1 / 240;
      const L = pp.feet.L.step, R = pp.feet.R.step;
      if (L && R) s.both += 1 / 240;
      // planted foot slide (skating): real foot body motion while the plan says planted
      const pv = prev.get(f);
      for (const k of ['L', 'R']) if (!pp.feet[k].step && pv && pv[k] && !pv[k].step) { s.slide += vlen(vsub(P['foot' + k].pos, pv[k].pos)) ; s.slideN += 1 / 240; }
      prev.set(f, { L: { step: !!L, pos: { ...P.footL.pos } }, R: { step: !!R, pos: { ...P.footR.pos } } });
      // 'statue' runs: nothing moving the lower body (no step, no move, no fidget, root still)
      const still = !L && !R && !pp.move && !pp.fg && vlen(pp.root.v) < 0.05 && !(pp.time - (pp.lastStepEnd ?? -9) < 0.15);
      if (still) s.stillRun += 1 / 240; else { if (s.stillRun > 0) s.stillRuns.push(s.stillRun); s.stillMax = Math.max(s.stillMax, s.stillRun); s.stillRun = 0; }
      if (i % 6 || L || R || pp.move) continue;
      const yaw = pp.root.yaw, fw = v3(Math.sin(yaw), 0, Math.cos(yaw)), sd = v3(fw.z, 0, -fw.x);
      const lead = pp.stance().lead, rear = lead === 'L' ? 'R' : 'L';
      const d = vsub(P['foot' + lead].pos, P['foot' + rear].pos);
      s.n++; s.len += vdot(d, fw) / H; s.wid += Math.abs(vdot(d, sd)) / H;
      const rz = qrot(P['foot' + rear].q, v3(0, 0, 1)); s.rearToe += Math.abs(Math.atan2(vdot(rz, sd), vdot(rz, fw))) * 57.3;
      const py = P.pelvis.pos.y / H; s.pelH += py; s.pelMin = Math.min(s.pelMin, py); s.pelMax = Math.max(s.pelMax, py);
    }
  }
  for (const f of A.fighters) { const s = S[f.name], pp = f.puppet; s.steps += pp.stepCount; s.fid = s.fid ?? { sink: 0, heel: 0, pivot: 0, adjust: 0 }; for (const k in pp.fgN) s.fid[k] += pp.fgN[k]; }
}
for (const [k, s] of Object.entries(S)) {
  const runs = s.stillRuns.filter((r) => r > 0.05);
  console.log(k, JSON.stringify({
    standS: +s.t.toFixed(1),
    stanceLenH: +(s.len / s.n).toFixed(3), stanceWidH: +(s.wid / s.n).toFixed(3), rearToeDeg: +(s.rearToe / s.n).toFixed(0),
    pelvisH: +(s.pelH / s.n).toFixed(3), pelvisPctStand: +(100 * s.pelH / s.n / (0.98 / 1.75)).toFixed(0), pelvisBobH: +(s.pelMax - s.pelMin).toFixed(3),
    stepsPerMin: +(s.steps / s.t * 60).toFixed(0), bothFeetUpPct: +(100 * s.both / s.t).toFixed(1),
    fidgetPerMin: Object.fromEntries(Object.entries(s.fid).map(([a, b]) => [a, +(b / s.t * 60).toFixed(0)])),
    plantSlideCmPerS: +(100 * s.slide / Math.max(1e-6, s.slideN)).toFixed(2),
    stillMaxS: +s.stillMax.toFixed(2), stillMeanS: runs.length ? +(runs.reduce((a, b) => a + b, 0) / runs.length).toFixed(2) : 0,
  }));
}
