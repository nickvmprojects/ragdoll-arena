// Weapon drop / pick-up probe: duels with DROP on; counts drops, pick-ups (and seconds to them),
// unarmed attacks, get-ups. Usage: node tools/drop_probe.mjs [seeds] [secs]  env SEED0, V=1
import { Arena } from '../src/sim.js';
import { Brain } from '../src/combat.js';
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 4), secs = +(process.argv[3] || 40), s0 = +(process.env.SEED0 || 1);
const T = { drops: 0, pickups: 0, pickT: [], falls: 0, getUps: 0, unarmedAtt: 0, att: 0, pickupFalls: 0, refall3: 0 };
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  let li = 0; const dropT = new Map();
  for (let i = 0; i < 240 * secs; i++) {
    A.step();
    for (const f of A.fighters) { if (f.down && !f._d && f.brain && f.brain._wasPicking) T.pickupFalls++; f._d = f.down; f.brain._wasPicking = f.brain.picking; }
    while (li < A.log.length) {
      const e = A.log[li++];
      const f = A.fighters.find((x) => x.name === e.who);
      if (e.type === 'getup') f._upT = A.time;
      if (e.type === 'fall' && f && f._upT != null && A.time - f._upT < 3) T.refall3++;
      if (e.type === 'drop') { T.drops++; dropT.set(f, A.time); }
      if (e.type === 'pickup') { T.pickups++; T.pickT.push(+(A.time - dropT.get(f)).toFixed(1)); }
      if (e.type === 'attempt') { T.att++; if (f && f.weapon && f.weapon.dropped) T.unarmedAtt++; }
      if (process.env.V && ['drop', 'pickup', 'fall', 'getup', 'attempt'].includes(e.type)) console.log(seed, A.time.toFixed(1), e.text);
    }
  }
  for (const f of A.fighters) { T.falls += f.falls ?? 0; T.getUps += f.getUps ?? 0; }
}
console.log(JSON.stringify(T));
