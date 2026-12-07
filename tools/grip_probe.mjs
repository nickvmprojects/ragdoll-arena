// Grip slip and self-overlap: how far each weapon has twisted in the hand (deg from the grip target)
// and how often the weapon passes through its own wielder's body. Usage: node tools/grip_probe.mjs [seeds] [secs]
import { Arena } from '../src/sim.js';
import { qtoRotVec, vlen, vsub, vdot, vscale, vadd, qrot, clamp } from '../src/math.js';
const n = +(process.argv[2] || 4), T = +(process.argv[3] || 40), s0 = +(process.env.SEED0 || 1);
const segOf = (b) => { const s = b.shape, a = qrot(b.q, s.axis ?? { x: 0, y: 1, z: 0 }); const hl = s.hl ?? 0; return [vsub(b.pos, vscale(a, hl)), vadd(b.pos, vscale(a, hl)), s.r ?? 0.06]; };
function segDist(p1, q1, p2, q2) { // closest distance between segments
  const d1 = vsub(q1, p1), d2 = vsub(q2, p2), r = vsub(p1, p2), a = vdot(d1, d1), e = vdot(d2, d2), f = vdot(d2, r);
  let s, t; if (a < 1e-9 && e < 1e-9) return vlen(r);
  if (a < 1e-9) { s = 0; t = clamp(f / e, 0, 1); } else { const c = vdot(d1, r); if (e < 1e-9) { t = 0; s = clamp(-c / a, 0, 1); } else { const b = vdot(d1, d2), den = a * e - b * b; s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0; t = (b * s + f) / e; if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); } } }
  return vlen(vsub(vadd(p1, vscale(d1, s)), vadd(p2, vscale(d2, t))));
}
const st = {};
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  for (let i = 0; i < 240 * T; i++) {
    A.step();
    if (i % 8) continue;
    for (const f of A.fighters) {
      if (!f.weapon) continue;
      const k = f.weapon.kind + (f.down ? '-down' : ''), S = st[k] ??= { n: 0, slip: [], inside: 0, parts: {} };
      S.n++;
      const sl = vlen(qtoRotVec(f.weapon.grip.relRot())) * 57.3; S.slip.push(sl);
      if (sl > 30) { S.big = (S.big ?? 0) + 1; f._slipT = (f._slipT ?? 0) + 8 / 240; } else if (f._slipT) { (S.runs ??= []).push(f._slipT); f._slipT = 0; }
      let hit = null;
      for (const wb of f.weapon.bodies) {
        const [a1, b1, r1] = segOf(wb);
        for (const [nm, pb] of Object.entries(f.body.parts)) {
          if (/hand|forearm/.test(nm) && nm.endsWith('R')) continue;
          const [a2, b2, r2] = segOf(pb);
          if (segDist(a1, b1, a2, b2) < r1 + r2 - 0.02) { hit = nm; break; }
        }
        if (hit) break;
      }
      if (hit) { S.inside++; S.parts[hit] = (S.parts[hit] ?? 0) + 1; }
    }
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))].toFixed(0); };
for (const [k, S] of Object.entries(st)) console.log(k, JSON.stringify({ samples: S.n, slip_med: q(S.slip, 0.5), slip_p90: q(S.slip, 0.9), slip_max: q(S.slip, 1), over30_pct: (100 * (S.big ?? 0) / S.n).toFixed(1), slipRuns_s: (S.runs ?? []).map((x) => x.toFixed(2)).slice(0, 12).join(' '), gripStr: undefined, insideOwnBody_pct: (100 * S.inside / S.n).toFixed(1), parts: S.parts }));
