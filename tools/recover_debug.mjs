import { SCENARIOS } from '../src/scenarios.js';
const A = SCENARIOS.walk(1);
const f = A.fighters[0], P = f.body.parts, c = f.ctrl;
let last = null;
for (let s = 0; s <= 240*2.7; s++) {
  A.step();
  const sw = c.swing;
  if (sw && sw !== last) {
    last = sw;
    console.log(`t=${A.time.toFixed(3)} NEW ${sw.kind} ${sw.side} start=(${sw.start.x.toFixed(2)},${sw.start.z.toFixed(2)}) end=(${sw.end.x.toFixed(2)},${sw.end.z.toFixed(2)}) cp=(${c.debug.cp.x.toFixed(2)},${c.debug.cp.z.toFixed(2)}) yaw=${c.yaw.toFixed(2)}`);
  }
  if (sw && s % 12 === 0) console.log(`   t=${A.time.toFixed(3)} ${c.phase} u=${(sw.t/sw.T).toFixed(2)} end=(${sw.end.x.toFixed(2)},${sw.end.z.toFixed(2)}) foot=(${P['foot'+sw.side].pos.x.toFixed(2)},${P['foot'+sw.side].pos.y.toFixed(2)},${P['foot'+sw.side].pos.z.toFixed(2)}) lifted=${sw.lifted}`);
}
