// Get-up under wounds: does a hurt fighter still get up, and does a badly hurt one fail?
// Knocks each fighter down (as getup_bench), then weakens muscles right after the fall.
// Usage: node tools/getup_wounds.mjs [seeds=4]
import { SCENARIOS } from '../src/scenarios.js';
const nSeeds = +(process.argv[2] || 4), T = +(process.env.SECS || 30);
const CASES = {
  healthy: {},
  'one leg at 50%': { hipR: 0.5, kneeR: 0.5, ankleR: 0.5 },
  'both legs at 40%': { hipR: 0.4, kneeR: 0.4, ankleR: 0.4, hipL: 0.4, kneeL: 0.4, ankleL: 0.4 },
  'both legs at 20%': { hipR: 0.2, kneeR: 0.2, ankleR: 0.2, hipL: 0.2, kneeL: 0.2, ankleL: 0.2 },
  'post arm at 20%': { shoulderL: 0.2, elbowL: 0.2 },
};
for (const [name, inj] of Object.entries(CASES)) {
  let stood = 0, runs = 0, tStand = 0;
  for (let seed = 1; seed <= nSeeds; seed++) for (const [who, ang] of [[0, 0], [1, 180]]) {
    const A = SCENARIOS.shove(seed, 150, ang, who), f = A.fighters[who];
    let hurt = false, st = null;
    for (let i = 0; i < 240 * T; i++) {
      A.step();
      if (!hurt && f.down) { hurt = true; for (const [j, v] of Object.entries(inj)) f.body.joints[j].injuryScale = v; }
      if (hurt && !f.down && st == null) st = A.time;
    }
    runs++; if (st != null) { stood++; tStand += st; }
  }
  console.log(`${name.padEnd(18)} stood ${stood}/${runs}${stood ? `, mean ${(tStand / stood).toFixed(1)} s` : ''}`);
}
