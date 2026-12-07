// Human body builder: 16 rigid parts linked by muscle-driven joints.
// Rest pose: standing straight, arms hanging, facing +Z, left = +X. Units: metres, kg.
import { Body, Joint } from './physics.js';
import { v3, vadd, vscale, qrot, qyaw, qmul } from './math.js';

const X = v3(1, 0, 0), Y = v3(0, 1, 0), Z = v3(0, 0, 1);

// name, shape, centre (rest), mass fraction of body mass
// (masses for a 78 kg reference human)
export const PART_DEFS = [
  { name: 'pelvis', shape: { type: 'capsule', r: 0.10, hl: 0.08, axis: X }, c: [0, 0.97, 0], m: 11 },
  { name: 'abdomen', shape: { type: 'capsule', r: 0.11, hl: 0.06, axis: X }, c: [0, 1.12, 0], m: 10 },
  { name: 'chest', shape: { type: 'capsule', r: 0.12, hl: 0.08, axis: X }, c: [0, 1.31, 0], m: 16 },
  { name: 'head', shape: { type: 'capsule', r: 0.10, hl: 0.0, axis: Y }, c: [0, 1.60, 0], m: 5 },
  ...['L', 'R'].flatMap((s) => {
    const sx = s === 'L' ? 1 : -1;
    return [
      { name: `upperArm${s}`, shape: { type: 'capsule', r: 0.045, hl: 0.105, axis: Y }, c: [0.20 * sx, 1.285, 0], m: 2.2 },
      { name: `forearm${s}`, shape: { type: 'capsule', r: 0.04, hl: 0.10, axis: Y }, c: [0.20 * sx, 1.02, 0], m: 1.4 },
      { name: `hand${s}`, shape: { type: 'capsule', r: 0.04, hl: 0.015, axis: Y }, c: [0.20 * sx, 0.845, 0], m: 0.5 },
      { name: `thigh${s}`, shape: { type: 'capsule', r: 0.07, hl: 0.165, axis: Y }, c: [0.09 * sx, 0.715, 0], m: 9 },
      { name: `shin${s}`, shape: { type: 'capsule', r: 0.05, hl: 0.18, axis: Y }, c: [0.09 * sx, 0.2875, 0], m: 4 },
      { name: `foot${s}`, shape: { type: 'box', he: v3(0.045, 0.035, 0.12) }, c: [0.09 * sx, 0.035, 0.05], m: 1.2 },
    ];
  }),
];

// Joint anchors (rest, world), limits on rotation vector in parent frame (radians), muscle strength (N*m)
export const JOINT_DEFS = [
  { name: 'lowerBack', a: 'pelvis', b: 'abdomen', p: [0, 1.05, 0], lim: { x: [-0.5, 0.4], y: [-0.5, 0.5], z: [-0.4, 0.4] }, tq: 380 },
  { name: 'upperBack', a: 'abdomen', b: 'chest', p: [0, 1.20, 0], lim: { x: [-0.4, 0.3], y: [-0.4, 0.4], z: [-0.3, 0.3] }, tq: 380 },
  { name: 'neck', a: 'chest', b: 'head', p: [0, 1.47, 0], lim: { x: [-0.8, 0.6], y: [-1.2, 1.2], z: [-0.5, 0.5] }, tq: 70 },
  ...['L', 'R'].flatMap((s) => {
    const sx = s === 'L' ? 1 : -1;
    const abd = s === 'L' ? [-0.3, 2.8] : [-2.8, 0.3];
    const hipAbd = s === 'L' ? [-0.4, 1.0] : [-1.0, 0.4];
    return [
      { name: `shoulder${s}`, a: 'chest', b: `upperArm${s}`, p: [0.20 * sx, 1.42, 0], lim: { x: [-3.0, 1.0], y: [-1.5, 1.5], z: abd }, tq: 160 },
      { name: `elbow${s}`, a: `upperArm${s}`, b: `forearm${s}`, p: [0.20 * sx, 1.15, 0], lim: { x: [-2.6, 0.0], y: [-1.3, 1.3], z: [-0.05, 0.05] }, tq: 110 },
      { name: `wrist${s}`, a: `forearm${s}`, b: `hand${s}`, p: [0.20 * sx, 0.89, 0], lim: { x: [-1.2, 1.2], y: [-0.3, 0.3], z: [-0.6, 0.6] }, tq: 45 },
      { name: `hip${s}`, a: 'pelvis', b: `thigh${s}`, p: [0.09 * sx, 0.93, 0], lim: { x: [-2.2, 0.5], y: [-0.7, 0.7], z: hipAbd }, tq: 320 },
      { name: `knee${s}`, a: `thigh${s}`, b: `shin${s}`, p: [0.09 * sx, 0.50, 0], lim: { x: [0.0, 2.6], y: [-0.05, 0.05], z: [-0.05, 0.05] }, tq: 320 },
      { name: `ankle${s}`, a: `shin${s}`, b: `foot${s}`, p: [0.09 * sx, 0.075, 0], lim: { x: [-0.7, 0.9], y: [-0.3, 0.3], z: [-0.4, 0.4] }, tq: 220 },
    ];
  }),
];

export const LEG = { hipY: -0.04, hipX: 0.09, thigh: 0.43, shin: 0.425, ankleUp: 0.04, ankleBack: -0.05, footHalfH: 0.035 };

// Build a fighter's body in the world.
// stats: { mass (kg), height scale, strength (1 = average man) }
export function buildBody(world, { group, pos, yaw, stats }) {
  const hs = stats.height ?? 1;
  const ms = (stats.mass ?? 78) / 78;
  const rot = qyaw(yaw);
  const toWorld = (c) => vadd(pos, qrot(rot, v3(c[0] * hs, c[1] * hs, c[2] * hs)));
  const parts = {};
  for (const d of PART_DEFS) {
    const sh = JSON.parse(JSON.stringify(d.shape));
    if (sh.r) sh.r *= hs * Math.sqrt(ms / hs); // thicker if heavier for their height
    if (sh.hl) sh.hl *= hs;
    if (sh.he) sh.he = vscale(sh.he, hs);
    const b = new Body({
      name: d.name, shape: sh, mass: d.m * ms, pos: toWorld(d.c), q: rot, group,
      friction: d.name.startsWith('foot') ? 1.0 : d.name.startsWith('hand') ? 0.9 : 0.6, // palms grip like soles
    });
    b.userData.part = d.name;
    parts[d.name] = world.addBody(b);
  }
  const joints = {};
  for (const d of JOINT_DEFS) {
    const j = new Joint(parts[d.a], parts[d.b], toWorld(d.p), { name: d.name, limits: d.lim, maxTorque: d.tq * (stats.strength ?? 1), kp: 22 });
    joints[d.name] = world.addJoint(j);
  }
  return { parts, joints, hs };
}
