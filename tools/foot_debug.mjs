import { SCENARIOS } from '../src/scenarios.js';
import { DT } from '../src/sim.js';
const A = SCENARIOS.walk(1);
const f = A.fighters[0], P = f.body.parts;
for (let s = 0; s <= 240*1.95; s++) {
  A.step();
  if (s >= 240*1.55 && s % 6 === 0) {
    const info = ['L','R'].map(side => {
      const foot = P['foot'+side];
      const cs = A.world.contacts.filter(c => c.a === foot && c.b.isGround);
      const N = cs.reduce((a,c)=>a+c.ln,0)/DT, T = cs.reduce((a,c)=>a+Math.hypot(c.lt1,c.lt2),0)/DT;
      return `${side}: n=${cs.length} N=${N.toFixed(0)} T=${T.toFixed(0)} vz=${foot.vel.z.toFixed(2)} y=${foot.pos.y.toFixed(3)} tilt=${(Math.acos(Math.min(1,Math.abs(foot.R[4])))*57.3).toFixed(0)}° ankleS=${f.body.joints['ankle'+side].strengthScale.toFixed(2)}`;
    }).join(' | ');
    console.log(`t=${A.time.toFixed(3)} ${f.ctrl.phase} ${info}`);
  }
}
