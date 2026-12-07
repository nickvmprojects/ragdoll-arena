// Strike probe (v0.5g): what happens to each attack. For every weapon blow: how far the target was
// when it was launched (vs. the blow's striking distance), whether it landed on the body, met the
// foe's weapon, or missed, and how the attacker's feet were doing. Plus attack pace (time between
// attacks), falls and the share of time spent in measure / in an exchange.
// Usage: node tools/strike_probe.mjs [seeds=8] [secs=40]   env: SEED0, TUNE, BRAIN, V=1 (per attack), JSONOUT=1
import { Arena } from '../src/sim.js';
import { Brain, ATTACKS } from '../src/combat.js';
import { Controller } from '../src/controller.js';
import { vsub, vlen, vflat } from '../src/math.js';
if (process.env.TUNE) Controller.tune = { ...Controller.tune, ...JSON.parse(process.env.TUNE) };
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 8), secs = +(process.argv[3] || 40), s0 = +(process.env.SEED0 || 1);
const T = { duels: 0, secs: 0, attacks: 0, weapon: 0, body: 0, parried: 0, miss: 0, other: 0, falls: 0, fallsNearAtt: 0, gaps: [], errs: [], errHit: [], errMiss: [], between: [], kinds: {}, byKind: {}, clinch: 0, standSec: 0, measureSec: 0, exchSec: 0, wounds: 0, serious: 0 };
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  T.duels++;
  const live = new Map(); // action object -> record
  const lastAt = new Map();
  const recs = [];
  let li = 0;
  for (let i = 0; i < secs * 240; i++) {
    A.step();
    for (const f of A.fighters) {
      const b = f.brain, act = b && b.action;
      if (act && act.name !== 'block' && !live.has(act)) {
        const a = ATTACKS[act.name], wpn = a && (a.kind === 'swing' || a.kind === 'thrust');
        const d = b.distToAim(act.opp, act.aim), sd = wpn ? b.strikeD(act.name, act.opp.down) : 0;
        const r = { f, act, name: act.name, wpn, t: A.time, d, sd, err: d - sd, gap: vlen(vflat(vsub(f.body.parts.pelvis.pos, act.opp.body.parts.pelvis.pos))), entry: !!act.entry, loaded: !!act.loaded, clinch: !!b.clinch, down: act.opp.down, out: 'miss', minErr: Infinity, bound: false };
        live.set(act, r); recs.push(r);
        const lt = lastAt.get(f); if (lt != null && !r.clinch) T.between.push(A.time - lt); lastAt.set(f, A.time);
      }
      for (const [ac, r] of live) {
        if (r.f !== f) continue;
        if (b.action !== ac) { live.delete(ac); continue; }
        if (r.wpn && (ac.phase === 'strike' || ac.phase === 'follow')) {
          r.minErr = Math.min(r.minErr, b.distToAim(ac.opp, ac.aim) - r.sd);
          if ((f.bind ?? 0) > 60) r.bound = true;
          if (f.weapon && !f.weapon.dropped) {
            const tip = f.weapon.bodies[f.weapon.bodies.length - 1].pos, tp = ac.opp.body.parts[ac.aim] ? ac.opp.body.parts[ac.aim].pos : null;
            if (tp) {
              r.minTip = Math.min(r.minTip ?? 9, vlen(vsub(tip, tp)));
              const S = f.body.parts.chest.worldPoint(f.body.joints.shoulderR.la), w = f.weapon, sp = w.bodies[0].worldPoint(w.gripLb);
              const ax = vsub(w.bodies[w.bodies.length - 1].pos, w.bodies[0].pos), al = vlen(ax);
              const sw = { x: sp.x + ax.x / al * w.def.sweet, y: sp.y + ax.y / al * w.def.sweet, z: sp.z + ax.z / al * w.def.sweet };
              const u = vsub(tp, S), ul = vlen(u), reach = ((sw.x - S.x) * u.x + (sw.y - S.y) * u.y + (sw.z - S.z) * u.z) / ul;
              r.reach = Math.max(r.reach ?? -9, reach);
            }
          }
          for (const c of A.world.contacts) { const ua = c.a.userData, ub = c.b.userData; if (ua && ub && ua.weapon && ub.weapon && ua.owner !== ub.owner && (ua.owner === f || ub.owner === f)) r.clash = true; }
        }
      }
    }
    while (li < A.log.length) {
      const e = A.log[li++];
      if (e.type === 'impact' && e.striker.userData.weapon) {
        const act = e.attacker.brain && e.attacker.brain.action, r = act && live.get(act);
        if (r && r.out !== 'body' && e.speed > 1.5) { r.out = 'body'; r.hitPh = act.phase; (T.hitPh ??= {})[act.phase] = (T.hitPh[act.phase] || 0) + 1; }
      }
      if (e.type === 'wound') { T.wounds++; if (e.cls === 'bad') T.serious++; }
      if (e.type === 'fall') {
        T.falls++;
        const who = A.fighters.find((x) => x.name === e.who);
        if (who && recs.some((r) => r.f === who && A.time - r.t < 2.0)) T.fallsNearAtt++;
      }
    }
    if (i % 24 === 0) {
      const [a, c] = A.fighters;
      if (!a.down && !c.down) {
        T.standSec += 0.1;
        const busy = a.brain.action || c.brain.action || a.brain.clinch || c.brain.clinch;
        if (busy) T.exchSec += 0.1; else T.measureSec += 0.1;
      }
    }
  }
  T.secs += secs;
  for (const f of A.fighters) T.falls += 0; // falls are counted from events
  for (const r of recs) {
    if (r.out === 'miss' && r.bound) r.out = 'parried';
    if (r.act.aborted) { T.aborted = (T.aborted ?? 0) + 1; if (process.env.V) console.log(`s${seed} ${r.t.toFixed(1)} ${r.f.name} ${r.name} ABORT err ${r.err.toFixed(2)} gateErr ${(r.act.gateErr ?? 0).toFixed(2)}`); continue; }
    T.attacks++;
    const k = r.name + (r.entry ? '+entry' : '') + (r.loaded ? '+L' : '') + (r.clinch ? '+clinch' : '');
    const bk = (T.byKind[k] ??= { n: 0, body: 0, parried: 0, err: 0 }); bk.n++; if (r.out === 'body') bk.body++; if (r.out === 'parried') bk.parried++; bk.err += r.wpn ? r.err : 0;
    if (r.clinch) T.clinch++;
    if (r.loaded) T.loaded = (T.loaded ?? 0) + 1;
    if (!r.wpn) { T.other++; continue; }
    if (r.act.gateErr != null && !r.clinch && r.name !== 'beat') { const bin = Math.round(r.act.gateErr / r.f.body.hs / 0.05) * 0.05; const B = ((T.gbin ??= {})[r.f.weapon.kind + ' ' + bin.toFixed(2)] ??= [0, 0]); B[0]++; if (r.out === 'body') B[1]++; }
    if (r.reach != null && !r.clinch && r.name !== 'beat') ((T.reach ??= {})[r.f.weapon.kind + ':' + r.name] ??= []).push(+(r.reach - r.sd).toFixed(2));
    T.weapon++; T[r.out]++;
    if (!r.clinch && r.name !== 'beat') { const W = ((T.byW ??= {})[r.f.weapon.kind] ??= { n: 0, body: 0 }); W.n++; if (r.out === 'body') W.body++; }
    if (!r.clinch && !r.down) { T.errs.push(r.err); T.gaps.push(r.gap); (r.out === 'body' ? T.errHit : T.errMiss).push(r.err); }
    if (process.env.V) console.log(`s${seed} ${r.t.toFixed(1)} ${r.f.name} ${k} d ${r.d.toFixed(2)} sd ${r.sd.toFixed(2)} err ${r.err.toFixed(2)} minErr ${r.minErr.toFixed(2)} gap ${r.gap.toFixed(2)} tipD ${(r.minTip ?? 9).toFixed(2)} reach ${(r.reach ?? 0).toFixed(2)}${r.clash ? ' CLASH' : ''} -> ${r.out}${r.hitPh ? ' (' + r.hitPh + ')' : ''}`);
  }
}
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[s.length >> 1].toFixed(2); };
const out = {
  duels: T.duels, aborted: T.aborted ?? 0, loaded: T.loaded ?? 0, attacks: T.attacks, perMin: +(T.attacks / (T.secs * 2 / 60)).toFixed(1), weapon: T.weapon, body: T.body, parried: T.parried, miss: T.miss, other: T.other, clinchBlows: T.clinch,
  hitPct: Math.round(100 * T.body / Math.max(1, T.weapon)), falls: T.falls, fallsNearAtt: T.fallsNearAtt, wounds: T.wounds, serious: T.serious,
  between_med: med(T.between), err_med: med(T.errs), errHit_med: med(T.errHit), errMiss_med: med(T.errMiss), gap_med: med(T.gaps),
  measurePct: Math.round(100 * T.measureSec / Math.max(1e-9, T.standSec)), hitPh: T.hitPh,
};
if (process.env.JSONOUT) console.log(JSON.stringify({ ...out, _between: T.between, _errs: T.errs, _errHit: T.errHit, _errMiss: T.errMiss, _gaps: T.gaps, byKind: T.byKind, byW: T.byW ?? {}, gbin: T.gbin ?? {}, hitPh: T.hitPh ?? {}, measureSec: T.measureSec, standSec: T.standSec }));
else { console.log(JSON.stringify(out)); for (const k in T.reach ?? {}) console.log('reach-sd', k, JSON.stringify(T.reach[k].sort((a, b) => a - b))); console.log(JSON.stringify(T.byKind)); }
