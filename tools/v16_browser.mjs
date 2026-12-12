// v0.16 browser bench: opens the built page (index.html) in Chromium on each scenario and measures what the player
// sees for `reals` seconds of real time: frames per second, frame time p50/p95/p99, janky frames (> 33 ms), sim speed
// vs real time (1.0 = no slow motion), ms per frame spent in the sim and in drawing, JS heap (average, and the
// sawtooth between GCs = garbage churn), and page errors. Saves perf/br-<label>.json.
// Note: container Chromium renders in software on shared CPU; compare runs with each other, not with a real PC.
// Usage: node tools/v16_browser.mjs [label] [reals=12] [scenarios=duel,5v5,8v8x,8v8x-rugged,12v12,25v25] [file=index.html] [extra query, e.g. worker=0]
// v0.17 also: `even` = how evenly the shown sim time advances frame to frame (coefficient of variation of the per-frame
// shown speed, sim s per real s; 0 = perfectly even motion), `lagMs` = how far the shown fight is behind the newest worker snapshot (sim ms)
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');

const [label = 'run', reals = '12', scns = 'duel,5v5,8v8x,8v8x-rugged,12v12,25v25', file = 'index.html', extra = ''] = process.argv.slice(2);
const Q = {
  duel: 'scenario=duel', '5v5': 'scenario=5v5', '8v8x': 'scenario=8v8x&land=flat', '8v8x-rugged': 'scenario=8v8x&land=rugged',
  '12v12': 'scenario=custom&sides=12:mixedX,12:mixed&land=flat', '25v25': 'scenario=custom&sides=25:mixedX,25:mixed&land=flat',
};
const browser = await chromium.launch({ args: ['--no-sandbox', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const out = {};
for (const s of scns.split(',')) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL(resolve(file)).href + '?' + Q[s] + '&seed=1' + (extra ? '&' + extra : ''));
  await page.waitForFunction(() => window.__arena && window.__arena.time > 1, null, { timeout: 60000 });
  await page.evaluate(() => {
    const M = (window.__M = { frames: [], sim: [], draw: [], heap: [], st: [], lag: [], simT0: window.__arena.time, t0: performance.now(), simMs: 0, drawMs: 0 });
    // wrap the sim step (instance method of the current arena) and the renderer's draw
    const A = window.__arena, step = A.step.bind(A); A.step = () => { const t = performance.now(); step(); M.simMs += performance.now() - t; };
    const R = window.__renderer, draw = R.draw.bind(R); R.draw = (a) => { const t = performance.now(); draw(a); M.drawMs += performance.now() - t; };
    if (window.__perfHook) window.__perfHook(M); // v0.16 worker build reports its own sim time
    let last = performance.now();
    const tick = (now) => {
      M.frames.push(now - last); last = now; M.sim.push(M.simMs); M.draw.push(M.drawMs); M.simMs = 0; M.drawMs = 0;
      if (performance.memory) M.heap.push(performance.memory.usedJSHeapSize);
      M.st.push([window.__arena.time, now]); const W = window.__W; if (W && W.on && W.mirror) M.lag.push((W.mirror.newest - window.__arena.time) * 1000);
      if (!M.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.waitForTimeout(+reals * 1000);
  const r = await page.evaluate(() => {
    const M = window.__M; M.stop = true;
    const f = M.frames.slice(5), n = f.length, s = [...f].sort((a, b) => a - b), pc = (p) => s[Math.min(n - 1, Math.floor(p * n))];
    const avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
    const real = (performance.now() - M.t0) / 1000, h = M.heap.map((x) => x / 1048576);
    return {
      fps: +(n / (f.reduce((a, b) => a + b, 0) / 1000)).toFixed(1), p50: +pc(0.5).toFixed(1), p95: +pc(0.95).toFixed(1), p99: +pc(0.99).toFixed(1),
      jank: +(f.filter((x) => x > 33.4).length / n * 100).toFixed(1), simX: +((window.__arena.time - M.simT0) / real).toFixed(2),
      simMsF: +avg(M.sim.slice(5)).toFixed(1), drawMsF: +avg(M.draw.slice(5)).toFixed(1),
      heapMB: +avg(h).toFixed(1), sawMB: h.length ? +(Math.max(...h) - Math.min(...h)).toFixed(1) : null,
      fighters: window.__arena.fighters.length,
      even: (() => { const d = []; for (let i = 6; i < M.st.length; i++) { const dr = M.st[i][1] - M.st[i - 1][1]; if (dr > 0) d.push((M.st[i][0] - M.st[i - 1][0]) / dr * 1000); } const m = avg(d); return m > 0 ? +(Math.sqrt(avg(d.map((x) => (x - m) ** 2))) / m).toFixed(3) : null; })(),
      lagMs: M.lag.length ? +avg(M.lag).toFixed(1) : null, worker: !!(window.__W && window.__W.on),
    };
  });
  r.errors = errors.length; out[s] = r;
  console.log(s.padEnd(12), JSON.stringify(r), errors.length ? 'ERR ' + errors[0] : '');
  await page.close();
}
await browser.close();
mkdirSync('perf', { recursive: true });
writeFileSync(`perf/br-${label}.json`, JSON.stringify({ label, reals: +reals, rows: out }, null, 1));
