import { SCENARIOS } from '../src/scenarios.js';
import { v3, vadd, vflat } from '../src/math.js';
const A = SCENARIOS.stand(1);
const f = A.fighters[0], P = f.body.parts, c = f.ctrl, J = f.body.joints;
const side = process.argv[2] || 'R', dz = parseFloat(process.argv[3] || '0.3');
for (let s = 0; s <= 240*2; s++) {
  if (s === 240) {
    const fp = vflat(P['foot'+side].pos), other = side==='L'?'R':'L';
    c.swing = { side, kind:'move', t:0, T:0.3, shiftT:0.2, shiftTime:0, start: fp, end: vadd(fp, v3(0,0,dz)), startYaw: 0, endYaw: 0, pStart: vflat(P.pelvis.pos), stance: other };
    c.phase = 'shift';
  }
  A.step();
  if (s >= 240 && s % 12 === 0) {
    const foot = P['foot'+side], hip = J['hip'+side], knee = J['knee'+side];
    const rv = hip.rv, kv = knee.rv;
    console.log(`t=${A.time.toFixed(2)} ${c.phase} foot=(${foot.pos.x.toFixed(2)},${foot.pos.y.toFixed(2)},${foot.pos.z.toFixed(2)}) hipRV=(${rv.x.toFixed(2)},${rv.y.toFixed(2)},${rv.z.toFixed(2)}) kneeX=${kv.x.toFixed(2)} hipT=${hip.lastMotorTorque.toFixed(0)} kneeT=${knee.lastMotorTorque.toFixed(0)} lim=${hip.limRows.map(r=>r.k)} pelvisPitch=${(Math.asin(P.pelvis.R[7])*57.3).toFixed(0)} ${f.down?'DOWN':''}`);
  }
}
