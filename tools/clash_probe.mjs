// Weapon-on-weapon contacts in duels: approach speed, separation speed right after the solve (bounce),
// penetration depth, impulse, and falls that follow a clash. Usage: node tools/clash_probe.mjs [seeds] [secs]
import { Arena } from '../src/sim.js';
import { vsub, vdot, vlen } from '../src/math.js';
const n = +(process.argv[2] || 4), T = +(process.argv[3] || 40), s0 = +(process.env.SEED0 || 1);
let bindSum = 0, bindN = 0, N = 0, bounce = [], appr = [], pen = [], imp = [], fallsAfter = 0, falls = 0;
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  const lastClash = new Map(); const wasDown = new Map();
  for (let i = 0; i < 240 * T; i++) {
    A.step();
    const w = A.world;
    const seen = new Set();
    for (const c of w.contacts) {
      const ua = c.a.userData, ub = c.b.userData;
      if (!ua?.weapon || !ub?.weapon || ua.owner === ub.owner) continue;
      const key = c.key; if (seen.has(key)) continue; seen.add(key);
      // velocity after this step's solve+integrate along the normal (positive = separating)
      const vn = vdot(vsub(c.a.pointVel(vsub(c.point, c.a.pos)), c.b.pointVel(vsub(c.point, c.b.pos))), c.n);
      if (c.vn0 < -0.3) { N++; appr.push(-c.vn0); bounce.push(vn / -c.vn0); imp.push(c.ln); }
      pen.push(-c.sep);
      if (c.ln > 1) { lastClash.set(ua.owner, A.time); lastClash.set(ub.owner, A.time); }
    }
    for (const f of A.fighters) { if (!f.down) { bindSum += f.bind ?? 0; bindN++; }
      if (f.down && !wasDown.get(f)) { falls++; if (A.time - (lastClash.get(f) ?? -9) < 1.5) fallsAfter++; }
      wasDown.set(f, f.down);
    }
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(p * (s.length - 1))].toFixed(3) : '-'; };
console.log(JSON.stringify({ meanBindN: (bindSum / bindN).toFixed(1), clashes: N, approach_med: q(appr, 0.5), approach_p90: q(appr, 0.9), bounceRatio_med: q(bounce, 0.5), bounceRatio_p90: q(bounce, 0.9), bounceRatio_max: q(bounce, 1), pen_p90: q(pen, 0.9), pen_max: q(pen, 1), imp_med: q(imp, 0.5), imp_p90: q(imp, 0.9), falls, fallsWithin1_5sOfClash: fallsAfter }));
