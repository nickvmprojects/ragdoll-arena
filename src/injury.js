// Injury effects (v0.5): wounds change what the body can do.
//
//  - Local: a wounded part weakens the muscles that work through it. A joint's strength is scaled by
//    every part whose muscles move it (a cut thigh weakens the hip and knee; a broken shin leaves the
//    ankle almost limp). Severed parts do nothing.
//  - Pain and shock: the total of all wounds weakens everything a little (adrenaline keeps a
//    fighter going, so this is capped).
//  - Bleeding: cuts and torn organs bleed. Small cuts clot; torn organs and deep cuts keep bleeding.
//    Blood loss weakens the whole body, then makes the fighter pass out, then kills.
//  - Head: a bruised brain dazes (balance gone for a moment, no attacks), a fractured skull with a
//    bruised brain knocks out, a torn brain kills.
// Everything is read by the motor code through joint.injuryScale (local × global) and f.out.
// The numbers are estimates for Nick to tune (Injury.K).
import { clamp } from './math.js';

export const Injury = {
  K: {
    on: true,
    // muscle strength left in a part, by the worst state of its muscle / bone
    muscle: { ok: 1, bruised: 0.85, torn: 0.55, cut: 0.3 },
    // v0.7e: hands and forearms are mostly tendon: a cut into them cripples the grip and wrist more
    muscleHand: { torn: 0.35, cut: 0.1 },
    bone: { ok: 1, bruised: 0.9, broken: 0.12 },
    ribs: 0.7,          // broken ribs: it hurts to twist and breathe, but the arms still work
    painPer: 0.025,     // global strength lost per point of pain ...
    painCap: 0.3,       // ... at most
    // bleeding, fraction of blood volume per second, by layer and state
    // v0.7e: deep cuts bleed faster (a cut through a thigh muscle: weak in ~15 s, out in ~40 s)
    bleed: { skin: { cut: 0.0006, torn: 0.0002 }, fat: { cut: 0.0006 }, muscle: { cut: 0.005, torn: 0.0018 } },
    organBleed: { heart: 0.06, 'left lung': 0.012, 'right lung': 0.012, liver: 0.012, guts: 0.004, stomach: 0.004, brain: 0.01, 'great heart': 0.15, 'great lungs': 0.035, 'heart tube': 0.04, 'book lungs': 0.012 }, // (v0.12b creature organs: per beast, scaled by its blood)
    severedBleed: 0.02,
    bigLimb: 2.0,       // thighs and upper arms bleed this much more (big vessels)
    clot: 1 / 90,       // small wounds' bleeding fades over ~1.5 minutes (organs don't clot)
    weakBlood: 0.85,    // below this blood fraction the body weakens ...
    faintBlood: 0.62,   // ... below this the fighter passes out ...
    deadBlood: 0.5,     // ... and below this dies
    daze: 3.0,          // s dazed after a bruised brain
  },
};

// which joints each part's muscles drive, and how much of the joint's strength they supply
export const DRIVES = {
  thighL: { hipL: 0.8, kneeL: 1 }, thighR: { hipR: 0.8, kneeR: 1 },
  shinL: { kneeL: 0.3, ankleL: 1 }, shinR: { kneeR: 0.3, ankleR: 1 },
  footL: { ankleL: 0.4 }, footR: { ankleR: 0.4 },
  upperArmL: { shoulderL: 0.6, elbowL: 1 }, upperArmR: { shoulderR: 0.6, elbowR: 1 },
  forearmL: { elbowL: 0.3, wristL: 1 }, forearmR: { elbowR: 0.3, wristR: 1 },
  handL: { wristL: 0.4, gripL: 1 }, handR: { wristR: 0.4, grip: 1 },
  pelvis: { hipL: 0.5, hipR: 0.5, lowerBack: 0.5 },
  abdomen: { lowerBack: 1, upperBack: 0.4 },
  chest: { upperBack: 0.8, shoulderL: 0.4, shoulderR: 0.4, neck: 0.3 },
  head: { neck: 0.5 },
};
const PAIN = { ok: 0, dented: 0, bruised: 0.3, torn: 1, cut: 1.3, broken: 2.5, ruptured: 3 };

// strength left in a part's muscles (0..1)
function partFactor(key, p) {
  const K = Injury.K;
  if (p.severed) return 0;
  let f = 1;
  for (const l of p.layers) {
    if (l.armor) continue;
    if (l.mat === 'muscle') f = Math.min(f, (/^(hand|forearm)/.test(key) && K.muscleHand[l.state]) || (K.muscle[l.state] ?? 1));
    else if (l.mat === 'bone') f = Math.min(f, l.name === 'ribs' && l.state === 'broken' ? K.ribs : (K.bone[l.state] ?? 1));
  }
  return f;
}

