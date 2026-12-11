// Visual check: renders a contact sheet of chosen moments with headless Chrome.
// Usage: node tools/snap.mjs <out.png> "scenario=walk&seed=1&cam=side&sheet=1.0,1.2,1.4"
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
// playwright is installed globally in the test environment (not a project dependency)
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const [out, query] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1300, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(pathToFileURL(resolve('index.html')).href + '?' + query, { timeout: 180000 });
await page.waitForFunction(() => window.SHEET_DONE === true, null, { timeout: 120000 }).catch(() => errors.push('sheet timeout'));
await page.locator('#view').screenshot({ path: out });
await browser.close();
console.log(errors.length ? 'ERRORS: ' + errors.join(' | ') : `saved ${out}`);
