// Combatant motor control. Nothing here pushes the body directly: the controller only decides
// what each muscle (joint motor) is trying to do. Balance comes from leg muscles pushing
// against the ground through the feet, and from stepping when the body starts to tip.
import {
  v3, vadd, vsub, vscale, vadds, vdot, vcross, vlen, vnorm, vlerp, vflat,
  qmul, qconj, qrot, qyaw, qaxis, qfromBasis, qfromRotVec, qtoRotVec, clamp, wrapAngle,
} from './math.js';
import { LEG } from './body.js';

const G = 9.81;
const smooth = (s) => s * s * (3 - 2 * s);

function yawOf(q) { const f = qrot(q, v3(0, 0, 1)); return Math.atan2(f.x, f.z); }
const fwdOf = (yaw) => v3(Math.sin(yaw), 0, Math.cos(yaw));
const leftOf = (yaw) => v3(Math.cos(yaw), 0, -Math.sin(yaw));

// Two-bone leg IK. H = hip, A = ankle target, fwd = direction the knee should point.
function legIK(H, A, fwd, L1, L2) {
  let d = vsub(A, H);
  let D = vlen(d);
  const dir = D > 1e-6 ? vscale(d, 1 / D) : v3(0, -1, 0);
  D = clamp(D, 0.15, (L1 + L2) * 0.995);
  const cosA = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  let kp = vsub(fwd, vscale(dir, vdot(fwd, dir)));
  kp = vlen(kp) > 1e-6 ? vnorm(kp) : fwd;
  const K = vadd(H, vadd(vscale(dir, L1 * cosA), vscale(kp, L1 * sinA)));
  const Aeff = vadd(H, vscale(dir, D));
  const basis = (top, bottom) => {
    const Yw = vnorm(vsub(top, bottom));
    let Zw = vsub(fwd, vscale(Yw, vdot(fwd, Yw)));
    Zw = vlen(Zw) > 1e-6 ? vnorm(Zw) : v3(0, 0, 1);
    return qfromBasis(vcross(Yw, Zw), Yw, Zw);
  };
  return { thighQ: basis(H, K), shinQ: basis(K, Aeff), K };
}

// Ground footprint of a foot (4 corners of the sole, xz)
function soleCorners(foot) {
  const he = foot.shape.he, out = [];
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const p = foot.worldPoint(v3(x * he.x, -he.y, z * he.z));
    out.push(v3(p.x, 0, p.z));
  }
  return out;
}
// convex hull (xz) — monotone chain
function hull(pts) {
  const P = pts.slice().sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop();
  return lo.concat(up);
}
// how far point p lies outside polygon (0 if inside)
function outside(p, poly) {
  let inside = true, best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const cr = (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
    if (cr < 0) inside = false;
    const ab = vsub(b, a), t = clamp(vdot(vsub(p, a), ab) / Math.max(vdot(ab, ab), 1e-12), 0, 1);
    best = Math.min(best, vlen(vsub(p, vadds(a, ab, t))));
  }
  return inside ? 0 : best;
}

export class Controller {
  constructor(fighter) {
    this.f = fighter;
    this.yaw = fighter.spawnYaw;
    this.phase = 'double';
    this.swing = null;
    this.cooldown = 0.2;
    this.standH = 0.86;     // pelvis height in a crouched guard (knees bent = more reach, more stability)
    this.engageDist = 1.25; // preferred pelvis-to-pelvis distance (stage 1: no weapons yet)
    this.goal = null;       // world xz point the fighter wants to stand at
    this.debug = {};
    this.stepCount = 0;
    this.engaged = { L: true, R: true };
  }

  com() {
    let m = 0, p = v3(), v = v3();
    for (const b of Object.values(this.f.body.parts)) { m += b.mass; p = vadds(p, b.pos, b.mass); v = vadds(v, b.vel, b.mass); }
    return { p: vscale(p, 1 / m), v: vscale(v, 1 / m), m };
  }

