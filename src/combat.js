// Combat: weapons as physical objects, attempted attack motions, combat AI, stamina.
// Attacks are *intentions*: a sequence of hand/blade targets that the arm muscles try to reach.
// Whether a swing lands, glances, gets blocked or throws the attacker off balance is up to physics.
import { Body, Joint } from './physics.js';
import {
  v3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, vflat, vlerp,
  qmul, qconj, qrot, qfromBasis, qfromRotVec, qtoRotVec, qaxis, clamp, wrapAngle,
} from './math.js';

const AXIS_Z = v3(0, 0, 1);
const orth = (v, axis) => { const r = vsub(v, vscale(axis, vdot(v, axis))); return vlen(r) > 1e-6 ? vnorm(r) : null; };
const deg = Math.PI / 180;

// ------------------------------------------------------------------ weapons
// Weapon parts are bodies in the fighter's collision group (they never hit their own wielder).
// The hand holds the grip with a strength-limited joint: a hard enough impact twists it in the hand.
export const WEAPONS = {
  sword: {
    name: 'iron arming sword', short: 'sword',
    parts: [
      { part: 'hilt', c: 0.0, hl: 0.07, r: 0.022, mass: 0.55, color: '#6b5a44' },
      { part: 'blade', c: 0.47, hl: 0.37, r: 0.016, mass: 0.65, color: '#c8ccd2' },
    ],
    weld: 0.08, length: 0.92,
  },
  mace: {
    name: 'steel flanged mace', short: 'mace',
    parts: [
      { part: 'handle', c: 0.15, hl: 0.21, r: 0.018, mass: 0.6, color: '#5d4a36' },
      { part: 'head', c: 0.45, hl: 0.0, r: 0.05, mass: 1.2, color: '#9aa0a8' },
    ],
    weld: 0.40, length: 0.52,
  },
};

export function makeWeapon(world, fighter, kind) {
  const def = WEAPONS[kind];
  const hand = fighter.body.parts.handR;
  const q = hand.q; // weapon axis = hand local +Z (out of the fist)
  const axis = qrot(q, AXIS_Z);
  const bodies = [];
  for (const p of def.parts) {
    const b = new Body({
      name: `${kind}-${p.part}`, mass: p.mass, group: hand.group, friction: 0.35,
      shape: { type: 'capsule', r: p.r, hl: p.hl, axis: AXIS_Z },
      pos: vadd(hand.pos, vscale(axis, p.c)), q,
      userData: { weapon: true, kind, part: p.part, owner: fighter, color: p.color },
      angDamp: 0.02,
    });
    bodies.push(world.addBody(b));
  }
  // weld the parts together
  const weld = new Joint(bodies[0], bodies[1], vadd(hand.pos, vscale(axis, def.weld)), {
    name: `${kind}-weld`, limits: { x: [0, 0], y: [0, 0], z: [0, 0] }, maxTorque: 2000, kp: 60,
  });
  weld.target = { x: 0, y: 0, z: 0, w: 1 };
  world.addJoint(weld);
  // the grip: hand muscles hold the weapon's orientation in the hand
  const grip = new Joint(hand, bodies[0], hand.pos, { name: 'grip', maxTorque: 70 * (fighter.stats.strength ?? 1), kp: 40, passiveTorque: 4 });
  grip.target = { x: 0, y: 0, z: 0, w: 1 };
  world.addJoint(grip);
  return { kind, def, bodies, grip, weld, holder: fighter };
}

