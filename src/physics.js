// Ragdoll Arena physics engine — written from scratch, no libraries.
// Rigid bodies (capsules, spheres, boxes), ball joints with per-axis limits and muscle motors,
// contacts with friction and speculative margins (to stop fast weapons tunnelling through limbs).
// Sequential-impulse solver with warm starting. Fixed time step.
import {
  v3, vadd, vsub, vscale, vadds, vdot, vcross, vlen, vnorm,
  qmul, qconj, qnorm, qrot, qtoRotVec,
  mFromQuat, mMulV, mRDRt, mAdd, mInv, mSkew, mMul, closestSegSeg, clamp,
} from './math.js';

const ZERO_M = [0, 0, 0, 0, 0, 0, 0, 0, 0];
const IDENT_M = [1, 0, 0, 0, 1, 0, 0, 0, 1];

let NEXT_ID = 1;

const closestPtSeg = (p, a, b) => { const ab = vsub(b, a), L2 = vdot(ab, ab); const t = L2 > 1e-12 ? clamp(vdot(vsub(p, a), ab) / L2, 0, 1) : 0; return vadds(a, ab, t); };
export class Body {
  constructor(opts) {
    this.id = NEXT_ID++;
    this.name = opts.name || 'body';
    this.shape = opts.shape; // {type:'capsule', r, hl, axis} | {type:'box', he} | {type:'multi', parts:[{c, axis, hl, r}], he}
    // v0.9 'multi': several capsules welded in one rigid body (a shield's planks); he = half extents for the inertia
    if (this.shape.type === 'box' && !this.shape.proxy) {
      // boxes use a capsule along their longest axis when hitting other bodies (boxes only matter for the ground)
      const he = this.shape.he, m = Math.max(he.x, he.y, he.z);
      const axis = he.x === m ? v3(1, 0, 0) : he.y === m ? v3(0, 1, 0) : v3(0, 0, 1);
      const others = [he.x, he.y, he.z].filter((_, i) => i !== (he.x === m ? 0 : he.y === m ? 1 : 2));
      const r = Math.max(...others);
      this.shape.proxy = { type: 'capsule', axis, r, hl: Math.max(0, m - r) };
    }
    this.mass = opts.mass;
    this.invMass = opts.mass > 0 ? 1 / opts.mass : 0;
    this.pos = opts.pos ? { ...opts.pos } : v3();
    this.q = opts.q ? { ...opts.q } : { x: 0, y: 0, z: 0, w: 1 };
    this.vel = v3();
    this.angVel = v3();
    this.group = opts.group ?? 0;   // bodies in the same group never collide (one fighter + their weapon)
    this.friction = opts.friction ?? 0.7;
    this.noCollide = new Set();
    this.userData = opts.userData || {};
    this.force = v3();
    this.torque = v3();
    this.linDamp = opts.linDamp ?? 0.02;
    this.angDamp = opts.angDamp ?? 0.08;
    this.computeInertia();
    this.updateDerived();
  }
  computeInertia() {
    const m = this.mass, s = this.shape;
    let I;
    if (s.type === 'box' || s.type === 'multi') {
      const { x, y, z } = s.he; // half extents
      I = v3(m / 3 * (y * y + z * z), m / 3 * (x * x + z * z), m / 3 * (x * x + y * y));
    } else {
      const r = s.r, L = 2 * s.hl + r; // capsule approximated as a cylinder slightly longer than its core
      const axial = 0.5 * m * r * r, perp = m * (3 * r * r + L * L) / 12;
      const a = s.axis;
      // Inertia is diagonal only if axis is a principal axis; we keep capsules aligned to local x/y/z.
      I = v3(Math.abs(a.x) > 0.5 ? axial : perp, Math.abs(a.y) > 0.5 ? axial : perp, Math.abs(a.z) > 0.5 ? axial : perp);
    }
    // Light bodies (hands, feet) are given a minimum inertia: improves solver stability a lot.
    const minI = 0.0025;
    this.inertia = v3(Math.max(I.x, minI), Math.max(I.y, minI), Math.max(I.z, minI));
    this.invInertia = m > 0 ? v3(1 / this.inertia.x, 1 / this.inertia.y, 1 / this.inertia.z) : v3();
    this.extent = s.type === 'box' ? vlen(s.he) : s.type === 'multi' ? Math.max(...s.parts.map((p) => vlen(p.c) + p.hl + p.r)) : s.hl + s.r;
  }
  updateDerived() {
    this.R = mFromQuat(this.q);
    this.invIw = this.invMass > 0 ? mRDRt(this.R, this.invInertia) : ZERO_M;
  }
  // World-space segment of a capsule (or degenerate point for spheres / box proxy capsule)
  segment() {
    if (this.shape.type === 'multi') return [this.pos, this.pos, 0.01]; // (renderers draw a multi body from its outline)
    const s = this.shape.type === 'box' ? this.shape.proxy : this.shape;
    const d = mMulV(this.R, vscale(s.axis, s.hl));
    return [vsub(this.pos, d), vadd(this.pos, d), s.r];
  }
  // v0.9: the world segments of a 'multi' body (one per capsule)
  segments() {
    return this.shape.parts.map((p) => { const c = vadd(this.pos, mMulV(this.R, p.c)), d = mMulV(this.R, vscale(p.axis, p.hl)); return [vsub(c, d), vadd(c, d), p.r]; });
  }
  worldPoint(local) { return vadd(this.pos, mMulV(this.R, local)); }
  localPoint(world) { return qrot(qconj(this.q), vsub(world, this.pos)); }
  pointVel(r) { return vadd(this.vel, vcross(this.angVel, r)); }
  // v0.7: a kinematic body is moved by animation (set its vel / angVel each step); it has no mass for the solver,
  // so it pushes dynamic bodies and is never pushed back, and it skips gravity and the ground
  setKinematic(on) {
    if (on === !!this.kinematic) return;
    this.kinematic = on;
    if (on) { this.invMass = 0; this.invIw = ZERO_M; }
    else { this.invMass = this.mass > 0 ? 1 / this.mass : 0; this.updateDerived(); }
  }
  applyImpulse(J, r) {
    if (this.invMass === 0) return;
    // v0.16 in place (same arithmetic): the solver called this millions of times a second, each making new objects
    const v = this.vel, im = this.invMass; v.x += J.x * im; v.y += J.y * im; v.z += J.z * im;
    const cx = r.y * J.z - r.z * J.y, cy = r.z * J.x - r.x * J.z, cz = r.x * J.y - r.y * J.x, m = this.invIw, w = this.angVel;
    w.x += m[0] * cx + m[1] * cy + m[2] * cz; w.y += m[3] * cx + m[4] * cy + m[5] * cz; w.z += m[6] * cx + m[7] * cy + m[8] * cz;
  }
  applyAngImpulse(L) {
    if (this.invMass === 0) return;
    const m = this.invIw, w = this.angVel;
    w.x += m[0] * L.x + m[1] * L.y + m[2] * L.z; w.y += m[3] * L.x + m[4] * L.y + m[5] * L.z; w.z += m[6] * L.x + m[7] * L.y + m[8] * L.z;
  }
  addForceAt(F, worldPoint) {
    this.force = vadd(this.force, F);
    this.torque = vadd(this.torque, vcross(vsub(worldPoint, this.pos), F));
  }
}

