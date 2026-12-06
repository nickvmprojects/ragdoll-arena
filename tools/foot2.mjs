import { SCENARIOS } from '../src/scenarios.js';
import { DT } from '../src/sim.js';
import { qrot, v3 } from '../src/math.js';
const A = SCENARIOS.walk(1);
const f = A.fighters[0], P = f.body.parts, c = f.ctrl, J = f.body.joints;
const side = process.argv[2] || 'L';
for (let s = 0; s <= 240*2.1; s++) {
  A.step();
  if (s >= 240*1.5 && s % 6 === 0) {
    const foot = P['foot'+side];
    const fw = qrot(foot.q, v3(0,0,1));
    const pitch = Math.asin(fw.y)*57.3;
    const cs = A.world.contacts.filter(k => k.a === foot && k.b.isGround);
    const N = cs.reduce((a,k)=>a+k.ln,0)/DT, Tz = cs.reduce((a,k)=>a+(k.lt1*k.t1.z+k.lt2*k.t2.z),0)/DT;
    const aj = J['ankle'+side];
    console.log(`t=${A.time.toFixed(3)} ${c.phase}${c.swing?'/'+c.swing.side:''} foot.z=${foot.pos.z.toFixed(3)} y=${foot.pos.y.toFixed(3)} vz=${foot.vel.z.toFixed(2)} pitch=${pitch.toFixed(1)}° contacts=${cs.length} N=${N.toFixed(0)} Fz=${Tz.toFixed(0)} ankleT=${aj.lastMotorTorque.toFixed(0)}/${(aj.maxTorque*aj.strengthScale).toFixed(0)} mode=${aj.targetWorld?'W':'R'} kneeT=${J['knee'+side].lastMotorTorque.toFixed(0)} hipT=${J['hip'+side].lastMotorTorque.toFixed(0)}`);
  }
}
