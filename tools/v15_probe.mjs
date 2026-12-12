// v0.15 terrain probe: N fights of a scenario on each land; per land: ends, falls by cause (ledge falls), charges
// stopped by banks, glitches, CPU, how well planted feet sit on the ground, get-ups, path searches, stuck men
// (standing, foe alive > 3 m away, not moving for 3 s), ground drains (rubble trips, mud).
// Usage: node tools/v15_probe.mjs SCENARIO [lands=flat,hills,...] [n=3] [secs=30] [seed0=1]
import { SCENARIOS6, LAND } from '../src/v6/sim6.js';
const [scn = '5v5', lands = 'flat,hills,hill,hillside,ditch,ledge,rough,rugged', n = 3, secs = 30, s0 = 1] = process.argv.slice(2);
for (const land of lands.split(',')) {
  LAND.kind = land;
  const R = { land, ends: 0, tEnd: 0, falls: {}, banks: 0, glitches: 0, cpu: 0, footErr: 0, footMax: 0, footN: 0, getups: 0, getupFails: 0, paths: 0, stuckS: 0, groundDrain: 0, kills: 0, upS: 0 };
  for (let seed = +s0; seed < +s0 + +n; seed++) {
    const A = SCENARIOS6[scn](seed), T = A.world.terrain;
    let li = 0; const w0 = performance.now(); const still = new Map();
    while (A.time < +secs && !A.over) {
      A.step();
      while (li < A.log.length) {
        const e = A.log[li++];
        if (e.type === 'fall') { const k = e.why + (e.how ? ':' + e.how : ''); R.falls[k] = (R.falls[k] ?? 0) + 1; }
        if (e.type === 'bank') R.banks++;
        if (e.type === 'getup') R.getups++;
        if (e.type === 'getupFail') R.getupFails++;
        if (e.type === 'kill') R.kills++;
      }
      if (A.frame % 12 === 0) for (const f of A.fighters) {
        if (f.out || f.down) { still.delete(f); continue; }
        R.upS += 12 * A.dt;
        const pp = f.puppet;
        if (!f.mount) for (const s of ['L', 'R']) {
          if (pp.feet[s].step) continue;
          const b = f.body.parts['foot' + s], g = T ? T.h(b.pos.x, b.pos.z) : 0;
          // the foot box's lowest corner above the ground under it
          let lo = Infinity; const he = b.shape.he || { x: 0.05, y: 0.04, z: 0.12 };
          for (let i = 0; i < 8; i++) { const p = b.worldPoint({ x: i & 1 ? he.x : -he.x, y: i & 2 ? he.y : -he.y, z: i & 4 ? he.z : -he.z }); lo = Math.min(lo, p.y - (T ? T.h(p.x, p.z) : 0)); }
          R.footErr += Math.abs(lo); R.footMax = Math.max(R.footMax, Math.abs(lo)); R.footN++;
        }
        const o = f.opponent, d = o && !o.out ? Math.hypot(o.body.parts.pelvis.pos.x - f.body.parts.pelvis.pos.x, o.body.parts.pelvis.pos.z - f.body.parts.pelvis.pos.z) : 0;
        const v = Math.hypot(pp.root.v.x, pp.root.v.z);
        if (d > 3 && v < 0.05 && !(pp.xbow && pp.xbow.state !== 'loaded')) { still.set(f, (still.get(f) ?? 0) + 12 * A.dt); if (still.get(f) > 3) R.stuckS += 12 * A.dt; } else still.delete(f);
      }
    }
    for (const f of A.fighters) { R.paths += (f.brain && f.brain.tpath && f.brain.tpath.paths) || 0; R.groundDrain += f.puppet.groundDrain ?? 0; }
    R.cpu += (performance.now() - w0) / 1000 / A.time / +n;
    R.glitches += A.glitches ?? 0;
    if (A.over) { R.ends++; R.tEnd += A.time; }
  }
  console.log(JSON.stringify({ ...R, tEnd: R.ends ? +(R.tEnd / R.ends).toFixed(1) : null, cpu: +R.cpu.toFixed(2), footErr: +(R.footErr / Math.max(1, R.footN) * 100).toFixed(1) + 'cm', footMax: +(R.footMax * 100).toFixed(0) + 'cm', footN: undefined, stuckS: +R.stuckS.toFixed(1), groundDrain: +R.groundDrain.toFixed(2), upS: Math.round(R.upS) }));
}
