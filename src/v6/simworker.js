// v0.17 the sim worker: steps the real arena on its own thread and posts snapshots (mirror.js) for the page to draw.
// The page's copy of the bundle starts it from a blob: URL; in the worker the page's own code (main6.js) never runs.
// Pacing: the sim keeps to real time x the page's rate (speed button, player slow motion, hit stop); when it can't keep
// up it runs slower (slow motion) instead of piling up a backlog. Player input arrives as messages.
import { buildArena, buildPrint, MirrorSrc, stateHash } from './mirror.js';
import { takeOver, release } from './player.js';

const TICK = 1000 / 120; // ms between ticks when the sim is ahead (about 120 snapshots a second at most)
const SLICE = 12; // ms of stepping before a snapshot goes out even if the sim is behind
const BACKLOG = 0.05; // s of sim time it may owe before the rest is dropped (it then runs in slow motion)

export function workerMain() {
  let A = null, src = null, gen = 0, rate = 1, paused = false, acc = 0, last = 0, forces = true;
  let scheduled = false, stepMs = 0, steps = 0, acks = [];
  const ch = new MessageChannel();
  ch.port1.onmessage = () => tick();
  const schedule = (ms) => { if (scheduled) return; scheduled = true; if (ms <= 0) ch.port2.postMessage(0); else setTimeout(tick, ms); };
  const post = () => {
    const s = src.snap(forces);
    s.gen = gen; const pf = A.fighters.find((f) => f.player); s.pstats = pf ? { ...pf.player.stats } : null; s.acks = acks; acks = []; s.stepMs = stepMs; s.steps = steps; s.sent = performance.now(); stepMs = 0; steps = 0;
    postMessage(s, [s.pose.buffer, s.fv.buffer, s.bolts.buffer]);
  };
  function tick() {
    scheduled = false; if (!A) return;
    const now = performance.now();
    if (!paused) acc += Math.min(0.25, (now - last) / 1000) * rate;
    last = now;
    let n = 0; const t0 = now;
    try { while (acc >= A.dt && performance.now() - t0 < SLICE) { A.step(); acc -= A.dt; n++; } } catch (err) { postMessage({ type: 'error', gen, msg: String(err && err.stack || err) }); A = null; return; }
    if (acc > BACKLOG) acc = BACKLOG;
    if (n) { stepMs += performance.now() - t0; steps += n; post(); }
    schedule(acc >= A.dt ? 0 : Math.max(TICK - (performance.now() - now), 0.5));
  }
  self.onmessage = (ev) => {
    const m = ev.data;
    try {
      if (m.cmd === 'start') {
        gen = m.gen; A = buildArena(m.spec); src = new MirrorSrc(A); acc = 0; last = performance.now();
        postMessage({ type: 'built', gen, print: buildPrint(A) });
        post(); schedule(0);
      } else if (!A) return;
      else if (m.cmd === 'ctl') { paused = !!m.paused; rate = m.rate ?? rate; if (m.forces != null) forces = !!m.forces; if (!paused) schedule(0); }
      else if (m.cmd === 'take') { const f = A.fighters[m.i]; if (f && !f.player) takeOver(f); A.playerName = f && f.name; }
      else if (m.cmd === 'hash') postMessage({ type: 'hash', gen, frame: A.frame, time: A.time, hash: stateHash(A) }); // (replay checks)
      else if (m.cmd === 'release') { const f = A.fighters[m.i]; if (f) release(f); }
      else if (m.cmd === 'input') {
        const f = A.fighters[m.i], P = f && f.player; if (!P) return;
        const I = P.input, x = m.I;
        I.mx = x.mx; I.mz = x.mz; I.sprint = x.sprint; I.face = x.face; I.block = x.block; I.lock = x.lock != null ? A.fighters[x.lock] : null;
        for (const p of x.q) I.q.push({ ...p, t: A.time }); // (pressed now: stamped with the worker's sim time)
        if (m.id != null) acks.push({ id: m.id, t: A.time }); // (input lag measurement: shown once the page reaches t)
      }
    } catch (err) { postMessage({ type: 'error', gen, msg: String(err && err.stack || err) }); }
  };
}
