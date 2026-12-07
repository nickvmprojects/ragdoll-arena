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
const guClamp01 = (x) => Math.min(1, Math.max(0, x));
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
    bearH: 0.56,       // pelvis height on hands and feet
    lungeLow: 0.48,    // pelvis height sunk back in the deep lunge
    lungeH: 0.66,      // pelvis height at the end of the push out of the lunge
    lungeAhead: 0.05,  // the stepping foot must land at least this far ahead of the hips (× hs)
    hkp: 30, hkd: 9,   // vertical PD on chest/pelvis (1/s², 1/s)
    xkp: 14, xkd: 7,   // horizontal PD
    mu: 0.6,           // friction share the limbs may use
    kr: 500, kw: 60,   // hip moment holding the pelvis orientation when kneeling (N·m/rad, N·m·s/rad)
    postureShare: 0.7, // share of a supporting muscle's strength left for its pose motor
    rollAssist: 0.5,   // share of the core assist allowed while rolling over
    restPerTry: 0.6,   // s of extra rest per failed try
  };

  constructor(fighter) { this.f = fighter; this.reset(); }
  reset() {
    this.stage = 'lie'; this.t = 0; this.tries = 0; this.rollDir = 1; this.rest = 0;
    this.assist = null; this.dbg = {};
  }
  next(stage) { this.stage = stage; this.t = 0; this.waitT = 0; this.h0 = null; this.stageStart = this.f.world.time; }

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
    if (this.heading && ['push', 'quad', 'toes', 'bear', 'step', 'lunge'].includes(this.stage)) hf = this.heading;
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
      if (this.t > 0.6 && speed < 0.4 && kneeC.L && kneeC.R) this.next('toes');
      else if (chestY < 0.3 || pel < 0.3 || this.t > 3) this.fail('quad', 'push');
      return true;
    }

    const trunkUp = qrot(P.chest.q, v3(0, 1, 0)).y;
    this.dbg.trunkUp = trunkUp;
    const guardArms = (str = 0.6) => { for (const s of ['L', 'R']) { const o = s === 'L' ? 1 : -1; this.pose(`shoulder${s}`, guRv(-0.5, 0, 0.2 * o), str); this.pose(`elbow${s}`, guRv(-1.2), str); } };
    // a supporting arm aimed straight down at the floor (world space), slightly forward: whatever the
    // trunk's pitch, the hand stays on the ground under the shoulder
    const armDown = (s, fwd = 0.15) => { const j = J[`shoulder${s}`]; j.target = null; j.targetWorld = guBasisQ(vnorm(vadd(u, vscale(hf, -fwd))), hf); j.kp = GetUp.K.kp; j.strengthScale = f.fatigueScale * (j.injuryScale ?? 1); j.motorScale = 1; this.pose(`elbow${s}`, guRv(0)); };
    const footC = { L: this.groundPoint(P.footL), R: this.groundPoint(P.footR) };
    const feetDown = footC.L && footC.R;
    const feetMid = feetDown ? vscale(vadd(footC.L, footC.R), 0.5) : null;
    const com = wholeCom(f);
    // the legs carry the hips through the feet (toes, then whole soles)
    const hipsHigh = guBasisQ(vnorm(vadd(hf, vscale(u, -0.15))), vnorm(vsub(vscale(u, -1), vscale(hf, 0.15))));
    const feetCarry = (h, goal, m, xz = null) => {
      const fs_ = ['L', 'R'].filter((s) => footC[s]);
      if (!fs_.length) return 0;
      const F = vscale(this.vforce(m, P.pelvis, h * hs, goal, 1, xz), 1 / fs_.length);
      for (const s of fs_) this.push(GU_LEG(s), footC[s], F);
      this.dbg.feetF = F.y * fs_.length;
      return fs_.length;
    };

    // ---------------- tuck the toes under (feet were lying on their tops)
    if (this.stage === 'toes') {
      relaxAll(0.3, 6);
      spine();
      quadPose();
      const r = guRamp(this.t, 0.6);
      for (const s of ['L', 'R']) this.pose(`ankle${s}`, guRv(0.6 - 1.1 * r), 0.8, 6);
      armsCarry(K.chestH, null);
      kneesCarry(['L', 'R'], K.pelvisH, null);
      this.assist = { q: prone, share: 1 };
      if (this.t > 0.7 && feetDown) this.next('bear');
      else if (this.t > 2.5) this.fail('toes', 'quad');
      return true;
    }

    // ---------------- knees up: hands and feet (a "bear" position)
    if (this.stage === 'bear') {
      relaxAll(0.3, 6);
      spine();
      const r = guRamp(this.t, 1.2);
      for (const s of ['L', 'R']) {
        const o = s === 'L' ? 1 : -1;
        this.pose(`shoulder${s}`, guRv(-1.57, 0, 0.12 * o)); this.pose(`elbow${s}`, guRv(0));
        this.pose(`hip${s}`, guRv(-1.6 - 0.25 * r, 0, 0.1 * o), 0.3); this.pose(`knee${s}`, guRv(1.6 - 0.3 * r), 0.3); this.pose(`ankle${s}`, guRv(-0.5), 0.6, 6);
      }
      armsCarry(K.chestH, null);
      const h = K.pelvisH + (K.bearH - K.pelvisH) * r;
      if (feetDown) feetCarry(h, null, mLower);
      else kneesCarry(['L', 'R'], h, null);
      this.assist = { q: qslerp(prone, hipsHigh, r), share: 1 }; // hips a little higher than the shoulders
      if (this.t > 1.2 && feetDown && pel > K.bearH * 0.85 && speed < 0.5) this.next('step');
      else if (this.t > 3.5 || pel < 0.3) this.fail('bear', 'quad');
      return true;
    }

    // the foot that steps forward between the hands: the free hand's side (the weapon hand stays
    // planted), chosen when the step begins
    if (this.stage === 'step' && this.t <= dt + 1e-9) this.fs = f.weapon && !f.weapon.dropped ? 'L' : (vdot(vsub(footC.L || vflat(P.footL.pos), footC.R || vflat(P.footR.pos)), hf) < 0 ? 'L' : 'R');
    const fs = this.fs || 'L', bs = fs === 'L' ? 'R' : 'L', fo = fs === 'L' ? 1 : -1;
    
    // ---------------- one foot steps forward between the hands (hands and the other foot hold the body)
    if (this.stage === 'step') {
      relaxAll(0.3, 6);
      // the back rounds to make room for the knee
      this.pose('lowerBack', guRv(0.2), 0.8, 8); this.pose('upperBack', guRv(0.1), 0.8, 8); this.pose('neck', guRv(-0.3), 0.6, 8);
      for (const s of ['L', 'R']) armDown(s);
      // weight onto the hands and the standing foot first, then lift, swing and set the foot down
      const unload = guRamp(this.t, 0.5), lift = guSmooth((this.t - 0.5) / 0.5), place = guSmooth((this.t - 1.0) / 0.6);
      this.pose(`hip${bs}`, guRv(-1.85, 0, 0.1 * -fo), 0.3); this.pose(`knee${bs}`, guRv(1.3), 0.3); this.pose(`ankle${bs}`, guRv(-0.5), 0.6, 6);
      this.pose(`hip${fs}`, guRv(-1.9 - 0.3 * lift, 0, 0.12 * fo), 1, 9);
      this.pose(`knee${fs}`, guRv(1.1 + 1.1 * lift - 1.3 * place), 1, 9);
      this.pose(`ankle${fs}`, guRv(-0.5 * (1 - place)), 0.7, 8);
      armsCarry(K.chestH, null, 1 + 0.3 * unload);
      if (lift < 0.02 && footC[fs]) feetCarry(K.bearH + 0.04 * unload, null, mLower);
      else if (footC[bs]) { const F = this.vforce(mLower * 0.85, P.pelvis, (K.bearH + 0.04) * hs, null); this.push(GU_LEG(bs), footC[bs], F); }
      if (lift > 0.02 && footC[fs] && place > 0.5) {
        // landed: the new foot carries its share
        const F = this.vforce(mLower * 0.5, P.pelvis, (K.bearH + 0.04) * hs, null); this.push(GU_LEG(fs), footC[fs], F);
      }
      this.assist = { q: hipsHigh, share: 1 };
      const ahead = footC[fs] ? vdot(vsub(footC[fs], vflat(P.pelvis.pos)), hf) : -1;
      this.dbg.ahead = ahead;
      if (this.t > 1.6 && footC[fs] && ahead > K.lungeAhead * hs && speed < 0.6) this.next('lunge');
      else if (this.t > 3.5 || pel < 0.35) this.fail('step', 'quad');
      return true;
    }

    // ---------------- push up out of the lunge: the front leg drives, the hands come off, the trunk rises
    if (this.stage === 'lunge') {
      // two moves: (1) sink back into a deep lunge until the COM is over the front foot, the hands
      // pushing the body back; (2) with the weight over that foot, the hands come off and the trunk
      // and hips rise together. Then the standing controller takes over.
      relaxAll(0.3, 6);
      spine(0.8);
      const fC = footC[fs] || this.lastFront, bC = footC[bs] || this.lastBack;
      if (footC[fs]) this.lastFront = footC[fs];
      if (footC[bs]) this.lastBack = footC[bs];
      if (!fC) { this.fail('lunge', 'quad'); return true; }
      const over = vadd(fC, vscale(hf, -0.02 * hs)); // where the COM should be: just behind the front foot's centre
      const comAhead = vdot(vsub(vflat(com.p), over), hf);
      this.dbg.comAhead = comAhead;
      this.sub = this.sub === 'R' ? 'R' : 'S';
      if (this.sub === 'S') {
        // hips back and low, behind the front foot (the legs can push them there: the foot is in front)
        const hipsBack = vdot(vsub(vflat(P.pelvis.pos), fC), hf);
        this.dbg.hipsBack = hipsBack;
        this.okT = hipsBack < -0.08 * hs && pel < K.lungeLow + 0.06 ? (this.okT ?? 0) + dt : 0;
        if (this.okT > 0.3 && this.t > 1.0) { this.sub = 'R'; this.subT = 0; }
      } else this.subT = (this.subT ?? 0) + dt;
      const rS = guRamp(this.t, 1.0), rR = this.sub === 'R' ? guRamp(this.subT, 1.6) : 0;
      this.dbg.sub = this.sub;
      // the hands push the chest up and back, and come off as the trunk rises past their reach
      const handShare = 1 - guSmooth((rR - 0.25) / 0.4);
      for (const s of ['L', 'R']) if (handShare > 0.05) armDown(s, 0.1); 
      if (handShare <= 0.05) guardArms();
      // front leg folds deep (knee over the toes, hips back and low), then extends; back leg follows
      this.pose(`hip${fs}`, guRv(-2.1 + 0.2 * rS + 1.0 * rR, 0, 0.1 * fo), 0.4); this.pose(`knee${fs}`, guRv(1.0 + 1.2 * rS - 1.2 * rR), 0.4); this.pose(`ankle${fs}`, guRv(-0.55 * rS * (1 - rR)), 0.6, 6);
      this.pose(`hip${bs}`, guRv(-1.7 + 1.5 * rR, 0, -0.1 * fo), 0.4); this.pose(`knee${bs}`, guRv(1.2 - 0.6 * rR), 0.4); this.pose(`ankle${bs}`, guRv(-0.4 + 0.3 * rR), 0.6, 6);
      // trunk: low and flat over the front thigh while sinking back, then up to a forward lean
      const flat = guBasisQ(vnorm(vadd(hf, vscale(u, 0.25))), vnorm(vsub(vscale(u, -1), vscale(hf, -0.25))));
      const lean = guBasisQ(vnorm(vadd(vscale(u, 0.85), vscale(hf, 0.5))), vnorm(vsub(hf, vscale(u, 0.5))));
      this.assist = { q: qslerp(qslerp(hipsHigh, flat, rS), lean, rR), share: 1 };
      // hands: push the body back until the COM is over the front foot, then let go
      if (handShare > 0.05) armsCarry(K.chestH + 0.05 + 0.3 * rR, vadd(vflat(P.chest.pos), vscale(hf, -Math.max(0, comAhead))), handShare);
      // legs: hold the hips up (low while sinking back, rising after); steer the COM over the foot only
      // once it is there (they can't pull it back from in front of the foot)
      const h = this.sub === 'S' ? K.lungeLow : K.lungeLow + (K.lungeH - K.lungeLow) * rR;
      const Fp = this.sub === 'R' ? this.vforce(mLower + mUpper * (1 - handShare), P.pelvis, h * hs, over, 1, com)
        : this.vforce(mLower, P.pelvis, h * hs, vadd(fC, vscale(hf, -0.12 * hs)));
      this.trunkHold(['L', 'R'].filter((s) => footC[s]), this.assist.q, 0.5);
      const wF = 0.8;
      if (footC[fs]) this.push(GU_LEG(fs), footC[fs], vscale(Fp, footC[bs] ? wF : 1));
      if (footC[bs]) this.push(GU_LEG(bs), footC[bs], vscale(Fp, footC[fs] ? 1 - wF : 1));
      if (this.sub === 'R' && rR >= 1 && feetDown && Math.abs(comAhead) < 0.1 * hs && trunkUp > 0.6 && speed < 0.6) {
        // standing on both feet, crouched: the standing controller takes over and rises slowly
        this.release(); this.sub = null; this.okT = 0; f.ctrl.beginStandFromKneel({ crouch: true }); this.reset(); return false;
      }
      if (this.t > 7 || pel < 0.3 || chestY < 0.3 || (this.sub === 'R' && trunkUp < 0)) { this.sub = null; this.okT = 0; this.fail('lunge', 'quad'); }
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
