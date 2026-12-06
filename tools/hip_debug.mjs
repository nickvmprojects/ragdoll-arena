import { SCENARIOS } from '../src/scenarios.js';
import { qrot, v3, qtoRotVec, qmul, qconj } from '../src/math.js';
const A = SCENARIOS.walk(1);
const f = A.fighters[0], P = f.body.parts, c = f.ctrl, J = f.body.joints;
for (let s = 0; s <= 240*2.4; s++) {
  A.step();
  if (s >= 240*1.85 && s % 12 === 0 && c.swing) {
    const side = c.swing.side, hip = J['hip'+side], knee = J['knee'+side];
    const thighDown = qrot(P['thigh'+side].q, v3(0,-1,0));
    const tgt = hip.targetWorld ? qrot(hip.targetWorld, v3(0,-1,0)) : null;
    const err = hip.targetWorld ? qtoRotVec(qmul(hip.targetWorld, qconj(P['thigh'+side].q))) : null;
    const fmt = (v) => v ? `(${v.x.toFixed(2)},${v.y.toFixed(2)},${v.z.toFixed(2)})` : '-';
    console.log(`t=${A.time.toFixed(2)} ${c.phase}/${c.swing.kind} side=${side} thighDir=${fmt(thighDown)} target=${fmt(tgt)} err=${fmt(err)} hipT=${hip.lastMotorTorque.toFixed(0)} max=${(hip.maxTorque*hip.strengthScale).toFixed(0)} lim=[${hip.limRows.map(r=>r.k)}] rv=${fmt(hip.rv)} kneeLim=[${knee.limRows.map(r=>r.k)}] lifted=${c.swing.lifted} u=${(c.swing.t/c.swing.T).toFixed(2)}`);
  }
}
