import { SCENARIOS } from '../src/scenarios.js';
const [dx, dz] = (process.argv[2] || '0,1.5').split(',').map(Number);
const A = SCENARIOS.footwork(+(process.argv[3] || 1), dx, dz);
const f = A.fighters[0], P = f.body.parts, c = f.ctrl;
let lastKey = '';
for (let s = 0; s <= 240 * 5; s++) {
  A.step();
  const sw = c.swing;
  const key = c.mode + (c.unweight ? ' unweight ' + c.unweight.side : '') + (sw ? ' swing ' + sw.side + (sw.fixedEnd ? ' fixed' : '') + (sw.catch ? ' CATCH' : '') : '') + (c.pending ? ' pending' : '');
  if (key !== lastKey) {
    console.log(`t=${A.time.toFixed(2)} ${key.padEnd(28)} q=${c.queue.length} fL=(${P.footL.pos.x.toFixed(2)},${P.footL.pos.z.toFixed(2)}) fR=(${P.footR.pos.x.toFixed(2)},${P.footR.pos.z.toFixed(2)}) load=${c.debug.load.L.toFixed(0)}/${c.debug.load.R.toFixed(0)} cpOut=${c.debug.cpOut.toFixed(3)} v=${Math.hypot(c.lastCom.v.x, c.lastCom.v.z).toFixed(2)}${sw && sw.fixedEnd ? ' end=(' + sw.fixedEnd.x.toFixed(2) + ',' + sw.fixedEnd.z.toFixed(2) + ')' : ''}${f.down ? ' DOWN' : ''}`);
    lastKey = key;
  }
  if (f.down) break;
}
