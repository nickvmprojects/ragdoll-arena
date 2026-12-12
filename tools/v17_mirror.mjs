// v0.17 mirror check (headless): the worker's side (the real arena + MirrorSrc) and the page's side (a never-stepped
// copy + Mirror) in one process. At each check time the page side is shown exactly at the snapshot's time, and both are
// drawn through a recording canvas: every draw call and its arguments must match (the picture is identical), as must the
// body panel, the kill list and the log lines. Also checks that the real arena replays bit-identically with and without
// snapshots being taken (taking them must not touch the sim).
// Usage: node tools/v17_mirror.mjs [secs=20] [scenarios]
import { buildArena, buildPrint, MirrorSrc, Mirror } from '../src/v6/mirror.js';
import { Renderer } from '../src/render.js';
import { renderBody } from '../src/integrity.js';
import { drawBody, vitals } from '../src/v6/hudbody.js';
globalThis.window ??= { devicePixelRatio: 1 }; // (hudbody reads the pixel ratio)
// (v16_bench's hash, copied: importing it would run the bench)
function stateHash(A) {
  const f = new Float64Array(1), u = new Uint32Array(f.buffer); let h = 0x811c9dc5;
  const mix = (x) => { f[0] = x; h = Math.imul(h ^ u[0], 16777619); h = Math.imul(h ^ u[1], 16777619); };
  for (const b of A.world.bodies) { for (const v of [b.pos, b.vel, b.angVel]) { mix(v.x); mix(v.y); mix(v.z); } const q = b.q; mix(q.x); mix(q.y); mix(q.z); mix(q.w); }
  return (h >>> 0).toString(16) + ':' + A.log.length;
}

