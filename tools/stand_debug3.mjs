import { Arena } from '../src/sim.js';
const A = new Arena(1, { fighters: 2 });
for (const x of A.fighters) { x.opponent = null; x.ctrl.noMove = true; x.ctrl.noStep = true; }
const f = A.fighters[1];
let prevW = 0;
for (let s = 0; s <= 240*2.1; s++) {
  A.step();
  const w = Math.hypot(f.body.parts.pelvis.angVel.x, f.body.parts.pelvis.angVel.y, f.body.parts.pelvis.angVel.z);
  if (s > 240*2.03 && s < 240*2.06) {
    const lim = A.world.joints.filter(j => j.a.group===2 && j.limRows.length).map(j => j.name+':'+j.limRows.map(r=>r.k).join(''));
    const big = Object.values(f.body.joints).map(j=>[j.name,j.lastMotorTorque]).filter(x=>x[1]>50).map(x=>x[0]+'='+x[1].toFixed(0));
    const rv = f.body.joints.ankleR.rv, rvl = f.body.joints.ankleL.rv;
    console.log(`t=${A.time.toFixed(4)} w=${w.toFixed(3)} lim=[${lim}] tq=[${big}] ankleR rv=${rv.x.toFixed(2)},${rv.y.toFixed(2)},${rv.z.toFixed(2)} ankleL rv=${rvl.x.toFixed(2)},${rvl.y.toFixed(2)},${rvl.z.toFixed(2)} yaw=${f.ctrl.yaw.toFixed(3)} pelDes=${f.ctrl.debug.pelvisDes.x.toFixed(3)},${f.ctrl.debug.pelvisDes.z.toFixed(3)} footyawL=${Math.atan2(2*(f.body.parts.footL.q.w*f.body.parts.footL.q.y),1).toFixed(2)}`);
  }
  prevW = w;
}
