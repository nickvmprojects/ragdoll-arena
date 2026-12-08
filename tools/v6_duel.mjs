// v0.6 single duel trace: log lines (incl. hidden blows/impacts with V=2), periodic state
import { SCENARIOS6 } from '../src/v6/sim6.js';
const seed = +(process.argv[2] || 1), secs = +(process.argv[3] || 20);
const A = SCENARIOS6.duel(seed);
let li = 0; const am = new Map();
for (let i = 0; i < secs * 240; i++) {
  A.step();
  for (const f of A.fighters) { const m = f.puppet.move; if (m && am.get(f) !== m.id) { am.set(f, m.id); console.log(A.time.toFixed(2), `  ${f.name} starts ${m.name}`); } }
  while (li < A.log.length) { const e = A.log[li++]; if (!e.hidden || (process.env.V && e.type === 'blow')) console.log(A.time.toFixed(2), e.type === 'blow' ? `  blow ${e.attacker.name}->${e.victim.name} ${e.part} J ${e.impulse.toFixed(1)} Jr ${e.Jr.toFixed(1)} E ${e.energy.toFixed(0)} v ${e.speed.toFixed(1)} tier ${e.tier}` : e.text); }
  if (process.env.V && i % 240 === 0) console.log(A.time.toFixed(1), A.fighters.map((f) => `${f.name} ${f.puppet.state} stam ${f.puppet.stamina.toFixed(2)} poise ${f.puppet.poise.toFixed(2)} d ${Math.hypot(f.body.parts.pelvis.pos.x - f.opponent.body.parts.pelvis.pos.x, f.body.parts.pelvis.pos.z - f.opponent.body.parts.pelvis.pos.z).toFixed(2)}`).join(' | '));
}
