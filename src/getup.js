// Getting up after a fall, using only muscles: roll onto the front if lying on the back,
// push up onto hands and knees, bring one foot forward into a kneel, then rise into the guard.
// Each stage is a whole-body posture the muscles try to reach; weak, tired or injured limbs fail it.
import { v3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, qmul, qconj, qrot, qfromBasis, qaxis, qslerp, qfromRotVec, clamp } from './math.js';

const basisQ = (Y, Z) => { const Zo = vnorm(vsub(Z, vscale(Y, vdot(Z, Y)))); return qfromBasis(vcross(Y, Zo), Y, Zo); };

// Postures in the fighter's heading frame (f = forward, u = up, l = left). For each part: the
// direction its local +Y points (toward its parent joint) and its local +Z (its front).
function posture(name, f, u, l) {
  const d = (Y, Z) => basisQ(Y, Z);
  const fu = (a, b) => vnorm(vadd(vscale(f, a), vscale(u, b)));
  const P = {};
  if (name === 'allfours' || name === 'pushup') {
    const lying = d(vscale(f, -1), vscale(u, -1)); // torso horizontal, facing the ground, head forward
    P.pelvis = d(f, vscale(u, -1)); P.abdomen = P.pelvis; P.chest = P.pelvis; P.head = d(fu(1, 0.5), fu(0.5, -1));
    P.upperArmL = d(u, f); P.upperArmR = d(u, f); P.forearmL = d(u, f); P.forearmR = d(u, f); P.handL = d(u, f); P.handR = d(u, f);
    if (name === 'pushup') { P.thighL = d(vscale(f, 1), vscale(u, -1)); P.thighR = P.thighL; P.shinL = P.thighL; P.shinR = P.thighL; }
    else { P.thighL = d(u, f); P.thighR = d(u, f); P.shinL = d(f, vscale(u, -1)); P.shinR = d(f, vscale(u, -1)); }
    P.footL = d(f, vscale(u, -1)); P.footR = P.footL;
    void lying;
  } else if (name === 'hands' || name === 'press' || name === 'knees') {
    // f = toward the head along the floor, u = world up (back of the prone body)
    P.pelvis = d(f, vscale(u, -1)); P.abdomen = P.pelvis; P.chest = P.pelvis; P.head = d(fu(1, 0.4), fu(0.4, -1));
    if (name === 'hands') {
      // hands planted beside the shoulders, elbows bent up and back (bottom of a push-up)
      P.upperArmL = d(fu(1, -0.5), u); P.upperArmR = P.upperArmL;
      P.forearmL = d(fu(-0.35, 1), f); P.forearmR = P.forearmL;
    } else {
      P.upperArmL = d(fu(0.15, 1), f); P.upperArmR = P.upperArmL; // arms straight, slightly forward
      P.forearmL = P.upperArmL; P.forearmR = P.upperArmL;
    }
    P.handL = d(u, f); P.handR = P.handL;
    if (name === 'knees') { P.thighL = d(fu(0.3, 1), f); P.thighR = P.thighL; P.shinL = d(f, vscale(u, -1)); P.shinR = P.shinL; }
    else { P.thighL = d(f, vscale(u, -1)); P.thighR = P.thighL; P.shinL = P.thighL; P.shinR = P.thighL; }
    P.footL = d(f, vscale(u, -1)); P.footR = P.footL;
  } else if (name === 'tallkneel') {
    // upright on both knees, shins flat on the floor behind: the torso comes up before a foot does
    P.pelvis = d(u, f); P.abdomen = P.pelvis; P.chest = P.pelvis; P.head = P.pelvis;
    P.thighL = d(u, f); P.thighR = d(u, f); P.shinL = d(f, vscale(u, -1)); P.shinR = P.shinL; P.footL = P.shinL; P.footR = P.shinL;
    P.upperArmL = d(fu(-0.3, 1), f); P.forearmL = d(fu(-1, 0.3), u); P.handL = P.forearmL;
    P.upperArmR = d(fu(-0.3, 1), f); P.forearmR = d(fu(-1, 0.3), u); P.handR = P.forearmR;
  } else if (name === 'kneel') {
    P.pelvis = d(u, f); P.abdomen = P.pelvis; P.chest = P.pelvis; P.head = P.pelvis;
    P.thighL = d(vscale(f, -1), u); P.shinL = d(u, f); P.footL = d(u, f); // left foot planted forward
    P.thighR = d(u, f); P.shinR = d(f, vscale(u, -1)); P.footR = d(f, vscale(u, -1)); // right knee down
    P.upperArmL = d(fu(-0.3, 1), f); P.forearmL = d(fu(-1, 0.3), u); P.handL = P.forearmL;
    P.upperArmR = d(fu(-0.3, 1), f); P.forearmR = d(fu(-1, 0.3), u); P.handR = P.forearmR;
  } else if (name === 'roll') {
    // knees pulled up and the right side driven over to the left
    P.pelvis = d(f, vadd(vscale(u, 0.5), vscale(l, 1))); P.abdomen = P.pelvis; P.chest = d(f, vadd(vscale(u, -0.3), vscale(l, 1))); P.head = P.chest;
    P.thighL = d(vscale(f, -1), vadd(u, l)); P.thighR = d(vnorm(vadd(vscale(f, -1), vscale(l, -0.6))), l); P.shinL = d(f, u); P.shinR = d(f, u);
    P.footL = P.shinL; P.footR = P.shinR;
    P.upperArmR = d(vnorm(vadd(vscale(l, -1), vscale(u, 0.3))), u); P.forearmR = P.upperArmR; P.handR = P.upperArmR;
    P.upperArmL = d(vnorm(vadd(u, vscale(l, -0.3))), f); P.forearmL = P.upperArmL; P.handL = P.upperArmL;
  }
  return P;
}

