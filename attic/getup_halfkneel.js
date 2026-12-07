// ATTIC (not built): the half-kneel get-up attempt of Dec 7 (tall kneel → one foot forward → rise).
// Reached upright-on-both-knees reliably; failed when one knee lifted. See INTELLIGENCE_v0.2b.md §4d.
// Getting up after a fall (v0.4 rebuild). A deliberate, staged get-up, the way an armoured fighter
// gets off the ground:
//
//   lie   – lie still a moment (winded), then decide how to get up
//   roll  – if on the back: knee and arm across, roll onto the front
//   hands – hands come under the shoulders
//   push  – push the chest up on straight arms and pull the knees in under the hips
//   quad  – steady on hands and knees
//   foot  – one foot steps forward beside the hands (weight on both hands and the other knee)
//   kneel – the trunk comes up over the front foot and the back knee: a half kneel
//   stand – the front leg drives the body up; the standing controller then takes over
//
// How the body is moved (no outside force does the work):
//  - Limbs that bear weight push on the ground. For each supporting limb, the force the ground
//    should push back with (holding up the chest or the pelvis, moving it toward where the stage
//    wants it) becomes joint torques through the limb's Jacobian transpose, exactly as balance.js
//    does for the feet: torque at joint j = (contact point − joint) × force. Muscles are capped
//    by their strength (fatigue, wounds), so a weak limb cannot lift its share.
//  - Limbs that are moving (a hand going down, a foot coming forward) follow slow pose targets.
//  - The trunk's orientation gets the bounded core-stability assist (stability.js), aimed at the
//    stage's trunk orientation (flat facing down on all fours, upright in the kneel). It weakens
//    with wounds, fatigue and fresh blows, so a badly hurt fighter can fail to get up.
// Every stage waits until the body has settled into it before the next begins: slow and deliberate.
// A stage that times out falls back to the last stable stage and the fighter rests before retrying.
import { wholeCom } from './balance.js';
import { v3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, vflat, qmul, qconj, qrot, qtoRotVec, qfromBasis, qslerp, qfromRotVec, clamp } from './math.js';

const GU_G = 9.81;
const guBasisQ = (Y, Z) => { const Zo = vnorm(vsub(Z, vscale(Y, vdot(Z, Y)))); return qfromBasis(vcross(Y, Zo), Y, Zo); };
const guRv = (x, y = 0, z = 0) => qfromRotVec(v3(x, y, z));
const guRamp = (t, T) => guSmooth(t / T);
const guSmooth = (s) => { s = clamp(s, 0, 1); return s * s * (3 - 2 * s); };

const GU_ARM = (s) => [`shoulder${s}`, `elbow${s}`, `wrist${s}`];
const GU_LEG = (s) => [`hip${s}`, `knee${s}`, `ankle${s}`];

export class GetUp {
  // tuning (GetUp.K); headless tools can override with GETUP='{...}'
  static K = {
    lie: 0.9,          // s lying still before trying
    kp: 7,             // pose motor gain (1/s) for moving limbs: low = slow, deliberate
    chestH: 0.50,      // chest height on all fours (× height scale)
    pelvisH: 0.50,     // pelvis height on all fours
    kneelH: 0.56,      // pelvis height in the half kneel
    tallH: 0.45,       // pelvis height upright on both knees
    handoffH: 0.70,    // pelvis height where the standing controller takes over
    hkp: 30, hkd: 9,   // vertical PD on chest/pelvis (1/s², 1/s)
    xkp: 14, xkd: 7,   // horizontal PD
    mu: 0.6,           // friction share the limbs may use
    shiftZ: 0.2,       // rad the thighs lean sideways to bring the hips over the kneeling knee
    kr: 500, kw: 60,   // hip moment holding the pelvis orientation when kneeling (N·m/rad, N·m·s/rad)
    postureShare: 0.7, // share of a supporting muscle's strength left for its pose motor
    rollAssist: 0.5,   // share of the core assist allowed while rolling over
    restPerTry: 0.6,   // s of extra rest per failed try
    foot: 'L',         // which foot comes forward (the free hand's side)
  };

