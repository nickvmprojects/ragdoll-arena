// v0.13 sheet: a grid of moments of a page query (sheet mode), e.g.
//   node tools/v13_sheet.mjs out.png "scenario=triWalk&seed=1&focus=0&zoom=9&hcam=side" 1,2,3,4
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const [out, query, times = '1,2,3,4'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1300, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(pathToFileURL(resolve('index.html')).href + '?' + query + '&sheet=' + times);
await page.waitForFunction(() => window.SHEET_DONE, null, { timeout: 300000 });
await page.locator('canvas').first().screenshot({ path: out });
await browser.close();
console.log(errors.length ? 'ERRORS: ' + errors.join(' | ') : `saved ${out}`);
