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
  qmul, qconj, qrot, qyaw, qaxis, qfromBasis, qfromRotVec, qtoRotVec, clamp, wrapAngle, lerp,
} from './math.js';
import { LEG } from './body.js';
import { GetUp } from './getup.js';
import { dropWeapon, DROP } from './combat.js';
import { stanceFor } from './stances.js';
import { balanceStep, releaseLegs, wholeCom, soleCorners, hull } from './balance.js';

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

// Tuning that won its A/B tests and is now on by default (TUNE '{"balanceCatch":0,"singleKd":0,"landKp":0}'
// restores v0.2b): catch steps on the whole-body balance controller with a little COM damping on the
// stance foot, and a firm swing leg while the foot is set down (see INTELLIGENCE_v0.2b.md §4b).
const TUNE_DEFAULTS = { closeWalk: true, atkThresh: 0.09, balanceCatch: 1, singleKd: 8, landKp: 100, riseRate: 0.3, maxSpeed: 0.6, leadBack: 0.12, placeGain: 0.1, travelDist: 0.5, travelFar: 2.0, chainExitV: 0.5,
  // v0.5f footwork (HANDOFF_v0.5f.md): bladed stance kept and recovered after every step
  landHold: 0.5, advance: 1, follow: 1, stagTol: 0.08, keepStag: 1, keepWidth: 0.5, ikRealH: 1,
  // v0.5k closing gait (HANDOFF_v0.5k.md): walking in to strike, the stance foot's balance damps toward the wanted
  // speed instead of toward standing still (closeVRef); a catch step that ends balanced ends the step chain (catchStop m/s)
  closeVRef: 1, catchStop: 0.5,
  // v0.5l (seed 116): the walk-in push only through a foot that carries the body (closeVLoad, x weight); a crossover
  // catch step while falling backwards goes behind the other leg, not in front (crossBack)
  closeVLoad: 0.6, crossBack: 1 };
