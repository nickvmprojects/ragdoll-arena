// Minimal 3D math: vectors {x,y,z}, quaternions {x,y,z,w}, 3x3 matrices as flat arrays [9] (row-major).
// Y is up. A fighter at rest faces +Z, its left is +X.

export const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
export const vcopy = (a) => ({ x: a.x, y: a.y, z: a.z });
export const vset = (o, a) => { o.x = a.x; o.y = a.y; o.z = a.z; return o; };
export const vadd = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const vsub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const vscale = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const vadds = (a, b, s) => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });
export const vdot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const vcross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
export const vlen = (a) => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
export const vlen2 = (a) => a.x * a.x + a.y * a.y + a.z * a.z;
export const vnorm = (a) => { const l = vlen(a); return l > 1e-12 ? vscale(a, 1 / l) : v3(0, 0, 0); };
export const vlerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
export const vdist = (a, b) => vlen(vsub(a, b));
export const vflat = (a) => ({ x: a.x, y: 0, z: a.z });

export const qident = () => ({ x: 0, y: 0, z: 0, w: 1 });
export const qcopy = (q) => ({ x: q.x, y: q.y, z: q.z, w: q.w });
export const qmul = (a, b) => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
export const qconj = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
export const qnorm = (q) => {
  const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
};
export const qaxis = (axis, ang) => {
  const a = vnorm(axis), s = Math.sin(ang / 2);
  return { x: a.x * s, y: a.y * s, z: a.z * s, w: Math.cos(ang / 2) };
};
// Rotation vector (axis * angle) -> quaternion
export const qfromRotVec = (r) => {
  const ang = vlen(r);
  if (ang < 1e-9) return qident();
  return qaxis(r, ang);
};
// Quaternion -> rotation vector (shortest path)
export const qtoRotVec = (q) => {
  let { x, y, z, w } = q;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.sqrt(x * x + y * y + z * z);
  if (s < 1e-9) return v3(2 * x, 2 * y, 2 * z);
  const ang = 2 * Math.atan2(s, w);
  return v3(x / s * ang, y / s * ang, z / s * ang);
};
export const qrot = (q, v) => {
  // v' = q v q*
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
};
export const qinvrot = (q, v) => qrot(qconj(q), v);
export const qslerp = (a, b, t) => {
  let cos = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  let bb = b;
  if (cos < 0) { cos = -cos; bb = { x: -b.x, y: -b.y, z: -b.z, w: -b.w }; }
  if (cos > 0.9995) {
    return qnorm({ x: a.x + (bb.x - a.x) * t, y: a.y + (bb.y - a.y) * t, z: a.z + (bb.z - a.z) * t, w: a.w + (bb.w - a.w) * t });
  }
  const th = Math.acos(cos), s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return { x: a.x * wa + bb.x * wb, y: a.y * wa + bb.y * wb, z: a.z * wa + bb.z * wb, w: a.w * wa + bb.w * wb };
};
// Rotation taking unit vector a onto unit vector b
export const qbetween = (a, b) => {
  const d = vdot(a, b);
  if (d < -0.999999) {
    let ax = vcross(v3(1, 0, 0), a);
    if (vlen(ax) < 1e-6) ax = vcross(v3(0, 1, 0), a);
    return qaxis(ax, Math.PI);
  }
  const c = vcross(a, b);
  return qnorm({ x: c.x, y: c.y, z: c.z, w: 1 + d });
};
// Quaternion from orthonormal basis (columns = local X, Y, Z axes in world)
export const qfromBasis = (X, Y, Z) => {
  const m00 = X.x, m01 = Y.x, m02 = Z.x, m10 = X.y, m11 = Y.y, m12 = Z.y, m20 = X.z, m21 = Y.z, m22 = Z.z;
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = { w: 0.25 * s, x: (m21 - m12) / s, y: (m02 - m20) / s, z: (m10 - m01) / s };
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = { w: (m21 - m12) / s, x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s };
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = { w: (m02 - m20) / s, x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s };
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = { w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s };
  }
  return qnorm(q);
};
export const qyaw = (yaw) => qaxis(v3(0, 1, 0), yaw);

