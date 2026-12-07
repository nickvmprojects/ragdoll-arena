// Pick-up test: a standing fighter drops his weapon (it falls at his feet), the foe is far away and
// passive. Does he walk over, bend down and get it back? Usage: node tools/pickup_test.mjs [seeds] [who=0]
import { Arena } from '../src/sim.js';
import { Brain, dropWeapon, gripPoint } from '../src/combat.js';
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 4), who = +(process.argv[3] || 0);
let ok = 0, falls = 0;
for (let seed = +(process.env.SEED0 || 1); seed < +(process.env.SEED0 || 1) + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  const f = A.fighters[who], o = f.opponent;
  o.brain.think = () => {}; o.brain.intent = () => { o.ctrl.goal = null; return null; }; o.brain.action = null; o.brain.plan = null;
  for (const b of [...Object.values(o.body.parts), ...o.weapon.bodies]) b.pos = { x: b.pos.x + 6, y: b.pos.y, z: b.pos.z };
  while (A.time < 1.5) A.step();
  dropWeapon(f);
  let t = null, minD = 9;
  for (let i = 0; i < 240 * 15 && t == null; i++) {
    A.step();
    if (f.weapon.dropped) minD = Math.min(minD, Math.hypot(...['x', 'y', 'z'].map((k) => f.body.parts.handR.pos[k] - gripPoint(f.weapon)[k])));
    if (!f.weapon.dropped) t = A.time - 1.5;
    if (process.env.V && i % 48 === 0) { const g = gripPoint(f.weapon), P = f.body.parts; console.log(A.time.toFixed(1), 'fetch', f.brain.fetch, 'pick', f.brain.picking, 'down', f.down, 'mode', f.ctrl.mode, 'dW', Math.hypot(g.x - P.pelvis.pos.x, g.z - P.pelvis.pos.z).toFixed(2), 'hand', Math.hypot(...['x', 'y', 'z'].map((k) => P.handR.pos[k] - g[k])).toFixed(2), 'handY', P.handR.pos.y.toFixed(2), 'gY', g.y.toFixed(2), 'pel', P.pelvis.pos.y.toFixed(2), 'gd', (f.ctrl.debug.why?.goalDist ?? -1).toFixed(2), 'goal-gp', f.ctrl.goal ? Math.hypot(f.ctrl.goal.x - g.x, f.ctrl.goal.z - g.z).toFixed(2) : 'null'); }
  }
  falls += f.falls ?? 0; if (t != null) ok++;
  console.log(`seed ${seed} ${f.name}: ${t != null ? `picked up after ${t.toFixed(1)} s` : `no (closest hand ${minD.toFixed(2)} m)`}, falls ${f.falls ?? 0}`);
}
console.log(`picked up ${ok}/${n}, falls ${falls}`);
