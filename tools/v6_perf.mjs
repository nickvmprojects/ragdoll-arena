// v0.8 performance: ms of CPU per simulated second for n-vs-n fights (real time needs < 1000, and the renderer and
// browser need room: aim for < 600). Usage: node tools/v6_perf.mjs [secs=5] [sizes=1,2,3,5]
import { Arena6 } from '../src/v6/sim6.js';
const secs = +(process.argv[2] || 5), sizes = (process.argv[3] || '1,2,3,5').split(',').map(Number);
for (const n of sizes) {
  const A = n === 1 ? new Arena6(1, { fighters: 2 }) : new Arena6(1, { teams: [n, n], gap: n >= 5 ? 6 : 4.5 });
  for (let i = 0; i < 240; i++) A.step(); // warm up
  const prof = { world: 0, brain: 0, puppet: 0, rest: 0 };
  const t0 = performance.now();
  for (let i = 0; i < secs * 240; i++) A.step();
  const ms = (performance.now() - t0) / secs;
  console.log(JSON.stringify({ fighters: A.fighters.length, bodies: A.world.bodies.length, msPerSimS: Math.round(ms), realtimeX: +(1000 / ms).toFixed(2) }));
}
