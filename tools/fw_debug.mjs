import { SCENARIOS } from '../src/scenarios.js';
const [dx, dz] = (process.argv[2] || '1,0').split(',').map(Number);
const A = SCENARIOS.footwork(1, dx, dz);
const f = A.fighters[0], P = f.body.parts, c = f.ctrl;
for (let s = 0; s <= 240*2.6; s++) {
  A.step();
  if (s >= 240 && s % 12 === 0) {
    const sw = c.swing;
    console.log(`t=${A.time.toFixed(2)} ${c.phase}${sw ? '/'+sw.kind+'/'+sw.side+' end=('+sw.end.x.toFixed(2)+','+sw.end.z.toFixed(2)+')' : ''} fL=(${P.footL.pos.x.toFixed(2)},${P.footL.pos.y.toFixed(2)},${P.footL.pos.z.toFixed(2)}) fR=(${P.footR.pos.x.toFixed(2)},${P.footR.pos.y.toFixed(2)},${P.footR.pos.z.toFixed(2)}) com=(${c.lastCom.p.x.toFixed(2)},${c.lastCom.p.z.toFixed(2)}) v=(${c.lastCom.v.x.toFixed(2)},${c.lastCom.v.z.toFixed(2)}) load=${c.debug.load.L.toFixed(0)}/${c.debug.load.R.toFixed(0)} yaw=${c.yaw.toFixed(2)} goal=(${c.goal?c.goal.x.toFixed(2):'-'},${c.goal?c.goal.z.toFixed(2):'-'})`);
  }
}