  stanceOffset(side, yaw) {
    // guard stance: left foot leads (right-handed fighter), feet shoulder-width apart
    const lat = side === 'L' ? 0.13 : -0.13, fw = side === 'L' ? 0.11 : -0.11;
    return vadd(vscale(leftOf(yaw), lat * this.f.body.hs), vscale(fwdOf(yaw), fw * this.f.body.hs));
  }
  stanceFootYaw(side, yaw) { return yaw + (side === 'L' ? 0.2 : -0.35); }

  update(dt) {
    const f = this.f, P = f.body.parts, J = f.body.joints, hs = f.body.hs;
    const com = this.com();
    this.lastCom = com;

    // ---- fallen? (stage 1: go slack; getting up comes later)
    if (!f.down && (P.head.pos.y < 0.85 * hs || P.pelvis.pos.y < 0.5 * hs)) {
      f.down = true; f.downTime = f.world.time;
      f.events.push({ t: f.world.time, type: 'fall', who: f.name });
    }
    if (f.down) {
      for (const j of Object.values(J)) { j.strengthScale = 0.12; }
      return;
    }

    // ---- intent: face the opponent and hold a distance
    const opp = f.opponent;
    let desiredYaw = this.yaw;
    if (opp) {
      const to = vflat(vsub(opp.body.parts.pelvis.pos, P.pelvis.pos));
      if (vlen(to) > 0.05) desiredYaw = Math.atan2(to.x, to.z);
      const dist = vlen(to);
      const dir = vnorm(to);
      // goal: stand at engage distance on the line to the opponent, with a slow circling drift
      const circle = vscale(leftOf(desiredYaw), Math.sin(f.world.time * 0.4 + f.seedPhase) * 0.25);
      this.goal = vadd(vflat(P.pelvis.pos), vadd(vscale(dir, dist - this.engageDist), circle));
    }
    const dy = wrapAngle(desiredYaw - this.yaw);
    this.yaw = wrapAngle(this.yaw + clamp(dy, -2.5 * dt, 2.5 * dt));
    const yaw = this.yaw;
    const fwd = fwdOf(yaw);

    // ---- feet and balance state
    const feet = { L: P.footL, R: P.footR };
    const fp = { L: vflat(feet.L.pos), R: vflat(feet.R.pos) };
    const W = com.m * G;
    const load = {};
    for (const side of ['L', 'R']) {
      let n = 0;
      for (const c of f.world.contacts) if (c.a === feet[side] && c.b.isGround) n += c.ln;
      load[side] = n / dt;
    }
    this.debug.load = load;
    const support = this.phase !== 'swing' ? vscale(vadd(fp.L, fp.R), 0.5) : fp[this.swing.side === 'L' ? 'R' : 'L'];
    const comH = Math.max(0.5, com.p.y);
    const omega = Math.sqrt(G / comH);
    const cp = vadd(vflat(com.p), vscale(vflat(com.v), 1 / omega)); // capture point
    this.debug.cp = cp; this.debug.support = support;

    // distance from capture point to the support segment (double) or stance foot (single)
    const segDist = (p, a, b) => {
      const ab = vsub(b, a), t = clamp(vdot(vsub(p, a), ab) / Math.max(vdot(ab, ab), 1e-9), 0, 1);
      return vlen(vsub(p, vadds(a, ab, t)));
    };
    this.cooldown -= dt;

    // Footwork phases (like a fencer's advance):
    //   double -> shift (move weight over the standing foot) -> swing (move the free foot) -> double
    // Recovery steps skip the shift: there is no time when you are already falling.
    if (this.phase === 'double') {
      const poly = hull([...soleCorners(feet.L), ...soleCorners(feet.R)]);
      const cpErr = outside(cp, poly);
      this.debug.cpOut = cpErr;
      const center = vscale(vadd(fp.L, fp.R), 0.5);
      const toGoal = this.goal ? vsub(this.goal, center) : v3();
      const goalDist = vlen(toGoal);
      const yawErr = Math.max(
        Math.abs(wrapAngle(yawOf(feet.L.q) - this.stanceFootYaw('L', yaw))),
        Math.abs(wrapAngle(yawOf(feet.R.q) - this.stanceFootYaw('R', yaw))));
      let side = null, target = null, kind = null;
      if (cpErr > 0.03 * hs && !this.noStep) {
        // ---- balance recovery: put a foot where the body is falling (capture point)
        kind = 'recover';
        // step with the foot carrying less weight (it can actually lift), unless it is clearly the wrong one
        const far = vlen(vsub(fp.L, cp)) > vlen(vsub(fp.R, cp)) ? 'L' : 'R';
        const light = load.L < load.R ? 'L' : 'R';
        side = Math.abs(load.L - load.R) > 0.3 * W ? light : far;
        const other = side === 'L' ? 'R' : 'L';
        target = vadd(cp, vscale(vnorm(vsub(cp, fp[other])), 0.05 * hs));
        target = this.legalStep(side, fp[other], target, yaw, 0.6, true);
      } else if (this.cooldown <= 0 && !this.noMove && this.goal && (goalDist > 0.08 || yawErr > 0.4)) {
        // ---- deliberate footwork toward the goal (advance, retreat, sidestep, turn)
        kind = 'move';
        const stepVec = goalDist > 0.22 * hs ? vscale(toGoal, 0.22 * hs / goalDist) : toGoal;
        const newCenter = vadd(center, stepVec);
        const want = { L: vadd(newCenter, this.stanceOffset('L', yaw)), R: vadd(newCenter, this.stanceOffset('R', yaw)) };
        const errL = vlen(vsub(want.L, fp.L)), errR = vlen(vsub(want.R, fp.R));
        if (Math.abs(errL - errR) < 0.1 && this.lastSide) {
          side = this.lastSide === 'L' ? 'R' : 'L'; // alternate feet, like a fencer's advance/retreat
        } else side = errL >= errR ? 'L' : 'R';
        const other = side === 'L' ? 'R' : 'L';
        // land the foot slightly toward where the body is drifting (cancels drift before it grows)
        const drift = vscale(vflat(com.v), 0.9 / omega);
        target = this.legalStep(side, fp[other], vadd(want[side], drift), yaw, 0.55);
        if (vlen(vsub(target, fp[side])) < 0.03) { side = null; this.cooldown = 0.2; }
      }
      if (side) {
        const other = side === 'L' ? 'R' : 'L';
        const ag = Math.sqrt(f.stats.agility ?? 1);
        this.swing = {
          side, kind, t: 0, T: (kind === 'recover' ? 0.22 : 0.28) / ag,
          shiftT: kind === 'recover' ? 0 : 0.3 / ag, shiftTime: 0,
          start: fp[side], end: target,
          startYaw: yawOf(feet[side].q), endYaw: this.stanceFootYaw(side, yaw),
          pStart: center, stance: other,
        };
        this.phase = this.swing.shiftT > 0 ? 'shift' : 'swing';
        this.lastSide = side;
        this.stepCount++;
      }
    }

    // ---- where the pelvis should be (this is the "intention"; legs make it happen)
    let pelvisXZ, footTargets = {};
    const stanceH = this.standH * hs;
    if (this.phase === 'double') {
      pelvisXZ = vscale(vadd(fp.L, fp.R), 0.5);
      footTargets.L = { p: fp.L, yaw: yawOf(feet.L.q), planted: true };
      footTargets.R = { p: fp.R, yaw: yawOf(feet.R.q), planted: true };
    } else if (this.phase === 'shift' && outside(cp, hull([...soleCorners(feet.L), ...soleCorners(feet.R)])) > 0.03 * hs && !this.noStep) {
      // started to fall while shifting weight: turn the planned step into a catch step
      const s = this.swing;
      s.kind = 'recover'; s.T = 0.22 / Math.sqrt(f.stats.agility ?? 1);
      s.end = this.legalStep(s.side, fp[s.stance], vadd(cp, vscale(vnorm(vsub(cp, fp[s.stance])), 0.05 * hs)), yaw, 0.6, true);
      this.phase = 'swing';
      pelvisXZ = vscale(vadd(fp.L, fp.R), 0.5);
      footTargets.L = { p: fp.L, yaw: yawOf(feet.L.q), planted: true };
      footTargets.R = { p: fp.R, yaw: yawOf(feet.R.q), planted: true };
    } else if (this.phase === 'shift') {
      const s = this.swing;
      s.shiftTime += dt;
      const u = smooth(clamp(s.shiftTime / s.shiftT, 0, 1));
      // move the weight fully over the standing foot (centre of mass above the sole)
      pelvisXZ = vlerp(s.pStart, vsub(fp[s.stance], vsub(vflat(com.p), vflat(P.pelvis.pos))), 0.9 * u);
      s.shiftCom = true;
      footTargets.L = { p: fp.L, yaw: yawOf(feet.L.q), planted: true };
      footTargets.R = { p: fp.R, yaw: yawOf(feet.R.q), planted: true };
      // lift only when the foot is really unloaded and the body is over the other foot (or it takes too long)
      const comToStance = vlen(vsub(vflat(com.p), fp[s.stance]));
      const ready = load[s.side] < 0.12 * W && comToStance < 0.06 * hs && vlen(vflat(com.v)) < 0.2;
      if ((s.shiftTime >= s.shiftT && ready) || s.shiftTime > s.shiftT + 0.5) { this.phase = 'swing'; s.pShift = pelvisXZ; }
    } else {
      const s = this.swing;
      s.t += dt;
      const u = clamp(s.t / s.T, 0, 1), us = smooth(u);
      const overStance = vsub(fp[s.stance], vsub(vflat(com.p), vflat(P.pelvis.pos)));
      // a planned step keeps the body over the standing foot; a catch step lets it travel with the fall
      pelvisXZ = s.kind === 'recover'
        ? vlerp(vlerp(s.pStart, fp[s.stance], 0.3), vlerp(fp[s.stance], s.end, 0.5), 0.6 * us)
        : overStance;
      // if the body is drifting so that the capture point leaves the planned stance, move the landing spot
      if (!this.noStep && u < 0.8) {
        const planned = vlerp(fp[s.stance], s.end, 0.5);
        const drift = segDist(cp, fp[s.stance], s.end);
        if (drift > 0.06 * hs) {
          const want = vadd(cp, vscale(vsub(cp, fp[s.stance]), 0.25));
          s.end = vlerp(s.end, this.legalStep(s.side, fp[s.stance], want, yaw, 0.65, s.kind === 'recover'), Math.min(1, dt * 12));
        }
      }
      // lift first, then travel, then set down (a dragged foot sticks to the ground by friction)
      if (s.lifted === undefined) { s.lifted = false; s.liftTime = 0; }
      s.liftTime += dt;
      if (!s.lifted && (!this.footOnGround(feet[s.side]) || s.liftTime > 0.08)) s.lifted = true;
      if (!s.lifted) s.t = Math.min(s.t, 0.12 * s.T); // hold the horizontal plan until the foot is off the ground (max 80 ms)
      const ut = smooth(clamp((u - 0.12) / 0.78, 0, 1));
      const swingP = vlerp(s.start, s.end, ut);
      swingP.y = 0.08 * hs * Math.sin(Math.PI * clamp(u * 1.05, 0, 1));
      if (s.t > s.T) swingP.y = -0.04 * hs * Math.min(1, (s.t - s.T) / 0.1); // reach down until the foot finds the ground
      footTargets[s.side] = { p: swingP, yaw: s.startYaw + wrapAngle(s.endYaw - s.startYaw) * us, planted: false };
      footTargets[s.stance] = { p: fp[s.stance], yaw: yawOf(feet[s.stance].q), planted: true };
      const touching = this.footOnGround(feet[s.side]);
      if ((u > 0.6 && touching) || s.t > s.T + 0.25) {
        this.phase = 'double'; this.swing = null; this.cooldown = 0.12;
      }
    }

    // move the intended hip position at a human pace (no snapping)
    if (!this.pelvisDesS) this.pelvisDesS = pelvisXZ;
    {
      const d = vsub(pelvisXZ, this.pelvisDesS), L = vlen(d), maxV = 0.45 * (f.stats.agility ?? 1);
      this.pelvisDesS = L > maxV * dt ? vadd(this.pelvisDesS, vscale(d, maxV * dt / L)) : pelvisXZ;
      pelvisXZ = this.pelvisDesS;
    }
    // ---- balance: place the pelvis so the whole-body centre of mass sits over the support,
    // and lean against the capture point (this is how the ankles and hips "feel" balance)
    const comOffset = vsub(vflat(com.p), vflat(P.pelvis.pos));
    const balSupport = pelvisXZ;
    const cpErrV = vsub(cp, balSupport);
    this.balI = vadd(this.balI || v3(), vscale(vsub(vflat(com.p), balSupport), dt * 1.5));
    this.balI = v3(clamp(this.balI.x, -0.08, 0.08), 0, clamp(this.balI.z, -0.08, 0.08));
    pelvisXZ = vsub(vsub(pelvisXZ, comOffset), this.phase === 'swing' ? (this.swing.kind === 'move' ? vscale(cpErrV, 0.5) : v3()) : vadd(vadd(vscale(cpErrV, 1.0), vscale(vflat(com.v), 0.25)), this.balI));
    // never ask for a centre of mass outside the area the feet can actually support
    {
      const comWant = vadd(pelvisXZ, comOffset);
      let clamped;
      if (this.phase === 'swing') {
        const st = fp[this.swing.stance];
        const d = vsub(comWant, st), L = vlen(d), lim = 0.06 * hs;
        clamped = L > lim ? vadd(st, vscale(d, lim / L)) : comWant;
      } else {
        const ab = vsub(fp.R, fp.L), t = clamp(vdot(vsub(comWant, fp.L), ab) / Math.max(vdot(ab, ab), 1e-9), 0, 1);
        const onSeg = vadds(fp.L, ab, t), d = vsub(comWant, onSeg), L = vlen(d), lim = 0.07 * hs;
        clamped = L > lim ? vadd(onSeg, vscale(d, lim / L)) : comWant;
      }
      pelvisXZ = vsub(clamped, comOffset);
    }
    this.debug.pelvisDes = pelvisXZ;

    // posture: upright, slight forward lean, facing the opponent
    const lean = 0.08;
    const pelvisQ = qmul(qyaw(yaw), qaxis(v3(1, 0, 0), lean));
    const pelvisP = v3(pelvisXZ.x, stanceH, pelvisXZ.z);

    // ---- legs. Standing legs are asked to move the hips a small step from where they really are
    // toward the intended position/orientation (never a far-off pose that would yank a foot up).
    // Swinging legs aim the foot from the real hip position.
    const pelvisQreal = P.pelvis.q;
    const pelErr = vsub(pelvisP, P.pelvis.pos);
    const pelErrL = vlen(pelErr), maxShift = 0.05 * hs;
    const pelvisPstep = pelErrL > maxShift ? vadd(P.pelvis.pos, vscale(pelErr, maxShift / pelErrL)) : pelvisP;
    const qErr = qtoRotVec(qmul(pelvisQ, qconj(pelvisQreal)));
    const qErrL = vlen(qErr), maxRot = 0.12;
    const pelvisQstep = qErrL > maxRot ? qmul(qfromRotVec(vscale(qErr, maxRot / qErrL)), pelvisQreal) : pelvisQ;
    for (const side of ['L', 'R']) {
      const sx = side === 'L' ? 1 : -1;
      const ft = footTargets[side];
      const footQ = qyaw(ft.yaw);
      const footCenter = v3(ft.p.x, ft.planted ? LEG.footHalfH * hs : ft.p.y + LEG.footHalfH * hs, ft.p.z);
      const A = vadd(footCenter, qrot(footQ, v3(0, LEG.ankleUp * hs, LEG.ankleBack * hs)));
      const kneeDir = fwdOf(yaw + wrapAngle(ft.yaw - yaw) / 2 + (side === 'L' ? 0.05 : -0.05));
      if (ft.planted) {
        const H = vadd(pelvisPstep, qrot(pelvisQstep, v3(LEG.hipX * sx * hs, LEG.hipY * hs, 0)));
        const ik = legIK(H, vadd(A, v3(0, -0.01 * hs, 0)), kneeDir, LEG.thigh * hs, LEG.shin * hs);
        J[`hip${side}`].targetWorld = null; J[`knee${side}`].targetWorld = null; J[`ankle${side}`].targetWorld = null;
        if (this.phase === 'swing' && this.torsoMode !== 'ik') {
          // on one foot: the standing hip holds the torso upright in world space; the leg is free
          // to pivot over the foot like an inverted pendulum (balance comes from foot placement)
          J[`hip${side}`].target = qmul(qconj(pelvisQ), P[`thigh${side}`].q);
        } else {
          J[`hip${side}`].target = qmul(qconj(pelvisQstep), ik.thighQ);
        }
        J[`knee${side}`].target = qmul(qconj(ik.thighQ), ik.shinQ);
        J[`ankle${side}`].target = qmul(qconj(ik.shinQ), footQ);
      } else {
        const Hreal = P.pelvis.worldPoint(v3(LEG.hipX * sx * hs, LEG.hipY * hs, 0));
        const ik = legIK(Hreal, A, kneeDir, LEG.thigh * hs, LEG.shin * hs);
        J[`hip${side}`].targetWorld = ik.thighQ;
        J[`knee${side}`].targetWorld = ik.shinQ;
        J[`ankle${side}`].targetWorld = footQ;
      }
    }

    // ---- feel the ground: an ankle can only push as hard as the weight on that foot allows,
    // otherwise the foot rolls onto its toe or heel. The heel is closer to the ankle than the toe,
    // so pushing the toes down can be ~2.5x stronger than lifting them. Load comes from real contact forces.
    for (const side of ['L', 'R']) {
      const aj = J[`ankle${side}`];
      if (!footTargets[side].planted || aj.targetWorld) { aj.strengthScale = 1; continue; }
      // which way does the muscle want to turn the foot? (+ about the foot's lateral axis = toes down)
      const qBdes = qmul(qmul(aj.a.q, aj.qRest), aj.target);
      const err = qtoRotVec(qmul(qBdes, qconj(aj.b.q)));
      const lat = qrot(aj.b.q, v3(1, 0, 0));
      const lever = (vdot(err, lat) > 0 ? 0.15 : 0.06) * hs;
      const cap = Math.max(18, 0.9 * load[side] * lever);
      aj.strengthScale = clamp(cap / aj.maxTorque, 0, 1);
    }

    // ---- spine, head, arms (stage 1: hold a guard)
    J.lowerBack.target = qaxis(v3(1, 0, 0), 0.02);
    J.upperBack.target = qaxis(v3(1, 0, 0), 0.02);
    J.neck.target = qaxis(v3(1, 0, 0), -lean - 0.04);
    J.shoulderL.target = qfromRotVec(v3(-0.6, 0.0, 0.25));
    J.elbowL.target = qfromRotVec(v3(-1.5, 0, 0));
    J.shoulderR.target = qfromRotVec(v3(-0.8, 0.0, -0.25));
    J.elbowR.target = qfromRotVec(v3(-1.7, 0, 0));
    J.wristL.target = qfromRotVec(v3(0, 0, 0));
    J.wristR.target = qfromRotVec(v3(0, 0, 0));
  }

