// v0.17 page smoke test with the sim worker: new fight, replay, scenario and land changes, pause, speed, the body and
// kills tabs, take over and release; checks the shown time moves (or holds), the battle on screen is the one picked,
// the worker is still on, and no page errors.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
const b = await chromium.launch({ args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') errs.push(m.text()); });
await p.goto(pathToFileURL(resolve('index.html')).href + '?scenario=5v5&seed=2');
const T = () => p.evaluate(() => window.__arena.time);
const st = () => p.evaluate(() => ({ t: +window.__arena.time.toFixed(2), n: window.__arena.fighters.length, on: window.__W.on, gen: window.__W.gen, log: window.__arena.log.length }));
let ok = true; const check = (c, what) => { console.log(c ? 'ok  ' : 'FAIL', what); ok = ok && c; };
await p.waitForTimeout(2500); let a = await st(); check(a.on && a.t > 1.5 && a.n === 10, `5v5 runs in the worker ${JSON.stringify(a)}`);
await p.click('#pause'); const t1 = await T(); await p.waitForTimeout(800); const t2 = await T(); check(Math.abs(t2 - t1) < 0.03, `pause holds (${t1.toFixed(2)} -> ${t2.toFixed(2)})`);
await p.click('#pause'); await p.waitForTimeout(800); check((await T()) > t2 + 0.5, 'unpause runs');
await p.click('#speed'); const s1 = await T(); await p.waitForTimeout(2000); const s2 = await T(); check(s2 - s1 > 0.3 && s2 - s1 < 0.75, `0.25x speed (${(s2 - s1).toFixed(2)} s in 2 s)`);
await p.click('#speed'); await p.click('#speed'); // back to 1x via 2x
await p.click('#restart'); await p.waitForTimeout(1500); a = await st(); check(a.t > 0.5 && a.t < 2.2 && a.on, `new fight starts over ${JSON.stringify(a)}`);
await p.selectOption('#scn', '8v8x'); await p.waitForTimeout(2000); a = await st(); check(a.n === 16 && a.t > 1 && a.t < 2.6, `scenario change to 8v8x ${JSON.stringify(a)}`);
await p.selectOption('#land', 'rugged'); await p.waitForTimeout(2000); a = await st(); check(a.n === 16 && a.t > 1 && a.on, `land change ${JSON.stringify(a)}`);
await p.click('#tabBody'); await p.waitForTimeout(600); check((await p.evaluate(() => document.getElementById('body').innerHTML.length)) > 1000, 'body tab draws');
await p.click('#tabKills'); await p.waitForTimeout(300); await p.click('#tabLog');
await p.evaluate(() => { const f = window.__arena.fighters[0]; window.__play.take(f); });
await p.keyboard.press('Digit1'); await p.waitForTimeout(1500);
check(await p.evaluate(() => !!(window.__W.pstats)), 'take over reaches the worker');
await p.evaluate(() => window.__play.release()); await p.waitForTimeout(500);
check(await p.evaluate(() => window.__W.pstats == null), 'release reaches the worker');
await p.click('#replay'); await p.waitForTimeout(1200); a = await st(); check(a.t < 1.6 && a.on, `replay ${JSON.stringify(a)}`);
check(errs.length === 0, `no page errors ${errs.slice(0, 3).join(' | ')}`);
await p.screenshot({ path: '/tmp/w/ui.png' });
await b.close();
process.exit(ok ? 0 : 1);
