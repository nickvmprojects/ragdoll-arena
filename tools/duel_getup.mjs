// Get-up after real duel falls: run a duel until the first fall, then (optionally) stop the
// standing fighter's attacks, and give the fallen one SECS seconds. Reports stood / stages failed.
// Usage: node tools/duel_getup.mjs [seeds=8]   env SEED0, CALM=1 (standing fighter only watches)
import { Arena } from '../src/sim.js';
import { Brain } from '../src/combat.js';
import { Controller } from '../src/controller.js';
import { GetUp } from '../src/getup.js';
import { Bind } from '../src/sim.js';
if (process.env.TUNE) Controller.tune = JSON.parse(process.env.TUNE);
if (process.env.GETUP) Object.assign(GetUp.K, JSON.parse(process.env.GETUP));
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 8), s0 = +(process.env.SEED0 || 1), T = +(process.env.SECS || 30);
let runs = 0, stood = 0, sumT = 0; const fails = {};
for (let seed = s0; seed < s0 + n; seed++) {
  if (process.env.BINDOFF_AFTER) Bind.on = true;
  const A = new Arena(seed, { fighters: 2 });
  let who = null, t0 = 0;
  for (let i = 0; i < 240 * 60 && !who; i++) { A.step(); who = A.fighters.find((f) => f.down) || null; t0 = A.time; }
  if (!who) { console.log(`seed ${seed}: nobody fell`); continue; }
  const other = who.opponent;
  if (process.env.BINDOFF_AFTER) Bind.on = false;
  if (process.env.CALM) { other.brain.think = () => {}; other.brain.intent = () => { other.ctrl.goal = null; return null; }; other.brain.action = null; other.brain.plan = null; }
  if (process.env.FAR) { const bs = [...Object.values(other.body.parts), ...(other.weapon ? other.weapon.bodies : [])]; for (const b of bs) { b.pos = { x: b.pos.x + 50, y: b.pos.y, z: b.pos.z }; b.updateDerived && b.updateDerived(); } }
  if (process.env.HEAL) { who.stamina = 1; }
  let up = null;
  for (let i = 0; i < 240 * T && up == null; i++) { A.step(); if (!who.down) up = A.time - t0; if (who.out) break; }
  runs++; if (up != null) { stood++; sumT += up; }
  for (const x of who.ctrl.getUp.failLog || []) fails[x] = (fails[x] || 0) + 1;
  console.log(`seed ${seed} ${who.name} fell at ${t0.toFixed(1)}: ${up != null ? `stood after ${up.toFixed(1)} s` : who.out ? 'out' : `still down (${who.ctrl.getUp.stage}, tries ${who.ctrl.getUp.tries})`}, other ${other.down ? 'down too' : 'standing'}, stam ${who.stamina.toFixed(2)}, inj ${(who.injury?.global ?? 1).toFixed(2)}, canStand ${!who.cannotStand()}`);
}
console.log(`fails by stage ${JSON.stringify(fails)}`);
console.log(`stood ${stood}/${runs}, mean ${(sumT / Math.max(stood, 1)).toFixed(1)} s`);
