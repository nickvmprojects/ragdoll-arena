// Headless test runner: simulates fights without graphics and flags anything physically wrong.
// Usage: node tools/headless.mjs [seeds=5] [seconds=20] [--push]
import { Arena, DT } from '../src/sim.js';
import { v3, vlen, vsub, vflat } from '../src/math.js';

const args = process.argv.slice(2);
const nSeeds = parseInt(args[0] || '5');
const seconds = parseFloat(args[1] || '20');
const push = args.includes("--push");
const PUSH = parseFloat((args.find(a => a.startsWith("--impulse=")) || "--impulse=30").split("=")[1]);
const fighters = args.includes('--four') ? 4 : 2;

let totalProblems = 0;
const t0 = Date.now();
for (let seed = 1; seed <= nSeeds; seed++) {
  const A = new Arena(seed, { fighters });
  const problems = [];
  let maxJointErr = 0, maxPen = 0, nan = false;
  const pushTimes = push ? [4, 8, 12, 16] : [];
  let nextPush = 0;
  const minDist = Infinity;
  const steps = Math.round(seconds / DT);
  for (let s = 0; s < steps; s++) {
    if (nextPush < pushTimes.length && A.time >= pushTimes[nextPush]) {
      // shove each fighter's chest sideways/forward with an impulse in N*s (30 = firm shove)
      for (const f of A.fighters) {
        const dir = v3(Math.cos(seed + nextPush * 2.1), 0, Math.sin(seed + nextPush * 2.1));
        f.body.parts.chest.applyImpulse({ x: dir.x * PUSH, y: 0, z: dir.z * PUSH }, v3());
      }
      nextPush++;
    }
    A.step();
    for (const f of A.fighters) f.minStam = Math.min(f.minStam ?? 1, f.stamina);
    for (const j of A.world.joints) maxJointErr = Math.max(maxJointErr, j.err);
    for (const c of A.world.contacts) maxPen = Math.max(maxPen, -c.sep);
    for (const b of A.world.bodies) if (!Number.isFinite(b.pos.x + b.pos.y + b.pos.z)) nan = true;
    if (nan) break;
  }
  if (nan) problems.push('NaN in body positions (simulation exploded)');
  if (maxJointErr > 0.05) problems.push(`joint separation up to ${(maxJointErr * 100).toFixed(1)} cm`);
  if (maxPen > 0.06) problems.push(`penetration up to ${(maxPen * 100).toFixed(1)} cm`);
  const summary = A.fighters.map((f) => {
    const p = f.body.parts;
    const hits = A.log.filter((e) => e.type === 'impact' && e.attacker === f).length;
    return `${f.name}: ${f.down ? 'DOWN' : 'standing'}, falls ${f.falls ?? (f.down ? 1 : 0)}, got up ${f.getUps ?? 0}, attacks ${f.brain ? f.brain.attacks : 0}, contacts landed ${hits}, stamina ${f.stamina.toFixed(2)} (min ${(f.minStam ?? f.stamina).toFixed(2)}), steps ${f.ctrl.stepCount}`;
  });
  if (A.fighters.length >= 2) {
    const d = vlen(vflat(vsub(A.fighters[0].body.parts.pelvis.pos, A.fighters[1].body.parts.pelvis.pos)));
    summary.push(`distance between first pair: ${d.toFixed(2)} m`);
  }
  for (const f of A.fighters) if (f.down && !A.fighters.some((o) => o.out)) problems.push(`${f.name} down at end`);
  totalProblems += problems.length;
  console.log(`seed ${seed}: ${problems.length ? 'PROBLEMS: ' + problems.join('; ') : 'ok'}\n  ${summary.join('\n  ')}\n  max joint err ${(maxJointErr * 100).toFixed(2)} cm, max penetration ${(maxPen * 100).toFixed(2)} cm`);
}
const ms = Date.now() - t0;
console.log(`\n${nSeeds} fights x ${seconds}s simulated in ${(ms / 1000).toFixed(1)}s (${((nSeeds * seconds) / (ms / 1000)).toFixed(1)}x real time). Problems: ${totalProblems}`);
