import { SCENARIOS } from '../src/scenarios.js';
const A = SCENARIOS.walk(1); A.walkDist = 1.5;
const f = A.fighters[0], P = f.body.parts, c = f.ctrl;
let lastSwing = null;
for (let s = 0; s <= 240*4.5; s++) {
  A.step();
  if (c.swing && c.swing !== lastSwing) {
    lastSwing = c.swing; const sw = c.swing;
    console.log(`t=${A.time.toFixed(2)} START ${sw.kind} ${sw.side}: from (${sw.start.x.toFixed(2)},${sw.start.z.toFixed(2)}) to (${sw.end.x.toFixed(2)},${sw.end.z.toFixed(2)}) | cp=(${c.debug.cp.x.toFixed(2)},${c.debug.cp.z.toFixed(2)}) cpOut=${(c.debug.cpOut||0).toFixed(3)} com.v=(${c.lastCom.v.x.toFixed(2)},${c.lastCom.v.z.toFixed(2)}) fL=(${P.footL.pos.x.toFixed(2)},${P.footL.pos.z.toFixed(2)}) fR=(${P.footR.pos.x.toFixed(2)},${P.footR.pos.z.toFixed(2)}) yaw=${c.yaw.toFixed(2)}`);
  }
  if (f.down) { console.log('DOWN', A.time.toFixed(2)); break; }
}
