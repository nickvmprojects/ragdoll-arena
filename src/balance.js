// Whole-body balance controller (virtual model control with centre-of-pressure limits).
//
// Each control tick:
//  1. Decide how the body's centre of mass (COM) should accelerate: toward a target point over the
//     feet, damped, and how hard to push up to hold the stance height.
//  2. The ground can only push through the soles. For a body of height H whose COM is at c, a
//     horizontal push F_xz needs the centre of pressure (COP) at c - F_xz*H/F_y. If that point would
//     fall outside the feet, the push is impossible: the COP is clamped to the soles and the
//     horizontal push shrinks to what the stance can physically deliver. (A wide, low stance —
//     sumo — has a big sole area and a low H: it can resist much larger shoves.)
//     Friction caps the horizontal push too.
//  3. The torso is held upright/facing by a moment on the pelvis.
//  4. The push and moment are shared between the standing legs according to where the COP lies,
//     and turned into hip, knee and ankle torques with the leg Jacobian transpose:
//        torque on the upper segment at joint j = M_i + (c - p_j) x F_i
//     Each torque is capped by that muscle's strength (fatigue and injuries included), and each
//     ankle by what the weight on that foot allows before it rolls onto its toe or heel.
import { v3, vadd, vsub, vscale, vdot, vcross, vlen, vflat, qmul, qconj, qrot, qtoRotVec, clamp } from './math.js';

const GRAV = 9.81;

export function soleCorners(foot, margin = 0) {
  const he = foot.shape.he, out = [];
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const p = foot.worldPoint(v3(x * (he.x - margin), -he.y, z * (he.z - margin)));
    out.push(v3(p.x, 0, p.z));
  }
  return out;
}
export function hull(pts) {
  const P = pts.slice().sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop();
  return lo.concat(up);
}
// closest point inside polygon (xz); returns p itself if inside
export function clampToPoly(p, poly) {
  let inside = true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x) < 0) { inside = false; break; }
  }
  if (inside) return p;
  let best = null, bd = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], ab = vsub(b, a);
    const t = clamp(vdot(vsub(p, a), ab) / Math.max(vdot(ab, ab), 1e-12), 0, 1);
    const q = vadd(a, vscale(ab, t)), d = vlen(vsub(p, q));
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

export const BAL = { kp: 30, kd: 11, kpz: 70, kdz: 16, kr: 700, kw: 90, mu: 0.8, soleMargin: 0.015, postureShare: 0.35, fyTau: 1 };

// The whole-body COM (body parts + weapon)
export function wholeCom(f) {
  let m = 0, p = v3(), v = v3();
  const add = (b) => { m += b.mass; p = vadd(p, vscale(b.pos, b.mass)); v = vadd(v, vscale(b.vel, b.mass)); };
  for (const b of Object.values(f.body.parts)) add(b);
  if (f.weapon && !f.weapon.dropped) for (const b of f.weapon.bodies) add(b);
  return { p: vscale(p, 1 / m), v: vscale(v, 1 / m), m };
}

