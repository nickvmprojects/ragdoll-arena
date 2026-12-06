// Parameter sweep for footwork: runs the direction matrix for each combo, prints pass rates.
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { v3, vlen, vsub, vflat } from '../src/math.js';
const dirs = process.env.CIRCLE === '1' ? { circ1: 'c', circ2: 'c', circ3: 'c', circ4: 'c', circ5: 'c' } : { fwd: [0, 1.5], back: [0, -1.0], left: [1.0, 0], right: [-1.0, 0], diag: [0.8, 0.8] };
function run(tune, seeds = 2) {
  Controller.tune = tune;
  let pass = 0, total = 0, falls = 0;
  let di = 0;
  for (const [, dd] of Object.entries(dirs)) for (let seed = 1; seed <= seeds; seed++) {
    di++;
    if (dd === 'c') { // circle a fixed point 1.5 m ahead, facing it, like circling an opponent
      const A = new Arena(seed + di * 10, { fighters: 2, noBrain: process.env.NOBRAIN === '1', unarmed: process.env.UNARMED === '1' });
      for (const f of A.fighters) f.opponent = null;
      const centers = A.fighters.map((f) => { const p = f.body.parts.pelvis.pos; return v3(p.x + Math.sin(f.spawnYaw) * 1.5, 0, p.z + Math.cos(f.spawnYaw) * 1.5); });
      const a0 = A.fighters.map((f, k) => Math.atan2(f.body.parts.pelvis.pos.x - centers[k].x, f.body.parts.pelvis.pos.z - centers[k].z));
      const dirSign = seed % 2 ? 1 : -1;
      for (let i = 0; i < 240 * 7; i++) {
        if (A.time > 1) A.fighters.forEach((f, k) => {
          const a = a0[k] + dirSign * 0.35 * (A.time - 1);
          f.ctrl.goal = v3(centers[k].x + Math.sin(a) * 1.5, 0, centers[k].z + Math.cos(a) * 1.5);
          f.ctrl.faceTarget = centers[k];
        });
        A.step();
      }
      A.fighters.forEach((f) => { total++; if (f.down) falls++; else pass++; });
      continue;
    }
    const [dx, dz] = dd;
    const A = new Arena(seed, { fighters: 2, noBrain: process.env.NOBRAIN === '1', unarmed: process.env.UNARMED === '1' });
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