// recompute the lasting effects of a fighter's wounds (call when a wound lands)
export function refreshInjury(f) {
  const K = Injury.K, inj = f.injury || (f.injury = { blood: 1, bleeds: [], daze: 0, joint: {}, pain: 0 });
  const joint = {};
  let pain = 0;
  for (const [key, p] of Object.entries(f.health.parts)) {
    const pf0 = partFactor(key, p), pf = pf0 === 0 ? 0 : 1 - (1 - pf0) / (f.woundK ?? 1); // (v0.11 a giant's muscle is a bigger mass: one tear weakens it less)
    for (const [jn, w] of Object.entries(DRIVES[key] || {})) joint[jn] = (joint[jn] ?? 1) * (1 - w * (1 - pf));
    for (const l of p.layers) if (!l.armor) pain += PAIN[l.state] ?? 0;
    if (p.severed) pain += 4;
  }
  inj.joint = joint; inj.pain = pain;
  inj.painScale = 1 - Math.min(K.painCap, pain * K.painPer / (f.woundK ?? 1));
  // bleeding sources: one per bleeding layer (kept, so clotting has a memory)
  const seen = new Set(inj.bleeds.map((b) => b.id));
  for (const [key, p] of Object.entries(f.health.parts)) {
    const big = /thigh|upperArm/.test(key) ? K.bigLimb : 1;
    if (p.severed && !seen.has(key + ':severed')) inj.bleeds.push({ id: key + ':severed', rate: K.severedBleed * (p.bleedK ?? 1), clots: (p.bleedK ?? 1) < 1 }); // (v0.12 an arachnid's leg stump seals)
    for (const l of p.layers) {
      if (l.armor) continue;
      const id = `${key}:${l.name}:${l.state}`;
      if (seen.has(id)) continue;
      let rate = 0, clots = true;
      if (l.organ && l.state === 'ruptured') { rate = K.organBleed[l.name] ?? 0.005; clots = false; }
      else if (K.bleed[l.mat]) rate = (K.bleed[l.mat][l.state] ?? 0) * big * (p.bleedK ?? 1);
      if (rate > 0) inj.bleeds.push({ id, rate, clots });
    }
  }
  // the head
  const head = f.health.parts.head;
  if (head) {
    const brain = head.layers.find((l) => l.organ), skull = head.layers.find((l) => l.mat === 'bone');
    if (brain && brain.state === 'bruised' && !inj.dazed) { inj.dazed = true; inj.daze = K.daze; }
    if (brain && (brain.state === 'ruptured' || (brain.state === 'bruised' && skull && skull.state === 'broken'))) inj.knockout = true;
  }
}

// every physics step: bleeding, consciousness, and the joint strength the motor code uses
export function updateInjury(f, dt, log) {
  const K = Injury.K;
  if (!K.on || !f.health) return;
  const inj = f.injury || (refreshInjury(f), f.injury);
  let rate = 0;
  for (const b of inj.bleeds) { rate += b.rate; if (b.clots) b.rate *= 1 - K.clot * dt; }
  inj.bleedRate = rate;
  inj.blood = Math.max(0, inj.blood - rate * dt / (f.bloodK ?? 1)); // (v0.11 a bigger body holds more blood)
  inj.daze = Math.max(0, inj.daze - dt);
  const bloodScale = clamp(0.5 + 0.5 * (inj.blood - K.faintBlood) / (K.weakBlood - K.faintBlood), 0.5, 1);
  // v0.12 venom (a scorpion's sting): weakness growing with the dose, paralysis past 1; it wears off slowly
  if (f.venom) { f.venom = Math.max(0, f.venom - dt * 0.012); if (f.venom > 1 && !f.out) { f.out = true; f.paralysed = true; log && log({ type: 'injury', who: f.name, text: `${f.name} is paralysed by the venom!`, cls: 'bad' }); } }
  inj.global = (inj.painScale ?? 1) * bloodScale * (f.venom ? 1 - 0.45 * Math.min(1, f.venom) : 1);
  const say = (text, cls = 'bad') => log && log({ type: 'injury', who: f.name, text, cls });
  if (!f.out && (inj.blood < K.faintBlood || inj.knockout)) {
    f.out = true;
    say(inj.knockout ? `${f.name} is knocked unconscious!` : `${f.name} passes out from loss of blood.`);
  }
  if (!f.dead && (inj.blood < K.deadBlood || (f.health.parts.head && f.health.parts.head.layers.some((l) => l.organ && l.state === 'ruptured')))) {
    f.dead = true; f.out = true;
    say(inj.blood < K.deadBlood ? `${f.name} has bled to death.` : `${f.name} has been struck down.`);
  }
  if (inj.daze > 0 && !inj.dazeLogged) { inj.dazeLogged = true; say(`${f.name} is stunned!`, 'warn'); }
  if (inj.daze <= 0) inj.dazeLogged = false;
  // joint strength: local damage × pain and blood loss; unconscious muscles go slack
  const g = f.out ? 0.04 : inj.global;
  for (const [jn, j] of Object.entries(f.body.joints)) j.injuryScale = (inj.joint[jn] ?? 1) * g;
  if (f.weapon && f.weapon.grip) f.weapon.grip.strengthScale = (inj.joint[f.weapon.hand === 'L' ? 'gripL' : 'grip'] ?? 1) * g * (f.fatigueScale ?? 1);
}

// can this fighter's legs carry him up? (read by the get-up)
export function legsCanStand(f) {
  const j = f.injury && f.injury.joint;
  if (!j) return true;
  const leg = (s) => Math.min(j[`hip${s}`] ?? 1, j[`knee${s}`] ?? 1, j[`ankle${s}`] ?? 1);
  // one good leg and a weak one can still get up; two crippled legs can't
  return Math.max(leg('L'), leg('R')) > 0.5 && Math.min(leg('L'), leg('R')) > 0.2 && (f.injury.global ?? 1) > 0.5;
}
