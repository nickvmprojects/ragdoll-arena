// Stance / footwork probe (v0.5f). Two brained fighters duel for SECS s per seed. Measures, per weapon:
//  - the guard actually held: front-to-back stagger (lead foot ahead = +), side width, pelvis height,
//    knee bend (deg), trunk lean (deg), while both are up, no attack, both feet down
//  - steps: count by kind (deliberate / catch / walking / fixed / kick), and for forward lead-foot
//    steps whether the rear foot followed within 1 s (passing or gathering) or not
//  - closing: mean closing speed while the brain wants to close and no attack runs
//  - "out of stance": share of guard time the feet are > 0.08 hs from their stance places
// Usage: node tools/stance_probe.mjs [seeds=4] [secs=40]   (SEED0, TUNE, BRAIN, JSONOUT)
import { Arena } from '../src/sim.js';
import { Brain } from '../src/combat.js';
import { Controller } from '../src/controller.js';
import { v3, vsub, vdot, vlen, vflat, qrot, vnorm } from '../src/math.js';
if (process.env.TUNE) Controller.tune = JSON.parse(process.env.TUNE);
if (process.env.BRAIN) Object.assign(Brain, JSON.parse(process.env.BRAIN));
const n = +(process.argv[2] || 4), secs = +(process.argv[3] || 40), s0 = +(process.env.SEED0 || 1);
const W = {};
const acc = (k) => (W[k] ??= { gt: 0, stag: 0, wid: 0, pel: 0, knee: 0, lean: 0, off: 0, steps: {}, fwdLead: 0, followed: 0, passes: 0, closeT: 0, closeD: 0, hover: 0, after: {}, falls: 0, atk: 0 });
const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, vdot(vnorm(a), vnorm(b))))) * 180 / Math.PI;
for (let seed = s0; seed < s0 + n; seed++) {
  const A = new Arena(seed, { fighters: 2 });
  const st = A.fighters.map(() => ({ sw: null, info: null, lastFwdLead: null }));
  let li = 0;
  for (let i = 0; i < secs * 240; i++) {
    A.step();
    while (li < A.log.length) { const e = A.log[li++]; if (e.type === 'attempt') { const f = A.fighters.find((x) => x.name === e.who); acc(f.weapon ? f.weapon.kind : 'none').atk++; } }
    const dt = 1 / 240;
    A.fighters.forEach((f, k) => {
      const c = f.ctrl, P = f.body.parts, hs = f.body.hs, R = acc(f.weapon ? f.weapon.kind : 'none'), S = st[k];
      if (f.down) { S.sw = null; return; }
      const fwd = v3(Math.sin(c.yaw), 0, Math.cos(c.yaw)), left = v3(Math.cos(c.yaw), 0, -Math.sin(c.yaw));
      const lead = c.stance.lead, rear = lead === 'L' ? 'R' : 'L';
      // step bookkeeping
      if (c.swing !== S.sw) {
        if (S.sw && S.info) {
          const s = S.sw, d = vsub(vflat(P[`foot${s.side}`].pos), S.info.start);
          const kind = s.kick ? 'kick' : s.catch ? 'catch' : s.deliberate ? 'delib' : s.fixedEnd || S.info.fixed ? 'fixed' : 'walk';
          R.steps[kind] = (R.steps[kind] || 0) + 1;
          const fw = vdot(d, fwd) / hs;
          if (S.afterLead) { const key = (s.side === lead ? 'lead-' : 'rear-') + kind; R.after[key] = (R.after[key] || 0) + 1; S.afterLead = false; }
          if (s.side === lead && fw > 0.05) S.afterLead = true;
          if (s.side === lead && fw > 0.05) { R.fwdLead++; S.lastFwdLead = A.time; }
          else if (s.side === rear && fw > 0.05 && S.lastFwdLead !== null && A.time - S.lastFwdLead < 1.0) { R.followed++; S.lastFwdLead = null; }
          if (s.side === rear && fw > 0.25) R.passes++;
        }
        S.sw = c.swing; S.info = c.swing ? { start: vflat(P[`foot${c.swing.side}`].pos), fixed: !!c.swing.fixedEnd } : null;
      }
      const opp = f.opponent, act = f.brain.action;
      if (opp && !opp.down && c.closing && !act) { R.closeT += dt; R.closeD += dt * vdot(vflat(vsub(P.pelvis.pos, c._pp ?? P.pelvis.pos)), vnorm(vflat(vsub(opp.body.parts.pelvis.pos, P.pelvis.pos)))) / dt; }
      c._pp = P.pelvis.pos;
      if (i % 6) return;
      if (!opp || opp.down || act || c.mode !== 'stand') return;
      if (c.gndT.L > 0.08 || c.gndT.R > 0.08) R.hover += 6 * dt;
      const g = 6 * dt; R.gt += g;
      const fl = vflat(P[`foot${lead}`].pos), fr = vflat(P[`foot${rear}`].pos), d = vsub(fl, fr);
      R.stag += g * vdot(d, fwd) / hs; R.wid += g * Math.abs(vdot(d, left)) / hs; R.pel += g * P.pelvis.pos.y / hs;
      let kn = 0; for (const s of ['L', 'R']) kn += ang(qrot(P[`thigh${s}`].q, v3(0, 1, 0)), qrot(P[`shin${s}`].q, v3(0, 1, 0)));
      R.knee += g * kn / 2;
      const up = qrot(P.chest.q, v3(0, 1, 0)); R.lean += g * Math.atan2(vdot(up, fwd), up.y) * 180 / Math.PI;
      const ideal = c.idealFeet(v3((fl.x + fr.x) / 2, 0, (fl.z + fr.z) / 2), c.yaw);
      if (Math.max(vlen(vsub(ideal.L, vflat(P.footL.pos))), vlen(vsub(ideal.R, vflat(P.footR.pos)))) > 0.08 * hs) R.off += g;
    });
  }
  for (const f of A.fighters) acc(f.weapon ? f.weapon.kind : 'none').falls += f.falls ?? 0;
}
const out = {};
for (const [k, R] of Object.entries(W)) out[k] = { guardS: +R.gt.toFixed(0), stagger: +(R.stag / R.gt).toFixed(3), width: +(R.wid / R.gt).toFixed(3), pelvis: +(R.pel / R.gt).toFixed(3), knee: +(R.knee / R.gt).toFixed(1), lean: +(R.lean / R.gt).toFixed(1), offPct: Math.round(100 * R.off / R.gt), hoverPct: Math.round(100 * R.hover / R.gt), steps: R.steps, fwdLead: R.fwdLead, followed: R.followed, passes: R.passes, after: R.after, closeS: +R.closeT.toFixed(0), closeV: +(R.closeD / Math.max(R.closeT, 1e-9)).toFixed(3), falls: R.falls, atk: R.atk };
console.log(JSON.stringify(out));
