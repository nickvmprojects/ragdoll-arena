// v0.7e range probe (Nick: "use the weapon's range to its full potential"): per fighter, distance (pelvis to pelvis)
// when each blow starts vs that blow's full reach (reach + entry), and share of standing time spent inside the
// opponent's reach while outside... Usage: node tools/v6_range.mjs N SECS [SEED0]
import { Arena6 } from '../src/v6/sim6.js';
import { MOVES } from '../src/v6/moves.js';
import { vlen, vsub, vflat } from '../src/math.js';
const N = +(process.argv[2] ?? 8), SECS = +(process.argv[3] ?? 30), S0 = +(process.argv[4] ?? 1);
const S = {};
const reachOf = (m) => m.reach + (m.adv ? m.adv[2] : 0);
for (let seed = S0; seed < S0 + N; seed++) {
  const A = new Arena6(seed, { fighters: 2 }); const seen = new Map();
  for (let i = 0; i < SECS * 240; i++) {
    A.step(); if (A.fighters.some((f) => f.out)) break;
    for (const f of A.fighters) {
      const o = f.opponent, s = S[f.name] ??= { blows: 0, dStart: 0, slack: 0, t: 0, inHis: 0, inMineOnly: 0, d: 0 };
      if (f.down || o.down || !f.weapon || !o.weapon) continue;
      const d = vlen(vflat(vsub(o.body.parts.pelvis.pos, f.body.parts.pelvis.pos)));
      const my = Math.max(...Object.values(MOVES[f.weapon.kind]).filter((m) => !m.down).map(reachOf));
      const his = Math.max(...Object.values(MOVES[o.weapon.kind]).filter((m) => !m.down).map(reachOf));
      s.t++; s.d += d; if (d <= his) s.inHis++; else if (d <= my) s.inMineOnly++;
      const m = f.puppet.move;
      if (m && !m.parry && m.name !== 'knocked' && seen.get(f) !== m.id) { seen.set(f, m.id); s.blows++; s.dStart += d; s.slack += reachOf(m.def) - d; }
    }
  }
}
for (const [k, s] of Object.entries(S)) console.log(k, JSON.stringify({ blows: s.blows, dAtBlow: +(s.dStart / s.blows).toFixed(2), unusedReach: +(s.slack / s.blows).toFixed(2), meanD: +(s.d / s.t).toFixed(2), inHisReachPct: Math.round(100 * s.inHis / s.t), inMineOnlyPct: Math.round(100 * s.inMineOnly / s.t) }));
