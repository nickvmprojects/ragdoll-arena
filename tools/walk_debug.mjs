import { SCENARIOS } from '../src/scenarios.js';
const A = SCENARIOS.walk(1); A.walkDist = parseFloat(process.argv[2] || '1.5');
const f = A.fighters[0];
for (let s = 0; s <= 240*5; s++) {
  A.step();
  if (s >= 240 && s % 24 === 0) {
    const c = f.ctrl, P = f.body.parts, sw = c.swing;
    console.log(`t=${A.time.toFixed(2)} ${c.phase}${sw? '('+sw.side+','+sw.kind+')':''} pelY=${P.pelvis.pos.y.toFixed(2)} com.z=${c.lastCom.p.z.toFixed(2)} v.z=${c.lastCom.v.z.toFixed(2)} cp.z=${c.debug.cp.z.toFixed(2)} pDes.z=${c.debug.pelvisDes.z.toFixed(2)} pel.z=${P.pelvis.pos.z.toFixed(2)} fL.z=${P.footL.pos.z.toFixed(2)} fR.z=${P.footR.pos.z.toFixed(2)} goal.z=${c.goal? c.goal.z.toFixed(2):'-'} ${f.down?'DOWN':''}`);
    if (f.down) break;
  }
}