  constructor(fighter) { this.f = fighter; this.reset(); }
  reset() {
    this.stage = 'lie'; this.t = 0; this.tries = 0; this.rollDir = 1; this.rest = 0;
    this.assist = null; this.dbg = {};
  }
  next(stage) { this.stage = stage; this.t = 0; this.waitT = 0; this.stageStart = this.f.world.time; }

  // ---------------------------------------------------------------- helpers
  // the average point where a body part touches the floor (null if it doesn't)
  groundPoint(part) {
    let n = 0, p = v3();
    for (const c of this.f.world.contacts) if (c.a === part && c.b.isGround && c.sep < 0.02) { n++; p = vadd(p, c.point); }
    return n ? vscale(p, 1 / n) : null;
  }
  // a kneeling leg: the knee's point on the floor, if the knee is down
  kneePoint(s) {
    const J = this.f.body.joints, k = J[`knee${s}`], p = k.a.worldPoint(k.la);
    const r = (this.f.body.parts[`shin${s}`].shape.r ?? 0.05);
    if (p.y > r + 0.09) return null;
    return v3(p.x, 0, p.z); // the knee on the floor (shinCop finds where along the shin the load goes)
  }
  // push the ground with force F (the force the ground returns) at point c through a chain of joints
  push(chain, c, F) {
    const J = this.f.body.joints;
    for (const jn of chain) {
      const j = J[jn], pj = j.a.worldPoint(j.la);
      j.tau = vcross(vsub(c, pj), F);
      j.motorScale = Math.min(j.motorScale ?? 1, GetUp.K.postureShare);
    }
  }
  // the standing/kneeling hips hold the pelvis at an orientation (as balance.js does with its trunk
  // moment): the moment is shared by the hips of the supporting legs and added to their support torques
  trunkHold(sides, qDes, share = 1) {
    const K = GetUp.K, P = this.f.body.parts, J = this.f.body.joints;
    if (!sides.length) return;
    let e = qtoRotVec(qmul(qDes, qconj(P.pelvis.q)));
    e = v3(e.x, 0, e.z); // pitch and roll only: turning is left to the legs' posture
    const w = P.pelvis.angVel;
    const M = vscale(vsub(vscale(e, K.kr), vscale(v3(w.x, 0, w.z), K.kw)), share / sides.length);
    for (const s of sides) { const j = J[`hip${s}`]; j.tau = j.tau ? vadd(j.tau, M) : M; j.motorScale = Math.min(j.motorScale ?? 1, K.postureShare); }
  }
  pose(jn, q, str = 1, kp = GetUp.K.kp) {
    const j = this.f.body.joints[jn];
    j.targetWorld = null; j.target = q; j.kp = kp;
    // str limits only the pose motor; the muscle's full strength stays available for support torques
    j.strengthScale = this.f.fatigueScale * (j.injuryScale ?? 1);
    j.motorScale = str;
  }
  // virtual force that holds a point (chest or pelvis) at a height and moves it toward an xz goal
  // (xz: optional {p, v} of the point steered horizontally, e.g. the whole-body COM; default the body)
  vforce(m, body, h, goalXZ, wy = 1, xz = null) {
    const K = GetUp.K;
    const p = body.pos, v = body.vel;
    let Fy = m * (GU_G * wy + K.hkp * (h - p.y) - K.hkd * v.y);
    Fy = clamp(Fy, 0, 2.2 * m * GU_G);
    let Fx = 0, Fz = 0;
    const hp = xz ? xz.p : p, hv = xz ? xz.v : v, g = xz && xz.gain ? xz.gain : 1;
    if (goalXZ) { Fx = m * (K.xkp * g * (goalXZ.x - hp.x) - K.xkd * hv.x); Fz = m * (K.xkp * g * (goalXZ.z - hp.z) - K.xkd * hv.z); }
    const L = Math.hypot(Fx, Fz), cap = K.mu * Fy;
    if (L > cap) { Fx *= cap / L; Fz *= cap / L; }
    return v3(Fx, Fy, Fz);
  }
  release() {
    for (const j of Object.values(this.f.body.joints)) { j.tau = null; j.motorScale = 1; }
  }

