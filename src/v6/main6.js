// v0.6 browser entry point (copy of src/main.js on the v0.6 arena): runs the simulation in real time, draws it, shows the log.
// URL options: ?scenario=duel&seed=7&debug=1 ; v0.10: ?scenario=custom&sides=8:mixedX,8:sword+round
// Test mode:   ?scenario=walk&seed=1&sheet=1.0,1.2,1.4&cam=side  -> renders a contact sheet of those times
// v0.10 interface: scenario setter, zoom, click a fighter (body panel + his log, camera follows), readable log
// (serious events by default, pauses while you read), kill counts, impact effects. Everything here is view only:
// the simulation never reads the camera, the zoom, the selection or the effects.
import { SCENARIOS6 as SCENARIOS, Arena6, KITS, LINE_MIXES, TEAMS, customArena, LAND } from './sim6.js';
import { LANDS } from './terrain.js';
import { Renderer } from '../render.js';
import { renderBody } from '../integrity.js';
import { RACES, RACE_KEYS } from './races.js';
import { GEAR } from './special.js';
import { TERRAIN } from './obstacles.js';
import { refreshInjury } from '../injury.js';
import { v3 } from '../math.js';
import { Play } from './play6.js';
import { canControl } from './player.js';
import { buildArena, buildPrint, Mirror } from './mirror.js';

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const canvas = $('view');
const logEl = $('log');
const renderer = new Renderer(canvas);
renderer.showDebug = params.get('debug') === '1';
renderer.showForces = params.get('forces') !== '0'; // force arrows on by default
renderer.zoom = 1;
// v0.14 player takeover (play6.js): controls, follow / third-person cameras, HUD. View and input only.
const play = new Play({ renderer, canvas, stage: $('stage'), arena: () => arena, onChange: () => { resize(); if (tab === 'fighter') drawFighter(); } });
{ // v0.17 take-overs reach the worker's arena too
  const take = play.take.bind(play), rel = play.release.bind(play);
  play.take = (f) => { const ok = take(f); if (ok && W.on) W.worker.postMessage({ cmd: 'take', i: arena.fighters.indexOf(f) }); return ok; };
  play.release = () => { const f = play.f; rel(); if (f && W.on) W.worker.postMessage({ cmd: 'release', i: arena.fighters.indexOf(f) }); };
}
window.__play = play; window.__renderer = renderer; // (automated checks)

let scenario = params.get('scenario') || '8v8x'; // (v0.15: on rugged land when the page opens with no query) // v0.8: group fights by default (v0.9a: with shields; v0.9b: every weapon; v0.9c: with crossbows)
let seed = parseInt(params.get('seed') || String(1 + Math.floor(Math.random() * 9999)));
let arena = null, speed = 1, paused = false, acc = 0, lastLogLen = 0;
const perf = { real: 0, sim: 0, t0: 0, x: 1 };

// ---- v0.17 the sim worker: the fight runs on its own thread; this page draws a mirror of it (mirror.js), smoothly
// between snapshots. Off with ?worker=0, in contact-sheet mode, or where workers can't start (then as before).
const W = { on: false, worker: null, gen: 0, mirror: null, acks: [], lat: [], inputId: 0, lagK: +(params.get('lagk') || 2.5) };
{
  const SRC = document.currentScript && document.currentScript.textContent; // (the bundle: the worker runs the same code)
  if (SRC && params.get('worker') !== '0' && !params.get('sheet') && typeof Worker !== 'undefined') {
    try {
      W.worker = new Worker(URL.createObjectURL(new Blob([SRC], { type: 'text/javascript' })));
      W.on = true;
      W.worker.onmessage = (ev) => onWorker(ev.data);
      W.worker.onerror = (e) => workerFailed('worker error: ' + (e.message || 'unknown'));
    } catch (e) { W.on = false; W.worker = null; }
  }
}
window.__perfHook = (M) => { W.hook = M; }; window.__W = W; // (benches: the worker's step time; checks)
function workerFailed(why) {
  if (!W.on) return;
  W.on = false; try { W.worker.terminate(); } catch (e) { /* */ }
  console.warn('sim worker off:', why);
  start(seed); arena.log.push({ text: '(the fight runs on the page itself: ' + why.split('\n')[0].slice(0, 120) + ')', cls: 'sys' });
}
function onWorker(m) {
  if (m.gen !== W.gen) return; // (a battle that was replaced)
  if (m.type === 'error') return workerFailed(m.msg);
  if (m.type === 'hash') { W.hash = m; return; }
  if (m.type === 'built') { if (m.print !== W.print) workerFailed('the worker built a different battle'); return; }
  W.mirror.push(m); W.pstats = m.pstats;
  if (m.pstats && play.f && play.f.player) Object.assign(play.f.player.stats, m.pstats); // (the HUD's counts)
  for (const a of m.acks || []) { const x = W.acks.find((y) => y.id === a.id); if (x) x.t = a.t; }
  // (the gap between snapshots in sim time: a slowly decaying peak, so the shown time stays behind the slowest recent gaps)
  const g = Math.max(1e-3, Math.min(0.06, m.t - (W.lastT ?? m.t))); W.lastT = m.t;
  W.gap = Math.max(g, W.gap * 0.99);
  if (W.hook) W.hook.simMs += m.stepMs;
  W.simMs = (W.simMs ?? 0) + m.stepMs;
}
// the shown sim time follows the newest snapshot a little behind (1.5 snapshot gaps), at the speed the worker manages
function workerFrame(rdt, rate) {
  const M = W.mirror; if (!M || !M.snaps.length) return;
  const newest = M.newest;
  if (W.rT == null) { W.rT = newest; W.newestPrev = newest; }
  const adv = newest - W.newestPrev; W.newestPrev = newest;
  // (the worker's pace, smoothed over ~0.4 s and never above the asked rate; a gentle pull toward the target lag, so
  // the shown speed stays even frame to frame even though snapshots arrive unevenly)
  W.vEst += Math.min(1, rdt / 0.4) * (adv / Math.max(1e-3, rdt) - W.vEst);
  if (rate === 0) W.vEst = 0;
  // (playing: less far behind, 2 frames of input lag instead of 3)
  const lag = (play.f && !params.get('lagk') ? 1.25 : W.lagK) * W.gap + 0.004, err = newest - lag - W.rT;
  W.rT += rdt * Math.max(0, Math.min(W.vEst, rate)) + err * Math.min(1, rdt * (Math.abs(err) > 0.1 ? 10 : 3));
  W.rT = Math.max(M.oldest, Math.min(newest, W.rT));
  for (const e of M.show(W.rT)) arena.log.push(e);
  const want = { paused: rate === 0, rate: rate || 1, forces: renderer.showForces };
  const key = JSON.stringify(want);
  if (key !== W.sentRate) { W.sentRate = key; W.worker.postMessage({ cmd: 'ctl', ...want }); }
  // the player's controls (play6 writes them into the mirror's PlayerBrain; the worker's one acts on them)
  const f = play.f, P = f && f.player;
  // (input lag: a press goes out with an id; the worker says at what sim time it took it; lag = until that is shown)
  for (let k = W.acks.length - 1; k >= 0; k--) { const a = W.acks[k]; if (a.t != null && W.rT >= a.t) { W.lat.push(performance.now() - a.sent); if (W.lat.length > 200) W.lat.shift(); W.acks.splice(k, 1); } }
  if (P) { const I = P.input, id = I.q.length ? ++W.inputId : null; if (id) W.acks.push({ id, sent: performance.now(), t: null }); W.worker.postMessage({ cmd: 'input', id, i: arena.fighters.indexOf(f), I: { mx: I.mx, mz: I.mz, sprint: I.sprint, face: I.face, block: I.block, lock: I.lock ? arena.fighters.indexOf(I.lock) : null, q: I.q.splice(0).map(({ t, ...x }) => x) } }); }
}

