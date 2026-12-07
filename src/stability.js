// Core stability: a bounded "balance sense" that helps keep the trunk upright (Nick's call, Dec 6:
// the muscle-only humanoid fell over from its own swings; physics melee games such as Exanima use a
// hidden balance force that breaks down under hits). The muscles still do all the moving. This adds
// only a limited righting torque on the pelvis and chest: it tilts the trunk back toward upright, never
// pushes the body around and never turns it.
//
// What wears it down:
//  - fatigue (the same stamina-driven fatigueScale the muscles use)
//  - wounds to the legs, hips, belly and head (worse wounds, less stability)
//  - being hit: each blow staggers it in proportion to its energy; it recovers over about a second
//  - leaning too far: past `lost` radians it fades, so a real fall still happens
// Everything is tunable through Stability.K, and every stagger strong enough to matter is logged.
import { v3, vadd, vscale, vcross, vdot, vlen, qrot, qmul, qconj, qtoRotVec, clamp } from './math.js';
import { partSeverity, SEVERITY } from './anatomy.js';

export const Stability = {
  K: {
    on: true,
    torque: 220,      // N·m at full stability for a 78 kg body (split between pelvis and chest)
    kp: 900,          // N·m per radian of trunk tilt
    kd: 90,           // N·m per rad/s of tilting
    deadband: 0.1,    // rad: small leans are left to the muscles
    lost: 0.55,       // rad: beyond this lean the assist fades ...
    gone: 0.95,       // ... and is gone here (the fighter is falling)
    staggerPerJ: 1 / 70, // stagger added per joule of a blow received
    recover: 1.0,     // stagger recovered per second
    getUp: 0.8,       // share of the assist available while getting up (times the stage's own share)
    deepOnly: true,   // v0.5h: only damage below the fat counts (skin/fat bruises from falls don't)
    followLean: true, // hold the trunk at the lean the controller wants (not bolt upright)
  },
};

const WOUND_PARTS = { thighL: 0.12, thighR: 0.12, shinL: 0.1, shinR: 0.1, footL: 0.06, footR: 0.06, pelvis: 0.12, abdomen: 0.08, head: 0.15 };

// how much stability a fighter has right now (0..1), before the lean fade
export function stabilityLevel(f) {
  let s = f.fatigueScale ?? 1;
  // v0.5h: skin and fat bruises (most fall wounds) don't take balance away; deeper damage does
  if (f.health) for (const [k, w] of Object.entries(WOUND_PARTS)) { const p = f.health.parts[k]; if (p) s *= 1 - w * (Stability.K.deepOnly ? deepSeverity(p) : partSeverity(p)); }
  s *= 1 - clamp(f.stagger ?? 0, 0, 1);
  if (f.injury) { s *= f.injury.global ?? 1; if (f.injury.daze > 0) s *= 0.3; } // pain, blood loss, a dazing blow to the head
  if (f.out) s = 0;
  return clamp(s, 0, 1);
}

function deepSeverity(p) {
  if (p.severed) return 4;
  let s = 0;
  for (const l of p.layers) if (!l.armor && !(l.state === 'bruised' && (l.mat === 'skin' || l.mat === 'fat'))) s = Math.max(s, SEVERITY[l.state] ?? 0);
  return s;
}

// a blow landed on f with this energy (J)
export function staggerHit(f, energy, log) {
  const before = f.stagger ?? 0;
  f.stagger = clamp(before + energy * Stability.K.staggerPerJ, 0, 1);
  if (log && !f.down && f.stagger > 0.5 && before <= 0.5) log({ type: 'stagger', who: f.name, text: `${f.name} is knocked off balance.`, cls: 'warn' });
}

// called every physics step, before the world steps
export function applyStability(f, dt) {
  const K = Stability.K;
  f.stagger = Math.max(0, (f.stagger ?? 0) - K.recover * dt);
  if (!K.on || f.out) { f.stability = 0; return; }
  // while down, the get-up says what the trunk should do (flat on all fours, upright in the kneel,
  // turning over in a roll) and how much of the assist it may use
  const ga = f.down ? f.ctrl.getUp && f.ctrl.getUp.assist : null;
  if (f.down && !ga) { f.stability = 0; return; }
  const share = ga ? ga.share * K.getUp : 1;
  const level = stabilityLevel(f) * share;
  f.stability = level;
  if (level <= 0) return;
  const mScale = (f.stats.mass ?? 78) / 78;
  if (ga) {
    for (const [name, w] of [['pelvis', 0.5], ['chest', 0.5]]) {
      const b = f.body.parts[name];
      const qT = name === 'chest' && ga.qc ? ga.qc : ga.q; // the stage may aim the chest apart from the pelvis
      let e = qtoRotVec(qmul(qT, qconj(b.q)));
      e = v3(e.x, 0, e.z); // no help turning about the vertical
      const mag = vlen(e), err = Math.max(0, mag - K.deadband);
      const axis = mag > 1e-6 ? vscale(e, 1 / mag) : v3();
      const w0 = b.angVel;
      let tau = vadd(vscale(axis, K.kp * err), vscale(v3(w0.x, 0, w0.z), -K.kd));
      const cap = K.torque * w * mScale * level, L = vlen(tau);
      if (L > cap) tau = vscale(tau, cap / L);
      b.torque = vadd(b.torque, tau);
    }
    return;
  }
  for (const [name, w] of [['pelvis', 0.5], ['chest', 0.5]]) {
    const b = f.body.parts[name];
    const up = qrot(b.q, v3(0, 1, 0));
    const tilt = Math.acos(clamp(up.y, -1, 1));
    // the lean the fighter means to have (stance lean, leaning into a step), else vertical
    const want = !f.down && f.ctrl.pelvisQDes && K.followLean ? qrot(f.ctrl.pelvisQDes, v3(0, 1, 0)) : v3(0, 1, 0);
    const off = Math.acos(clamp(vdot(up, want), -1, 1));
    // fade between `lost` and `gone`: a body already falling is not held up
    const fade = f.down ? 1 : clamp((K.gone - tilt) / (K.gone - K.lost), 0, 1);
    if (fade <= 0) continue;
    // rotation that brings `up` back to vertical (horizontal axis only: no help turning)
    let axis = vcross(up, want);
    const s = vlen(axis);
    const err = Math.max(0, off - K.deadband);
    axis = s > 1e-6 ? vscale(axis, 1 / s) : v3();
    const w0 = b.angVel, wH = v3(w0.x, 0, w0.z);
    let tau = vadd(vscale(axis, K.kp * err), vscale(wH, -K.kd));
    tau = v3(tau.x, 0, tau.z);
    const cap = K.torque * w * mScale * level * fade, L = vlen(tau);
    if (L > cap) tau = vscale(tau, cap / L);
    b.torque = vadd(b.torque, tau);
  }
}
// headless tools: STAB='{"torque":150}' node tools/... overrides the tuning
if (typeof process !== 'undefined' && process.env && process.env.STAB) Object.assign(Stability.K, JSON.parse(process.env.STAB));