// ------------------------------------------------------------------ arm IK
// Places the wrist at W with the elbow bulging toward `bulge`, then orients the hand so the
// weapon points along `blade` with its true edge facing `edge`. Returns world orientations.
function armIK(S, W, bulge, blade, edge, L1, L2) {
  const d = vsub(W, S);
  let D = vlen(d);
  const dir = D > 1e-6 ? vscale(d, 1 / D) : v3(0, -1, 0);
  D = clamp(D, 0.08, (L1 + L2) * 0.995);
  const cosA = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const p = orth(bulge, dir) || orth(v3(0, -1, 0), dir) || v3(1, 0, 0);
  const E = vadd(S, vadd(vscale(dir, L1 * cosA), vscale(p, L1 * sinA)));
  const Wr = vadd(S, vscale(dir, D));
  const basis = (Y, Zhint) => {
    const Zw = orth(Zhint, Y) || orth(v3(0, 0, 1), Y) || v3(1, 0, 0);
    return qfromBasis(vcross(Y, Zw), Y, Zw);
  };
  const Yu = vnorm(vsub(S, E));
  const upperQ = basis(Yu, vscale(p, -1));
  // forearm: same hinge axis as the upper arm (the elbow only bends one way), then twisted about
  // its own length (pronation) toward the weapon direction, within the real ~±70° range
  const Yf = vnorm(vsub(E, Wr));
  const Xh = qrot(upperQ, v3(1, 0, 0));
  let Zf0 = vcross(Xh, Yf);
  Zf0 = vlen(Zf0) > 1e-6 ? vnorm(Zf0) : orth(v3(0, 0, 1), Yf);
  const want = orth(blade, Yf);
  let tw = 0;
  if (want) tw = clamp(Math.atan2(vdot(vcross(Zf0, want), Yf), vdot(Zf0, want)), -1.2, 1.2);
  const Zf = vadd(vscale(Zf0, Math.cos(tw)), vscale(vcross(Yf, Zf0), Math.sin(tw)));
  const foreQ = qfromBasis(vcross(Yf, Zf), Yf, Zf);
  const handQ = (() => {
    const Zh = vnorm(blade);
    const Yh = orth(vscale(edge, -1), Zh) || orth(Yf, Zh) || v3(0, 1, 0);
    return qfromBasis(vcross(Yh, Zh), Yh, Zh);
  })();
  return { upperQ, foreQ, handQ, E };
}

// ------------------------------------------------------------------ attacks
// Swings are described in a plane through the shoulder aimed at the target:
//   a = toward the target, b = the direction the swing travels.
// Each key: hand at shoulder + r*(cos phi*a + sin phi*b); blade along (cos theta*a + sin theta*b);
// the edge faces the direction of travel. Times are seconds at agility 1.
const SWING_KEYS = { // compact chambers, like real technique (big wind-ups throw the body around)
  windup: { phi: -80, theta: -125, r: 0.38 },
  strike: { phi: -10, theta: 40, r: 0.56 },
  follow: { phi: 40, theta: 95, r: 0.45 },
};
export function setSwingKeys(k) { Object.assign(SWING_KEYS.windup, k.windup || {}); Object.assign(SWING_KEYS.follow, k.follow || {}); }
export const ATTACKS = {
  horizontal: { label: 'slashes at', kind: 'swing', plane: 'horizontal', weapons: ['sword', 'mace'], range: [0.75, 1.3], windup: 0.42, strike: 0.24, follow: 0.22, recover: 0.35, cost: 0.06, aim: ['chest', 'head', 'upperArmL', 'abdomen'] },
  diagonal: { label: 'hacks at', kind: 'swing', plane: 'diagonal', weapons: ['sword', 'mace'], range: [0.75, 1.3], windup: 0.45, strike: 0.24, follow: 0.24, recover: 0.38, cost: 0.07, aim: ['head', 'chest', 'upperArmL'] },
  overhead: { label: 'brings down a blow at', kind: 'swing', plane: 'overhead', weapons: ['mace', 'sword'], range: [0.7, 1.2], windup: 0.5, strike: 0.26, follow: 0.24, recover: 0.42, cost: 0.09, aim: ['head', 'chest'] },
  backhand: { label: 'swings back at', kind: 'swing', plane: 'backhand', weapons: ['sword', 'mace'], range: [0.75, 1.25], windup: 0.36, strike: 0.22, follow: 0.2, recover: 0.32, cost: 0.05, aim: ['head', 'chest', 'upperArmR'] },
  legcut: { label: 'cuts low at', kind: 'swing', plane: 'low', weapons: ['sword'], range: [0.75, 1.25], windup: 0.4, strike: 0.24, follow: 0.22, recover: 0.36, cost: 0.06, aim: ['thighL', 'thighR', 'shinL'] },
  thrust: { label: 'thrusts at', kind: 'thrust', weapons: ['sword'], range: [0.7, 1.35], windup: 0.3, strike: 0.2, follow: 0.12, recover: 0.3, cost: 0.05, aim: ['chest', 'abdomen', 'head'] },
  jab: { label: 'punches at', kind: 'jab', weapons: ['sword', 'mace'], range: [0.5, 0.8], windup: 0.15, strike: 0.15, follow: 0.05, recover: 0.2, cost: 0.03, aim: ['head', 'chest'] },
  shove: { label: 'shoves', kind: 'shove', weapons: ['sword', 'mace'], range: [0.5, 0.85], windup: 0.22, strike: 0.25, follow: 0.1, recover: 0.3, cost: 0.06, aim: ['chest'] },
  kick: { label: 'kicks at', kind: 'kick', weapons: ['sword', 'mace'], range: [0.5, 1.0], windup: 0.2, strike: 0.25, follow: 0.1, recover: 0.4, cost: 0.08, aim: ['abdomen', 'thighL'] },
};
export const PART_NAMES = {
  pelvis: 'lower body', abdomen: 'belly', chest: 'upper body', head: 'head',
  upperArmL: 'left upper arm', upperArmR: 'right upper arm', forearmL: 'left lower arm', forearmR: 'right lower arm',
  handL: 'left hand', handR: 'right hand', thighL: 'left upper leg', thighR: 'right upper leg',
  shinL: 'left lower leg', shinR: 'right lower leg', footL: 'left foot', footR: 'right foot',
};

