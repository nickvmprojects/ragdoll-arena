// v0.14 the camera never changes a fight: the same seed, the same scripted player input, stepped by hand, with the
// follow camera, the third-person camera (locked and free), the arena camera, and no drawing at all -> identical states.
// Usage: node tools/v14_cam.mjs [scenario=8v8x] [seed=4] [secs=12]
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const [scn = '8v8x', seed = '4', secs = '12'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(pathToFileURL(resolve('index.html')).href + `?scenario=${scn}&seed=${seed}`);
await page.waitForTimeout(500);
await page.click('#pause');
const out = {};
for (const mode of ['none', 'arena', 'follow', 'tps', 'noneLock', 'followLock', 'tpsLock']) {
  out[mode] = await page.evaluate(([mode, seed, secs]) => {
    const play = window.__play, R = window.__renderer;
    window.__start(+seed); const A = window.__arena;
    play.set.cam = mode.startsWith('tps') ? 'tps' : 'follow'; play.take(A.fighters[0]);
    const f = A.fighters[0], I = f.player.input; let li = 0;
    for (let i = 0; i < secs * 240; i++) {
      if (i % 12 === 0) { // scripted input: a function of the sim only
        const o = f.player.target || A.foesOf(f)[0];
        if (o && !f.down) { const dx = o.body.parts.pelvis.pos.x - f.body.parts.pelvis.pos.x, dz = o.body.parts.pelvis.pos.z - f.body.parts.pelvis.pos.z, d = Math.hypot(dx, dz); I.face = Math.atan2(dx, dz); const k = d > 1 ? 1 : 0; I.mx = dx / d * k; I.mz = dz / d * k; if (i % 240 === 0 && d < 1.6) I.q.push({ kind: 'strike', line: ['high', 'side', 'low', 'thrust'][(i / 240) % 4], t: A.time }); I.block = !!f.player.threat(0.14); }
        if (mode.endsWith('Lock') && !I.lock) I.lock = A.foesOf(f).filter((o) => !o.out).sort((a, b) => a.name.localeCompare(b.name))[0] || null; // (the same lock in every camera)
      }
      A.step();
      if (!mode.startsWith('none') && i % 8 === 0) {
        while (li < A.log.length) play.event(A.log[li++]);
        if (mode === 'arena') R.follow(A, 1 / 30); else play.camera(1 / 30);
        R.zoom = 0.5 + (i % 97) / 60; R.draw(A); play.syncHud(true);
      }
    }
    const r = (x) => Math.round(x * 1e6);
    const h = A.fighters.map((x) => [r(x.body.parts.pelvis.pos.x), r(x.body.parts.pelvis.pos.z), x.out ? 1 : 0, x.kills ?? 0].join(',')).join(';');
    let hash = 0; for (const c of h + A.log.length) hash = (hash * 31 + c.charCodeAt(0)) | 0;
    return { hash, log: A.log.length, blows: f.player.stats.blows, t: A.time.toFixed(2) };
  }, [mode, seed, +secs]);
  console.log(mode.padEnd(8), JSON.stringify(out[mode]));
}
const groups = [['none', 'arena', 'follow', 'tps'], ['noneLock', 'followLock', 'tpsLock']];
const ok = groups.every((g) => new Set(g.map((m) => out[m].hash)).size === 1);
console.log(ok ? 'SAME: with the same input, every camera gives the identical fight (free and locked)' : 'DIFFERENT: the camera changed the fight!');
console.log(errors.length ? 'ERRORS: ' + errors.join(' | ') : 'no page errors');
await browser.close();
