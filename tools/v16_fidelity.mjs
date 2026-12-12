// v0.16 experience check: does a speed-up change how battles play? Runs N seeded fights per scenario (one worker
// process per core) and records what a player would notice: how long fights last, how often men fall, stagger, get
// up, block/parry, how many wounds, kills and severed limbs, physics glitches, and how far the fighters move
// (pelvis path length = are they as lively). Saves perf/fid-<label>.json; tools/v16_compare.mjs tests each mean
// against the baseline (difference within ~2 standard errors = same experience).
// Usage: node tools/v16_fidelity.mjs [label] [n=8] [secs=30] [scenarios=5v5,8v8x,8v8x-rugged,bestiary]
import { fork } from 'node:child_process';
import { cpus } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const COUNT = { fall: 'falls', stagger: 'staggers', getup: 'getups', getupFail: 'getupFails', parry: 'parries', wound: 'wounds', injury: 'injuries', kill: 'kills', sever: 'severs', clashJ: 'clashes', blow: 'blows', boltHit: 'boltHits' };

if (process.argv[2] === '--child') {
  const { SCENARIOS6, LAND } = await import('../src/v6/sim6.js');
  const [, , , scn, seed, secs] = process.argv;
  const land = scn.endsWith('-rugged') ? 'rugged' : 'flat';
  LAND.kind = land;
  const A = SCENARIOS6[scn.replace(/-rugged$/, '')](+seed);
  const R = { scn, seed: +seed, over: 0, tEnd: +secs, move: 0 };
  for (const k of Object.values(COUNT)) R[k] = 0;
  const last = new Map(), wprev = new Map(); let li = 0, shakeN = 0; R.shake = 0;
  while (A.time < +secs && !A.over) {
    A.step();
    while (li < A.log.length) { const k = COUNT[A.log[li++].type]; if (k) R[k]++; }
    // shake: how much the chest's and head's spin changes between screen frames (1/60 s) for men on their feet,
    // averaged (rad/s): visible wobble that the stats above can't see; the same at any physics step rate
    if (A.frame % Math.max(1, Math.round(1 / 60 / A.dt)) === 0) for (const f of A.fighters) {
      if (f.out || f.down || f.mount) { wprev.delete(f); continue; }
      const c = f.body.parts.chest.angVel, h = f.body.parts.head.angVel, q = wprev.get(f);
      if (q) { R.shake += Math.hypot(c.x - q[0], c.y - q[1], c.z - q[2]) + Math.hypot(h.x - q[3], h.y - q[4], h.z - q[5]); shakeN += 2; }
      wprev.set(f, [c.x, c.y, c.z, h.x, h.y, h.z]);
    }
    if (A.frame % Math.max(1, Math.round(0.1 / A.dt)) === 0) for (const f of A.fighters) {
      if (f.out) continue; const p = f.body.parts.pelvis.pos, q = last.get(f);
      if (q) R.move += Math.hypot(p.x - q.x, p.z - q.z); last.set(f, { x: p.x, z: p.z });
    }
  }
  if (A.over) { R.over = 1; R.tEnd = A.time; }
  R.glitches = A.glitches ?? 0; R.down = A.fighters.filter((f) => f.out).length;
  R.move /= A.fighters.length; R.shake = +(R.shake / Math.max(1, shakeN)).toFixed(3);
  process.send(R); process.exit(0);
}

const [label = 'run', n = '8', secs = '30', scns = '5v5,8v8x,8v8x-rugged,bestiary'] = process.argv.slice(2);
const jobs = []; for (const s of scns.split(',')) for (let seed = 1; seed <= +n; seed++) jobs.push([s, seed]);
const res = []; const me = fileURLToPath(import.meta.url);
await new Promise((done) => {
  let next = 0, live = 0;
  const go = () => {
    if (next >= jobs.length && !live) return done();
    while (live < cpus().length && next < jobs.length) {
      const [s, seed] = jobs[next++]; live++;
      const c = fork(me, ['--child', s, seed, secs]);
      c.on('message', (m) => res.push(m)); c.on('exit', () => { live--; go(); });
    }
  };
  go();
});
const out = {};
for (const s of scns.split(',')) {
  const rows = res.filter((r) => r.scn === s), keys = Object.keys(rows[0]).filter((k) => !['scn', 'seed'].includes(k));
  out[s] = { n: rows.length, raw: rows };
  for (const k of keys) {
    const v = rows.map((r) => r[k]), m = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, v.length - 1));
    out[s][k] = { mean: +m.toFixed(3), se: +(sd / Math.sqrt(v.length)).toFixed(3) };
  }
  console.log(s.padEnd(12), Object.entries(out[s]).filter(([k]) => k !== 'raw' && k !== 'n').map(([k, v]) => `${k} ${v.mean}`).join(' | '));
}
mkdirSync('perf', { recursive: true });
writeFileSync(`perf/fid-${label}.json`, JSON.stringify({ label, n: +n, secs: +secs, rows: out }, null, 1));
