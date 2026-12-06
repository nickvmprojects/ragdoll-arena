// Loads the page in normal real-time mode, lets it run, screenshots, reports console errors.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
const [out, query = '', secs = '6'] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2 }); // phone-sized
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(pathToFileURL(resolve('index.html')).href + '?' + query);
await page.waitForTimeout(+secs * 1000);
const clock = await page.locator('#clock').textContent();
await page.screenshot({ path: out });
await browser.close();
console.log(`sim clock after ${secs}s wall time: ${clock}`, errors.length ? 'ERRORS: ' + errors.join(' | ') : 'no errors');