  footOnGround(foot) {
    for (const c of this.f.world.contacts) if (c.a === foot && c.b.isGround && c.sep < 0.01) return true;
    return false;
  }

  // keep step targets sensible: not crossing the other foot, not too long
  legalStep(side, otherP, target, yaw, maxLen = 0.6, allowCross = false) {
    const hs = this.f.body.hs;
    const left = leftOf(yaw), fwd = fwdOf(yaw);
    let rel = vsub(target, otherP);
    let lat = vdot(rel, left), fw = vdot(rel, fwd);
    const sgn = side === 'L' ? 1 : -1;
    if (allowCross && fw < 0.12 * hs) allowCross = false; // crossing is only possible in front of the other leg
    if (!allowCross) { if (lat * sgn < 0.17 * hs) lat = 0.17 * hs * sgn; } // normal footwork never crosses
    else if (Math.hypot(lat, fw) < 0.16 * hs) { // a cross-over catch step still can't land on the other foot
      const L = Math.hypot(lat, fw) || 1; lat *= 0.16 * hs / L; fw *= 0.16 * hs / L;
    }
    maxLen *= hs;
    let len = Math.hypot(lat, fw);
    if (len > maxLen) { lat *= maxLen / len; fw *= maxLen / len; }
    return vadd(otherP, vadd(vscale(left, lat), vscale(fwd, fw)));
  }
}
