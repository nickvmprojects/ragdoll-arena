// Getting up after a fall (v0.4b): the "technical stand-up" that martial artists and armoured
// fighters use. The trunk stays fairly upright and the base stays wide the whole way, so the body's
// centre of mass never ends up far in front of the feet (the deadlock of the hands-and-feet route,
// kept in attic/getup_handsfeet.js).
//
//   lie    – lie still a moment (winded), then decide how to get up
//   roll   – if face down: roll onto the back
//   sit    – sit up, leaning on the post hand (the free hand, planted behind and beside the hips),
//            the opposite foot planted near the hips, the other leg loose in front
//   bridge – hand and planted foot lift the hips off the floor
//   sweep  – the loose leg swings back under the body and its knee lands behind the hips
//   kneel  – the hand pushes the trunk upright over the front foot and back knee, then comes off
//   rise   – the back toes tuck, the front leg drives the hips up; the standing controller takes over
//
// How the body is moved (no outside force does the work):
//  - Limbs that bear weight push on the ground. The ground force the whole body needs (hold a height,
//    steer the centre of mass) is shared between the supports by where the centre of pressure has
//    to be, and each support's share becomes joint torques through its limb's Jacobian transpose
//    (torque at joint j = (contact point − joint) × force), as balance.js does for the feet.
//    Muscles are capped by their strength (fatigue, wounds), so a weak limb cannot lift its share.
//  - Limbs that are moving follow slow pose targets.
//  - The pelvis and chest get the bounded core-stability assist (stability.js), aimed at the
//    stage's trunk orientation. It weakens with wounds, fatigue and fresh blows.
// Every stage waits until the body has settled into it before the next begins: slow and deliberate.
// A stage that times out falls back to an earlier stage and the fighter rests before retrying.
import { wholeCom } from './balance.js';
import { gripPoint, regrip } from './combat.js';
import { v3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, vflat, qmul, qconj, qrot, qtoRotVec, qfromBasis, qslerp, qfromRotVec, clamp } from './math.js';

const GU_G = 9.81;
const guBasisQ = (Y, Z) => { const Zo = vnorm(vsub(Z, vscale(Y, vdot(Z, Y)))); return qfromBasis(vcross(Y, Zo), Y, Zo); };
const guRv = (x, y = 0, z = 0) => qfromRotVec(v3(x, y, z));
const guSmooth = (s) => { s = clamp(s, 0, 1); return s * s * (3 - 2 * s); };
const guRamp = (t, T) => guSmooth(t / T);

const GU_ARM = (s) => [`shoulder${s}`, `elbow${s}`];
const GU_LEG = (s) => [`hip${s}`, `knee${s}`, `ankle${s}`];
const GU_KNEE = (s) => [`hip${s}`, `knee${s}`];

export class GetUp {
  // tuning (GetUp.K); headless tools can override with GETUP='{...}'
  static K = {
    lie: 0.9,          // s lying still before trying
    lostT: 0.8,        // rock: s a foot may be off the floor before the rock is abandoned (0.3 in v0.5c; feet lift briefly as the weight comes on)
    kp: 7,             // pose motor gain (1/s) for moving limbs: low = slow, deliberate
    hkp: 30, hkd: 9,   // vertical PD (1/s², 1/s)
    xkp: 10, xkd: 6,   // horizontal PD on the centre of mass
    mu: 0.35,          // friction share the limbs may use (hands slip past ~0.6)
    kr: 500, kw: 60,   // hip moment holding the pelvis orientation (N·m/rad, N·m·s/rad)
    postureShare: 0.7, // share of a supporting muscle's strength left for its pose motor
    rollAssist: 0.6,   // share of the core assist allowed while rolling over
    rollFree: false,
    rollPush: 4,       // roll: the pushing hand lifts up to this many chest weights (capped by the arm's strength; 0.5 stalled face down)
    fistPost: false,
    twoHandUnarmed: false, // no weapon in hand: prop on both hands while sitting up
    twoHand: false,
    carry: true, pickup: true, pickSit: false, pickReach: 0.4, pickGrab: 0.08, pickSide: 0,
    leanBoost: 1.0,     // rock: extra forward lean (tan) available when the crouch is stuck on the heels
    sideReach: 0,      // sit: a hand still in the air while the trunk is low goes down this far to the side of its shoulder (× hs)      // armed: hold the weapon forward and up (world-aimed) while sitting and crouching    // sit-up: prop on both hands (weapon hand on its fist) until the legs fold   // armed: may post on the weapon hand's fist (hilt in hand) when the body leans that way
    tryStam: 0.3,      // rest on the floor until stamina is back to this before trying (or breathMax s)
    breathMax: 8,
    restPerTry: 0.6,   // s of extra rest per failed try
    sitBack: 0.45,     // rad the trunk leans back while sitting
    handBack: 0.20,    // post hand: this far behind the hips (× hs) ...
    handSide: 0.26,    // ... and this far to the side
    sitChestH: 0.40,
    sitHip: 0.18,      // hip flexor share while sitting up (legs as counterweight)   // chest height sitting up (× hs)
    bridgeH: 0.38,     // pelvis height in the bridge
    bridgeLean: 0.7,   // chest lean toward the post hand in the bridge (tan of the angle)
    legPose: 0.2,
    fixShare: 0,
    foldKnee: 2.2,     // knee bend of the folded legs (sitting, feet drawn in)
    feetIn: 0.0,       // sit → rock only with the feet's middle at most this far ahead of the COM (× hs; 0 = off)
    scoot: false, scootT: 1.6, scootStep: 0.1, scootLift: 0.02, scootMax: 5, scootClear: 1.0, // crab-walk back away from a foe in front of the feet
    route: 'squat',    // 'squat': post hand + both feet, rock forward into a crouch; 'sweep': the leg-sweep version
    rockT: 1.8,        // s to rock forward over the feet
    squatH: 0.48,      // pelvis height in the crouch (× hs)
    squatAhead: 0.02,  // rock: COM goal ahead of the feet's middle (× hs)
    riseAhead: -0.02,  // rise: COM goal a little behind the feet's middle (falling forward out of a crouch is the usual failure)
    squatPel: 0.35, squatLean: 0.8, // forward lean of pelvis and chest in the crouch (tan)
    riseT: 1.6,        // s to rise from the crouch
    kneeBack: -0.05,    // sweep: the swinging knee lands this far behind the hips (× hs)
    sweepLean: 0.25,
    lineKp: 6, lineKd: 1.5, lineD0: 0.02, // sweep balance across the hand–foot line
    unload: 0.4,
    sweepLift: 0.3,
    sweepT: 0.6, sweepStr: 0.45, sweepOut: 0.12,   // sweep: the pelvis tips forward this much (tan)
    tripodIn: 0.15,    // bridge: COM goal this far from the hand–foot line toward the loose foot
    plantOut: 0.35,    // planted hip abduction (rad)
    kneeOut: 0.0,      // planted knee points this much outward
    swK: 600, swC: 40, // knee swivel hold (N·m/rad, N·m·s/rad)
    foldThigh: 0.2,    // pose share of the planted thigh while it folds (sitting)      // pose motor share of a supporting leg
    kneelH: 0.50,      // pelvis height kneeling upright
    riseH: 0.64,       // pelvis height when the standing controller takes over
  };

  constructor(fighter) { this.f = fighter; this.reset(); }
  reset() {
    this.stage = 'lie'; this.t = 0; this.tries = 0; this.failLog = this.failLog ?? []; this.rollDir = 1; this.rest = 0;
    this.assist = null; this.dbg = {}; this.heading = null; this.anchor = null;
  }
  next(stage) { this.k0 = null; this.stage = stage; this.t = 0; this.stageStart = this.f.world.time; this.okT = 0; }