export const GROUND = (() => {
  const g = { id: 0, name: 'ground', invMass: 0, mass: 0, invIw: ZERO_M, vel: v3(), angVel: v3(), pos: v3(), group: -1, friction: 0.9, isGround: true };
  g.applyImpulse = () => {}; g.applyAngImpulse = () => {};
  g.pointVel = () => v3();
  return g;
})();

// v0.11 obstacles: static (or later carried, i.e. kinematic) boxes that bodies collide with. Not solver bodies: an
// infinite-mass pseudo-body like the ground, with its own pose and velocity. Capsules and planks meet them by the
// closest point of the segment to the box (the box's signed distance along the segment is convex: ternary search).
export class Obstacle {
  constructor({ pos, yaw = 0, he, friction = 0.7, kind = 'wall', mat = 'stone', ...rest }) {
    this.id = NEXT_ID++; this.pos = pos; this.q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }; this.yaw = yaw;
    this.he = he; this.friction = friction; this.kind = kind; this.mat = mat; Object.assign(this, rest);
    this.invMass = 0; this.mass = 0; this.invIw = ZERO_M; this.vel = v3(); this.angVel = v3(); this.group = -2; this.isObstacle = true;
    this.userData = { obstacle: this }; this.extent = vlen(he);
  }
  applyImpulse() {} applyAngImpulse() {}
  pointVel(r) { return vadd(this.vel, vcross(this.angVel, r)); }
  setPose(pos, yaw) { this.pos = pos; this.yaw = yaw; this.q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }; }
  local(p) { return qrot(qconj(this.q), vsub(p, this.pos)); }
  world(l) { return vadd(this.pos, qrot(this.q, l)); }
  // signed distance of a local point to the box, with the closest surface point and outward normal (local)
  sd(l) {
    const h = this.he, dx = Math.abs(l.x) - h.x, dy = Math.abs(l.y) - h.y, dz = Math.abs(l.z) - h.z;
    if (dx <= 0 && dy <= 0 && dz <= 0) { // inside: out through the nearest face
      if (dx >= dy && dx >= dz) return { d: dx, c: v3(Math.sign(l.x || 1) * h.x, l.y, l.z), n: v3(Math.sign(l.x || 1), 0, 0) };
      if (dy >= dz) return { d: dy, c: v3(l.x, Math.sign(l.y || 1) * h.y, l.z), n: v3(0, Math.sign(l.y || 1), 0) };
      return { d: dz, c: v3(l.x, l.y, Math.sign(l.z || 1) * h.z), n: v3(0, 0, Math.sign(l.z || 1)) };
    }
    const c = v3(clamp(l.x, -h.x, h.x), clamp(l.y, -h.y, h.y), clamp(l.z, -h.z, h.z)), dv = vsub(l, c), d = vlen(dv);
    return { d, c, n: d > 1e-9 ? vscale(dv, 1 / d) : v3(0, 1, 0) };
  }
  // closest approach of a world segment (radius r): { sep, point (world, on the box), n (world, out of the box), t }
  segContact(p, q, r) {
    const a = this.local(p), b = this.local(q), ab = vsub(b, a);
    const f = (t) => this.sd(vadds(a, ab, t)).d;
    let lo = 0, hi = 1;
    for (let k = 0; k < 18; k++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (f(m1) < f(m2)) hi = m2; else lo = m1; }
    const t = (lo + hi) / 2, s = this.sd(vadds(a, ab, t));
    return { sep: s.d - r, point: this.world(s.c), n: qrot(this.q, s.n), t };
  }
  // a ray (world segment p0 -> p1) against the box: the entry fraction in [0, 1] or null (slab test)
  ray(p0, p1, pad = 0) {
    const a = this.local(p0), b = this.local(p1), d = vsub(b, a);
    let t0 = 0, t1 = 1;
    for (const k of ['x', 'y', 'z']) {
      const h = this.he[k] + pad;
      if (Math.abs(d[k]) < 1e-12) { if (a[k] < -h || a[k] > h) return null; continue; }
      let u = (-h - a[k]) / d[k], v = (h - a[k]) / d[k]; if (u > v) [u, v] = [v, u];
      t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t0 > t1) return null;
    }
    return t0;
  }
}

