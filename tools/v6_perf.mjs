// v0.8 performance: ms of CPU per simulated second for n-vs-n fights (real time needs < 1000, and the renderer and
// browser need room: aim for < 600). Usage: node tools/v6_perf.mjs [secs=5] [sizes=1,2,3,5]
import { Arena6 } from '../src/v6/sim6.js';
const secs = +(process.argv[2] || 5), sizes = (process.argv[3] || '1,2,3,5').split(',');
for (const n of sizes) {
  // a size like 10x3 = three sides of 10
  const [m, k] = n.split('x').map(Number), K = k || 2;
  const A = m === 1 && K === 2 ? new Arena6(1, { fighters: 2 }) : new Arena6(1, { teams: Array(K).fill(m), gap: K > 2 ? 8 : m >= 5 ? 6 : 4.5, dt: process.env.DT ? 1 / +process.env.DT : undefined, iters: +process.env.ITERS || undefined });
  const warm = +(process.env.WARM || 1);
  for (let i = 0; i < (warm - 1) / A.dt; i++) A.step();
  for (let i = 0; i < 1 / A.dt; i++) A.step(); // warm up
  const prof = { world: 0, brain: 0, puppet: 0, rest: 0 };
  const t0 = performance.now();
  for (let i = 0; i < secs / A.dt; i++) A.step();
  const ms = (performance.now() - t0) / secs;
  console.log(JSON.stringify({ fighters: A.fighters.length, bodies: A.world.bodies.length, msPerSimS: Math.round(ms), t: +A.time.toFixed(1), out: A.fighters.filter((f) => f.out).length, frozen: A.fighters.filter((f) => f.frozen).length, realtimeX: +(1000 / ms).toFixed(2) }));
}
