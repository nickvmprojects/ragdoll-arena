// v0.10 browser speed: opens the page on a scenario, reads the sim's speed vs real time (window.__simX) every 5 s of
// real time. Usage: node tools/v10_speed.mjs [query=scenario=50v50&seed=1] [reals=40]
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const [query = 'scenario=50v50&seed=1', reals = '40'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(pathToFileURL(resolve('index.html')).href + '?' + query);
const row = [];
for (let s = 5; s <= +reals; s += 5) {
  await page.waitForTimeout(5000);
  row.push(await page.evaluate(() => { const A = window.__arena; return `${A.time.toFixed(1)}s x${(window.__simX ?? 0).toFixed(2)} calm ${A.fighters.filter((f) => f.puppet.calm).length} up ${A.fighters.filter((f) => !f.out).length}`; }));
}
console.log(query, '\n ' + row.join('\n '), errors.length ? '\nERRORS ' + errors.join(' | ') : '');
await browser.close();
