// Trace one settled-stance shove: COM/COP vs feet in the facing frame, clamping, saturation.
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { v3 } from '../src/math.js';
Controller.tune = JSON.parse(process.env.TUNE || '{}');
const [imp, ang, seed, who] = [+(process.argv[2] || 25), +(process.argv[3] || 0), +(process.argv[4] || 1), +(process.argv[5] || 0)];
const A = new Arena(seed, { fighters: 2 });
for (const f of A.fighters) f.opponent = null;
const f = A.fighters[who], c = f.ctrl, P = f.body.parts, J = f.body.joints;
let calm = 0, pushT = 99, pushed = false;
for (let i = 0; i < 240 * 8; i++) {
  const v = c.lastCom ? Math.hypot(c.lastCom.v.x, c.lastCom.v.z) : 0;
  calm = c.mode === 'stand' && !c.unweight && v < 0.05 && A.time > 1 ? calm + 1 / 240 : 0;
  if (pushT === 99 && (calm > 0.5 || A.time > 6)) { pushT = A.time + 0.3; c.noStep = true; c.noMove = true; }
  if (!pushed && A.time > pushT) { pushed = true; const a = c.yaw + Math.PI + ang * Math.PI / 180; P.chest.applyImpulse(v3(Math.sin(a) * imp, 0, Math.cos(a) * imp), v3()); console.log('PUSH', A.time.toFixed(2)); }
  A.step();
  if (pushed && i % 6 === 0 && A.time < pushT + 1.2) {
    const b = c.balInfo; if (!b) continue;
    const yaw = c.yaw, fw = { x: Math.sin(yaw), z: Math.cos(yaw) }, lf = { x: Math.cos(yaw), z: -Math.sin(yaw) }, o = b.com.p;
    const r = (p) => `(${((p.x - o.x) * lf.x + (p.z - o.z) * lf.z).toFixed(2)},${((p.x - o.x) * fw.x + (p.z - o.z) * fw.z).toFixed(2)})`;
    const sat = Object.values(J).filter((j) => j.tau && j.tauApplied >= j.maxTorque * j.strengthScale * 0.98).map((j) => j.name);
    console.log(`${A.time.toFixed(2)} ${c.mode} cop${r(b.cop)} want${r(b.copWant)} L${r(P.footL.pos)} R${r(P.footR.pos)} cp${r(c.debug.cp)} Fy ${b.F.y.toFixed(0)} pelY ${P.pelvis.pos.y.toFixed(2)} tilt ${(Math.acos(Math.min(1, 1 - 2 * (P.chest.q.x ** 2 + P.chest.q.z ** 2))) * 57.3).toFixed(0)}° sat[${sat}]${f.down ? ' DOWN' : ''}`);
  }
}
