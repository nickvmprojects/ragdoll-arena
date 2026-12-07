// Trace the get-up after the first duel fall: stage, conditions every DT s.
// Usage: node tools/gu_trace.mjs seed [secs]  env CALM=1, DT=0.25, GETUP='{..}'
import { Arena } from '../src/sim.js';
import { qrot, v3 } from '../src/math.js';
import { GetUp } from '../src/getup.js';
import { Brain } from '../src/combat.js';
import { Controller } from '../src/controller.js';
if (process.env.GETUP) Object.assign(GetUp.K, JSON.parse(process.env.GETUP));
if (process.env.TUNE) Controller.tune = JSON.parse(process.env.TUNE);
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const seed = +(process.argv[2] || 1), T = +(process.argv[3] || 20), DT = +(process.env.DT || 0.25);
import { SCENARIOS } from '../src/scenarios.js';
const sh = process.env.SHOVE ? process.env.SHOVE.split(',').map(Number) : null; // angle,who
const A = sh ? SCENARIOS.shove(seed, 150, sh[0], sh[1]) : new Arena(seed, { fighters: 2 });
let who = null;
for (let i = 0; i < 240 * 60 && !who; i++) { A.step(); who = A.fighters.find((f) => f.down) || null; }
if (!who) { console.log('nobody fell'); process.exit(); }
const other = who.opponent, t0 = A.time;
if (process.env.CALM && other) { other.brain.think = () => {}; other.brain.intent = () => { other.ctrl.goal = null; return null; }; other.brain.action = null; other.brain.plan = null; }
console.log(`${who.name} fell at ${t0.toFixed(1)} weapon ${who.weapon?.name ?? who.weapon?.kind} dropped=${who.weapon?.dropped}`);
let next = 0;
const f3 = (x) => typeof x === 'number' ? x.toFixed(2) : x;
for (let i = 0; i < 240 * T; i++) {
  A.step();
  const t = A.time - t0;
  if (t >= next) {
    next += DT; const g = who.ctrl.getUp;
    const q = who.body.parts.chest.q, cf = qrot(q, v3(0,0,1)), cr = qrot(q, v3(1,0,0)), hL = who.body.parts.handL.pos, hR = who.body.parts.handR.pos;
    const d = `cf=${cf.y.toFixed(2)} cr=${cr.y.toFixed(2)} hLy=${hL.y.toFixed(2)} hRy=${hR.y.toFixed(2)} ` + Object.entries(g.dbg || {}).map(([k, v]) => `${k}=${f3(v)}`).join(' ');
    console.log(`${t.toFixed(2)} down=${who.down} st=${g.stage} t=${g.t.toFixed(1)} tries=${g.tries} stam=${who.stamina.toFixed(2)} pel=${who.body.parts.pelvis.pos.y.toFixed(2)} ${d}`);
  }
  if (!who.down) { console.log(`stood at ${t.toFixed(1)}`); break; }
}