const REFLEX_JOINTS = ['hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'lowerBack', 'upperBack'];
const deliberateStep = (c) => !!(c.swing && c.swing.deliberate && !c.swing.catch && c.swing.fixedEnd);

// sole corners and convex hull come from balance.js (one copy: the bundle puts every file in one scope)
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
  static defaults = TUNE_DEFAULTS;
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
    this.tune = { ...Controller.defaults, ...(Controller.tune || {}) };
    this.getUp = new GetUp(fighter);
    this.queue = []; this.unweight = null; this.footYawHold = {};
    this.stance = stanceFor(fighter, 'guard');
    this.riseGrace = 0;
  }
  get phase() { return this.mode === 'step' ? 'swing' : 'double'; } // for debug tools

  com() { return wholeCom(this.f); } // body + weapon: everything the feet have to hold up
  footOnGround(foot, tol = 0.01) {
    for (const c of this.f.world.contacts) if (c.a === foot && c.b.isGround && c.sep < tol) return true;
    return false;
  }
  // toes point along the stance: lead foot nearly forward, rear foot turned out (outward = away from centre line)
  stanceFootYaw(side, yaw) {
    const st = this.stance, out = side === 'L' ? 1 : -1;
    return yaw + out * (side === st.lead ? st.leadToe : st.rearToe);
  }
  // where both feet belong for the current stance, around a centre point, facing yaw
  // travel with walking steps (momentum carries the body from foot to foot) rather than
  // deliberate weight-shift-then-step footwork: always (dynamicFootwork), or only for longer
  // distances (travelDist, metres); close-range adjustments stay deliberate
  dynTravel(wantMove, goalDist, toGoal, yaw) {
    if (this.tune.dynamicFootwork) return true;
    const far = !this.tune.travelFar || !this.f.brain || !(this.f.brain.dist < this.tune.travelFar) || (this.closing && this.tune.closeWalk) || (this.downWalk && true); // walk while the foe is far off, or to close in / back off with purpose
    // sideways walking steps cross the legs and trip: walk only roughly forward or back
    const fw = toGoal && goalDist > 1e-6 ? vdot(toGoal, fwdOf(yaw)) / goalDist : 1;
    const along = this.tune.walkBack === false ? fw : Math.abs(fw); // walkBack false: backing off is deliberate footwork, never walking steps
    const td = this.closing && this.tune.closeTravel != null ? this.tune.closeTravel : this.tune.travelDist; // v0.5k: walk in closer when closing to strike
    return !!(this.tune.travelDist && wantMove && goalDist > td && !this.unweight && far && along > (this.tune.travelCone ?? 0.7));
  }

  idealFeet(center, yaw) {
    const st = this.stance, hs = this.f.body.hs, fwd = fwdOf(yaw), left = leftOf(yaw);
    const leadSide = st.lead === 'L' ? 1 : -1;
    const lead = vadd(center, vadd(vscale(left, leadSide * st.width * 0.5 * hs), vscale(fwd, st.stagger * 0.5 * hs)));
    const rear = vadd(center, vadd(vscale(left, -leadSide * st.width * 0.5 * hs), vscale(fwd, -st.stagger * 0.5 * hs)));
    return st.lead === 'L' ? { L: lead, R: rear } : { L: rear, R: lead };
  }

  update(dt) {
    const f = this.f, P = f.body.parts, J = f.body.joints, hs = f.body.hs;
    const com = this.com();
    this.lastCom = com;

    // ---------------------------------------------------------------- fallen?
    this.riseGrace -= dt;
    const fallen = this.riseGrace > 0 || (f.brain && f.brain.picking) ? (P.pelvis.pos.y < 0.28 * hs || P.head.pos.y < 0.45 * hs) : (P.head.pos.y < 0.85 * hs || P.pelvis.pos.y < 0.5 * hs);
    if (!f.down && (fallen || f.out)) {
      f.down = true; f.downTime = f.world.time; f.falls = (f.falls ?? 0) + 1;
      this.mode = 'stand'; this.swing = null; this.pending = null; this.requestKick = null; this.queue = []; this.unweight = null; this.wpS = null;
      this.getUp.reset();
      if (f.brain) f.brain.action = null;
      if (f.weapon && !f.weapon.dropped && (DROP.chance >= 1 || (f.brain && f.brain.rng() < DROP.chance))) dropWeapon(f);
      f.events.push({ t: f.world.time, type: 'fall', who: f.name, text: f.out ? `${f.name} collapses.` : `${f.name} falls over.`, cls: 'warn' });
    }
    if (f.down) { releaseLegs(f); this.getUp.update(dt); return; }
    // tired muscles are weaker (stamina), injured ones too (v0.3 multiplies in here)
    for (const j of Object.values(J)) j.strengthScale = f.fatigueScale * (j.injuryScale ?? 1);
    // reflex: when the body starts to fall, a brief, bounded burst of extra strength in the legs and
    // trunk (startle / righting reflex). Still muscle torque, never an outside force; it costs stamina
    // like any other effort, has a cooldown, and every burst is logged. tune.reflex = extra fraction
    // (0 = off), tune.reflexDur seconds, tune.reflexCool seconds between bursts.
    this.reflexLeft = (this.reflexLeft ?? 0) - dt; this.reflexCool = (this.reflexCool ?? 0) - dt;
    const rx = this.tune.reflex ?? Controller.reflex ?? 0;
    if (rx > 0) {
      const falling = (this.swing && this.swing.catch) || (this.debug.cpOut ?? 0) > (this.tune.reflexThresh ?? 0.04) * hs;
      if (falling && this.reflexLeft <= 0 && this.reflexCool <= 0) {
        this.reflexLeft = this.tune.reflexDur ?? 0.25; this.reflexCool = this.tune.reflexCool ?? 1.0;
        f.reflexes = (f.reflexes ?? 0) + 1;
        f.events.push({ t: f.world.time, type: 'reflex', who: f.name, text: `${f.name} lurches, straining to stay upright.` });
      }
      if (this.reflexLeft > 0) for (const n of REFLEX_JOINTS) J[n].strengthScale *= 1 + rx;
    }

    // ---------------------------------------------------------------- intent
    let desiredYaw = this.yaw;
    if (f.brain) {
      const foe = f.brain.intent(dt);
      if (foe) { const to = vflat(vsub(foe.body.parts.pelvis.pos, P.pelvis.pos)); if (vlen(to) > 0.05) desiredYaw = Math.atan2(to.x, to.z); }
    }
    if (this.faceTarget) { const to = vflat(vsub(this.faceTarget, P.pelvis.pos)); if (vlen(to) > 0.05) desiredYaw = Math.atan2(to.x, to.z); }
    const opp = !f.brain && f.opponent && !f.opponent.down ? f.opponent : null;
    if (opp) {
      const to = vflat(vsub(opp.body.parts.pelvis.pos, P.pelvis.pos));
      const dist = vlen(to);
      if (dist > 0.05) desiredYaw = Math.atan2(to.x, to.z);
      const circle = vscale(leftOf(desiredYaw), Math.sin(f.world.time * 0.4 + f.seedPhase) * 0.3);
      this.goal = vadd(vflat(P.pelvis.pos), vadd(vscale(vnorm(to), dist - this.engageDist), circle));
    } else if (f.opponent && !f.brain) {
      this.goal = null; // opponent is down: stand guard
    }
    this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(desiredYaw - this.yaw), -2.5 * dt, 2.5 * dt));
    const yaw = this.yaw, fwd = fwdOf(yaw), left = leftOf(yaw);
    const wantVariant = (f.brain && f.brain.stanceVariant) || 'guard';
    if (this.mode === 'stand' || !this.variant) this.variant = wantVariant; // stance changes only with both feet down
    this.stance = { ...stanceFor(f, this.variant), ...(this.tune.stance || {}) };
    if (this.tune.stagK && this.variant !== 'pickup') this.stance.stagger *= this.tune.stagK;
    if (this.tune.depthAdd && this.variant !== 'pickup') this.stance.depth += this.tune.depthAdd;
    const STC = this.stance;
    this.standH = STC.depth;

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
    // contact forces are spiky (impacts, chatter): decisions use a smoothed reading
    if (!this.loadF) this.loadF = { ...load };
    for (const k of ['L', 'R']) this.loadF[k] += (load[k] - this.loadF[k]) * Math.min(1, dt / 0.06);
    const loadRaw = load;
    if (this.tune.smoothLoad) Object.assign(load, this.loadF);
    void loadRaw;
    // which feet are really on the floor (a foot that touched down 1 cm short isn't standing on anything)
    this.gndT = this.gndT || { L: 0, R: 0 };
    for (const k of ['L', 'R']) {
      const on = load[k] > 0.02 * W || this.footOnGround(feet[k], 0.002);
      this.gndT[k] = on ? 0 : this.gndT[k] + dt;
    }
    const grounded = { L: this.gndT.L < 0.08, R: this.gndT.R < 0.08 };
    this.bothT = this.mode === 'stand' && grounded.L && grounded.R ? (this.bothT || 0) + dt : 0;
    this.bothPlanted = this.bothT > 0.15;
    this.airAnchor = this.airAnchor || {};
    for (const k of ['L', 'R']) if (grounded[k] || this.mode !== 'stand') this.airAnchor[k] = null; else if (!this.airAnchor[k]) this.airAnchor[k] = this.lastLand && this.lastLand.side === k ? this.lastLand.p : fp[k];
    const comH = Math.max(0.5, com.p.y);
    const omega = Math.sqrt(G / comH);
    const comXZ = vflat(com.p), vXZ = vflat(com.v);
    const cp = vadd(comXZ, vscale(vXZ, 1 / omega)); // capture point: where the body would come to rest
    // v0.5e: a foot just set down by a deliberate step rests on the floor but carries no weight yet
    // (the weight is still over the other foot). It is part of the base: the weight shift onto it is
    // what comes next. Counting it out made a catch step drag it straight back (the shuffle).
    const justSet = (k) => (this.tune.landHold ?? 0) > 0 && this.lastLand && this.lastLand.side === k && this.sinceDelib !== undefined && this.sinceDelib < (this.tune.landHold ?? 0) && feet[k].pos.y < (LEG.footHalfH + 0.015) * hs;
    const gFeet = ['L', 'R'].filter((k) => grounded[k] || this.mode !== 'stand' || justSet(k));
    const poly = hull((gFeet.length ? gFeet : ['L', 'R']).flatMap((k) => soleCorners(feet[k])));
    const cpOut = outside(cp, poly);
    const center = vscale(vadd(fp.L, fp.R), 0.5);
    const toGoal = this.goal && !this.noMove ? vsub(this.goal, center) : v3();
    const goalDist = vlen(toGoal);
    Object.assign(this.debug, { cp, support: center, load, cpOut });

    // desired travel velocity (slows down near the goal)
    const maxSpeed = (this.tune.maxSpeed ?? 0.4) * Math.sqrt(f.stats.agility ?? 1) * (this.speedBoost ?? 1);
    // while catching balance, forget about travelling: recover first
    const recovering = cpOut > 0.04 * hs || (this.swing && this.swing.catch);
    // backing away is slower than advancing (people give ground carefully: falling backwards is the worst fall)
    const backing = goalDist > 1e-6 && vdot(toGoal, fwdOf(this.yaw)) < -0.5 * goalDist;
    const vMax = backing && this.tune.backSpeed ? Math.min(maxSpeed, this.tune.backSpeed) : maxSpeed;
    const vDes = goalDist > 0.1 && !recovering ? vscale(toGoal, Math.min(vMax, goalDist * 1.0) / goalDist) : v3();

    // ---------------------------------------------------------------- mode switching
    // Stepping is momentum-based (each foot lands relative to the capture point), and each foot
    // lands at its place in the stance — so footwork keeps the stance's width and stagger.
    if (this.mode === 'stand') {
      // just after a planned step lands the base is long and thin: let the weight shift settle it unless clearly falling
      const grace = this.tune.landGrace && this.sinceDelib !== undefined && this.sinceDelib < this.tune.landGrace;
      // just stood up from the ground: the base is the two feet where the get-up left them; small drifts
      // are left to the balance (a hasty catch step from a crouch tends to end in a fall)
      this.upGrace = Math.max(0, (this.upGrace ?? 0) - dt);
      // mid-attack the body is meant to be committed over the front foot (the strike drives the
      // weight forward): small capture-point excursions are left to the balance instead of a hasty step
      const act = f.brain && f.brain.action, committed = act && act.def.kind !== 'block' && act.phase !== 'recover' && this.tune.atkThresh;
      const thresh = grace ? (this.tune.graceThresh ?? 0.08) : this.upGrace > 0 ? (this.tune.upThresh ?? 0.08) : committed ? this.tune.atkThresh : (this.tune.catchThresh ?? 0.03);
      const mustStep = cpOut > thresh * hs && !this.noStep;
      const wantMove = goalDist > 0.15 * hs && !this.noMove && !this.holdFeet;
      const ideal = this.idealFeet(center, yaw);
      const shapeOff = Math.max(vlen(vsub(ideal.L, fp.L)), vlen(vsub(ideal.R, fp.R)));
      const yawOff = Math.max(Math.abs(wrapAngle(yawOf(feet.L.q) - this.stanceFootYaw('L', yaw))), Math.abs(wrapAngle(yawOf(feet.R.q) - this.stanceFootYaw('R', yaw))));
      // v0.5f: the front-to-back stagger is what makes the stance bladed. Half of it lost was still
      // inside the reform tolerance (each foot only 0.07 hs off), so a squared-up stance was never fixed.
      const stagNow = vdot(vsub(fp[STC.lead], fp[other(STC.lead)]), fwd) / hs, stagErr = stagNow - STC.stagger;
      const stagBad = !!this.tune.stagTol && Math.abs(stagErr) > this.tune.stagTol;
      const reform = !this.noMove && !this.holdFeet && !this.tune.noReform && (shapeOff > (this.tune.reformDist ?? 0.08) * hs || yawOff > 0.6 || stagBad);
      this.debug.why = { shapeOff, yawOff, goalDist, mustStep };
      this.settle -= dt; if (this.sinceDelib !== undefined) this.sinceDelib += dt; if (this.lastDelib) this.lastDelib.age += dt;
      if (this.requestKick && !mustStep) {
        const k = this.requestKick; this.requestKick = null;
        const ks = other(STC.lead); // kick with the rear (power) leg
        this.startStep(ks, fp, feet);
        Object.assign(this.swing, { kick: k, T: k.T, kickStart: fp[ks] });
        this.mode = 'step';
      } else if (this.requestDelib && !mustStep && !this.unweight) {
        // a deliberate step the fighting AI asked for (stepping in before a blow): shift the weight
        // off the foot first, like any deliberate footwork
        const r = this.requestDelib; this.requestDelib = null;
        this.unweight = { side: r.side, target: this.legalStep(r.side, fp[other(r.side)], vadd(fp[r.side], r.delta), yaw, 0.7), t: 0 };
        this.nextDelib = { side: r.side, lead: false };
      } else if (this.requestStep && !mustStep) {
        // a step the fighting AI asked for (a lunge with the front foot)
        const r = this.requestStep; this.requestStep = null;
        this.startStep(r.side, fp, feet);
        Object.assign(this.swing, { fixedEnd: vadd(fp[r.side], r.delta), T: r.T });
        this.mode = 'step';
      } else if (mustStep) {
        // falling: emergency catch step with the lighter foot, placed from momentum
        this.unweight = null;
        // the body is moving away from one foot and onto the other: swing the foot it's leaving
        // (that one is unloading anyway); a clear load difference wins over geometry
        let cs;
        if (this.tune.catchLighter) cs = load.L < load.R ? 'L' : 'R';
        else {
          const dL = vlen(vsub(cp, fp.L)), dR = vlen(vsub(cp, fp.R)), lf = this.loadF;
          cs = dL > dR ? 'L' : 'R';
          if (Math.abs(lf.L - lf.R) > 0.5 * W) cs = lf.L < lf.R ? 'L' : 'R';
        }
        this.startStep(cs, fp, feet);
        this.swing.catch = true;
        this.mode = 'step';
      } else if (this.tune.quickAdv && this.closing && wantMove && !this.unweight && this.settle <= 0 && goalDist > (this.tune.qaMin ?? 0.08) * hs
        && vdot(toGoal, fwd) > 0.7 * goalDist && f.brain && f.brain.dist < (this.tune.qaFar ?? 9) && cpOut < (this.tune.qaCp ?? 0.02) * hs
        && (this.lastDelib && this.lastDelib.quick && this.lastDelib.lead && this.lastDelib.age < 0.8
          ? load[STC.lead] > (this.tune.qaLoad ?? 0) * W // the follow: once the weight has ridden onto the front foot
          : vlen(vXZ) < (this.tune.qaV ?? 9) && !stagBad && shapeOff < (this.tune.qaShape ?? 9) * hs)) {
        // v0.5k quick advance (Nick: "fights should be much shorter and filled with trading blows"): closing
        // in with a blow planned, the fencer's advance: the front foot steps out, the body rides forward
        // onto it, the rear foot follows straight away to its place in the stance. No weight-shift wait
        // before each step (that wait was ~40% of all closing time); each step ~0.25 s.
        const id0 = this.idealFeet(v3(), yaw), lead = STC.lead, rear = other(lead);
        const fol = this.lastDelib && this.lastDelib.quick && this.lastDelib.lead && this.lastDelib.age < 0.8;
        const side = fol ? rear : lead, st = other(side);
        const len = Math.min(goalDist, (this.tune.qaLen ?? 0.22) * hs);
        const want = fol ? vsub(fp[st], id0[st]) : vadd(vsub(fp[st], id0[st]), vscale(fwd, len));
        const tgt = this.legalStep(side, fp[st], vadd(want, id0[side]), yaw, 0.7);
        this.startStep(side, fp, feet);
        Object.assign(this.swing, { fixedEnd: tgt, quick: true, qLead: !fol, T: (this.tune.qaT ?? 0.26) / Math.sqrt(f.stats.agility ?? 1), deliberate: !!this.tune.qaDelib });
        this.nextDelib = { side, lead: !fol, quick: true, follow: fol };
        this.quickSteps = (this.quickSteps ?? 0) + 1;
        this.mode = 'step';
      } else if ((wantMove || reform) && this.settle <= 0 && !this.unweight && !this.dynTravel(wantMove, goalDist, toGoal, yaw)) {
        // deliberate footwork: the foot that has furthest to go moves; it lands exactly at its
        // place in the stance around the new centre
        const stepMax = (STC.variant === 'mobile' ? 0.3 : 0.24) * hs;
        const move = goalDist > 0.1 * hs ? vscale(toGoal, Math.min(1, stepMax / goalDist)) : v3();
        let want = this.idealFeet(vadd(center, move), yaw);
        let side = vlen(vsub(want.L, fp.L)) >= vlen(vsub(want.R, fp.R)) ? 'L' : 'R';
        // v0.5f (tune.follow): any step that opened the stance up (a deliberate step, a step-in before a
        // blow, a lunge) is followed by the other foot back to its place in the stance around the foot
        // that just landed: a gathering step forward, or the front foot drawn back after a retreat.
        // Before, the reform step chose by "furthest from the ideal around the centre", often the foot
        // that had just moved, and stepped it straight back (the advance that never got anywhere).
        const fol = this.tune.follow && this.lastDelib && this.lastDelib.age < (this.tune.followWin ?? 1.5) && !this.lastDelib.follow && shapeOff > (this.tune.reformDist ?? 0.08) * hs;
        if (stagBad && !fol && (stagErr > 0 || !(this.tune.advance && wantMove && goalDist > 0.1 * hs))) {
          // restore the stagger with one foot, the one whose move also suits where the fighter is going:
          // too short and not backing off: the front foot steps out; too short and backing off: the rear
          // foot steps back; too long: the rear foot gathers up (or the front foot comes back if retreating)
          const back = wantMove && vdot(toGoal, fwd) < 0;
          side = (stagErr < 0) !== back ? STC.lead : other(STC.lead);
          const id0 = this.idealFeet(v3(), yaw), st = other(side);
          want = this.idealFeet(vsub(fp[st], id0[st]), yaw);
          this.nextDelib = { side, lead: false, follow: true };
          this.stagFixes = (this.stagFixes ?? 0) + 1;
        } else if (fol) {
          side = other(this.lastDelib.side);
          const id0 = this.idealFeet(v3(), yaw), st = other(side);
          want = this.idealFeet(vsub(fp[st], id0[st]), yaw);
          this.nextDelib = { side, lead: false, follow: true };
          this.follows = (this.follows ?? 0) + 1;
        } else if (this.tune.advance && wantMove && goalDist > 0.1 * hs) {
          // travelling: step-and-follow. The foot nearer the goal steps out first, then the other
          // foot follows to its place in the stance around the foot that just landed.
          const fresh = this.lastDelib && this.lastDelib.age < 1.5;
          if (fresh && this.lastDelib.lead) {
            side = other(this.lastDelib.side);
            const id0 = this.idealFeet(v3(), yaw), st = other(side);
            want = this.idealFeet(vsub(fp[st], id0[st]), yaw);
            this.nextDelib = { side, lead: false };
          } else {
            // the foot whose place in the stance is on the travel side goes first (forward: the lead foot)
            const id0 = this.idealFeet(v3(), yaw);
            side = vdot(vsub(id0.L, id0.R), toGoal) >= 0 ? 'L' : 'R';
            const st = other(side);
            // the stepping foot lands its stance offset from the standing foot, plus the travel
            const adv = this.tune.advStep ? vscale(toGoal, Math.min(1, this.tune.advStep * hs / goalDist)) : move;
            want = this.idealFeet(vadd(vsub(fp[st], id0[st]), adv), yaw);
            this.nextDelib = { side, lead: true };
          }
        } else this.nextDelib = { side, lead: false };
        this.unweight = { side, target: this.legalStep(side, fp[other(side)], want[side], yaw, 0.6), t: 0 };
      } else if ((wantMove || reform) && this.settle <= 0 && this.dynTravel(wantMove, goalDist, toGoal, yaw)) {
        const side = wantMove ? (vdot(vsub(fp.L, fp.R), toGoal) >= 0 ? 'L' : 'R') : (vlen(vsub(ideal.L, fp.L)) >= vlen(vsub(ideal.R, fp.R)) ? 'L' : 'R');
        this.startStep(side, fp, feet);
        this.mode = 'step';
      }
      if (this.unweight && this.mode === 'stand') {
        // shift the weight over the other foot first; lift only once it's really there
        const uw = this.unweight; uw.t += dt;
        const stay = vlerp(fp[other(uw.side)], fp[uw.side], this.tune.inner ?? 0.15);
        const there = vlen(vsub(comXZ, stay)) < (this.tune.uwDist ?? 0.035) * hs && vlen(vXZ) < (this.tune.uwV ?? 0.12) && load[uw.side] < (this.tune.uwLoad ?? 0.15) * W;
        if (uw.t > 2.0) { this.unweight = null; } // couldn't shift the weight: give up this step
        if (this.unweight && (there || (uw.t > 1.2 && vlen(vXZ) < 0.15))) {
          this.unweight = null;
          this.startStep(uw.side, fp, feet);
          // v0.5e: the weight stays over the standing foot during a deliberate step, so the swinging
          // foot can only reach so far from the hips. A longer target left the foot hanging in the air
          // until a catch step pulled it back where it started (the "shuffle" that never closed distance).
          let tgt = uw.target;
          const rch = (this.tune.stepReach ?? 0.4) * hs, pel = vflat(f.body.parts.pelvis.pos), off = vsub(vflat(tgt), pel);
          if (rch > 0 && vlen(off) > rch) tgt = vadd(pel, vscale(off, rch / vlen(off)));
          Object.assign(this.swing, { fixedEnd: tgt, deliberate: true, T: (STC.variant === 'mobile' ? 0.26 : 0.32) / Math.sqrt(f.stats.agility ?? 1) });
          this.mode = 'step';
        }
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
      if (s.fixedEnd && u < 0.85) {
        // planned footwork: land where the stance says, unless the body has started to fall
        const stanceSole = soleCorners(feet[st]);
        const landing = [v3(s.fixedEnd.x + 0.1, 0, s.fixedEnd.z), v3(s.fixedEnd.x - 0.1, 0, s.fixedEnd.z), v3(s.fixedEnd.x, 0, s.fixedEnd.z + 0.1), v3(s.fixedEnd.x, 0, s.fixedEnd.z - 0.1)];
        const lim = s.deliberate ? 0.03 : 0.05;
        // v0.5f (tune.delibHull): a deliberate step whose capture point drifts toward where the foot is
        // going is doing what it should; only a drift outside the stance foot plus the landing spot is a fall
        const narrow = s.deliberate && !this.tune.delibHull;
        if (outside(cp, narrow ? hull(stanceSole) : hull([...stanceSole, ...landing])) > lim * hs) { s.fixedEnd = null; s.catch = true; s.deliberate = false; }
        else { s.end = this.legalStep(s.side, fp[st], s.fixedEnd, yaw, 0.7); s.endYaw = this.stanceFootYaw(s.side, yaw); }
      }
      if (u < 0.85 && !s.kick && !s.fixedEnd) {
        // this foot's place in the stance, relative to the stance centre
        // travelling steps are compact (a wide base sways the body side to side on every step);
        // the settling steps open out to the full stance
        const idealC = this.idealFeet(v3(), yaw)[s.side];
        const speedFrac = clamp(Math.max(vlen(vDes), vlen(vXZ)) / (this.tune.compactSpeed ?? 0.25), 0, 1);
        const sgnL = s.side === 'L' ? 1 : -1;
        // v0.5f (tune.keepStag): in fighting range catch steps and the steps that follow them keep the
        // stance's front-to-back stagger; compacting it on every moving step squared the feet up
        const fight = this.tune.keepStag && f.brain && f.brain.dist < (this.tune.travelFar ?? 2.0);
        const kS = fight ? this.tune.keepStag : 0, kW = fight ? (this.tune.keepWidth ?? 0) : 0;
        const lat = lerp(vdot(idealC, left), sgnL * 0.12 * hs, speedFrac * (1 - kW)), stag = lerp(vdot(idealC, fwd), sgnL * (STC.lead === 'L' ? 1 : -1) * 0.06 * hs, speedFrac * (1 - kS));
        let target = vadd(cp, vadd(vscale(left, lat), vscale(fwd, stag)));
        // travelling at the desired speed: land slightly behind the capture point; faster than wanted: further ahead (brakes)
        target = vadd(target, vscale(vsub(vXZ, vDes), this.tune.placeGain ?? 0.03));
        target = vsub(target, vscale(vDes, this.tune.leadBack ?? 0.05));
        // v0.5k (tune.closeShift): walking in to strike, the stance's stagger is kept, so the lead foot landed
        // ahead of the capture point (a brake) and the rear foot behind it (a push): the two cancelled and the
        // walk crawled at ~0.14 m/s. Land the lead foot no further ahead than the capture point.
        if (this.tune.closeShift && this.closing && !s.catch && vdot(vDes, fwd) > 0.1) {
          const ahead = vdot(vsub(target, cp), fwd);
          if (s.side === STC.lead && ahead > 0) target = vsub(target, vscale(fwd, ahead * this.tune.closeShift));
          else if (s.side !== STC.lead && this.tune.closeRear) target = vsub(target, vscale(fwd, this.tune.closeRear * hs));
        }
        s.end = this.legalStep(s.side, fp[st], target, yaw, 0.65, s.catch);
        s.endYaw = this.stanceFootYaw(s.side, yaw);
      }
      const ut = smooth(clamp((u - 0.1) / 0.75, 0, 1));
      let p = vlerp(s.start, s.end, ut);
      p.y = 0.07 * hs * Math.sin(Math.PI * clamp(u * 1.05, 0, 1));
      if (s.kick) {
        // front kick: chamber the knee, drive the foot at the target, pull it back, set it down
        const tp = s.kick.target.pos, st0 = fp[st];
        const chamber = vadd(vlerp(s.kickStart, st0, 0.5), vscale(fwd, 0.15 * hs)); chamber.y = 0.4 * hs;
        const strike = vlerp(st0, vflat(tp), 0.85); strike.y = clamp(tp.y - 0.1, 0.35, 0.85) * hs;
        if (u < 0.3) p = vlerp(vadd(s.kickStart, v3(0, 0.05, 0)), chamber, smooth(u / 0.3));
        else if (u < 0.55) p = vlerp(chamber, strike, smooth((u - 0.3) / 0.25));
        else if (u < 0.8) p = vlerp(strike, chamber, smooth((u - 0.55) / 0.25));
        else { const land = vadd(s.kickStart, vscale(fwd, 0.05)); p = vlerp(chamber, land, smooth((u - 0.8) / 0.2)); p.y *= 1 - smooth((u - 0.8) / 0.2); }
        if (s.t > s.T) p = v3(s.kickStart.x, -0.03 * hs, s.kickStart.z);
      }
      if (s.t > s.T) p.y = -0.03 * hs * Math.min(1, (s.t - s.T) / 0.08); // reach down until contact
      footTargets[s.side] = { p, yaw: s.startYaw + wrapAngle(s.endYaw - s.startYaw) * ut, planted: false };
      footTargets[st] = { p: fp[st], yaw: yawOf(feet[st].q), planted: true };

      const touching = this.footOnGround(feet[s.side], 0.003) || load[s.side] > 0.05 * W;
      if ((u > 0.7 && touching) || s.t > s.T + 0.2) {
        // landed: keep stepping, or settle into the guard stance
        this.lastLand = { side: s.side, p: s.end ? vflat(s.end) : fp[s.side] };
        const fpNew = { ...fp, [s.side]: vflat(feet[s.side].pos) };
        const polyNew = hull([...soleCorners(feet.L), ...soleCorners(feet.R)]);
        const idealNow = this.idealFeet(vscale(vadd(fpNew.L, fpNew.R), 0.5), yaw);
        const shaped = Math.max(vlen(vsub(idealNow.L, fpNew.L)), vlen(vsub(idealNow.R, fpNew.R))) < (this.tune.reformDist ?? 0.08) * hs;
        const calm = vlen(vXZ) < 0.3 && outside(cp, polyNew) < 0.01 && (goalDist < 0.15 * hs || this.noMove) && (shaped || this.noMove || this.tune.noReform);
        if (s.fixedEnd || s.kick) {
          if (s.quick) { this.sinceDelib = 0; this.lastDelib = { side: s.side, lead: s.qLead, quick: true, follow: !s.qLead, age: 0 }; }
          else if (s.deliberate) { this.sinceDelib = 0; this.lastDelib = { ...(this.nextDelib || { side: s.side }), age: 0 }; }
          else if (s.fixedEnd && !s.kick && this.tune.follow) { this.sinceDelib = 0; this.lastDelib = { side: s.side, lead: true, age: 0 }; } // a lunge or step-in: the other foot follows
          this.mode = 'stand'; this.settle = s.quick ? (this.tune.qaSettle ?? 0.05) : 0.15; this.swing = null;
          footTargets = {};
        } else if (calm || this.noStep || (this.tune.catchStop && s.catch && vlen(vXZ) < this.tune.catchStop && outside(cp, polyNew) < 0.01) || ((this.tune.chainExit || (this.tune.travelDist && !this.dynTravel(true, goalDist, toGoal, yaw))) && vlen(vXZ) < (this.tune.chainExitV ?? 0.3) && outside(cp, polyNew) < 0.01)) {
          // balanced again: stop the momentum chain; deliberate footwork takes over the travelling
          this.queue = [];
          this.mode = 'stand'; this.swing = null; this.settle = 0.25;
          footTargets = {};
        } else {
          // keep stepping: don't lift the other foot until the one that just landed has taken the weight
          this.pending = { side: st, t: 0, landed: s.side };
          this.swing = null;
        }
      }
    }

    // ---------------------------------------------------------------- posture & legs
    // lean the torso back against unwanted momentum (people brake with their upper body too)
    const excess = vsub(vXZ, vDes);
    const leanK = this.tune.leanK ?? 0;
    const lean = STC.lean - clamp(vdot(excess, fwd) * leanK, -0.15, 0.3);
    const side = clamp(vdot(excess, left) * leanK, -0.2, 0.2);
    // hips square to the stance: a sword-side lead turns the hips a little toward the weapon side
    const hipYaw = (this.tune.hipYaw ?? 0) + (this.hipTwist ?? 0); // hips square to the opponent (turned hips destabilised armed footwork in tests)
    const pelvisQ = qmul(qmul(qyaw(yaw + hipYaw), qaxis(v3(0, 0, 1), -side)), qaxis(v3(1, 0, 0), lean));
    this.pelvisQDes = pelvisQ; // the trunk orientation the controller wants (the stability assist holds this lean, not vertical)
    const stanceH = this.standH * hs;
    const kneeDirFor = (fy) => fwdOf(yaw + wrapAngle(fy - yaw) / 2);
    let balCom = center;

    if (this.mode === 'stand') {
      // hips go where the centre of mass sits over the feet; react to the capture point (balance)
      const comOffset = vsub(comXZ, vflat(P.pelvis.pos));
      // weight split between the feet: the stance's default, or what the attack calls for
      const leadS = STC.lead, rearS = other(leadS);
      let wp = vlerp(fp[rearS], fp[leadS], this.weightBias ?? (1 - STC.rearWeight));
      // the weight point glides (no sudden shifts that build momentum)
      if (!this.wpS) this.wpS = wp;
      { const d = vsub(wp, this.wpS), L = vlen(d), mv = (this.tune.wpSpeed ?? 0.3) * dt; this.wpS = (L > mv && this.tune.glide) ? vadd(this.wpS, vscale(d, mv / L)) : wp; }
      wp = this.wpS;
      if (this.unweight) wp = vlerp(fp[other(this.unweight.side)], fp[this.unweight.side], this.tune.inner ?? 0.15); // weight onto the inner part of the standing foot
      // an airborne foot in the stance: the weight stays over the foot that is really down
      const air = ['L', 'R'].filter((k) => !grounded[k]);
      if (air.length === 1) wp = vlerp(fp[other(air[0])], fp[air[0]], this.tune.inner ?? 0.15);
      this.airFoot = air.length === 1 ? air[0] : null;
      balCom = wp;
      let target = vsub(wp, comOffset);
      const cpErr = vsub(cp, wp);
      this.balI = vadd(this.balI, vscale(vsub(comXZ, wp), dt * 1.5));
      this.balI = v3(clamp(this.balI.x, -0.06, 0.06), 0, clamp(this.balI.z, -0.06, 0.06));
      target = vsub(target, vadd(vadd(vscale(cpErr, 1.0), vscale(vXZ, this.tune.vDamp ?? 0.5)), this.balI));
      // never ask for a centre of mass outside the feet
      const comWant = vadd(target, comOffset);
      // ...and never right over one foot's centre either: keep a margin inside the stance
      const oc = !this.tune.marginClamp;
      const ab = vsub(fp.R, fp.L), t = clamp(vdot(vsub(comWant, fp.L), ab) / Math.max(vdot(ab, ab), 1e-9), oc ? 0 : 0.15, oc ? 1 : 0.85);
      const onSeg = vadds(fp.L, ab, t), dd = vsub(comWant, onSeg), Ld = vlen(dd), lim = (oc ? 0.06 : 0.04) * hs;
      if (Ld > lim) target = vsub(vadd(onSeg, vscale(dd, lim / Ld)), comOffset);
      this.debug.pelvisDes = target;
      // move the hips a small step from where they are (never a far-off pose that yanks a foot up)
      // a long or wide stance sinks the hips: both ankles must stay within reach of a nearly straight leg
      let reachH = stanceH;
      for (const s of ['L', 'R']) {
        const sx = s === 'L' ? 1 : -1;
        const hipW = vadd(v3(target.x, 0, target.z), qrot(qyaw(yaw), v3(LEG.hipX * sx * hs, 0, 0)));
        const d = vlen(vsub(vflat(hipW), fp[s])), Lr = (this.tune.reach ?? 0.95) * (LEG.thigh + LEG.shin) * hs;
        const ankleY = (LEG.footHalfH + LEG.ankleUp) * hs;
        reachH = Math.min(reachH, ankleY + Math.sqrt(Math.max(0, Lr * Lr - d * d)) - LEG.hipY * hs);
      }
      // v0.5f (tune.airSink): a foot set down at the end of a long step often hangs 1-2 cm above the floor
      // (the hips stand a little higher than asked): sink the hips until it is really down and can take weight
      if (this.airFoot && this.tune.airSink) reachH -= this.tune.airSink * hs;
      { const want = Math.max(reachH, 0.6 * stanceH), cur = this.standHNow ?? stanceH, r = (this.tune.sinkRate ?? 100) * dt;
        // rising from a crouch after a fall: slowly, so the balance can follow (Controller.defaults.riseRate)
        const up = this.rising ? (this.tune.riseRate ?? 0.3) * dt : r;
        this.standHNow = clamp(want, cur - r, cur + up); if (this.rising && this.standHNow >= want - 1e-3) this.rising = false; }
      const pelvisP = v3(target.x, this.standHNow, target.z);
      const err = vsub(pelvisP, P.pelvis.pos), eL = vlen(err), maxShift = 0.05 * hs;
      const pStep = eL > maxShift ? vadd(P.pelvis.pos, vscale(err, maxShift / eL)) : pelvisP;
      const qe = qtoRotVec(qmul(pelvisQ, qconj(P.pelvis.q))), qeL = vlen(qe);
      const qStep = qeL > 0.12 ? qmul(qfromRotVec(vscale(qe, 0.12 / qeL)), P.pelvis.q) : pelvisQ;
      for (const s of ['L', 'R']) {
        const sx = s === 'L' ? 1 : -1;
        // a planted foot holds the angle it landed with (otherwise it slowly screws into the floor)
        if (this.footYawHold[s] === undefined) this.footYawHold[s] = yawOf(feet[s].q);
        const fy = this.footYawHold[s];
        const footQ = qyaw(fy);
        const fpS = this.airAnchor && this.airAnchor[s] ? this.airAnchor[s] : fp[s];
        const A = vadd(v3(fpS.x, LEG.footHalfH * hs - (this.airFoot === s ? 0.04 : 0.01) * hs, fpS.z), qrot(footQ, v3(0, LEG.ankleUp * hs, LEG.ankleBack * hs)));
        // v0.5f (tune.ikRealH): a lightly loaded foot's leg is posed from where the hip really is. Posed
        // from the lower hip the controller wants, the knee bent for a hip 3-4 cm lower than the real
        // one and lifted the foot off the floor; a foot that never touches can't take the weight, so the
        // next catch step dragged it back (the step that undid itself).
        const pH = this.tune.ikRealH && load[s] < (this.tune.ikRealLoad ?? 0.3) * W && P.pelvis.pos.y > pStep.y ? v3(pStep.x, P.pelvis.pos.y, pStep.z) : pStep;
        const H = vadd(pH, qrot(qStep, v3(LEG.hipX * sx * hs, LEG.hipY * hs, 0)));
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
          // the torso is straightened a little at a time: snapping it upright on one foot kicks
          // the standing leg out backwards
          const qe = qtoRotVec(qmul(pelvisQ, qconj(P.pelvis.q))), qeL = vlen(qe), qm = this.tune.stepQStep ?? 10;
          const pq = qeL > qm ? qmul(qfromRotVec(vscale(qe, qm / qeL)), P.pelvis.q) : pelvisQ;
          this.setLeg(s, 'rel', qmul(qconj(pq), P[`thigh${s}`].q), qmul(qconj(ik.thighQ), ik.shinQ), qmul(qconj(P[`shin${s}`].q), footQ));
        } else {
          const A = vadd(v3(ft.p.x, ft.p.y + LEG.footHalfH * hs, ft.p.z), qrot(footQ, v3(0, LEG.ankleUp * hs, LEG.ankleBack * hs)));
          const ik = legIK(Hreal, A, kneeDirFor(ft.yaw), LEG.thigh * hs, LEG.shin * hs);
          this.setLeg(s, 'world', ik.thighQ, ik.shinQ, footQ);
          // setting the foot down: a stiffer swing leg, so the foot really arrives (a soft one hovers
          // above the floor while the body keeps falling)
          if (this.tune.landKp && this.swing && this.swing.t > 0.7 * this.swing.T) { const J2 = f.body.joints; J2[`hip${s}`].kp = J2[`knee${s}`].kp = J2[`ankle${s}`].kp = this.tune.landKp; }
        }
      }
    }

    // ---------------------------------------------------------------- whole-body balance
    // legs push on the ground with computed torques (see balance.js); the poses above only keep
    // the legs' shape
    if (!this.tune.legacyBalance) {
      const planted = ['L', 'R'].filter((sd) => this.mode === 'stand' ? grounded[sd] : (footTargets[sd] && footTargets[sd].planted));
      const catching = this.mode === 'step' && this.swing && !deliberateStep(this) && !this.tune.balanceCatch;
      // hybrid: the whole-body balance runs once the stance is planted and settled (holding guard,
      // striking, absorbing hits); during footwork transitions the plain muscle control works better
      this.plantedFor = this.mode === 'stand' && !this.unweight ? (this.plantedFor || 0) + dt : 0;
      const settledStance = this.plantedFor > (this.tune.plantDelay ?? 0.3) || this.tune.dynamicFootwork === undefined && !this.tune.hybrid;
      const useBal = this.tune.hybrid ? (settledStance && vlen(vXZ) < (this.tune.hybridV ?? 0.35)) || deliberateStep(this) : true;
      if (catching || !useBal) { releaseLegs(f); this.balInfo = null; } // catch steps / footwork: plain muscle control
      else if (planted.length) {
        let goalCom = this.mode === 'stand' ? balCom : planted.length === 2 ? center : fp[planted[0]];
        // the COM target glides: weight is moved, not thrown (a fast shift over one narrow sole can't be braked)
        if (this.mode === 'stand') {
          if (!this.comGoalS || this.comGoalReset) { this.comGoalS = comXZ; this.comGoalReset = false; }
          const d = vsub(goalCom, this.comGoalS), Ld = vlen(d), mv = (this.tune.comGlide ?? 50) * dt;
          this.comGoalS = Ld > mv ? vadd(this.comGoalS, vscale(d, mv / Ld)) : goalCom;
          goalCom = this.comGoalS;
        } else this.comGoalReset = true;
        if (deliberateStep(this) && planted.length === 1) goalCom = vlerp(fp[planted[0]], this.swing.fixedEnd, this.tune.inner ?? 0.15); // over the inner part of the foot
        // on one foot the body is an inverted pendulum: support the weight and the torso, but leave
        // the horizontal motion to the next foot placement (pulling the COM back fights the step)
        const deliberate = deliberateStep(this);
        // v0.5k (tune.closeKd): walking in with purpose, the single-foot COM damping (singleKd) braked every step
        const sKd = this.closing && this.tune.closeKd != null && this.swing && !this.swing.catch && !this.swing.fixedEnd ? this.tune.closeKd : (this.tune.singleKd ?? 0);
        let gains = planted.length === 1 && !deliberate ? { kp: 0, kd: sKd, ...(this.tune.bal || {}) } : this.tune.bal;
        // shifting the weight onto one foot gently (sideways over a narrow sole is hard to brake)
        if (this.unweight && this.mode === 'stand') gains = { kp: this.tune.uwKp ?? 12, kd: this.tune.uwKd ?? 8, ...(this.tune.bal || {}) };
        let height = this.mode === 'stand' ? (this.standHNow ?? stanceH) : stanceH;
        // one foot down, the other swinging: the stance hip must come low enough for the swing foot to
        // reach its landing spot (a far catch step from a tall stance otherwise hovers above the floor)
        if (this.mode === 'step' && this.swing && this.swing.end && this.tune.stepReach) {
          const sw = this.swing.side, sx = sw === 'L' ? 1 : -1;
          const hipW = vadd(vflat(P.pelvis.pos), qrot(qyaw(yaw), v3(LEG.hipX * sx * hs, 0, 0)));
          const d = vlen(vsub(vflat(hipW), vflat(this.swing.end))), Lr = this.tune.stepReach * (LEG.thigh + LEG.shin) * hs;
          const ankleY = (LEG.footHalfH + LEG.ankleUp) * hs;
          height = Math.max(0.6 * stanceH, Math.min(height, ankleY + Math.sqrt(Math.max(0, Lr * Lr - d * d)) - LEG.hipY * hs));
        }
        if (this.mode === 'step' && this.tune.stepSink) gains = { ...(gains || {}), fyTau: 0 }; // let the stance leg actually sink
        // (only on a foot that really carries the body: pushing for speed through a light foot kicks it out in front
        // and the body falls back, seed 116)
        const walkIn = this.tune.closeVRef && this.closing && this.mode === 'step' && this.swing && !this.swing.catch && !this.swing.fixedEnd && planted.length === 1
          && load[planted[0]] > (this.tune.closeVLoad ?? 0) * W && feet[planted[0]].pos.y < (LEG.footHalfH + 0.02) * hs;
        this.balInfo = balanceStep(f, planted, { com: goalCom, height, q: pelvisQ, v: walkIn ? vscale(vDes, this.tune.closeVRef) : null }, { gains });
        this.debug.balH = height;
      } else { releaseLegs(f); this.balInfo = null; }
    } else releaseLegs(f);

    // ---------------------------------------------------------------- ankles feel the ground
    // An ankle can only push as hard as the weight on that foot allows, or the foot rolls onto
    // its toe or heel. The heel is closer to the ankle than the toe, so toes-down can be stronger.
    for (const s of ['L', 'R']) {
      const aj = J[`ankle${s}`];
      if (aj.targetWorld) continue;
      // which way is the foot being turned? (balance torque if active, else the pose motor's error)
      let err;
      if (aj.tau) err = vscale(aj.tau, -1); // torque on the foot = minus torque on the shin
      else { const qBdes = qmul(qmul(aj.a.q, aj.qRest), aj.target); err = qtoRotVec(qmul(qBdes, qconj(aj.b.q))); }
      const lever = (vdot(err, qrot(aj.b.q, v3(1, 0, 0))) > 0 ? 0.15 : 0.06) * hs;
      // the load the balance controller is about to put on this foot counts (shifting the COP onto a
      // foot is what loads it — capping by the current load alone would forbid the shift)
      const planned = aj.tau && this.balInfo && this.balInfo.shares[s] !== undefined ? this.balInfo.shares[s] * this.balInfo.Ftau.y : 0;
      aj.strengthScale = Math.min(aj.strengthScale, clamp(Math.max(18, 0.9 * Math.max(load[s], planned) * lever) / aj.maxTorque, 0, 1));
    }

    // ---------------------------------------------------------------- spine, head, arms
    if (f.brain) { f.brain.upperBody(dt); return; }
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

  // the get-up hands over from a kneel: the stand controller pushes the hips up over the feet
  // opts.crouch: rising from a deep crouch over both feet; the hips come up slowly (riseRate m/s)
  beginStandFromKneel(opts = {}) {
    const f = this.f;
    f.down = false; this.mode = 'stand'; this.swing = null; this.pending = null;
    this.riseGrace = 1.5; this.settle = 0.6; this.pelvisDesS = null;
    // face the way the body faces now (the yaw from before the fall is stale): turning toward the foe
    // then happens at the usual turning rate, with steps
    { const z = qrot(f.body.parts.pelvis.q, v3(0, 0, 1)); if (Math.hypot(z.x, z.z) > 0.3) this.yaw = Math.atan2(z.x, z.z); }
    if (opts.crouch) { this.upGrace = this.tune.upGrace ?? 1.5; this.standHNow = f.body.parts.pelvis.pos.y; this.rising = true; this.riseGrace = 3; this.settle = 2.5; this.comGoalS = null; this.footYawHold = {}; }
    for (const j of Object.values(f.body.joints)) { j.kp = 22; j.tau = null; j.motorScale = 1; }
    f.getUps = (f.getUps ?? 0) + 1;
    f.events.push({ t: f.world.time, type: 'getup', who: f.name, text: `${f.name} stands up.`, cls: 'good' });
  }

  setLeg(s, mode, hipQ, kneeQ, ankleQ) {
    const J = this.f.body.joints;
    const hip = J[`hip${s}`], knee = J[`knee${s}`], ankle = J[`ankle${s}`];
    hip.kp = knee.kp = ankle.kp = this.tune.legKp ?? 22;
    if (mode === 'world') {
      hip.targetWorld = hipQ; knee.targetWorld = kneeQ; ankle.targetWorld = ankleQ;
    } else {
      hip.targetWorld = null; knee.targetWorld = null; ankle.targetWorld = null;
      hip.target = hipQ; knee.target = kneeQ; ankle.target = ankleQ;
    }
  }

  startStep(side, fp, feet) {
    const ag = Math.sqrt(this.f.stats.agility ?? 1);
    delete this.footYawHold[side];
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
        // v0.5k (tune.crossBack): falling backwards, the crossover goes behind the other leg; forcing it in
        // front put the catch foot 0.4 m ahead of a body falling back (seed 116: ran backwards and fell)
        fw = this.tune.crossBack && fw < 0 ? Math.min(fw, -0.2 * hs) : Math.max(fw, 0.2 * hs);
      } else lat = 0.14 * hs * sgn;
    }
    maxLen *= hs;
    const len = Math.hypot(lat, fw);
    if (len > maxLen) { lat *= maxLen / len; fw *= maxLen / len; }
    return vadd(otherP, vadd(vscale(left, lat), vscale(fwd, fw)));
  }
}
