// Detailed trace of one fighter's first attack against a bodiless target.
import { Arena } from '../src/sim.js';
import { Controller } from '../src/controller.js';
import { v3 } from '../src/math.js';
Controller.tune = JSON.parse(process.env.TUNE || '{}');
import { Brain } from '../src/combat.js';
Brain.noDrive = process.env.NODRIVE === '1'; if (process.env.TWR) Brain.twistRate = +process.env.TWR; if (process.env.TWR) Brain.twistRate = +process.env.TWR;
const seed = +(process.argv[2] || 1), who = +(process.argv[3] || 0);
const A = new Arena(seed, { fighters: 2 });
for (const f of A.fighters) {
  const p = f.body.parts.pelvis.pos, fw = v3(Math.sin(f.spawnYaw), 0, Math.cos(f.spawnYaw));
  const parts = {};
  for (const [k, y] of Object.entries({ pelvis: 0.95, abdomen: 1.1, chest: 1.3, head: 1.6, upperArmL: 1.3, upperArmR: 1.3, thighL: 0.7, thighR: 0.7, shinL: 0.3 })) parts[k] = { pos: v3(p.x + fw.x * 1.1, y, p.z + fw.z * 1.1) };
  f.opponent = { name: 'dummy', out: false, down: false, body: { parts }, brain: null, ctrl: { debug: { cpOut: 0 }, mode: 'stand' } };
}
const f = A.fighters[who], c = f.ctrl, P = f.body.parts, J = f.body.joints;
let started = null;
for (let i = 0; i < 240 * 20; i++) {
  A.step();
  const a = f.brain.action;
  if (a && a.name !== 'block' && started === null) { started = A.time; console.log('ATTACK', a.name, 'at', A.time.toFixed(2)); }
  if (started !== null && i % 6 === 0) {
    const b = c.balInfo, o = c.lastCom.p, yaw = c.yaw, fw = { x: Math.sin(yaw), z: Math.cos(yaw) }, lf = { x: Math.cos(yaw), z: -Math.sin(yaw) };
    const r = (p) => `(${((p.x - o.x) * lf.x + (p.z - o.z) * lf.z).toFixed(2)},${((p.x - o.x) * fw.x + (p.z - o.z) * fw.z).toFixed(2)})`;
    const sat = Object.values(J).filter((j) => j.lastMotorTorque >= j.maxTorque * j.strengthScale * 0.97).map((j) => j.name);
    const yawRate = P.pelvis.angVel.y, chestYaw = P.chest.angVel.y;
    console.log(`${A.time.toFixed(2)} ${a ? a.name + '/' + a.phase : '-'} ${c.mode}${c.swing ? '/' + c.swing.side + (c.swing.catch ? 'C' : '') : ''} v=${r({ x: o.x + c.lastCom.v.x, z: o.z + c.lastCom.v.z })} cp=${r(c.debug.cp)} L${r(P.footL.pos)} R${r(P.footR.pos)} ${b ? 'cop' + r(b.cop) + (b.clamped ? "*" : "") + " sM" + (b.sM ?? 1).toFixed(2) : 'legacy'} pelvisYawRate ${yawRate.toFixed(1)} chestYawRate ${chestYaw.toFixed(1)} sat[${sat}]${f.down ? ' DOWN' : ''}`);
    if (f.down || A.time - started > 2.5) break;
  }
}
