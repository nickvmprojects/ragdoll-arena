// Get-up benchmark: knock a fighter down (big chest shove), give it SECS seconds, and report the
// furthest get-up stage it reached and whether it stood. Usage: node tools/getup_bench.mjs [seeds=3] [impulse=150]
// Each seed: Urist knocked onto his back (shoved from the front) and Domas onto his front (from behind).
import { SCENARIOS } from '../src/scenarios.js';
const nSeeds = +(process.argv[2] || 3), imp = +(process.argv[3] || 150), T = +(process.env.SECS || 30);
const ORDER = ['lie', 'roll', 'sit', 'bridge', 'sweep', 'kneel', 'rise', 'rock', 'squatRise'];
let stood = 0, runs = 0, refell = 0; const failsBy = {};
const t0 = Date.now();
const seed0 = +(process.env.SEED0 || 1);
for (let seed = seed0; seed < seed0 + nSeeds; seed++) {
  for (const [who, ang, label] of [[0, 0, 'onto back'], [1, 180, 'onto front']]) {
    const A = SCENARIOS.shove(seed, imp, ang, who), f = A.fighters[who];
    if (process.env.STAM) { const st = +process.env.STAM, o = A.onStep; A.onStep = () => { o(); if (A.time < 1.6) f.stamina = st; }; }
    let best = -1, standT = null, fails = 0, last = '', refall = null;
    for (let i = 0; i < 240 * T; i++) {
      A.step();
      const g = f.ctrl.getUp;
      if (f.down) { best = Math.max(best, ORDER.indexOf(g.stage)); if (g.stage === 'lie' && last !== 'lie' && last) fails++; last = g.stage; }
      else if (f.getUps && standT == null) standT = A.time;
      if (standT != null && refall == null && f.down) refall = A.time - standT;
    }
    runs++; if (f.getUps) stood++; if (f.getUps && refall != null) refell++;
    for (const x of f.ctrl.getUp.failLog || []) failsBy[x] = (failsBy[x] || 0) + 1;
    console.log(`seed ${seed} ${f.name} ${label}: furthest ${ORDER[best] ?? '-'}, ${f.getUps ? `stood up at ${standT.toFixed(1)} s${refall != null ? ` (fell again ${refall.toFixed(1)} s later)` : ''}` : 'never stood'}, final ${f.down ? 'down' : 'standing'}, stamina ${f.stamina.toFixed(2)}`);
  }
}
console.log('fails by stage', JSON.stringify(failsBy));
console.log(`refell ${refell}`);
console.log(`stood ${stood}/${runs} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