const CHAIN = [ // joint, parent part, child part
  ['lowerBack', 'pelvis', 'abdomen'], ['upperBack', 'abdomen', 'chest'], ['neck', 'chest', 'head'],
  ['shoulderL', 'chest', 'upperArmL'], ['elbowL', 'upperArmL', 'forearmL'], ['wristL', 'forearmL', 'handL'],
  ['shoulderR', 'chest', 'upperArmR'], ['elbowR', 'upperArmR', 'forearmR'], ['wristR', 'forearmR', 'handR'],
  ['hipL', 'pelvis', 'thighL'], ['kneeL', 'thighL', 'shinL'], ['ankleL', 'shinL', 'footL'],
  ['hipR', 'pelvis', 'thighR'], ['kneeR', 'thighR', 'shinR'], ['ankleR', 'shinR', 'footR'],
];

export class GetUp {
  constructor(fighter) { this.f = fighter; this.reset(); }
  reset() { this.stage = 'limp'; this.t = 0; this.tries = 0; this.rollDir = 1; }

  // returns true while the get-up owns the body
  update(dt) {
    const f = this.f, P = f.body.parts, J = f.body.joints, hs = f.body.hs;
    this.t += dt;
    const chestFront = qrot(P.chest.q, v3(0, 0, 1)), chestUp = qrot(P.chest.q, v3(0, 1, 0));
    // heading: the direction the head points along the ground
    let hf = v3(chestUp.x, 0, chestUp.z);
    if (vlen(hf) < 0.2) hf = v3(chestFront.x, 0, chestFront.z);
    hf = vnorm(hf);
    const u = v3(0, 1, 0), l = vnorm(vcross(u, hf));
    const can = f.stamina > 0.08 && !f.out && !(f.cannotStand && f.cannotStand());
    const limp = () => { for (const j of Object.values(J)) { j.targetWorld = null; j.strengthScale = 0.15 * f.fatigueScale * (j.injuryScale ?? 1); } };

    if (this.stage === 'limp') { limp(); if (this.t > 0.7 && can) this.next(chestFront.y > 0.3 ? 'roll' : 'pushup'); return true; }
    if (!can) { limp(); return true; }
    if (this.stage === 'roll') {
      // log roll: only a few muscles work — one knee comes up and across, the same arm reaches
      // over, the torso and head twist; everything else stays relaxed and follows
      const d = this.rollDir, side = d > 0 ? 'R' : 'L', other = d > 0 ? 'L' : 'R';
      for (const j of Object.values(J)) { j.targetWorld = null; j.target = { x: 0, y: 0, z: 0, w: 1 }; j.kp = GetUp.rollKp ?? 12; j.strengthScale = (GetUp.rollRest ?? 0.2) * f.fatigueScale * (j.injuryScale ?? 1); }
      const set = (jn, rv, str = 1) => { const j = J[jn]; j.target = qfromRotVec(v3(rv[0], rv[1], rv[2])); j.strengthScale = str * f.fatigueScale * (j.injuryScale ?? 1); };
      set(`hip${side}`, [-1.3, 0, 0.35 * d]); set(`knee${side}`, [1.7, 0, 0]);
      set(`shoulder${side}`, [-1.7, 0, 0.25 * d]); set(`elbow${side}`, [-0.3, 0, 0]);
      set(`shoulder${other}`, [-0.3, 0, -0.6 * d], 0.5);
      set('lowerBack', [0, 0.45 * d, 0]); set('upperBack', [0, 0.4 * d, 0]); set('neck', [0.3, 0.9 * d, 0], 0.6);
      if (chestFront.y < -0.3) this.next('pushup');
      else if (this.t > 1.6) { this.rollDir = -this.rollDir; this.fail('roll'); }
      return true;
    }
    const pose = posture(this.stage === 'rise' ? 'kneel' : this.stage, hf, u, l);
    // for 'hands' the frame follows the actual torso (head direction / back), not an ideal one
    const kp = GetUp.kp ?? 16;
    for (const [jn, pa, ch] of CHAIN) {
      const j = J[jn];
      if (!pose[pa] || !pose[ch]) continue;
      // limbs that bear weight are aimed in world space (hands straight down to the floor, knees
      // under hips) so they push the body up whatever the torso's current tilt; the rest is relative
      const worldLimb = this.stage !== 'hands' && /^(shoulder|elbow|hip|knee)/.test(jn) && !((this.stage === 'kneel' || this.stage === 'rise' || this.stage === 'tallkneel') && GetUp.kneelRel && /^(hip|knee)/.test(jn));
      if (worldLimb) { j.targetWorld = pose[ch]; } else { j.targetWorld = null; j.target = qmul(qconj(pose[pa]), pose[ch]); }
      j.kp = kp;
      j.strengthScale = f.fatigueScale * (j.injuryScale ?? 1);
      if (this.stage === 'press' && /^(hip|knee|ankle)/.test(jn)) j.strengthScale *= GetUp.pressLeg ?? 1;
    }
    const pel = P.pelvis.pos.y / hs, chestY = P.chest.pos.y / hs;
    if (this.stage === 'pushup') this.next('hands');
    else if (this.stage === 'hands') {
      if (this.t > 0.5) this.next(GetUp.skipPress ? 'knees' : 'press');
    } else if (this.stage === 'press') {
      if (chestY > 0.42 && this.t > 0.3) this.next('knees');
      else if (this.t > 1.5) this.fail('press');
    } else if (this.stage === 'knees') {
      if (pel > 0.38 && chestY > 0.42 && this.t > 0.4) this.next(GetUp.tallKneel ? 'tallkneel' : 'kneel');
      else if (this.t > 1.6) this.fail('knees');
    } else if (this.stage === 'tallkneel') {
      if (chestY > 0.7 && pel > 0.5 && this.t > 0.3) this.next('kneel');
      else if (this.t > 1.8) this.fail('tallkneel');
    } else if (this.stage === 'kneel') {
      if (chestY > 0.85 && this.t > 0.4) this.next('rise');
      else if (this.t > 1.8) this.fail('kneel');
    } else if (this.stage === 'rise') {
      // hand over to the standing controller: it pushes the hips up over the feet
      if (this.t > 0.15) { f.ctrl.beginStandFromKneel(); this.reset(); return false; }
    }
    return true;
  }
  next(stage) { this.stage = stage; this.t = 0; }
  fail(from) {
    this.tries++;
    this.f.stamina = Math.max(0, this.f.stamina - 0.03);
    // rest before trying again (a winded fighter lies still a while instead of thrashing);
    // the rest grows with each failed try and with fatigue
    this.stage = 'limp'; this.t = 0.7 - (GetUp.rest ?? 0) * (1 + 0.5 * Math.min(this.tries, 4)) * (1.5 - this.f.stamina);
  }
}
