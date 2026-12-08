// v0.6 look-and-feel metrics (Nick's v0.6a report, Dec 8): numbers for what he sees in the live build.
//  1. walking into the blade: time a fighter's head/neck/trunk touches the opponent's weapon while that weapon
//     is not swinging at him (no active blow), and time the opponent's point is within 0.25 m of his face;
//  2. arms: time a hand is behind the back (behind the chest's frontal plane), time his own weapon touches his
//     own trunk/head/upper arms (armpit, behind the back), and how fast the forearms whip around
//     relative to the chest while just standing on guard (flailing);
//  3. stance: on guard (no move, no step), knee bend, pelvis bob and sway, how much the weight shifts between
//     the feet, and steps per minute while holding.
// All fields are sums so the parallel probe can add them up; rates() turns them into readable numbers.
import { qrot, qconj, qmul, qtoRotVec, vsub, vadd, vscale, vlen, vdot, clamp, v3 } from '../src/math.js';

const Za = v3(0, 0, 1);
const seg = (b) => {
  const s = b.shape.proxy ?? b.shape, a = qrot(b.q, s.axis ?? Za), hl = s.hl ?? 0;
  return [vsub(b.pos, vscale(a, hl)), vadd(b.pos, vscale(a, hl)), s.r ?? 0.05];
};
function segDist(p1, q1, p2, q2) {
  const d1 = vsub(q1, p1), d2 = vsub(q2, p2), r = vsub(p1, p2), a = vdot(d1, d1), e = vdot(d2, d2), f = vdot(d2, r);
  let s = 0, t = 0;
  if (a < 1e-9 && e < 1e-9) return vlen(r);
  if (a < 1e-9) t = clamp(f / e, 0, 1);
  else {
    const c = vdot(d1, r);
    if (e < 1e-9) s = clamp(-c / a, 0, 1);
    else {
      const b = vdot(d1, d2), den = a * e - b * b;
      s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0; t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  return vlen(vsub(vadd(p1, vscale(d1, s)), vadd(p2, vscale(d2, t))));
}
const gap = (b1, b2) => { const [a1, e1, r1] = seg(b1), [a2, e2, r2] = seg(b2); return segDist(a1, e1, a2, e2) - r1 - r2; };
export const tipOf = (w) => { const b = w.bodies[w.bodies.length - 1], [, e] = seg(b); return e; };

export function newLook() {
  return { n: 0, both: 0, bladeTouch: 0, bladeTouchIn: 0, walkIns: 0, pointFace: 0, guardN: 0, handBehind: 0, selfTangle: 0, flail: 0,
    stanceN: 0, knee: 0, bob: 0, sway: 0, shift: 0, holdSteps: 0, holdT: 0,
    // v0.6c wounds: blow speed by how much the weapon arm has left; walking speed by the worse leg; hand changes
    blowV: { ok: [0, 0], hurt: [0, 0], bad: [0, 0], off: [0, 0] }, walkV: { ok: [0, 0], hurt: [0, 0], bad: [0, 0] }, switches: 0, drops: 0, disarms: 0, severs: 0,
    // v0.6c clashes: impulse per clash, how far the weapon hand is knocked off its pose and the trunk leans (peak in 0.25 s)
    clashN: 0, clashJ: 0, clashHand: 0, clashTrunk: 0, clashStag: 0,
    // v0.7: per weapon: share of the clash taken, hand knocked off its pose (peak, m), time to get it back (s)
    clashBy: {} };
}

// sample every `every` physics steps (dt each)
export class LookProbe {
  constructor(A, T, every = 6) { this.A = A; this.T = T; this.every = every; this.k = 0; this.st = new Map(); this.li = 0; this.cl = []; }
  step() {
    const A0 = this.A, T0 = this.T;
    while (this.li < A0.log.length) {
      const e = A0.log[this.li++];
      if (e.type === 'switch') T0.switches++;
      if (e.type === 'sever') T0.severs++;
      if (e.type === 'drop') T0.drops++;
      if (e.type === 'disarm') T0.disarms++;
      if (e.type === 'stagger' && e.why === 'clash') T0.clashStag++;
      if (e.type === 'impact' && e.striker.userData.weapon && e.phase === 'active' && e.speed > 1) {
        const pp = e.attacker.puppet, u = pp.limbUse('arm' + pp.wh), b = pp.wh === 'L' ? 'off' : u >= 0.9 ? 'ok' : u >= 0.5 ? 'hurt' : 'bad';
        T0.blowV[b][0] += e.speed; T0.blowV[b][1]++;
      }
      if (e.type === 'clashJ') {
        T0.clashN++; T0.clashJ += e.J;
        for (const f of A0.fighters) if (!f.down && f.weapon && !f.weapon.dropped) {
          const P = f.body.parts, ch0 = qrot(P.chest.q, v3(0, 1, 0));
          const share = f.name === e.a ? e.shA : e.shB;
          this.cl.push({ f, t0: A0.time, ch0, hand: 0, trunk: 0, share: share ?? 0.5, kind: f.weapon.kind, back: null, rel0: vsub(P['hand' + f.puppet.wh].pos, P.chest.pos), knock: 0 });
        }
      }
    }
    // clash follow-up every step for 0.25 s
    for (let i = this.cl.length - 1; i >= 0; i--) {
      const c = this.cl[i], f = c.f, pp = f.puppet, P = f.body.parts;
      const rh = pp.rig.P && pp.rig.P['hand' + pp.wh];
      if (rh) c.hand = Math.max(c.hand, vlen(vsub(P['hand' + pp.wh].pos, rh)));
      c.trunk = Math.max(c.trunk, Math.acos(clamp(vdot(qrot(P.chest.q, v3(0, 1, 0)), c.ch0), -1, 1)));
      // knocked: how far the hand moved relative to the chest since the clash; back: when he can act again
      c.knock = Math.max(c.knock, vlen(vsub(vsub(P['hand' + pp.wh].pos, P.chest.pos), c.rel0)));
      if (c.back == null && A0.time - c.t0 > 0.03 && pp.canAct()) c.back = A0.time - c.t0;
      if (!c.done && A0.time - c.t0 > 0.25) { T0.clashHand += c.hand / 2; T0.clashTrunk += c.trunk / 2; c.done = true; }
      if (A0.time - c.t0 > 1 || f.down) {
        const B = T0.clashBy[c.kind] ??= { n: 0, share: 0, hand: 0, back: 0 };
        B.n++; B.share += c.share; B.hand += c.knock; B.back += c.back ?? 1;
        this.cl.splice(i, 1);
      }
    }
    if (++this.k % this.every) return;
    const A = this.A, T = this.T, dt = this.every * (this.A.dt ?? 1 / 240);
    for (const f of A.fighters) {
      const o = f.opponent, pp = f.puppet, P = f.body.parts;
      if (!o || f.down || f.out) continue;
      T.n += dt;
      let s = this.st.get(f); if (!s) { s = { touching: false, h: [], x: [], load: [], steps: 0 }; this.st.set(f, s); }
      // 1. the opponent's weapon against my face or trunk, when it is not a blow
      if (!o.down && o.weapon && !o.weapon.dropped) {
        T.both += dt;
        const om = o.puppet.move, blow = om && !om.parry && om.phase === 'active';
        let touch = false;
        for (const wb of o.weapon.bodies) for (const nm of ['head', 'chest', 'abdomen']) if (gap(wb, P[nm]) < 0.02) touch = true;
        if (touch && !blow) {
          T.bladeTouch += dt;
          const toward = vdot(vsub(o.body.parts.pelvis.pos, P.pelvis.pos), P.pelvis.vel) / Math.max(0.01, vlen(vsub(o.body.parts.pelvis.pos, P.pelvis.pos)));
          if (toward > 0.15) T.bladeTouchIn += dt;
          if (!s.touching && toward > 0.15) T.walkIns++;
        }
        s.touching = touch && !blow;
        if (!pp.move && vlen(vsub(tipOf(o.weapon), P.head.pos)) < 0.25 + 0.1) T.pointFace += dt;
      }
      // 2. arms (standing on guard or moving; not while staggered)
      if (pp.state === 'stand') {
        T.guardN += dt;
        const cq = P.chest.q, fwd = qrot(cq, Za);
        for (const h of ['handR', 'handL']) if (vdot(vsub(P[h].pos, P.chest.pos), fwd) < -0.08) { T.handBehind += dt / 2; }
        let tangle = false;
        const mine = f.weapon && !f.weapon.dropped ? f.weapon.bodies : [];
        for (const b of mine) for (const nm of ['chest', 'abdomen', 'head', 'upperArmL', 'upperArmR', 'pelvis']) if (!(f.weapon.def.selfSkip || []).includes(nm) && gap(b, P[nm]) < 0.01) tangle = true; // (v0.9b: not the parts a two-handed weapon rides along)
        if (tangle) T.selfTangle += dt;
        if (!pp.move) {
          const wc = P.chest.angVel ?? P.chest.w ?? v3();
          for (const nm of ['forearmR', 'forearmL']) { const w = P[nm].angVel ?? P[nm].w ?? v3(); T.flail += vlen(vsub(w, wc)) * dt / 2; }
        }
      }
      // walking speed by the worse leg (not in a move, not staggered, actually trying to walk)
      if (pp.state === 'stand' && !pp.move && pp.stagger <= 0 && pp.wantV && vlen(pp.wantV) > 0.6) {
        const u = Math.min(pp.limbUse('legL'), pp.limbUse('legR')), b = u >= 0.9 ? 'ok' : u >= 0.5 ? 'hurt' : 'bad';
        T.walkV[b][0] += Math.hypot(P.pelvis.vel.x, P.pelvis.vel.z) * dt; T.walkV[b][1] += dt;
      }
      // 3. the stance while holding (no move, no step, not staggered)
      const stepping = pp.feet.L.step || pp.feet.R.step;
      if (pp.state === 'stand' && !pp.move && pp.stagger <= 0) {
        T.holdT += dt;
        if (stepping && !s.wasStep) T.holdSteps++;
        if (!stepping) {
          T.stanceN += dt;
          const kneeA = (sd) => { const th = P['thigh' + sd], sh = P['shin' + sd]; return vlen(qtoRotVec(qmul(qconj(th.q), sh.q))); };
          T.knee += (kneeA('L') + kneeA('R')) / 2 * dt;
          s.h.push(P.pelvis.pos.y); s.x.push(P.pelvis.pos.x + P.pelvis.pos.z);
          const L = pp.feet.L.load, R = pp.feet.R.load; if (L + R > 100) s.load.push(L / (L + R));
          if (s.h.length >= 40) { // 1 s windows
            const sd = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
            T.bob += sd(s.h) * 40 * dt; T.sway += sd(s.x) * 40 * dt; if (s.load.length > 10) T.shift += sd(s.load) * 40 * dt;
            s.h = []; s.x = []; s.load = [];
          }
        }
      } else { s.h = []; s.x = []; s.load = []; }
      s.wasStep = !!stepping;
    }
  }
}

export function lookRates(T) {
  const p = (a, b) => +(100 * a / Math.max(1e-9, b)).toFixed(1);
  return {
    bladeTouchPct: p(T.bladeTouch, T.both), bladeTouchWalkingInPct: p(T.bladeTouchIn, T.both), walkInsPerMin: +(T.walkIns / (T.both / 60)).toFixed(2), pointAtFacePct: p(T.pointFace, T.both),
    handBehindPct: p(T.handBehind, T.guardN), selfTanglePct: p(T.selfTangle, T.guardN), flailRadS: +(T.flail / Math.max(1e-9, T.guardN)).toFixed(2),
    kneeDeg: +(T.knee / Math.max(1e-9, T.stanceN) * 57.3).toFixed(1), bobCm: +(100 * T.bob / Math.max(1e-9, T.stanceN)).toFixed(2), swayCm: +(100 * T.sway / Math.max(1e-9, T.stanceN)).toFixed(2),
    blowSpeed: Object.fromEntries(Object.entries(T.blowV).map(([k, [a, n]]) => [k, n ? +(a / n).toFixed(2) + ' (' + n + ')' : '-'])),
    walkSpeed: Object.fromEntries(Object.entries(T.walkV).map(([k, [a, n]]) => [k, n ? +(a / n).toFixed(2) + ' (' + n.toFixed(0) + 's)' : '-'])),
    switches: T.switches, severs: T.severs, drops: T.drops, disarms: T.disarms,
    clashJ: +(T.clashJ / Math.max(1, T.clashN)).toFixed(2), clashHandCm: +(100 * T.clashHand / Math.max(1, T.clashN)).toFixed(1), clashTrunkDeg: +(57.3 * T.clashTrunk / Math.max(1, T.clashN)).toFixed(1), clashStaggers: T.clashStag, clashes: T.clashN,
    clashByWeapon: Object.fromEntries(Object.entries(T.clashBy).map(([k, B]) => [k, { share: +(B.share / B.n).toFixed(2), handCm: +(100 * B.hand / B.n).toFixed(1), recoverS: +(B.back / B.n).toFixed(2), n: B.n }])),
    weightShiftPct: +(100 * T.shift / Math.max(1e-9, T.stanceN)).toFixed(1), holdStepsPerMin: +(T.holdSteps / Math.max(1e-9, T.holdT / 60)).toFixed(1),
  };
}
