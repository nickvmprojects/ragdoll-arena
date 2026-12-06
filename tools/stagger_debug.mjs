import { SCENARIOS } from '../src/scenarios.js';
import { DT } from '../src/sim.js';
import { v3 } from '../src/math.js';
const A = SCENARIOS.walk(1); A.walkDist = parseFloat(process.argv[2] || '0.25');
const f = A.fighters[0], P = f.body.parts, J = f.body.joints;
for (let s = 0; s <= 240*4; s++) {
  A.step();
  if (s % 48 === 0) {
    const tang = ['L','R'].map(side => { const cs = A.world.contacts.filter(c => c.a === P['foot'+side] && c.b.isGround); return [cs.reduce((a,c)=>a+c.ln,0)/DT, cs.reduce((a,c)=>a+c.lt1,0)/DT, cs.reduce((a,c)=>a+c.lt2,0)/DT].map(x=>x.toFixed(0)).join('/'); });
    const tq = ['hipL','kneeL','ankleL','hipR','kneeR','ankleR'].map(n => n.replace(/hip|knee|ankle/, m=>m[0])+'='+J[n].lastMotorTorque.toFixed(0)).join(' ');
    console.log(`t=${A.time.toFixed(2)} ${f.ctrl.phase} pel=(${P.pelvis.pos.x.toFixed(2)},${P.pelvis.pos.y.toFixed(2)},${P.pelvis.pos.z.toFixed(2)}) des=(${f.ctrl.debug.pelvisDes.x.toFixed(2)},${f.ctrl.debug.pelvisDes.z.toFixed(2)}) fL=(${P.footL.pos.x.toFixed(2)},${P.footL.pos.z.toFixed(2)}) fR=(${P.footR.pos.x.toFixed(2)},${P.footR.pos.z.toFixed(2)}) N/T: L ${tang[0]} R ${tang[1]} | ${tq}`);
  }
}
