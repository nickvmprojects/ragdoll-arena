// v0.11 probe: N fights of a custom line-up (or a named scenario); per fight: winner, end time, falls, glitches, CPU;
// totals per race / kind: real wounds dealt and taken, kills, outs, falls; flail (forearm spin on guard).
// Usage: node tools/v11_probe.mjs SIDES|scenario [n=4] [secs=40] [seed0=1]
//   SIDES like "5:mixed:dwarf,5:mixed:orc" (n:kit:race, as the page's ?sides=)   env: any tunables the sources read
import { customArena, SCENARIOS6, KITS, LINE_MIXES } from '../src/v6/sim6.js';
const [spec = '5:mixed:mixed,5:mixed:mixed', n = 4, secs = 40, s0 = 1] = process.argv.slice(2);
const REAL = ['tear', 'cut', 'fracture', 'cutbone', 'tearOrgan', 'through', 'sever'];
const parse = (str) => str.split(',').map((x) => { const [n, kit, race, gear] = x.split(':'); return { n: +n, kit: kit || 'mixed', race: race || 'human', gear: gear || 'none' }; });
const kindOf = (f) => (process.env.BY === 'team' ? 'side' + f.team : f.creature ? f.creature.name : f.race ? f.race.name : 'human');
const T = { fights: [], by: {} };
const B = (k) => (T.by[k] ??= { n: 0, dealt: 0, taken: 0, kills: 0, outs: 0, falls: 0, upS: 0 });
for (let seed = +s0; seed < +s0 + +n; seed++) {
  const A = SCENARIOS6[spec] ? SCENARIOS6[spec](seed) : customArena(seed, parse(spec));
  for (const f of A.fighters) B(kindOf(f)).n++;
  let li = 0, falls = 0; const w0 = performance.now();
  while (A.time < +secs && !A.over) {
    A.step();
    while (li < A.log.length) {
      const e = A.log[li++];
      if (e.type === 'fall') { falls++; const f = A.fighters.find((x) => x.name === e.who); if (f) B(kindOf(f)).falls++; }
      if (e.type === 'wound' && e.attacker && e.victim && ((e.effects || []).some((x) => REAL.includes(x.effect)) || e.severed)) { B(kindOf(e.attacker)).dealt++; B(kindOf(e.victim)).taken++; }
      if (e.type === 'kill' && e.killer) B(kindOf(e.killer)).kills++;
    }
    if (A.frame % 24 === 0) for (const f of A.fighters) if (!f.out && !f.down) B(kindOf(f)).upS += 24 * A.dt;
  }
  for (const f of A.fighters) if (f.out) B(kindOf(f)).outs++;
  const cpu = (performance.now() - w0) / 1000 / A.time;
  T.fights.push({ seed, t: +A.time.toFixed(1), win: A.over ? A.over.winner : null, falls, glitches: A.glitches ?? 0, gl: A.glitchWhy ? Object.entries(A.glitchWhy).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x.join(':')).join(' ') : '', cpu: +cpu.toFixed(2), bolts: A.bolts ? A.bolts.stats : null });
}
for (const f of T.fights) console.log(JSON.stringify(f));
for (const [k, v] of Object.entries(T.by)) console.log(k.padEnd(10), JSON.stringify({ ...v, upS: Math.round(v.upS) }));