// 3x3 matrices (row-major flat arrays)
export const mFromQuat = (q) => {
  const { x, y, z, w } = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
};
export const mMulV = (m, v) => ({
  x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
  y: m[3] * v.x + m[4] * v.y + m[5] * v.z,
  z: m[6] * v.x + m[7] * v.y + m[8] * v.z,
});
// R * diag(d) * R^T
export const mRDRt = (R, d) => [
    R[0] * d.x * R[0] + R[1] * d.y * R[1] + R[2] * d.z * R[2], R[0] * d.x * R[3] + R[1] * d.y * R[4] + R[2] * d.z * R[5], R[0] * d.x * R[6] + R[1] * d.y * R[7] + R[2] * d.z * R[8],
    R[3] * d.x * R[0] + R[4] * d.y * R[1] + R[5] * d.z * R[2], R[3] * d.x * R[3] + R[4] * d.y * R[4] + R[5] * d.z * R[5], R[3] * d.x * R[6] + R[4] * d.y * R[7] + R[5] * d.z * R[8],
    R[6] * d.x * R[0] + R[7] * d.y * R[1] + R[8] * d.z * R[2], R[6] * d.x * R[3] + R[7] * d.y * R[4] + R[8] * d.z * R[5], R[6] * d.x * R[6] + R[7] * d.y * R[7] + R[8] * d.z * R[8],
];
export const mAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3], a[4] + b[4], a[5] + b[5], a[6] + b[6], a[7] + b[7], a[8] + b[8]];
export const mInv = (m) => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-14) return null;
  const id = 1 / det;
  return [
    A * id, -(b * i - c * h) * id, (b * f - c * e) * id,
    B * id, (a * i - c * g) * id, -(a * f - c * d) * id,
    C * id, -(a * h - b * g) * id, (a * e - b * d) * id,
  ];
};
// Skew matrix [r]x
export const mSkew = (r) => [0, -r.z, r.y, r.z, 0, -r.x, -r.y, r.x, 0];
// (v0.16 unrolled into a packed literal, same arithmetic: new Array(9) made slow holey arrays)
export const mMul = (a, b) => [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
];

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const wrapAngle = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

// Seeded RNG (mulberry32) so every fight is reproducible from its seed.
export function makeRng(seed) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.range = (a, b) => a + (b - a) * rng();
  rng.pick = (arr) => arr[Math.floor(rng() * arr.length)];
  return rng;
}

// Closest points between segments p1-q1 and p2-q2. Returns {s, t, c1, c2, d2}.
export function closestSegSeg(p1, q1, p2, q2) {
  const d1 = vsub(q1, p1), d2 = vsub(q2, p2), r = vsub(p1, p2);
  const a = vdot(d1, d1), e = vdot(d2, d2), f = vdot(d2, r);
  let s, t;
  const EPS = 1e-10;
  if (a <= EPS && e <= EPS) { s = 0; t = 0; }
  else if (a <= EPS) { s = 0; t = clamp(f / e, 0, 1); }
  else {
    const c = vdot(d1, r);
    if (e <= EPS) { t = 0; s = clamp(-c / a, 0, 1); }
    else {
      const b = vdot(d1, d2), denom = a * e - b * b;
      s = denom > EPS ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); }
      else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  const c1 = vadds(p1, d1, s), c2 = vadds(p2, d2, t);
  return { s, t, c1, c2, d2: vlen2(vsub(c1, c2)) };
}

// v0.16 joint limits ({x:[lo,hi], y:.., z:..}) as their own class: a plain {x: [..]} literal shares V8's hidden class
// with every {x, y, z} vector, turns their number fields into boxed "any" fields, and then every vector write allocated
export class Lim3 { constructor(x, y, z) { this.x = x; this.y = y; this.z = z; } }
export const lim3 = (x, y, z) => new Lim3(x, y, z);