  // returns true while the get-up owns the body
  update(dt) {
    const f = this.f, P = f.body.parts, J = f.body.joints, hs = f.body.hs, K = GetUp.K;
    this.t += dt;
    this.release();
    this.assist = null;
    const chestFront = qrot(P.chest.q, v3(0, 0, 1)), chestUp = qrot(P.chest.q, v3(0, 1, 0));
    // heading: the direction the head points along the ground (kept once on all fours)
    let hf = v3(chestUp.x, 0, chestUp.z);
    if (vlen(hf) < 0.25) hf = v3(chestFront.x, 0, chestFront.z);
    hf = vnorm(hf);
    if (this.heading && ['push', 'quad', 'tall', 'foot', 'kneel', 'stand'].includes(this.stage)) hf = this.heading;
    const u = v3(0, 1, 0), l = vnorm(vcross(u, hf));
    const prone = guBasisQ(hf, vscale(u, -1)), upright = guBasisQ(u, hf);
    const can = f.stamina > 0.06 && !f.out && !(f.cannotStand && f.cannotStand());
    const all = Object.keys(J);
    const relaxAll = (str = 0.15, kp = 4) => { for (const jn of all) { const j = J[jn]; j.targetWorld = null; j.target = null; j.kp = kp; j.strengthScale = str * f.fatigueScale * (j.injuryScale ?? 1); } };
    const pel = P.pelvis.pos.y / hs, chestY = P.chest.pos.y / hs;
    const mass = (names) => names.reduce((m, n) => m + P[n].mass, 0);
    const wMass = f.weapon && !f.weapon.dropped ? f.weapon.bodies.reduce((m, b) => m + b.mass, 0) : 0;
    const mUpper = mass(['chest', 'head', 'upperArmL', 'upperArmR', 'forearmL', 'forearmR', 'handL', 'handR']) + 0.5 * P.abdomen.mass + wMass;
    const mLower = P.pelvis.mass + 0.5 * P.abdomen.mass + mass(['thighL', 'thighR']) + 0.3 * mass(['shinL', 'shinR']);
    const speed = vlen(P.pelvis.vel) + vlen(P.chest.vel);
    this.dbg = { stage: this.stage };

    // ---------------- lie still
    if (this.stage === 'lie' || !can) {
      relaxAll();
      if (can && this.t > K.lie + this.rest && speed < 0.6) {
        this.heading = null;
        this.next(chestFront.y > 0.35 ? 'roll' : 'hands');
      }
      return true;
    }

    // trunk shape: spine straight, head in line
    const spine = (str = 0.8) => { this.pose('lowerBack', guRv(0), str, 10); this.pose('upperBack', guRv(0), str, 10); this.pose('neck', guRv(-0.2), 0.6, 8); };
    for (const jn of ['wristL', 'wristR', 'ankleL', 'ankleR']) this.pose(jn, guRv(0), 0.5, 6);

    // ---------------- roll from the back onto the front
    if (this.stage === 'roll') {
      relaxAll(0.2, 6);
      const d = this.rollDir, side = d > 0 ? 'R' : 'L', oth = d > 0 ? 'L' : 'R';
      // knee up and across, the same arm reaching over, head turning the way of the roll
      this.pose(`hip${side}`, guRv(-1.2, 0, 0.4 * d)); this.pose(`knee${side}`, guRv(1.6));
      this.pose(`shoulder${side}`, guRv(-1.6, 0, 0.5 * d)); this.pose(`elbow${side}`, guRv(-0.3));
      this.pose(`shoulder${oth}`, guRv(-0.2, 0, -0.5 * d), 0.5);
      this.pose('lowerBack', guRv(0, 0.35 * d, 0)); this.pose('upperBack', guRv(0, 0.3 * d, 0)); this.pose('neck', guRv(0.2, 0.7 * d, 0), 0.6);
      // the core helps turn the trunk over (bounded, see stability.js)
      this.assist = { q: prone, share: K.rollAssist };
      if (chestFront.y < -0.55) { this.heading = null; this.next('hands'); }
      else if (this.t > 2.5) { this.rollDir = -d; this.fail('roll', 'lie'); }
      return true;
    }

    // from here on the fighter is face down, head toward hf
    if (!this.heading) this.heading = hf;

    // ---------------- hands under the shoulders
    if (this.stage === 'hands') {
      relaxAll(0.25, 6);
      spine();
      for (const s of ['L', 'R']) {
        const out = s === 'L' ? 1 : -1;
        this.pose(`shoulder${s}`, guRv(-1.1, 0, 0.25 * out), 0.7); this.pose(`elbow${s}`, guRv(-1.5), 0.7);
      }
      this.assist = { q: prone, share: 0.5 };
      if (this.t > 0.6) this.next('push');
      return true;
    }

    // supports used by the remaining stages
    const handC = { L: this.groundPoint(P.handL), R: this.groundPoint(P.handR) };
    const kneeC = { L: this.kneePoint('L'), R: this.kneePoint('R') };
    const pelvisFwd = (x) => vadd(vflat(P.pelvis.pos), vscale(hf, x));
    const ramp = (T) => guRamp(this.t, T);

    // arms holding up the chest (share = how much of the upper body the hands carry)
    const armsCarry = (h, goal, share = 1) => {
      const hands = ['L', 'R'].filter((s) => handC[s]);
      if (!hands.length || share <= 0) return 0;
      const F = vscale(this.vforce(mUpper * share, P.chest, h * hs, goal), 1 / hands.length);
      for (const s of hands) this.push(GU_ARM(s).slice(0, 2), handC[s], F);
      this.dbg.armF = F.y * hands.length;
      return hands.length;
    };
    // kneeling legs: the shin lying on the floor is the base (like a long foot). The force acts at a
    // centre of pressure on the shin: under the pelvis if the shin reaches there, else its nearest end.
    const shinCop = (s, F, from) => {
      const k = J[`knee${s}`], a = J[`ankle${s}`];
      const kp = k.a.worldPoint(k.la), ap = a.a.worldPoint(a.la);
      const k0 = v3(kp.x, 0, kp.z), a0 = v3(ap.x, 0, ap.z);
      const H = Math.max(0.2, from.y);
      const want = v3(from.x - F.x * H / Math.max(F.y, 1), 0, from.z - F.z * H / Math.max(F.y, 1));
      const ab = vsub(a0, k0), L2 = Math.max(vdot(ab, ab), 1e-6);
      const t = clamp(vdot(vsub(want, k0), ab) / L2, 0, 1);
      return vadd(k0, vscale(ab, t));
    };
    // two kneeling legs share the load by where the centre of pressure must be (as the feet do in
    // balance.js): that is what lets the hips move sideways over one knee
    const kneesCarry = (sides, h, goal, wy = 1, m = mLower, xz = null) => {
      const ks = sides.filter((s) => kneeC[s]);
      if (!ks.length) return 0;
      const F = this.vforce(m, P.pelvis, h * hs, goal, wy, xz);
      if (ks.length === 1) this.push([`hip${ks[0]}`, `knee${ks[0]}`], shinCop(ks[0], F, P.pelvis.pos), F);
      else {
        const from = xz ? xz.p : P.pelvis.pos, H = Math.max(0.2, from.y);
        const want = v3(from.x - F.x * H / Math.max(F.y, 1), 0, from.z - F.z * H / Math.max(F.y, 1));
        const a = kneeC.L, ab = vsub(kneeC.R, a);
        const t = clamp(vdot(vsub(want, a), ab) / Math.max(vdot(ab, ab), 1e-4), 0.05, 0.95);
        this.dbg.kShare = t; this.dbg.FxL = vdot(F, l); this.dbg.wantL = vdot(vsub(want, a), l); this.dbg.abL = vdot(ab, l);
        this.push(['hipL', 'kneeL'], shinCop('L', F, P.pelvis.pos), vscale(F, 1 - t));
        this.push(['hipR', 'kneeR'], shinCop('R', F, P.pelvis.pos), vscale(F, t));
      }
      this.dbg.kneeF = F.y;
      return ks.length;
    };
    // ---------------- push up onto hands and knees
    if (this.stage === 'push') {
      relaxAll(0.3, 6);
      spine();
      const r = ramp(1.2);
      for (const s of ['L', 'R']) {
        const out = s === 'L' ? 1 : -1;
        this.pose(`shoulder${s}`, guRv(-1.1 - 0.47 * r, 0, 0.12 * out)); this.pose(`elbow${s}`, guRv(-1.5 * (1 - r)));
        // knees come in under the hips
        this.pose(`hip${s}`, guRv(-0.3 - 1.3 * ramp(1.6), 0, 0.1 * out)); this.pose(`knee${s}`, guRv(0.3 + 1.3 * ramp(1.6)));
        this.pose(`ankle${s}`, guRv(0.6), 0.5, 6);
      }
      armsCarry(0.18 + (K.chestH - 0.18) * r, null);
      kneesCarry(['L', 'R'], 0.15 + (K.pelvisH - 0.15) * ramp(1.6), null, 0.6 + 0.4 * ramp(1.6));
      this.assist = { q: prone, share: 1 };
      const kneesUnder = ['L', 'R'].every((s) => kneeC[s] && Math.abs(vdot(vsub(kneeC[s], vflat(J[`hip${s}`].a.worldPoint(J[`hip${s}`].la))), hf)) < 0.15 * hs);
      if (chestY > K.chestH * 0.8 && pel > K.pelvisH * 0.75 && kneesUnder && this.t > 1.2) this.next('quad');
      else if (this.t > 4) this.fail('push', 'lie');
      return true;
    }

    // all-fours posture for the limbs (pose part); supports are added per stage
    const quadPose = (skipLeg) => {
      for (const s of ['L', 'R']) {
        const out = s === 'L' ? 1 : -1;
        this.pose(`shoulder${s}`, guRv(-1.57, 0, 0.12 * out)); this.pose(`elbow${s}`, guRv(0));
        if (s !== skipLeg) { this.pose(`hip${s}`, guRv(-1.6, 0, 0.1 * out)); this.pose(`knee${s}`, guRv(1.6)); this.pose(`ankle${s}`, guRv(0.6), 0.5, 6); }
      }
    };

    // ---------------- steady on hands and knees
    if (this.stage === 'quad') {
      relaxAll(0.3, 6);
      spine();
      quadPose();
      // the pelvis settles over the knees, the chest over the hands
      const kc = kneeC.L && kneeC.R ? vscale(vadd(kneeC.L, kneeC.R), 0.5) : null;
      armsCarry(K.chestH, null);
      kneesCarry(['L', 'R'], K.pelvisH, kc);
      this.assist = { q: prone, share: 1 };
      if (this.t > 0.6 && speed < 0.4 && kneeC.L && kneeC.R) this.next('tall');
      else if (chestY < 0.3 || pel < 0.3 || this.t > 3) this.fail('quad', 'push');
      return true;
    }

    // the foot that comes forward: the leg whose knee is further back (so the weight can settle over the
    // other knee without having to move forward past it); chosen once, when the step begins
    if (this.stage === 'foot' && this.t < 1e-6 + dt && kneeC.L && kneeC.R) this.fs = vdot(vsub(kneeC.L, kneeC.R), hf) < 0 ? 'L' : 'R';
    const fs = this.fs || K.foot, bs = fs === 'L' ? 'R' : 'L';
    const trunkUp = qrot(P.chest.q, v3(0, 1, 0)).y;
    this.dbg.trunkUp = trunkUp;
    const guardArms = (str = 0.6) => { for (const s of ['L', 'R']) { const o = s === 'L' ? 1 : -1; this.pose(`shoulder${s}`, guRv(-0.5, 0, 0.2 * o), str); this.pose(`elbow${s}`, guRv(-1.2), str); } };
    // a kneeling leg stands its thigh upright on the shin lying on the floor: the knee muscle turns the
    // thigh (not the shin, which the floor holds) toward vertical, pressing the shin down as it does.
    // Otherwise the leg pivots about the knee, the foot lifts and the hips slide forward.
    const shinFlat = (s, str = 1, lean = 0) => {
      const j = J[`knee${s}`];
      const thighDes = guBasisQ(vnorm(vadd(u, vscale(hf, lean))), hf);
      j.targetWorld = null; j.target = qmul(qconj(j.qRest), qmul(qconj(thighDes), j.b.q));
      j.kp = 8; j.strengthScale = str * f.fatigueScale * (j.injuryScale ?? 1);
    };
    const kneelLeg = (s, str = 1) => { this.pose(`hip${s}`, guRv(0, 0, 0.08 * (s === 'L' ? 1 : -1)), 0.25 * str, 6); shinFlat(s, str); this.pose(`ankle${s}`, guRv(0.6), 0.5, 6); };

    // ---------------- up onto both knees: the hands push the chest up and back over the knees
    if (this.stage === 'tall') {
      // three moves, each from where the last one ended:
      //  A. sit back toward the heels (the hands push the body back; kneeling legs can hold hips that
      //     are over the shins, but cannot pull back hips that have drifted ahead of the knees)
      //  B. bring the trunk upright while sitting back, hands coming off the floor
      //  C. raise the hips over the knees: upright on both knees
      relaxAll(0.3, 6);
      spine(1);
      const kc = kneeC.L && kneeC.R ? vscale(vadd(kneeC.L, kneeC.R), 0.5) : (kneeC.L || kneeC.R);
      const over = kc ? vdot(vsub(vflat(P.pelvis.pos), kc), hf) : 1;
      this.dbg.over = over;
      this.sub = this.sub || 'A';
      this.subT = (this.subT ?? 0) + dt;
      const go = (n) => { this.sub = n; this.subT = 0; };
      const st = this.sub, ts = this.subT;
      const sitBack = -0.22 * hs, sitH = 0.36;
      const rA = st === 'A' ? guRamp(ts, 1.0) : 1;
      const rB = st === 'A' ? 0 : st === 'B' ? guRamp(ts, 1.4) : 1;
      const rC = st === 'C' ? guRamp(ts, 1.2) : 0;
      this.assist = { q: qslerp(prone, upright, rB), share: 1 };
      const handShare = 1 - guSmooth((rB - 0.5) / 0.4);
      for (const s of ['L', 'R']) {
        const o = s === 'L' ? 1 : -1;
        // hips: flexed while sitting back with the trunk forward, open as the trunk and then hips rise
        this.pose(`hip${s}`, guRv((-1.6 - 0.5 * rA) * (1 - rB) + (-1.0) * rB * (1 - rC) - 0.2 * rC, 0, 0.08 * o), 1, 6);
        // ending with the thighs leaning back a little: hips (and the COM) just behind the knees
        this.pose(`knee${s}`, guRv(1.6 + 0.7 * rA - 0.5 * rC), 1, 6);
        this.pose(`ankle${s}`, guRv(0.6), 0.5, 6);
      }
      const back = kc ? vadd(kc, vscale(hf, sitBack * (1 - rC) - 0.06 * hs * rC)) : vflat(P.pelvis.pos);
      const h = K.pelvisH + (sitH - K.pelvisH) * rA + (K.tallH - sitH) * rC; // (pelvis heights × hs)
      if (handShare > 0.05) {
        for (const s of ['L', 'R']) { const o = s === 'L' ? 1 : -1; this.pose(`shoulder${s}`, guRv(-1.57 + 0.7 * rB, 0, 0.12 * o)); this.pose(`elbow${s}`, guRv(0)); }
        // the chest is pushed back by as much as the hips still have to go
        const chestGoal = vadd(vflat(P.chest.pos), vscale(hf, Math.min(0, vdot(vsub(back, vflat(P.pelvis.pos)), hf))));
        armsCarry(K.chestH - 0.08 * rA + 0.3 * rB, chestGoal, handShare);
      } else guardArms();
      // once upright, it is the whole body's COM (arms and weapon included) that must sit over the shins
      const comT = wholeCom(f);
      const comOver = kc ? vdot(vsub(vflat(comT.p), kc), hf) : 1;
      this.dbg.comOver = comOver;
      if (st === 'C') kneesCarry(['L', 'R'], h, vadd(kc || vflat(comT.p), vscale(hf, -0.06 * hs)), 1, mLower + mUpper, comT);
      else kneesCarry(['L', 'R'], h, back, 1, mLower + mUpper * (1 - handShare));
      if (rB > 0.3) this.trunkHold(['L', 'R'].filter((s) => kneeC[s]), qslerp(prone, upright, rB), rB);
      this.dbg.sub = st;
      if (st === 'A' && ts > 1.0 && over < sitBack + 0.07 * hs) go('B');
      else if (st === 'B' && ts > 1.4 && trunkUp > 0.8) go('C');
      else if (st === 'C' && ts > 1.2 && pel > K.tallH * 0.88 && trunkUp > 0.85 && speed < 0.5 && comOver < 0.0) { this.sub = null; this.subT = 0; this.next('foot'); }
      else if (ts > 3.5 || chestY < 0.28) { this.sub = null; this.subT = 0; this.fail('tall', 'quad'); }
      return true;
    }

    // ---------------- one foot forward: from both knees to a half kneel
    if (this.stage === 'foot' || this.stage === 'kneel' || this.stage === 'stand') {
      relaxAll(0.3, 6);
      spine(1);
      guardArms();
      this.assist = { q: upright, share: 1 };
      const footC = this.groundPoint(P[`foot${fs}`]);
      const ahead = footC ? vdot(vsub(footC, vflat(P.pelvis.pos)), hf) : -1;
      const kb = kneeC[bs] || this.groundPoint(P[`foot${bs}`]);
      const o = fs === 'L' ? 1 : -1;
      this.dbg.ahead = ahead;
      if (this.stage === 'foot') {
        // weight over the back knee first (both thighs lean so the hips slide over it), then the free
        // knee lifts and the foot swings through and down. The back hip stays firm through the step.
        const shift = guSmooth(this.t / 0.7);
        const lift = guSmooth((this.t - 0.7) / 0.4), plant = guSmooth((this.t - 1.0) / 0.5);
        const zs = (bs === 'R' ? 1 : -1) * K.shiftZ * shift;
        this.pose(`hip${bs}`, guRv(0, 0, zs), 1, 8); shinFlat(bs); this.pose(`ankle${bs}`, guRv(0.6), 0.5, 6);
        // a slight backward lean of the trunk balances the leg coming forward
        this.assist = { q: qslerp(upright, guBasisQ(vnorm(vsub(u, vscale(hf, 0.12))), hf), lift), share: 1 };
        const kbBack = kb ? vsub(kb, vscale(hf, 0.04 * hs)) : null;
        const com = wholeCom(f);
        if (kb) { const dcm = vsub(vflat(com.p), kb); this.dbg.mF = vdot(dcm, hf); this.dbg.mL = vdot(dcm, l); }
        // fore-aft only: the COM is steered to just behind the back knee; sideways it's the thighs' lean
        const goal = kbBack ? vadd(vflat(com.p), vscale(hf, vdot(vsub(kbBack, vflat(com.p)), hf))) : null;
        if (lift < 0.05 && kneeC[fs]) { kneesCarry(['L', 'R'], K.tallH, goal, 1, mLower + mUpper, com); }
        else kneesCarry([bs], K.tallH, goal, 1, mLower + mUpper, com);
        this.trunkHold(lift < 0.05 && kneeC[fs] ? ['L', 'R'].filter((s) => kneeC[s]) : [bs], this.assist.q);
        this.pose(`hip${fs}`, guRv(-1.1 * lift - 0.45 * plant, 0, zs * (1 - lift) + 0.1 * o * lift), 1, 9);
        // the knee comes up and forward with the foot low, then the foot reaches out and sets down
        this.pose(`knee${fs}`, guRv(1.6 + 0.3 * lift - 0.4 * plant), 1, 9);
        this.pose(`ankle${fs}`, guRv(-0.1), 0.6, 6);
        if (footC && ahead > 0.15 * hs && this.t > 1.6) this.next('kneel');
        else if (this.t > 3.5 || trunkUp < 0.5) this.fail('foot', trunkUp > 0.7 ? 'tall' : 'quad');
        return true;
      }
      // half kneel (settle), then stand: the front leg drives the body up over the front foot
      const rising = this.stage === 'stand';
      const tq = rising ? guSmooth(this.t / 1.6) : 0;
      this.pose(`hip${fs}`, guRv(-1.5 + 1.2 * tq, 0, 0.1 * o), 1, 6);
      this.pose(`knee${fs}`, guRv(1.5 - 1.2 * tq), 1, 6);
      this.pose(`ankle${fs}`, guRv(0), 0.8, 6);
      this.pose(`hip${bs}`, guRv(0.1 * (1 - tq) - 0.2 * tq, 0, -0.08 * o), 1, 6);
      this.pose(`knee${bs}`, guRv(1.6 - 0.9 * tq), 1, 6);
      this.pose(`ankle${bs}`, guRv(0.6 - 0.6 * tq), 0.6, 6);
      const fc = footC || this.lastFootC || null;
      if (footC) this.lastFootC = footC;
      const h = rising ? K.kneelH + (K.handoffH + 0.08 - K.kneelH) * tq : K.kneelH;
      let goal = null;
      if (fc && kb) goal = rising ? vadd(vscale(fc, 0.7), vscale(kb, 0.3)) : vadd(vscale(fc, 0.4), vscale(kb, 0.6));
      const Fp = this.vforce(mLower + mUpper, P.pelvis, h * hs, goal);
      const wF = rising ? 0.5 + 0.4 * tq : 0.45;
      if (footC) this.push(GU_LEG(fs), footC, vscale(Fp, kb ? wF : 1));
      if (kb) { if (kneeC[bs]) this.push([`hip${bs}`, `knee${bs}`], shinCop(bs, Fp, P.pelvis.pos), vscale(Fp, footC ? 1 - wF : 1)); else this.push(GU_LEG(bs), kb, vscale(Fp, footC ? 1 - wF : 1)); }
      this.trunkHold([fs, bs].filter((s) => (s === fs ? footC : kb)), upright);
      this.dbg.Fp = Fp.y;
      if (!rising) {
        if (this.t > 0.8 && trunkUp > 0.85 && speed < 0.4) this.next('stand');
        else if (this.t > 3 || trunkUp < 0.5) this.fail('kneel', trunkUp > 0.7 ? 'tall' : 'quad');
      } else {
        if (pel > K.handoffH && trunkUp > 0.8) { this.release(); f.ctrl.beginStandFromKneel(); this.reset(); return false; }
        else if (this.t > 3.5 || trunkUp < 0.45 || pel < 0.35) this.fail('stand', 'quad');
      }
      return true;
    }
    this.next('lie');
    return true;
  }

  // a stage failed: rest a while, then go back to the last stable stage (or lie down again)
  fail(from, back) {
    const f = this.f;
    this.tries++;
    f.stamina = Math.max(0, f.stamina - 0.02);
    this.lastFail = from;
    f.events.push({ t: f.world.time, type: 'getupFail', who: f.name, text: `${f.name} struggles to rise.`, hidden: this.tries > 1 });
    // a fallen body (chest or pelvis back on the floor) starts over from lying
    const P = f.body.parts, hs = f.body.hs;
    if (P.chest.pos.y < 0.25 * hs || P.pelvis.pos.y < 0.25 * hs) back = 'lie';
    this.rest = GetUp.K.restPerTry * Math.min(this.tries, 5) * (1.5 - f.stamina);
    this.next(back);
  }
}
if (typeof process !== 'undefined' && process.env && process.env.GETUP) Object.assign(GetUp.K, JSON.parse(process.env.GETUP));