// ---- custom battles (scenario setter) ----
// v0.11: up to 4 sides of up to 25 (Nick, Dec 11: "at most 25x25 or 12x12x12x12"); n:kit:race (race: RACES key or mixed)
const SIDE_MAX = 25;
const parseSides = (str) => (str || '').split(',').map((x) => { const [n, kit, race, gear] = x.split(':'); return { n: Math.max(1, Math.min(SIDE_MAX, parseInt(n) || 1)), kit: (kit || 'mixed').replace(/ /g, '+'), race: RACES[race] || race === 'mixed' ? race : 'human', gear: GEAR[gear] ? gear : 'none' }; }).filter((s) => KITS[s.kit] || LINE_MIXES[s.kit]).slice(0, 4);
let sides = parseSides(params.get('sides'));
if (sides.length < 2) sides = [{ n: 8, kit: 'mixedX' }, { n: 8, kit: 'mixedX' }];
let terrain = TERRAIN[params.get('terrain')] ? params.get('terrain') : 'open'; // v0.11 obstacles
let ranks = params.get('ranks') ? Math.max(1, Math.min(5, +params.get('ranks') || 1)) : null; // null: auto (one rank per 16 men)

function setCam(name) {
  const c = renderer.cam;
  if (name === 'side') { c.yaw = Math.PI / 2; c.pitch = 0.12; }
  else if (name === 'front') { c.yaw = 0; c.pitch = 0.15; }
  else if (name === 'top') { c.yaw = 0.3; c.pitch = 1.2; }
}

