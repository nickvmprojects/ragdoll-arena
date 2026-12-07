// Pace probe (v0.5k): is the fight short and full of traded blows? Per duel: when it ends (someone
// collapses), attacks and blows that land per minute, where the wounds come from (weapon blows, body
// contact / tangling, the ground), how standing time splits (closing with a blow planned, waiting,
// attacking), how fast a fighter closes while closing, and falls.
// Usage: node tools/pace_probe.mjs [seeds=8] [secs=40]   env: SEED0, TUNE, BRAIN, FALLDMG, V=1, JSONOUT=1
import { Arena } from '../src/sim.js';
import { Brain } from '../src/combat.js';
import { Controller } from '../src/controller.js';
import { vsub, vlen, vflat, vdot, vnorm } from '../src/math.js';
if (process.env.TUNE) Controller.tune = { ...Controller.tune, ...JSON.parse(process.env.TUNE) };
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 8), secs = +(process.argv[3] || 40), s0 = +(process.env.SEED0 || 1);
const T = { duels: 0, secs: 0, ended: 0, endT: [], firstReal: [], attacks: 0, landed: 0, falls: 0, getUps: 0,
  src: { weapon: { n: 0, real: 0, serious: 0, E: 0 }, body: { n: 0, real: 0, serious: 0, E: 0 }, ground: { n: 0, real: 0, serious: 0, E: 0 } },
  time: { stand: 0, closing: 0, waiting: 0, acting: 0, clinch: 0, down: 0 }, closeV: [], catches: 0, steps: 0 };
const REAL = ['tear', 'cut', 'fracture', 'cutbone', 'tearOrgan', 'through', 'sever'];
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  T.duels++;
  let li = 0, endT = null, firstReal = null;
  const lastAct = new Map(), wl = [];
  const prev = new Map();
  for (let i = 0; i < secs * 240; i++) {
    A.step();
    for (const f of A.fighters) {
      const act = f.brain && f.brain.action;
      if (act && act.name !== 'block' && lastAct.get(f) !== act) { T.attacks++; if (process.env.V) wl.push(`${A.time.toFixed(1)} ${f.name} ${act.name}`); }
      lastAct.set(f, act);
    }
    while (li < A.log.length) {
      const e = A.log[li++];
      if (e.type === 'wound') {
        const src = e.source ?? 'weapon', S = T.src[src];
        S.n++; S.E += e.energy;
        const real = (e.effects || []).some((x) => REAL.includes(x.effect)) || e.severed;
        if (real) S.real++;
        if (e.cls === 'bad') S.serious++;
        if (real && src === 'weapon' && firstReal == null) firstReal = A.time;
        if (process.env.V) wl.push(`${A.time.toFixed(1)} [${src}] ${e.text} (${e.energy.toFixed(0)} J)`);
      }
      if (e.type === 'impact') {
        const act = e.attacker.brain && e.attacker.brain.action;
        if (e.striker.userData.weapon && act && (act.phase === 'strike' || act.phase === 'follow') && e.speed > 1.5 && act._landed !== true) { act._landed = true; T.landed++; }
      }
      if (e.type === 'fall') T.falls++;
      if (e.type === 'getup') T.getUps++;
      if (process.env.V && ['fall', 'getup'].includes(e.type)) wl.push(`${A.time.toFixed(1)} ${e.text}`);
    }
    if (endT == null && A.fighters.some((f) => f.out)) endT = A.time;
    if (i % 24 === 0) {
      const [a, b] = A.fighters, dt = 0.1;
      if (a.down || b.down) T.time.down += dt;
      else {
        T.time.stand += dt;
        for (const f of A.fighters) {
          const br = f.brain, c = f.ctrl;
          const k = br.clinch ? 'clinch' : br.action ? 'acting' : c.closing ? 'closing' : 'waiting';
          T.time[k] += dt / 2;
          if (k === 'closing') {
            const p = vflat(f.body.parts.pelvis.pos), q = vflat(f.opponent.body.parts.pelvis.pos), pp = prev.get(f);
            if (pp) T.closeV.push(vdot(vsub(p, pp), vnorm(vsub(q, p))) / dt);
          }
          prev.set(f, vflat(f.body.parts.pelvis.pos));
        }
      }
    }
  }
  for (const f of A.fighters) { T.steps += f.ctrl.stepCount; }
  T.secs += endT ?? secs;
  if (endT != null) { T.ended++; T.endT.push(endT); }
  T.firstReal.push(firstReal ?? secs);
  if (process.env.V) { console.log(`--- seed ${seed} end ${endT ?? '-'}`); for (const l of wl) console.log(l); }
}
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[s.length >> 1].toFixed(2); };
const r = { duels: T.duels, ended: T.ended, end_med: med(T.endT), firstReal_med: med(T.firstReal), attacks: T.attacks, landed: T.landed,
  attPerMin: +(T.attacks / (T.secs * 2 / 60)).toFixed(1), landPerMin: +(T.landed / (T.secs * 2 / 60)).toFixed(1), falls: T.falls, getUps: T.getUps,
  src: T.src, timePct: Object.fromEntries(Object.entries(T.time).map(([k, v]) => [k, k === 'stand' || k === 'down' ? +v.toFixed(0) : Math.round(100 * v / Math.max(1e-9, T.time.stand))])),
  closeV_med: med(T.closeV) };
if (process.env.JSONOUT) console.log(JSON.stringify({ ...r, _endT: T.endT, _firstReal: T.firstReal, _closeV: T.closeV, _time: T.time, _secs: T.secs }));
else console.log(JSON.stringify(r));
