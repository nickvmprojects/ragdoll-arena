// Get-up from knockdowns in many directions (duel falls are rarely straight back or front).
// Usage: node tools/getup_angles.mjs [seeds=2] [impulse=150]  env ANGLES=0,45,..., SECS=25, STAM
import { SCENARIOS } from '../src/scenarios.js';
const nS = +(process.argv[2] || 2), imp = +(process.argv[3] || 150), T = +(process.env.SECS || 25), s0 = +(process.env.SEED0 || 1);
const angles = (process.env.ANGLES || '0,45,90,135,180,225,270,315').split(',').map(Number);
let stood = 0, runs = 0; const fails = {}, byAng = {}, byWho = {};
for (let seed = s0; seed < s0 + nS; seed++) for (const ang of angles) for (const who of [0, 1]) {
  const A = SCENARIOS.shove(seed, imp, ang, who), f = A.fighters[who];
  if (process.env.STAM) { const st = +process.env.STAM, o = A.onStep; A.onStep = () => { o(); if (A.time < 1.6) f.stamina = st; }; }
  let fell = false, up = false;
  for (let i = 0; i < 240 * T && !up; i++) { A.step(); if (f.down) fell = true; else if (fell) up = true; }
  if (!fell) continue;
  runs++; if (up) stood++;
  byAng[ang] = byAng[ang] || [0, 0]; byAng[ang][1]++; if (up) byAng[ang][0]++;
  byWho[f.name] = byWho[f.name] || [0, 0]; byWho[f.name][1]++; if (up) byWho[f.name][0]++;
  for (const x of f.ctrl.getUp.failLog || []) fails[x] = (fails[x] || 0) + 1;
}
console.log(JSON.stringify({ stood, runs, byWho, byAng, fails }));
