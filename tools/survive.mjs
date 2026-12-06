// Survival test: shadow sparring against a bodiless target. For each fighter: time to first fall
// (capped), attacks made before it, and what it was doing when it went down (attack phase, step type).
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { Brain } from '../src/combat.js';
import { v3 } from '../src/math.js';
Controller.tune = JSON.parse(process.env.TUNE || '{}');
if (process.env.SPKP) Brain.spineKp = +process.env.SPKP;
if (process.env.NOATTACK) Brain.noAttack = true;
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN)); // e.g. {"tempo":0.7}
const n = +(process.argv[2] || 8), secs = +(process.argv[3] || 30), s0 = +(process.env.SEED0 || 1);
let tot = 0, cnt = 0, fallen = 0, atk = 0; const cause = {};
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  for (const f of A.fighters) {
    const p = f.body.parts.pelvis.pos, fw = v3(Math.sin(f.spawnYaw), 0, Math.cos(f.spawnYaw)); const parts = {};
    for (const [k, y] of Object.entries({ pelvis: 0.95, abdomen: 1.1, chest: 1.3, head: 1.6, upperArmL: 1.3, upperArmR: 1.3, thighL: 0.7, thighR: 0.7, shinL: 0.3 })) parts[k] = { pos: v3(p.x + fw.x * 1.1, y, p.z + fw.z * 1.1) };
    f.opponent = { name: 'dummy', out: false, down: false, body: { parts }, brain: null, ctrl: { debug: { cpOut: 0 }, mode: 'stand' } };
  }
  const first = A.fighters.map(() => null), hist = A.fighters.map(() => []);
  for (let i = 0; i < 240 * secs && first.some((x) => x === null); i++) {
    A.step();
    A.fighters.forEach((f, k) => {
      if (first[k] !== null) return;
      const c = f.ctrl, a = f.brain.action;
      if (i % 24 === 0) { hist[k].push((a ? a.name + '/' + a.phase : '-') + ':' + c.mode + (c.swing ? (c.swing.catch ? 'C' : c.swing.deliberate ? 'D' : c.swing.kick ? 'K' : 'S') : '')); if (hist[k].length > 5) hist[k].shift(); }
      if (f.down) { first[k] = { t: A.time, atk: f.brain.attacks, h: hist[k].slice() }; }
    });
  }
  A.fighters.forEach((f, k) => {
    cnt++; const r = first[k];
    if (r) { fallen++; tot += r.t; atk += r.atk; const key = r.h[0] ? r.h[0].split(':')[0].split('/')[0] + '>' + r.h.map((x) => x.split(':')[1]).join(',') : '?'; cause[key] = (cause[key] || 0) + 1; if (process.env.V) console.log(seed, f.name, r.t.toFixed(2), r.h.join(' | ')); }
    else { tot += secs; atk += f.brain.attacks; }
  });
}
const keys = Object.entries(cause).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${v}x ${k}`).join('; ');
console.log(`${process.env.TUNE || '{}'} survive ${(tot / cnt).toFixed(1)}s avg, fell ${fallen}/${cnt}, attacks ${atk}  | ${keys}`);
