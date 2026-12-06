// Combatant motor control. Nothing here pushes the body directly: the controller only decides
// what each muscle (joint motor) is trying to do. Gravity, momentum and the ground do the rest.
//
// Two modes:
//  STAND — both feet planted in a guard stance. The legs shift the hips so the centre of mass
//          stays over the feet (ankle/hip strategy). Rock solid against small disturbances.
//  STEP  — rhythmic footwork (like a boxer or fencer moving). Each step's landing spot is chosen
//          from the body's current momentum (capture point), so balance is kept by where the feet
//          go, not by forcing the body upright. The standing hip keeps the torso upright.
// The fighter switches to STEP to move, or when a push would topple it, and settles back to STAND.
import {
  v3, vadd, vsub, vscale, vadds, vdot, vcross, vlen, vnorm, vlerp, vflat,
  qmul, qconj, qrot, qyaw, qaxis, qfromBasis, qfromRotVec, qtoRotVec, clamp, wrapAngle,
} from './math.js';
import { LEG } from './body.js';

const G = 9.81;
const smooth = (s) => s * s * (3 - 2 * s);
const yawOf = (q) => { const f = qrot(q, v3(0, 0, 1)); return Math.atan2(f.x, f.z); };
const fwdOf = (yaw) => v3(Math.sin(yaw), 0, Math.cos(yaw));
const leftOf = (yaw) => v3(Math.cos(yaw), 0, -Math.sin(yaw));
const other = (s) => (s === 'L' ? 'R' : 'L');

// Two-bone leg IK. H = hip, A = ankle target, fwd = direction the knee should point.
function legIK(H, A, fwd, L1, L2) {
  const d = vsub(A, H);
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

// Ground footprint of a foot (4 sole corners, xz)
function soleCorners(foot) {
  const he = foot.shape.he, out = [];
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const p = foot.worldPoint(v3(x * he.x, -he.y, z * he.z));
    out.push(v3(p.x, 0, p.z));
  }
  return out;
}
function hull(pts) {
  const P = pts.slice().sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop();
  return lo.concat(up);
}
function outside(p, poly) { // distance of p outside polygon (0 if inside)
  let inside = true, best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x) < 0) inside = false;
    const ab = vsub(b, a), t = clamp(vdot(vsub(p, a), ab) / Math.max(vdot(ab, ab), 1e-12), 0, 1);
    best = Math.min(best, vlen(vsub(p, vadds(a, ab, t))));
  }
  return inside ? 0 : best;
}

export class Controller {
  constructor(fighter) {
    this.f = fighter;
    this.yaw = fighter.spawnYaw;
    this.mode = 'stand';
    this.swing = null;
    this.standH = 0.86;      // pelvis height in a crouched guard
    this.engageDist = 1.5;   // preferred pelvis-to-pelvis distance (stage 1, no weapons yet)
    this.goal = null;        // world xz point the fighter wants to stand at (null = hold)
    this.debug = {};
    this.stepCount = 0;
    this.settle = 0.8; // settle into guard before any voluntary footwork
    this.balI = v3();
    this.tune = { ...(Controller.tune || {}) };
  }
  get phase() { return this.mode === 'step' ? 'swing' : 'double'; } // for debug tools

  com() {
    let m = 0, p = v3(), v = v3();
    for (const b of Object.values(this.f.body.parts)) { m += b.mass; p = vadds(p, b.pos, b.mass); v = vadds(v, b.vel, b.mass); }
    return { p: vscale(p, 1 / m), v: vscale(v, 1 / m), m };
  }
  footOnGround(foot) {
    for (const c of this.f.world.contacts) if (c.a === foot && c.b.isGround && c.sep < 0.01) return true;
    return false;
  }
  // guard stance: left foot leads (right-handed), toes turned out a little
  stanceFootYaw(side, yaw) { return yaw + (side === 'L' ? 0.2 : -0.35); }

