import { SCENARIOS } from '../src/scenarios.js';
import { DT } from '../src/sim.js';
const A = SCENARIOS[process.argv[2]||'stand'](1);
const f = A.fighters[0], P = f.body.parts;
let row = [];
for (let s = 0; s <= 240*1.2; s++) {
  A.step();
  if (s >= 240) {
    const cs = A.world.contacts.filter(c => c.b.isGround && c.a.group === P.pelvis.group);
    const N = cs.reduce((a,c)=>a+c.ln,0)/DT;
    row.push(`${N.toFixed(0)}(${cs.length})`);
  }
}
console.log('ground force N per step (contacts):', row.join(' '));
console.log('weight', (f.ctrl.lastCom.m*9.81).toFixed(0));