// ---- the log: serious events only by default; one fighter's lines when one is picked; stops scrolling while read ----
let logMode = 'serious', sel = null, reading = false, nameRe = null, nameCol = null, byName = new Map();
// a serious wound reaches the muscle or deeper (a cut or tear there, a broken bone, a ruptured organ, a lost limb)
const DEEP = ['muscle', 'bone', 'organ'];
const seriousFx = (x) => !x.layer.armor && (['fracture', 'cutbone', 'tearOrgan'].includes(x.effect) || (['tear', 'through'].includes(x.effect) && DEEP.includes(x.layer.mat)));
function serious(e) {
  if (['kill', 'victory', 'beaten', 'gear'].includes(e.type)) return true;
  if (e.cls === 'bad' || e.cls === 'warn' || e.cls === 'kill') return true;
  if (e.type === 'wound') return (e.effects || []).some(seriousFx) || !!e.severed;
  return false;
}
function involves(e, f) {
  if (!f) return true;
  if (e.attacker === f || e.victim === f || e.killer === f || e.who === f.name || e.by === f.name || e.a === f.name || e.b === f.name) return true;
  return !!e.text && new RegExp(`\\b${f.name}\\b`).test(e.text);
}
const shown = (e) => !e.hidden && (e.cls === 'sys' && e.t == null ? true : (logMode === 'all' || serious(e))) && involves(e, sel);
function lineEl(text, cls = '') {
  const d = document.createElement('div');
  d.className = 'l ' + cls;
  // fighters' names in their own colours (the force-arrow colours), the rest of the line as before
  let last = 0;
  if (nameRe) for (const m of text.matchAll(nameRe)) {
    if (m.index > last) d.appendChild(document.createTextNode(text.slice(last, m.index)));
    const sp = document.createElement('span'); sp.textContent = m[0]; sp.style.color = nameCol.get(m[1]); sp.style.fontWeight = '600';
    d.appendChild(sp); last = m.index + m[0].length;
  }
  if (last < text.length) d.appendChild(document.createTextNode(text.slice(last)));
  return d;
}
const evText = (e) => e.text || `${e.who} ${e.type === 'fall' ? 'falls over' : e.type}.`;
const stamp = (e) => (e.t != null ? e.t.toFixed(1).padStart(5) + ' ' : '');
function addLog(text, cls = '') { logEl.appendChild(lineEl(text, cls)); trimLog(); if (!reading) logEl.scrollTop = logEl.scrollHeight; }
function trimLog() { while (logEl.childElementCount > 400) logEl.firstChild.remove(); }
function rebuildLog() {
  logEl.innerHTML = '';
  const out = [];
  for (let i = arena.log.length - 1; i >= 0 && out.length < 300; i--) { const e = arena.log[i]; if (shown(e)) out.push(e); }
  for (const e of out.reverse()) logEl.appendChild(lineEl(stamp(e) + evText(e), e.cls || ''));
  logEl.scrollTop = logEl.scrollHeight;
  $('lmode').textContent = logMode === 'serious' ? 'serious only' : 'everything';
  $('lwho').innerHTML = sel ? `only <b style="color:${sel.forceColor || sel.color}">${sel.name}</b> <button id="lclr">✕</button>` : '';
  if (sel) $('lclr').onclick = () => select(null);
}
$('lmode').onclick = () => { logMode = logMode === 'serious' ? 'all' : 'serious'; rebuildLog(); };
// reading: the pointer is over the log, or it has been scrolled up from the bottom (phones have no hover)
logEl.addEventListener('mouseenter', () => { reading = true; $('lpaused').textContent = 'paused while reading'; });
logEl.addEventListener('mouseleave', () => { reading = logEl.scrollTop + logEl.clientHeight < logEl.scrollHeight - 40; $('lpaused').textContent = reading ? 'scrolled up' : ''; });
logEl.addEventListener('scroll', () => { const up = logEl.scrollTop + logEl.clientHeight < logEl.scrollHeight - 40; if (!logEl.matches(':hover')) { reading = up; $('lpaused').textContent = up ? 'scrolled up' : ''; } });

function start(newSeed) {
  seed = newSeed ?? seed;
  // v0.9a: ?scenario=duel&kits=sword+round,mace gives the duellists other kits (see KITS in sim6.js)
  const kits = params.get('kits');
  // v0.17 the battle as plain data (mirror.js buildArena): the sim worker builds the same arena from it
  const spec = { scenario, seed, land: LAND.kind, sides: scenario === 'custom' ? sides : null, ranks, terrain, kits: kits && scenario === 'duel' ? kits.replace(/ /g, '+').split(',') : null, args: (params.get('args') || '').split(',').filter(Boolean).map(Number) };
  arena = buildArena(spec);
  W.mirror = null;
  if (W.on) { W.gen++; W.mirror = new Mirror(arena); W.print = buildPrint(arena); W.rT = null; W.newestPrev = null; W.vEst = 0; W.gap = 1 / 120; W.sentRate = null; W.worker.postMessage({ cmd: 'start', gen: W.gen, spec }); }
  window.__start = start; window.__arena = arena; window.__picks = () => renderer.picks || []; // for automated checks
  // v0.8: force arrows crowd a group fight: off there unless asked for
  renderer.showForces = params.get('forces') === '1' || (params.get('forces') !== '0' && arena.fighters.length <= 2);
  $('frc').classList.toggle('off', !renderer.showForces);
  perf.t0 = 0; perf.real = 0; perf.sim = 0;
  lastLogLen = 0; logEl.innerHTML = '';
  const names = [...arena.fighters].sort((a, b) => b.name.length - a.name.length);
  nameRe = names.length ? new RegExp(`\\b(${names.map((f) => f.name).join('|')})('s)?(?![\\w])`, 'g') : null;
  nameCol = new Map(arena.fighters.map((f) => [f.name, f.forceColor || f.color]));
  byName = new Map(arena.fighters.map((f) => [f.name, f]));
  fx.length = 0; decals.length = 0; play.reset(); select(null);
  $('seed').textContent = `seed ${seed}`;
  const head = (text) => arena.log.push({ text, cls: 'sys' }); // (no time: always shown)
  head(`--- ${scenario === 'custom' ? sides.map((s) => s.n).join(' vs ') : scenario} — seed ${seed} ---`);
  if (arena.fighters.length <= 12) for (const f of arena.fighters) head(`${f.name}${f.race && f.race.name !== "human" ? " the " + f.race.name : ""}: ${f.stats.mass} kg, strength ${f.stats.strength}, ${f.weapon ? f.weapon.def.name : 'unarmed'}${f.shield ? ' and ' + f.shield.def.name : ''}`);
  else head(`${arena.fighters.length} fighters. Tap one to see his body and his own log.`);
  rebuildLog(); lastLogLen = arena.log.length;
}
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = canvas.clientWidth * dpr; canvas.height = canvas.clientHeight * dpr;
}