// ------------------------------------------------------------------ the brain
export class Brain {
  constructor(fighter, rng) {
    this.f = fighter; this.rng = rng;
    this.action = null;      // current attack/defence being attempted
    this.cooldown = 1.0 + rng() * 0.8;
    this.plan = null;        // chosen attack waiting to get in range
    this.planTime = 0;
    this.guardUp = 0;
    this.retreat = 0;
    this.attacks = 0;
    const hs = fighter.body.hs;
    this.L1 = 0.27 * hs; this.L2 = 0.26 * hs;
    this.reach = 0.55 * hs + (fighter.weapon ? fighter.weapon.def.length * 0.75 : 0.2);
  }

  // where to stand and where to face (called by the motor controller each tick)
  intent(dt) {
    const f = this.f, ctrl = f.ctrl, P = f.body.parts;
    if (!f.opponent) return null; // no foe assigned (test scenarios set goals themselves)
    const opp = !f.opponent.out ? f.opponent : null;
    if (!opp) { ctrl.goal = null; ctrl.speedBoost = 1; return null; }
    const me = vflat(P.pelvis.pos), them = vflat(opp.body.parts.pelvis.pos);
    const to = vsub(them, me), dist = vlen(to), dir = vnorm(to);
    this.dist = dist;
    // preferred distance: just outside my reach while waiting, in range when attacking
    let want = this.reach + (Brain.waitGap ?? 0.45);
    if (this.plan) { const pa = ATTACKS[this.plan.name], rs = pa.kind === 'swing' ? (Brain.swingRange ?? 0.85) : 1; want = this.inRange ? dist : (pa.range[0] + pa.range[1]) * rs / 2 + 0.15; }
    if (this.action && this.action.phase !== 'recover') want = dist; // hold position mid-attack
    if (this.retreat > 0) { want = this.reach + 0.9; this.retreat -= dt; }
    if (opp.down) want = Math.min(want, this.reach + 0.1); // close in on a downed opponent
    want = Math.max(want, (Brain.minGap ?? 1.0) * f.body.hs); // no grappling yet: don't stand chest to chest
    const circle = vscale(v3(dir.z, 0, -dir.x), Math.sin(f.world.time * 0.35 + f.seedPhase) * 0.25);
    ctrl.goal = vadd(me, vadd(vscale(dir, dist - want), this.action ? v3() : circle));
    ctrl.speedBoost = this.plan && this.plan.charge && dist > want + 0.3 ? (Brain.chargeBoost ?? 1.3) : 1;
    return opp;
  }

