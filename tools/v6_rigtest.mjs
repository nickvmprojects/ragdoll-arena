// rig sanity: the rest pose must reproduce the body's rest pose (positions and orientations)
import { World } from '../src/physics.js';
import { buildBody } from '../src/body.js';
import { Rig } from '../src/v6/rig.js';
import { v3, vsub, vlen, qmul, qconj, qtoRotVec, qyaw, qident } from '../src/math.js';
const w = new World();
const B = buildBody(w, { group: 1, pos: v3(0, 0, 0), yaw: 0, stats: { mass: 78, height: 1 } });
const r = new Rig(1);
const P = B.parts;
r.solve({ pelvisPos: P.pelvis.pos, pelvisQ: qident(), lowerBack: qident(), upperBack: qident(), look: v3(0, 0, 1),
  feet: { L: { p: v3(0.09, 0, 0), yaw: 0 }, R: { p: v3(-0.09, 0, 0), yaw: 0 } }, knee: { L: v3(0, 0, 1), R: v3(0, 0, 1) },
  hands: { R: { p: P.handR.pos, blade: v3(0, 0, 1), pole: v3(0, 0, -1) }, L: { p: P.handL.pos, dir: v3(0, 0, 1), pole: v3(0, 0, -1) } } });
for (const k of Object.keys(P)) console.log(k.padEnd(10), 'dp', vlen(vsub(r.P[k], P[k].pos)).toFixed(3), 'dq', vlen(qtoRotVec(qmul(r.Q[k], qconj(P[k].q)))).toFixed(3));
