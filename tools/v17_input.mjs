// v0.17 input lag (sim worker): takes over a fighter (?play=0, PC controls), presses a strike key every 0.4 s and
// measures, per press, the real ms from the frame that sends it to the first frame that shows the sim at (or past) the
// step that took it. On the page-thread build (worker=0) a press is taken by the same frame's steps: 0 ms by definition,
// so this is the extra lag the worker adds. Also counts how many presses reached the worker's fighter (stats.blows).
// Usage: node tools/v17_input.mjs [scenario query] [presses=20] [extra query]
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
const [q = 'scenario=8v8x&land=flat&seed=1', n = '20', extra = ''] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(pathToFileURL(resolve('index.html')).href + '?' + q + '&play=0&scheme=pc&pcam=follow' + (extra ? '&' + extra : ''));
await p.waitForFunction(() => window.__arena && window.__arena.time > 1.5, null, { timeout: 60000 });
const keys = ['KeyI', 'KeyJ', 'KeyL', 'KeyK'];
for (let i = 0; i < +n; i++) { await p.keyboard.press(['Digit1', 'Digit2', 'Digit3', 'Digit4'][i % 4]); await p.waitForTimeout(400); }
const r = await p.evaluate(() => { const W = window.__W, L = W && W.lat ? [...W.lat].sort((a, b) => a - b) : []; return { worker: !!(W && W.on), presses: L.length, p50: L[L.length >> 1], p90: L[Math.floor(L.length * 0.9)], max: L[L.length - 1], lagk: W && W.lagK, stats: W && W.on ? W.pstats : window.__play.f && window.__play.f.player && window.__play.f.player.stats }; });
console.log(JSON.stringify(r), errs.length ? 'ERR ' + errs[0] : '');
await b.close();
