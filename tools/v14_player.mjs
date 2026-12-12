// v0.14 player takeover, headless: a scripted "player" drives fighter 0 through PlayerBrain's input (the same queue
// and stick the page fills) and must land blows, parry/block, dodge, shoot and pick up without glitches.
// Usage: node tools/v14_player.mjs [scenario=duel] [secs=30] [seeds=1-6] [who=0]
import { SCENARIOS6 } from '../src/v6/sim6.js';
import { takeOver, release } from '../src/v6/player.js';
const [scn = 'duel', secs = '30', seedsArg = '1-6', whoArg = '0'] = process.argv.slice(2);
const [s0, s1] = seedsArg.split('-').map(Number);
const flat = (p) => ({ x: p.x, z: p.z });
const rows = [];
for (let seed = s0; seed <= (s1 || s0); seed++) {
  const A = SCENARIOS6[scn](seed), f = A.fighters[+whoArg];
  const P = takeOver(f); if (!P) { console.log('cannot take over', f.name); process.exit(1); }
  const I = P.input; let nextStrike = 0.6, lastDodge = 0, li = 0, landed = 0, taken = 0, metParry = 0, dropped = 0;
  const press = (kind, extra = {}) => I.q.push({ kind, t: A.time, ...extra });
  const lines = ['auto', 'high', 'side', 'low', 'thrust'];
  for (let i = 0; i < +secs * 240 && !A.over; i++) {
    if (i % 12 === 0 && !f.down && !f.out) {
      const o = P.target || A.fighters.find((x) => x !== f && !x.out && x.team !== f.team);
      I.mx = 0; I.mz = 0; I.block = false;
      if (o) {
        const me = flat(f.body.parts.pelvis.pos), op = flat(o.body.parts.pelvis.pos), dx = op.x - me.x, dz = op.z - me.z, d = Math.hypot(dx, dz);
        I.face = Math.atan2(dx, dz);
        const want = f.weapon && f.weapon.def.ranged && !f.weapon.dropped ? 8 : 0.95;
        const k = d > want + 0.15 ? 1 : d < want - 0.25 ? -0.6 : 0; I.mx = dx / d * k; I.mz = dz / d * k;
        const th = P.threat(0.12);
        if (th) { if (f.puppet.hasShield()) I.block = true; else if (Math.random() < 0.5) press('parry'); else if (A.time - lastDodge > 1) { lastDodge = A.time; I.mx = -dz / d; I.mz = dx / d; press('dodge'); } }
        if (f.weapon && f.weapon.def.ranged && !f.weapon.dropped && f.puppet.xbow && f.puppet.xbow.state === 'loaded' && d > 3) press('shoot');
        else if (A.time > nextStrike && d < 1.6) { press('strike', { line: lines[(Math.random() * lines.length) | 0] }); nextStrike = A.time + 0.9 + Math.random() * 0.6; }
      }
      if (f.weapon && f.weapon.dropped) press('pickup'), (I.face = null);
    }
    A.step();
    while (li < A.log.length) {
      const e = A.log[li++];
      if (e.type === 'blow' && e.attacker === f && e.weapon) landed++;
      if (e.type === 'blow' && e.victim === f && e.weapon) taken++;
      if (e.type === 'parry' && e.who === f.name) metParry++;
      if (e.type === 'drop' && e.who === f.name) dropped++;
    }
  }
  release(f);
  rows.push({ seed, t: +A.time.toFixed(1), winner: A.over ? A.over.winner : null, team: f.team, out: f.out, ...P.stats, landed, taken, metParry, dropped, glitches: A.glitches ?? 0 });
  console.log(JSON.stringify(rows[rows.length - 1]));
}