// ---- impact effects (view only, from the log): sparks for blows and clashes, blood for wounds, chips off shields,
// dust when a man goes down; the amount and size grow with the force (log scale) ----
const fx = [], decals = [];
const FXMAX = 700;
let rnd = 12345; const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); // (not the sim's RNG)
function burst(p, n, col, sp, up, life, size, kind) {
  if (!p) return;
  for (let i = 0; i < n && fx.length < FXMAX; i++) {
    const a = rand() * 6.283, b = (rand() - 0.3) * 1.6, s = sp * (0.4 + rand() * 0.8);
    fx.push({ p: { x: p.x, y: p.y, z: p.z }, v: { x: Math.cos(a) * Math.cos(b) * s, y: Math.sin(b) * s + up, z: Math.sin(a) * Math.cos(b) * s }, t: 0, life: life * (0.6 + rand() * 0.8), col, size, kind });
  }
}
const flash = (p, r, col) => p && fx.length < FXMAX && fx.push({ p, v: null, t: 0, life: 0.16, col, size: r, kind: 'flash' });
const lg = (x) => Math.log10(1 + Math.max(0, x));
function effectsFor(e) {
  if (e.type === 'blow' && e.point && (e.weapon || e.bash || e.Jr > 8)) {
    const k = lg(e.Jr); // ~0.5 light to ~1.7 crushing
    flash(e.point, 0.03 + 0.06 * k, e.tier === 'down' ? '#ffd070' : '#fff4d8');
    burst(e.point, Math.round(2 + 7 * k), '#ffe9a8', 1.5 + 2 * k, 0.5, 0.25, 1.2, 'spark');
  } else if (e.type === 'clashJ' && e.point) {
    const k = lg(e.J * e.speed / 4);
    flash(e.point, 0.02 + 0.04 * k, '#fff0b0'); burst(e.point, Math.round(3 + 9 * k), '#ffd060', 2 + 3 * k, 0.8, 0.3, 1.1, 'spark');
  } else if (e.type === 'block' && e.point && e.speed > 1.5) {
    const k = lg(e.J);
    burst(e.point, Math.round(2 + 6 * k), '#a07848', 1 + 1.5 * k, 1, 0.5, 1.6, 'chip');
  } else if (e.type === 'wound' && e.point && e.source !== 'ground') {
    const flesh = (e.effects || []).some((x) => !x.layer.armor && ['tear', 'cut', 'cutbone', 'through', 'tearOrgan', 'fracture'].includes(x.effect)) || e.severed;
    if (flesh) { const k = lg((e.energy || 10) / 5); burst(e.point, Math.round(3 + 10 * k + (e.severed ? 12 : 0)), '#b0101a', 1 + 1.2 * k, 0.6, 1.2, 1.8, 'blood'); }
  } else if (e.type === 'fall') {
    const f = byName.get(e.who), p = f && f.body.parts.pelvis.pos;
    if (p) burst({ x: p.x, y: 0.05, z: p.z }, 10, '#8a7a64', 1.0, 0.3, 0.6, 3, 'dust');
  }
}
function stepFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const q = fx[i]; q.t += dt;
    if (q.v) {
      if (q.kind === 'dust') { q.v.x *= 0.92; q.v.z *= 0.92; q.v.y = 0.15; } else q.v.y -= 9.8 * dt;
      q.p.x += q.v.x * dt; q.p.y += q.v.y * dt; q.p.z += q.v.z * dt;
      const gH = arena && arena.world.terrain ? arena.world.terrain.h(q.p.x, q.p.z) : 0; // (v0.15 the ground there)
      if (q.p.y < gH + 0.005) { if (q.kind === 'blood' && rand() < 0.35) { if (decals.length >= 250) decals.shift(); decals.push({ x: q.p.x, y: gH + 0.004, z: q.p.z, r: 0.012 + rand() * 0.025 }); } q.t = q.life; }
    }
    if (q.t >= q.life) fx.splice(i, 1);
  }
}
renderer.decalList = () => decals; // (v0.15 on terrain: drawn sorted with the land)
renderer.underlay = (ctx, proj) => {
  ctx.fillStyle = 'rgba(80,8,12,0.45)';
  for (const d of decals) { const s = proj(v3(d.x, 0, d.z)); if (!s) continue; const r = d.r * s.s; ctx.beginPath(); ctx.ellipse(s.x, s.y, r, r * 0.45, 0, 0, 7); ctx.fill(); }
};
renderer.overlay = (ctx, proj) => {
  for (const q of fx) {
    const s = proj(q.p); if (!s) continue;
    const a = 1 - q.t / q.life;
    ctx.globalAlpha = Math.max(0, a);
    if (q.kind === 'flash') { const r = q.size * s.s * (0.6 + 0.8 * q.t / q.life); ctx.fillStyle = q.col; ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, 7); ctx.fill(); continue; }
    if (q.kind === 'spark') { const e = proj({ x: q.p.x - q.v.x * 0.02, y: q.p.y - q.v.y * 0.02, z: q.p.z - q.v.z * 0.02 }); if (!e) continue; ctx.strokeStyle = q.col; ctx.lineWidth = q.size; ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(s.x, s.y); ctx.stroke(); continue; }
    ctx.globalAlpha = Math.max(0, a) * (q.kind === 'dust' ? 0.35 : 0.9);
    ctx.fillStyle = q.col; const r = Math.max(1, q.size * s.s * (q.kind === 'dust' ? 0.06 * (1 + 2 * q.t) : 0.006)); ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  play.overlay(ctx, proj);
  // the picked fighter: a ring at his feet and his name over his head
  if (sel && sel !== play.f) {
    const p = sel.body.parts.pelvis.pos, g = proj(v3(p.x, 0.01 + (arena.world.terrain ? arena.world.terrain.h(p.x, p.z) : 0), p.z)), h = sel.body.parts.head.pos, t = proj(v3(h.x, h.y + 0.3, h.z));
    if (g) { ctx.strokeStyle = sel.forceColor || sel.color; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(g.x, g.y, 0.45 * g.s, 0.2 * g.s, 0, 0, 7); ctx.stroke(); }
    if (t && arena.fighters.length > 12) { ctx.font = '11px monospace'; ctx.textAlign = 'center'; ctx.fillStyle = '#000'; ctx.fillText(sel.name, t.x + 1, t.y + 1); ctx.fillStyle = sel.forceColor || sel.color; ctx.fillText(sel.name, t.x, t.y); ctx.textAlign = 'left'; }
  }
};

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
  const [CW, CH] = (params.get('cell') || '320x240').split('x').map(Number); // (v0.13 bigger cells for creature checks)
  canvas.style.width = (cols * CW) + 'px'; canvas.style.height = (rows * CH) + 'px';
  canvas.width = cols * CW; canvas.height = rows * CH;
  start(seed);
  let i = 0;
  for (const t of times) {
    while (arena.time < t) { arena.step(); breakAt(); }
    renderer.follow(arena, 10);
    if (params.get('focus')) {
      const fp = arena.fighters[+params.get('focus')].body.parts.pelvis.pos;
      renderer.cam.target = { x: fp.x, y: 0.8 + (arena.world.terrain ? arena.world.terrain.h(fp.x, fp.z) : 0), z: fp.z }; renderer.cam.dist = +(params.get('zoom') || 2.6);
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
    renderer.draw(arena, { x: (i % cols) * CW, y: Math.floor(i / cols) * CH, w: CW - 2, h: CH - 2 }, { label: `t=${t.toFixed(2)}s`, debug: renderer.showDebug });
    i++;
  }
  window.SHEET_DONE = true;
}

