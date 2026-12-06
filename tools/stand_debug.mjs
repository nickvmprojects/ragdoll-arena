import { Arena, DT } from '../src/sim.js';
import { vlen, vsub, vflat } from '../src/math.js';
const A = new Arena(1, { fighters: 2 });
const f = A.fighters[1]; // Domas
A.fighters[0].opponent = null; f.opponent = null;
const noStep = process.argv.includes('--nostep');
for (const x of A.fighters) { x.ctrl.noMove = true; if (noStep) x.ctrl.noStep = true; }
if (noStep) for (const x of A.fighters) x.ctrl.cooldown = 1e9;
for (let s = 0; s <= 240*3; s++) {
  if (noStep) for (const x of A.fighters) { if (x.ctrl.phase==='swing') {} }
  A.step();
  if (s % 24 === 0) {
    const P = f.body.parts, c = f.ctrl;
    const com = c.lastCom;
    const sat = Object.values(f.body.joints).filter(j => j.lastMotorTorque > 0.95*j.maxTorque).map(j=>j.name);
    console.log(`t=${A.time.toFixed(2)} phase=${c.phase} pelvisY=${P.pelvis.pos.y.toFixed(3)} head=(${P.head.pos.x.toFixed(2)},${P.head.pos.y.toFixed(2)},${P.head.pos.z.toFixed(2)}) com=(${com.p.x.toFixed(2)},${com.p.z.toFixed(2)}) sup=(${c.debug.support.x.toFixed(2)},${c.debug.support.z.toFixed(2)}) cp=(${c.debug.cp.x.toFixed(2)},${c.debug.cp.z.toFixed(2)}) footLy=${P.footL.pos.y.toFixed(3)} sat=[${sat}] down=${f.down}`);
  }
}
