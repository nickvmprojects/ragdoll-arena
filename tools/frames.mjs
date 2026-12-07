// Headless pictures (no browser physics, so they match the Node benches exactly): runs a duel in Node
// and draws chosen moments as stick figures (capsules) from the side and from above, then screenshots.
// Usage: node tools/frames.mjs out.png seed t1,t2,...   env REL=1 (times relative to the first fall),
//        CALM=1 (opponent passive after the fall), FOCUS=fallen|0|1, GETUP/TUNE/BRAIN overrides
import { Arena } from '../src/sim.js';
import { GetUp } from '../src/getup.js';
import { Brain } from '../src/combat.js';
import { Controller } from '../src/controller.js';
import { qrot, v3 } from '../src/math.js';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
if (process.env.GETUP) Object.assign(GetUp.K, JSON.parse(process.env.GETUP));
if (process.env.TUNE) Controller.tune = JSON.parse(process.env.TUNE);
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const [out, seedS, timesS] = process.argv.slice(2);
const times = timesS.split(',').map(Number);
const A = new Arena(+seedS, { fighters: 2 });
let t0 = 0, who = null;
if (process.env.REL) {
  for (let i = 0; i < 240 * 90 && !who; i++) { A.step(); who = A.fighters.find((f) => f.down) || null; }
  t0 = A.time;
  if (process.env.CALM && who) { const o = who.opponent; o.brain.think = () => {}; o.brain.intent = () => { o.ctrl.goal = null; return null; }; o.brain.action = null; o.brain.plan = null; }
}
const focusF = () => process.env.FOCUS === '0' ? A.fighters[0] : process.env.FOCUS === '1' ? A.fighters[1] : (who || A.fighters[0]);
const frames = [];
for (const t of times) {
  while (A.time < t0 + t) A.step();
  const F = focusF(), pel = F.body.parts.pelvis;
  if (process.env.MID) { // both fighters: centre between them, the line between them across the picture
    const [a, b] = A.fighters.map((f) => f.body.parts.pelvis.pos), dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
    frames.push(null); frames.pop();
    var mid = { c: [(a.x + b.x) / 2, (a.z + b.z) / 2], h: v3(dx / L, 0, dz / L) };
  }
  const h = mid ? mid.h : F.ctrl.getUp?.heading || (() => { const z = qrot(pel.q, v3(0, 0, 1)); const L = Math.hypot(z.x, z.z) || 1; return v3(z.x / L, 0, z.z / L); })();
  const segs = [];
  for (const f of A.fighters) {
    for (const b of Object.values(f.body.parts)) segs.push({ b, col: f.color });
    if (f.weapon) for (const b of f.weapon.bodies) segs.push({ b, col: b.userData.color });
  }
  const shapes = segs.map(({ b, col }) => {
    const s = b.shape;
    if (s.type === 'capsule') { const a = qrot(b.q, s.axis); return { p: [b.pos.x - a.x * s.hl, b.pos.y - a.y * s.hl, b.pos.z - a.z * s.hl], q: [b.pos.x + a.x * s.hl, b.pos.y + a.y * s.hl, b.pos.z + a.z * s.hl], r: s.r, col }; }
    return { p: [b.pos.x, b.pos.y, b.pos.z], q: [b.pos.x, b.pos.y, b.pos.z], r: 0.06, col };
  });
  const g = F.ctrl.getUp;
  frames.push({ t, shapes, c: mid ? mid.c : [pel.pos.x, pel.pos.z], h: [h.x, h.z], label: `t=${t.toFixed(2)} ${F.name} ${F.down ? g.stage : 'standing'}${process.env.MID ? ' ' + A.fighters.map((f) => f.name + ':' + (f.brain.action ? f.brain.action.name + '/' + f.brain.action.phase : f.brain.plan ? 'plan ' + f.brain.plan.name + (f.brain.inRange ? ' inRange' : '') : '-')).join(' ') : ''}` });
}
const W = +(process.env.FW || 300), H = 220, S = +(process.env.FS || 120); // px per metre
let html = '<html><body style="margin:0;background:#222;color:#ddd;font:12px sans-serif"><div id=v style="display:flex;flex-wrap:wrap;width:' + (2 * W + 10) * 3 + 'px">';
for (const fr of frames) {
  const [hx, hz] = fr.h, lx = -hz, lz = hx; // side axis: heading to the right; top: heading up
  const side = (p) => [W / 2 + S * ((p[0] - fr.c[0]) * hx + (p[2] - fr.c[1]) * hz), H - 15 - S * p[1]];
  const top = (p) => [W / 2 + S * ((p[0] - fr.c[0]) * lx + (p[2] - fr.c[1]) * lz), H / 2 - S * ((p[0] - fr.c[0]) * hx + (p[2] - fr.c[1]) * hz)];
  const draw = (proj, ground) => {
    let s = `<svg width=${W} height=${H} style="background:#333">`;
    if (ground) s += `<line x1=0 y1=${H - 15} x2=${W} y2=${H - 15} stroke=#777 />`;
    const sh = [...fr.shapes].sort((a, b) => ground ? 0 : (a.p[1] + a.q[1]) - (b.p[1] + b.q[1]));
    for (const c of sh) { const a = proj(c.p), b = proj(c.q); s += `<line x1=${a[0].toFixed(1)} y1=${a[1].toFixed(1)} x2=${b[0].toFixed(1)} y2=${b[1].toFixed(1)} stroke="${c.col}" stroke-width=${(2 * c.r * S).toFixed(1)} stroke-linecap=round opacity=0.85 />`; }
    return s + '</svg>';
  };
  html += `<div style="margin:2px"><div>${fr.label} (side | top, heading → / ↑)</div>${draw(side, true)}${draw(top, false)}</div>`;
}
html += '</div></body></html>';
writeFileSync('/tmp/frames.html', html);
const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: (2 * W + 10) * 3, height: 400 } });
await page.goto('file:///tmp/frames.html');
await page.locator('#v').screenshot({ path: out });
await browser.close();
console.log('saved', out);
