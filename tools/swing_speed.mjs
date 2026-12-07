// Swing speed: shadow-sparring against a bodiless dummy 1.1 m ahead; peak speed of each weapon's
// striking point (the sweet spot) during the strike phase, per attack. Real reference: sword cuts
// ~12-20 m/s at the last third, mace head ~10-15 m/s. Usage: node tools/swing_speed.mjs [seeds] [secs]
import { Arena } from '../src/sim.js';
import { Brain } from '../src/combat.js';
import { v3, vadd, vscale, vsub, vlen, vdot, qrot } from '../src/math.js';
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 4), secs = +(process.argv[3] || 20);
const pk = {}; let falls = 0;
for (let seed = 1; seed <= n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  for (const f of A.fighters) {
    const p = f.body.parts.pelvis.pos, fw = v3(Math.sin(f.spawnYaw), 0, Math.cos(f.spawnYaw));
    const parts = {};
    for (const [k, y] of Object.entries({ pelvis: 0.95, abdomen: 1.1, chest: 1.3, head: 1.6, upperArmL: 1.3, upperArmR: 1.3, thighL: 0.7, thighR: 0.7, shinL: 0.3 })) parts[k] = { pos: v3(p.x + fw.x * 1.1, y, p.z + fw.z * 1.1) };
    f.opponent = { name: 'dummy', out: false, down: false, body: { parts }, brain: null, ctrl: { debug: { cpOut: 0 }, mode: 'stand' } };
  }
  const cur = new Map();
  for (let i = 0; i < 240 * secs; i++) {
    A.step();
    for (const f of A.fighters) {
      const act = f.brain.action;
      if (act && act.def.kind === 'swing' && act.phase === 'strike') {
        const w = f.weapon, b = w.bodies[0], ax = qrot(b.q, v3(0, 0, 1));
        const pt = vadd(f.body.parts.handR.pos, vscale(ax, w.def.sweet));
        const vv = b.pointVel(vsub(pt, b.pos)), v = vlen(vv);
        const c = cur.get(f) || { name: `${w.kind}:${act.name}`, v: 0, al: 0 };
        // edge alignment at the fastest moment: |cos| between the travel direction (across the blade) and the edge axis
        if (v > c.v) { const ey = qrot(b.q, v3(0, 1, 0)), ex = qrot(b.q, v3(1, 0, 0)); const ce = Math.abs(vdot(vv, ey)), cx = Math.abs(vdot(vv, ex)); c.al = ce / Math.max(Math.hypot(ce, cx), 1e-6); c.v = v; }
        cur.set(f, c);
      } else if (cur.get(f)) { const c = cur.get(f); (pk[c.name] ??= []).push(c.v); (pk[c.name].al ??= []).push(c.al); cur.delete(f); }
      if (f.down && !f._d) { falls++; } f._d = f.down;
    }
  }
}
for (const [k, a] of Object.entries(pk)) { a.sort((x, y) => x - y); console.log(k.padEnd(18), `n ${a.length}`, `median ${a[a.length >> 1].toFixed(1)} m/s`, `max ${a[a.length - 1].toFixed(1)}`, `edge-on ${a.al ? (a.al.filter((x) => x > 0.7).length + '/' + a.al.length) : '-'}`); }
console.log('falls', falls);
