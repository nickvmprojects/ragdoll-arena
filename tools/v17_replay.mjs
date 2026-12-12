// v0.17 replay check: the sim worker in the page runs the fight bit-identically to a headless run of the same battle.
// Opens each scenario, lets the worker run a few seconds, pauses it, asks for its frame count and state hash, then
// opens the same battle on the page thread (worker=0), pauses it at once and steps it to that frame by hand. (Compared in
// the same browser: Chromium's V8 and Node's V8 round some Math functions differently, so a browser run never matched a
// Node run bit for bit, with or without the worker.)
// Usage: node tools/v17_replay.mjs [secs=5]
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
const [secs = '5'] = process.argv.slice(2);
const CASES = [
  ['scenario=duel&seed=7', { scenario: 'duel', seed: 7, land: 'flat' }],
  ['scenario=8v8x&land=rugged&seed=3', { scenario: '8v8x', seed: 3, land: 'rugged' }],
  ['scenario=bestiary&seed=2', { scenario: 'bestiary', seed: 2, land: 'flat' }],
  ['scenario=custom&sides=12:mixedX,12:mixed&land=flat&seed=4', { scenario: 'custom', seed: 4, land: 'flat', sides: [{ n: 12, kit: 'mixedX', race: 'human', gear: 'none' }, { n: 12, kit: 'mixed', race: 'human', gear: 'none' }], ranks: null, terrain: 'open' }],
];
const b = await chromium.launch({ args: ['--no-sandbox'] });
let bad = 0;
for (const [q, spec] of CASES) {
  const p = await b.newPage({ viewport: { width: 1000, height: 700 } });
  await p.goto(pathToFileURL(resolve('index.html')).href + '?' + q);
  await p.waitForFunction((s) => window.__arena && window.__arena.time > s, +secs, { timeout: 120000 });
  await p.click('#pause');
  await p.waitForTimeout(300);
  const w = await p.evaluate(() => new Promise((res) => { window.__W.hash = null; window.__W.worker.postMessage({ cmd: 'hash' }); const t = setInterval(() => { if (window.__W.hash) { clearInterval(t); res(window.__W.hash); } }, 20); }));
  await p.close();
  const p2 = await b.newPage({ viewport: { width: 1000, height: 700 } });
  await p2.goto(pathToFileURL(resolve('index.html')).href + '?' + q + '&worker=0');
  await p2.waitForFunction(() => window.__arena);
  await p2.click('#pause');
  const h = await p2.evaluate((F) => {
    const A = window.__arena; while (A.frame < F) A.step();
    const f = new Float64Array(1), u = new Uint32Array(f.buffer); let h = 0x811c9dc5;
    const mix = (x) => { f[0] = x; h = Math.imul(h ^ u[0], 16777619); h = Math.imul(h ^ u[1], 16777619); };
    for (const b of A.world.bodies) { for (const v of [b.pos, b.vel, b.angVel]) { mix(v.x); mix(v.y); mix(v.z); } const q = b.q; mix(q.x); mix(q.y); mix(q.z); mix(q.w); }
    return (h >>> 0).toString(16) + ':' + A.log.filter((e) => e.t != null || e.cls !== 'sys').length; // (not the page's header lines)
  }, w.frame);
  await p2.close();
  const wl = w.hash.split(':')[0], hl = h.split(':')[0], ok = wl === hl; if (!ok) bad++;
  console.log(q.padEnd(58), `frame ${w.frame}`, ok ? `identical (${w.hash} / ${h})` : `DIFFERS worker ${w.hash} page thread ${h}`);
}
await b.close();
process.exit(bad ? 1 : 0);