  think(dt) {
    const f = this.f, opp = f.opponent;
    if (!opp || opp.out || f.down) { if (this.action && f.down) this.action = null; this.plan = null; return; }
    this.cooldown -= dt;
    const tired = f.stamina < 0.15;
    // defence: see an attack coming
    const oa = opp.brain && opp.brain.action;
    if (!this.action && oa && (oa.phase === 'windup' || oa.phase === 'strike') && this.dist < opp.brain.reach + 0.3 && !this.reacted) {
      this.reacted = true;
      const r = this.rng(), aware = 0.35 + 0.25 * (f.stats.agility ?? 1);
      if (r < aware * 0.6) this.startAction('block', opp);
      else if (r < aware) this.retreat = 0.5;
    }
    if (!oa) this.reacted = false;
    // stance: braced when a shove/kick/charge is coming, mobile when closing in, guard otherwise
    const threat = oa && ['shove', 'kick'].includes(oa.def.kind) && oa.phase !== 'recover';
    const charging = opp.brain && opp.brain.plan && opp.brain.plan.charge;
    this.stanceVariant = threat || charging ? 'braced' : (this.plan && this.dist > ATTACKS[this.plan.name].range[1] + 0.3) || this.retreat > 0 ? 'mobile' : 'guard';
    this.driveBody();
    if (this.action || tired) return;
    if (Brain.noAttack || (Brain.onlyFirst && this.f !== this.f.world.__first)) return;
    // no ground attacks yet: a fighter whose opponent is down waits on guard instead of swinging at
    // the air above them
    if (opp.down && !Brain.attackDowned) { this.plan = null; return; }
    if (!this.plan && this.cooldown <= 0) {
      // pick an attack: weighted by what suits the weapon and the distance
      const opts = Object.entries(ATTACKS).filter(([, a]) => a.weapons.includes(f.weapon.kind));
      const w = opts.map(([name, a]) => {
        let k = 1;
        if (a.kind === 'swing') k = 3; if (name === 'overhead' && f.weapon.kind === 'mace') k = 4;
        if (name === 'thrust') k = 3;
        if (a.kind === 'kick') k = 0.6; if (a.kind === 'jab') k = 0.7;
        if (a.kind === 'shove') k = opp.ctrl.debug.cpOut > 0 || opp.ctrl.mode === 'step' ? 2 : 0.5;
        if (this.dist < a.range[0]) k *= 2; // already close: favour close attacks
        return k;
      });
      let r = this.rng() * w.reduce((s, x) => s + x, 0), i = 0;
      while (r > w[i]) { r -= w[i]; i++; }
      const name = opts[i][0];
      const canCharge = ['shove', 'overhead', 'horizontal'].includes(name) && this.dist > this.reach + 0.8;
      this.plan = { name, charge: canCharge && this.rng() < 0.25, aim: this.rng.pick(ATTACKS[name].aim) };
      this.planTime = 0; this.inRange = false;
    }
    if (this.plan) {
      this.planTime += dt;
      const a = ATTACKS[this.plan.name];
      const d = this.distToAim(opp, this.plan.aim);
      const early = this.plan.charge ? 0.35 : 0; // a charging fighter launches the attack on the way in
      const rs = a.kind === 'swing' ? (Brain.swingRange ?? 0.85) : 1; // swings launched from closer in (the blade's sweet spot, not its tip)
      if ((d >= a.range[0] * rs - 0.15 && d <= a.range[1] * rs + early) || this.planTime > (Brain.planTimeout ?? 6)) {
        if (this.planTime > (Brain.planTimeout ?? 6)) this.plan = null;
        else if (f.ctrl.mode === 'stand' && (f.ctrl.settle <= 0.1 || (Brain.plantInRange ?? 1)) && f.ctrl.bothPlanted) { this.startAction(this.plan.name, opp, this.plan.aim); this.plan = null; }
        else this.inRange = true; // in range: stop moving and let the feet settle before striking
      }
    }
  }

