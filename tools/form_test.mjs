// Can fighters form their weapon stance from the spawn pose and hold it? (no movement goal)
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
Controller.tune = JSON.parse(process.argv[2] || '{}');
let falls = 0, n = 0, steps = 0;
for (let seed = 1; seed <= 6; seed++) {
  const A = new Arena(seed, { fighters: 2, unarmed: process.env.UNARMED === '1', noBrain: process.env.NOBRAIN === '1' });
  for (const f of A.fighters) { f.opponent = null; f.ctrl.goal = null; }
  for (let i = 0; i < 240 * 6; i++) A.step();
  for (const f of A.fighters) { n++; if (f.falls) falls++; steps += f.ctrl.stepCount; }
}
console.log(JSON.stringify(Controller.tune), `fell ${falls}/${n}, avg steps ${(steps / n).toFixed(1)}`);
