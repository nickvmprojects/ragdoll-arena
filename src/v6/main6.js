// v0.6 browser entry point (copy of src/main.js on the v0.6 arena): runs the simulation in real time, draws it, shows the log.
// URL options: ?scenario=duel&seed=7&debug=1
// Test mode:   ?scenario=walk&seed=1&sheet=1.0,1.2,1.4&cam=side  -> renders a contact sheet of those times
import { SCENARIOS6 as SCENARIOS, DT6 as DT, Arena6 } from './sim6.js';
import { Renderer } from '../render.js';
import { renderBody } from '../integrity.js';
import { refreshInjury } from '../injury.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('view');
const logEl = document.getElementById('log');
const renderer = new Renderer(canvas);
renderer.showDebug = params.get('debug') === '1';
renderer.showForces = params.get('forces') !== '0'; // force arrows on by default

let scenario = params.get('scenario') || '8v8x'; // v0.8: group fights by default (v0.9a: with shields; v0.9b: every weapon; v0.9c: with crossbows)
let seed = parseInt(params.get('seed') || String(1 + Math.floor(Math.random() * 9999)));
let arena = null, speed = 1, paused = false, acc = 0, lastLogLen = 0;
const perf = { real: 0, sim: 0, t0: 0, x: 1 };

function setCam(name) {
  const c = renderer.cam;
  if (name === 'side') { c.yaw = Math.PI / 2; c.pitch = 0.12; }
  else if (name === 'front') { c.yaw = 0; c.pitch = 0.15; }
  else if (name === 'top') { c.yaw = 0.3; c.pitch = 1.2; }
}

function start(newSeed) {
  seed = newSeed ?? seed;
  // v0.9a: ?scenario=duel&kits=sword+round,mace gives the duellists other kits (see KITS in sim6.js)
  const kits = params.get('kits');
  arena = kits && scenario === 'duel' ? new Arena6(seed, { fighters: 2, kits: kits.replace(/ /g, '+').split(',') }) : SCENARIOS[scenario](seed, ...(params.get('args') || '').split(',').filter(Boolean).map(Number));
  window.__arena = arena; // for automated checks
  // v0.8: force arrows crowd a group fight: off there unless asked for
  renderer.showForces = params.get('forces') === '1' || (params.get('forces') !== '0' && arena.fighters.length <= 2);
  document.getElementById('frc').classList.toggle('off', !renderer.showForces);
  perf.t0 = 0; perf.real = 0; perf.sim = 0;
  lastLogLen = 0; logEl.innerHTML = '';
  document.getElementById('seed').textContent = `seed ${seed}`;
  addLog(`--- ${scenario} — seed ${seed} ---`, 'sys');
  for (const f of arena.fighters) addLog(`${f.name}: ${f.stats.mass} kg, strength ${f.stats.strength}, ${f.weapon ? f.weapon.def.name : 'unarmed'}${f.shield ? ' and ' + f.shield.def.name : ''}`, 'sys');
}
function addLog(text, cls = '') {
  const d = document.createElement('div');
  d.className = 'l ' + cls;
  // fighters' names in their own colours (the force-arrow colours), the rest of the line as before
  const names = arena ? arena.fighters.map((f) => [f.name, f.forceColor || f.color]) : [];
  const re = names.length ? new RegExp(`\\b(${names.map((n) => n[0]).join('|')})('s)?\\b`, 'g') : null;
  let last = 0;
  if (re) for (const m of text.matchAll(re)) {
    if (m.index > last) d.appendChild(document.createTextNode(text.slice(last, m.index)));
    const sp = document.createElement('span'); sp.textContent = m[0]; sp.style.color = names.find((n) => n[0] === m[1])[1]; sp.style.fontWeight = '600';
    d.appendChild(sp); last = m.index + m[0].length;
  }
  if (last < text.length) d.appendChild(document.createTextNode(text.slice(last)));
  logEl.appendChild(d); logEl.scrollTop = logEl.scrollHeight;
}
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = canvas.clientWidth * dpr; canvas.height = canvas.clientHeight * dpr;
}

