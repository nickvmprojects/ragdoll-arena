// Per-joint relative angular speed of the weapon arm and how fast each joint's target moves (deg/s),
// for one weapon kind while standing. Finds which joint whips the weapon around.
// Usage: KIND=mace node tools/spin_trace.mjs [seeds=2] [secs=20]
import { Arena } from '../src/sim.js';
import { Brain } from '../src/combat.js';
import { vsub, vlen, qmul, qconj, qtoRotVec } from '../src/math.js';
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 2), secs = +(process.argv[3] || 20), kind = process.env.KIND || 'mace';
const S = {}; const add = (k, v) => (S[k] ??= []).push(v);
for (let seed = 1; seed <= n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  const prevT = new Map();
  for (let i = 0; i < secs * 240; i++) {
    A.step();
    for (const f of A.fighters) {
      if (!f.weapon || f.weapon.kind !== kind || f.weapon.dropped || f.down) continue;
      const act = f.brain.action, ph = act ? act.phase : 'guard';
      const J = f.body.joints;
      for (const nm of ['shoulderR', 'elbowR', 'wristR']) {
        const j = J[nm]; add(`${ph} ${nm} w`, vlen(vsub(j.b.angVel, j.a.angVel)) * 57.3);
        const tg = j.target; if (tg) { const p = prevT.get(j); if (p) add(`${ph} ${nm} tgt`, vlen(qtoRotVec(qmul(qconj(p), tg))) * 57.3 * 240); prevT.set(j, { ...tg }); }
        add(`${ph} ${nm} err`, j.target ? vlen(qtoRotVec(qmul(qconj(j.target), j.relRot()))) * 57.3 : 0);
      }
      add(`${ph} chest w`, vlen(f.body.parts.chest.angVel) * 57.3);
    }
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.floor(p * (s.length - 1))]); };
for (const k of Object.keys(S).sort()) console.log(k.padEnd(24), `p50 ${q(S[k], .5)} p90 ${q(S[k], .9)} p99 ${q(S[k], .99)}`);