// Ball joint. Anchor given in world space at creation. Optional per-axis limits on the
// relative rotation vector (parent frame), and a muscle motor driving toward a target.
export class Joint {
  constructor(a, b, worldAnchor, opts = {}) {
    this.a = a; this.b = b; // a = parent, b = child
    this.name = opts.name || 'joint';
    this.la = a.localPoint(worldAnchor);
    this.lb = b.localPoint(worldAnchor);
    // relative rest orientation so that "zero" = pose at creation
    this.qRest = qmul(qconj(a.q), b.q);
    this.limits = opts.limits || null; // {x:[lo,hi], y:[lo,hi], z:[lo,hi]}
    this.maxTorque = opts.maxTorque ?? 0; // N*m, muscle strength
    this.strengthScale = 1;              // reduced by fatigue / injury / nerve damage
    this.kp = opts.kp ?? 18;              // 1/s : how aggressively the muscle chases the target
    this.target = null;                   // desired relative rotation (quat, parent->child, relative to rest)
    this.targetWorld = null;              // OR desired world orientation of child
    this.passiveTorque = opts.passiveTorque ?? 2; // joint friction when muscles slack
    this.lambda = v3();                   // accumulated point impulse (warm start)
    this.motorLambda = v3();
    this.limitLambda = new Float64Array(3); // x, y, z (v0.16 indexed: keyed stores of doubles boxed)
    this.lastMotorTorque = 0;
  }
  relRot() { return qmul(qconj(this.qRest), qmul(qconj(this.a.q), this.b.q)); }
}

const mSubM = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3], a[4] - b[4], a[5] - b[5], a[6] - b[6], a[7] - b[7], a[8] - b[8]];
// v0.8: allocation-light impulses for the joint solve (same arithmetic as Body.applyImpulse / applyAngImpulse)
function angImp(B, lx, ly, lz) {
  if (B.invMass === 0) return;
  const m = B.invIw, w = B.angVel; // v0.16 in place
  w.x += m[0] * lx + m[1] * ly + m[2] * lz; w.y += m[3] * lx + m[4] * ly + m[5] * lz; w.z += m[6] * lx + m[7] * ly + m[8] * lz;
}
function imp(B, jx, jy, jz, r) {
  if (B.invMass === 0) return;
  const v = B.vel, im = B.invMass; v.x += jx * im; v.y += jy * im; v.z += jz * im;
  const cx = r.y * jz - r.z * jy, cy = r.z * jx - r.x * jz, cz = r.x * jy - r.y * jx;
  angImp(B, cx, cy, cz);
}
export class World {
  constructor() {
    this.bodies = [];
    this.joints = [];
    this.gravity = v3(0, -9.81, 0);
    this.iterations = 14;
    this.contacts = [];
    this.contactCache = new Map();
    this.time = 0;
    this.impactListeners = [];
    this.stats = { maxPen: 0, maxSpeed: 0 };
    this.obstacles = []; // v0.11
    this.terrain = null; // v0.15 (src/v6/terrain.js): null is the flat y = 0 ground
  }
  addBody(b) { this.bodies.push(b); return b; }
  addJoint(j) { this.joints.push(j); return j; }
  removeJoint(j) { const i = this.joints.indexOf(j); if (i >= 0) this.joints.splice(i, 1); }

  step(h) {
    this.h = h;
    const bodies = this.bodies;
    // 1. external forces + gravity
    for (const b of bodies) {
      if (b.invMass === 0) continue;
      b.vel = vadd(b.vel, vscale(vadd(this.gravity, vscale(b.force, b.invMass)), h));
      b.angVel = vadd(b.angVel, vscale(mMulV(b.invIw, b.torque), h));
      b.vel = vscale(b.vel, 1 / (1 + h * b.linDamp));
      b.angVel = vscale(b.angVel, 1 / (1 + h * b.angDamp));
      b.force = v3(); b.torque = v3();
    }
    // 1b. direct muscle torques (torque mode): j.tau is applied to the parent, -j.tau to the child,
    // capped by the muscle's strength. Used by the balance controller.
    for (const j of this.joints) {
      j.tauApplied = 0;
      if (!j.tau) continue;
      const cap = j.maxTorque * j.strengthScale * (j.tauShare ?? 1);
      let t = j.tau; const L = vlen(t);
      if (L > cap) t = vscale(t, cap / Math.max(L, 1e-9));
      j.tauApplied = Math.min(L, cap);
      j.a.applyAngImpulse(vscale(t, h)); j.b.applyAngImpulse(vscale(t, -h));
    }
    // 2. collision detection
    this.collide(h);
    // 3. prepare constraints
    const live = this.joints.filter((j) => j.a.invMass > 0 || j.b.invMass > 0);
    for (const j of live) this.prepJoint(j, h);
    for (const c of this.contacts) this.prepContact(c, h);
    // 4. solve
    for (let it = 0; it < this.iterations; it++) {
      for (const j of live) this.solveJoint(j, h, it);
      for (const c of this.contacts) this.solveContact(c);
    }
    // 5. report impacts (contacts between different groups), with the impulse that was needed
    for (const c of this.contacts) {
      if (c.b === GROUND || c.b.isObstacle || c.a.group === c.b.group) continue;
      if (c.ln > 0.05) for (const fn of this.impactListeners) fn(c, h);
    }
    // 6. integrate
    let maxSpeed = 0;
    for (const b of bodies) {
      if (b.kinematic) { // animated: follow the velocity it was given
        b.pos = vadds(b.pos, b.vel, h);
        const wq = { x: b.angVel.x, y: b.angVel.y, z: b.angVel.z, w: 0 }, dq = qmul(wq, b.q);
        b.q = qnorm({ x: b.q.x + 0.5 * h * dq.x, y: b.q.y + 0.5 * h * dq.y, z: b.q.z + 0.5 * h * dq.z, w: b.q.w + 0.5 * h * dq.w });
        b.updateDerived();
        continue;
      }
      if (b.invMass === 0) continue;
      // safety clamp: no body part should ever exceed 60 m/s or 80 rad/s
      const sp = vlen(b.vel); if (sp > 60) b.vel = vscale(b.vel, 60 / sp);
      const w = vlen(b.angVel); if (w > 80) b.angVel = vscale(b.angVel, 80 / w);
      maxSpeed = Math.max(maxSpeed, sp);
      b.pos = vadds(b.pos, b.vel, h);
      const wq = { x: b.angVel.x, y: b.angVel.y, z: b.angVel.z, w: 0 };
      const dq = qmul(wq, b.q);
      b.q = qnorm({ x: b.q.x + 0.5 * h * dq.x, y: b.q.y + 0.5 * h * dq.y, z: b.q.z + 0.5 * h * dq.z, w: b.q.w + 0.5 * h * dq.w });
      b.updateDerived();
    }
    this.stats.maxSpeed = maxSpeed;
    this.time += h;
  }

