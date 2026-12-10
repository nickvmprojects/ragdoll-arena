// v0.10 kill-credit check: N fights of a scenario; prints every out fighter, how he went out and who got the kill.
// Usage: node tools/v10_kills.mjs [scenario=8v8x] [n=1] [secs=60] [seed0=1]
import { SCENARIOS6 } from '../src/v6/sim6.js';
const [scn = '8v8x', n = 1, secs = 60, s0 = 1] = process.argv.slice(2);
let outs = 0, credited = 0, ff = 0;
for (let seed = +s0; seed < +s0 + +n; seed++) {
  const A = SCENARIOS6[scn](seed); const t0 = Date.now();
  while (A.time < +secs && !A.over) A.step();
  for (const e of A.log) if (e.type === 'kill' || (e.type === 'injury')) console.log(`${e.t.toFixed(1)} ${e.text}`);
  for (const f of A.fighters) if (f.out) { outs++; if (f.killedBy) credited++; if (f.killedBy && f.killedBy.team === f.team) ff++; }
  console.log(`seed ${seed}: t=${A.time.toFixed(1)} cpu ${(Date.now() - t0) / 1000}s kills ${A.fighters.filter((f) => f.kills).map((f) => f.name + ':' + f.kills).join(' ')}`);
}
console.log(`out ${outs}, credited ${credited}, friendly ${ff}`);
