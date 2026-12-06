import { SCENARIOS } from '../src/scenarios.js';
const [dx, dz] = (process.argv[2] || '0,1.5').split(',').map(Number);
const A = SCENARIOS.footwork(+(process.argv[3]||1), dx, dz);
const f = A.fighters[0], P = f.body.parts, c = f.ctrl;
let last = null;
for (let s = 0; s <= 240*6; s++) {
  A.step();
  if (c.swing !== last && c.swing) {
    last = c.swing;
  }
  if (s >= 240 && s % 12 === 0) {
    const sw = c.swing;
    const pitch = Math.asin(Math.max(-1,Math.min(1, -P.chest.R[5])))*57.3; // chest forward tilt approx
    console.log(`t=${A.time.toFixed(2)} ${c.mode}${sw ? '/'+sw.side+' u='+(sw.t/sw.T).toFixed(2)+' end=('+sw.end.x.toFixed(2)+','+sw.end.z.toFixed(2)+')' : ''} com=(${c.lastCom.p.x.toFixed(2)},${c.lastCom.p.y.toFixed(2)},${c.lastCom.p.z.toFixed(2)}) v=(${c.lastCom.v.x.toFixed(2)},${c.lastCom.v.z.toFixed(2)}) cp=(${c.debug.cp.x.toFixed(2)},${c.debug.cp.z.toFixed(2)}) fL=(${P.footL.pos.x.toFixed(2)},${P.footL.pos.y.toFixed(2)},${P.footL.pos.z.toFixed(2)}) fR=(${P.footR.pos.x.toFixed(2)},${P.footR.pos.y.toFixed(2)},${P.footR.pos.z.toFixed(2)}) chestTilt=${pitch.toFixed(0)} ${f.down?'DOWN':''}`);
    if (f.down) break;
  }
}