const [secs = '20', only = ''] = process.argv.slice(2);
const SPECS = {
  duel: { scenario: 'duel', seed: 3 }, '8v8x': { scenario: '8v8x', seed: 1 }, rugged: { scenario: '8v8x', seed: 2, land: 'rugged' },
  bestiary: { scenario: 'bestiary', seed: 1 }, heroes: { scenario: 'heroes', seed: 4 }, pavises: { scenario: 'pavises', seed: 1 },
  '12v12': { scenario: 'custom', seed: 5, sides: [{ n: 12, kit: 'mixedX' }, { n: 12, kit: 'mixed' }] },
};
function recCtx() {
  const calls = [];
  const ctx = new Proxy({}, {
    get(t, k) { if (k === '__calls') return calls; if (k in t) return t[k]; return (...a) => { calls.push([k, ...a.map((x) => typeof x === 'object' ? '[o]' : x)]); return { addColorStop() {}, width: 10 }; }; },
    set(t, k, v) { t[k] = v; calls.push([k + '=', typeof v === 'object' ? '[o]' : v]); return true; },
  });
  return ctx;
}
let bad = 0;
for (const [name, spec] of Object.entries(SPECS)) {
  if (only && !only.split(',').includes(name)) continue;
  const A = buildArena(spec), S = buildArena(spec);
  if (buildPrint(A) !== buildPrint(S)) { console.log(name, 'BUILD PRINT DIFFERS'); bad++; continue; }
  const src = new MirrorSrc(A), M = new Mirror(S);
  const ref = buildArena(spec); // stepped without snapshots: must stay bit-identical to A
  let diffs = 0, checks = 0, first = '', lines = 0;
  const end = +secs;
  const shown = [];
  while (A.time < end) {
    for (let i = 0; i < 4; i++) { A.step(); ref.step(); }
    M.push(structuredClone(src.snap(true)));
    for (const e of M.show(A.time)) shown.push(e);
    if (A.frame % 120 === 0) {
      checks++;
      const dr = (ar) => { const c = recCtx(); const R = new Renderer({ getContext: () => c, width: 800, height: 600 }); R.showForces = true; R.follow(ar, 10); R.draw(ar); return c.__calls; };
      const ca = dr(A), cs = dr(S);
      // (numbers may differ by float32 rounding of the poses: 0.05 px, or 0.2% inside colour strings)
      const near = (p, q) => Math.abs(p - q) <= 0.05 + 1e-5 * Math.abs(p);
      const sameV = (p, q) => {
        if (typeof p === 'number' && typeof q === 'number') return near(p, q);
        if (typeof p === 'string' && typeof q === 'string' && p !== q) { const rx = /-?\d+\.?\d*(e-?\d+)?/g, np = p.match(rx) || [], nq = q.match(rx) || []; return p.replace(rx, '#') === q.replace(rx, '#') && np.length === nq.length && np.every((x, i) => Math.abs(+x - +nq[i]) <= 0.002 * Math.max(1, Math.abs(+x))); }
        return p === q;
      };
      const sameC = (x, y) => x.length === y.length && x.every((p, j) => sameV(p, y[j]));
      let d = '', at = -1;
      for (let i = 0; i < Math.min(ca.length, cs.length); i++) if (!sameC(ca[i], cs[i])) { at = i; break; }
      if (at < 0 && ca.length !== cs.length) at = Math.min(ca.length, cs.length);
      if (at >= 0) d = `call ${at} of ${ca.length}/${cs.length}\n  A: ${ca.slice(Math.max(0, at - 4), at + 3).join(' | ')}\n  S: ${cs.slice(Math.max(0, at - 4), at + 3).join(' | ')}`;
      const open = new Set(A.fighters.slice(0, 3).flatMap((f) => [`${f.name}:chest`, `${f.name}:head`, `${f.name}:forearmR`]));
      if (!d) { const ba = renderBody(A, open), bs = renderBody(S, open); if (ba !== bs) { let j = 0; while (ba[j] === bs[j]) j++; d = 'body panel: ' + ba.slice(j - 60, j + 40) + ' VS ' + bs.slice(j - 60, j + 40); } }
      // the takeover HUD (v0.16b): body outline and vitals line of every fighter, and the stamina and balance bars
      if (!d) for (let i = 0; i < A.fighters.length && !d; i++) {
        const a = A.fighters[i], s = S.fighters[i], hud = (f) => { const c = recCtx(); drawBody({ getContext: () => c, width: 60, height: 112, style: {} }, f, null, 0); return JSON.stringify(c.__calls) + vitals(f) + f.puppet.stamina?.toFixed(4) + f.puppet.stab?.toFixed(4); };
        if (hud(a) !== hud(s)) d = `${a.name} HUD`;
      }
      if (!d) for (let i = 0; i < A.fighters.length; i++) { const a = A.fighters[i], s = S.fighters[i]; for (const k of ['kills', 'ffKills', 'out', 'down', 'dead', 'reserve', 'frozen']) if (+(a[k] ?? 0) !== +(s[k] ?? 0)) { d = `${a.name}.${k} ${a[k]} vs ${s[k]}`; break; } if (!d && String(a.victims) !== String(s.victims)) d = `${a.name}.victims`; if (!d && (a.killedBy?.name ?? null) !== (s.killedBy?.name ?? null)) d = `${a.name}.killedBy`; if (d) break; }
      if (d) { diffs++; if (!first) first = `t=${A.time.toFixed(2)} ${d}`; }
    }
  }
  // the log lines arrived, in order, with fighters mapped to the mirror's fighters
  lines = shown.length;
  let logBad = lines !== A.log.length ? `log ${lines} vs ${A.log.length}` : '';
  if (!logBad) for (let i = 0; i < lines; i++) { const a = A.log[i], s = shown[i]; if (a.text !== s.text || (a.victim && a.victim.name !== s.victim?.name) || (a.attacker && a.attacker.name !== s.attacker?.name)) { logBad = `log line ${i}`; break; } }
  const same = stateHash(A) === stateHash(ref);
  const ok = !diffs && !logBad && same;
  if (!ok) bad++;
  console.log(name.padEnd(9), ok ? 'OK ' : 'BAD', `${checks} pictures, ${diffs} differ${first ? ' (first ' + first + ')' : ''}; ${lines} log lines${logBad ? ' ' + logBad : ''}; lost values ${src.lost}; replay ${same ? 'identical' : 'DIFFERS'}`);
}
process.exit(bad ? 1 : 0);