  // ---------------------------------------------------------------- helpers
  // the foe's body is where the crouch and the rise will go: in front of my hips, toward my feet
  blocked(hf) {
    const f = this.f, o = f.opponent, hs = f.body.hs;
    if (!o || !o.body) return false;
    const hips = vflat(f.body.parts.pelvis.pos), l = v3(-hf.z, 0, hf.x);
    for (const b of Object.values(o.body.parts)) {
      const d = vsub(vflat(b.pos), hips), a = vdot(d, hf), c = Math.abs(vdot(d, l));
      if (a > 0.1 * hs && a < GetUp.K.scootClear * hs && c < 0.4 * hs && b.pos.y < 1.2 * hs) return true;
    }
    return false;
  }
  // the average point where a body part touches the floor (null if it doesn't)
  groundPoint(part) {
    let n = 0, p = v3();
    for (const c of this.f.world.contacts) if (c.a === part && c.b.isGround && c.sep < 0.02) { n++; p = vadd(p, c.point); }
    return n ? vscale(p, 1 / n) : null;
  }
  // a foot's contact patch: the point of it nearest `want` (the force can act anywhere on the sole)
  solePoint(part, want) {
    const pts = [];
    for (const c of this.f.world.contacts) if (c.a === part && c.b.isGround && c.sep < 0.02) pts.push(c.point);
    if (!pts.length) return null;
    let cx = 0, cz = 0; for (const p of pts) { cx += p.x; cz += p.z; } cx /= pts.length; cz /= pts.length;
    // clamp `want` into the bounding box of the contact points (in the foot's own axes)
    const ax = qrot(part.q, v3(0, 0, 1)), a = vnorm(v3(ax.x, 0, ax.z)), b = v3(-a.z, 0, a.x);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const p of pts) { const d = v3(p.x - cx, 0, p.z - cz), da = vdot(d, a), db = vdot(d, b); a0 = Math.min(a0, da); a1 = Math.max(a1, da); b0 = Math.min(b0, db); b1 = Math.max(b1, db); }
    const w = v3(want.x - cx, 0, want.z - cz);
    const da = clamp(vdot(w, a), a0, a1), db = clamp(vdot(w, b), b0, b1);
    return v3(cx + a.x * da + b.x * db, 0, cz + a.z * da + b.z * db);
  }
  // a kneeling leg: the knee's point on the floor, if the knee is down
  kneePoint(s) {
    const J = this.f.body.joints, k = J[`knee${s}`], p = k.a.worldPoint(k.la);
    const r = (this.f.body.parts[`shin${s}`].shape.r ?? 0.05);
    if (p.y > r + 0.09) return null;
    return v3(p.x, 0, p.z);
  }
  // where along a kneeling shin the load should go (closest point on the shin to `want`)
  shinPoint(s, want) {
    const J = this.f.body.joints, k = J[`knee${s}`], a = J[`ankle${s}`];
    const kp = k.a.worldPoint(k.la), ap = a.a.worldPoint(a.la);
    const k0 = v3(kp.x, 0, kp.z), a0 = v3(ap.x, 0, ap.z), ab = vsub(a0, k0), L2 = Math.max(vdot(ab, ab), 1e-6);
    return vadd(k0, vscale(ab, clamp(vdot(vsub(want, k0), ab) / L2, 0, 1)));
  }
  // push the ground with force F (the force the ground returns) at point c through a chain of joints
  push(chain, c, F) {
    const J = this.f.body.joints;
    for (const jn of chain) {
      const j = J[jn], pj = j.a.worldPoint(j.la);
      const t = vcross(vsub(c, pj), F);
      j.tau = j.tau ? vadd(j.tau, t) : t;
      j.motorScale = Math.min(j.motorScale ?? 1, GetUp.K.postureShare);
    }
  }
  // the supporting hips hold the pelvis at an orientation (pitch and roll only)
  trunkHold(sides, qDes, share = 1) {
    const K = GetUp.K, P = this.f.body.parts, J = this.f.body.joints;
    if (!sides.length) return;
    let e = qtoRotVec(qmul(qDes, qconj(P.pelvis.q)));
    e = v3(e.x, 0, e.z);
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
  // a supporting leg's knee "swivel": the leg can turn about the hip-to-foot line without moving the
  // foot, so the support torques can't hold it there and the knee falls sideways. This hip torque turns
  // it back toward the plane of the hip-foot line and `kneeDir` (where the knee should point).
  swivel(s, kneeDir, k = 160, c = 16) {
    const J = this.f.body.joints, hip = J[`hip${s}`], knee = J[`knee${s}`], ank = J[`ankle${s}`];
    const ph = hip.a.worldPoint(hip.la), pk = knee.a.worldPoint(knee.la), pa = ank.a.worldPoint(ank.la);
    const a = vnorm(vsub(pa, ph));
    const perp = (v) => vnorm(vsub(v, vscale(a, vdot(v, a))));
    const kv = vsub(pk, ph), off = vlen(vsub(kv, vscale(a, vdot(kv, a))));
    const n = perp(kv), nd = perp(kneeDir);
    const err = Math.atan2(vdot(vcross(n, nd), a), vdot(n, nd));
    const w = vdot(hip.b.angVel, a) - vdot(hip.a.angVel, a);
    // a nearly straight leg has no swivel to speak of (the angle is ill-defined): fade the hold out
    const fade = clamp((off - 0.03) / 0.08, 0, 1);
    const t = vscale(a, -(k * err - c * w) * fade); // applied to the hip joint: −t turns the thigh
    hip.tau = hip.tau ? vadd(hip.tau, t) : t;
    this.dbg['sw' + s] = err;
  }
  // hold a joint's twist and side angles (y, z) but leave its bend (x) where it is: a supporting leg
  // keeps the knee pointing the right way while the support torques decide how far it bends
  poseSide(jn, y, z, str = 0.6, kp = GetUp.K.kp) {
    const j = this.f.body.joints[jn], rv = qtoRotVec(j.relRot());
    this.pose(jn, guRv(rv.x, y, z), str, kp);
  }
  // a limb segment aimed in world space: its "up" axis (toward the parent joint) along `upDir`
  aim(jn, upDir, front, str = 1, kp = GetUp.K.kp) {
    const j = this.f.body.joints[jn];
    j.target = null; j.targetWorld = guBasisQ(vnorm(upDir), front); j.kp = kp;
    j.strengthScale = this.f.fatigueScale * (j.injuryScale ?? 1);
    j.motorScale = str;
  }
  // two-link reach for a free arm (lying or sitting): the hand to `goal`, the elbow bulging upward
  reachArm(side, goal, str = 0.7) {
    const J = this.f.body.joints, hs = this.f.body.hs;
    const S = J[`shoulder${side}`].a.worldPoint(J[`shoulder${side}`].la);
    const L1 = 0.27 * hs, L2 = 0.31 * hs;
    const D = vsub(goal, S), d = clamp(vlen(D), 0.1, L1 + L2 - 0.005), dh = vnorm(D);
    const up = v3(0, 1, 0), pv = vsub(up, vscale(dh, vdot(up, dh)));
    const pole = vlen(pv) > 1e-3 ? vnorm(pv) : vnorm(vcross(dh, v3(1, 0, 0)));
    const ca = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1), sa = Math.sqrt(1 - ca * ca);
    const E = vadd(S, vadd(vscale(dh, L1 * ca), vscale(pole, L1 * sa)));
    const interior = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
    this.aim(`shoulder${side}`, vsub(S, E), vscale(pole, -1), str);
    this.pose(`elbow${side}`, guRv(-(Math.PI - interior)), str);
    this.pose(`wrist${side}`, guRv(0), 0.4, 6);
  }
  // ground force that holds a body point at a height and steers a point (default: the whole-body COM)
  // toward an xz goal
  vforce(m, body, h, goalXZ, xz, wy = 1) {
    const K = GetUp.K;
    let Fy = m * (GU_G * wy + K.hkp * (h - body.pos.y) - K.hkd * body.vel.y);
    Fy = clamp(Fy, 0, 2.2 * m * GU_G);
    let Fx = 0, Fz = 0;
    if (goalXZ) { Fx = m * (K.xkp * (goalXZ.x - xz.p.x) - K.xkd * xz.v.x); Fz = m * (K.xkp * (goalXZ.z - xz.p.z) - K.xkd * xz.v.z); }
    const L = Math.hypot(Fx, Fz), cap = K.mu * Fy;
    if (L > cap) { Fx *= cap / L; Fz *= cap / L; }
    return v3(Fx, Fy, Fz);
  }
  // share a ground force F between supports [{c, chain, min}] by where its centre of pressure must be
  // (from the COM at height H): projected onto the supports' segment or triangle
  share(sups, F, com, fixed = null) {
    const n = sups.length;
    if (!n) return [];
    if (fixed) { sups.forEach((s_, i) => this.push(s_.chain, s_.c, vscale(F, fixed[i]))); this.dbg.w = 'fix'; return fixed; }
    const H = Math.max(0.15, com.p.y);
    const cop = v3(com.p.x - F.x * H / Math.max(F.y, 1), 0, com.p.z - F.z * H / Math.max(F.y, 1));
    let w;
    if (n === 1) w = [1];
    else if (n === 2) {
      const a = sups[0].c, ab = vsub(sups[1].c, a);
      const t = clamp(vdot(vsub(cop, a), ab) / Math.max(vdot(ab, ab), 1e-4), 0, 1);
      w = [1 - t, t];
    } else {
      const [A, B, C] = sups.map((s) => s.c);
      const v0 = vsub(B, A), v1 = vsub(C, A), v2 = vsub(cop, A);
      const d00 = vdot(v0, v0), d01 = vdot(v0, v1), d11 = vdot(v1, v1), d20 = vdot(v2, v0), d21 = vdot(v2, v1);
      const den = Math.max(d00 * d11 - d01 * d01, 1e-6);
      const b = (d11 * d20 - d01 * d21) / den, c = (d00 * d21 - d01 * d20) / den;
      w = [1 - b - c, b, c].map((x) => Math.max(0, x));
    }
    w = w.map((x, i) => Math.max(x, sups[i].min ?? 0.04));
    const sum = w.reduce((a, b) => a + b, 0);
    w = w.map((x) => x / sum);
    sups.forEach((s, i) => this.push(s.chain, s.c, vscale(F, w[i])));
    this.dbg.copF = vdot(vsub(cop, vflat(com.p)), this.heading || v3(0, 0, 1));
    this.dbg.w = w.map((x) => x.toFixed(2)).join('/');
    return w;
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
    const u = v3(0, 1, 0);
    const can = f.stamina > 0.06 && !f.out && !(f.cannotStand && f.cannotStand());
    const all = Object.keys(J);
    const relaxAll = (str = 0.15, kp = 4) => { for (const jn of all) { const j = J[jn]; j.targetWorld = null; j.target = null; j.kp = kp; j.strengthScale = str * f.fatigueScale * (j.injuryScale ?? 1); } };
    const pel = P.pelvis.pos.y / hs;
    const speed = vlen(P.pelvis.vel) + vlen(P.chest.vel);
    const trunkUp = chestUp.y;
    this.dbg = { stage: this.stage, trunkUp };

    // ---------------- lie still
    if (this.stage === 'lie' || !can) {
      relaxAll();
      // winded or exhausted: catch some breath first (trying on empty muscles only thrashes about)
      const breath = f.stamina >= (K.tryStam ?? 0) || this.t > K.lie + this.rest + (K.breathMax ?? 8);
      // the weapon lies by the hand: reach out and take it before sitting up (lying, the shoulder is on
      // the floor and the grip is usually within a forearm's length)
      const w = f.weapon;
      if (can && K.pickup && w && w.dropped && f.world.time - (w.dropT ?? 0) > 0.4 && (this.fetchT ?? 0) < (K.pickT ?? 1.5)) {
        const gp = gripPoint(w), S = J.shoulderR.a.worldPoint(J.shoulderR.la);
        if (vlen(vsub(gp, S)) < (K.pickReach ?? 0.56) * hs && this.t > 0.3) {
          this.fetchT = (this.fetchT ?? 0) + dt;
          this.reachArm('R', vadd(gp, v3(0, 0.02, 0)), 0.7);
          if (vlen(vsub(P.handR.pos, gp)) < (K.pickGrab ?? 0.08)) { regrip(f); this.picked = (this.picked ?? 0) + 1; this.fetchT = 9; }
          return true;
        }
      }
      if (can && breath && this.t > K.lie + this.rest && speed < 0.6) {
        this.heading = null; this.anchor = null; this.fetchT = 0;
        // face down: roll over pushing with the free hand (the weapon hand can't push the floor)
        if (chestFront.y < -0.35 && this.tries === 0 && K.rollFree && f.weapon && !f.weapon.dropped) this.rollDir = -1;
        this.next(chestFront.y < -0.35 ? 'roll' : 'sit');
      }
      return true;
    }

    // the head's direction along the floor (lying down) and the side the free hand is on
    let headDir = v3(chestUp.x, 0, chestUp.z);
    if (vlen(headDir) < 0.2) headDir = v3(-chestFront.x, 0, -chestFront.z);
    headDir = vnorm(headDir);
    const armed = f.weapon && !f.weapon.dropped;

    // ---------------- roll from the front onto the back
    if (this.stage === 'roll') {
      relaxAll(0.2, 6);
      const d = this.rollDir, side = d > 0 ? 'R' : 'L', oth = d > 0 ? 'L' : 'R', sd = side === 'L' ? 1 : -1;
      // the arm on the near side pushes the floor, the far knee draws up, the head turns
      this.pose(`shoulder${side}`, guRv(-1.0, 0, 0.3 * sd), 0.8); this.pose(`elbow${side}`, guRv(-1.2), 0.8);
      this.pose(`shoulder${oth}`, guRv(-0.3, 0, 0.2 * -sd), 0.5);
      this.pose(`hip${oth}`, guRv(-1.0, 0, 0.2 * -sd)); this.pose(`knee${oth}`, guRv(1.4));
      this.pose('lowerBack', guRv(0, 0.3 * -d, 0)); this.pose('upperBack', guRv(0, 0.3 * -d, 0)); this.pose('neck', guRv(0.2, 0.6 * -d, 0), 0.6);
      const hand = this.groundPoint(P[`hand${side}`]);
      if (hand) this.push(GU_ARM(side), hand, v3(0, (K.rollPush ?? 0.5) * P.chest.mass * GU_G, 0));
      // the core turns the trunk over: first onto the side, then onto the back
      const sideways = vnorm(vcross(headDir, u)); // horizontal, perpendicular to the body
      const rollTo = vscale(sideways, -d * sd * sd); // the chest turns away from the pushing arm
      const qSide = guBasisQ(headDir, rollTo), qBack = guBasisQ(headDir, u);
      this.assist = { q: chestFront.y < -0.15 ? qSide : qBack, share: K.rollAssist };
      this.dbg.cf = chestFront.y;
      if (chestFront.y > 0.55) this.next('sit');
      else if (this.t > 3) { this.rollDir = -d; this.fail('roll', 'lie'); }
      return true;
    }

    // from here on: the fighter faces hf (toward the feet) and posts on the free hand's side p
    if (!this.heading) {
      this.heading = vscale(headDir, -1);
      // unarmed with the weapon lying close: post on the left hand so the right one is free to take it
      const wNear = K.pickup && f.weapon && f.weapon.dropped && vlen(vsub(gripPoint(f.weapon), J.shoulderR.a.worldPoint(J.shoulderR.la))) < (K.pickSide ?? 0) * hs;
      this.p = (armed && !K.fistPost) || wNear ? 'L' : (vdot(chestFront, vcross(u, this.heading)) > 0 ? 'L' : 'R');
    }
    const hf = this.heading, l = vnorm(vcross(u, hf));
    const p = this.p, q = p === 'L' ? 'R' : 'L', op = p === 'L' ? 1 : -1; // op: +1 when p is the left (+l) side
    const pl = vscale(l, op); // toward the post side
    const handC = this.groundPoint(P[`hand${p}`]);
    const footC = { L: this.groundPoint(P.footL), R: this.groundPoint(P.footR) };
    const com = wholeCom(f);
    const hipsXZ = vflat(P.pelvis.pos);
    // the trunk's shapes
    const lean = (back, side) => guBasisQ(vnorm(vadd(vadd(u, vscale(hf, -back)), vscale(pl, side))), hf);
    const upright = guBasisQ(u, hf);
    const guard = (s, str = 0.5) => { const o = s === 'L' ? 1 : -1; this.pose(`shoulder${s}`, guRv(-0.6, 0, 0.25 * o), str); this.pose(`elbow${s}`, guRv(-1.4), str); };
    for (const jn of ['wristL', 'wristR']) this.pose(jn, guRv(0), 0.4, 6);
    // the weapon arm while sitting/crouching: aimed in world space, elbow low and in front, the weapon
    // pointing forward and up over the legs (a chest-relative guard pointed the blade back into the
    // floor as the trunk leaned back, and the propped blade tipped the fighter over)
    // the weapon lies within reach of the free weapon hand: pick it up from the floor on the way up
    const fetchArm = () => {
      const w = f.weapon;
      if (!K.pickup || !K.pickSit || !w || !w.dropped || f.world.time - (w.dropT ?? 0) < 0.4) return false;
      const gp = gripPoint(w), S = J.shoulderR.a.worldPoint(J.shoulderR.la);
      if (vlen(vsub(gp, S)) > (K.pickReach ?? 0.56) * hs) return false;
      postArm(vadd(gp, v3(0, 0.01, 0)), 0.7, 'R');
      this.dbg.fetch = vlen(vsub(P.handR.pos, gp));
      if (vlen(vsub(P.handR.pos, gp)) < (K.pickGrab ?? 0.08)) { regrip(f); this.picked = (this.picked ?? 0) + 1; }
      return true;
    };
    const carry = (s, str = 0.6) => {
      if (!armed && s === 'R' && fetchArm()) return;
      if (!K.carry || !armed || s !== 'R') return guard(s, str);
      this.aim(`shoulder${s}`, vnorm(vadd(vscale(u, 0.8), vscale(hf, -0.6))), hf, str);
      this.pose(`elbow${s}`, guRv(-1.3), str);
      this.pose(`wrist${s}`, guRv(0.3), 0.5, 6);
    };
    // the post arm reaches to (or stays on) its spot on the floor
    const postArm = (goal, str = 1, p = this.p) => {
      // two-link reach: the elbow points back and out, the hand goes to `goal`
      const pl = vscale(l, p === 'L' ? 1 : -1);
      const S = J[`shoulder${p}`].a.worldPoint(J[`shoulder${p}`].la);
      const L1 = 0.27 * hs, L2 = 0.31 * hs;
      const D = vsub(goal, S), d = clamp(vlen(D), 0.1, L1 + L2 - 0.005), dh = vnorm(D);
      const pole = vnorm(vsub(vadd(vscale(hf, -1), vscale(pl, 0.3)), vscale(dh, vdot(vadd(vscale(hf, -1), vscale(pl, 0.3)), dh))));
      const ca = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1), sa = Math.sqrt(1 - ca * ca);
      const E = vadd(S, vadd(vscale(dh, L1 * ca), vscale(pole, L1 * sa)));
      const interior = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
      this.aim(`shoulder${p}`, vsub(S, E), chestFront, str);
      this.pose(`elbow${p}`, guRv(-(Math.PI - interior)), str);
      this.pose(`wrist${p}`, guRv(-0.5), 0.4, 6);
    };
    // the planted leg's thigh aims at a knee spot over its foot, a little to the outside (in world space,
    // so the knee can't fall sideways while the support torques push)
    const plantThigh = (footAt, str = 0.5) => {
      const hip = J[`hip${q}`].a.worldPoint(J[`hip${q}`].la);
      const knee = vadd(vadd(footAt, vscale(u, 0.4 * hs)), vadd(vscale(hf, -0.08 * hs), vscale(pl, -0.06 * hs)));
      this.aim(`hip${q}`, vsub(hip, knee), vadd(u, hf), str);
    };
    const handSpot = () => vadd(hipsXZ, vadd(vscale(hf, -K.handBack * hs), vscale(pl, K.handSide * hs)));

    // ---------------- sit up, leaning on the post hand
    if (this.stage === 'sit') {
      relaxAll(0.25, 6);
      const r = guRamp(this.t, 1.4);
      // crunch: back rounds a little, chin tucks
      this.pose('lowerBack', guRv(0.25 * (1 - r), 0, -0.1 * op * r), 0.8, 8); this.pose('upperBack', guRv(0.2 * (1 - r)), 0.8, 8); this.pose('neck', guRv(0.4), 0.6, 8);
      // first the legs lie flat as a counterweight (thighs pressed along the floor: the hips' pull then
      // tips the trunk up instead of lifting the legs); once the trunk is up, the planted leg folds
      const up = this.sitUp = this.sitUp || trunkUp > 0.72;
      const fold = up ? guRamp(this.t - (this.foldT ??= this.t), 0.8) : 0;
      if (!up) this.foldT = undefined;
      for (const s of [p, q]) {
        const o = s === 'L' ? 1 : -1;
        if ((s === q || K.route === 'squat') && fold > 0) continue;
        // (a hip pull a little weaker than the leg's weight: the legs stay down and the trunk comes up)
        this.pose(`hip${s}`, guRv(-1.2, 0, 0.25 * o), K.sitHip, 4);
        this.pose(`knee${s}`, guRv(0.1), 0.5); this.pose(`ankle${s}`, guRv(0.2), 0.4, 6);
      }
      if (fold > 0) for (const s_ of K.route === 'squat' ? [q, p] : [q]) {
        const o_ = s_ === p ? 1 : -1; // +1 on the post side
        this.pose(`hip${s_}`, guRv(-1.2 - 0.3 * fold, 0, K.plantOut * o_ * op), K.foldThigh, 4); this.swivel(s_, vadd(u, vscale(pl, K.kneeOut * o_))); this.pose(`knee${s_}`, guRv(0.3 + (K.foldKnee - 0.3) * fold), 0.6); this.pose(`ankle${s_}`, guRv(-0.2), 0.6, 6);
      }
      // the post hand: first it props the trunk up wherever it lands; once the trunk is up it lifts and
      // posts behind and beside the hips (where the bridge needs it). The weapon arm comes to a low guard.
      const spot = handSpot();
      // repost: after the leg has folded, the hand lifts (0–0.4 s) and comes down behind (0.4–0.8 s)
      const rp = fold >= 1 ? this.t - (this.repT ??= this.t) : -1;
      if (fold < 1) this.repT = undefined;
      if (fold <= 0) { if (handC && this.t > 0.5) { if (!this.anchor) this.anchor = handC; } else if (!handC) this.anchor = null; }
      else this.anchor = null;
      // trunk still low and the hand in the air: put it down out to the side of the shoulder first
      // (behind the hips is unreachable from there: the elbow would have to go through the floor)
      const Sh = J[`shoulder${p}`].a.worldPoint(J[`shoulder${p}`].la);
      const side0 = vadd(vflat(Sh), vadd(vscale(pl, K.sideReach * hs), vscale(hf, 0.05 * hs)));
      const low = K.sideReach > 0 && !handC && !this.anchor && trunkUp < 0.6 && rp < 0;
      const reach = low ? side0 : rp < 0 ? (this.anchor || spot) : rp < 0.4 ? vadd(spot, v3(0, 0.15, 0)) : vadd(spot, v3(0, -0.06, 0));
      postArm(reach, 0.9);
      // both hands (K.twoHand): the weapon hand props on its fist too, behind and beside the other hip,
      // so the push is symmetric and the trunk doesn't tip over onto the weapon side
      const twoH = K.twoHand || (!armed && K.twoHandUnarmed);
      const fistC = twoH && fold < 1 ? this.groundPoint(P[`hand${q}`]) : null;
      if (twoH && fold < 1) postArm(vadd(hipsXZ, vadd(vscale(hf, -K.handBack * hs), vscale(pl, -K.handSide * hs))), 0.9, q);
      else carry(q);
      // the hand pushes the chest up (it carries part of the upper body)
      if (handC && (rp < 0 || rp > 0.7)) {
        const mUp = P.chest.mass + P.head.mass + 0.5 * P.abdomen.mass;
        const F = this.vforce(mUp * 0.6, P.chest, K.sitChestH * hs * (0.5 + 0.5 * r), null, null);
        if (fistC) { this.push(GU_ARM(p), handC, vscale(F, 0.5)); this.push(GU_ARM(q), fistC, vscale(F, 0.5)); }
        else this.push(GU_ARM(p), handC, F);
        this.dbg.armF = F.y;
      }
      const hRel = handC ? vsub(handC, hipsXZ) : null;
      const posted = hRel && vdot(hRel, hf) < -(K.postBack ?? 0.08) * hs && vdot(hRel, pl) > (K.postSide ?? 0.12) * hs;
      this.dbg.hRel = hRel ? `${vdot(hRel, hf).toFixed(2)},${vdot(hRel, pl).toFixed(2)}` : '-';
      const sitQ = lean(rp >= 0 && rp < 0.8 ? K.sitBack * 0.6 : K.sitBack, 0.2);
      this.assist = { q: qslerp(guBasisQ(vscale(hf, -1), u), sitQ, guSmooth(0.15 + r)), share: 1 };
      this.dbg.hand = !!handC; this.dbg.footQ = !!footC[q];
      const feetAhead = footC.L && footC.R ? vdot(vsub(vscale(vadd(footC.L, footC.R), 0.5), vflat(com.p)), hf) : 9;
      this.dbg.feetAhead = feetAhead;
      this.dbg.why = (rp > 1.0 ? '' : 'rp ') + (trunkUp > 0.7 ? '' : 'up ') + (posted ? '' : 'post ') + (footC[q] ? '' : 'fq ') + (footC[p] ? '' : 'fp ') + (speed < 0.5 ? '' : 'spd');
      if (rp > 1.0 && trunkUp > 0.7 && posted && footC[q] && (K.route !== 'squat' || (footC[p] && (!K.feetIn || feetAhead < K.feetIn * hs))) && speed < 0.5) { this.anchor = handC; this.sitUp = false; const pz = qrot(P.pelvis.q, v3(0, 0, 1)); this.heading = vnorm(v3(pz.x, 0, pz.z)); this.next(K.route === 'squat' ? (K.scoot && this.blocked(hf) ? 'scoot' : 'rock') : 'bridge'); this.scoots = 0; }
      else if (this.t > (K.sitT ?? 5)) { this.sitUp = false; this.fail('sit', 'lie'); }
      return true;
    }

    // ---------------- rock: hand behind and both feet planted; the hand and legs push the hips up and
    // forward until the body's weight is over the feet (a deep crouch), then the hand comes off
    const feetLegs = (sides) => {
      for (const s_ of sides) {
        const o_ = s_ === p ? 1 : -1;
        this.poseSide(`hip${s_}`, 0, K.plantOut * o_ * op, 0.15);
        this.swivel(s_, vadd(vadd(vscale(u, 0.6), hf), vscale(pl, K.kneeOut * o_)), K.swK, K.swC);
        this.poseSide(`knee${s_}`, 0, 0, 0.3); this.poseSide(`ankle${s_}`, 0, 0, 0.3);
      }
    };
    // ---------------- scoot: the foe stands where the crouch would go (in front of the feet). Hand and
    // feet lift the hips a little and shift them back toward the hand, the seat goes down, the feet are
    // drawn in and the hand posts again further back (a crab walk backwards), until there is room
    if (this.stage === 'scoot') {
      relaxAll(0.3, 6);
      const T = K.scootT, ph = this.t;
      if (ph <= dt + 1e-9) { this.c0 = vflat(com.p); this.h0 = P.pelvis.pos.y; this.anchor = handC || this.anchor; }
      this.pose('lowerBack', guRv(0.1), 0.8, 8); this.pose('upperBack', guRv(0.1), 0.8, 8); this.pose('neck', guRv(0.2), 0.6, 8);
      carry(q);
      const fl = ['L', 'R'].filter((x) => footC[x]);
      const sitQ = lean(K.sitBack * 0.8, 0.15);
      this.assist = { q: sitQ, share: 1 };
      if (ph < 0.75 * T) {
        // lift and shift: hips up a few cm and back toward the hand
        const r = guRamp(ph, 0.6 * T);
        postArm(this.anchor || handC || handSpot(), 1);
        feetLegs(fl);
        const goal = vadd(this.c0, vscale(hf, -K.scootStep * hs * r));
        const sups = fl.map((s_) => ({ c: this.solePoint(P[`foot${s_}`], vflat(com.p)), chain: GU_LEG(s_) }));
        if (handC) sups.push({ c: handC, chain: GU_ARM(p), min: 0.2 });
        if (sups.length >= 2) {
          const F = this.vforce(com.m * 0.85, P.pelvis, this.h0 + K.scootLift * hs * Math.sin(Math.PI * Math.min(1, ph / (0.75 * T))), goal, com);
          this.share(sups, F, com);
        }
      } else {
        // seat down, feet drawn in (unloaded, they slide), hand lifts and posts again behind the hips
        const u2 = ph - 0.75 * T;
        for (const s_ of [p, q]) {
          const o_ = s_ === p ? 1 : -1;
          this.pose(`hip${s_}`, guRv(-1.5, 0, K.plantOut * o_ * op), 0.5, 6); this.pose(`knee${s_}`, guRv(K.foldKnee), 0.6, 6); this.pose(`ankle${s_}`, guRv(-0.2), 0.5, 6);
        }
        const spot = handSpot();
        postArm(u2 < 0.3 ? vadd(spot, v3(0, 0.15, 0)) : vadd(spot, v3(0, -0.06, 0)), 0.9);
        if (u2 > 0.3 && handC) this.anchor = handC;
      }
      this.dbg.scoots = this.scoots;
      if (ph > T) {
        this.scoots++;
        if (trunkUp < 0.55) { this.fail('scoot', 'sit'); return true; }
        if (!this.blocked(hf) || this.scoots >= K.scootMax) { if (handC && footC.L && footC.R) this.next('rock'); else this.next('sit'); }
        else { this.t = 0; }
      }
      return true;
    }
    if (this.stage === 'rock') {
      relaxAll(0.3, 6);
      if (!footC.L || !footC.R) { this.lostT = (this.lostT ?? 0) + dt; if (this.lostT > (K.lostT ?? 0.3)) { this.lostT = 0; this.fail('rock', 'sit'); return true; } } else this.lostT = 0;
      if (this.t <= dt + 1e-9) { this.c0 = vflat(com.p); this.h0 = P.pelvis.pos.y; this.handOff = false; }
      const r = guRamp(this.t, K.rockT);
      const hand = this.anchor || handC;
      const fm = footC.L && footC.R ? vscale(vadd(footC.L, footC.R), 0.5) : (footC.L || footC.R || hipsXZ);
      const goal = vadd(vscale(this.c0, 1 - r), vscale(vadd(fm, vscale(hf, K.squatAhead * hs)), r));
      if (!this.handOff) postArm(hand, 1); else guard(p);
      carry(q);
      this.pose('lowerBack', guRv(0.15 * r), 0.9, 8); this.pose('upperBack', guRv(0.1 * r), 0.9, 8); this.pose('neck', guRv(-0.1 * r), 0.6, 8);
      feetLegs(['L', 'R'].filter((x) => footC[x]));
      // crouched but the weight still sits on the heels: lean the chest further over the knees (and
      // reach forward with the free arm) until the centre of mass comes over the feet. The feet alone
      // can't pull it forward: the centre of pressure is already at the heels.
      const fmNow = footC.L && footC.R ? vscale(vadd(footC.L, footC.R), 0.5) : null;
      const behind = fmNow ? vdot(vsub(vflat(com.p), fmNow), hf) < -0.04 * hs : false;
      if (this.t <= dt + 1e-9) this.lb = 0;
      if (K.leanBoost && r > 0.8 && behind) this.lb = Math.min(K.leanBoost, this.lb + dt * 0.5);
      const lb = this.lb ?? 0;
      const qPel = guBasisQ(vnorm(vadd(u, vscale(hf, K.squatPel * r - 0.3 * (1 - r) + 0.5 * lb))), hf);
      const qChest = guBasisQ(vnorm(vadd(u, vscale(hf, K.squatLean * r - 0.4 * (1 - r) + lb))), hf);
      this.assist = { q: qPel, qc: qChest, share: 1 };
      if (lb > 0 && (this.handOff || !handC)) { const o = p === 'L' ? 1 : -1; this.pose(`shoulder${p}`, guRv(-1.3, 0, 0.1 * o), 0.6); this.pose(`elbow${p}`, guRv(-0.3), 0.6); }
      this.dbg.lb = lb;
      const want = vflat(com.p);
      const sups = [];
      for (const s_ of ['L', 'R']) if (footC[s_]) sups.push({ c: this.solePoint(P[`foot${s_}`], want), chain: GU_LEG(s_) });
      if (handC && !this.handOff) sups.push({ c: handC, chain: GU_ARM(p), min: 0.02 });
      const F = this.vforce(com.m, P.pelvis, (this.h0 + (K.squatH * hs - this.h0) * r), goal, com);
      const w = this.share(sups, F, com);
      this.trunkHold(['L', 'R'].filter((x) => footC[x]), qPel, 0.5);
      const comAhead = vdot(vsub(vflat(com.p), fm), hf);
      this.dbg.comAhead = comAhead; this.dbg.pel = pel;
      // the hand comes off once it carries little and the COM is over the feet
      const handW = handC && !this.handOff ? w[w.length - 1] : 0;
      if (!this.handOff && r > 0.7 && comAhead > -0.04 * hs && handW < 0.15) this.handOff = true;
      if (K.leanBoost && !this.handOff && r >= 1 && !handC && comAhead > -0.04 * hs) this.handOff = true;
      this.okT = this.handOff && r >= 1 && speed < 0.5 ? this.okT + dt : 0;
      if (this.okT > 0.3) { this.fwd = hf; this.next('squatRise'); }
      else if (this.t > K.rockT + 3 || (this.t > 1 && pel < 0.12)) this.fail('rock', 'sit');
      return true;
    }
    // ---------------- squat rise: from the crouch, both legs drive the hips up, the trunk comes upright
    if (this.stage === 'squatRise') {
      relaxAll(0.3, 6);
      if (!footC.L || !footC.R) { this.fail('squatRise', 'sit'); return true; }
      const r = guRamp(this.t, K.riseT);
      guard(p, 0.5); carry(q);
      this.pose('lowerBack', guRv(0.15 * (1 - r)), 0.9, 8); this.pose('upperBack', guRv(0.1 * (1 - r)), 0.9, 8); this.pose('neck', guRv(0), 0.6, 8);
      feetLegs(['L', 'R']);
      const fm = vscale(vadd(footC.L, footC.R), 0.5);
      const qPel = guBasisQ(vnorm(vadd(u, vscale(hf, K.squatPel * (1 - r)))), hf), qChest = guBasisQ(vnorm(vadd(u, vscale(hf, K.squatLean * (1 - r) + 0.1 * r))), hf);
      this.assist = { q: qPel, qc: qChest, share: 1 };
      const want = vflat(com.p);
      const sups = ['L', 'R'].map((s_) => ({ c: this.solePoint(P[`foot${s_}`], want), chain: GU_LEG(s_) }));
      const F = this.vforce(com.m, P.pelvis, (K.squatH + (K.riseH - K.squatH) * r) * hs, vadd(fm, vscale(hf, K.riseAhead * hs)), com);
      this.share(sups, F, com);
      this.trunkHold(['L', 'R'], qPel, 0.5);
      // hand over only when balanced: the capture point (where the COM would come to rest) over the feet
      const cp = vadd(vflat(com.p), vscale(vflat(com.v), Math.sqrt(Math.max(0.3, com.p.y) / GU_G)));
      const cpF = vdot(vsub(cp, fm), hf), lat = vnorm(vsub(footC.L, footC.R)), cpL = vdot(vsub(cp, fm), lat), halfW = vlen(vsub(footC.L, footC.R)) / 2;
      this.dbg.cpF = cpF; this.dbg.cpL = cpL;
      this.okT = r >= 1 && pel > K.riseH * 0.9 && cpF > -0.08 * hs && cpF < 0.08 * hs && Math.abs(cpL) < halfW && vlen(vflat(com.v)) < 0.12 ? this.okT + dt : 0;
      // high enough to stand but tipping off the feet: let the standing balance catch it with a step
      const tipping = pel > K.riseH * 0.85 && (cpF > 0.1 * hs || cpF < -0.1 * hs || Math.abs(cpL) > halfW + 0.03);
      if (this.okT > 0.25 || tipping) { this.release(); f.ctrl.beginStandFromKneel({ crouch: true }); this.reset(); return false; }
      if (this.t > K.riseT + 3 || pel < 0.25 || trunkUp < 0.3) this.fail('squatRise', 'sit');
      return true;
    }

    // ---------------- bridge: hand and planted foot lift the hips
    if (this.stage === 'bridge') {
      relaxAll(0.3, 6);
      const r = guRamp(this.t, 1.3);
      const hand = handC || this.anchor;
      this.lostT = !handC || !footC[q] ? (this.lostT ?? 0) + dt : 0;
      if (this.lostT > 0.3) { this.lostT = 0; this.fail('bridge', 'sit'); return true; }
      postArm(hand, 1);
      guard(q);
      // the trunk leans over the post hand (side bend), the hips stay fairly level
      const hd = vnorm(vsub(hand, hipsXZ));
      this.pose('lowerBack', guRv(-0.15 * r, 0, -0.25 * op * r), 0.9, 8); this.pose('upperBack', guRv(-0.1 * r, 0, -0.2 * op * r), 0.9, 8); this.pose('neck', guRv(0.1), 0.6, 8);
      this.poseSide(`hip${q}`, 0, -K.plantOut * op, 0.15); this.swivel(q, vadd(u, vscale(pl, -K.kneeOut)), K.swK, K.swC); this.poseSide(`knee${q}`, 0, 0, 0.3); this.pose(`ankle${q}`, guRv(-0.3), 0.6, 6);
      // the loose leg is the third leg of a tripod (hand, planted foot, loose foot)
      if (footC[p]) { this.poseSide(`hip${p}`, 0, 0.15 * op, 0.15); this.swivel(p, vadd(u, vscale(pl, 0.2)), K.swK, K.swC); this.poseSide(`knee${p}`, 0, 0, 0.3); }
      else { this.pose(`hip${p}`, guRv(-1.0, 0, 0.15 * op), 0.5); this.pose(`knee${p}`, guRv(0.9), 0.5); }
      this.pose(`ankle${p}`, guRv(0), 0.4, 6);
      const qPel = guBasisQ(vnorm(vadd(u, vscale(pl, 0.15))), hf), qChest = guBasisQ(vnorm(vadd(u, vscale(pl, K.bridgeLean))), hf);
      this.assist = { q: qPel, qc: qChest, share: 1 };
      // hand + planted foot (+ the loose foot, lightly) carry the body; the COM stays between hand and foot
      const sups = [{ c: hand, chain: GU_ARM(p) }];
      if (footC[q]) sups.push({ c: footC[q], chain: GU_LEG(q) });
      if (footC[p]) sups.push({ c: footC[p], chain: GU_LEG(p), min: 0.08 });
      // the COM goes inside the tripod, near the hand–planted foot line (where it must be for the sweep)
      let mid = hipsXZ;
      if (footC[q]) {
        const ab = vsub(footC[q], hand), t = clamp(vdot(vsub(vflat(com.p), hand), ab) / Math.max(vdot(ab, ab), 1e-4), 0.4, 0.6);
        mid = vadd(hand, vscale(ab, t));
        if (footC[p]) mid = vadd(vscale(mid, 1 - K.tripodIn), vscale(footC[p], K.tripodIn));
      }
      const F = this.vforce(com.m, P.pelvis, (0.12 + (K.bridgeH - 0.12) * r) * hs, mid, com);
      // while the seat is still on the floor, hand and foot share the lift evenly; once the hips are up,
      // by where the centre of pressure must be
      const lifted = K.fixShare ? pel > 0.24 : true;
      this.share(sups, F, com, lifted || sups.length < 2 ? null : sups.length === 2 ? [0.45, 0.55] : [0.42, 0.53, 0.05]);
      this.trunkHold([q, p].filter((x) => footC[x]), qPel, 0.5);
      const rel = (c) => c ? `${vdot(vsub(c, hipsXZ), hf).toFixed(2)},${vdot(vsub(c, hipsXZ), pl).toFixed(2)}` : '-';
      this.dbg.hand = rel(handC); this.dbg.fq = rel(footC[q]); this.dbg.fp = rel(footC[p]); this.dbg.com = rel(vflat(com.p));
      this.okT = pel > K.bridgeH * 0.85 && r >= 1 && speed < 0.5 ? this.okT + dt : 0;
      if (this.okT > 0.3) this.next('sweep');
      else if (this.t > 4.5 || pel < 0.08) this.fail('bridge', 'sit');
      return true;
    }

    // ---------------- sweep: the loose leg swings back under the hips, its knee lands behind
    if (this.stage === 'sweep') {
      relaxAll(0.3, 6);
      if (this.t <= dt + 1e-9 && handC) this.anchor = handC;
      const hand = this.anchor || handC;
      if (!footC[q]) { this.fail('sweep', 'sit'); return true; }
      postArm(hand, 1);
      guard(q);
      // first the weight leaves the loose foot (unload), then its knee comes up (lift) and swings down (swing)
      const unl = guRamp(this.t, K.unload), ts = this.t - K.unload;
      const lift = ts > 0 ? guRamp(ts, K.sweepLift) : 0, swing = guSmooth((ts - 0.8 * K.sweepLift) / K.sweepT);
      const hd = vnorm(vsub(hand, hipsXZ));
      this.pose('lowerBack', guRv(-0.15, 0, -0.25 * op), 0.9, 8); this.pose('upperBack', guRv(-0.1, 0, -0.2 * op), 0.9, 8); this.pose('neck', guRv(0.1), 0.6, 8);
      this.poseSide(`hip${q}`, 0, -K.plantOut * op, 0.15); this.swivel(q, vadd(u, vscale(pl, -K.kneeOut)), K.swK, K.swC); this.poseSide(`knee${q}`, 0, 0, 0.3); this.pose(`ankle${q}`, guRv(-0.3), 0.6, 6);
      // the swinging leg: thigh from forward to just behind vertical, knee folded
      if (ts <= 0) { if (footC[p]) { this.poseSide(`hip${p}`, 0, 0.15 * op, 0.15); this.swivel(p, vadd(u, vscale(pl, 0.2)), K.swK, K.swC); this.poseSide(`knee${p}`, 0, 0, 0.3); } }
      else {
        // the thigh aims its knee (world space): straight up from where it was (lift), then down to a spot
        // by the hips (swing)
        const hipP = J[`hip${p}`].a.worldPoint(J[`hip${p}`].la);
        if (!this.k0) { const kj = J[`knee${p}`]; this.k0 = kj.a.worldPoint(kj.la); this.kAng0 = qtoRotVec(kj.relRot()).x; }
        const kneeFront = vadd(this.k0, vscale(u, 0.12 * hs * lift));
        const kneeBack = vadd(vflat(hipP), vadd(vscale(hf, -K.kneeBack * hs), v3(0, 0.03, 0)));
        const kt = vadd(vadd(vscale(kneeFront, 1 - swing), vscale(kneeBack, swing)), vscale(pl, K.sweepOut * hs * Math.sin(Math.PI * swing)));
        this.aim(`hip${p}`, vsub(hipP, kt), vadd(hf, u), K.sweepStr, 7);
      }
      if (ts > 0) this.pose(`knee${p}`, guRv((this.kAng0 ?? 0.9) + (1.8 - (this.kAng0 ?? 0.9)) * lift), 0.6, 6);
      this.pose(`ankle${p}`, guRv(0.5 * swing), 0.5, 6);
      // balance on the hand–foot line: the core tips the body across the line toward where the COM
      // should be (a little to the hand's side of it), with damping
      const lineD = vnorm(vsub(footC[q], hand)); let nrm = v3(-lineD.z, 0, lineD.x); if (vdot(nrm, pl) < 0) nrm = vscale(nrm, -1);
      const dLine = vdot(vsub(vflat(com.p), hand), nrm), vLine = vdot(com.v, nrm);
      const tip = clamp(K.lineKp * (K.lineD0 - dLine) - K.lineKd * vLine, -0.8, 0.8);
      this.dbg.dLine = dLine;
      const qPel = guBasisQ(vnorm(vadd(vadd(vadd(u, vscale(pl, 0.15 * (1 - swing))), vscale(hf, K.sweepLean * swing)), vscale(nrm, tip))), hf);
      const qChest = guBasisQ(vnorm(vadd(vadd(u, vscale(pl, K.bridgeLean)), vscale(nrm, tip))), hf);
      this.assist = { q: qPel, qc: qChest, share: 1 };
      // hand + planted foot carry the body; the COM stays on the line between them
      const sups = [{ c: footC[q], chain: GU_LEG(q) }];
      if (handC) sups.unshift({ c: handC, chain: GU_ARM(p) });
      if (ts <= 0 && footC[p]) sups.push({ c: footC[p], chain: GU_LEG(p), min: 0.08 * (1 - unl) });
      const kp_ = this.kneePoint(p);
      if (kp_ && swing > 0.4) sups.push({ c: this.shinPoint(p, vflat(com.p)), chain: GU_KNEE(p), min: 0.05 });
      // the COM stays on the hand–foot line where it is (closest point); the hips hold their height
      const ab = vsub(footC[q], hand), tt = clamp(vdot(vsub(vflat(com.p), hand), ab) / Math.max(vdot(ab, ab), 1e-4), 0.35, 0.65);
      const mid = vadd(hand, vscale(ab, tt));
      if (this.t <= dt + 1e-9) this.sweepH = P.pelvis.pos.y;
      const F = this.vforce(com.m, P.pelvis, this.sweepH ?? K.bridgeH * hs, mid, com);
      this.share(sups, F, com);
      this.trunkHold([q], qPel, 0.5);
      const behind = kp_ ? vdot(vsub(kp_, footC[q]), hf) : 0;
      this.dbg.kneeBehind = behind;
      const rel = (c) => c ? `${vdot(vsub(c, hipsXZ), hf).toFixed(2)},${vdot(vsub(c, hipsXZ), pl).toFixed(2)}` : '-';
      this.dbg.hand = rel(handC); this.dbg.fq = rel(footC[q]); this.dbg.kp = rel(kp_); this.dbg.com = rel(vflat(com.p));
      this.okT = kp_ && swing > 0.6 ? this.okT + dt : 0;
      if (this.okT > 0.25) this.next('kneel');
      else if (this.t > 4 || pel < 0.12) this.fail('sweep', 'sit');
      return true;
    }

    const kneeP = this.kneePoint(p);
    // ---------------- kneel: front foot and back knee; the hand pushes the trunk upright, then lifts
    if (this.stage === 'kneel') {
      relaxAll(0.3, 6);
      if (!footC[q] || !kneeP) { this.fail('kneel', 'sit'); return true; }
      const r = guRamp(this.t, 1.5);
      // the heading now: from the back knee toward the front foot
      const fwd = vnorm(vsub(footC[q], kneeP));
      const hand = handC || this.anchor;
      const handShare = 1 - guSmooth((this.t - 1.2) / 0.6);
      if (handShare > 0.05 && handC) postArm(hand, 0.8); else guard(p, 0.5);
      guard(q);
      this.pose('lowerBack', guRv(0), 0.9, 8); this.pose('upperBack', guRv(0), 0.9, 8); this.pose('neck', guRv(0), 0.6, 8);
      this.pose(`hip${q}`, guRv(-1.4, 0, -0.1 * op), 0.6); this.pose(`knee${q}`, guRv(1.6), 0.6); this.pose(`ankle${q}`, guRv(-0.2), 0.6, 6);
      this.pose(`hip${p}`, guRv(0.1), 0.6); this.pose(`knee${p}`, guRv(1.6), 0.6); this.pose(`ankle${p}`, guRv(0.5 - 1.1 * guSmooth((this.t - 1.6) / 0.6)), 0.6, 6);
      const qUp = guBasisQ(u, fwd);
      this.assist = { q: qslerp(P.pelvis.q, qUp, 0.5 + 0.5 * r), qc: qslerp(P.chest.q, qUp, 0.4 + 0.6 * r), share: 1 };
      // the COM goes over the middle of knee and front foot
      const mid = vadd(vscale(kneeP, 0.55), vscale(footC[q], 0.45));
      const sups = [{ c: footC[q], chain: GU_LEG(q) }, { c: this.shinPoint(p, vflat(com.p)), chain: GU_KNEE(p) }];
      if (handShare > 0.05 && handC) sups.push({ c: handC, chain: GU_ARM(p), min: 0.02 + 0.2 * handShare });
      const F = this.vforce(com.m, P.pelvis, (K.bridgeH + (K.kneelH - K.bridgeH) * r) * hs, mid, com);
      this.share(sups, F, com);
      this.trunkHold([q, p], qUp, 0.6);
      this.dbg.toesP = !!footC[p];
      this.okT = r >= 1 && handShare < 0.05 && trunkUp > 0.85 && speed < 0.5 ? this.okT + dt : 0;
      if (this.okT > 0.4) { this.fwd = fwd; this.next('rise'); }
      else if (this.t > 5 || pel < 0.25) this.fail('kneel', 'sit');
      return true;
    }

    // ---------------- rise: back toes tucked, the front leg drives the hips up
    if (this.stage === 'rise') {
      relaxAll(0.3, 6);
      const fwd = this.fwd || hf;
      const r = guRamp(this.t, 1.6);
      guard(p, 0.5); guard(q);
      this.pose('lowerBack', guRv(0), 0.9, 8); this.pose('upperBack', guRv(0), 0.9, 8); this.pose('neck', guRv(0), 0.6, 8);
      this.pose(`hip${q}`, guRv(-1.4 + 0.8 * r), 0.5); this.pose(`knee${q}`, guRv(1.6 - 0.8 * r), 0.5); this.pose(`ankle${q}`, guRv(-0.2 + 0.1 * r), 0.6, 6);
      this.pose(`hip${p}`, guRv(0.1 - 0.1 * r), 0.5); this.pose(`knee${p}`, guRv(1.6 - 0.9 * r), 0.5); this.pose(`ankle${p}`, guRv(-0.6 + 0.3 * r), 0.6, 6);
      const qUp = guBasisQ(u, fwd);
      this.assist = { q: qUp, share: 1 };
      const backC = footC[p] || (kneeP ? this.shinPoint(p, vflat(com.p)) : null);
      if (!footC[q] || !backC) { this.fail('rise', 'sit'); return true; }
      const mid = vadd(vscale(backC, 0.45), vscale(footC[q], 0.55));
      const sups = [{ c: footC[q], chain: GU_LEG(q) }, { c: backC, chain: footC[p] ? GU_LEG(p) : GU_KNEE(p) }];
      const F = this.vforce(com.m, P.pelvis, (K.kneelH + (K.riseH - K.kneelH) * r) * hs, mid, com);
      this.share(sups, F, com);
      this.trunkHold([q, p], qUp, 0.6);
      if (r >= 1 && footC.L && footC.R && pel > K.riseH * 0.9 && speed < 0.6) {
        this.release(); f.ctrl.beginStandFromKneel({ crouch: true }); this.reset(); return false;
      }
      if (this.t > 5 || pel < 0.3 || trunkUp < 0.4) this.fail('rise', 'sit');
      return true;
    }
    this.next('lie');
    return true;
  }

  // a stage failed: rest a while, then go back to an earlier stage (or lie down again)
  fail(from, back) {
    const f = this.f;
    this.tries++;
    f.stamina = Math.max(0, f.stamina - 0.02);
    this.lastFail = from;
    (this.failLog ??= []).push(from);
    (this.whyLog ??= []).push(from + ':' + (this.dbg.why ?? '').trim());
    f.events.push({ t: f.world.time, type: 'getupFail', who: f.name, text: `${f.name} struggles to rise.`, hidden: this.tries > 1 });
    const P = f.body.parts, hs = f.body.hs;
    if (P.chest.pos.y < 0.2 * hs && P.pelvis.pos.y < 0.2 * hs) back = 'lie';
    this.rest = GetUp.K.restPerTry * Math.min(this.tries, 5) * (1.5 - f.stamina);
    if (back === 'lie') { this.heading = null; this.anchor = null; }
    this.next(back);
  }
}
if (typeof process !== 'undefined' && process.env && process.env.GETUP) Object.assign(GetUp.K, JSON.parse(process.env.GETUP));