  update(dt) {
    const f = this.f, P = f.body.parts, J = f.body.joints, hs = f.body.hs;
    const com = this.com();
    this.lastCom = com;

    // ---------------------------------------------------------------- fallen?
    if (!f.down && (P.head.pos.y < 0.85 * hs || P.pelvis.pos.y < 0.5 * hs)) {
      f.down = true; f.downTime = f.world.time;
      f.events.push({ t: f.world.time, type: 'fall', who: f.name, text: `${f.name} loses balance and falls over.`, cls: 'warn' });
    }
    if (f.down) { for (const j of Object.values(J)) j.strengthScale = 0.12; return; }

    // ---------------------------------------------------------------- intent
    const opp = f.opponent && !f.opponent.down ? f.opponent : null;
    let desiredYaw = this.yaw;
    if (opp) {
      const to = vflat(vsub(opp.body.parts.pelvis.pos, P.pelvis.pos));
      const dist = vlen(to);
      if (dist > 0.05) desiredYaw = Math.atan2(to.x, to.z);
      const circle = vscale(leftOf(desiredYaw), Math.sin(f.world.time * 0.4 + f.seedPhase) * 0.3);
      this.goal = vadd(vflat(P.pelvis.pos), vadd(vscale(vnorm(to), dist - this.engageDist), circle));
    } else if (f.opponent) {
      this.goal = null; // opponent is down: stand guard (stage 1)
    }
    this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(desiredYaw - this.yaw), -2.5 * dt, 2.5 * dt));
    const yaw = this.yaw, fwd = fwdOf(yaw), left = leftOf(yaw);

    // ---------------------------------------------------------------- sensing
    const feet = { L: P.footL, R: P.footR };
    const fp = { L: vflat(feet.L.pos), R: vflat(feet.R.pos) };
    const W = com.m * G;
    const load = {};
    for (const s of ['L', 'R']) {
      let n = 0;
      for (const c of f.world.contacts) if (c.a === feet[s] && c.b.isGround) n += c.ln;
      load[s] = n / dt;
    }
    const comH = Math.max(0.5, com.p.y);
    const omega = Math.sqrt(G / comH);
    const comXZ = vflat(com.p), vXZ = vflat(com.v);
    const cp = vadd(comXZ, vscale(vXZ, 1 / omega)); // capture point: where the body would come to rest
    const poly = hull([...soleCorners(feet.L), ...soleCorners(feet.R)]);
    const cpOut = outside(cp, poly);
    const center = vscale(vadd(fp.L, fp.R), 0.5);
    const toGoal = this.goal && !this.noMove ? vsub(this.goal, center) : v3();
    const goalDist = vlen(toGoal);
    Object.assign(this.debug, { cp, support: center, load, cpOut });

    // desired travel velocity (slows down near the goal)
    const maxSpeed = (this.tune.maxSpeed ?? 0.5) * Math.sqrt(f.stats.agility ?? 1);
    const vDes = goalDist > 0.1 ? vscale(toGoal, Math.min(maxSpeed, goalDist * 1.5) / goalDist) : v3();

    // ---------------------------------------------------------------- mode switching
    if (this.mode === 'stand') {
      const mustStep = cpOut > (this.tune.catchThresh ?? 0.005) * hs && !this.noStep;
      const wantMove = goalDist > 0.15 && !this.noMove;
      const feetWrong = Math.abs(wrapAngle(yawOf(feet.L.q) - this.stanceFootYaw('L', yaw))) > 0.5 ||
        Math.abs(wrapAngle(yawOf(feet.R.q) - this.stanceFootYaw('R', yaw))) > 0.5;
      this.settle -= dt;
      if (mustStep || ((wantMove || (feetWrong && !this.noMove)) && this.settle <= 0)) {
        let side;
        if (mustStep) side = load.L < load.R ? 'L' : 'R';             // the lighter foot can move at once
        else if (wantMove) side = vdot(vsub(fp.L, fp.R), toGoal) >= 0 ? 'L' : 'R'; // foot nearer the goal leads
        else side = 'L';
        this.startStep(side, fp, feet);
        this.swing.catch = mustStep;
        this.mode = 'step';
      }
    }

    // ---------------------------------------------------------------- step mode
    let footTargets = {};
    if (this.mode === 'step' && this.pending) {
      const pd = this.pending;
      pd.t += dt;
      footTargets.L = { p: fp.L, yaw: yawOf(feet.L.q), planted: true };
      footTargets.R = { p: fp.R, yaw: yawOf(feet.R.q), planted: true };
      if (load[pd.landed] > 0.45 * W || pd.t > 0.15) {
        this.pending = null;
        this.startStep(pd.side, fp, feet);
        this.swing.catch = cpOut > 0.02 * hs;
      }
    }
    if (this.mode === 'step' && this.swing) {
      const s = this.swing;
      const st = other(s.side);
      s.t += dt; s.liftTime += dt;
      // lift first (a dragged foot sticks to the ground), then travel
      if (!s.lifted && (!this.footOnGround(feet[s.side]) || s.liftTime > 0.06)) s.lifted = true;
      if (!s.lifted) s.t = Math.min(s.t, 0.1 * s.T);
      const u = clamp(s.t / s.T, 0, 1);

      // landing spot from momentum: under the capture point, offset sideways for a stable base,
      // and back by the desired velocity so the body keeps travelling at the speed we want
      if (u < 0.85) {
        const speedFrac = clamp(vlen(vDes) / maxSpeed, 0, 1);
        const lat = (s.side === 'L' ? 1 : -1) * (this.tune.latOff ?? 0.12) * hs;
        const stag = (s.side === 'L' ? 1 : -1) * 0.09 * hs * (1 - speedFrac); // guard stagger when settling
        let target = vadd(cp, vadd(vscale(left, lat), vscale(fwd, stag)));
        // travelling at the desired speed: land slightly behind the capture point; faster than wanted: further ahead (brakes)
        target = vadd(target, vscale(vsub(vXZ, vDes), this.tune.placeGain ?? 0.03));
        target = vsub(target, vscale(vDes, this.tune.leadBack ?? 0.05));
        s.end = this.legalStep(s.side, fp[st], target, yaw, 0.65, s.catch);
        s.endYaw = this.stanceFootYaw(s.side, yaw);
      }
      const ut = smooth(clamp((u - 0.1) / 0.75, 0, 1));
      const p = vlerp(s.start, s.end, ut);
      p.y = 0.07 * hs * Math.sin(Math.PI * clamp(u * 1.05, 0, 1));
      if (s.t > s.T) p.y = -0.03 * hs * Math.min(1, (s.t - s.T) / 0.08); // reach down until contact
      footTargets[s.side] = { p, yaw: s.startYaw + wrapAngle(s.endYaw - s.startYaw) * ut, planted: false };
      footTargets[st] = { p: fp[st], yaw: yawOf(feet[st].q), planted: true };

      const touching = this.footOnGround(feet[s.side]);
      if ((u > 0.7 && touching) || s.t > s.T + 0.2) {
        // landed: keep stepping, or settle into the guard stance
        const fpNew = { ...fp, [s.side]: vflat(feet[s.side].pos) };
        const polyNew = hull([...soleCorners(feet.L), ...soleCorners(feet.R)]);
        const calm = vlen(vXZ) < 0.3 && outside(cp, polyNew) < 0.01 && (goalDist < 0.15 || this.noMove);
        if (calm || this.noStep) {
          this.mode = 'stand'; this.swing = null; this.settle = 0.25;
          footTargets = {};
        } else {
          // don't lift the other foot until the one that just landed has taken the weight
          this.pending = { side: st, t: 0, landed: s.side };
          this.swing = null;
        }
      }
    }

    // ---------------------------------------------------------------- posture & legs
    const lean = 0.08;
    const pelvisQ = qmul(qyaw(yaw), qaxis(v3(1, 0, 0), lean));
    const stanceH = this.standH * hs;
    const kneeDirFor = (fy) => fwdOf(yaw + wrapAngle(fy - yaw) / 2);

    if (this.mode === 'stand') {
      // hips go where the centre of mass sits over the feet; react to the capture point (balance)
      const comOffset = vsub(comXZ, vflat(P.pelvis.pos));
      let target = vsub(center, comOffset);
      const cpErr = vsub(cp, center);
      this.balI = vadd(this.balI, vscale(vsub(comXZ, center), dt * 1.5));
      this.balI = v3(clamp(this.balI.x, -0.06, 0.06), 0, clamp(this.balI.z, -0.06, 0.06));
      target = vsub(target, vadd(vadd(vscale(cpErr, 1.0), vscale(vXZ, 0.25)), this.balI));
      // never ask for a centre of mass outside the feet
      const comWant = vadd(target, comOffset);
      const ab = vsub(fp.R, fp.L), t = clamp(vdot(vsub(comWant, fp.L), ab) / Math.max(vdot(ab, ab), 1e-9), 0, 1);
      const onSeg = vadds(fp.L, ab, t), dd = vsub(comWant, onSeg), Ld = vlen(dd), lim = 0.06 * hs;
      if (Ld > lim) target = vsub(vadd(onSeg, vscale(dd, lim / Ld)), comOffset);
      this.debug.pelvisDes = target;
      // move the hips a small step from where they are (never a far-off pose that yanks a foot up)
      const pelvisP = v3(target.x, stanceH, target.z);
      const err = vsub(pelvisP, P.pelvis.pos), eL = vlen(err), maxShift = 0.05 * hs;
      const pStep = eL > maxShift ? vadd(P.pelvis.pos, vscale(err, maxShift / eL)) : pelvisP;
      const qe = qtoRotVec(qmul(pelvisQ, qconj(P.pelvis.q))), qeL = vlen(qe);
      const qStep = qeL > 0.12 ? qmul(qfromRotVec(vscale(qe, 0.12 / qeL)), P.pelvis.q) : pelvisQ;
      for (const s of ['L', 'R']) {
        const sx = s === 'L' ? 1 : -1;
        const fy = yawOf(feet[s].q);
        const footQ = qyaw(fy);
        const A = vadd(v3(fp[s].x, LEG.footHalfH * hs - 0.01 * hs, fp[s].z), qrot(footQ, v3(0, LEG.ankleUp * hs, LEG.ankleBack * hs)));
        const H = vadd(pStep, qrot(qStep, v3(LEG.hipX * sx * hs, LEG.hipY * hs, 0)));
        const ik = legIK(H, A, kneeDirFor(fy), LEG.thigh * hs, LEG.shin * hs);
        this.setLeg(s, 'rel', qmul(qconj(qStep), ik.thighQ), qmul(qconj(ik.thighQ), ik.shinQ), qmul(qconj(ik.shinQ), footQ));
      }
    } else {
      this.debug.pelvisDes = vflat(P.pelvis.pos);
      for (const s of ['L', 'R']) {
        const sx = s === 'L' ? 1 : -1;
        const ft = footTargets[s];
        const footQ = qyaw(ft.yaw);
        const Hreal = P.pelvis.worldPoint(v3(LEG.hipX * sx * hs, LEG.hipY * hs, 0));
        if (ft.planted) {
          // standing leg: hip holds the torso upright in world space; knee holds the height;
          // ankle keeps the sole flat. The leg itself pivots freely over the foot.
          const A = vadd(v3(ft.p.x, LEG.footHalfH * hs, ft.p.z), qrot(footQ, v3(0, LEG.ankleUp * hs, LEG.ankleBack * hs)));
          const Hh = v3(Hreal.x, stanceH + LEG.hipY * hs, Hreal.z);
          const ik = legIK(Hh, A, kneeDirFor(ft.yaw), LEG.thigh * hs, LEG.shin * hs);
          this.setLeg(s, 'rel', qmul(qconj(pelvisQ), P[`thigh${s}`].q), qmul(qconj(ik.thighQ), ik.shinQ), qmul(qconj(P[`shin${s}`].q), footQ));
        } else {
          const A = vadd(v3(ft.p.x, ft.p.y + LEG.footHalfH * hs, ft.p.z), qrot(footQ, v3(0, LEG.ankleUp * hs, LEG.ankleBack * hs)));
          const ik = legIK(Hreal, A, kneeDirFor(ft.yaw), LEG.thigh * hs, LEG.shin * hs);
          this.setLeg(s, 'world', ik.thighQ, ik.shinQ, footQ);
        }
      }
    }

    // ---------------------------------------------------------------- ankles feel the ground
    // An ankle can only push as hard as the weight on that foot allows, or the foot rolls onto
    // its toe or heel. The heel is closer to the ankle than the toe, so toes-down can be stronger.
    for (const s of ['L', 'R']) {
      const aj = J[`ankle${s}`];
      if (aj.targetWorld) { aj.strengthScale = 1; continue; }
      const qBdes = qmul(qmul(aj.a.q, aj.qRest), aj.target);
      const err = qtoRotVec(qmul(qBdes, qconj(aj.b.q)));
      const lever = (vdot(err, qrot(aj.b.q, v3(1, 0, 0))) > 0 ? 0.15 : 0.06) * hs;
      aj.strengthScale = clamp(Math.max(18, 0.9 * load[s] * lever) / aj.maxTorque, 0, 1);
    }

    // ---------------------------------------------------------------- spine, head, arms (guard)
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

  setLeg(s, mode, hipQ, kneeQ, ankleQ) {
    const J = this.f.body.joints;
    const hip = J[`hip${s}`], knee = J[`knee${s}`], ankle = J[`ankle${s}`];
    if (mode === 'world') {
      hip.targetWorld = hipQ; knee.targetWorld = kneeQ; ankle.targetWorld = ankleQ;
    } else {
      hip.targetWorld = null; knee.targetWorld = null; ankle.targetWorld = null;
      hip.target = hipQ; knee.target = kneeQ; ankle.target = ankleQ;
    }
  }

  startStep(side, fp, feet) {
    const ag = Math.sqrt(this.f.stats.agility ?? 1);
    this.swing = {
      side, t: 0, T: (this.tune.stepT ?? 0.3) / ag, liftTime: 0, lifted: false,
      start: fp[side], end: fp[side], startYaw: yawOf(feet[side].q), endYaw: yawOf(feet[side].q),
    };
    this.stepCount++;
  }

  // keep step targets sensible: never cross the feet, never longer than the legs allow
  legalStep(side, otherP, target, yaw, maxLen = 0.6, allowCross = false) {
    const hs = this.f.body.hs;
    const left = leftOf(yaw), fwd = fwdOf(yaw);
    const rel = vsub(target, otherP);
    let lat = vdot(rel, left), fw = vdot(rel, fwd);
    const sgn = side === 'L' ? 1 : -1;
    if (lat * sgn < 0.14 * hs) {
      if (allowCross) {
        // crossover catch step: legal only in front of the other leg, never onto the other foot
        fw = Math.max(fw, 0.2 * hs);
      } else lat = 0.14 * hs * sgn;
    }
    maxLen *= hs;
    const len = Math.hypot(lat, fw);
    if (len > maxLen) { lat *= maxLen / len; fw *= maxLen / len; }
    return vadd(otherP, vadd(vscale(left, lat), vscale(fwd, fw)));
  }
}