// ---- camera: drag to turn, wheel / pinch / buttons to zoom, tap a fighter to pick him ----
const ptrs = new Map();
let drag = null, pinch = null;
const setZoom = (z) => { renderer.zoom = Math.max(0.2, Math.min(4, z)); };
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && play.pcActive()) return; // (v0.14 the mouse is the player's weapon hand)
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: renderer.zoom }; drag = null; }
  else drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY };
});
window.addEventListener('pointerup', (e) => {
  if (drag && ptrs.size === 1 && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6 && e.target === canvas) pick(e);
  ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; drag = null;
});
window.addEventListener('pointercancel', (e) => { ptrs.delete(e.pointerId); pinch = null; drag = null; });
window.addEventListener('pointermove', (e) => {
  if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; setZoom(pinch.z * pinch.d / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y))); return; }
  if (!drag) return;
  if (play.f) { play.drag(e.clientX - drag.x, e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; return; }
  renderer.cam.yaw -= (e.clientX - drag.x) * 0.01;
  renderer.cam.pitch = Math.max(0.05, Math.min(1.4, renderer.cam.pitch + (e.clientY - drag.y) * 0.005));
  drag.x = e.clientX; drag.y = e.clientY;
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(renderer.zoom * Math.exp(e.deltaY * 0.0012)); }, { passive: false });
$('zoomIn').onclick = () => setZoom(renderer.zoom / 1.3);
$('zoomOut').onclick = () => setZoom(renderer.zoom * 1.3);
const clicks = { f: null, t: 0, n: 0 };
function pick(e) {
  const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) * canvas.width / r.width, y = (e.clientY - r.top) * canvas.height / r.height;
  let best = null;
  for (const p of renderer.picks || []) { const d = Math.hypot(p.x - x, p.y - y); if (d < p.r + 8 && (!best || p.z < best.z)) best = p; }
  // v0.16b a triple click / tap on a fighter takes him over at once (Nick, Dec 12)
  const now = performance.now();
  if (clicks.f && now - clicks.t < 450 && (!best || best.f !== clicks.f)) { // (he moves, and the camera starts following him: be forgiving)
    const q = (renderer.picks || []).find((p) => p.f === clicks.f); if (q && Math.hypot(q.x - x, q.y - y) < q.r + 28) best = q;
  }
  if (best && clicks.f === best.f && now - clicks.t < 450) clicks.n++; else clicks.n = 1;
  clicks.f = best ? best.f : null; clicks.t = now;
  if (best && clicks.n >= 3 && canControl(best.f) && !best.f.out && play.f !== best.f) { clicks.n = 0; if (play.take(best.f)) { select(best.f); setTab('log'); return; } }
  if (play.f) { if (best && play.lockOn(best.f)) return; if (!best) return; } // (v0.14 playing: tap a foe to lock on)
  select(best ? best.f : null, !!best);
}
function select(f, show = false) {
  sel = f; renderer.followF = f && following ? f : null;
  if (!arena) return;
  rebuildLog();
  if (show) setTab('fighter'); else if (!f && tab === 'fighter') setTab('log'); else if (tab === 'fighter') drawFighter();
}
let following = true;

