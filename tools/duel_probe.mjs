// Duel probe: two brained fighters fight for SECS seconds per seed. Measures the things Nick
// called out on Dec 7: how close they stand, how long they idle at close range, where along the
// weapon strikes land (hilt end vs tip), how hard, falls / get-ups / blows on a downed fighter, and
// how wounds are distributed. Usage: node tools/duel_probe.mjs [seeds=4] [secs=40]  (SEED0, V=1)
import { Arena } from '../src/sim.js';
import { Brain } from '../src/combat.js';
import { Controller } from '../src/controller.js';
import { v3, vsub, vdot, vlen, vflat, qrot } from '../src/math.js';
import { partSeverity } from '../src/anatomy.js';
if (process.env.TUNE) Controller.tune = JSON.parse(process.env.TUNE);
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 4), secs = +(process.argv[3] || 40), s0 = +(process.env.SEED0 || 1);
const T = { t: 0, both: 0, close: 0, idleClose: 0, distSum: 0, attacks: 0, strikeHits: 0, otherHits: 0, fracSum: 0, tipHits: 0, baseHits: 0, E: [], falls: 0, getUps: 0, downSec: 0, downHits: 0, downAttacks: 0, wounds: 0, serious: 0, out: 0 };
const t0 = Date.now();
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  const [a, b] = A.fighters;
  const wl = [];
  let li = 0;
  const onEv = (e) => {
    if (e.type === 'impact' && e.striker.userData.weapon) {
      const f = e.attacker, w = f.weapon, hand = f.body.parts.handR.pos;
      const axis = qrot(w.bodies[0].q, v3(0, 0, 1));
      const frac = vdot(vsub(e.contact.point, hand), axis) / w.def.length;
      const act = f.brain && f.brain.action;
      const inStrike = act && act.def.kind !== 'block' && (act.phase === 'strike' || act.phase === 'follow');
      if (inStrike) { const P = (T.per ??= {})[f.name] ??= { att: 0, hits: 0, E: [] }; P.hits++; }
      if (inStrike) { const fk = `${w.kind}:${e.feature}`; (T.feat ??= {})[fk] = (T.feat[fk] || 0) + 1; T.strikeHits++; T.fracSum += frac; if (frac > 0.55) T.tipHits++; else T.baseHits++; } else T.otherHits++;
      if (e.victim.down) T.downHits++;
      if (process.env.V) wl.push(`${A.time.toFixed(1)} ${f.name}${inStrike ? '*' : ''} frac ${frac.toFixed(2)} v ${e.speed.toFixed(1)} ${e.feature}`);
    }
    if (e.type === 'wound') { const P = (T.per ??= {})[e.attacker.name] ??= { att: 0, hits: 0, E: [] }; P.E.push(e.energy);
      T.wounds++; T.E.push(e.energy); if (e.cls === 'bad') T.serious++; if (process.env.V) wl.push(`${A.time.toFixed(1)} ${e.text} (${e.energy.toFixed(0)} J)`); }
    if (e.type === 'attempt') { const P0 = ((T.per ??= {})[e.who] ??= { att: 0, hits: 0, E: [] }); P0.att++; (P0.gap ??= []).push(vlen(vflat(vsub(a.body.parts.pelvis.pos, b.body.parts.pelvis.pos)))); (P0.at ??= []).push(A.time - (P0.last ?? 0)); P0.last = A.time; T.attacks++; const f = A.fighters.find((x) => x.name === e.who); if (f && f.opponent.down) T.downAttacks++; if (process.env.V) wl.push(`${A.time.toFixed(1)} ${e.text} gap ${vlen(vflat(vsub(a.body.parts.pelvis.pos, b.body.parts.pelvis.pos))).toFixed(2)}`); }
    if (e.type === 'injury') (T.inj ??= []).push(`${seed}:${e.text}`);
    if (e.type === 'clinchfail') (T.clfail ??= {})[e.why] = (T.clfail[e.why] || 0) + 1;
    if (['clinch', 'grab', 'release', 'drop', 'pickup'].includes(e.type)) { (T.ev ??= {})[e.type] = (T.ev[e.type] || 0) + 1; if (process.env.V) wl.push(`${A.time.toFixed(1)} ${e.text}`); }
    if (process.env.V && ['fall', 'getup', 'stagger', 'injury'].includes(e.type)) wl.push(`${A.time.toFixed(1)} ${e.text}`);
  };
  const hist = A.fighters.map(() => []), wasDown = A.fighters.map(() => false);
  for (let i = 0; i < secs * 240; i++) {
    A.step();
    A.fighters.forEach((f, k) => {
      const c = f.ctrl, act = f.brain.action;
      if (i % 24 === 0 && !f.down) { hist[k].push((act ? act.name + '/' + act.phase + (act.lunge ? 'L' : '') : f.brain.plan ? 'plan' : '-') + ':' + c.mode + (c.swing ? (c.swing.catch ? 'C' : c.swing.deliberate ? 'D' : c.swing.kick ? 'K' : c.swing.fixedEnd ? 'F' : 'S') : '')); if (hist[k].length > 4) hist[k].shift(); }
      if (f.down && !wasDown[k]) {
        const hits = A.log.filter((e) => e.type === 'impact' && e.victim === f && A.time - e.t < 0.8);
        const inCl = A.time - (f._clT ?? -9) < 0.8, nearCl = A.time - (f._clA ?? -9) < 1.5;
        const key = (inCl ? 'clinch-' : nearCl ? 'nearcl-' : '') + (hits.some((e) => !e.striker.userData.weapon) ? 'body-contact' : hits.length ? 'weapon-hit' : 'alone') + ' ' + hist[k].join(',');
        (T.fallWhy ??= {})[key.split(' ')[0]] = (T.fallWhy[key.split(' ')[0]] || 0) + 1;
        if (process.env.VF) console.log('FALL', seed, f.name, A.time.toFixed(1), key);
      }
      if (f.brain.clinch || f.opponent.brain.clinch) f._clA = A.time;
      if ((f.brain.clinch && f.brain.clinch.grab) || f.brain.grabbedBy) { f._clT = A.time; if (k === 0 || !(f.opponent.brain.clinch && f.opponent.brain.clinch.grab) && !f.opponent.brain.grabbedBy) T.clSec = (T.clSec || 0) + 1 / 240; }
      wasDown[k] = f.down;
    });
    while (li < A.log.length) onEv(A.log[li++]);
    if (i % 12) continue;
    const dt = 12 / 240; T.t += dt;
    for (const f of A.fighters) if (f.down) T.downSec += dt;
    if (!a.down && !b.down) {
      const d = vlen(vflat(vsub(a.body.parts.pelvis.pos, b.body.parts.pelvis.pos)));
      T.both += dt; T.distSum += d * dt;
      if (d < 1.15) { T.close += dt; if (!a.brain.action && !b.brain.action) T.idleClose += dt; }
    }
  }
  for (const f of A.fighters) { (T.blood ??= []).push(+(f.injury ? f.injury.blood : 1).toFixed(2)); T.falls += f.falls ?? 0; T.getUps += f.getUps ?? 0; T.out += f.out ? 1 : 0; }
  if (process.env.V) {
    console.log(`--- seed ${seed}`); for (const l of wl) console.log(l);
    for (const f of A.fighters) console.log(f.name, 'falls', f.falls ?? 0, 'getUps', f.getUps ?? 0, 'down', f.down, 'parts', Object.entries(f.health.parts).filter(([, p]) => partSeverity(p) > 0).map(([k, p]) => k + ':' + partSeverity(p)).join(' '));
  }
}
T.E.sort((x, y) => x - y);
const q = (p) => (T.E.length ? T.E[Math.floor(p * (T.E.length - 1))].toFixed(0) : '-');
const r = {
  duels: n, secs, mean_gap: +(T.distSum / Math.max(T.both, 1e-9)).toFixed(2), close_pct: Math.round(100 * T.close / Math.max(T.both, 1e-9)), idle_close_pct: Math.round(100 * T.idleClose / Math.max(T.both, 1e-9)),
  per: Object.fromEntries(Object.entries(T.per ?? {}).map(([k, v]) => { const s = [...v.E].sort((x, y) => x - y); return [k, { att: v.att, hits: v.hits, gap_med: v.gap ? +[...v.gap].sort((x, y) => x - y)[v.gap.length >> 1].toFixed(2) : 0, between_med: v.at ? +[...v.at].sort((x, y) => x - y)[v.at.length >> 1].toFixed(1) : 0, wounds: s.length, E_med: s.length ? +s[s.length >> 1].toFixed(0) : 0, E_p90: s.length ? +s[Math.floor(0.9 * (s.length - 1))].toFixed(0) : 0 }]; })),
  attacks: T.attacks, strike_hits: T.strikeHits, other_hits: T.otherHits, hit_frac: +(T.fracSum / Math.max(T.strikeHits, 1)).toFixed(2), tip: T.tipHits, base: T.baseHits,
  wounds: T.wounds, serious: T.serious, E_med: q(0.5), E_p90: q(0.9), E_max: q(1), falls: T.falls, getUps: T.getUps, down_pct: Math.round(100 * T.downSec / (2 * T.t)), downAttacks: T.downAttacks, downHits: T.downHits, out: T.out, feat: T.feat, fallWhy: T.fallWhy, ev: T.ev, clfail: T.clfail, clinchSec: +(T.clSec || 0).toFixed(1), blood: T.blood.join(' '), inj: T.inj,
};
console.log(process.env.JSONOUT ? JSON.stringify(r) : `${JSON.stringify(r)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
