// v0.6 key feasibility: solve the rig for every authored key pose (guards and move keys) with the fighter standing at the
// origin, and list arm joint targets outside the joint limits (rad over the limit) and hand positions out of reach.
import { Arena6 } from '../src/v6/sim6.js';
import { MOVES, GUARDS } from '../src/v6/moves.js';
import { jointTarget } from '../src/v6/rig.js';
import { v3, vnorm, qtoRotVec } from '../src/math.js';
const A = new Arena6(1, { fighters: 2, noBrain: true });
for (let i = 0; i < 240; i++) A.step();
for (const f of A.fighters) {
  const pp = f.puppet, kind = f.weapon.kind;
  const keys = [['guard', GUARDS[kind]], ...Object.entries(MOVES[kind]).flatMap(([n, m]) => m.keys.map((k, i) => [`${n}#${i}`, k]))];
  for (const [name, k] of keys) {
    pp.move = null;
    const pose = pp.buildPose(1 / 240);
    const R = pp.R();
    const { qrot } = await import('../src/math.js');
    pose.hands.R.p = pp.toW(v3(...k.h), R); pose.hands.R.blade = vnorm(qrot(R, v3(...k.b)));
    pp.rig.solve(pose);
    const bad = [];
    for (const jn of ['shoulderR', 'elbowR', 'wristR']) { if (jn === 'elbowR') continue;
      const j = f.body.joints[jn], t = qtoRotVec(jointTarget(pp.rig.Q, j));
      for (const ax of ['x', 'y', 'z']) { const [lo, hi] = j.limits[ax]; const o = t[ax] < lo ? t[ax] - lo : t[ax] > hi ? t[ax] - hi : 0; if (Math.abs(o) > 0.08) bad.push(`${jn}.${ax} ${o > 0 ? '+' : ''}${o.toFixed(2)}`); }
    }
    if (!pp.rig.reach.armR) bad.push('out of reach');
    const { vdot, vsub, vnorm: vn, qrot: qr } = await import('../src/math.js');
    const yF = vn(vsub(pp.rig.anchor('forearmR', 'elbowR'), pp.rig.P.handR));
    const ang = Math.acos(vdot(yF, pose.hands.R.blade)) * 57.3;
    bad.push(`blade-forearm ${ang.toFixed(0)}° tw ${pp.rig.armInfo.R.twNeed.toFixed(2)} elbowL ${(() => { const e = pp.toL(pp.rig.armInfo.R.E, R); return [e.x, e.y, e.z].map((x) => x.toFixed(2)).join(','); })()}`);
    console.log(kind.padEnd(5), name.padEnd(10), bad.join('  ') || 'ok');
  }
}