  // the legs and hips power the attack: weight back and hips coiled in the wind-up, weight driven
  // onto the front foot and hips uncoiling in the strike; the feet stay planted meanwhile
  driveBody() {
    const c = this.f.ctrl, a = this.action;
    c.holdFeet = !!(a && a.name !== 'block') || !!((Brain.plantInRange ?? 1) && this.plan && this.inRange); // in range: plant the feet and strike
    c.weightBias = null; c.hipTwist = 0;
    if (!a || a.name === 'block' || Brain.noDrive) return;
    const k = a.def.kind, back = a.def.plane === 'backhand' ? -1 : 1;
    if (a.phase === 'windup') { c.weightBias = 0.3; c.hipTwist = k === 'swing' ? -0.22 * back : k === 'thrust' ? -0.12 : 0; }
    else if (a.phase === 'strike') { c.weightBias = 0.72; c.hipTwist = k === 'swing' ? 0.18 * back : k === 'thrust' ? 0.1 : 0; }
    else if (a.phase === 'follow') { c.weightBias = 0.65; c.hipTwist = k === 'swing' ? 0.18 * back : 0; }
  }

  distToAim(opp, aim) {
    const S = this.f.body.parts.chest.worldPoint(this.f.body.joints.shoulderR.la);
    return vlen(vsub(opp.body.parts[aim].pos, S));
  }

  startAction(name, opp, aim = 'chest') {
    const ag = Math.sqrt(this.f.stats.agility ?? 1);
    const a = name === 'block' ? { kind: 'block', windup: 0.18, strike: 0.35, follow: 0.05, recover: 0.2, cost: 0.02 } : ATTACKS[name];
    this.action = { name, def: a, phase: 'windup', t: 0, opp, aim, ag, logged: false };
    this.f.stamina = Math.max(0, this.f.stamina - a.cost);
    if (name !== 'block') {
      this.attacks++;
      this.f.events.push({ t: this.f.world.time, type: 'attempt', who: this.f.name, text: `${this.f.name} ${a.label} ${opp.name}'s ${PART_NAMES[aim]}${this.plan && this.plan.charge ? ' after a running start' : ''}.`, cls: 'sys', attack: name });
      if (a.kind === 'kick') this.f.ctrl.requestKick = { target: opp.body.parts[aim], T: (a.windup + a.strike + a.follow) / ag };
    }
  }