// visual checks of wounds: break=WHO:PART@T breaks that part's bones at time T (sheet mode only)
let broke = false;
function breakAt() {
  const b = params.get('break'); if (!b || broke) return;
  const [, who, part, t] = b.match(/(\d):(\w+)@([\d.]+)/) || [];
  if (!who || arena.time < +t) return;
  const f = arena.fighters[+who], p = f.health.parts[part];
  for (const l of p.layers) if (l.mat === 'bone') l.state = 'broken';
  refreshInjury(f); f.puppet.onWound(); broke = true;
}
function sheet(times) {
  // render a grid of moments for automated visual checks
  const cols = Math.ceil(Math.sqrt(times.length)), rows = Math.ceil(times.length / cols);
  canvas.style.width = (cols * 320) + 'px'; canvas.style.height = (rows * 240) + 'px';
  canvas.width = cols * 320; canvas.height = rows * 240;
  start(seed);
  let i = 0;
  for (const t of times) {
    while (arena.time < t) { arena.step(); breakAt(); }
    renderer.follow(arena, 10);
    if (params.get('focus')) {
      const fp = arena.fighters[+params.get('focus')].body.parts.pelvis.pos;
      renderer.cam.target = { x: fp.x, y: 0.8, z: fp.z }; renderer.cam.dist = +(params.get('zoom') || 2.6);
    }
    if (params.get('cam')) setCam(params.get('cam'));
    // hside / hfront: camera relative to the focused fighter's heading (get-up checks)
    const fc = params.get('focus') ? arena.fighters[+params.get('focus')] : null;
    const hc = params.get('hcam');
    if (fc && hc) {
      const h = (() => { const q = fc.body.parts.pelvis.q; return { x: 2 * (q.x * q.z + q.w * q.y), z: 1 - 2 * (q.x * q.x + q.y * q.y) }; })();
      const a = Math.atan2(h.x, h.z);
      renderer.cam.yaw = hc === 'side' ? a + Math.PI / 2 : a; renderer.cam.pitch = 0.15;
    }
    renderer.draw(arena, { x: (i % cols) * 320, y: Math.floor(i / cols) * 240, w: 318, h: 238 }, { label: `t=${t.toFixed(2)}s`, debug: renderer.showDebug });
    i++;
  }
  window.SHEET_DONE = true;
}

// camera drag (touch + mouse)
let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; });
window.addEventListener('pointerup', () => { drag = null; });
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  renderer.cam.yaw -= (e.clientX - drag.x) * 0.01;
  renderer.cam.pitch = Math.max(0.05, Math.min(1.4, renderer.cam.pitch + (e.clientY - drag.y) * 0.005));
  drag = { x: e.clientX, y: e.clientY };
});

document.getElementById('restart').onclick = () => start(1 + Math.floor(Math.random() * 9999));
document.getElementById('replay').onclick = () => start(seed);
document.getElementById('pause').onclick = (e) => { paused = !paused; e.target.textContent = paused ? '▶' : '❚❚'; };
document.getElementById('speed').onclick = (e) => { speed = speed === 1 ? 0.25 : speed === 0.25 ? 2 : 1; e.target.textContent = speed + '×'; };
document.getElementById('dbg').onclick = () => { renderer.showDebug = !renderer.showDebug; };
document.getElementById('frc').onclick = (e) => { renderer.showForces = !renderer.showForces; e.target.classList.toggle('off', !renderer.showForces); };
// log / body-integrity tabs
const bodyEl = document.getElementById('body');
let tab = 'log', bodyT = 0;
const openParts = new Set(); // "fighter:part" rows showing their layers
bodyEl.addEventListener('click', (e) => { const r = e.target.closest('[data-k]'); if (!r) return; const k = r.dataset.k; if (openParts.has(k)) openParts.delete(k); else openParts.add(k); bodyEl.innerHTML = renderBody(arena, openParts); });
function setTab(t) {
  tab = t; logEl.style.display = t === 'log' ? 'block' : 'none'; bodyEl.style.display = t === 'body' ? 'block' : 'none';
  document.getElementById('tabLog').className = t === 'log' ? 'on' : ''; document.getElementById('tabBody').className = t === 'body' ? 'on' : '';
  if (t === 'body') bodyEl.innerHTML = renderBody(arena, openParts);
}
document.getElementById('tabLog').onclick = () => setTab('log');
document.getElementById('tabBody').onclick = () => setTab('body');
const scnSel = document.getElementById('scn');
scnSel.value = scenario;
scnSel.onchange = () => { scenario = scnSel.value; start(); };

if (params.get('sheet')) {
  sheet(params.get('sheet').split(',').map(Number));
} else {
  resize(); window.addEventListener('resize', resize);
  start(seed);
  let last = performance.now();
  const loop = (now) => {
    const rdt = (now - last) / 1000, dt = Math.min(0.05, rdt); last = now;
    if (!paused) {
      acc += dt * speed;
      let n = 0;
      while (acc >= DT && n < 40) { arena.step(); acc -= DT; n++; }
      if (n >= 40) acc = 0;
    }
    while (lastLogLen < arena.log.length) {
      const e = arena.log[lastLogLen++];
      if (e.hidden) continue;
      addLog(e.text || `${e.who} ${e.type === 'fall' ? 'falls over' : e.type}.`, e.cls || '');
    }
    renderer.follow(arena, dt);
    renderer.draw(arena);
    // v0.8: simulation speed vs real time over the last second (crowds can fall behind; shown when they do)
    perf.real += rdt; perf.sim += arena.time - perf.t0; perf.t0 = arena.time;
    if (perf.real > 1) { perf.x = perf.sim / perf.real / (paused ? 1 : speed || 1); perf.real = 0; perf.sim = 0; window.__simX = perf.x; }
    document.getElementById('clock').textContent = arena.time.toFixed(1) + 's' + (!paused && perf.x < 0.95 ? ` (${Math.round(perf.x * 100)}% speed)` : '');
    bodyT += dt; if (tab === 'body' && bodyT > 0.25) { bodyT = 0; bodyEl.innerHTML = renderBody(arena, openParts); }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
