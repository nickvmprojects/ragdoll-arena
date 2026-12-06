// Swing test: each fighter attacks a fixed, bodiless target 1.1 m ahead (shadow sparring) for 30 s.
// Isolates falls caused by a fighter's own attacks. Reports attacks and falls per attack type.
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { v3 } from '../src/math.js';
Controller.tune = JSON.parse(process.env.TUNE || '{}');
import { Brain } from '../src/combat.js';
Brain.noDrive = process.env.NODRIVE === '1'; if (process.env.SPKP) Brain.spineKp = +process.env.SPKP; if (process.env.TWR) Brain.twistRate = +process.env.TWR; if (process.env.TWR) Brain.twistRate = +process.env.TWR;
const n = +(process.argv[2] || 6), secs = +(process.argv[3] || 30);
const tally = {}; let falls = 0, attacks = 0, runs = 0;
for (let seed = 1; seed <= n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  for (const f of A.fighters) {
    const p = f.body.parts.pelvis.pos, fw = v3(Math.sin(f.spawnYaw), 0, Math.cos(f.spawnYaw));
    const at = (dx, y) => ({ pos: v3(p.x + fw.x * 1.1, y, p.z + fw.z * 1.1) });
    const parts = {};
    for (const [k, y] of Object.entries({ pelvis: 0.95, abdomen: 1.1, chest: 1.3, head: 1.6, upperArmL: 1.3, upperArmR: 1.3, thighL: 0.7, thighR: 0.7, shinL: 0.3 })) parts[k] = at(0, y);
    f.opponent = { name: 'dummy', out: false, down: false, body: { parts }, brain: null, ctrl: { debug: { cpOut: 0 }, mode: 'stand' } };
  }
  const prev = A.fighters.map(() => 0);
  for (let i = 0; i < 240 * secs; i++) {
    A.step();
    A.fighters.forEach((f, k) => {
      if ((f.falls || 0) > prev[k]) {
        const last = A.log.filter((e) => e.type === 'attempt' && e.who === f.name).pop();
        const key = last && A.time - last.t < 2 ? last.attack : 'none';
        tally[key] = (tally[key] || 0) + 1; falls++;
        prev[k] = f.falls;
      }
    });
  }
  for (const f of A.fighters) { attacks += f.brain.attacks; runs++; }
}
console.log(JSON.stringify(Controller.tune), `${runs} fighters x ${secs}s: attacks ${attacks}, falls ${falls}, falls by last attack:`, JSON.stringify(tally));