// stance: array of planted sides ('L','R'); goal: { com: xz target, height: pelvis height, q: pelvis orientation }
export function balanceStep(f, stance, goal, opts = {}) {
  const P = f.body.parts, J = f.body.joints, K = { ...BAL, ...(opts.gains || {}) };
  const com = wholeCom(f);
  const feet = stance.map((s) => P[`foot${s}`]);
  const poly = hull(feet.flatMap((ft) => soleCorners(ft, K.soleMargin)));
  const H = Math.max(0.4, com.p.y);

  // 1. desired COM motion
  const cxz = vflat(com.p), vxz = vflat(com.v);
  const accXZ = vsub(vscale(vsub(goal.com, cxz), K.kp), vscale(goal.v ? vsub(vxz, goal.v) : vxz, K.kd)); // goal.v: damp toward a wanted velocity (v0.5k walking in)
  let Fy = com.m * (GRAV + K.kpz * (goal.height - P.pelvis.pos.y) - K.kdz * P.pelvis.vel.y);
  Fy = clamp(Fy, (K.fyMin ?? 0.25) * com.m * GRAV, 2.5 * com.m * GRAV);
  let Fxz = vscale(accXZ, com.m);
  // the sole geometry works with the weight the legs really carry: a request to sink a little
  // doesn't make the body weightless
  const FyC = Math.max(Fy, (K.fyCop ?? 0.85) * com.m * GRAV);
  // 2. what the soles and friction allow
  const copWant = vsub(cxz, vscale(Fxz, H / FyC));
  // keep the push's direction and scale its strength down to what the soles allow
  // (moving the COP to the nearest sole point would change the direction of the push)
  let cop;
  const comInside = clampToPoly(cxz, poly) === cxz;
  if (clampToPoly(copWant, poly) === copWant) cop = copWant;
  else if (comInside) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; const q = vsub(cxz, vscale(Fxz, mid * H / FyC)); if (clampToPoly(q, poly) === q) lo = mid; else hi = mid; }
    cop = vsub(cxz, vscale(Fxz, lo * H / FyC));
  } else cop = clampToPoly(copWant, poly); // COM already outside the feet: push from the nearest edge
  const FxzWant = Fxz;
  Fxz = vscale(vsub(cxz, cop), FyC / H);
  // hip strategy: when the soles can't deliver the push, push anyway and let the upper body swing
  // (the extra ground force comes from rotating the trunk at the hips, not from the ankles)
  const deficit = vsub(FxzWant, Fxz);
  const hs = K.hipStrategy ?? 0;
  if (hs > 0) Fxz = vadd(Fxz, vscale(deficit, hs));
  const fl = vlen(Fxz); if (fl > K.mu * Fy) Fxz = vscale(Fxz, K.mu * Fy / fl);
  const F = v3(Fxz.x, Fy, Fxz.z);
  // The legs really carry about the body's weight even when the height goal asks to sink a little.
  // The joint torques that place the COP (ankle especially: offset x vertical load) must be sized
  // for that load, or the delivered COP falls short of the planned one.
  const Ftau = K.fyTau ? v3(Fxz.x, Math.max(Fy, FyC), Fxz.z) : F;
  // 3. torso orientation (relaxed while the hip strategy is working)
  const strain = clamp(vlen(deficit) / (0.3 * com.m * GRAV), 0, 1) * hs;
  const e = qtoRotVec(qmul(goal.q, qconj(P.pelvis.q)));
  const M = vscale(vsub(vscale(e, K.kr), vscale(P.pelvis.angVel, K.kw)), 1 - 0.8 * strain);
  // The torso moment is produced by the feet, not by the ankles fighting the ground:
  //  - pitch/roll: shift the COP (a force off the COM line turns the body), with lower priority
  //    than the COM push and only as far as the soles allow
  //  - yaw: the two feet push sideways in opposite directions (a couple); one foot can only twist
  //    its sole against friction
  const dc = v3(M.z / FyC, 0, -M.x / FyC);
  let sM = 1; const tryCop = (k) => v3(cop.x + dc.x * k, 0, cop.z + dc.z * k);
  if (clampToPoly(tryCop(1), poly) !== tryCop(1) || true) {
    const ok = (k) => { const q = tryCop(k); return clampToPoly(q, poly) === q; };
    if (!ok(1)) { let lo = 0, hi = 1; if (!ok(0)) lo = hi = 0; else for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; } sM = lo; }
  }
  const copT = tryCop(sM);
  const shares = {}, copFoot = {}, fFoot = {};
  let myRes = M.y;
  if (stance.length === 1) { shares[stance[0]] = 1; copFoot[stance[0]] = copT; fFoot[stance[0]] = Ftau; }
  else {
    const a = vflat(P.footL.pos), b = vflat(P.footR.pos), ab = vsub(b, a);
    const t = clamp(vdot(vsub(copT, a), ab) / Math.max(vdot(ab, ab), 1e-9), 0, 1);
    shares.L = 1 - t; shares.R = t;
    const side = vsub(copT, vadd(a, vscale(ab, t)));
    copFoot.L = clampToPoly(vadd(a, side), hull(soleCorners(P.footL, K.soleMargin)));
    copFoot.R = clampToPoly(vadd(b, side), hull(soleCorners(P.footR, K.soleMargin)));
    const d2 = Math.max(vdot(ab, ab), 0.01);
    let g = vscale(v3(ab.z, 0, -ab.x), M.y / d2);
    const gmax = K.mu * Fy * Math.min(shares.L, shares.R) * (K.yawFric ?? 0.6);
    const gl = vlen(g); if (gl > gmax) g = vscale(g, gmax / Math.max(gl, 1e-9));
    myRes = M.y - (ab.z * g.x - ab.x * g.z);
    fFoot.L = vsub(vscale(Ftau, shares.L), g); fFoot.R = vadd(vscale(Ftau, shares.R), g);
  }
  const myMax = K.mu * Fy * 0.03 * stance.length;
  myRes = clamp(myRes, -myMax, myMax);
  const out = { F, Ftau, M, cop: copT, copWant, poly, com, shares, copFoot, clamped: vlen(vsub(cop, copWant)) > 1e-4, sM };
  // joint torques from each foot's force acting at its COP (leg Jacobian transpose):
  // torque on the upper segment at joint j = (cop_i - p_j) x f_i (+ the leftover sole twist)
  for (const s of ['L', 'R']) {
    const legJ = [J[`hip${s}`], J[`knee${s}`], J[`ankle${s}`]];
    if (!(s in shares)) { for (const j of legJ) { j.tau = null; j.motorScale = 1; } continue; }
    const fi = fFoot[s], ci = v3(copFoot[s].x, 0, copFoot[s].z), yi = v3(0, myRes * shares[s], 0);
    for (const j of legJ) {
      const pj = j.a.worldPoint(j.la);
      j.tau = vadd(vcross(vsub(ci, pj), fi), yi);
      j.motorScale = K.postureShare;
    }
    // what the COP could not do for the torso's pitch/roll, the hips do directly (hip strategy for
    // posture): the trunk is turned upright against the legs, the legs' posture motors take the reaction
    if (K.mHip) { const r = vscale(v3(M.x, 0, M.z), (1 - sM) * K.mHip * shares[s]); J[`hip${s}`].tau = vadd(J[`hip${s}`].tau, r); }
  }
  return out;
}

export function releaseLegs(f) {
  for (const s of ['L', 'R']) for (const n of ['hip', 'knee', 'ankle']) { const j = f.body.joints[n + s]; j.tau = null; j.motorScale = 1; }
}