$('restart').onclick = () => start(1 + Math.floor(Math.random() * 9999));
$('replay').onclick = () => start(seed);
$('pause').onclick = (e) => { paused = !paused; e.target.textContent = paused ? '▶' : '❚❚'; };
$('speed').onclick = (e) => { speed = speed === 1 ? 0.25 : speed === 0.25 ? 2 : 1; e.target.textContent = speed + '×'; };
$('dbg').onclick = () => { renderer.showDebug = !renderer.showDebug; };
$('frc').onclick = (e) => { renderer.showForces = !renderer.showForces; e.target.classList.toggle('off', !renderer.showForces); };

// ---- tabs: log, the picked fighter, every body, kills ----
const bodyEl = $('body'), fEl = $('fighter'), kEl = $('kills');
let tab = 'log', bodyT = 0;
const openParts = new Set(); // "fighter:part" rows showing their layers
const toggleRow = (e) => { const r = e.target.closest('[data-k]'); if (!r) return false; const k = r.dataset.k; if (openParts.has(k)) openParts.delete(k); else openParts.add(k); return true; };
bodyEl.addEventListener('click', (e) => { if (toggleRow(e)) bodyEl.innerHTML = renderBody(arena, openParts); });
fEl.addEventListener('click', (e) => {
  if (e.target.id === 'ffollow') { following = !following; renderer.followF = following ? sel : null; return drawFighter(); }
  if (e.target.id === 'fclose') return select(null);
  if (e.target.id === 'fplay') { if (play.f === sel) play.release(); else { play.take(sel); setTab('log'); } return drawFighter(); }
  if (toggleRow(e)) drawFighter();
});
kEl.addEventListener('click', (e) => { const r = e.target.closest('[data-f]'); if (r) select(byName.get(r.dataset.f), true); });
const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function drawFighter() {
  if (!sel) { fEl.innerHTML = '<div class="sys">Tap a fighter in the view to see his body and his own log.</div>'; return; }
  const f = sel, kit = `${f.weapon ? f.weapon.def.name : 'unarmed'}${f.weapon && f.weapon.dropped ? ' (dropped)' : ''}${f.shield ? ', ' + f.shield.def.name : ''}`;
  const ctl = play.f === f ? '<button id="fplay">release</button>' : canControl(f) && !f.out ? '<button id="fplay" class="play">🎮 take over</button>' : '';
  let h = `<div>${ctl}<button id="ffollow">${following ? 'stop following' : 'follow'}</button><button id="fclose">close</button></div>`;
  h += `<div class="lay">${f.team != null && arena.teamName ? esc(arena.teamName(f.team)) + ' · ' : ''}${f.race && f.race.name !== 'human' ? f.race.name + ' · ' : ''}${esc(kit)} · ${f.kills ?? 0} kill${f.kills === 1 ? '' : 's'}${f.victims ? ' (' + esc(f.victims.join(', ')) + ')' : ''}${f.killedBy ? ' · felled by ' + esc(f.killedBy.name) : ''}</div>`;
  h += `<div class="fcols"><div>${renderBody(arena, openParts, f)}</div><div class="flog"></div></div>`;
  fEl.innerHTML = h;
  const lg = fEl.querySelector('.flog');
  const mine = []; for (let i = arena.log.length - 1; i >= 0 && mine.length < 40; i--) { const e = arena.log[i]; if (!e.hidden && e.t != null && involves(e, f) && (logMode === 'all' || serious(e) || e.type === 'wound' || e.type === 'parry' || e.type === 'block')) mine.push(e); }
  for (const e of mine) lg.appendChild(lineEl(stamp(e) + evText(e), e.cls || ''));
}
function drawKills() {
  const fs = arena.fighters.filter((f) => f.kills).sort((a, b) => b.kills - a.kills);
  kEl.innerHTML = fs.length ? fs.map((f) => `<div class="bp" data-f="${esc(f.name)}"><b style="color:${f.forceColor || f.color}">${esc(f.name)}</b> ${f.kills}${f.ffKills ? ` (${f.ffKills} friendly)` : ''}${f.out ? ' †' : ''} <span class="sys">${esc(f.victims.join(', '))}</span></div>`).join('') : '<div class="sys">No one has fallen yet.</div>';
}
function setTab(t) {
  tab = t;
  for (const [k, el] of [['log', logEl], ['fighter', fEl], ['body', bodyEl], ['kills', kEl]]) el.style.display = t === k ? 'block' : 'none';
  $('logbar').style.display = t === 'log' ? 'flex' : 'none';
  for (const [k, id] of [['log', 'tabLog'], ['fighter', 'tabFighter'], ['body', 'tabBody'], ['kills', 'tabKills']]) $(id).className = t === k ? 'on' : '';
  if (t === 'body') bodyEl.innerHTML = renderBody(arena, openParts);
  if (t === 'fighter') drawFighter();
  if (t === 'kills') drawKills();
  if (t === 'log') logEl.scrollTop = logEl.scrollHeight;
}
$('tabLog').onclick = () => setTab('log');
$('tabFighter').onclick = () => setTab('fighter');
$('tabBody').onclick = () => setTab('body');
$('tabKills').onclick = () => setTab('kills');

