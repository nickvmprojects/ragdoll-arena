// v0.11 live screenshot: plays a page query in headless Chromium for SECS, zooms in Z times, saves the canvas.
// Usage: node tools/v11_shot.mjs out.png "scenario=ruins&seed=2" [secs=10] [zoomClicks=2]
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const [out, query, secs = '10', zc = '2'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: +(process.env.DSF || 1) });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(pathToFileURL(resolve('index.html')).href + '?' + query);
for (let i = 0; i < +zc; i++) await page.click('#zoomIn');
await page.waitForTimeout(+secs * 1000);
await page.locator('#view').screenshot({ path: out });
const log = await page.evaluate(() => document.getElementById('log').innerText.split('\n').slice(-12).join('\n'));
console.log(log);
await browser.close();
console.log(errors.length ? 'ERRORS: ' + errors.join(' | ') : `saved ${out}`);
