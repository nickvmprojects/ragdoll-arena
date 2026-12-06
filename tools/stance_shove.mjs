// Planted-stance shove resistance: the fighter first settles into its weapon stance, then stepping
// is disabled and the chest is shoved. Does the stance alone (ankles, hips, legs) hold?
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { v3 } from '../src/math.js';
Controller.tune = JSON.parse(process.argv[2] || '{}');
const rows = [];
let total = 0;
const who = +(process.env.WHO || 0);
let unsettled = 0;
for (const imp of [15, 25, 35, 45, 60]) {
  const row = [];
  for (const ang of [0, 90, 180, 270]) {
    let ok = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const A = new Arena(seed, { fighters: 2 });
      for (const f of A.fighters) { f.opponent = null; }
      const f = A.fighters[who];
      let pushed = false, calmFor = 0, pushT = 99;
      for (let i = 0; i < 240 * 9; i++) {
        const c = f.ctrl, v = Math.hypot(c.lastCom ? c.lastCom.v.x : 0, c.lastCom ? c.lastCom.v.z : 0);
        calmFor = c.mode === 'stand' && !c.unweight && v < 0.05 && A.time > 1 ? calmFor + 1 / 240 : 0;
        if (pushT === 99 && (calmFor > 0.5 || A.time > 6)) { pushT = A.time + 0.3; c.noStep = true; c.noMove = true; if (A.time > 6) unsettled++; }
        if (!pushed && A.time > pushT) {
          pushed = true;
          const a = f.ctrl.yaw + Math.PI + ang * Math.PI / 180;
          f.body.parts.chest.applyImpulse(v3(Math.sin(a) * imp, 0, Math.cos(a) * imp), v3());
        }
        A.step();
      }
      if (!f.down) ok++;
    }
    total += ok;
    row.push(`${['front', 'left', 'back', 'right'][ang / 90]}:${ok}`);
  }
  rows.push(`${String(imp).padStart(2)} N·s  ${row.join('  ')}`);
}
console.log(JSON.stringify(Controller.tune), who ? 'Domas (mace)' : 'Urist (sword)'); console.log(rows.join('\n')); console.log(`score ${total}/60 (never settled: ${unsettled})`);
