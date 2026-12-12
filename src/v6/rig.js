// v0.6 rig: the kinematic target skeleton. Builds the pose a fighter wants (world orientation and centre of every
// body part) from a compact description, using two-bone IK for legs and arms. The muscles then chase it
// (src/v6/puppet.js). Body frame: X = left, Y = up, Z = forward. All parts' rest orientation is the spawn heading, so
// a part's world orientation here is directly comparable with the physical body's `q`.
import { PART_DEFS, JOINT_DEFS } from '../body.js';
import { v3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, qmul, qconj, qrot, qaxis, qyaw, qfromBasis, qtoRotVec, qbetween, clamp } from '../math.js';

const X = v3(1, 0, 0), Y = v3(0, 1, 0), Z = v3(0, 0, 1);
const PC = {}, JP = {}, JN = {};
for (const d of PART_DEFS) PC[d.name] = v3(...d.c);
for (const d of JOINT_DEFS) { JP[d.name] = v3(...d.p); JN[d.name] = d; }
export const RIG = { twistMax: 1.2, elbowZ: 2.0, swivels: [0, -0.4, 0.4, -0.8, 0.8, -1.2, 1.2, -1.6, 1.6, -2.0, 2.0, -2.5, 2.5, 3.1], swivelCost: 0.08, swivelStay: 0.25, swivelRate: 0.08, twistRate: 0.12, searchEvery: 4 };
if (typeof process !== 'undefined' && process.env && process.env.RIG) Object.assign(RIG, JSON.parse(process.env.RIG));
export const RIG_JOINTS = JOINT_DEFS.map((d) => d.name);
const orth = (v, axis, fb) => { const r = vsub(v, vscale(axis, vdot(v, axis))); return vlen(r) > 1e-4 ? vnorm(r) : fb; };
const basisYZ = (Yw, Zw) => qfromBasis(vcross(Yw, Zw), Yw, Zw);

// two-bone IK: root R, goal G, lengths a (R->mid), b (mid->G), bend direction hint n. Returns the middle joint.
export function twoBone(R, G, a, b, n) {
  let d = vsub(G, R); let L = vlen(d);
  const u = L > 1e-6 ? vscale(d, 1 / L) : v3(0, -1, 0);
  L = clamp(L, Math.abs(a - b) + 1e-3, a + b - 1e-4);
  const x = (a * a - b * b + L * L) / (2 * L), h = Math.sqrt(Math.max(0, a * a - x * x));
  const p = orth(n, u, orth(v3(0, 0, 1), u, v3(1, 0, 0)));
  return { mid: vadd(vadd(R, vscale(u, x)), vscale(p, h)), end: vadd(R, vscale(u, L)), reach: vlen(d) <= a + b };
}

