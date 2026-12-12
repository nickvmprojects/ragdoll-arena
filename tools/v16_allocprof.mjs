// v0.16 allocation profile: which functions create the most garbage (sampled, including objects already collected).
// Usage: node tools/v16_allocprof.mjs [scenario=8v8x] [secs=3] [top=30]
import { Session } from 'node:inspector/promises';
import { SCENARIOS6 } from '../src/v6/sim6.js';
const [scn = '8v8x', secs = '3', top = '30'] = process.argv.slice(2);
const A = SCENARIOS6[scn](1);
for (let i = 0; i < 2 / A.dt; i++) A.step();
const s = new Session(); s.connect();
await s.post('HeapProfiler.enable');
await s.post('HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
for (let i = 0; i < +secs / A.dt; i++) A.step();
const { profile } = await s.post('HeapProfiler.stopSampling');
const self = {}; let tot = 0;
const walk = (n) => { const cf = n.callFrame, k = `${cf.functionName || '(anon)'} ${cf.url.split('/').slice(-2).join('/')}:${cf.lineNumber + 1}`; self[k] = (self[k] || 0) + n.selfSize; tot += n.selfSize; for (const c of n.children) walk(c); };
walk(profile.head);
console.log(`sampled ${(tot / 1048576 / +secs).toFixed(0)} MB per sim s`);
for (const [k, v] of Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, +top)) console.log((v / tot * 100).toFixed(1).padStart(5) + '%  ' + k);
