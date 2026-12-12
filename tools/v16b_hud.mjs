// v0.16b takeover HUD check: plays fighter 0, walks in and strikes until 3 hits land on the foe; logs the foe outline's
// part / joules / wound word and the part struck on me; screenshots. Usage: node tools/v16b_hud.mjs [scenario=duel] [outdir]
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
const out = process.argv[3] || '/tmp/hud'; execSync('mkdir -p ' + out); const errors = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(pathToFileURL(resolve('index.html')).href + '?scenario=' + (process.argv[2] || 'duel') + '&seed=3&play=0&pcam=follow&scheme=pc'); await page.waitForTimeout(1000);
let shot = 0, meShot = 0;
for (let i = 0; i < 120 && shot < 3; i++) {
  const foe = await page.evaluate(() => { const p = window.__play, f = p.f, o = [...window.__arena.foesOf(f), f.opponent].filter((x) => x && !x.out)[0]; if (!o) return null; const q = (window.__renderer.picks || []).find((x) => x.f === o); const c = document.getElementById('view'), r = c.getBoundingClientRect(); const d = Math.hypot(o.body.parts.pelvis.pos.x - f.body.parts.pelvis.pos.x, o.body.parts.pelvis.pos.z - f.body.parts.pelvis.pos.z); return q && { x: r.left + q.x * r.width / c.width, y: r.top + q.y * r.height / c.height, d }; });
  if (i % 15 === 0) console.log(i, JSON.stringify(foe), await page.evaluate(() => window.__arena.time.toFixed(1)));
  if (!foe) break;
  await page.mouse.move(foe.x, foe.y);
  if (foe.d > 1.3) { await page.keyboard.down('KeyW'); await page.waitForTimeout(200); await page.keyboard.up('KeyW'); }
  else { await page.mouse.down(); if (i % 2) await page.mouse.move(foe.x + 50, foe.y, { steps: 3 }); await page.mouse.up(); await page.waitForTimeout(450); }
  const st = await page.evaluate(() => { const p = window.__play, h = p.foeHit, m = p.meHit, n = performance.now(); return { foe: h && n - h.t < 500 ? { part: h.part, e: Math.round(h.energy), w: h.word } : null, me: m && n - m.t < 500 ? m.part : null }; });
  if (st.foe) { shot++; console.log('foe hit', JSON.stringify(st.foe)); await page.waitForTimeout(120); await page.screenshot({ path: `${out}/5_hit${shot}.png` }); }
  if (st.me && meShot < 1) { meShot++; console.log('me hit', st.me); await page.screenshot({ path: `${out}/6_mehit.png` }); }
}
console.log('errors', errors); await browser.close();
