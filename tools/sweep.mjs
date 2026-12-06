// Parameter sweep for footwork: runs the direction matrix for each combo, prints pass rates.
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { v3, vlen, vsub, vflat } from '../src/math.js';
const dirs = { fwd: [0, 1.5], back: [0, -1.0], left: [1.0, 0], right: [-1.0, 0], diag: [0.8, 0.8] };
function run(tune, seeds = 2) {
  Controller.tune = tune;
  let pass = 0, total = 0, falls = 0;
  for (const [, [dx, dz]] of Object.entries(dirs)) for (let seed = 1; seed <= seeds; seed++) {
    const A = new Arena(seed, { fighters: 2 });
    for (const f of A.fighters) f.opponent = null;
    const goals = A.fighters.map((f) => { const p = f.body.parts.pelvis.pos, c = Math.cos(f.spawnYaw), s = Math.sin(f.spawnYaw); return v3(p.x + dx * c + dz * s, 0, p.z - dx * s + dz * c); });
    for (let i = 0; i < 240 * 7; i++) { if (A.time > 1) A.fighters.forEach((f, k) => { f.ctrl.goal = goals[k]; }); A.step(); }
    A.fighters.forEach((f, k) => { total++; if (f.down) falls++; else if (vlen(vflat(vsub(f.body.parts.pelvis.pos, goals[k]))) < 0.35) pass++; });
  }
  return { pass, total, falls };
}
const grid = JSON.parse(process.argv[2]);
const keys = Object.keys(grid);
const combos = keys.reduce((acc, k) => acc.flatMap((c) => grid[k].map((v) => ({ ...c, [k]: v }))), [{}]);
for (const c of combos) { const r = run(c); console.log(JSON.stringify(c), `pass ${r.pass}/${r.total} falls ${r.falls}`); }
