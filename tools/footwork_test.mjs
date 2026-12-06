// Footwork robustness matrix: each fighter walks to a goal in a given direction (facing fixed), then holds.
import { Arena, DT } from '../src/sim.js';
import { Controller } from '../src/controller.js';
if (process.env.TUNE) Controller.tune = JSON.parse(process.env.TUNE);
import { v3, vlen, vsub, vflat } from '../src/math.js';
const dirs = { fwd: [0, 1.5], back: [0, -1.0], left: [1.0, 0], right: [-1.0, 0], diag: [0.8, 0.8], far: [0, 3.0] };
let fails = 0, total = 0;
const rows = [];
for (const [name, [dx, dz]] of Object.entries(dirs)) {
  for (let seed = 1; seed <= 3; seed++) {
    const A = new Arena(seed, { fighters: 2 });
    for (const f of A.fighters) { f.opponent = null; f.brain = null; f.ctrl.yaw = f.spawnYaw; }
    const goals = A.fighters.map((f) => {
      const p = f.body.parts.pelvis.pos, c = Math.cos(f.spawnYaw), s = Math.sin(f.spawnYaw);
      // goal in the fighter's own frame (fwd = +z local, left = +x local)
      return v3(p.x + dx * c + dz * s, 0, p.z - dx * s + dz * c);
    });
    for (let i = 0; i < 240 * 8; i++) {
      if (A.time > 1) A.fighters.forEach((f, k) => { f.ctrl.goal = goals[k]; });
      A.step();
    }
    for (const [k, f] of A.fighters.entries()) {
      total++;
      const err = vlen(vflat(vsub(f.body.parts.pelvis.pos, goals[k])));
      const ok = !f.down && err < 0.35;
      if (!ok) fails++;
      rows.push(`${name.padEnd(5)} seed ${seed} ${f.name.padEnd(5)}: ${f.down ? 'FELL at ' + f.downTime.toFixed(1) + 's' : 'standing'}, ${err.toFixed(2)} m from goal, ${f.ctrl.stepCount} steps`);
    }
  }
}
console.log(rows.join('\n'));
console.log(`\nfootwork: ${total - fails}/${total} passed`);
