// aggregate v9_shield.mjs JSON lines (stdin) by kit pairing: per kit, sums and rates
import { readFileSync } from 'node:fs';
const L = readFileSync(0, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
const G = {};
for (const r of L) r.st.forEach((s, k) => {
  const key = `${s.kit} vs ${r.st[1 - k].kit}`, g = (G[key] ??= { duels: 0, ends: [], n: 0 });
  g.duels++; if (r.end != null) g.ends.push(r.end);
  for (const [x, v] of Object.entries(s)) if (typeof v === 'number') g[x] = (g[x] ?? 0) + v; else if (x === 'realBy') { g.realBy ??= {}; for (const [p, c] of Object.entries(v)) g.realBy[p] = (g.realBy[p] ?? 0) + c; }
  if (s.firstReal != null) (g.first ??= []).push(s.firstReal);
});
const med = (a) => a && a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null;
const rows = Object.entries(G).map(([k, g]) => ({ kit: k, duels: g.duels, wins: g.win, ended: g.ends.length, endMed: med(g.ends), thrownAt: g.thrownAt, landedOnPct: Math.round(100 * g.landedOn / Math.max(1, g.thrownAt)), shieldAct: g.blockAct, shieldPas: g.blockPas, tries: g.tries, parried: g.parried,
  realTaken: g.real, firstRealMed: med(g.first), realBy: g.realBy, blockDrain: +(g.blockDrain ?? 0).toFixed(1), falls: g.falls, stam: +(g.stamSum / Math.max(1, g.n)).toFixed(2), walk: +(g.vSum / Math.max(1, g.n)).toFixed(2), turn: +(g.yawSum / Math.max(1, g.n)).toFixed(2),
  broke: g.broke, bash: `${g.bashTry}/${g.bashLand}/${g.bashStag ?? 0}/${g.bashDown}`, feints: g.feints ?? 0, through: `${g.through ?? 0}/${g.throughBreak ?? 0}`, answers: g.answers, twoHandPct: g.two != null ? Math.round(100 * g.two / g.n) : undefined, attPerMin: +(g.attacks / (g.secs / 60)).toFixed(1), blockEavg: Math.round(g.blockE / Math.max(1, g.blockAct + g.blockPas)) }));
for (const r of rows) console.log(JSON.stringify(r));
