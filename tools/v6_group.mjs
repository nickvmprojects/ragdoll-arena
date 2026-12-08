// v0.8 group-fight review probe: N fights x S seconds of an AvB line-up. Per fight: winner side, end time (one side
// all out), survivors. Totals: blows per fighter-minute, friendly-fire hits (real wounds), blows landed from behind
// (attacker > 100 deg off the victim's facing), blows by an unseen foe that were never read, threat turns, target
// switches, time flanked (a second standing foe > 60 deg off my man within 3 m), falls, look metrics (flail etc).
// Usage: node tools/v6_group.mjs [n=8] [secs=40] [sides=2,2]   env SEED0, P6, B6, G6
import { Arena6 } from '../src/v6/sim6.js';
import { LookProbe, newLook, lookRates } from './v6_metrics.mjs';
import { vflat, vsub, vlen, vdot, v3 } from '../src/math.js';
const n = +(process.argv[2] || 8), secs = +(process.argv[3] || 40), sides = (process.argv[4] || '2,2').split(',').map(Number), s0 = +(process.env.SEED0 || 1);
const REAL = ['tear', 'cut', 'fracture', 'cutbone', 'tearOrgan', 'through', 'sever'];
const T = { fights: 0, fm: 0, wins: [0, 0, 0], endT: [], surv: [], attacks: 0, landed: 0, parries: 0, ff: 0, ffReal: 0, behind: 0, blows: 0, threatTurns: 0, unseen: 0, switches: 0,
  flankT: 0, standT: 0, falls: 0, yields: 0, ko: 0, dead: 0, look: newLook(), real: 0, downHits: 0, blocked: 0, thinkN: 0, gangT: 0 };
for (let seed = s0; seed < s0 + n; seed++) {
  // sides 0,0: the 1v1 duel arena (no group brain), for comparison
  const A = sides[0] === 0 ? new Arena6(seed, { fighters: 2, dt: process.env.DT ? 1 / +process.env.DT : undefined, iters: +process.env.ITERS || undefined }) : new Arena6(seed, { teams: sides, lineKits: process.env.KITS || undefined, gap: sides.length > 2 ? 8 : Math.max(...sides) >= 4 ? 6 : 4.5, dt: process.env.DT ? 1 / +process.env.DT : undefined, iters: +process.env.ITERS || undefined });
  if (sides[0] === 0) A.fighters.forEach((f, i) => { f.team = i; });
  const LP = new LookProbe(A, T.look);
  let li = 0, endT = null; const seen = new Map(), landed = new Set();
  for (let i = 0; i < secs / A.dt && endT == null; i++) {
    A.step(); LP.step();
    for (const f of A.fighters) { const m = f.puppet.move; if (m && seen.get(f) !== m.id) { seen.set(f, m.id); if (m.parry) T.parries++; else if (m.name !== 'knocked') T.attacks++; } }
    while (li < A.log.length) {
      const e = A.log[li++];
      if (e.type === 'impact' && e.striker.userData.weapon && e.phase === 'active' && e.speed > 1.5 && e.moveId && !landed.has(e.moveId)) {
        landed.add(e.moveId); T.landed++;
        const a = e.attacker, v = e.victim;
        if (a.team === v.team) T.ff++;
        else {
          T.blows++; if (v.down) T.downHits++;
          const yaw = v.puppet.root.yaw, fw = v3(Math.sin(yaw), 0, Math.cos(yaw)), to = vsub(vflat(a.body.parts.pelvis.pos), vflat(v.body.parts.pelvis.pos));
          if (!v.down && vdot(fw, to) / Math.max(1e-3, vlen(to)) < Math.cos(100 / 57.3)) T.behind++;
        }
      }
      if (e.type === 'wound' && e.source === 'weapon') { const real = (e.effects || []).some((x) => REAL.includes(x.effect)) || e.severed; if (real) { T.real++; if (e.attacker.team === e.victim.team && !e.attacker.down) T.ffReal++; } }
      if (e.type === 'fall') T.falls++;
    }
    if (i % Math.round(0.1 / A.dt) === 0) for (const f of A.fighters) {
      if (f.out || f.down) continue;
      T.standT += 0.1; T.fm += 0.1 / 60;
      const o = f.opponent; if (!o) continue;
      const me = vflat(f.body.parts.pelvis.pos), d0 = vsub(vflat(o.body.parts.pelvis.pos), me);
      if (A.foesOf(f).some((x) => x !== o && !x.down && (() => { const d = vsub(vflat(x.body.parts.pelvis.pos), me), L = vlen(d); return L < 3 && vdot(d, d0) / (L * vlen(d0)) < 0.5; })())) T.flankT += 0.1;
      if (f.brain.blocked) T.blocked += 0.1;
      if (A.alliesOf(f).some((a) => a.opponent === o)) T.gangT += 0.1;
    }
    if (endT == null && A.over) { endT = A.time; T.wins[A.over.winner === 0 ? 0 : A.over.winner === 1 ? 1 : 2]++; }
    else if (endT == null && sides[0] === 0) for (const t of [0, 1]) if (endT == null && A.fighters.filter((f) => f.team === t).every((f) => f.out)) { endT = A.time; T.wins[1 - t]++; }
  }
  if (endT == null) T.unended = (T.unended ?? 0) + 1; else T.endT.push(endT);
  T.surv.push(A.fighters.filter((f) => !f.out).map((f) => 'ABCDEFGH'[f.team]).join('') || '-');
  for (const f of A.fighters) { T.threatTurns += f.brain.threatSwitch ?? 0; T.unseen += f.brain.unseen ?? 0; T.switches += f.brain.switches ?? 0; if (f.yielded) T.yields++; else if (f.out) T.ko++; }
  T.glitch = (T.glitch ?? 0) + (A.glitches ?? 0); T.maxV = Math.max(T.maxV ?? 0, A.world.stats.maxSpeed); T.fights++;
}
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[s.length >> 1].toFixed(1); };
const pm = (x) => +(x / T.fm).toFixed(2), pc = (x, y) => Math.round(100 * x / Math.max(1e-9, y));
const L = lookRates(T.look);
console.log(JSON.stringify({ sides: sides.join('v'), fights: T.fights, winsA: T.wins[0], winsB: T.wins[1], unended: T.unended ?? 0, winsC: T.wins[2], end_med: med(T.endT), survivors: T.surv.join(' '),
  attPerMin: pm(T.attacks), landPerMin: pm(T.landed), parriesPerMin: pm(T.parries), realWounds: T.real, friendlyHits: T.ff, friendlyReal: T.ffReal,
  behindPct: pc(T.behind, T.blows), onDownPct: pc(T.downHits, T.blows), unseenBlows: T.unseen, threatTurns: T.threatTurns, switchesPerMin: pm(T.switches),
  flankedPct: pc(T.flankT, T.standT), blockedPct: pc(T.blocked, T.standT), gangPct: pc(T.gangT, T.standT), falls: T.falls, yields: T.yields, outs: T.ko,
  glitches: T.glitch, flailRadS: L.flailRadS, walkInsPerMin: L.walkInsPerMin, bladeTouchPct: L.bladeTouchPct, selfTanglePct: L.selfTanglePct }));
