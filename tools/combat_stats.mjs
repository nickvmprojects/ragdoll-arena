// Combat statistics over many fights: attacks, landed weapon contacts, falls (and whether a fall
// followed a body-to-body collision or a weapon hit), get-ups.
import { Arena } from '../src/sim.js';
import { Brain } from '../src/combat.js';
import { Controller } from '../src/controller.js';
if (process.env.TUNE) Controller.tune = JSON.parse(process.env.TUNE);
Brain.noAttack = process.env.NOATTACK === '1'; Brain.noDrive = process.env.NODRIVE === '1'; if (process.env.SKP) Brain.strikeKp = +process.env.SKP; if (process.env.GKP) Brain.guardKp = +process.env.GKP; if (process.env.GSTR) Brain.guardStrength = +process.env.GSTR; Brain.onlyFirst = process.env.ONLYFIRST === '1';
const n = +(process.argv[2] || 8), secs = +(process.argv[3] || 30);
const tot = { attacks: 0, weaponHits: 0, falls: 0, fallsAfterCollision: 0, fallsAfterHit: 0, fallsAlone: 0, getUps: 0, fighterSecondsDown: 0 };
const t0 = Date.now();
const s0 = +(process.env.SEED0 || 1);
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  A.world.__first = A.fighters[0];
  const prevDown = A.fighters.map(() => false);
  for (let i = 0; i < secs * 240; i++) {
    A.step();
    A.fighters.forEach((f, k) => {
      if (f.down) tot.fighterSecondsDown += 1 / 240;
      if (f.down && !prevDown[k]) {
        tot.falls++;
        const recent = A.log.filter((e) => e.type === 'impact' && e.victim === f && A.time - e.t < 0.8);
        if (recent.some((e) => !e.striker.userData.weapon)) tot.fallsAfterCollision++;
        else if (recent.length) tot.fallsAfterHit++;
        else tot.fallsAlone++;
      }
      prevDown[k] = f.down;
    });
  }
  for (const f of A.fighters) { tot.attacks += f.brain.attacks; tot.getUps += f.getUps ?? 0; }
  tot.weaponHits += A.log.filter((e) => e.type === 'impact' && e.striker.userData.weapon).length;
}
if (process.env.JSONOUT) console.log(JSON.stringify(tot)); else console.log(`${n} duels x ${secs}s (${((Date.now() - t0) / 1000).toFixed(0)}s):`, JSON.stringify(tot, (k, v) => typeof v === 'number' ? +v.toFixed(1) : v));
