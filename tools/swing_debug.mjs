import { SCENARIOS } from '../src/scenarios.js';
const A = SCENARIOS.walk(1);
const f = A.fighters[0], P = f.body.parts, c = f.ctrl;
for (let s = 0; s <= 240*2.1; s++) {
  A.step();
  if (s >= 240*1.25 && s % 6 === 0 && c.swing) {
    const sw = c.swing, foot = P['foot'+sw.side];
    const J = f.body.joints;
    console.log(`t=${A.time.toFixed(3)} ${c.phase} ${sw.side}/${sw.kind} u=${(sw.t/sw.T).toFixed(2)} end=(${sw.end.x.toFixed(2)},${sw.end.z.toFixed(2)}) start=(${sw.start.x.toFixed(2)},${sw.start.z.toFixed(2)}) foot=(${foot.pos.x.toFixed(2)},${foot.pos.y.toFixed(2)},${foot.pos.z.toFixed(2)}) hip=${J['hip'+sw.side].lastMotorTorque.toFixed(0)} knee=${J['knee'+sw.side].lastMotorTorque.toFixed(0)} thighErr=${J['hip'+sw.side].targetWorld ? 'W':'R'}`);
  }
}
