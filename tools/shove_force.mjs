// After a forward shove on a settled fighter: requested vs actually delivered horizontal ground force.
import { Arena, DT } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { v3 } from '../src/math.js';
Controller.tune = JSON.parse(process.argv[2] || '{}');
const A = new Arena(1, { fighters: 2 });
for (const f of A.fighters) f.opponent = null;
const f = A.fighters[+(process.env.WHO || 1)], c = f.ctrl, P = f.body.parts;
let calm = 0, pushT = 99, pushed = false, sumW = 0, sumG = 0, n = 0;
for (let i = 0; i < 240 * 7; i++) {
  const v = c.lastCom ? Math.hypot(c.lastCom.v.x, c.lastCom.v.z) : 0;
  calm = c.mode === 'stand' && !c.unweight && v < 0.05 && A.time > 1 ? calm + 1 / 240 : 0;
  if (pushT === 99 && calm > 0.5) { pushT = A.time + 0.3; c.noStep = true; c.noMove = true; }
  if (!pushed && A.time > pushT) { pushed = true; const a = c.yaw; P.chest.applyImpulse(v3(Math.sin(a) * 15, 0, Math.cos(a) * 15), v3()); }
  A.step();
  if (pushed && A.time < pushT + 0.5) {
    const fw = { x: Math.sin(c.yaw), z: Math.cos(c.yaw) };
    let g = 0;
    for (const k of A.world.contacts) if (k.b.isGround && (k.a === P.footL || k.a === P.footR)) {
      const fx = (k.n.x * k.ln + k.t1.x * k.lt1 + k.t2.x * k.lt2) / DT, fz = (k.n.z * k.ln + k.t1.z * k.lt1 + k.t2.z * k.lt2) / DT;
      g += fx * fw.x + fz * fw.z;
    }
    sumW += c.balInfo.F.x * fw.x + c.balInfo.F.z * fw.z; sumG += g; n++;
  }
}
console.log(JSON.stringify(Controller.tune), `avg horizontal force over 0.5 s after shove: requested ${(sumW / n).toFixed(0)} N, delivered ${(sumG / n).toFixed(0)} N, ${f.down ? 'FELL' : 'stood'}`);
