// v0.9c crossbow probe: runs a scenario for N seeds and reports, over all crossbowmen: shots, where the bolts went
// (body / shield / ground), hits by distance (0-5, 5-10, 10-15, 15-25 m), real wounds per hit by the victim's armour,
// men out before the lines met (first melee weapon contact), aims spoiled, shield covers, end time and winner.
// Usage: node tools/v9_range.mjs SCENARIO SEED0 N SECS     e.g. range 1 6 45
import { SCENARIOS6 } from '../src/v6/sim6.js';
const [scen, S0, N, SECS] = [process.argv[2] || 'range', +(process.argv[3] || 1), +(process.argv[4] || 4), +(process.argv[5] || 45)];
const REAL = ['tear', 'cut', 'fracture', 'cutbone', 'tearOrgan', 'through', 'sever'];
const tot = { shot: 0, body: 0, shield: 0, ground: 0, hitBy: {}, shotBy: {}, real: 0, realByArmor: {}, hitByArmor: {}, outBeforeMelee: 0, outByBolt: 0, spoiled: 0, covers: 0, ends: [], wins: {}, cpu: 0, simT: 0, hurried: 0 };
const bin = (d) => d < 5 ? '0-5' : d < 10 ? '5-10' : d < 15 ? '10-15' : '15-25';
for (let seed = S0; seed < S0 + N; seed++) {
  const A = SCENARIOS6[scen](seed); let li = 0, melee = null; const t0 = Date.now(); const boltWounded = new Set();
  for (let i = 0; i < SECS / A.dt && !A.over; i++) {
    A.step();
    while (li < A.log.length) {
      const e = A.log[li++];
      if (e.type === 'loose') { tot.hurried += e.hurried ? 1 : 0; const sh = A.fighters.find((f) => f.name === e.who && f.puppet.xbow); const tg = sh && sh.puppet.xbow.firedAt; if (tg) { const d = Math.hypot(tg.body.parts.pelvis.pos.x - sh.body.parts.pelvis.pos.x, tg.body.parts.pelvis.pos.z - sh.body.parts.pelvis.pos.z); tot.shotBy[bin(d)] = (tot.shotBy[bin(d)] ?? 0) + 1; } }
      if (e.type === 'boltHit') { if (e.attacker.team != null && e.attacker.team === e.victim.team) tot.friendly = (tot.friendly ?? 0) + 1; tot.hitBy[bin(e.dist)] = (tot.hitBy[bin(e.dist)] ?? 0) + 1; const a = e.victim.armor || 'none'; tot.hitByArmor[a] = (tot.hitByArmor[a] ?? 0) + 1; }
      if (e.type === 'wound' && e.source === 'bolt' && ((e.effects || []).some((x) => REAL.includes(x.effect) && !x.layer.armor))) { tot.real++; const a = e.victim.armor || 'none'; tot.realByArmor[a] = (tot.realByArmor[a] ?? 0) + 1; boltWounded.add(e.victim); }
      if (e.type === 'impact' && e.striker.userData.weapon && melee == null) melee = e.t;
    }
  }
  tot.cpu += (Date.now() - t0) / 1000; tot.simT += A.time;
  const s = A.bolts.stats; tot.shot += s.shot; tot.body += s.hitBody; tot.shield += s.hitShield; tot.ground += s.ground;
  for (const f of A.fighters) { if (f.out && boltWounded.has(f)) tot.outByBolt++; if (f.puppet.aimSpoiled) tot.spoiled += f.puppet.aimSpoiled; if (f.brain && f.brain.covers) tot.covers += f.brain.covers; }
  tot.outBeforeMelee += A.fighters.filter((f) => f.out && f.outT != null && (melee == null || f.outT < melee)).length;
  tot.ends.push(A.over ? +A.over.t.toFixed(0) : null); const w = A.over ? A.over.winner : 'none'; tot.wins[w] = (tot.wins[w] ?? 0) + 1;
  console.log(JSON.stringify({ seed, end: A.over && +A.over.t.toFixed(1), winner: A.over && A.over.winner, bolts: s, firstMelee: melee && +melee.toFixed(1), out: A.fighters.filter((f) => f.out).map((f) => f.name + (f.team ?? '')) }));
}
tot.cpuPerSimS = +(tot.cpu / tot.simT).toFixed(2); delete tot.cpu;
console.log(JSON.stringify(tot));
