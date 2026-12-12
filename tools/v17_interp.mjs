// v0.17 how far the drawn pose strays from the true one: the page draws between two snapshots (lerp position, nlerp
// rotation). Snapshots every K sim steps; at each step in between, every body's drawn position is compared with where
// the sim really had it (mm), and its drawn rotation (degrees). Mean, p99 and worst, per scenario.
// Usage: node tools/v17_interp.mjs [K=3] [secs=12]
import { buildArena, MirrorSrc, Mirror } from '../src/v6/mirror.js';
const [K = '3', secs = '12'] = process.argv.slice(2);
for (const spec of [{ scenario: 'duel', seed: 3 }, { scenario: '8v8x', seed: 1 }, { scenario: 'bestiary', seed: 1 }]) {
  const A = buildArena(spec), S = buildArena(spec), src = new MirrorSrc(A), M = new Mirror(S);
  const err = [], ang = [];
  M.push(structuredClone(src.snap(false)));
  while (A.time < +secs) {
    const truth = [];
    for (let k = 0; k < +K; k++) { A.step(); truth.push({ t: A.time, P: A.world.bodies.map((b) => [b.pos.x, b.pos.y, b.pos.z, b.q.x, b.q.y, b.q.z, b.q.w]) }); }
    M.push(structuredClone(src.snap(false)));
    if (A.time < 2) continue;
    for (const tr of truth.slice(0, -1)) {
      M.show(tr.t);
      S.world.bodies.forEach((b, i) => {
        const p = tr.P[i]; err.push(Math.hypot(b.pos.x - p[0], b.pos.y - p[1], b.pos.z - p[2]) * 1000);
        const d = Math.abs(b.q.x * p[3] + b.q.y * p[4] + b.q.z * p[5] + b.q.w * p[6]); ang.push(2 * Math.acos(Math.min(1, d)) * 180 / Math.PI);
      });
    }
  }
  const st = (a) => { a.sort((x, y) => x - y); return `mean ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2)} p99 ${a[Math.floor(a.length * 0.99)].toFixed(2)} max ${a[a.length - 1].toFixed(1)}`; };
  console.log(spec.scenario.padEnd(9), `K=${K}`, 'position mm:', st(err), '| rotation deg:', st(ang));
}
