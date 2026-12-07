// Spin probe (v0.5e): how fast weapons rotate in the hand and in the world. Nick (Dec 7): the mace spins
// like a nunchaku. Measures, per weapon and attack phase, while the wielder stands and holds it:
//  wW  = weapon world angular speed (deg/s), wRel = weapon vs forearm angular speed (deg/s),
//  ang = haft vs forearm-axis angle (deg; 90 = hammer grip), grip = twist in the hand (deg),
//  rev = windows (0.5 s) where the weapon turned > 360 deg relative to the forearm (nunchaku turns),
//  nolim = share of samples whose grip joint has no limits (after a re-grip).
// Usage: node tools/spin_probe.mjs [seeds=4] [secs=40]   (SEED0, BRAIN, SWING env)
import { Arena } from '../src/sim.js';
import { Brain } from '../src/combat.js';
import { v3, vsub, vlen, vdot, qrot, qtoRotVec } from '../src/math.js';
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 4), secs = +(process.argv[3] || 40), s0 = +(process.env.SEED0 || 1);
const S = {}, t0 = Date.now();
const add = (k, key, v) => ((S[k] ??= {})[key] ??= []).push(v);
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  const acc = A.fighters.map(() => ({ a: 0, n: 0 }));
  for (let i = 0; i < secs * 240; i++) {
    A.step();
    A.fighters.forEach((f, k) => {
      const w = f.weapon; if (!w || w.dropped || f.down) { acc[k].a = 0; acc[k].n = 0; return; }
      const fa = f.body.parts.forearmR, hb = w.bodies[0];
      const wRel = vlen(vsub(hb.angVel, fa.angVel)) * 57.3, wW = vlen(hb.angVel) * 57.3;
      acc[k].a += wRel / 240; acc[k].n++;
      if (acc[k].n >= 120) { const K = w.kind; S[K] ??= {}; S[K].win = (S[K].win ?? 0) + 1; if (acc[k].a > 360) S[K].rev = (S[K].rev ?? 0) + 1; acc[k].a = 0; acc[k].n = 0; }
      if (i % 4) return;
      const act = f.brain && f.brain.action, ph = act ? act.phase : 'guard';
      const fax = qrot(fa.q, v3(0, 1, 0)), wax = qrot(hb.q, v3(0, 0, 1));
      const ang = Math.acos(Math.max(-1, Math.min(1, vdot(fax, wax)))) * 57.3;
      const grip = vlen(qtoRotVec(w.grip.relRot())) * 57.3;
      for (const key of [w.kind, `${w.kind}/${ph}`]) { add(key, 'wW', wW); add(key, 'wRel', wRel); add(key, 'ang', ang); add(key, 'grip', grip); add(key, 'nolim', w.grip.limits ? 0 : 1); }
    });
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.floor(p * (s.length - 1))]); };
for (const [k, v] of Object.entries(S)) {
  if (!v.wW) continue;
  const top = k.split('/')[0], r = S[top];
  console.log(k.padEnd(14), `n ${v.wW.length}`, `wW p50/p90/p99 ${q(v.wW, .5)}/${q(v.wW, .9)}/${q(v.wW, .99)}`, `wRel p50/p90/p99 ${q(v.wRel, .5)}/${q(v.wRel, .9)}/${q(v.wRel, .99)}`, `ang p10/50/90 ${q(v.ang, .1)}/${q(v.ang, .5)}/${q(v.ang, .9)}`, `grip p50/p90/max ${q(v.grip, .5)}/${q(v.grip, .9)}/${q(v.grip, 1)}`, `nolim ${(100 * v.nolim.reduce((a, b) => a + b, 0) / v.nolim.length).toFixed(0)}%`, k === top ? `rev ${r.rev ?? 0}/${r.win ?? 0}` : '');
}
console.log(`(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
