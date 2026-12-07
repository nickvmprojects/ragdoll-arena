// Test and demo scenarios shared by the headless runner and the visual checker.
import { Arena } from './sim.js';
import { v3 } from './math.js';

export const SCENARIOS = {
  // two fighters approach and hold distance (stage 1 default)
  duel: (seed) => new Arena(seed, { fighters: 2 }),
  // four fighters, two pairs
  four: (seed) => new Arena(seed, { fighters: 4 }),
  // stand still, no stepping
  stand: (seed) => {
    const A = new Arena(seed, { fighters: 2 });
    for (const f of A.fighters) { f.opponent = null; f.ctrl.noMove = true; f.ctrl.noStep = true; }
    return A;
  },
  // stance formation only (no opponent, no goal): fighters step into their weapon stance and hold
  form: (seed) => {
    const A = new Arena(seed, { fighters: 2 });
    for (const f of A.fighters) f.opponent = null;
    return A;
  },
  // fighter 0 walks forward (A.walkDist, default 1.5 m) after 1 s; fighter 1 stands
  walk: (seed) => {
    const A = new Arena(seed, { fighters: 2 });
    const f = A.fighters[0];
    A.fighters[1].opponent = null; A.fighters[1].ctrl.noMove = true;
    f.opponent = null;
    A.onStep = () => {
      const p = f.body.parts.pelvis.pos;
      if (!f._walkGoal && A.time >= 1) f._walkGoal = v3(p.x, 0, p.z + (A.walkDist ?? 1.5));
      f.ctrl.goal = f._walkGoal || null;
    };
    return A;
  },
  // shove: both fighters stand guard; at 1.5 s fighter 0's chest gets an impulse (N*s) from direction angle (deg, 0 = from front)
  shove: (seed, impulse = 30, angleDeg = 0, who = 0) => {
    const A = new Arena(seed, { fighters: 2 });
    for (const f of A.fighters) { f.opponent = null; f.ctrl.noMove = true; }
    const f = A.fighters[who];
    let done = false;
    A.onStep = () => {
      if (!done && A.time >= 1.5) {
        done = true;
        const a = f.spawnYaw + Math.PI + angleDeg * Math.PI / 180; // pushed from the front = pushed backwards
        f.body.parts.chest.applyImpulse(v3(Math.sin(a) * impulse, 0, Math.cos(a) * impulse), v3());
      }
    };
    return A;
  },
  // stance shove: fighter `who` settles into its stance, then stepping is disabled at 2.6 s and its
  // chest is shoved at 3 s (impulse N*s, angle deg: 0 = from the front)
  stanceShove: (seed, impulse = 25, angleDeg = 0, who = 0) => {
    const A = new Arena(seed, { fighters: 2 });
    for (const f of A.fighters) f.opponent = null;
    const f = A.fighters[who];
    let pushed = false;
    A.onStep = () => {
      if (A.time > 2.6) { f.ctrl.noStep = true; f.ctrl.noMove = true; }
      if (!pushed && A.time > 3) {
        pushed = true;
        const a = f.ctrl.yaw + Math.PI + angleDeg * Math.PI / 180;
        f.body.parts.chest.applyImpulse(v3(Math.sin(a) * impulse, 0, Math.cos(a) * impulse), v3());
      }
    };
    return A;
  },
  // footwork: fighter 0 moves to a goal in its own frame (dx = left, dz = forward), facing unchanged
  footwork: (seed, dx = 1.0, dz = 0) => {
    const A = new Arena(seed, { fighters: 2 });
    for (const f of A.fighters) { f.opponent = null; }
    const f = A.fighters[0];
    A.fighters[1].ctrl.noMove = true;
    const p = f.body.parts.pelvis.pos, c = Math.cos(f.spawnYaw), s = Math.sin(f.spawnYaw);
    const goal = v3(p.x + dx * c + dz * s, 0, p.z - dx * s + dz * c);
    A.onStep = () => { f.ctrl.goal = A.time > 1 ? goal : null; };
    return A;
  },
};
