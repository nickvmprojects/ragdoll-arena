// v0.6 review probe: N duels x S seconds from SEED0. Pace (attacks / blows landed per fighter-minute, first real
// wound, fights ended), falls / get-ups / down time, blow energy and reaction tiers, parries and clashes, wound
// sources, stance (foot spacing, trunk tilt), pose tracking error per region (deg), balance assist (N, N·m).
// Usage: node tools/v6_probe.mjs [n=8] [secs=40]   env: SEED0, P6, B6, JSONOUT=1
import { Arena6 } from '../src/v6/sim6.js';
import { LookProbe, newLook, lookRates } from './v6_metrics.mjs';
const n = +(process.argv[2] || 8), secs = +(process.argv[3] || 40), s0 = +(process.env.SEED0 || 1);
const REAL = ['tear', 'cut', 'fracture', 'cutbone', 'tearOrgan', 'through', 'sever'];
const T = { duels: 0, secs: 0, ended: 0, _endT: [], _firstReal: [], attacks: 0, parries: 0, landed: 0, clashes: 0, parried: 0, falls: 0, getUps: 0, getUpStarts: 0,
  down: 0, standT: 0, _E: [], tiers: { none: 0, flinch: 0, stagger: 0, down: 0 }, src: { weapon: { n: 0, real: 0, E: 0 }, body: { n: 0, real: 0, E: 0 }, ground: { n: 0, real: 0, E: 0 } },
  err: { legs: 0, trunk: 0, armR: 0, armL: 0 }, errN: 0, aF: 0, aT: 0, aN: 0, aFmax: 0, width: 0, tilt: 0, standN: 0, mg: 0, fallWhy: {}, look: newLook(), drains: {}, fallSrc: {} };
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena6(seed, { fighters: 2 });
  T.duels++;
  const LP = new LookProbe(A, T.look);
  let li = 0, endT = null, firstReal = null; const seen = new Map(), landed = new Set();
  for (let i = 0; i < secs * 240; i++) {
    A.step(); LP.step();
    for (const f of A.fighters) { const m = f.puppet.move; if (m && seen.get(f) !== m.id) { seen.set(f, m.id); if (m.parry) T.parries++; else if (m.name !== 'knocked') T.attacks++; } }
    while (li < A.log.length) {
      const e = A.log[li++];
      if (e.type === 'wound') { const S = T.src[e.source ?? 'weapon']; S.n++; S.E += e.energy; const real = (e.effects || []).some((x) => REAL.includes(x.effect)) || e.severed; if (real) S.real++; if (real && e.source === 'weapon' && firstReal == null) firstReal = A.time; if (e.source === 'weapon') T._E.push(e.energy); }
      if (e.type === 'blow') { T.tiers[e.tier ?? 'none'] = (T.tiers[e.tier ?? 'none'] ?? 0) + 1; }
      if (e.type === 'impact' && e.striker.userData.weapon && e.phase === 'active' && e.speed > 1.5 && e.moveId && !landed.has(e.moveId)) { landed.add(e.moveId); T.landed++; }
      if (e.type === 'parry') { T.clashes++; if (e.parried) T.parried++; }
      if (e.type === 'fall') { T.falls++; T.fallWhy[e.why] = (T.fallWhy[e.why] ?? 0) + 1; if (e.why === 'stability') { const f = A.fighters.find((x) => x.name === e.who); queueMicrotask(() => {}); T._pendSrc = (T._pendSrc ?? []); T._pendSrc.push(f); } }
      if (e.type === 'getup') T.getUps++;
      if (e.type === 'getupStart') T.getUpStarts++;
    }
    if (T._pendSrc && T._pendSrc.length) { for (const f of T._pendSrc) { const k = f.puppet.fallSrc ?? '?'; T.fallSrc[k] = (T.fallSrc[k] ?? 0) + 1; } T._pendSrc = []; }
    if (endT == null && A.fighters.some((f) => f.out)) endT = A.time;
    if (i % 24 === 0) { for (const f of A.fighters) { if (f.down) T.down += 0.1; else T.standT += 0.1; } }
  }
  for (const f of A.fighters) {
    const m = f.puppet.m; for (const k in T.err) T.err[k] += m.err[k]; T.errN += m.n;
    for (const [k, v] of Object.entries(f.puppet.drains ?? {})) T.drains[k] = (T.drains[k] ?? 0) + v;
    T.aF += m.aF; T.aT += m.aT; T.aN += m.n; T.aFmax = Math.max(T.aFmax, m.aFmax); T.width += m.width; T.tilt += m.tilt; T.standN += m.standN; T.mg += f.puppet.mass * 9.81 / 2;
  }
  T.secs += endT ?? secs; if (endT != null) { T.ended++; T._endT.push(endT); } T._firstReal.push(firstReal ?? secs);
}
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[s.length >> 1].toFixed(2); };
const out = (t) => {
  const fm = t.secs * 2 / 60;
  return { duels: t.duels, ended: t.ended, end_med: med(t._endT), firstReal_med: med(t._firstReal), attPerMin: +(t.attacks / fm).toFixed(1), landPerMin: +(t.landed / fm).toFixed(1),
    parriesPerMin: +(t.parries / fm).toFixed(1), clashes: t.clashes, parried: t.parried, falls: t.falls, fallWhy: t.fallWhy, getUps: t.getUps, getUpStarts: t.getUpStarts,
    downPct: Math.round(100 * t.down / (t.down + t.standT)), blowE_med: med(t._E), tiers: t.tiers, src: Object.fromEntries(Object.entries(t.src).map(([k, v]) => [k, { ...v, E: Math.round(v.E) }])),
    errDeg: Object.fromEntries(Object.entries(t.err).map(([k, v]) => [k, +(v / t.errN * 57.3).toFixed(1)])), assistN: Math.round(t.aF / t.aN), assistNm: Math.round(t.aT / t.aN), assistPctBW: +(100 * (t.aF / t.aN) / (t.mg / t.duels)).toFixed(1), assistNmax: Math.round(t.aFmax),
    footSpacing: +(t.width / t.standN).toFixed(3), chestTiltDeg: +(t.tilt / t.standN * 57.3).toFixed(1), look: lookRates(t.look), fallSrc: t.fallSrc, drainsPerMin: Object.fromEntries(Object.entries(t.drains).map(([k, v]) => [k, +(v / fm).toFixed(2)])) };
};
if (process.argv[1] && process.argv[1].endsWith("v6_probe.mjs")) { if (process.env.JSONOUT) console.log(JSON.stringify(T)); else console.log(JSON.stringify(out(T))); }
export { out };
