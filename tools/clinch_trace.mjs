// Trace a clinch grab tick by tick: force on the grab joint, slip, hand offset. Usage: SEED=4 T0=14 T1=17 node tools/clinch_trace.mjs
import { Arena } from '../src/sim.js';
import { Brain, CLINCH } from '../src/combat.js';
import { vlen, vsub } from '../src/math.js';
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const A = new Arena(+(process.env.SEED || 4), { fighters: 2 });
const t0 = +(process.env.T0 || 14), t1 = +(process.env.T1 || 17);
let li = 0;
for (let i = 0; A.time < t1; i++) {
  A.step();
  while (li < A.log.length) { const e = A.log[li++]; if (A.time > t0 && !e.hidden) console.log(A.time.toFixed(3), 'EV', e.text); }
  if (A.time < t0 || i % 6) continue;
  for (const f of A.fighters) {
    const c = f.brain.clinch; if (!c) continue;
    const s = c.grab ? `F ${(vlen(c.grab.lambda) / (1 / 240)).toFixed(0)}/${c.grab.maxForce.toFixed(0)} sat ${c.grab.saturated ? 1 : 0} slip ${c.slip.toFixed(2)} off ${vlen(vsub(f.body.parts.handL.pos, c.opp.body.parts.forearmR.worldPoint(c.grab.lb))).toFixed(3)} err ${c.grab.err?.toFixed(3)}` : '';
    console.log(A.time.toFixed(3), f.name, c.phase, c.t.toFixed(2), s, 'act', f.brain.action ? f.brain.action.name + '/' + f.brain.action.phase : '-', 'mode', f.ctrl.mode);
  }
}
