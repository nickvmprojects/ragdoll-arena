// Knock a fighter over (big shove) and see whether it gets back up. Prints the get-up stages.
import { SCENARIOS } from '../src/scenarios.js';
const imp = +(process.argv[2] || 70), ang = +(process.argv[3] || 0), seed = +(process.argv[4] || 1);
const A = SCENARIOS.shove(seed, imp, ang);
const f = A.fighters[0];
let last = '';
for (let i = 0; i < 240 * 10; i++) {
  A.step();
  const st = f.down ? 'down:' + f.ctrl.getUp.stage : 'up:' + f.ctrl.mode;
  if (st !== last) { console.log(A.time.toFixed(2), st, 'pelvis', f.body.parts.pelvis.pos.y.toFixed(2), 'chest', f.body.parts.chest.pos.y.toFixed(2), 'stam', f.stamina.toFixed(2)); last = st; }
}
console.log('falls', f.falls, 'getUps', f.getUps ?? 0, 'final', f.down ? 'DOWN' : 'standing');