export class Rig {
  constructor(hs) { this.hs = hs; this.Q = {}; this.P = {}; }
  rel(a, b) { return vscale(vsub(JP[b], PC[a]), this.hs); } // joint b's anchor in part a's frame
  anchor(part, jn) { return vadd(this.P[part], qrot(this.Q[part], this.rel(part, jn))); }
  place(part, jn, at) { this.P[part] = vadd(at, qrot(this.Q[part], vscale(vsub(PC[part], JP[jn]), this.hs))); }
  // pose: { pelvisPos, pelvisQ, lowerBack, upperBack (relative quats), look (world dir),
  //         feet: { L: { p, yaw, pitch }, R }, knee: { L, R } (world bend hints),
  //         hands: { R: { p, blade, pole }, L: { p, dir, pole } } }
  solve(pose) {
    const { Q, P } = this, hs = this.hs;
    Q.pelvis = pose.pelvisQ; P.pelvis = pose.pelvisPos;
    Q.abdomen = qmul(Q.pelvis, pose.lowerBack); this.place('abdomen', 'lowerBack', this.anchor('pelvis', 'lowerBack'));
    Q.chest = qmul(Q.abdomen, pose.upperBack); this.place('chest', 'upperBack', this.anchor('abdomen', 'upperBack'));
    const neck = this.anchor('chest', 'neck');
    const cu = qrot(Q.chest, Y), lz = orth(pose.look, cu, qrot(Q.chest, Z));
    Q.head = basisYZ(orth(cu, lz, cu), lz); this.place('head', 'neck', neck);
    this.reach = {};
    for (const s of ['L', 'R']) {
      // legs: ankle from the foot plant, knee from IK
      const ft = pose.feet[s];
      Q['foot' + s] = qmul(qyaw(ft.yaw), qaxis(X, ft.pitch || 0));
      if (ft.tilt) Q['foot' + s] = qmul(ft.tilt, Q['foot' + s]); // (v0.15 flat on the slope)
      const ankleRel = vscale(v3(0, JP['ankle' + s].y, 0), hs);
      const A = vadd(ft.p, qrot(Q['foot' + s], ankleRel));
      const H = this.anchor('pelvis', 'hip' + s);
      const kd = pose.knee[s];
      const ik = twoBone(H, A, 0.43 * hs, 0.425 * hs, kd);
      const K = ik.mid, Ae = ik.end;
      const yT = vnorm(vsub(H, K)), yS = vnorm(vsub(K, Ae));
      Q['thigh' + s] = basisYZ(yT, orth(kd, yT, qrot(Q.pelvis, Z)));
      Q['shin' + s] = basisYZ(yS, orth(kd, yS, qrot(Q.pelvis, Z)));
      this.place('thigh' + s, 'hip' + s, H); this.place('shin' + s, 'knee' + s, K);
      this.place('foot' + s, 'ankle' + s, Ae);
      this.reach['leg' + s] = ik.reach;
      // arms: wrist from the hand target, elbow from IK; the hand turns the blade. The elbow's swivel about the
      // shoulder-wrist line is searched around the authored pole so the forearm twist and the shoulder stay in range
      const hd = pose.hands[s];
      const S = this.anchor('chest', 'shoulder' + s);
      const dirB = vnorm(hd.blade || hd.dir || qrot(Q.chest, Z));
      const ax = vnorm(vsub(hd.p, S));
      // (the swivel stays near last step's: jumping between elbow solutions jerks the arm and can trap it)
      let best = null;
      const last = (this.sw ??= {})[s] ?? 0;
      // v0.8 (crowds): the full search runs every `searchEvery` solves; in between the elbow keeps walking toward the
      // swivel last found (the arm moves at most swivelRate per solve anyway). This was 18% of a 5v5's CPU.
      const k = (this.solveN ??= {})[s] = ((this.solveN[s] ?? -1) + 1) % Math.max(1, Math.round(RIG.searchEvery / (this.dtK ?? 1))), tgt = (this.swT ??= {})[s];
      if (k !== 0 && tgt != null) {
        const sw = Math.abs(tgt - last) > RIG.swivelRate * (this.dtK ?? 1) ? last + Math.sign(tgt - last) * RIG.swivelRate * (this.dtK ?? 1) : tgt;
        best = this.arm(s, S, hd.p, dirB, sw ? rotAbout(hd.pole, ax, sw) : hd.pole); best.sw = sw;
      } else for (const sw of [last, ...RIG.swivels]) {
        const pole = sw ? rotAbout(hd.pole, ax, sw) : hd.pole;
        const r = this.arm(s, S, hd.p, dirB, pole);
        r.cost = r.over + RIG.swivelCost * Math.abs(sw) + RIG.swivelStay * Math.abs(sw - last);
        r.sw = sw;
        if (!best || r.cost < best.cost) best = r;
      }
      this.swT[s] = k === 0 || tgt == null ? best.sw : tgt;
      // move toward the best swivel gradually (at most swivelRate rad per solve)
      if (Math.abs(best.sw - last) > RIG.swivelRate * (this.dtK ?? 1)) {
        const sw = last + Math.sign(best.sw - last) * RIG.swivelRate * (this.dtK ?? 1);
        best = this.arm(s, S, hd.p, dirB, rotAbout(hd.pole, ax, sw)); best.sw = sw;
      }
      this.sw[s] = best.sw; this.tw[s] = best.tw; this.twN[s] = best.twNeed;
      Object.assign(Q, best.Q);
      this.place('upperArm' + s, 'shoulder' + s, S); this.place('forearm' + s, 'elbow' + s, best.E);
      this.place('hand' + s, 'wrist' + s, best.W);
      this.reach['arm' + s] = best.reach; (this.armInfo ??= {})[s] = best;
    }
    return this;
  }
  // one arm for one elbow pole: orientations, elbow / wrist points, and how far the forearm twist and the shoulder
  // would have to go past their limits (rad)
  arm(s, S, hp, dirB, pole) {
    const hs = this.hs, Q = {};
    let F = vnorm(vsub(S, hp)), r;
    for (let it = 0; it < 2; it++) {
      const qh = basisYZ(orth(F, dirB, orth(Y, dirB, X)), dirB);
      const W = vadd(hp, qrot(qh, vscale(v3(0, JP['wrist' + s].y - PC['hand' + s].y, 0), hs)));
      const ik2 = twoBone(S, W, 0.27 * hs, 0.26 * hs, pole);
      F = vnorm(vsub(ik2.mid, ik2.end));
      r = { E: ik2.mid, W: ik2.end, reach: ik2.reach };
    }
    const yU = vnorm(vsub(S, r.E)), yF = vnorm(vsub(r.E, r.W));
    Q['upperArm' + s] = basisYZ(yU, orth(vsub(r.W, r.E), yU, orth(pole, yU, qrot(this.Q.chest, Z))));
    // forearm: the elbow's own flexion, then a twist about the forearm (pronation) toward the blade, at most ±twistMax
    const zFlex = vnorm(vcross(qrot(Q['upperArm' + s], X), yF)); // pure flexion keeps the upper arm's X axis
    // (a blade near the forearm's line leaves the twist free: no twist then)
    const bo = vsub(dirB, vscale(yF, vdot(dirB, yF))), boL = vlen(bo), wTw = clamp((boL - 0.25) / 0.35, 0, 1);
    const zWant = boL > 1e-4 ? vscale(bo, 1 / boL) : zFlex;
    let twNeed = wTw * Math.atan2(vdot(vcross(zFlex, zWant), yF), vdot(zFlex, zWant));
    // near ±π the wanted twist flips sign: stay on the side of last step's twist (no 2.4 rad jumps)
    const lastNeed = (this.twN ??= {})[s] ?? 0, lastTw = (this.tw ??= {})[s] ?? 0;
    while (twNeed - lastNeed > Math.PI) twNeed -= 2 * Math.PI;
    while (lastNeed - twNeed > Math.PI) twNeed += 2 * Math.PI;
    if (Math.abs(twNeed) > 2 * Math.PI) twNeed -= Math.sign(twNeed) * 2 * Math.PI;
    let tw = clamp(twNeed, -RIG.twistMax, RIG.twistMax);
    tw = lastTw + clamp(tw - lastTw, -RIG.twistRate * (this.dtK ?? 1), RIG.twistRate * (this.dtK ?? 1));
    Q['forearm' + s] = basisYZ(yF, vadd(vscale(zFlex, Math.cos(tw)), vscale(vcross(yF, zFlex), Math.sin(tw))));
    // the hand: the smallest turn of the wrist that points the blade (no twist in the wrist; the forearm rolls)
    Q['hand' + s] = qmul(qbetween(qrot(Q['forearm' + s], Z), dirB), Q['forearm' + s]);
    // shoulder limits (rotation vector of the upper arm in the chest frame)
    const sh = qtoRotVec(qmul(qconj(this.Q.chest), Q['upperArm' + s])), L = JN['shoulder' + s].lim;
    let over = Math.abs(twNeed - tw); this.dbg = { twNeed, sh };
    for (const k of ['x', 'y', 'z']) over += Math.max(0, L[k][0] - sh[k], sh[k] - L[k][1]);
    return { Q, E: r.E, W: r.W, reach: r.reach, over, twNeed, sh, tw };
  }
}
const rotAbout = (v, a, ang) => { const c = Math.cos(ang), s = Math.sin(ang); return vadd(vadd(vscale(v, c), vscale(vcross(a, v), s)), vscale(a, vdot(a, v) * (1 - c))); };

// joint target (relative to rest) from the rig's world orientations: qRest is identity for every body joint
export const jointTarget = (Q, j) => qmul(qconj(Q[j.a.userData.part]), Q[j.b.userData.part]);
export const angVel = (q1, q0, dt) => vscale(qtoRotVec(qmul(q1, qconj(q0))), 1 / dt);