  // set arm and spine muscle targets (called by the controller each tick)
  upperBody(dt) {
    const f = this.f, P = f.body.parts, J = f.body.joints, hs = f.body.hs;
    const yaw = f.ctrl.yaw;
    const fwd = v3(Math.sin(yaw), 0, Math.cos(yaw)), left = v3(Math.cos(yaw), 0, -Math.sin(yaw)), up = v3(0, 1, 0);
    const SR = P.chest.worldPoint(J.shoulderR.la), SL = P.chest.worldPoint(J.shoulderL.la);
    let twist = 0, bend = 0.04, kp = Brain.guardKp ?? 12; // a relaxed guard: contact deflects the arm, not the body
    let right = null, leftHand = null;
    const act = this.action;
    const opp = act ? act.opp : (f.opponent && !f.opponent.out ? f.opponent : null);
    const tgt = act ? opp.body.parts[act.aim].pos : opp ? opp.body.parts.head.pos : vadd(SR, vscale(fwd, 1));

    // default guard: sword or mace held forward, point toward the opponent's face; left fist up
    const toT = vnorm(vsub(tgt, SR));
    right = { W: vadd(SR, vadd(vadd(vscale(fwd, 0.3 * hs), vscale(up, -0.2 * hs)), vscale(left, 0.08 * hs))), blade: vnorm(vadd(toT, vscale(up, 0.35))), edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, -0.6)) };
    leftHand = { W: vadd(SL, vadd(vadd(vscale(fwd, 0.28 * hs), vscale(up, -0.08 * hs)), vscale(left, -0.06 * hs))), blade: vnorm(vadd(fwd, vscale(up, 0.3))), edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, 0.5)) };

    if (act) {
      const d = act.def, ag = act.ag;
      act.t += dt;
      const tm = ag * (Brain.tempo ?? 1); // tempo < 1: slower, more deliberate attacks
      const wu = Brain.windupScale ?? 1; // < 1: a shorter, less telegraphed wind-up
      const durs = { windup: d.windup * wu / tm, strike: d.strike / tm, follow: d.follow / tm, recover: d.recover / tm };
      if (act.t > durs[act.phase]) {
        act.t = 0;
        act.phase = { windup: 'strike', strike: 'follow', follow: 'recover', recover: 'done' }[act.phase];
        if (act.phase === 'strike' && act.def.kind === 'swing' && Brain.stepIn && f.ctrl.mode === 'stand') {
          // a committed blow: step in with the front foot as the blade comes round, when the target
          // has drifted (or stepped) out of the blade's sweet spot
          const d = this.distToAim(act.opp, act.aim), sweet = (Brain.sweet ?? 0.95) * f.body.hs;
          if (d > sweet) {
            const lead = f.ctrl.stance.lead, yaw = f.ctrl.yaw, len = Math.min(d - sweet, Brain.stepInMax ?? 0.3);
            f.ctrl.requestStep = { side: lead, delta: vscale(v3(Math.sin(yaw), 0, Math.cos(yaw)), len), T: 0.24 / act.ag };
          }
        }
        if (act.phase === 'strike' && act.def.kind === 'thrust' && f.ctrl.mode === 'stand') {
          // the lunge: the front foot shoots forward as the point goes out
          const lead = f.ctrl.stance.lead, yaw = f.ctrl.yaw;
          f.ctrl.requestStep = { side: lead, delta: vscale(v3(Math.sin(yaw), 0, Math.cos(yaw)), 0.22 * hs), T: 0.22 / act.ag };
        }
        if (act.phase === 'done') {
          this.action = null;
          this.cooldown = (0.5 + this.rng() * 1.0) * (Brain.cooldownScale ?? 1) / ag + (f.stamina < 0.4 ? 0.8 : 0);
          if (this.rng() < 0.35) this.retreat = 0.6;
        }
      }
      if (this.action) {
        const u = clamp(act.t / durs[act.phase], 0, 1);
        const pose = this.attackPose(act, act.phase, u, SR, SL, tgt, fwd, left, up, hs);
        if (pose.right && !Brain.noArmMove) right = pose.right;
        if (pose.left && !Brain.noArmMove) leftHand = pose.left;
        twist = Brain.noTwist ? 0 : (pose.twist ?? 0); bend = pose.bend ?? bend; kp = Brain.noArmMove ? kp : (pose.kp ?? 22);
      }
    }
    // spine: twist into the swing, bend toward low targets. Trunk rotation builds at a human rate
    // (snapping it in spins the whole body on its feet: foot friction only resists ~70 N*m of twist)
    const maxRate = (Brain.twistRate ?? 3) * dt;
    this.twistS = (this.twistS ?? 0) + clamp(twist - (this.twistS ?? 0), -maxRate, maxRate);
    twist = this.twistS;
    J.lowerBack.kp = J.upperBack.kp = Brain.spineKp ?? 12;
    J.lowerBack.target = qmul(qaxis(v3(0, 1, 0), twist * 0.4), qaxis(v3(1, 0, 0), 0.02 + bend * 0.4));
    J.upperBack.target = qmul(qaxis(v3(0, 1, 0), twist * 0.6), qaxis(v3(1, 0, 0), 0.02 + bend * 0.6));
    J.neck.target = qaxis(v3(1, 0, 0), -0.12 - bend);
    this.setArm('R', SR, right, kp);
    this.setArm('L', SL, leftHand, Math.min(kp, 30));
    const tense = act && act.phase !== 'recover' && !Brain.noTense ? 1 : (Brain.guardStrength ?? 0.6);
    for (const n of ['shoulderR', 'elbowR', 'wristR', 'shoulderL', 'elbowL', 'wristL']) J[n].strengthScale *= tense;
  }

  setArm(side, S, t, kp) {
    const J = this.f.body.joints, P = this.f.body.parts;
    const ik = armIK(S, t.W, t.bulge, t.blade, t.edge, this.L1, this.L2);
    // trim each joint's target to what that joint can actually do (no muscle fighting a limit)
    const reach = (j, parentQ, childQ) => {
      const rv = qtoRotVec(qmul(qconj(parentQ), childQ)), L = j.limits;
      const c = v3(clamp(rv.x, L.x[0] * 0.92, L.x[1] * 0.92), clamp(rv.y, L.y[0] * 0.92, L.y[1] * 0.92), clamp(rv.z, L.z[0] * 0.92, L.z[1] * 0.92));
      return qmul(parentQ, qfromRotVec(c));
    };
    const upperQ = reach(J[`shoulder${side}`], P.chest.q, ik.upperQ);
    const foreQ = reach(J[`elbow${side}`], upperQ, ik.foreQ);
    const handQ = reach(J[`wrist${side}`], foreQ, ik.handQ);
    // arms ride with the torso: targets are relative to the actual chest (not fixed in the world),
    // so a rocking torso isn't fought by the arms and the weapon's inertia
    J[`shoulder${side}`].targetWorld = null; J[`elbow${side}`].targetWorld = null; J[`wrist${side}`].targetWorld = null;
    J[`shoulder${side}`].target = qmul(qconj(P.chest.q), upperQ);
    J[`elbow${side}`].target = qmul(qconj(upperQ), foreQ);
    J[`wrist${side}`].target = qmul(qconj(foreQ), handQ);
    J[`shoulder${side}`].kp = kp; J[`elbow${side}`].kp = kp; J[`wrist${side}`].kp = kp;
  }

  attackPose(act, phase, u, SR, SL, tgt, fwd, left, up, hs) {
    const d = act.def;
    const a = vnorm(vsub(tgt, SR));
    const k = phase === 'strike' ? (Brain.strikeKp ?? 55) : phase === 'windup' ? 28 : 22;
    if (d.kind === 'swing') {
      let b;
      if (d.plane === 'horizontal' || d.plane === 'low') b = orth(left, a);
      else if (d.plane === 'backhand') b = orth(vscale(left, -1), a);
      else if (d.plane === 'diagonal') b = orth(vadd(left, vscale(up, -0.9)), a);
      else b = orth(vscale(up, -1), a); // overhead
      if (!b) b = left;
      if (phase === 'recover') return { twist: 0.5 * (1 - u) * (d.plane === 'backhand' ? -1 : 1) }; // arm returns to guard
      const from = { windup: SWING_KEYS.windup, strike: SWING_KEYS.windup, follow: SWING_KEYS.follow }[phase];
      const to = { windup: SWING_KEYS.windup, strike: SWING_KEYS.follow, follow: SWING_KEYS.follow }[phase];
      // during the strike the hand sweeps windup -> follow-through, passing the strike key mid-way
      const lerp = (x, y) => x + (y - x) * (phase === 'windup' ? 1 : u);
      const phi = lerp(from.phi, to.phi) * deg, theta = lerp(from.theta, to.theta) * deg, r = lerp(from.r, to.r) * hs;
      const back = d.plane === 'backhand' ? -1 : 1;
      const W = vadd(SR, vadd(vscale(a, r * Math.cos(phi)), vscale(b, r * Math.sin(phi))));
      const blade = vnorm(vadd(vscale(a, Math.cos(theta)), vscale(b, Math.sin(theta))));
      const edge = vnorm(vadd(vscale(a, -Math.sin(theta)), vscale(b, Math.cos(theta))));
      const twistAmt = { windup: -0.6, strike: -0.6 + 1.1 * u, follow: 0.5, recover: 0.5 * (1 - u) }[phase] * back;
      return {
        right: { W, blade, edge, bulge: vadd(vscale(up, -1), vscale(b, -0.5)) },
        twist: twistAmt, bend: d.plane === 'low' ? 0.35 : 0.04, kp: phase === 'recover' ? 22 : k,
      };
    }
    if (d.kind === 'thrust') {
      const W = phase === 'windup' ? vadd(SR, vadd(vadd(vscale(a, 0.05 * hs), vscale(up, -0.22 * hs)), vscale(left, -0.12 * hs)))
        : phase === 'strike' || phase === 'follow' ? vadd(SR, vscale(a, 0.6 * hs))
          : vadd(SR, vadd(vscale(a, 0.3 * hs), vscale(up, -0.15 * hs)));
      return { right: { W, blade: a, edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, -0.5)) }, twist: phase === 'windup' ? -0.4 : phase === 'strike' ? 0.3 : 0, kp: k };
    }
    if (d.kind === 'jab') {
      const aL = vnorm(vsub(tgt, SL));
      const W = phase === 'strike' || phase === 'follow' ? vadd(SL, vscale(aL, 0.56 * hs)) : vadd(SL, vadd(vscale(aL, 0.15 * hs), vscale(up, -0.05)));
      return { left: { W, blade: aL, edge: vscale(up, -1), bulge: vadd(vscale(up, -1), vscale(left, 0.4)) }, twist: phase === 'strike' ? -0.35 : 0, kp: k };
    }
    if (d.kind === 'shove') {
      const out = phase === 'strike' || phase === 'follow' ? 0.62 : 0.18;
      const WR = vadd(SR, vadd(vscale(a, out * hs), vscale(up, -0.12 * hs)));
      const aL = vnorm(vsub(tgt, SL));
      const WL = vadd(SL, vadd(vscale(aL, out * hs), vscale(up, -0.12 * hs)));
      return {
        right: { W: WR, blade: up, edge: vscale(a, 1), bulge: vadd(vscale(up, -1), vscale(left, -0.7)) },
        left: { W: WL, blade: up, edge: vscale(aL, 1), bulge: vadd(vscale(up, -1), vscale(left, 0.7)) },
        bend: 0.15, kp: k,
      };
    }
    if (d.kind === 'block') {
      // weapon raised across the body, between me and the incoming blow
      const W = vadd(SR, vadd(vadd(vscale(fwd, 0.32 * hs), vscale(up, 0.12 * hs)), vscale(left, 0.12 * hs)));
      return { right: { W, blade: vnorm(vadd(left, vscale(up, 0.6))), edge: fwd, bulge: vadd(vscale(up, -1), vscale(left, -0.8)) }, kp: 45 };
    }
    return {}; // kick: legs are handled by the footwork controller; arms keep guard
  }
}

// ------------------------------------------------------------------ stamina
// Muscle work drains stamina; resting restores it. Low stamina weakens every muscle.
export function updateStamina(f, dt) {
  let power = 0;
  for (const j of Object.values(f.body.joints)) {
    const w = vsub(j.b.angVel, j.a.angVel);
    power += Math.abs(j.lastMotorTorque * vlen(w)) * 0.5 + j.lastMotorTorque * 0.05; // work + holding cost
  }
  f.power = power;
  const capacity = (Brain.staminaJ ?? 20000) * (f.stats.endurance ?? 1); // joules of hard work before exhaustion
  const recover = 0.05 * (f.stats.endurance ?? 1);  // fraction per second when calm
  const restful = power < 400 ? 1 : 0.2;
  f.stamina = clamp(f.stamina - power * dt / capacity + recover * restful * dt * (1 - f.stamina * 0.5), 0, 1);
  f.fatigueScale = 0.55 + 0.45 * Math.sqrt(f.stamina);
}