// ---- scenario menu and the battle setter ----
const scnSel = $('scn');
scnSel.insertAdjacentHTML('afterbegin', '<option value="custom">custom (setup…)</option>');
// v0.15 the land under any scenario (?land=): hills, a hillside, a ditch, a terrace, rough ground...
LAND.kind = LANDS[params.get('land')] ? params.get('land') : params.get('scenario') ? 'flat' : 'rugged';
const landSel = $('land');
landSel.innerHTML = Object.entries(LANDS).map(([k, v]) => `<option value="${k}">${k === 'flat' ? 'land: flat' : v}</option>`).join('');
landSel.value = LAND.kind;
landSel.onchange = () => { LAND.kind = landSel.value; syncUrl(); start(); };
scnSel.value = scenario;
scnSel.onchange = () => { if (scnSel.value === 'custom') return openSetup(); scenario = scnSel.value; syncUrl(); start(); };
const KIT_NAMES = { centaur: 'centaur lancer', 'centaur+bow': 'centaur archer', 'centaur+sword': 'centaur, sword and shield', scorpion: 'scorpion-man, mace and shield', spider: 'spider-man, sword and buckler', 'spider+greatsword': 'spider-man, greatsword', giant: 'hill giant, club', rhino: 'rhinoceros', triceratops: 'triceratops', raptor: 'raptor pack' };
const kitName = (k) => KIT_NAMES[k] ? KIT_NAMES[k] : LINE_MIXES[k] ? LINE_MIXES[k] : k.replace('+', ' and ').replace('great', 'great shield').replace('round', 'round shield');
const KIT_OPTS = [...Object.keys(LINE_MIXES), ...Object.keys(KITS)];
function syncUrl() {
  const u = new URLSearchParams(location.search); u.set('scenario', scenario); u.delete('seed');
  if (scenario === 'custom') u.set('sides', sides.map((s) => `${s.n}:${s.kit}${(s.race && s.race !== 'human') || (s.gear && s.gear !== 'none') ? ':' + (s.race || 'human') : ''}${s.gear && s.gear !== 'none' ? ':' + s.gear : ''}`).join(',')); else u.delete('sides');
  if (scenario === 'custom' && ranks) u.set('ranks', ranks); else u.delete('ranks');
  if (scenario === 'custom' && terrain !== 'open') u.set('terrain', terrain); else u.delete('terrain');
  if (LAND.kind !== 'flat') u.set('land', LAND.kind); else u.delete('land');
  try { history.replaceState(null, '', '?' + u.toString()); } catch (e) { /* (sandboxed frames) */ }
}
function sideRows() {
  const n = +$('sN').value, el = $('sSides');
  while (sides.length < n) sides.push({ ...sides[sides.length - 1] });
  el.innerHTML = '';
  for (let t = 0; t < n; t++) {
    const s = sides[t], T = TEAMS[t];
    el.insertAdjacentHTML('beforeend', `<div class="side" style="border-color:${T.colors[0]}"><div style="color:${T.colors[0]}">${T.name[0].toUpperCase() + T.name.slice(1)}</div>
      <div class="row">fighters <input type="number" min="1" max="${SIDE_MAX}" value="${s.n}" data-t="${t}" class="sn"> kit <select data-t="${t}" class="sk">${KIT_OPTS.map((k) => `<option value="${k}"${k === s.kit ? ' selected' : ''}>${kitName(k)}</option>`).join('')}</select>
      body <select data-t="${t}" class="sr">${[...RACE_KEYS, 'mixed'].map((k) => `<option value="${k}"${k === (s.race || 'human') ? ' selected' : ''}>${k === 'mixed' ? 'mixed races' : RACES[k].name + 's'}</option>`).join('')}</select>
      gear <select data-t="${t}" class="sg">${Object.entries(GEAR).map(([k, v]) => `<option value="${k}"${k === (s.gear || 'none') ? ' selected' : ''}>${v}</option>`).join('')}</select></div></div>`);
  }
  for (const i of el.querySelectorAll('.sn')) i.oninput = () => { sides[+i.dataset.t].n = Math.max(1, Math.min(SIDE_MAX, parseInt(i.value) || 1)); note(); };
  for (const i of el.querySelectorAll('.sr')) i.onchange = () => { sides[+i.dataset.t].race = i.value; };
  for (const i of el.querySelectorAll('.sg')) i.onchange = () => { sides[+i.dataset.t].gear = i.value; };
  for (const i of el.querySelectorAll('.sk')) i.onchange = () => { sides[+i.dataset.t].kit = i.value; };
  note();
}
function note() { const N = sides.slice(0, +$('sN').value).reduce((a, s) => a + s.n, 0); $('sNote').textContent = `${N} fighters${N > 40 ? ' (big: use 3-5 ranks, or it runs in slow motion)' : ''}`; }
function openSetup() { $('sR').value = ranks ? String(ranks) : ''; $('sT').value = terrain; $('sN').value = String(Math.min(4, Math.max(2, scenario === 'custom' ? sides.length : 2))); sideRows(); $('setup').style.display = 'flex'; }
$('sN').onchange = sideRows;
$('setupBtn').onclick = openSetup;
$('sCancel').onclick = () => { $('setup').style.display = 'none'; scnSel.value = scenario; };
$('sGo').onclick = () => { ranks = $('sR').value ? +$('sR').value : null; terrain = $('sT').value; sides = sides.slice(0, +$('sN').value); scenario = 'custom'; scnSel.value = 'custom'; $('setup').style.display = 'none'; syncUrl(); start(1 + Math.floor(Math.random() * 9999)); };

