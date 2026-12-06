// Long idle: fighters form their weapon stance and simply hold it for 20 s. Any fall is a bug.
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
Controller.tune = JSON.parse(process.argv[2] || '{}');
const res = [];
let falls = 0;
for (let seed = 1; seed <= 8; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  for (const f of A.fighters) f.opponent = null;
  const first = A.fighters.map(() => null);
  for (let i = 0; i < 240 * 20; i++) { A.step(); A.fighters.forEach((f, k) => { if (f.falls && first[k] === null) first[k] = A.time; }); }
  A.fighters.forEach((f, k) => { if (first[k] !== null) { falls++; res.push(`seed ${seed} ${f.name} fell at ${first[k].toFixed(1)}s (steps ${f.ctrl.stepCount})`); } });
}
console.log(JSON.stringify(Controller.tune), `falls ${falls}/16`); if (res.length) console.log('  ' + res.join('\n  '));
