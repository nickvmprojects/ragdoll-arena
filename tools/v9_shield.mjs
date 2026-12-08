// v0.9a shield probe: duels of kit A (Urist) vs kit B (Domas); per fighter: blows thrown at him, landed on his body,
// taken on his shield (actively blocked / passively), parried; real wounds taken; stability drained by blocks; falls;
// mean stamina, walking speed and turning speed; first real wound; shield breaks; bashes (tried, landed, knock-downs);
// answers after a block; wins and end times. One JSON line per duel (aggregate with tools/v9_agg.mjs).
// Usage: node tools/v9_shield.mjs KITA KITB SEED0 N SECS     e.g. sword+round mace 1 8 30
import { Arena6 } from '../src/v6/sim6.js';
import { vlen, vflat } from '../src/math.js';
const [ka, kb] = [process.argv[2] || 'sword+round', process.argv[3] || 'mace'], S0 = +(process.argv[4] || 1), N = +(process.argv[5] || 4), SECS = +(process.argv[6] || 30);
const REAL = ['tear', 'cut', 'fracture', 'cutbone', 'tearOrgan', 'through', 'sever'];
for (let seed = S0; seed < S0 + N; seed++) {
  const A = new Arena6(seed, { fighters: 2, kits: [ka, kb] }); let li = 0;
  const st = A.fighters.map((f, i) => ({ kit: i ? kb : ka, thrownAt: 0, landedOn: 0, blockAct: 0, blockPas: 0, parried: 0, real: 0, realBy: {}, falls: 0, stamSum: 0, vSum: 0, yawSum: 0, n: 0, firstReal: null, broke: 0, bashTry: 0, bashLand: 0, bashDown: 0, answers: 0, win: 0, out: 0, blockE: 0 }));
  const idx = new Map(A.fighters.map((f, i) => [f, i])), seen = new Map(), landed = new Set();
  let end = null, lastYaw = A.fighters.map((f) => f.puppet.root.yaw);
  for (let i = 0; i < SECS * 240 && end == null; i++) {
    A.step();
    A.fighters.forEach((f, k) => {
      const m = f.puppet.move, o = 1 - k;
      if (m && seen.get(f) !== m.id) { seen.set(f, m.id); if (!m.parry && m.name !== 'knocked') st[o].thrownAt++; }
      if (i % 24 === 0 && !f.down && !f.out) {
        const s = st[k]; s.n++; s.stamSum += f.puppet.stamina; if (f.weapon && f.weapon.def.two) s.two = (s.two ?? 0) + (f.weapon.grip2 ? 1 : 0); s.vSum += vlen(vflat(f.puppet.root.v));
        let dy = Math.abs(f.puppet.root.yaw - lastYaw[k]); if (dy > Math.PI) dy = 2 * Math.PI - dy; s.yawSum += dy / (24 * A.dt); lastYaw[k] = f.puppet.root.yaw;
      }
    });
    while (li < A.log.length) {
      const e = A.log[li++];
      if (e.type === 'impact' && e.striker.userData.weapon && e.phase === 'active' && e.speed > 1.5 && e.moveId && !landed.has(e.moveId)) { landed.add(e.moveId); st[idx.get(e.victim)].landedOn++; }
      if (e.type === 'block') { const k = A.fighters.findIndex((f) => f.name === e.who); if (e.active) st[k].blockAct++; else st[k].blockPas++; st[k].blockE += e.E; }
      if (e.type === 'parry' && e.parried) { const k = A.fighters.findIndex((f) => f.name === e.who); st[k].parried++; }
      if (e.type === 'wound' && e.source === 'weapon') { const real = (e.effects || []).some((x) => REAL.includes(x.effect)) || e.severed; if (real) { const s = st[idx.get(e.victim)]; s.real++; const p = e.part.replace(/[LR]$/, ''); s.realBy[p] = (s.realBy[p] ?? 0) + 1; if (s.firstReal == null) s.firstReal = +A.time.toFixed(1); } }
      if (e.type === 'fall') st[A.fighters.findIndex((f) => f.name === e.who)].falls++;
      if (e.type === 'shieldDrop' && e.why === 'broken') st[A.fighters.findIndex((f) => f.name === e.who)].broke++;
      if (e.type === "bashHit") { const s = st[idx.get(e.attacker)]; s.bashLand++; if (e.tier === "down") s.bashDown++; else if (e.tier === "stagger") s.bashStag = (s.bashStag ?? 0) + 1; }
      if (e.type === "wound" && e.source === "through") { const s = st[idx.get(e.victim)]; s.through = (s.through ?? 0) + 1; if (e.effects.some((x) => x.effect === "fracture")) s.throughBreak = (s.throughBreak ?? 0) + 1; }
    }
    if (A.fighters.some((f) => f.out)) end = A.time;
  }
  A.fighters.forEach((f, k) => { const s = st[k]; s.bashTry = f.puppet.bashes ?? 0; s.answers = f.brain.ripBy?.block ?? 0; s.out = f.out ? 1 : 0; s.win = end != null && !f.out ? 1 : 0; s.blockDrain = +(f.puppet.drains.block ?? 0).toFixed(2); s.tries = f.puppet.blocks ?? 0; s.feints = f.brain.feints ?? 0; s.attacks = f.brain.attacks ?? 0; s.secs = A.time; });
  console.log(JSON.stringify({ seed, end: end && +end.toFixed(1), st }));
}
