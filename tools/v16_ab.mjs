// v0.16 A/B timing: the container's CPU is shared and wall times drift +-20% between runs, so a candidate is timed
// against the baseline worktree in alternating rounds. Reports each side's fastest and median run and the ratio
// The gain is the median over rounds of (1 - candidate / baseline) for back-to-back runs, which share the machine's
// momentary speed.
// Usage: node tools/v16_ab.mjs [scenarios=5v5,8v8x,25v25] [rounds=4] [secs=4] [baseDir=/tmp/base15]
import { execFileSync } from 'node:child_process';
const [scns = '5v5,8v8x,25v25', rounds = '4', secs = '4', baseDir = '/tmp/base15'] = process.argv.slice(2);
const run = (dir, s) => JSON.parse(execFileSync('node', ['tools/v16_bench.mjs', 'ab-tmp', secs, '1', s], { cwd: dir, encoding: 'utf8' }).split(/\s+/).slice(1).join(' ').trim());
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const res = {};
for (const s of scns.split(',')) {
  const A = [], B = [], Rt = []; let same = true;
  for (let r = 0; r < +rounds; r++) {
    const a = run(baseDir, s), b = run('.', s); A.push(a.ms); B.push(b.ms); Rt.push(1 - b.ms / a.ms); same = same && a.hash === b.hash;
    if (r === 0) res[s] = { allocBase: a.allocMB, alloc: b.allocMB, gcBase: a.gcMs, gc: b.gcMs };
  }
  Object.assign(res[s], { baseMin: Math.min(...A), min: Math.min(...B), baseMed: med(A), med: med(B), gain: +(med(Rt) * 100).toFixed(1), gains: Rt.map((x) => Math.round(x * 100)), identical: same });
  console.log(s.padEnd(12), JSON.stringify(res[s]));
}
