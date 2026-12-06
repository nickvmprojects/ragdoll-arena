// Recovery benchmark: can a fighter catch a shove by stepping?
// Each fighter settles into its weapon stance, then its chest is shoved (impulses x 8 directions).
// Stepping is allowed. pass = still up 4 s later; clean = up after at most 2 steps.
// usage: node tools/recovery.mjs ['<Controller.tune JSON>']   env: SEEDS (default 2), V=1 per-run lines
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { v3 } from '../src/math.js';
Controller.tune = JSON.parse(process.argv[2] || '{}');
const IMPS = process.env.IMPS ? JSON.parse(process.env.IMPS) : [20, 35, 50, 65, 80], NS = +(process.env.SEEDS || 2);
const DIRS = ['front', 'front-left', 'left', 'back-left', 'back', 'back-right', 'right', 'front-right'];
const tab = {}; let pass = 0, clean = 0, runs = 0, unsettled = 0;
for (const imp of IMPS) for (let d = 0; d < 8; d++) for (let seed = 1; seed <= NS; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  for (const f of A.fighters) f.opponent = null;
  const st = A.fighters.map(() => ({ calm: 0, pushT: null, steps0: 0 }));
  for (let i = 0; i < 240 * 12; i++) {
    A.fighters.forEach((f, k) => {
      const s = st[k], c = f.ctrl, v = c.lastCom ? Math.hypot(c.lastCom.v.x, c.lastCom.v.z) : 1;
      if (s.pushT === null) {
        s.calm = c.mode === 'stand' && !c.unweight && v < 0.05 && A.time > 1 ? s.calm + 1 / 240 : 0;
        if (s.calm > 0.5 || A.time > 6) {
          if (A.time > 6) unsettled++;
          s.pushT = A.time; s.steps0 = c.stepCount; s.down0 = f.down; c.noMove = true;
          // shove direction relative to where the fighter faces: 'front' pushes from the front (backwards)
          const a = c.yaw + Math.PI + d * Math.PI / 4;
          f.body.parts.chest.applyImpulse(v3(Math.sin(a) * imp, 0, Math.cos(a) * imp), v3());
        }
      }
    });
    A.step();
    if (st.every((s) => s.pushT !== null && A.time > s.pushT + 4)) break;
  }
  A.fighters.forEach((f, k) => {
    const s = st[k]; if (s.down0) return;
    const steps = f.ctrl.stepCount - s.steps0, up = !f.down && !f.falls;
    runs++; if (up) pass++; if (up && steps <= 2) clean++;
    const key = `${f.name} ${imp}`; tab[key] = tab[key] || []; tab[key].push(up ? (steps <= 2 ? 'o' : 's') : 'x');
    if (process.env.V) console.log(seed, f.name, imp, DIRS[d], up ? 'up' : 'FELL', 'steps', steps);
  });
}
console.log(`${JSON.stringify(Controller.tune)}  recovery: up ${pass}/${runs}, clean (≤2 steps) ${clean}/${runs}${unsettled ? `, never settled ${unsettled}` : ''}`);
if (!process.env.Q) for (const [k, v] of Object.entries(tab)) console.log(`  ${k.padEnd(10)} N·s  ${v.join('')}`);
