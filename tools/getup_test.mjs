// Knock a fighter over (big shove) and see whether it gets back up. Prints the get-up stages.
// Usage: node tools/getup_test.mjs [impulse=150] [angle=0 (0 = onto the back, 180 = onto the front)] [seed=1] [who=0] [--trace]
import { SCENARIOS } from '../src/scenarios.js';
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const trace = process.argv.includes('--trace');
const imp = +(args[0] || 150), ang = +(args[1] || 0), seed = +(args[2] || 1), who = +(args[3] || 0);
const A = SCENARIOS.shove(seed, imp, ang, who);
const f = A.fighters[who];
let last = '', lastT = -1;
const T = +(process.env.SECS || 14);
for (let i = 0; i < 240 * T; i++) {
  A.step();
  const g = f.ctrl.getUp;
  const st = f.down ? 'down:' + g.stage : 'up:' + f.ctrl.mode;
  const P = f.body.parts;
  if (st !== last || (trace && A.time - lastT > (+process.env.STRIDE || 0.25))) {
    const d = g.dbg || {};
    console.log(A.time.toFixed(2), st.padEnd(12), 'pel', P.pelvis.pos.y.toFixed(2), 'chest', P.chest.pos.y.toFixed(2), 'stam', f.stamina.toFixed(2),
      trace ? Object.entries(d).filter(([k]) => k !== 'stage').map(([k, v]) => `${k} ${typeof v === 'number' ? v.toFixed(2) : v}`).join(' ') : '');
    last = st; lastT = A.time;
  }
}
console.log('falls', f.falls, 'getUps', f.getUps ?? 0, 'final', f.down ? 'DOWN' : 'standing');
