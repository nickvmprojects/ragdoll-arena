// v0.14 the page side of player takeover: PC and mobile controls, the follow camera and the third-person camera with
// Z-targeting, the HUD. Everything here only fills the controlled fighter's input queue (player.js) or moves the view:
// the simulation never reads the camera, the zoom or the HUD (tools/v14_cam.mjs checks it).
import { takeOver, release, canControl, PLAYER } from './player.js';
import { bodyPoint } from './brain6.js';
import { drawBody, vitals, hitWord, hitHtml } from './hudbody.js';
import { v3, vsub, vlen, vflat, vnorm, vscale, vadd, vdot } from '../math.js';

const LS = 'ragdoll.play';
const cap = (el, e) => { try { cap(el, e); } catch (err) { /* (synthetic or ended pointer) */ } };
const coarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } };
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
// screen drag -> a blow's line (up: overhead, down: low, sideways: side; a click or tap: the point)
const lineOf = (dx, dy, min) => Math.hypot(dx, dy) < min ? 'thrust' : Math.abs(dy) > Math.abs(dx) ? (dy < 0 ? 'high' : 'low') : 'side';
const KEY_LINE = { Digit1: 'high', Digit2: 'side', Digit3: 'low', Digit4: 'thrust' };

export class Play {
  constructor({ renderer, canvas, stage, arena, onChange }) {
    this.R = renderer; this.canvas = canvas; this.stage = stage; this.arena = arena; this.onChange = onChange || (() => {});
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { /* (sandboxed frames) */ }
    this.set = { scheme: saved.scheme || (coarse() ? 'mobile' : 'pc'), cam: saved.cam || 'follow', slow: !!saved.slow };
    this.f = null; this.keys = new Set(); this.mouse = null; this.lmb = null; this.camYaw = 0; this.camPitch = 0.22;
    this.shake = 0; this.stop = 0; this.stick = { x: 0, y: 0 }; this.lastFace = null;
    this.bindKeys(); this.bindMouse(); this.buildPad(); this.buildHud();
  }
  save() { try { localStorage.setItem(LS, JSON.stringify(this.set)); } catch (e) { /* */ } }
  get P() { return this.f && this.f.player; }
  get I() { return this.P && this.P.input; }
  // ---------------------------------------------------------------- take over / release
  take(f) {
    const A = this.arena(); if (!f || !canControl(f)) return false;
    if (this.f && this.f !== f) this.release();
    if (!f.player && !takeOver(f)) return false;
    this.f = f; this.out = false; this.foeHit = null; this.meHit = null; document.body.classList.remove('menu');
    const yaw = f.puppet.root.yaw; this.camYaw = yaw + Math.PI; this.camPitch = 0.3; this.lastFace = yaw;
    if (this.set.cam === 'follow') { this.R.cam.pitch = Math.max(this.R.cam.pitch, 0.65); }
    document.body.classList.add('playing'); this.stage.classList.toggle('mobile', this.set.scheme === 'mobile');
    this.hud.style.display = 'block'; this.outBox.style.display = 'none';
    this.onChange(); A && (A.playerName = f.name);
    return true;
  }
  release() {
    if (!this.f) return;
    release(this.f); this.f = null; this.foeHit = null; this.meHit = null; this.foeBox.style.opacity = 0;
    if (document.pointerLockElement) document.exitPointerLock();
    document.body.classList.remove('playing', 'menu'); this.stage.classList.remove('mobile');
    this.hud.style.display = 'none'; this.outBox.style.display = 'none';
    this.onChange();
  }
  reset() { this.f = null; this.foeHit = null; this.meHit = null; this.foeBox.style.opacity = 0; document.body.classList.remove('playing', 'menu'); this.stage.classList.remove('mobile'); this.hud.style.display = 'none'; this.outBox.style.display = 'none'; }
  press(kind, extra = {}) { const I = this.I, A = this.arena(); if (!I || !A) return; I.q.push({ kind, t: A.time, ...extra }); }
  // Z-targeting: lock the foe nearest the view's centre line (third person) or the cursor (follow), within range
  lockToggle(cycle = false) {
    const I = this.I; if (!I) return;
    if (I.lock && !cycle) { I.lock = null; return; }
    const f = this.f, A = this.arena(), me = vflat(f.body.parts.pelvis.pos);
    const ref = this.viewFwd();
    const cands = A.foesOf ? A.foesOf(f) : [f.opponent].filter(Boolean);
    const sc = (o) => { const t = vsub(bodyPoint(o, me), me), d = vlen(t); if (d > PLAYER.lockD) return null; const c = d > 1e-3 ? vdot(t, ref) / d : 1; return { o, d, a: Math.atan2(t.x, t.z), s: d * 0.25 + 2 * (1 - c) + (o.down ? 2 : 0) }; };
    const list = cands.map(sc).filter(Boolean);
    if (!list.length) { I.lock = null; return; }
    if (cycle && I.lock) { // the next foe clockwise (as seen from above) from the current one
      const cur = list.find((x) => x.o === I.lock), a0 = cur ? cur.a : 0, rest = list.filter((x) => x.o !== I.lock);
      const turn = (x) => ((a0 - x.a) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      I.lock = rest.length ? rest.sort((x, y) => turn(x) - turn(y))[0].o : I.lock;
    } else I.lock = list.sort((x, y) => x.s - y.s)[0].o;
  }
  lockOn(o) { const I = this.I; if (I && o && o !== this.f && o.team !== this.f.team && !o.out) { I.lock = I.lock === o ? null : o; return true; } return false; }
  viewFwd() { const y = this.R.cam.yaw; return v3(-Math.sin(y), 0, -Math.cos(y)); }
  timeScale() { return (this.f && this.set.slow ? 0.5 : 1) * (this.stop > 0 ? 0.25 : 1); }
  // ---------------------------------------------------------------- devices
  bindKeys() {
    const typing = (e) => e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName);
    window.addEventListener('keydown', (e) => {
      if (!this.f || typing(e)) return;
      const k = e.code;
      if (['Space', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(k)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(k);
      if (k === 'Space') this.press('dodge');
      else if (k === 'KeyF') this.press('shoot');
      else if (k === 'KeyE') this.press('pickup');
      else if (k === 'KeyZ' || k === 'KeyQ') this.lockToggle();
      else if (k === 'Tab') this.lockToggle(true);
      else if (k === 'KeyC') this.cycleCam();
      else if (k === 'KeyM') this.toggleMenu();
      else if (k === 'KeyR') this.press('parry');
      else if (KEY_LINE[k]) this.press('strike', { line: KEY_LINE[k] });
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); if (this.I) this.I.block = false; });
  }
  // PC: left button a blow (its drag picks the line), right button (held) the shield or a parry; the mouse aims (follow
  // camera) or turns the view (third person; the pointer is captured when the page allows it)
  bindMouse() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => { if (this.f) e.preventDefault(); });
    c.addEventListener('mousedown', (e) => {
      if (!this.pcActive()) return;
      e.preventDefault();
      if (this.set.cam === 'tps' && !document.pointerLockElement && c.requestPointerLock) { try { const r = c.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (err) { /* (not allowed in this frame) */ } }
      if (e.button === 0) this.lmb = { x: e.clientX, y: e.clientY, dx: 0, dy: 0, fired: false };
      if (e.button === 2) { this.I.block = true; if (!this.f.puppet.hasShield()) this.press('parry'); }
    });
    window.addEventListener('mouseup', (e) => {
      if (!this.f) return;
      if (e.button === 0 && this.lmb) { if (!this.lmb.fired) this.press('strike', { line: lineOf(this.lmb.dx, this.lmb.dy, 14) }); this.lmb = null; }
      if (e.button === 2 && this.I) this.I.block = false;
    });
    window.addEventListener('mousemove', (e) => {
      const r = c.getBoundingClientRect();
      if (e.target === c || document.pointerLockElement === c) this.mouse = { x: (e.clientX - r.left) * c.width / r.width, y: (e.clientY - r.top) * c.height / r.height, t: performance.now() };
      if (!this.pcActive()) return;
      const locked = document.pointerLockElement === c;
      const mx = locked ? e.movementX : e.movementX, my = locked ? e.movementY : e.movementY;
      if (this.lmb) {
        this.lmb.dx += mx; this.lmb.dy += my;
        if (!this.lmb.fired && Math.hypot(this.lmb.dx, this.lmb.dy) >= 18) { this.lmb.fired = true; this.press('strike', { line: lineOf(this.lmb.dx, this.lmb.dy, 18) }); }
        return; // (the view holds still while a blow is drawn)
      }
      if (this.set.cam === 'tps' && (locked || e.target === c)) this.turnCam(mx * (locked ? 0.0035 : 0.006), my * (locked ? 0.0025 : 0.004));
    });
  }
  pcActive() { return !!(this.f && this.set.scheme === 'pc' && !this.f.out); }
  turnCam(dx, dy) { if (this.I && this.I.lock) return; this.camYaw -= dx; this.camPitch = Math.max(-0.05, Math.min(0.9, this.camPitch + dy)); this.R.cam.yaw -= this.set.cam === 'follow' ? dx : 0; }
  // one-finger drag on the view (mobile, or the page's own drag): orbit the view
  drag(dx, dy) { if (this.set.cam === 'tps') this.turnCam(dx * 0.008, dy * 0.005); else { this.R.cam.yaw -= dx * 0.01; this.R.cam.pitch = Math.max(0.35, Math.min(1.4, this.R.cam.pitch + dy * 0.005)); } }
  cycleCam() { this.set.cam = this.set.cam === 'follow' ? 'tps' : 'follow'; this.save(); if (this.f) { this.camYaw = this.f.puppet.root.yaw + Math.PI; if (this.set.cam === 'follow') this.R.cam.pitch = 0.65; } if (this.set.cam !== 'tps' && document.pointerLockElement) document.exitPointerLock(); this.syncHud(true); }
  // ---------------------------------------------------------------- mobile pad
  buildPad() {
    const pad = document.createElement('div'); pad.id = 'pad';
    pad.innerHTML = `<div id="stick"><div id="knob"></div></div>
      <div id="btns"><button id="bStrike" class="big">strike<small>swipe ↑ ← → ↓</small></button><button id="bBlock">block</button>
      <button id="bDodge">dodge</button><button id="bShoot">shoot</button><button id="bPick">pick up</button><button id="bLock">lock</button></div>`;
    this.stage.appendChild(pad); this.pad = pad;
    const stop = (e) => { e.stopPropagation(); };
    for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'wheel']) pad.addEventListener(ev, stop, { passive: ev !== 'touchstart' });
    pad.addEventListener('touchstart', (e) => { if (e.target !== pad) e.preventDefault(); }, { passive: false });
    const st = pad.querySelector('#stick'), knob = pad.querySelector('#knob');
    let sid = null;
    const stickAt = (e) => { const r = st.getBoundingClientRect(), R = r.width / 2; let x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R; const L = Math.hypot(x, y); if (L > 1) { x /= L; y /= L; } this.stick = { x, y }; knob.style.transform = `translate(${x * R * 0.6}px, ${y * R * 0.6}px)`; };
    st.addEventListener('pointerdown', (e) => { sid = e.pointerId; cap(st, e); stickAt(e); });
    st.addEventListener('pointermove', (e) => { if (e.pointerId === sid) stickAt(e); });
    const end = (e) => { if (e.pointerId !== sid) return; sid = null; this.stick = { x: 0, y: 0 }; knob.style.transform = ''; };
    st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
    const bs = pad.querySelector('#bStrike'); let sw = null;
    bs.addEventListener('pointerdown', (e) => { cap(bs, e); sw = { x: e.clientX, y: e.clientY, fired: false }; bs.classList.add('on'); });
    bs.addEventListener('pointermove', (e) => { if (!sw || sw.fired) return; const dx = e.clientX - sw.x, dy = e.clientY - sw.y; if (Math.hypot(dx, dy) >= 26) { sw.fired = true; this.press('strike', { line: lineOf(dx, dy, 26) }); } });
    const sEnd = () => { if (sw && !sw.fired) this.press('strike', { line: 'thrust' }); sw = null; bs.classList.remove('on'); };
    bs.addEventListener('pointerup', sEnd); bs.addEventListener('pointercancel', () => { sw = null; bs.classList.remove('on'); });
    const bb = pad.querySelector('#bBlock');
    bb.addEventListener('pointerdown', (e) => { cap(bb, e); if (this.I) { this.I.block = true; if (!this.f.puppet.hasShield()) this.press('parry'); } bb.classList.add('on'); });
    const bEnd = () => { if (this.I) this.I.block = false; bb.classList.remove('on'); };
    bb.addEventListener('pointerup', bEnd); bb.addEventListener('pointercancel', bEnd);
    const tap = (id, fn) => pad.querySelector(id).addEventListener('pointerdown', (e) => { e.preventDefault(); fn(); });
    tap('#bDodge', () => this.press('dodge')); tap('#bShoot', () => this.press('shoot')); tap('#bPick', () => this.press('pickup')); tap('#bLock', () => this.lockToggle());
  }
  // ---------------------------------------------------------------- HUD
  buildHud() {
    const h = document.createElement('div'); h.id = 'hud'; h.style.display = 'none';
    h.innerHTML = `<div id="hRow"><div id="hFig"><canvas id="hBody"></canvas><div id="hVit"></div></div><div id="hMain"><div id="hName"></div><div class="bar"><i id="hSta"></i></div><div class="bar bal"><i id="hBal"></i></div><div id="hInfo"></div>
      <div id="hBtns"><button id="hCam"></button><button id="hSlow"></button><button id="hMenu">menu</button><button id="hRel">release</button></div><div id="hHelp"></div></div></div>`;
    this.stage.appendChild(h); this.hud = h;
    const ob = document.createElement('div'); ob.id = 'outBox'; ob.style.display = 'none';
    ob.innerHTML = `<div id="oTxt"></div><button id="oNext">take the nearest comrade</button><button id="oRel">just watch</button>`;
    this.stage.appendChild(ob); this.outBox = ob;
    // v0.16b the foe I last hit: his body outline, the part struck and what it did (fades out after a few seconds)
    const fb = document.createElement('div'); fb.id = 'foeBox'; fb.style.opacity = 0;
    fb.innerHTML = `<div id="fName"></div><canvas id="fBody"></canvas><div id="fVit"></div><div id="fHit"></div>`;
    this.stage.appendChild(fb); this.foeBox = fb;
    for (const el of [h, ob]) for (const ev of ['pointerdown', 'mousedown', 'pointerup']) el.addEventListener(ev, (e) => e.stopPropagation());
    h.querySelector('#hCam').onclick = () => this.cycleCam();
    h.querySelector('#hSlow').onclick = () => { this.set.slow = !this.set.slow; this.save(); this.syncHud(true); };
    h.querySelector('#hRel').onclick = () => this.release();
    h.querySelector('#hMenu').onclick = () => this.toggleMenu();
    ob.querySelector('#oRel').onclick = () => this.release();
    ob.querySelector('#oNext').onclick = () => { const n = this.nearestComrade(); if (n) { const old = this.f; this.release(); this.take(n); void old; } else this.release(); };
  }
  // v0.16b while playing the menu, tabs and log under the view are hidden and the view fills the page; M or "menu" shows them
  toggleMenu() { if (!this.f) return; document.body.classList.toggle('menu'); this.onChange(); this.syncHud(true); }
  // the body outlines: mine always, the foe's for a few seconds after each of my hits (every frame: the struck part pulses)
  drawBodies() {
    const f = this.f; if (!f) return;
    const now = performance.now(), $ = (id) => this.hud.querySelector(id);
    drawBody($('#hBody'), f, this.meHit, now);
    const fh = this.foeHit, fb = this.foeBox;
    const age = fh ? (now - fh.t) / 1000 : 99, a = age < 4 ? 1 : Math.max(0, 1 - (age - 4) / 1.2);
    fb.style.opacity = a.toFixed(2);
    if (a <= 0) { if (fh) this.foeHit = null; return; }
    drawBody(fb.querySelector('#fBody'), fh.f, fh, now);
    if (now - (this.foeT ?? 0) > 150 || fh.dirty) {
      this.foeT = now; fh.dirty = false; const o = fh.f;
      fb.querySelector('#fName').innerHTML = `<b style="color:${o.forceColor || o.color}">${o.name}</b>${o.dead ? ' (dead)' : o.out ? ' (out)' : o.down ? ' (down)' : ''}`;
      fb.querySelector('#fVit').innerHTML = vitals(o);
      fb.querySelector('#fHit').innerHTML = hitHtml(fh);
    }
  }
  nearestComrade() {
    const f = this.f, A = this.arena(); if (!f || !A.alliesOf) return null;
    const me = f.body.parts.pelvis.pos;
    return A.alliesOf(f).filter((o) => canControl(o) && !o.out).sort((a, b) => vlen(vsub(a.body.parts.pelvis.pos, me)) - vlen(vsub(b.body.parts.pelvis.pos, me)))[0] || null;
  }
  syncHud(force = false) {
    const f = this.f; if (!f) return;
    const now = performance.now(); if (!force && now - (this.hudT ?? 0) < 120) return; this.hudT = now;
    const pp = f.puppet, I = this.I, $ = (id) => this.hud.querySelector(id);
    $('#hName').innerHTML = `<b style="color:${f.forceColor || f.color}">${f.name}</b> ${f.weapon ? f.weapon.def.short : 'unarmed'}${f.shield && !f.shield.dropped ? ' + ' + f.shield.def.name : ''}`;
    $('#hSta').style.width = Math.round(100 * Math.max(0, Math.min(1, pp.stamina))) + '%';
    $('#hBal').style.width = Math.round(100 * Math.max(0, Math.min(1, pp.stab ?? 1))) + '%';
    const x = pp.xbow, tg = I && (I.lock || (this.P && this.P.target));
    const bits = [];
    if (f.out) bits.push('<span class="bad">out of the fight</span>');
    else if (f.down) bits.push('<span class="warn">down: getting up…</span>');
    if (f.weapon && f.weapon.dropped) bits.push('<span class="warn">weapon dropped: ' + (this.set.scheme === 'pc' ? 'E' : 'pick up') + ' near it</span>');
    if (x && f.weapon && !f.weapon.dropped && f.weapon.def.ranged) bits.push(x.state === 'loaded' ? 'loaded' : x.state === 'aim' ? 'aiming…' : x.state === 'reload' ? `spanning ${Math.round(100 * (x.prog ?? 0) / f.weapon.def.ranged.reload)}%` : x.state);
    if (tg) bits.push(`${I.lock ? '🔒' : '→'} <b style="color:${tg.forceColor || tg.color}">${tg.name}</b>${tg.down ? ' (down)' : ''}`);
    $('#hInfo').innerHTML = bits.join(' · ');
    $('#hCam').textContent = this.set.cam === 'tps' ? 'camera: third person' : 'camera: follow';
    $('#hSlow').textContent = this.set.slow ? 'slow-mo: on' : 'slow-mo: off';
    $('#hMenu').textContent = document.body.classList.contains('menu') ? 'hide menu' : 'menu';
    $('#hVit').innerHTML = vitals(f);
    $('#hHelp').textContent = this.set.scheme === 'pc'
      ? (this.set.cam === 'tps' ? 'WASD move · mouse turns view · click stab, drag ↑←→↓ cut · right-hold block/parry · Space dodge · Shift run · Z lock · Tab next · F shoot · E pick up · C camera · M menu' : 'WASD move · mouse aims · click stab, drag ↑←→↓ cut · right-hold block/parry · Space dodge · Shift run · Z lock · Tab next · F shoot · E pick up · C camera · M menu')
      : 'stick moves (push to the rim to run) · strike: tap stabs, swipe cuts · tap a foe to lock · drag the view to turn it';
    this.pad.querySelector('#bShoot').style.display = f.weapon && f.weapon.def.ranged ? '' : 'none';
    this.pad.querySelector('#bPick').style.display = f.weapon && f.weapon.dropped ? '' : 'none';
    this.pad.querySelector('#bLock').classList.toggle('on', !!(I && I.lock));
    this.pad.querySelector('#bBlock').textContent = pp.hasShield() ? 'shield' : 'parry';
    if (f.out && !this.out) { this.out = true; this.outBox.querySelector('#oTxt').textContent = `${f.name} is out of the fight.`; this.outBox.querySelector('#oNext').style.display = this.nearestComrade() ? '' : 'none'; this.outBox.style.display = 'block'; }
  }
  // ---------------------------------------------------------------- each frame: devices -> input (before the sim steps)
  input() {
    const f = this.f, I = this.I; if (!f || !I) return;
    if (f.out) { I.mx = 0; I.mz = 0; return; }
    // the stick (WASD or the pad) in the view's frame: up is "into the screen"
    let sx = 0, sy = 0, run = false;
    if (this.set.scheme === 'pc') {
      const K = this.keys; sx = (K.has('KeyD') ? 1 : 0) - (K.has('KeyA') ? 1 : 0); sy = (K.has('KeyW') ? 1 : 0) - (K.has('KeyS') ? 1 : 0);
      const L = Math.hypot(sx, sy); if (L > 1) { sx /= L; sy /= L; }
      run = K.has('ShiftLeft') || K.has('ShiftRight');
      const turn = (K.has('ArrowRight') ? 1 : 0) - (K.has('ArrowLeft') ? 1 : 0); if (turn) { if (this.set.cam === 'tps') this.turnCam(turn * 0.04, 0); else this.R.cam.yaw -= turn * 0.03; }
    } else { sx = this.stick.x; sy = -this.stick.y; const L = Math.hypot(sx, sy); run = L > 0.95; if (L < 0.12) { sx = 0; sy = 0; } }
    const fw = this.viewFwd(), rt = v3(-fw.z, 0, fw.x);
    const mv = vadd(vscale(fw, sy), vscale(rt, sx));
    I.mx = mv.x; I.mz = mv.z; I.sprint = run;
    // facing: the lock is the brain's; else the mouse on the ground (follow camera, PC), else the auto target (mobile),
    // else the way I walk (third person, or no mouse yet)
    const me = vflat(f.body.parts.pelvis.pos), moving = vlen(mv) > 0.2;
    let face = null;
    if (this.set.scheme === 'pc' && this.set.cam === 'follow' && this.mouse) { const g = this.ground(this.mouse.x, this.mouse.y, f.puppet.gy ?? 0); if (g) { const d = vsub(vflat(g), me); if (vlen(d) > 0.25) face = Math.atan2(d.x, d.z); } }
    if (face == null && this.set.scheme === 'mobile' && this.P) { const t = this.P.autoTarget(moving ? vnorm(mv) : v3(Math.sin(f.puppet.root.yaw), 0, Math.cos(f.puppet.root.yaw))); if (t && vlen(vsub(bodyPoint(t, me), me)) < PLAYER.autoD) { const d = vsub(bodyPoint(t, me), me); face = Math.atan2(d.x, d.z); } }
    if (face == null && moving) face = Math.atan2(mv.x, mv.z);
    if (face == null && this.set.cam === 'tps' && this.set.scheme === 'pc' && !moving) face = this.lastFace; // (stand: keep facing)
    if (face != null) this.lastFace = face;
    I.face = face;
  }
  // the screen point (canvas pixels) on the ground plane y
  ground(px, py, y) {
    const c = this.R.cam, { eye, fwd, right, up } = c.basis(), h = this.canvas.height, w = this.canvas.width, F = (h / 2) / Math.tan(c.fov / 2);
    const d = vadd(fwd, vadd(vscale(right, (px - w / 2) / F), vscale(up, -(py - h / 2) / F)));
    if (d.y > -1e-3) return null;
    const t = (y - eye.y) / d.y; return vadd(eye, vscale(d, t));
  }
  // ---------------------------------------------------------------- impact feel (view only): shake, a short slow-down
  event(e) {
    const f = this.f; if (!f) return;
    // v0.16b body outlines: the part I struck on him (the blow, then its wound in the same step), or the part struck on me
    if ((e.type === 'blow' && (e.weapon || e.bash)) || (e.type === 'wound' && e.source !== 'ground')) {
      const now = performance.now();
      if (e.attacker === f && e.victim && e.victim !== f && e.victim.health) {
        const h = this.foeHit, same = h && h.f === e.victim && h.part === e.part && now - h.t < 60;
        if (e.type === 'blow' || !same) this.foeHit = { f: e.victim, part: e.part, energy: e.energy || 0, word: e.type === 'blow' ? 'no wound' : '', sev: 0, t: now, dirty: true };
        if (e.type === 'wound') { const w = this.foeHit; w.energy = e.energy || w.energy; w.word = hitWord(e.effects, e.severed, e.part); w.sev = e.severed || (e.effects || []).some((x) => !x.layer.armor && ['fracture', 'cutbone', 'tearOrgan', 'through'].includes(x.effect)); w.dirty = true; }
      } else if (e.victim === f && e.part) this.meHit = { part: e.part, t: now };
    }
    const mine = e.attacker === f || e.victim === f || e.who === f.name || e.by === f.name;
    if (!mine) return;
    if (e.type === 'blow' && (e.weapon || e.bash)) { const k = Math.log10(1 + Math.max(0, e.Jr || 0)); this.shake = Math.max(this.shake, 0.012 + 0.03 * k * (e.victim === f ? 1.4 : 1)); if (e.tier === 'down' || e.tier === 'stagger' || (e.Jr || 0) > 40) this.stop = Math.max(this.stop, 0.12); }
    else if (e.type === 'clashJ') this.shake = Math.max(this.shake, 0.015);
    else if (e.type === 'fall' && e.who === f.name) { this.shake = Math.max(this.shake, 0.05); this.stop = Math.max(this.stop, 0.2); }
  }
  // ---------------------------------------------------------------- the cameras (after the sim has stepped)
  camera(dt) {
    const f = this.f, c = this.R.cam; if (!f) return;
    this.stop = Math.max(0, this.stop - dt);
    const P = f.body.parts, hs = f.body.hs ?? 1, I = this.I, me = vflat(P.pelvis.pos);
    const tgt = I && (I.lock || (this.P && this.P.target));
    const k = Math.min(1, dt * 5), z = this.R.zoom ?? 1;
    if (this.set.cam === 'tps') {
      // over the shoulder. Locked (Z-targeting): the view swings behind me on the line to him and frames us both
      const lock = I && I.lock && !I.lock.out ? I.lock : null;
      const narrow = Math.max(1, 0.75 * this.canvas.height / Math.max(1, this.canvas.width)); // (a phone held upright sees less across)
      let focus = vadd(P.chest.pos, v3(0, 0.3 * hs, 0)), dist = 3.3 * hs * z * narrow, pitch = this.camPitch;
      if (lock) {
        const tp = bodyPoint(lock, me), d = vsub(me, tp), L = vlen(d);
        if (L > 1e-3) this.camYaw += wrap(Math.atan2(d.x, d.z) - this.camYaw) * Math.min(1, dt * 6);
        focus = vadd(vscale(focus, 0.7), vscale(v3(tp.x, lock.body.parts.chest.pos.y, tp.z), 0.3));
        dist = Math.max(3.3 * hs, 1.8 * hs + 0.6 * L) * z * narrow; pitch = 0.28;
      } else if (f.out || f.down) { dist = 3.2 * hs * z; pitch = 0.45; }
      const yaw = this.camYaw, right = v3(Math.cos(yaw), 0, -Math.sin(yaw)); // (the view's right when the eye is at +yaw)
      const sh = vscale(right, 0.5 * hs / narrow); // (over the right shoulder: he stands left of centre)
      c.yaw += wrap(yaw - c.yaw) * Math.min(1, dt * 12); c.pitch += (pitch - c.pitch) * k;
      c.target = vadd(c.target, vscale(vsub(vadd(focus, sh), c.target), Math.min(1, dt * 10)));
      c.dist += (dist - c.dist) * k;
    } else {
      // follow: centred a little ahead (toward the mouse / my target), wider when a crowd, archers or a charge are near
      const A = this.arena(), foes = A.foesOf ? A.foesOf(f) : [];
      let near = 0, ranged = false, charge = false;
      for (const o of foes) {
        const d = vlen(vsub(bodyPoint(o, me), me));
        if (d < 6 && !o.down) near++;
        if (o.puppet.xbow && o.puppet.xbow.state === 'aim' && o.puppet.xbow.target === f) ranged = true;
        if (o.creature && d < 14 && vlen(vflat(o.puppet.root.v)) > 2.2) charge = true;
      }
      let ahead = v3(Math.sin(f.puppet.root.yaw) * 0.8, 0, Math.cos(f.puppet.root.yaw) * 0.8);
      let sep = 0;
      if (tgt && !tgt.out) { const t = vsub(bodyPoint(tgt, me), me); sep = vlen(t); if (sep < 8) { ahead = vscale(t, 0.4); const aL = vlen(ahead); if (aL > 1.2) ahead = vscale(ahead, 1.2 / aL); } }
      const narrow = Math.max(1, 0.8 * this.canvas.height / Math.max(1, this.canvas.width));
      const want = Math.max(6 + 0.7 * Math.min(near, 6) + (ranged ? 3 : 0) + (charge ? 4 : 0), sep < 8 ? 2 + 1.3 * sep : 0) * hs * z * narrow;
      const goal = v3(me.x + ahead.x, 0.9 * hs + (f.puppet.gy ?? 0), me.z + ahead.z);
      c.target = vadd(c.target, vscale(vsub(goal, c.target), Math.min(1, dt * 4)));
      c.dist += (want - c.dist) * Math.min(1, dt * 1.5);
    }
    // shake (decays in ~0.25 s)
    if (this.shake > 0.001) { const s = this.shake, t = performance.now() / 1000; c.target = vadd(c.target, v3(Math.sin(t * 71) * s, Math.sin(t * 53 + 1) * s * 0.7, Math.cos(t * 67) * s)); this.shake *= Math.max(0, 1 - dt * 9); }
  }
  // the lock reticle and my target marker (drawn over the scene)
  overlay(ctx, proj) {
    const f = this.f; if (!f) return;
    this.drawBodies();
    const I = this.I, tg = I && (I.lock || (this.P && this.P.target));
    if (tg && !tg.out) {
      const h = tg.body.parts.chest.pos, s = proj(h); if (s) {
        const r = Math.max(8, 0.32 * s.s);
        ctx.strokeStyle = I.lock ? '#ff5a3a' : 'rgba(255,230,160,0.6)'; ctx.lineWidth = I.lock ? 2.5 : 1.5;
        ctx.beginPath();
        for (let q = 0; q < 4; q++) { const a = q * Math.PI / 2 + Math.PI / 4; ctx.moveTo(s.x + Math.cos(a) * r, s.y + Math.sin(a) * r); ctx.lineTo(s.x + Math.cos(a) * r * 0.55, s.y + Math.sin(a) * r * 0.55); }
        ctx.stroke();
        if (I.lock) { ctx.beginPath(); ctx.arc(s.x, s.y, 3, 0, 7); ctx.fillStyle = '#ff5a3a'; ctx.fill(); }
      }
    }
    // my own marker: a ring at the feet in my colour, an arrow the way I face
    const T = f.world.terrain, gh = (x, z) => 0.01 + (T ? T.h(x, z) : 0); // (v0.15 on the ground there)
    const p = f.body.parts.pelvis.pos, g = proj(v3(p.x, gh(p.x, p.z), p.z)), yaw = f.puppet.root.yaw, ax = p.x + Math.sin(yaw) * 0.7, az = p.z + Math.cos(yaw) * 0.7, a = proj(v3(ax, gh(ax, az), az));
    if (g) { ctx.strokeStyle = '#7dff9a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(g.x, g.y, 0.42 * g.s, 0.19 * g.s, 0, 0, 7); ctx.stroke(); if (a) { ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(a.x, a.y); ctx.stroke(); } }
  }
}
