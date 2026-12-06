import { Arena } from '../src/sim.js';
const A = new Arena(1, { fighters: 2 });
for (const x of A.fighters) { x.opponent = null; x.ctrl.noMove = true; x.ctrl.noStep = true; }
for (let s = 0; s <= 240*2.6; s++) {
  A.step();
  if (s >= 240*1.6 && s % 12 === 0) {
    for (const f of A.fighters) {
      const P = f.body.parts;
      const fl = P.footL, fr = P.footR;
      const contacts = A.world.contacts.filter(c => c.a.group === f.body.parts.pelvis.group && c.b.isGround);
      const names = [...new Set(contacts.map(c=>c.a.name))].join(',');
      console.log(`${f.name} t=${A.time.toFixed(2)} footL=(${fl.pos.x.toFixed(3)},${fl.pos.y.toFixed(3)},${fl.pos.z.toFixed(3)}) vL=${Math.hypot(fl.vel.x,fl.vel.z).toFixed(3)} footR=(${fr.pos.x.toFixed(3)},${fr.pos.y.toFixed(3)},${fr.pos.z.toFixed(3)}) wPelvis=${Math.hypot(P.pelvis.angVel.x,P.pelvis.angVel.y,P.pelvis.angVel.z).toFixed(3)} gc=[${names}] balI=${f.ctrl.balI.x.toFixed(3)},${f.ctrl.balI.z.toFixed(3)}`);
    }
  }
}
