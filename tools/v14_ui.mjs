// v0.14 player takeover in headless Chromium: takes a fighter over, plays him with the keyboard and mouse (follow
// camera, then third person with a lock), then with the touch pad on a phone. Screenshots + page errors.
// Usage: node tools/v14_ui.mjs <outdir> [query=scenario=8v8x&seed=3]
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium, devices } = require('playwright');
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const [out = '/tmp/v14', query = 'scenario=8v8x&seed=3'] = process.argv.slice(2);
execSync(`mkdir -p ${out}`);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const errors = [];
const url = pathToFileURL(resolve('index.html')).href + '?' + query;
const state = (page) => page.evaluate(() => { const p = window.__play, f = p.f; return f ? { name: f.name, stats: f.player && f.player.stats, lock: f.player && f.player.input.lock ? f.player.input.lock.name : null, t: window.__arena.time.toFixed(1), cam: p.set.cam, down: f.down, out: f.out } : null; });
{
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url + '&play=0&pcam=follow&scheme=pc');
  await page.waitForTimeout(1500);
  const box = await page.locator('#view').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy - 100);
  await page.keyboard.down('KeyW'); await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/1_follow_walk.png` });
  for (let i = 0; i < 6; i++) { // blows: click (stab), drags up / side / down
    await page.mouse.move(cx, cy - 60); await page.mouse.down();
    if (i % 4 === 1) await page.mouse.move(cx, cy - 120, { steps: 3 }); if (i % 4 === 2) await page.mouse.move(cx + 60, cy - 60, { steps: 3 }); if (i % 4 === 3) await page.mouse.move(cx, cy, { steps: 3 });
    await page.mouse.up(); await page.waitForTimeout(700);
  }
  await page.keyboard.up('KeyW');
  await page.mouse.down({ button: 'right' }); await page.waitForTimeout(800); await page.mouse.up({ button: 'right' });
  await page.keyboard.press('Space'); await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/2_follow_fight.png` });
  console.log('follow:', JSON.stringify(await state(page)));
  await page.keyboard.press('KeyC'); await page.keyboard.press('KeyZ'); await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/3_tps_lock.png` });
  console.log('tps lock:', JSON.stringify(await state(page)));
  await page.keyboard.down('KeyA'); await page.waitForTimeout(1500); await page.keyboard.up('KeyA');
  await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/4_tps_strafe.png` });
  await page.keyboard.press('KeyZ'); await page.waitForTimeout(300);
  await page.keyboard.down('KeyW'); await page.waitForTimeout(1200); await page.keyboard.up('KeyW');
  await page.screenshot({ path: `${out}/5_tps_free.png` });
  console.log('tps:', JSON.stringify(await state(page)));
  await page.evaluate(() => document.exitPointerLock()); await page.waitForTimeout(200);
  await page.click('#hRel'); await page.waitForTimeout(500);
  console.log('released:', JSON.stringify(await state(page)), await page.evaluate(() => window.__arena.fighters[0].brain.constructor.name));
  // the play menu
  await page.click('#playBtn'); await page.waitForTimeout(300); await page.screenshot({ path: `${out}/6_menu.png` });
  await page.selectOption('#pCam', 'tps'); await page.click('#pWho'); await page.waitForTimeout(1000);
  console.log('menu take:', JSON.stringify(await state(page)));
  await page.close();
}
{
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('mobile: ' + e.message));
  await page.goto(url + '&play=2&pcam=follow&scheme=mobile');
  await page.waitForTimeout(1200);
  const st = await page.locator('#stick').boundingBox(), sb = await page.locator('#bStrike').boundingBox();
  // the stick pushed up (towards the foe), then strikes: a tap and a swipe
  const sx = st.x + st.width / 2, sy = st.y + st.height / 2;
  await page.evaluate(([x, y]) => { const el = document.getElementById('stick'); el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, clientX: x, clientY: y, bubbles: true })); el.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: x, clientY: y - 50, bubbles: true })); }, [sx, sy]);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${out}/7_mobile.png` });
  for (let i = 0; i < 4; i++) {
    await page.evaluate(([x, y, i]) => { const el = document.getElementById('bStrike'); el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, clientX: x, clientY: y, bubbles: true })); if (i % 2) el.dispatchEvent(new PointerEvent('pointermove', { pointerId: 9, clientX: x, clientY: y - 40, bubbles: true })); el.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, clientX: x, clientY: y, bubbles: true })); }, [sb.x + 40, sb.y + 40, i]);
    await page.waitForTimeout(700);
  }
  await page.evaluate(() => document.getElementById('bLock').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/8_mobile_fight.png` });
  console.log('mobile:', JSON.stringify(await state(page)));
  await page.evaluate(() => document.getElementById('hCam').click()); await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/9_mobile_tps.png` });
  await ctx.close();
}
console.log(errors.length ? 'ERRORS: ' + errors.join(' | ') : 'no page errors');
await browser.close();