  // ---------------------------------------------------------------- collisions
  collide(h) {
    // v0.16: same contacts in the same order as v0.15, with far less garbage: each body's segment is computed once
    // per step, contact keys are numbers (not strings), and the body pairs are gathered in a reused typed array and
    // sorted natively (the old comparator sort of ~10k pairs a step was a hot spot)
    const out = [];
    const bodies = this.bodies, n = bodies.length;
    const newCache = new Map(), cache = this.contactCache;
    const add = (c) => {
      const prev = cache.get(c.key);
      if (prev) { c.ln = prev.ln * 0.85; c.lt1 = prev.lt1 * 0.85; c.lt2 = prev.lt2 * 0.85; }
      else { c.ln = 0; c.lt1 = 0; c.lt2 = 0; }
      out.push(c);
    };
    // keys: body id * 2^26 + slot; slots below 2^25 are the other body's id, above are ground corners/ends and boxes
    const KB = 67108864, KG = 33554432, KO = KG + 65536;
    const segs = this._segs && this._segs.length >= n ? this._segs : (this._segs = new Array(n + 64));
    for (let i = 0; i < n; i++) { const b = bodies[i]; segs[i] = b.invMass === 0 && !b.kinematic ? null : b.shape.type === 'multi' ? b.segments() : b.segment(); }
    // ground (v0.15 a height map when the world has terrain: the contact's normal is the ground's)
    const T = this.terrain;
    const gc = (b, e, r, margin, key) => {
      const g = T.h(e.x, e.z); if (e.y - r - g > margin + 0.05) return;
      const nn = T.normal(e.x, e.z), sep = (e.y - g) * nn.y - r;
      if (sep < margin) add(this.makeContact(b, GROUND, vsub(e, vscale(nn, r)), nn, sep, key));
    };
    for (let bi = 0; bi < n; bi++) {
      const b = bodies[bi];
      if (b.invMass === 0 || b.noGround) continue; // (kinematic bodies too: animation keeps them on the ground)
      const w = b.angVel, margin = 0.005 + h * (Math.abs(b.vel.y) + Math.sqrt(w.x * w.x + w.y * w.y + w.z * w.z) * b.extent) * 1.2;
      const kb = b.id * KB + KG;
      if (b.shape.type === 'box') {
        const he = b.shape.he;
        for (let i = 0; i < 8; i++) {
          const lc = v3(i & 1 ? he.x : -he.x, i & 2 ? he.y : -he.y, i & 4 ? he.z : -he.z);
          const p = b.worldPoint(lc);
          if (T) { const g = T.h(p.x, p.z); if (p.y - g < margin + 0.05) { const nn = T.normal(p.x, p.z), sep = (p.y - g) * nn.y; if (sep < margin) add(this.makeContact(b, GROUND, p, nn, sep, kb + i)); } continue; }
          if (p.y < margin) add(this.makeContact(b, GROUND, p, v3(0, 1, 0), p.y, kb + i));
        }
      } else if (b.shape.type === 'multi') {
        const L = segs[bi];
        for (let k = 0; k < L.length; k++) {
          const sg = L[k], r = sg[2];
          for (let i = 0; i < 2; i++) {
            const e = sg[i], key = kb + 16 + k * 2 + i;
            if (T) { gc(b, e, r, margin, key); continue; }
            const sep = e.y - r;
            if (sep < margin) add(this.makeContact(b, GROUND, v3(e.x, e.y - r, e.z), v3(0, 1, 0), sep, key));
          }
        }
      } else {
        const sg = segs[bi], r = sg[2], ne = b.shape.hl > 0 ? 2 : 1;
        for (let i = 0; i < ne; i++) {
          const e = sg[i];
          if (T) { gc(b, e, r, margin, kb + i); continue; }
          const sep = e.y - r;
          if (sep < margin) add(this.makeContact(b, GROUND, v3(e.x, e.y - r, e.z), v3(0, 1, 0), sep, kb + i));
        }
      }
    }
    // v0.11 obstacles: every dynamic body (and multi plank) near a box
    if (this.obstacles.length) for (let bi = 0; bi < n; bi++) {
      const b = bodies[bi];
      if (b.invMass === 0) continue;
      for (const o of this.obstacles) {
        if (o.crewGroups && o.crewGroups.has(b.group)) continue; // v0.13 a carried board doesn't meet its own crew
        if (b.userData.shield) continue; // v0.13 a shield squeezed between a man and a box was crushed (> 40 m/s): shields pass boxes
        const dx = b.pos.x - o.pos.x, dz = b.pos.z - o.pos.z, lim = o.extent + b.extent + 0.1;
        if (dx * dx + dz * dz > lim * lim) continue;
        const margin = 0.005 + h * (vlen(vsub(b.vel, o.vel)) + vlen(b.angVel) * b.extent) * 1.2;
        // (the body's bounding sphere against the box first: most pairs end here)
        const lc = o.local(b.pos), he = o.he, ox = Math.max(0, Math.abs(lc.x) - he.x), oy = Math.max(0, Math.abs(lc.y) - he.y), oz = Math.max(0, Math.abs(lc.z) - he.z), lr = b.extent + margin;
        if (ox * ox + oy * oy + oz * oz > lr * lr) continue;
        const segL = b.shape.type === 'multi' ? segs[bi] : [segs[bi]];
        let best = null;
        for (const [p, q, r] of segL) { const c = o.segContact(p, q, r); if (c.sep < margin && (!best || c.sep < best.sep)) best = c; }
        if (best) add(this.makeContact(b, o, vadds(best.point, best.n, best.sep * 0.5), best.n, best.sep, b.id * KB + KO + o.id));
      }
    }
    // body-body (different groups only), capsule core segments
    // v0.8 (crowds): a box round each group (one fighter and his weapon); pairs from groups whose boxes are apart
    // are skipped without looking at their bodies
    const gb = new Map(), idx = new Map(); // group -> box; group -> indices of its bodies
    for (let i = 0; i < n; i++) {
      const b = bodies[i]; if (!segs[i]) continue;
      const e = b.extent + 0.15; let g = gb.get(b.group);
      if (!g) { gb.set(b.group, g = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9, kin: true }); idx.set(b.group, []); }
      if (b.pos.x - e < g.x0) g.x0 = b.pos.x - e; if (b.pos.x + e > g.x1) g.x1 = b.pos.x + e;
      if (b.pos.y - e < g.y0) g.y0 = b.pos.y - e; if (b.pos.y + e > g.y1) g.y1 = b.pos.y + e;
      if (b.pos.z - e < g.z0) g.z0 = b.pos.z - e; if (b.pos.z + e > g.z1) g.z1 = b.pos.z + e;
      if (b.invMass !== 0) g.kin = false; // v0.10: a group whose bodies are all animated never meets another such group
      idx.get(b.group).push(i);
    }
    const gs = [...gb.keys()], G = gs.map((k) => gb.get(k)), I = gs.map((k) => idx.get(k));
    const near = (l, X) => l.filter((i) => { const b = bodies[i], p = b.pos, e = b.extent + 0.16; return p.x >= X.x0 - e && p.x <= X.x1 + e && p.y >= X.y0 - e && p.y <= X.y1 + e && p.z >= X.z0 - e && p.z <= X.z1 + e; });
    let np = 0, P = this._pairs || (this._pairs = new Int32Array(4096));
    for (let a = 0; a < gs.length; a++) {
      const A = G[a];
      for (let c = a + 1; c < gs.length; c++) {
        const B = G[c];
        if ((A.kin && B.kin) || !(A.x0 <= B.x1 && B.x0 <= A.x1 && A.y0 <= B.y1 && B.y0 <= A.y1 && A.z0 <= B.z1 && B.z0 <= A.z1)) continue;
        // v0.16 only the bodies of each group that reach into the other group's box (a looser form of the pair
        // distance test below, with 1 cm to spare, so no pair that would pass it is dropped)
        const la = near(I[a], B), lb = near(I[c], A);
        if (!la.length || !lb.length) continue;
        if (np + la.length * lb.length > P.length) { const Q = new Int32Array(Math.max(P.length * 2, np + la.length * lb.length)); Q.set(P.subarray(0, np)); P = this._pairs = Q; }
        for (const i of la) for (const k of lb) P[np++] = i < k ? i * 4096 + k : k * 4096 + i;
      }
    }
    const pairs = P.subarray(0, np); pairs.sort(); // the order the full double loop had
    for (let pi = 0; pi < np; pi++) {
      const pk = pairs[pi], i = pk >> 12, k = pk & 4095;
      { const A = bodies[i], B = bodies[k];
        // (v0.16 the distance test first: every test here is a pure filter, so their order doesn't change the result,
        // and this one ends most pairs)
        const reach = A.extent + B.extent + 0.3;
        if (Math.abs(A.pos.x - B.pos.x) > reach || Math.abs(A.pos.y - B.pos.y) > reach || Math.abs(A.pos.z - B.pos.z) > reach) continue;
        if (A.noCollide.has(B) || B.noCollide.has(A)) continue;
        if (A.invMass === 0 && B.invMass === 0) continue; // two animated bodies: the arena keeps them apart
        // v0.10: a calm (animated) fighter passes through his own side's men (he would shove them like a wall), and for a
        // moment after he wakes (ghostT): waking inside an ally pushed them apart at > 40 m/s
        if ((A.calm || B.calm || A.ghostT > this.time || B.ghostT > this.time) && A.team != null && A.team === B.team) continue;
        // v0.8b: an animated foot or leg passes through a fallen body (it crushed it against the floor: impacts > 40 m/s)
        if ((A.kinematic && B.lying) || (B.kinematic && A.lying)) continue;
        // v0.9b: animated feet and frozen bodies of the out never meet weapons (a lance stepped on or stuck in a frozen
        // body was thrown out at > 40 m/s; neither is a target)
        if ((A.noWeapon && B.userData.weapon) || (B.noWeapon && A.userData.weapon)) continue;
        // v0.11: a long shaft held low (a dwarf's lance) passes through animated legs (they crushed it: > 40 m/s glitches)
        if ((A.noKinLeg && B.lying) || (B.noKinLeg && A.lying)) continue; // (and a fallen body: it pinned it to the floor)
        // v0.12 a creature's animated legs only meet weapons, shields and other creatures (people are kept off its body by
        // the arena's separation; a thin animated leg swatting arms and heads made solver glitches)
        if ((A.mountLeg && (A.kinematic || A.ghostLimb) && (B.userData.part || B.userData.shield) && !B.userData.weapon && !B.mount) || (B.mountLeg && (B.kinematic || B.ghostLimb) && (A.userData.part || A.userData.shield) && !A.userData.weapon && !A.mount)) continue;
        // v0.13 a fallen man's shield and another fallen body: pinned together on the floor they glitched (900 a fight)
        if (((A.userData.shield && B.lying) || (B.userData.shield && A.lying)) && A.group !== B.group) continue; // (a standing man's shield on a fallen one too: pinned to the floor)
        // v0.13 a couched lance that has struck in a charge passes on (it jammed between the charging body and the man: > 40 m/s)
        if ((A.passT > this.time && B.userData.part) || (B.passT > this.time && A.userData.part)) continue;
        if ((A.mountLeg && A.kinematic && B.noMountLeg) || (B.mountLeg && B.kinematic && A.noMountLeg)) continue;
        if ((A.kinematic && B.noKinLeg && (A.kinLeg || (A.userData.part && /thigh|shin/.test(A.userData.part)))) || (B.kinematic && A.noKinLeg && (B.kinLeg || (B.userData.part && /thigh|shin/.test(B.userData.part))))) continue;
        const av = A.vel, bv = B.vel, aw = A.angVel, bw = B.angVel, rx = av.x - bv.x, ry = av.y - bv.y, rz = av.z - bv.z;
        const speed = Math.sqrt(rx * rx + ry * ry + rz * rz) + Math.sqrt(aw.x * aw.x + aw.y * aw.y + aw.z * aw.z) * A.extent + Math.sqrt(bw.x * bw.x + bw.y * bw.y + bw.z * bw.z) * B.extent;
        const margin = 0.005 + h * speed * 1.2;
        const mA = A.shape.type === 'multi', mB = B.shape.type === 'multi';
        if (!mA && !mB) {
          const s1 = segs[i], s2 = segs[k], r1 = s1[2], r2 = s2[2];
          const cp = closestSegSeg(s1[0], s1[1], s2[0], s2[1]);
          const d = Math.sqrt(cp.d2);
          const sep = d - r1 - r2;
          if (sep > margin) continue;
          let nrm = d > 1e-6 ? vscale(vsub(cp.c1, cp.c2), 1 / d) : vnorm(vsub(A.pos, B.pos));
          const point = vadds(cp.c2, nrm, r2 + sep * 0.5); // midway between surfaces
          add(this.makeContact(A, B, point, nrm, sep, A.id * KB + B.id));
          continue;
        }
        // v0.9: a multi body (shield): the closest capsule of it makes the contact (one contact per pair of bodies, so a
        // blade lying across two planks isn't pushed out twice)
        // (first a sphere round the multi body against the other's segment: most pairs end here)
        if (mA !== mB) {
          const M = mA ? A : B, sg = mA ? segs[k] : segs[i], cq = closestPtSeg(M.pos, sg[0], sg[1]);
          const dx = cq.x - M.pos.x, dy = cq.y - M.pos.y, dz = cq.z - M.pos.z, lim = M.extent + sg[2] + margin;
          if (dx * dx + dy * dy + dz * dz > lim * lim) continue;
        }
        const LA = mA ? segs[i] : [segs[i]], LB = mB ? segs[k] : [segs[k]];
        let best = null;
        for (let x = 0; x < LA.length; x++) for (let y = 0; y < LB.length; y++) {
          const [p1, q1, r1] = LA[x], [p2, q2, r2] = LB[y];
          const cp = closestSegSeg(p1, q1, p2, q2), d = Math.sqrt(cp.d2), sep = d - r1 - r2;
          if (sep <= margin && (!best || sep < best.sep)) best = { cp, d, sep, r2 };
        }
        if (!best) continue;
        const { cp, d, sep, r2 } = best;
        let nrm = d > 1e-6 ? vscale(vsub(cp.c1, cp.c2), 1 / d) : vnorm(vsub(A.pos, B.pos));
        const point = vadds(cp.c2, nrm, r2 + sep * 0.5);
        add(this.makeContact(A, B, point, nrm, sep, A.id * KB + B.id));
      }
    }
    for (const c of out) newCache.set(c.key, c);
    this.contactCache = newCache;
    this.contacts = out;
  }
  makeContact(a, b, point, n, sep, key, extra) {
    const mu = Math.sqrt(a.friction * b.friction);
    return { a, b, point, n, sep, key, mu, extra };
  }
  prepContact(c, h) {
    const { a, b, n } = c;
    c.rA = vsub(c.point, a.pos);
    c.rB = b.isGround ? v3() : vsub(c.point, b.pos);
    const tmp = Math.abs(n.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
    c.t1 = vnorm(vcross(n, tmp)); c.t2 = vcross(n, c.t1);
    const effMass = (dir) => {
      const raXd = vcross(c.rA, dir), rbXd = vcross(c.rB, dir);
      const k = a.invMass + b.invMass + vdot(raXd, mMulV(a.invIw, raXd)) + vdot(rbXd, mMulV(b.invIw, rbXd));
      return k > 0 ? 1 / k : 0;
    };
    c.mn = effMass(n); c.mt1 = effMass(c.t1); c.mt2 = effMass(c.t2);
    const vrel = vsub(a.pointVel(c.rA), b.pointVel(c.rB));
    c.vn0 = vdot(vrel, n);      // approach speed before solving (negative = closing)
    // (v0.12b a body with contactF, a beast's animated head, horn and body, pushes with at most that force: an
    // infinitely heavy animated part pinning a man's trunk spun it up and blew the solver up)
    c.cap = Math.min(a.contactF ?? Infinity, b.contactF ?? Infinity) * h; if (c.ln > c.cap) c.ln = c.cap;
    c.vt0 = vlen(vsub(vrel, vscale(n, c.vn0)));
    // speculative: allow closing the gap exactly; if penetrating, push out gently
    const slop = 0.004;
    c.bias = c.sep > 0 ? -c.sep / h : Math.min(0.25 * (-c.sep - slop) / h, 2.0) * (c.sep < -slop ? 1 : 0);
    // warm start
    const J = vadd(vscale(n, c.ln), vadd(vscale(c.t1, c.lt1), vscale(c.t2, c.lt2)));
    a.applyImpulse(J, c.rA); b.applyImpulse(vscale(J, -1), c.rB);
  }
  solveContact(c) {
    // v0.16 scalar form of the v0.15 solve (same arithmetic, no temporaries)
    const a = c.a, b = c.b, n = c.n, rA = c.rA, rB = c.rB, g = b.isGround;
    let vx, vy, vz;
    const rel = () => {
      const av = a.vel, aw = a.angVel;
      const pax = av.x + (aw.y * rA.z - aw.z * rA.y), pay = av.y + (aw.z * rA.x - aw.x * rA.z), paz = av.z + (aw.x * rA.y - aw.y * rA.x);
      if (g) { vx = pax - 0; vy = pay - 0; vz = paz - 0; return; }
      const bv = b.vel, bw = b.angVel;
      vx = pax - (bv.x + (bw.y * rB.z - bw.z * rB.y)); vy = pay - (bv.y + (bw.z * rB.x - bw.x * rB.z)); vz = paz - (bv.z + (bw.x * rB.y - bw.y * rB.x));
    };
    rel();
    // friction first
    const maxF = c.mu * c.ln;
    for (let q = 0; q < 2; q++) {
      const t = q ? c.t2 : c.t1;
      const vt = vx * t.x + vy * t.y + vz * t.z;
      let d = -vt * (q ? c.mt2 : c.mt1);
      const old = q ? c.lt2 : c.lt1, nw = clamp(old + d, -maxF, maxF);
      if (q) c.lt2 = nw; else c.lt1 = nw;
      d = nw - old;
      if (d !== 0) { const jx = t.x * d, jy = t.y * d, jz = t.z * d; imp(a, jx, jy, jz, rA); imp(b, jx * -1, jy * -1, jz * -1, rB); rel(); }
    }
    const vn = vx * n.x + vy * n.y + vz * n.z;
    let d = (c.bias - vn) * c.mn;
    const old = c.ln; c.ln = Math.min(c.cap ?? Infinity, Math.max(0, old + d)); d = c.ln - old;
    if (d !== 0) { const jx = n.x * d, jy = n.y * d, jz = n.z * d; imp(a, jx, jy, jz, rA); imp(b, jx * -1, jy * -1, jz * -1, rB); }
  }

  // ---------------------------------------------------------------- joints
  prepJoint(j, h) {
    const { a, b } = j;
    j.rA = mMulV(a.R, j.la); j.rB = mMulV(b.R, j.lb);
    const pA = vadd(a.pos, j.rA), pB = vadd(b.pos, j.rB);
    j.C = vsub(pB, pA);
    j.err = vlen(j.C);
    const sA = mSkew(j.rA), sB = mSkew(j.rB);
    const m = a.invMass + b.invMass;
    let K = [m, 0, 0, 0, m, 0, 0, 0, m];
    K = mSubM(K, mMul(mMul(sA, a.invIw), sA)); // (K + -x is K - x exactly)
    K = mSubM(K, mMul(mMul(sB, b.invIw), sB));
    j.Kinv = mInv(K) || IDENT_M;
    j.Kang = mInv(mAdd(a.invIw, b.invIw)) || ZERO_M;
    // relative rotation vector in parent frame (for limits)
    const rel = j.relRot();
    j.rv = qtoRotVec(rel);
    // parent frame axes in world (rest-relative frame = parent's frame * qRest)
    const pq = qmul(a.q, j.qRest);
    j.axes = [qrot(pq, v3(1, 0, 0)), qrot(pq, v3(0, 1, 0)), qrot(pq, v3(0, 0, 1))];
    // limit rows
    j.limRows = [];
    if (j.limits) {
      ['x', 'y', 'z'].forEach((k, i) => {
        const lim = j.limits[k]; if (!lim) return;
        const val = j.rv[k];
        const e = j.axes[i];
        const keff = vdot(e, mMulV(a.invIw, e)) + vdot(e, mMulV(b.invIw, e));
        if (keff <= 0) return;
        if (val > lim[1]) j.limRows.push({ k, i, e, m: 1 / keff, bias: -Math.min(0.3 * (val - lim[1]) / h, 6), sign: -1 });
        else if (val < lim[0]) j.limRows.push({ k, i, e, m: 1 / keff, bias: Math.min(0.3 * (lim[0] - val) / h, 6), sign: 1 });
        else j.limitLambda[i] = 0;
      });
    }
    // motor target -> desired relative angular velocity (world)
    const tq = j.maxTorque * j.strengthScale;
    // the pose motor gets whatever strength the direct torque isn't already using
    j.motorMax = Math.max(Math.max(tq * (j.motorScale ?? 1) - (j.tauApplied || 0), 0), j.passiveTorque) * h;
    let eWorld = v3();
    if (j.targetWorld) {
      eWorld = qtoRotVec(qmul(j.targetWorld, qconj(b.q)));
    } else if (j.target && tq > 0) {
      const qBdes = qmul(qmul(a.q, j.qRest), j.target);
      eWorld = qtoRotVec(qmul(qBdes, qconj(b.q)));
    }
    j.wDes = tq > 0 ? vscale(eWorld, j.kp) : v3();
    // v0.6: feed-forward velocity of the animation target (world, child relative to parent)
    if (j.wFF && tq > 0) j.wDes = vadd(j.wDes, j.wFF);
    // warm start
    if (j.maxForce) { j.saturated = false; const L = vlen(j.lambda), cap = j.maxForce * h; if (L > cap) j.lambda = vscale(j.lambda, cap / L); }
    a.applyImpulse(vscale(j.lambda, -1), j.rA); b.applyImpulse(j.lambda, j.rB);
    j.motorLambda = vscale(j.motorLambda, 0.7);
    a.applyAngImpulse(vscale(j.motorLambda, -1)); b.applyAngImpulse(j.motorLambda);
    j.motorAccum = vlen(j.motorLambda);
    j.h = h;
  }
  solveJoint(j, h, it) {
    // v0.8 (crowds): the same solve as before in scalar form (it was a third of a 5v5's CPU, mostly temporaries)
    const a = j.a, b = j.b, aw = a.angVel, bw = b.angVel;
    // muscle motor (block solve, impulse magnitude limited by strength)
    {
      const K = j.Kang, wd = j.wDes;
      const dx = wd.x - (bw.x - aw.x), dy = wd.y - (bw.y - aw.y), dz = wd.z - (bw.z - aw.z);
      const old = j.motorLambda, ox = old.x, oy = old.y, oz = old.z;
      let nx = old.x + (K[0] * dx + K[1] * dy + K[2] * dz), ny = old.y + (K[3] * dx + K[4] * dy + K[5] * dz), nz = old.z + (K[6] * dx + K[7] * dy + K[8] * dz);
      const L = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (L > j.motorMax) { const s = j.motorMax / L; nx *= s; ny *= s; nz *= s; }
      old.x = nx; old.y = ny; old.z = nz;
      angImp(a, ox - nx, oy - ny, oz - nz); angImp(b, nx - ox, ny - oy, nz - oz);
    }
    // limits
    for (const r of j.limRows) {
      const e = r.e, ba = b.angVel, aa = a.angVel;
      const w = (ba.x - aa.x) * e.x + (ba.y - aa.y) * e.y + (ba.z - aa.z) * e.z;
      let d = (r.bias - w) * r.m;
      const old = j.limitLambda[r.i];
      let nl = old + d;
      nl = r.sign > 0 ? Math.max(0, nl) : Math.min(0, nl);
      d = nl - old; j.limitLambda[r.i] = nl;
      angImp(a, -e.x * d, -e.y * d, -e.z * d); angImp(b, e.x * d, e.y * d, e.z * d);
    }
    // point constraint (block)
    {
      const rA = j.rA, rB = j.rB, av = a.vel, bv = b.vel, aa = a.angVel, ba = b.angVel, C = j.C, k = 0.25 / h, M = j.Kinv;
      // vrel = (vB + wB x rB) - (vA + wA x rA), plus the position bias
      const vx = bv.x + (ba.y * rB.z - ba.z * rB.y) - (av.x + (aa.y * rA.z - aa.z * rA.y)) + C.x * k;
      const vy = bv.y + (ba.z * rB.x - ba.x * rB.z) - (av.y + (aa.z * rA.x - aa.x * rA.z)) + C.y * k;
      const vz = bv.z + (ba.x * rB.y - ba.y * rB.x) - (av.z + (aa.x * rA.y - aa.y * rA.x)) + C.z * k;
      let lx = -(M[0] * vx + M[1] * vy + M[2] * vz), ly = -(M[3] * vx + M[4] * vy + M[5] * vz), lz = -(M[6] * vx + M[7] * vy + M[8] * vz);
      const jl = j.lambda;
      if (j.maxForce) {
        // a grip, not a weld: the hand holds at most maxForce (N); past that it slips
        const nx = jl.x + lx, ny = jl.y + ly, nz = jl.z + lz, L = Math.sqrt(nx * nx + ny * ny + nz * nz), cap = j.maxForce * h;
        if (L > cap) { const s = cap / L; lx = nx * s - jl.x; ly = ny * s - jl.y; lz = nz * s - jl.z; j.saturated = true; }
      }
      jl.x += lx; jl.y += ly; jl.z += lz;
      imp(a, -lx, -ly, -lz, rA); imp(b, lx, ly, lz, rB);
    }
    if (it === this.iterations - 1) j.lastMotorTorque = vlen(j.motorLambda) / h + (j.tauApplied || 0);
  }
}