// ---- v0.14 the play menu: controls (PC or mobile), camera, slow motion, who to take over ----
function openPlay() {
  const S = play.set;
  $('pScheme').value = S.scheme; $('pCam').value = S.cam; $('pSlow').checked = S.slow;
  const who = sel && canControl(sel) && !sel.out ? sel : null;
  $('pWho').textContent = who ? `Take over ${who.name}` : 'Take over a fighter of the first side';
  $('playDlg').style.display = 'flex';
}
function applyPlay() { const S = play.set; S.scheme = $('pScheme').value; S.cam = $('pCam').value; S.slow = $('pSlow').checked; play.save(); if (play.f) { const f = play.f; play.release(); play.take(f); } }
$('playBtn').onclick = openPlay;
$('pClose').onclick = () => { applyPlay(); $('playDlg').style.display = 'none'; };
$('pWho').onclick = () => {
  applyPlay(); $('playDlg').style.display = 'none';
  const who = sel && canControl(sel) && !sel.out ? sel : arena.fighters.find((f) => canControl(f) && !f.out && (f.team == null || f.team === 0) && !f.reserve) || arena.fighters.find((f) => canControl(f) && !f.out);
  if (who) { play.take(who); select(who); setTab('log'); }
};
// ?play=N takes fighter N over at the start (&pcam=tps|follow &scheme=pc|mobile)
function autoPlay() {
  if (params.get('play') == null) return;
  if (params.get('pcam')) play.set.cam = params.get('pcam'); if (params.get('scheme')) play.set.scheme = params.get('scheme');
  const f = arena.fighters[+params.get('play') || 0]; if (f) play.take(f);
}

if (params.get('sheet')) {
  sheet(params.get('sheet').split(',').map(Number));
} else {
  resize(); window.addEventListener('resize', resize);
  start(seed); autoPlay();
  let last = performance.now();
  // v0.16 performance readout (perf button or ?perf=1): frames per second, slowest frames, where a frame's time
  // goes (sim / drawing), sim speed vs real time and the JS heap, over the last second
  const PF = { sim: 0, draw: 0, frames: [], t: 0, on: params.get('perf') === '1' };
  const hud = $('perfHud'); if (PF.on) hud.classList.add('on');
  $('perfBtn').onclick = () => { PF.on = !PF.on; hud.classList.toggle('on', PF.on); };
  const perfHud = (rdt) => {
    PF.frames.push(rdt * 1000); PF.t += rdt;
    if (PF.t < 1) return;
    const fr = PF.frames, n = fr.length, s = [...fr].sort((a, b) => a - b), mem = performance.memory;
    if (PF.on) hud.textContent = `${Math.round(n / PF.t)} fps   slowest 5%: ${s[Math.floor(n * 0.95)]?.toFixed(0)} ms\n` +
      `sim ${(PF.sim / n).toFixed(1)} ms/frame   draw ${(PF.draw / n).toFixed(1)} ms/frame\n` +
      `sim speed ${(perf.x ?? 1).toFixed(2)}x${W.on ? ' (sim worker)' : ''}   ${arena.fighters.length} fighters, ${arena.world.bodies.length} bodies, ${Math.round(1 / arena.dt)} Hz` +
      (mem ? `\nheap ${(mem.usedJSHeapSize / 1048576).toFixed(0)} MB` : '');
    PF.frames = []; PF.t = 0; PF.sim = 0; PF.draw = 0;
  };
  const loop = (now) => {
    const rdt = (now - last) / 1000, dt = Math.min(0.05, rdt); last = now;
    play.input();
    if (!paused) {
      if (!W.on) {
      acc += dt * speed * play.timeScale();
      let n = 0;
      // (v0.16 steps of the arena's own dt: crowd battles step 1/120 s, and stepping them every 1/240 s of real time
      // played them at double speed whenever the CPU could keep up)
      const ts = performance.now();
      while (acc >= arena.dt && n < 40) { arena.step(); acc -= arena.dt; n++; }
      PF.sim += performance.now() - ts;
      if (n >= 40) acc = 0;
      }
      stepFx(dt * speed);
    }
    if (W.on) { workerFrame(rdt, paused ? 0 : speed * play.timeScale()); PF.sim += W.simMs || 0; W.simMs = 0; }
    let added = false;
    while (lastLogLen < arena.log.length) {
      const e = arena.log[lastLogLen++];
      effectsFor(e); play.event(e);
      if (!shown(e)) continue;
      logEl.appendChild(lineEl(stamp(e) + evText(e), e.cls || '')); added = true;
    }
    if (added) { trimLog(); if (!reading) logEl.scrollTop = logEl.scrollHeight; }
    if (play.f) { play.camera(dt); play.syncHud(); } else renderer.follow(arena, dt);
    { const td = performance.now(); renderer.draw(arena); PF.draw += performance.now() - td; }
    perfHud(rdt);
    // v0.8: simulation speed vs real time over the last second (crowds can fall behind; shown when they do)
    perf.real += rdt; perf.sim += arena.time - perf.t0; perf.t0 = arena.time;
    if (perf.real > 1) { perf.x = perf.sim / perf.real / (paused ? 1 : speed || 1); perf.real = 0; perf.sim = 0; window.__simX = perf.x; }
    $('clock').textContent = arena.time.toFixed(1) + 's' + (!paused && perf.x < 0.95 ? ` (${Math.round(perf.x * 100)}% speed)` : '');
    bodyT += dt;
    if (bodyT > 0.4) { bodyT = 0; if (tab === 'body') bodyEl.innerHTML = renderBody(arena, openParts); else if (tab === 'fighter') drawFighter(); else if (tab === 'kills') drawKills(); }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
