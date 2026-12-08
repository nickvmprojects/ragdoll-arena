// v0.7c matchup probe (Nick: "Domas dominates with overhead strikes; they need to block and counter").
// Per fighter: wins, blows by move (thrown / landed / met by a parry or clash), parries (tried / met), ripostes
// (a blow started within 0.6 s of a met parry) and how often a riposte lands. Usage: node tools/v6_matchup.mjs N SECS [SEED0]
import { Arena6 } from '../src/v6/sim6.js';
const N = +(process.argv[2] ?? 8), SECS = +(process.argv[3] ?? 30), S0 = +(process.argv[4] ?? 1);
const F = {};
const fx = (n) => F[n] ??= { wins: 0, moves: {}, parry: { n: 0, met: 0 }, riposte: { n: 0, landed: 0 }, armDegS: 0, armN: 0 };
for (let seed = S0; seed < S0 + N; seed++) {
  const A = new Arena6(seed, { fighters: 2 }); let li = 0; const seen = new Map(), byId = new Map(), landed = new Set(), metAt = new Map();
  let done = false;
  for (let i = 0; i < SECS * 240 && !done; i++) {
    A.step();
    for (const f of A.fighters) {
      const m = f.puppet.move, s = fx(f.name);
      if (m && seen.get(f) !== m.id) {
        const prev = seen.get(f + 'm'); if (prev && prev.parry && prev.met) metAt.set(f.name, A.time);
        seen.set(f, m.id); seen.set(f + 'm', m);
        if (m.parry) s.parry.n++;
        else if (m.name !== 'knocked') {
          const r = (s.moves[m.name] ??= { n: 0, landed: 0, met: 0 }); r.n++; byId.set(m.id, { f: f.name, name: m.name, rip: false });
          if (A.time - (metAt.get(f.name) ?? -9) < 0.6 || (prev && prev.parry && prev.met)) { s.riposte.n++; byId.get(m.id).rip = true; }
        }
      }
      if (m && m.parry && m.met && !m.counted) { m.counted = true; s.parry.met++; }
    }
    while (li < A.log.length) {
      const e = A.log[li++];
      if (e.type === 'impact' && e.striker.userData.weapon && e.phase === 'active' && e.speed > 1.5 && e.moveId && !landed.has(e.moveId)) {
        landed.add(e.moveId); const b = byId.get(e.moveId); if (b) { fx(b.f).moves[b.name].landed++; if (b.rip) fx(b.f).riposte.landed++; }
      }
      if (e.type === 'wound' && e.source === 'weapon' && e.attacker) { const real = (e.effects || []).some((x) => ['tear', 'cut', 'fracture', 'cutbone', 'tearOrgan', 'through', 'sever', 'rupture'].includes(x.effect)) || e.severed; const s = fx(e.attacker.name); s.real ??= {}; const k = e.part.replace(/[LR]$/, '') + (real ? '' : '~'); s.real[k] = (s.real[k] ?? 0) + 1; }
      if (e.type === 'parry' && e.vsMove) { const r = fx(e.by).moves[e.vsMove]; if (r) r.met++; }
    }
    const out = A.fighters.filter((f) => f.out);
    if (out.length || i === SECS * 240 - 1) for (const f of A.fighters) { const s = fx(f.name); s.dodges = (s.dodges ?? 0) + (f.brain?.dodges ?? 0); s.brainRip = (s.brainRip ?? 0) + (f.brain?.ripostes ?? 0); s.spoiled = (s.spoiled ?? 0) + (f.puppet.spoiled ?? 0); s.intos = (s.intos ?? 0) + (f.brain?.intos ?? 0); s.ripBy ??= {}; s.def ??= {}; for (const r of f.brain?.reads ?? []) { const pk = r.s.pick, k = r.vs + ':' + (r.pick !== pk ? r.pick + '>' : '') + pk + (r.s.did || pk === 'back' || pk === 'none' ? '' : '-miss'); const o = (s.def[k] ??= [0, 0]); o[0]++; if (landed.has(r.id)) o[1]++; } if (f.brain) f.brain.reads = []; for (const [k, v] of Object.entries(f.brain?.ripBy ?? {})) s.ripBy[k] = (s.ripBy[k] ?? 0) + v; }
    if (out.length) { const w = A.fighters.find((f) => !f.out); if (w) fx(w.name).wins++; for (const o of out) { const c = o.yielded ? 'yield' : o.injury?.knockout ? ((o.concussJ ?? 0) > 0 ? 'concuss' : 'brain') : 'blood'; const s = fx(o.name); s.lostBy ??= {}; s.lostBy[c] = (s.lostBy[c] ?? 0) + 1; s.endT ??= []; s.endT.push(+A.time.toFixed(1)); } done = true; }
  }
}
for (const [k, s] of Object.entries(F)) console.log(k, JSON.stringify(s));
