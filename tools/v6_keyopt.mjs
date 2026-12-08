// v0.6b key search: for every authored key, look for a blade direction near the authored one (within ~45°) that the
// arm can actually hold: wrist inside its limits and little forearm twist (big twists between keys spin the arm,
// which reads as flailing). Prints the authored and the suggested direction with their costs.
// Usage: node tools/v6_keyopt.mjs [kind] [cone deg]
import { Arena6 } from '../src/v6/sim6.js';
import { MOVES, GUARDS } from '../src/v6/moves.js';
import { jointTarget } from '../src/v6/rig.js';
import { v3, vnorm, qtoRotVec, qrot, vdot, vcross, vadd, vscale } from '../src/math.js';
const kindArg = process.argv[2], cone = (+(process.argv[3] || 45)) / 57.3;
const A = new Arena6(1, { fighters: 2, noBrain: true });
for (let i = 0; i < 240; i++) A.step();
const cost = (pp, f, k, b) => {
  pp.rig.sw = undefined; pp.rig.tw = undefined; // no continuity: each key on its own
  pp.move = null;
  const pose = pp.buildPose(1 / 240), R = pp.R();
  pose.hands.R.p = pp.toW(v3(...k.h), R); pose.hands.R.blade = vnorm(qrot(R, b));
  pp.rig.solve(pose);
  let over = 0;
  for (const jn of ['shoulderR', 'wristR']) {
    const j = f.body.joints[jn], t = qtoRotVec(jointTarget(pp.rig.Q, j));
    for (const ax of ['x', 'y', 'z']) { const [lo, hi] = j.limits[ax]; over += Math.max(0, lo - t[ax], t[ax] - hi); }
  }
  const tw = Math.abs(pp.rig.armInfo.R.twNeed);
  return { c: 3 * over + Math.max(0, tw - 0.9) + (pp.rig.reach.armR ? 0 : 2), over, tw };
};
for (const f of A.fighters) {
  const pp = f.puppet, kind = f.weapon.kind;
  if (kindArg && kindArg !== kind) continue;
  const keys = [['guard', GUARDS[kind]], ...Object.entries(MOVES[kind]).flatMap(([n, m]) => m.keys.map((k, i) => [`${n}#${i}`, k]))];
  for (const [name, k] of keys) {
    const b0 = vnorm(v3(...k.b)), c0 = cost(pp, f, k, b0);
    const u = vnorm(vcross(b0, Math.abs(b0.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0))), w = vcross(b0, u);
    let best = { b: b0, ...c0, dev: 0, s: c0.c }; c0.s = c0.c;
    for (let a = 0.1; a <= cone + 1e-6; a += 0.1) for (let p = 0; p < 2 * Math.PI; p += Math.PI / 8) {
      const b = vnorm(vadd(vscale(b0, Math.cos(a)), vadd(vscale(u, Math.sin(a) * Math.cos(p)), vscale(w, Math.sin(a) * Math.sin(p)))));
      const c = cost(pp, f, k, b), s = c.c + 0.4 * a;
      if (s < best.s - 1e-3) best = { b, ...c, dev: a, s };
    }
    const fmt = (b) => `[${[b.x, b.y, b.z].map((x) => x.toFixed(2)).join(', ')}]`;
    if (process.env.JSON) { console.log(JSON.stringify({ kind, name, b: best.dev && c0.s - best.s > 0.15 ? [best.b.x, best.b.y, best.b.z].map((x) => +x.toFixed(2)) : null })); continue; }
    console.log(kind.padEnd(5), name.padEnd(10), `now ${fmt(b0)} over ${c0.over.toFixed(2)} tw ${c0.tw.toFixed(2)}`, best.dev ? `-> ${fmt(best.b)} over ${best.over.toFixed(2)} tw ${best.tw.toFixed(2)} (${(best.dev * 57.3).toFixed(0)}°)` : 'keep');
  }
}
