// Verifies the balance controller: compares the ground force/COP it asked for with what the
// ground actually delivered, and reports COM tracking and muscle saturation, while standing.
import { SCENARIOS } from '../src/scenarios.js';
import { DT } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { vlen, vsub } from '../src/math.js';
Controller.tune = JSON.parse(process.argv[2] || '{}');
const A = SCENARIOS.stand(+(process.argv[3] || 1));
const f = A.fighters[0], P = f.body.parts, J = f.body.joints;
for (let i = 0; i < 240 * 4; i++) {
  A.step();
  if (i % 24 === 0 && f.ctrl.balInfo) {
    const b = f.ctrl.balInfo;
    // actual ground reaction on both feet
    let Fx = 0, Fy = 0, Fz = 0, mx = 0, mz = 0;
    for (const c of A.world.contacts) {
      if (!c.b.isGround || (c.a !== P.footL && c.a !== P.footR)) continue;
      const fn = c.ln / DT, f1 = c.lt1 / DT, f2 = c.lt2 / DT;
      const fx = c.n.x * fn + c.t1.x * f1 + c.t2.x * f2, fy = c.n.y * fn + c.t1.y * f1 + c.t2.y * f2, fz = c.n.z * fn + c.t1.z * f1 + c.t2.z * f2;
      Fx += fx; Fy += fy; Fz += fz; mx += c.point.x * fy; mz += c.point.z * fy;
    }
    const copAct = Fy > 1 ? { x: mx / Fy, z: mz / Fy } : null;
    const sat = Object.values(J).filter((j) => j.tau && j.tauApplied >= j.maxTorque * j.strengthScale * 0.98).map((j) => j.name);
    console.log(`t=${A.time.toFixed(2)} F want (${b.F.x.toFixed(0)},${b.F.y.toFixed(0)},${b.F.z.toFixed(0)}) got (${Fx.toFixed(0)},${Fy.toFixed(0)},${Fz.toFixed(0)}) | COP want (${b.cop.x.toFixed(3)},${b.cop.z.toFixed(3)}) got ${copAct ? '(' + copAct.x.toFixed(3) + ',' + copAct.z.toFixed(3) + ')' : '-'} | com err ${vlen(vsub({ x: b.com.p.x, y: 0, z: b.com.p.z }, { x: f.ctrl.debug.support.x, y: 0, z: f.ctrl.debug.support.z })).toFixed(3)} pelvisY ${P.pelvis.pos.y.toFixed(3)} | sat [${sat}] ${f.down ? 'DOWN' : ''}`);
  }
}
