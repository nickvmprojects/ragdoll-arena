// v0.12 creatures (Nick, Dec 11: "centaurs, scorpion humans (torso up human, below the torso a giant scorpion body),
// spider humans ..."). A creature is a man's upper body (pelvis up: the same muscles, moves and brain) on an animal
// body. The animal body (barrel or carapace, legs, tail) is a Mount: kinematic capsules in the fighter's own group,
// placed every step by procedural stepping (feet planted on the ground, a leg steps when its foot falls too far
// behind, legs in alternating gait groups) and two-bone IK. Hits on it are real hits (it has skin, fat, muscle,
// bone or chitin: anatomy.js layers) and its leg wounds slow and finally fell the creature (injury DRIVES).
// The man's legs are taken out of the world (kept, hidden, as aim points that follow the creature's legs).
// On a fall the mount goes limp (dynamic bodies joined by soft joints); getting up is an animated rise.
// Data-driven: CREATURES gives the shape (metres for a 1.75 m man, relative to the man's pelvis, x left, y up,
// z forward), the legs (hip, segment lengths, radii, knee bend, home foot spot, gait group) and the gait.
import { Body, Joint } from '../physics.js';
import { MATERIALS } from '../anatomy.js';
import { DRIVES } from '../injury.js';
import { PART_NAMES } from '../combat.js';
import { twoBone } from './rig.js';
import { terrainSteer } from './terrain.js';
import { v3, vadd, vsub, vscale, vdot, vcross, vlen, vnorm, vflat, vlerp, qmul, qconj, qrot, qaxis, qyaw, qtoRotVec, qslerp, qfromBasis, clamp, wrapAngle } from '../math.js';

const X = v3(1, 0, 0), Y = v3(0, 1, 0), Z = v3(0, 0, 1);
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const clampLen = (v, m) => { const L = vlen(v); return L > m ? vscale(v, m / L) : v; };
const orth = (v, axis, fb) => { const r = vsub(v, vscale(axis, vdot(v, axis))); return vlen(r) > 1e-4 ? vnorm(r) : fb; };
const basisYZ = (Yw, Zw) => qfromBasis(vcross(Yw, Zw), Yw, Zw);
const arr = (a) => v3(a[0], a[1], a[2]);
const mir = (l, a) => (l.s === 'R' ? [-a[0], a[1], a[2]] : a); // (legs are given for the left side)

// natural armour: an arachnid's shell (an outer layer the edge has to get through first, like a leather coat
// stiffened with horn)
MATERIALS.chitin = { name: 'chitin', cut: 110, pierce: 0.75, absorb: 0.12, spread: 2.2, armor: true };

// tissue (cm), as anatomy.js TISSUE; shell: chitin thickness (cm) worn as an outer layer
const T = {
  horseBarrel: { skin: 0.8, fat: 4.0, muscle: 8.0, bone: { name: 'ribs', t: 2.4, breakJ: 260 }, organs: ['guts', 'great lungs', 'liver'] },
  horseUpper: { skin: 0.7, fat: 0.8, muscle: 8.0, bone: { name: 'bone', t: 4.0, breakJ: 300 }, limb: true },
  horseLower: { skin: 0.6, fat: 0.2, muscle: 1.0, bone: { name: 'cannon bone', t: 3.0, breakJ: 200 }, limb: true },
  horseTail: { skin: 0.3, fat: 0.3, muscle: 1.0, bone: { name: 'tail bones', t: 1.0, breakJ: 40 }, limb: true },
  scorpBody: { shell: 0.7, skin: 0.2, fat: 1.0, muscle: 3.0, organs: ['guts', 'book lungs', 'heart tube'] },
  scorpLeg: { shell: 0.45, skin: 0.1, fat: 0.1, muscle: 1.6, bone: { name: 'inner shell', t: 0.4, breakJ: 45 }, limb: true, bleedK: 0.25 },
  scorpTail: { shell: 0.55, skin: 0.1, fat: 0.2, muscle: 2.0, bone: { name: 'inner shell', t: 0.5, breakJ: 60 }, limb: true, bleedK: 0.3 },
  spiderBody: { shell: 0.45, skin: 0.2, fat: 1.5, muscle: 2.5, organs: ['guts', 'book lungs', 'heart tube'] },
  spiderAbdomen: { shell: 0.25, skin: 0.3, fat: 3.0, muscle: 1.5, organs: ['silk glands', 'guts', 'heart tube'] },
  // a rhinoceros: a hide 2-5 cm thick (it turns many cuts), heavy bone; the horn is keratin on a bony boss
  rhinoBody: { skin: 2.5, fat: 3.0, muscle: 9.0, bone: { name: 'ribs', t: 3.0, breakJ: 420 }, organs: ['guts', 'great lungs', 'liver', 'great heart'] },
  rhinoHead: { skin: 2.5, fat: 1.0, muscle: 6.0, bone: { name: 'skull', t: 5.5, breakJ: 800 }, organs: ['brain'], organR: 0.08 },
  rhinoHorn: { skin: 0.1, fat: 0.05, muscle: 0.05, bone: { name: 'horn', t: 6, breakJ: 600 }, limb: true, bleedK: 0.1 },
  rhinoUpper: { skin: 2.0, fat: 1.0, muscle: 8.0, bone: { name: 'bone', t: 4.5, breakJ: 450 }, limb: true },
  rhinoLower: { skin: 1.8, fat: 0.3, muscle: 2.0, bone: { name: 'bone', t: 4.0, breakJ: 380 }, limb: true },
  // v0.13 dinosaurs. A horned dinosaur: hide like a rhino's but over twice the bulk; a bony frill and a skull 8 cm thick
  triBody: { skin: 2.8, fat: 4.0, muscle: 12.0, bone: { name: 'ribs', t: 3.5, breakJ: 600 }, organs: ['guts', 'great lungs', 'liver', 'great heart'] },
  triHead: { skin: 2.0, fat: 0.5, muscle: 5.0, bone: { name: 'skull', t: 8, breakJ: 1200 }, organs: ['brain'], organR: 0.07 },
  triFrill: { skin: 1.5, fat: 0.2, muscle: 0.5, bone: { name: 'frill', t: 3, breakJ: 500 }, limb: true, bleedK: 0.3 },
  triHorn: { skin: 0.1, fat: 0.05, muscle: 0.05, bone: { name: 'horn', t: 5, breakJ: 500 }, limb: true, bleedK: 0.1 },
  triUpper: { skin: 2.2, fat: 1.5, muscle: 11.0, bone: { name: 'bone', t: 5.5, breakJ: 600 }, limb: true },
  triLower: { skin: 2.0, fat: 0.4, muscle: 3.0, bone: { name: 'bone', t: 5.0, breakJ: 500 }, limb: true },
  triTail: { skin: 1.5, fat: 1.5, muscle: 6.0, bone: { name: 'tail bones', t: 3.0, breakJ: 300 }, limb: true },
  // a raptor: a big feathered running hunter (~180 kg): thin hide, light hollow bones, jaws full of serrated teeth
  raptorBody: { skin: 0.5, fat: 0.8, muscle: 5.0, bone: { name: 'ribs', t: 1.0, breakJ: 110 }, organs: ['guts', 'lungs', 'liver', 'heart'] },
  raptorNeck: { skin: 0.4, fat: 0.3, muscle: 3.0, bone: { name: 'neck bones', t: 1.2, breakJ: 90 }, organs: ['windpipe'] },
  raptorHead: { skin: 0.3, fat: 0.1, muscle: 1.5, bone: { name: 'skull', t: 0.9, breakJ: 120 }, organs: ['brain'], organR: 0.06 },
  raptorTail: { skin: 0.4, fat: 0.4, muscle: 3.0, bone: { name: 'tail bones', t: 1.0, breakJ: 70 }, limb: true },
  raptorArm: { skin: 0.3, fat: 0.1, muscle: 1.0, bone: { name: 'bone', t: 0.8, breakJ: 40 }, limb: true },
  raptorUpper: { skin: 0.5, fat: 0.5, muscle: 4.5, bone: { name: 'bone', t: 1.8, breakJ: 150 }, limb: true },
  raptorLower: { skin: 0.4, fat: 0.1, muscle: 1.2, bone: { name: 'bone', t: 1.4, breakJ: 110 }, limb: true },
  spiderLeg: { shell: 0.3, skin: 0.1, fat: 0.1, muscle: 1.2, bone: { name: 'inner shell', t: 0.3, breakJ: 30 }, limb: true, bleedK: 0.25 },
};

// legs: [side, idx, hip (rel. pelvis), segs [upper, lower], r [upper, lower], knee (bend hint in the root frame), home
// (foot spot on the ground, rel. pelvis), group]
const L2 = (fore, hind) => [
  { s: 'L', i: 1, ...fore, group: 0 }, { s: 'R', i: 1, ...fore, group: 1 },
  { s: 'L', i: 2, ...hind, group: 1 }, { s: 'R', i: 2, ...hind, group: 0 },
];
// eight legs along the body: alternating tetrapods (L1 R2 L3 R4 | R1 L2 R3 L4)
const L8 = (hips, home, segs, r, kneeUp) => [1, 2, 3, 4].flatMap((i) => ['L', 'R'].map((s) => ({ s, i, hip: hips[i - 1], home: home[i - 1], segs, r, knee: [0.2, kneeUp, 0], group: (i + (s === 'L' ? 0 : 1)) % 2 })));

export const CREATURES = {
  // a horse's body under the man: the human waist where the horse's neck would be (pelvis 1.32 m up)
  centaur: {
    name: 'centaur', prefix: 'leg', pelvisH: 1.32, mass: 640, tough: 1, woundK: 2.5, speed: 2.1, rush: 2.0, turn: 0.55, aggro: 1.3,
    parts: [
      { name: 'barrel', c: [0, -0.16, -0.56], axis: 'z', r: 0.27, hl: 0.40, m: 70, tissue: 'horseBarrel', label: 'horse body' },
      { name: 'tail', c: [0, -0.12, -1.28], axis: 'z', r: 0.05, hl: 0.16, m: 2, tissue: 'horseTail', label: 'tail', pitch: -0.9, sway: 0.25 },
    ],
    legs: L2(
      { hip: [0.13, -0.3, -0.12], segs: [0.55, 0.58], r: [0.075, 0.048], knee: [0, 0, 1], home: [0.15, 0, -0.06], tissue: ['horseUpper', 'horseLower'] },
      { hip: [0.15, -0.24, -0.96], segs: [0.6, 0.6], r: [0.095, 0.05], knee: [0, 0, -1], home: [0.16, 0, -0.98], tissue: ['horseUpper', 'horseLower'] },
    ),
    legNames: { 1: 'fore', 2: 'hind' },
    gait: { stepT: 0.34, stepTmin: 0.2, stepH: 0.16, thresh: 0.2, lead: 0.3, maxErr: 0.75, bob: 0.025 },
    look: { coat: '#6b4a2e', mix: 0.7 },
    drive: 0.6, // leg damage -> the man's leg joints (each leg's share on its side)
    fallLegs: 1, // legs lost before it can't stand
  },
  // a giant scorpion's body: a long low carapace, eight legs splayed wide, the tail curled up over the back
  scorpion: {
    name: 'scorpion-man', prefix: 'scLeg', pelvisH: 1.06, mass: 380, tough: 1, woundK: 2, speed: 1.6, rush: 1.8, turn: 0.75, aggro: 1.3,
    parts: [
      { name: 'carapace', c: [0, -0.2, -0.36], axis: 'z', r: 0.25, hl: 0.24, m: 50, tissue: 'scorpBody', label: 'carapace' },
      { name: 'tail1', tail: 0, m: 4, r: 0.12, tissue: 'scorpTail', label: 'tail' },
      { name: 'tail2', tail: 1, m: 3, r: 0.11, tissue: 'scorpTail', label: 'tail' },
      { name: 'tail3', tail: 2, m: 3, r: 0.1, tissue: 'scorpTail', label: 'tail' },
      { name: 'tail4', tail: 3, m: 2, r: 0.09, tissue: 'scorpTail', label: 'tail' },
      { name: 'tail5', tail: 4, m: 2, r: 0.085, tissue: 'scorpTail', label: 'tail' },
      { name: 'sting', tail: 5, m: 3, r: 0.075, tissue: 'scorpTail', label: 'sting', natural: 'sting' },
    ],
    // the tail: a chain from the carapace's rear, segment lengths and bend per joint (rad, curling up and forward),
    // swaying; it strikes with the sting over the man's shoulder (planar IK in the tail's plane, every bend between
    // lo and hi, so the tail always arcs over instead of going through the body: Mount.stingAim)
    tail: { from: [0, -0.1, -0.58], segs: [0.5, 0.48, 0.45, 0.42, 0.4, 0.35], bend: [1.05, 0.65, 0.6, 0.6, 0.7, 0.85], cock: [1.15, 0.8, 0.75, 0.7, 0.8, 0.9],
      lo: [0.5, 0.05, 0.05, 0.05, 0.05, 0.1], hi: [1.7, 1.0, 1.0, 1.0, 1.0, 1.2], sway: 0.1, side: 0.32,
      // the sting: in reach (target m from the pelvis, flat), every cool s; times of the cock, the strike, the hold, the return
      strike: { minD: 0.45, maxD: 1.45, cool: [2.2, 3.6], windup: 0.42, strike: 0.15, hold: 0.12, recover: 0.5, venom: 0.45 } },
    legs: L8(
      [[0.16, -0.24, -0.2], [0.19, -0.24, -0.38], [0.19, -0.24, -0.56], [0.16, -0.24, -0.74]],
      [[0.8, 0, 0.3], [0.95, 0, -0.18], [0.95, 0, -0.62], [0.8, 0, -1.1]],
      [0.45, 1.0], [0.065, 0.045], 1.3,
    ).map((l) => ({ ...l, tissue: ['scorpLeg', 'scorpLeg'] })),
    legNames: { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth' },
    gait: { stepT: 0.26, stepTmin: 0.16, stepH: 0.14, thresh: 0.17, lead: 0.22, maxErr: 0.55, bob: 0.012 },
    look: { coat: '#4a3a22', mix: 0.72 },
    drive: 0.32, fallLegs: 4,
  },
  // a giant spider's body: a small cephalothorax under the man, a big abdomen behind, eight long legs with the
  // knees high over the body
  spider: {
    name: 'spider-man', prefix: 'spLeg', pelvisH: 1.12, mass: 300, tough: 1, woundK: 1.8, speed: 1.9, rush: 1.9, turn: 0.9, aggro: 1.4,
    parts: [
      { name: 'cephalothorax', c: [0, -0.2, -0.22], axis: 'z', r: 0.21, hl: 0.14, m: 30, tissue: 'spiderBody', label: 'body' },
      { name: 'abdomen2', c: [0, -0.06, -0.9], axis: 'z', r: 0.38, hl: 0.14, m: 25, tissue: 'spiderAbdomen', label: 'abdomen', pitch: 0.25 },
    ],
    legs: L8(
      [[0.15, -0.2, -0.06], [0.19, -0.2, -0.17], [0.19, -0.2, -0.28], [0.15, -0.2, -0.39]],
      [[0.95, 0, 0.85], [1.35, 0, 0.2], [1.35, 0, -0.6], [1.0, 0, -1.25]],
      [0.8, 1.72], [0.052, 0.036], 2.4,
    ).map((l) => ({ ...l, tissue: ['spiderLeg', 'spiderLeg'] })),
    legNames: { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth' },
    gait: { stepT: 0.24, stepTmin: 0.15, stepH: 0.18, thresh: 0.2, lead: 0.2, maxErr: 0.6, bob: 0.01 },
    look: { coat: '#2e2a2a', mix: 0.75 },
    drive: 0.32, fallLegs: 4,
  },
};
// v0.12b charging beasts: no man on them. The whole body is the animal's; the man's parts are hidden and stand in as aim
// points (pelvis = the shoulders, chest = the front of the body, arms = the head). A beast is run by BeastBrain: it turns
// slowly, charges in a straight line at a foe (horn down: the horn strikes; the body bowls men over: sim6 bumps), runs
// on past, slows, turns round and charges again; up close it tosses its head (a gore).
CREATURES.rhino = {
  name: 'rhinoceros', beast: true, prefix: 'rhLeg', pelvisH: 1.3, mass: 1800, tough: 1, woundK: 5, concussK: 0.15, bloodK: 4, contactF: 3000, speed: 1.3, rush: 3.9, turn: 0.32, acc: 1.5, aggro: 1,
  parts: [
    { name: 'body', c: [0, -0.28, -0.8], axis: 'z', r: 0.52, hl: 0.55, m: 150, tissue: 'rhinoBody', label: 'body' },
    { name: 'head', c: [0, -0.5, 0.28], axis: 'z', r: 0.24, hl: 0.2, m: 40, tissue: 'rhinoHead', label: 'head', pitch: -0.35, neck: [0, -0.3, -0.12] },
    { name: 'horn', c: [0, -0.42, 0.62], axis: 'y', r: 0.075, hl: 0.13, m: 6, tissue: 'rhinoHorn', label: 'horn', pitch: -0.55, neck: [0, -0.3, -0.12], natural: 'horn' },
    { name: 'tail', c: [0, -0.2, -1.92], axis: 'z', r: 0.04, hl: 0.14, m: 2, tissue: 'horseTail', label: 'tail', pitch: -1.1, sway: 0.3 },
  ],
  legs: L2(
    { hip: [0.27, -0.6, -0.32], segs: [0.38, 0.36], r: [0.14, 0.11], knee: [0, 0, 1], home: [0.3, 0, -0.28], tissue: ['rhinoUpper', 'rhinoLower'] },
    { hip: [0.29, -0.55, -1.25], segs: [0.42, 0.38], r: [0.16, 0.11], knee: [0, 0, -1], home: [0.31, 0, -1.25], tissue: ['rhinoUpper', 'rhinoLower'] },
  ),
  legNames: { 1: 'fore', 2: 'hind' },
  gait: { stepT: 0.38, stepTmin: 0.17, stepH: 0.12, thresh: 0.22, lead: 0.3, maxErr: 0.7, bob: 0.03 },
  look: { coat: '#7e7a72', mix: 0.82 },
  names: ['Stonehorn', 'Mudgrinder', 'Thunderhide', 'Ironbrow', 'Dustbellow', 'Grimtusk', 'Ashflank', 'Bramblesnout'],
  drive: 0.6, fallLegs: 1,
  // the charge: start beyond minD m with the foe within aimCos of straight ahead; run on overrun m past the aim point
  charge: { minD: 4.5, maxD: 16, aimCos: 0.93, overrun: 3, maxT: 4.5, recoverT: 0.9, hornV: 2.2, gore: { d: 1.5, cool: 1.6, T: 0.45, lift: 0.9 } },
};
// v0.13 dinosaurs (Nick, Dec 11: "even dinosaurs if you're confident enough"). A horned dinosaur is a rhino twice over:
// five tonnes, two long brow horns and a short nose horn on a head that tosses about its neck, a bony frill behind it,
// a long tail. The same BeastBrain: it can't turn quickly, so it charges in straight lines and runs on past.
CREATURES.triceratops = {
  name: 'triceratops', beast: true, prefix: 'trLeg', pelvisH: 2.0, mass: 5000, tough: 1, woundK: 9, concussK: 0.06, bloodK: 8, contactF: 4000, speed: 1.1, rush: 4.0, turn: 0.24, acc: 1.1, aggro: 1,
  parts: [
    { name: 'body', c: [0, -0.4, -1.55], axis: 'z', r: 0.72, hl: 1.05, m: 260, tissue: 'triBody', label: 'body' },
    { name: 'head', c: [0, -0.8, 0.66], axis: 'z', r: 0.36, hl: 0.34, m: 70, tissue: 'triHead', label: 'head', pitch: -0.3, neck: [0, -0.6, -0.1] },
    { name: 'frillL', c: [0.26, -0.2, 0.22], axis: 'y', r: 0.2, hl: 0.3, m: 10, tissue: 'triFrill', label: 'frill', pitch: 0.75, roll: -0.55, neck: [0, -0.6, -0.1] },
    { name: 'frillR', c: [-0.26, -0.2, 0.22], axis: 'y', r: 0.2, hl: 0.3, m: 10, tissue: 'triFrill', label: 'frill', pitch: 0.75, roll: 0.55, neck: [0, -0.6, -0.1] },
    { name: 'hornL', c: [0.19, -0.52, 1.06], axis: 'y', r: 0.065, hl: 0.4, m: 8, tissue: 'triHorn', label: 'left brow horn', pitch: -1.2, neck: [0, -0.6, -0.1], natural: 'horn' },
    { name: 'hornR', c: [-0.19, -0.52, 1.06], axis: 'y', r: 0.065, hl: 0.4, m: 8, tissue: 'triHorn', label: 'right brow horn', pitch: -1.2, neck: [0, -0.6, -0.1], natural: 'horn' },
    { name: 'noseHorn', c: [0, -0.84, 1.14], axis: 'y', r: 0.06, hl: 0.1, m: 3, tissue: 'triHorn', label: 'nose horn', pitch: -0.5, neck: [0, -0.6, -0.1], natural: 'horn' },
    { name: 'tail', c: [0, -0.6, -4.0], axis: 'z', r: 0.24, hl: 0.75, m: 60, tissue: 'triTail', label: 'tail', pitch: -0.12, sway: 0.15 },
  ],
  legs: L2(
    { hip: [0.5, -1.0, -0.45], segs: [0.52, 0.5], r: [0.2, 0.15], knee: [0, 0, -1], home: [0.58, 0, -0.4], tissue: ['triUpper', 'triLower'] },
    { hip: [0.55, -0.6, -2.5], segs: [0.75, 0.72], r: [0.27, 0.17], knee: [0, 0, 1], home: [0.6, 0, -2.5], tissue: ['triUpper', 'triLower'] },
  ),
  legNames: { 1: 'fore', 2: 'hind' },
  gait: { stepT: 0.5, stepTmin: 0.22, stepH: 0.16, thresh: 0.28, lead: 0.36, maxErr: 0.9, bob: 0.035 },
  look: { coat: '#5f6b48', mix: 0.8 },
  names: ['Threehorn', 'Frillback', 'Old Shieldface', 'Mosshorn', 'Groundshaker', 'Longbrow', 'Redfrill', 'Hornwall'],
  drive: 0.6, fallLegs: 1,
  charge: { minD: 6, maxD: 18, aimCos: 0.94, overrun: 4, maxT: 5, recoverT: 1.2, hornV: 2.0, gore: { d: 1.8, cool: 1.8, T: 0.55, lift: 0.7 } },
};
// a raptor: a running hunter on two legs, its body level over the hips and balanced by a stiff tail, the neck rising
// in an S to a long head. Raptors hunt in packs (PackBrain): they circle a man out of reach, dart in from the side or
// behind, bite (a lunge of the head and neck: Mount.updateGore 'bite') and dart out again, and they go for men who
// are down. Light: one good blow can kill one.
CREATURES.raptor = {
  name: 'raptor', beast: true, hunt: true, prefix: 'raLeg', pelvisH: 1.05, mass: 180, tough: 1, woundK: 1.6, concussK: 0.5, bloodK: 1.6, contactF: 1500, speed: 2.4, rush: 2.6, turn: 1.25, acc: 3.2, aggro: 1,
  parts: [
    { name: 'body', c: [0, 0.04, 0.3], axis: 'z', r: 0.26, hl: 0.36, m: 40, tissue: 'raptorBody', label: 'body', pitch: 0.12 },
    { name: 'neck', c: [0, 0.34, 0.82], axis: 'z', r: 0.09, hl: 0.17, m: 6, tissue: 'raptorNeck', label: 'neck', pitch: 0.95, neck: [0, 0.2, 0.68], noMen: true },
    { name: 'head', c: [0, 0.52, 1.1], axis: 'z', r: 0.1, hl: 0.17, m: 5, tissue: 'raptorHead', label: 'head', pitch: -0.15, neck: [0, 0.2, 0.68], natural: 'bite' },
    { name: 'clawArmL', c: [0.16, -0.06, 0.66], axis: 'y', r: 0.045, hl: 0.13, m: 2, tissue: 'raptorArm', label: 'left arm', pitch: -0.7 },
    { name: 'clawArmR', c: [-0.16, -0.06, 0.66], axis: 'y', r: 0.045, hl: 0.13, m: 2, tissue: 'raptorArm', label: 'right arm', pitch: -0.7 },
    { name: 'tail', c: [0, 0.07, -0.88], axis: 'z', r: 0.11, hl: 0.66, m: 14, tissue: 'raptorTail', label: 'tail', pitch: 0.06, sway: 0.12 },
  ],
  legs: [
    { s: 'L', i: 1, hip: [0.15, -0.04, 0.02], segs: [0.55, 0.6], r: [0.1, 0.05], knee: [0, 0, 1], home: [0.17, 0, 0.06], tissue: ['raptorUpper', 'raptorLower'], group: 0 },
    { s: 'R', i: 1, hip: [0.15, -0.04, 0.02], segs: [0.55, 0.6], r: [0.1, 0.05], knee: [0, 0, 1], home: [0.17, 0, 0.06], tissue: ['raptorUpper', 'raptorLower'], group: 1 },
  ],
  legNames: { 1: '' },
  gait: { stepT: 0.32, stepTmin: 0.13, stepH: 0.15, thresh: 0.14, lead: 0.24, maxErr: 0.45, bob: 0.03 },
  look: { coat: '#8a6a3a', mix: 0.7 },
  names: ['Quickclaw', 'Sicklefoot', 'Redjaw', 'Ashfeather', 'Hiss', 'Needletooth', 'Duskrunner', 'Snapper', 'Gutripper', 'Whiptail', 'Ember', 'Rook'],
  drive: 0.7, fallLegs: 1,
  // the hunt: circle at ring m (out of a man's reach), dart in after wait s, bite within bite.d, dart out run m
  hunt: { ring: 2.7, wait: [0.8, 2.4], dartT: 1.3, run: 3.2, runT: 1.4, bite: { d: 1.0, cool: 0.9, T: 0.42, reach: 0.42 } },
};
export const CREATURE_KEYS = Object.keys(CREATURES);

const HIDE = ['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'];
const HIDEJ = ['hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR'];

// tissue table for makeHealth (the man's TISSUE plus the creature's parts, with the shell as a worn layer)
export function creatureTissue(def, TISSUE) {
  const out = def.beast ? {} : { ...TISSUE };
  for (const k of HIDE) delete out[k];
  const add = (name, tk) => { const t = T[tk]; out[name] = { ...t }; };
  for (const p of def.parts) add(p.name, p.tissue);
  for (const l of def.legs) { add(`${def.prefix}${l.s}${l.i}a`, l.tissue[0]); add(`${def.prefix}${l.s}${l.i}b`, l.tissue[1]); }
  return out;
}
// the shell goes on as a worn layer (anatomy.makeHealth puts armour outside the skin)
export function shellArmor(def) {
  const out = [];
  const add = (name, tk) => { const t = T[tk]; if (t.shell) out.push({ name: 'chitin', mat: 'chitin', t: t.shell, covers: [name] }); };
  for (const p of def.parts) add(p.name, p.tissue);
  for (const l of def.legs) { add(`${def.prefix}${l.s}${l.i}a`, l.tissue[0]); add(`${def.prefix}${l.s}${l.i}b`, l.tissue[1]); }
  return out;
}

// names for the log and the body panel
for (const [key, d] of Object.entries(CREATURES)) {
  for (const p of d.parts) PART_NAMES[p.name] = p.label;
  for (const l of d.legs) {
    const side = l.s === 'L' ? 'left' : 'right', nm = d.legNames[l.i];
    const quad = d.legNames[1] === 'fore';
    PART_NAMES[`${d.prefix}${l.s}${l.i}a`] = !nm ? `${side} thigh` : quad ? `${side} ${nm}leg` : `${nm} ${side} leg`;
    PART_NAMES[`${d.prefix}${l.s}${l.i}b`] = !nm ? `${side} shank` : quad ? `${side} ${nm} shank` : `${nm} ${side} leg tip`;
  }
}
// leg wounds weaken the man's leg joints (puppet.limbUse: walk speed, footing; legsCanStand)
for (const d of Object.values(CREATURES)) for (const l of d.legs) {
  const w = d.drive;
  DRIVES[`${d.prefix}${l.s}${l.i}a`] = { ['hip' + l.s]: w, ['knee' + l.s]: w };
  DRIVES[`${d.prefix}${l.s}${l.i}b`] = { ['knee' + l.s]: 0.3 * w, ['ankle' + l.s]: w };
}

export class Mount {
  constructor(f, def) {
    this.f = f; this.def = def; this.hs = f.body.hs ?? 1;
    const world = f.world, P = f.body.parts, J = f.body.joints, hs = this.hs, group = P.pelvis.group;
    // the man's legs leave the world (kept as hidden aim points)
    // (a beast: the whole man goes; his parts stay as hidden aim points)
    for (const k of def.beast ? Object.keys(P) : HIDE) { const b = P[k]; b.hidden = true; b.setKinematic(true); const i = world.bodies.indexOf(b); if (i >= 0) world.bodies.splice(i, 1); }
    for (const k of def.beast ? Object.keys(J) : HIDEJ) world.removeJoint(J[k]);
    this.human = def.beast ? { ...P } : null;
    // v0.13 the rider's trunk rides on 600 kg: met at a charge it crushed men (> 40 m/s solver glitches); it pushes capped
    if (!def.beast) for (const k of ['pelvis', 'abdomen', 'chest']) if (P[k]) P[k].contactF = 2500;
    this.lift = def.pelvisH * hs - 0.85 * hs;
    this.parts = []; this.legs = [];
    const mk = (name, shape, mass, extra = {}) => {
      const b = new Body({ name, shape, mass, pos: v3(), group, friction: 0.7 });
      if (P[name] && P[name].hidden) this.replaced = { ...(this.replaced || {}), [name]: P[name] }; // (a beast's own head)
      b.userData.part = name; b.mount = true; b.kinLeg = true; Object.assign(b, extra);
      world.addBody(b); P[name] = b; return b;
    };
    const axisV = { x: X, y: Y, z: Z };
    for (const p of def.parts) {
      if (p.tail != null) {
        const L = def.tail.segs[p.tail] * hs;
        const b = mk(p.name, { type: 'capsule', r: p.r * hs, hl: Math.max(0.01, L / 2 - p.r * hs * 0.4), axis: Y }, p.m);
        if (p.natural) b.userData.natural = p.natural; else b.mountLeg = true; // (the tail's segments don't touch people; the sting does)
        this.parts.push({ def: p, b, L });
      } else { const b = mk(p.name, { type: 'capsule', r: p.r * hs, hl: p.hl * hs, axis: axisV[p.axis] }, p.m); if (p.natural) b.userData.natural = p.natural; if (p.noMen) b.mountLeg = true; /* (v0.13 a raptor neck lunging at 7 m/s clubbed heads: it meets only weapons) */ b.contactF = def.contactF ?? 2500; /* (v0.13 a charging centaur's barrel too: men crushed against it glitched) */ this.parts.push({ def: p, b }); }
    }
    for (const l of def.legs) {
      const a = mk(`${def.prefix}${l.s}${l.i}a`, { type: 'capsule', r: l.r[0] * hs, hl: Math.max(0.02, l.segs[0] * hs / 2 - l.r[0] * hs * 0.5), axis: Y }, 8 * hs);
      const b = mk(`${def.prefix}${l.s}${l.i}b`, { type: 'capsule', r: l.r[1] * hs, hl: Math.max(0.02, l.segs[1] * hs / 2 - l.r[1] * hs * 0.5), axis: Y }, 4 * hs);
      a.mountLeg = b.mountLeg = true; if (def.beast) a.ghostLimb = b.ghostLimb = true; a.contactF = b.contactF = 600; // (v0.13 a weapon caught on a 5 t beast's animated leg spun up: legs push gently too) // (v0.12b a fallen beast's 100 kg legs lying on a man crushed him into a jitter: they pass through people)
      this.legs.push({ def: l, a, b, foot: null, step: null, key: `${def.prefix}${l.s}${l.i}` });
    }
    // which hidden leg part stands for which creature leg (aim points: moves.js targets thighs and shins)
    const front = (s) => this.legs.find((g) => g.def.s === s && g.def.i === 1);
    this.proxy = { thighL: front('L').a, shinL: front('L').b, footL: front('L').b, thighR: front('R').a, shinR: front('R').b, footR: front('R').b };
    if (def.beast) { const main = this.parts[0].b, head = P.head; Object.assign(this.proxy, { chest: main, abdomen: main, upperArmL: head, upperArmR: head, forearmL: head, forearmR: head, handL: head, handR: head }); }
    this.bob = 0; this.turn = 0; this.joints = []; this.rise = null; this.t = 0;
    if (def.tail) this.bend = def.tail.bend.slice();
    // the length of the body behind the pelvis (separation, obstacles): from the pelvis back to the rearmost part
    let back = 0, r = 0.26, frontE = 0;
    for (const p of def.parts) if (p.c && !p.sway) { back = Math.max(back, -p.c[2] + (p.axis === 'z' ? p.hl + p.r : p.r)); if (!def.beast || (p.name !== 'head' && !p.natural && !p.neck)) frontE = Math.max(frontE, p.c[2] + (p.axis === 'z' ? p.hl : 0)); if (!p.natural) r = Math.max(r, p.r * (p.name === 'head' ? 0 : 1)); }
    this.front = frontE * hs;
    // (legs don't count: people step between them, and the animated legs don't touch people; a beast's head and horn
    // don't either: they meet a man physically, so the horn can reach him and the head shoves him)
    this.back = back * hs; this.radius = r * hs;
  }
  // the creature's frame: root position at the pelvis height, root heading (the body never twists like a man's hips)
  frame() {
    const pp = this.f.puppet, y = pp.rigPelvis ? pp.rigPelvis.y : this.def.pelvisH * this.hs;
    return { O: v3(pp.root.p.x, y, pp.root.p.z), R: qyaw(pp.root.yaw), yaw: pp.root.yaw };
  }
  toW(fr, l) { const hs = this.hs; return vadd(fr.O, qrot(fr.R, v3(l[0] * hs, l[1] * hs, l[2] * hs))); }
  home(fr, leg, ahead = 0) {
    const pp = this.f.puppet, h = mir(leg.def, leg.def.home), hs = this.hs;
    let p = vadd(v3(fr.O.x, 0, fr.O.z), qrot(fr.R, v3(h[0] * hs, 0, h[2] * hs)));
    // moving: the foot goes down ahead of its hip; turning: the feet away from the pelvis swing round
    p = vadd(p, vscale(vflat(pp.root.v), ahead));
    if (this.turn && ahead) { const rel = vsub(p, v3(fr.O.x, 0, fr.O.z)), a = this.turn * ahead; p = vadd(v3(fr.O.x, 0, fr.O.z), qrot(qyaw(a), rel)); }
    return v3(p.x, pp.gh(p), p.z); // (v0.15 on the ground there)
  }
  // place everything on its standing pose at once (spawn)
  place() {
    const fr = this.frame();
    for (const g of this.legs) g.foot = this.home(fr, g);
    const tg = this.targets(fr);
    for (const [b, p, q] of tg) { b.pos = p; b.q = q; b.vel = v3(); b.angVel = v3(); b.updateDerived(); b.setKinematic(true); }
    this.syncHidden();
  }
  // gait: plan the steps (called from puppet.steps instead of the man's footwork)
  gait(dt) {
    const G = this.def.gait, pp = this.f.puppet, hs = this.hs, fr = this.frame();
    const speed = vlen(vflat(pp.root.v));
    this.turn = (this.turn * 0.9) + 0.1 * clamp(wrapAngle(pp.wantYaw - pp.root.yaw) * 2, -1.5, 1.5);
    const T = clamp(G.stepT / (1 + 0.45 * speed), G.stepTmin, G.stepT) / Math.sqrt(this.legUse());
    const ahead = G.lead + T * 0.5;
    const live = this.legs.filter((g) => !this.lost(g));
    const busy = live.filter((g) => g.step && g.step.t < 0.75 * g.step.T);
    const err = (g) => vlen(vsub(this.home(fr, g, ahead * (speed > 0.05 ? 1 : 0)), g.foot));
    if (!busy.length) {
      // the next group (alternating) steps if any of its legs needs it; any leg too far off steps regardless
      const groups = [0, 1].map((k) => live.filter((g) => g.def.group === k && !g.step));
      const need = groups.map((gs) => Math.max(0, ...gs.map(err)));
      const thr = G.thresh * hs * (speed > 0.1 || Math.abs(this.turn) > 0.1 ? 1 : 1.3);
      let k = this.next ?? 0;
      if (need[k] < thr && need[1 - k] > thr * 1.3) k = 1 - k;
      if (need[k] >= thr) {
        for (const g of groups[k]) if (err(g) > thr * 0.35) g.step = { t: 0, T, from: { ...g.foot } };
        this.next = 1 - k;
      }
    }
    for (const g of live) if (!g.step && err(g) > G.maxErr * hs) g.step = { t: 0, T: T * 0.8, from: { ...g.foot } };
    let bob = 0;
    for (const g of live) {
      const sp = g.step; if (!sp) continue;
      sp.t += dt; const u = clamp(sp.t / sp.T, 0, 1);
      if (u < 0.7) sp.to = this.home(fr, g, Math.max(0, sp.T - sp.t) + G.lead * (speed > 0.05 ? 1 : 0));
      const p = vlerp(sp.from, sp.to, smooth(u));
      p.y = sp.from.y + (sp.to.y - sp.from.y) * smooth(u) + Math.sin(Math.PI * u) * (G.stepH + 0.06 * vlen(vflat(vsub(sp.to, sp.from)))) * hs;
      g.foot = p; bob += Math.sin(Math.PI * u);
      if (u >= 1) { g.foot = v3(sp.to.x, pp.gh(sp.to), sp.to.z); g.step = null; }
    }
    // the body rises a little with each step's push
    this.bob += ((live.length ? G.bob * hs * bob / Math.max(1, live.length / 2) : 0) - this.bob) * Math.min(1, dt * 10);
  }
  legUse() { const pp = this.f.puppet; return clamp(Math.min(pp.limbUse('legL'), pp.limbUse('legR')), 0.3, 1); }
  lost(g) { const L = this.f.lost; return !!(L && (L.has(g.a.userData.part) || L.has(g.b.userData.part))); }
  lostLegs() { return this.legs.filter((g) => this.lost(g)).length; }
  // world pose of every mount body for the current frame and feet: [body, pos, q]
  targets(fr) {
    const hs = this.hs, out = [], fwd = qrot(fr.R, Z), L = this.f.lost;
    for (const pt of this.parts) {
      const p = pt.def;
      if (L && L.has(p.name)) continue;
      if (p.tail != null) continue;
      let q = fr.R;
      if (p.pitch) q = qmul(q, qaxis(X, -p.pitch));
      if (p.roll) q = qmul(q, qaxis(Z, p.roll));
      if (p.sway) q = qmul(qyaw(Math.sin(this.t * 2.1) * p.sway), q);
      // (a head on its neck: the gore tosses it up about the neck)
      if (p.neck && (this.gorePitch || this.headPush)) {
        const g = qaxis(X, -(this.gorePitch ?? 0)), nk = arr(p.neck), rel = vsub(arr(p.c), nk);
        const lp = vadd(vadd(nk, qrot(g, rel)), v3(0, 0, (this.headPush ?? 0) / this.hs));
        let q2 = qmul(fr.R, qmul(g, qaxis(X, -(p.pitch || 0)))); if (p.roll) q2 = qmul(q2, qaxis(Z, p.roll));
        out.push([pt.b, this.toW(fr, [lp.x, lp.y, lp.z]), q2]);
        continue;
      }
      out.push([pt.b, this.toW(fr, p.c), q]);
    }
    // the tail: a chain bending up and forward in a vertical plane (turned by tailYaw about the base), swaying
    const tl = this.def.tail;
    if (tl) {
      const pts = this.tailPts(fr, this.bend ?? tl.bend, this.tailYaw ?? 0, this.sting ? 0 : Math.sin(this.t * 1.7) * tl.sway);
      for (const pt of this.parts) {
        if (pt.def.tail == null) continue;
        const a = pts[pt.def.tail], e = pts[pt.def.tail + 1], d = vnorm(vsub(e, a));
        if (!(L && L.has(pt.def.name))) out.push([pt.b, vscale(vadd(a, e), 0.5), basisYZ(vscale(d, -1), orth(fwd, d, Y))]);
      }
    }
    for (const g of this.legs) {
      if (this.lost(g)) continue;
      const l = g.def, H = this.toW(fr, mir(l, l.hip)), F = vadd(g.foot, v3(0, l.r[1] * hs, 0));
      // the knee: the authored bend in the root frame, out to the leg's side for splayed legs
      let kn = qrot(fr.R, arr(l.knee));
      if (l.knee[1] > 0) { const side = vnorm(vflat(vsub(F, H))); kn = vnorm(vadd(vscale(Y, l.knee[1]), vscale(side, l.knee[0]))); }
      const ik = twoBone(H, F, l.segs[0] * hs, l.segs[1] * hs, kn);
      const K = ik.mid, E = ik.end;
      const yA = vnorm(vsub(H, K)), yB = vnorm(vsub(K, E));
      out.push([g.a, vscale(vadd(H, K), 0.5), basisYZ(yA, orth(fwd, yA, X))]);
      out.push([g.b, vscale(vadd(K, E), 0.5), basisYZ(yB, orth(fwd, yB, X))]);
    }
    return out;
  }
  // the tail's joints in the world: from the base, segment i at angle sum(bend[0..i]) up from backwards, in the plane
  // turned by yaw (+ a sway growing toward the tip)
  tailPts(fr, bend, yaw, sw = 0) {
    const tl = this.def.tail, hs = this.hs, pts = [this.toW(fr, tl.from)];
    let ang = 0;
    for (let i = 0; i < tl.segs.length; i++) {
      ang += bend[i];
      const d = qrot(qmul(fr.R, qyaw(yaw + sw * (i + 1) * 0.4)), v3(0, Math.sin(ang), -Math.cos(ang)));
      pts.push(vadd(pts[i], vscale(d, tl.segs[i] * hs)));
    }
    return pts;
  }
  // the bends that put the sting on a point (planar CCD in the tail's plane, bends kept in [lo, hi])
  stingAim(fr, target, yaw) {
    const tl = this.def.tail, hs = this.hs, n = tl.segs.length;
    const base = this.toW(fr, tl.from), R = qmul(fr.R, qyaw(yaw));
    const rel = qrot(qconj(R), vsub(target, base)); // plane coords: back = -z, up = y
    const T = [-rel.z, rel.y]; // [along the plane's back axis, up]
    const b = tl.cock.slice();
    const fk = () => { const P = [[0, 0]]; let a = 0; for (let i = 0; i < n; i++) { a += b[i]; P.push([P[i][0] + Math.cos(a) * tl.segs[i] * hs, P[i][1] + Math.sin(a) * tl.segs[i] * hs]); } return P; };
    for (let it = 0; it < 14; it++) for (let i = n - 1; i >= 0; i--) {
      const P = fk(), e = P[n], j = P[i];
      let d = Math.atan2(T[1] - j[1], T[0] - j[0]) - Math.atan2(e[1] - j[1], e[0] - j[0]);
      d = wrapAngle(d); b[i] = clamp(b[i] + d, tl.lo[i], tl.hi[i]);
    }
    const P = fk();
    return { bend: b, err: Math.hypot(P[n][0] - T[0], P[n][1] - T[1]) };
  }
  // the scorpion's sting: chooses its moment by itself (the man's arms fight on): a foe in front and in reach, the
  // tail cocks, strikes over the shoulder at his chest or head, holds, comes back
  updateSting(dt, fr) {
    const tl = this.def.tail, S = tl && tl.strike; if (!S) return;
    const f = this.f, L = f.lost;
    if (L && this.parts.some((p) => p.def.natural && L.has(p.def.name))) { this.sting = null; this.bend = tl.bend; return; }
    const lerpB = (a, b, u) => a.map((x, i) => x + (b[i] - x) * u);
    this.stingCool = (this.stingCool ?? 1.5) - dt;
    const st = this.sting;
    if (!st) {
      this.bend = this.bend ? lerpB(this.bend, tl.bend, Math.min(1, dt * 4)) : tl.bend.slice();
      this.tailYaw = (this.tailYaw ?? 0) * Math.max(0, 1 - dt * 3);
      const o = f.opponent;
      if (this.stingCool > 0 || !o || o.out || o.down || f.puppet.stagger > 0) return;
      const tgt = o.body.parts[f.puppet.rnd() < 0.5 ? 'chest' : 'head'], me = vflat(f.body.parts.pelvis.pos), d = vsub(vflat(tgt.pos), me), D = vlen(d);
      const fwd = v3(Math.sin(fr.yaw), 0, Math.cos(fr.yaw));
      if (D < S.minD * this.hs || D > S.maxD * this.hs || vdot(d, fwd) < 0.55 * D) return;
      this.sting = { t: 0, foe: o, part: tgt.userData.part, from: this.bend.slice(), side: (vdot(d, v3(fwd.z, 0, -fwd.x)) > 0 ? -1 : 1) };
      return;
    }
    st.t += dt;
    const W = S.windup, K = W + S.strike, H = K + S.hold, E = H + S.recover;
    if (st.t < W) { this.bend = lerpB(st.from, tl.cock, smooth(st.t / W)); return; }
    if (!st.aim) {
      // aim once at the end of the cock, where his chest or head will be (his drift over the strike)
      const o = st.foe, p = o.body.parts[st.part], lead = vscale(vflat(o.body.parts.pelvis.vel), S.strike);
      const target = vadd(p.pos, lead), base = this.toW(fr, tl.from);
      // the tail's plane: from its base toward the target, off to one side so it passes over the man's shoulder
      const rel = qrot(qconj(fr.R), vsub(target, base)), yaw0 = Math.atan2(-rel.x, -rel.z);
      const yaw = clamp(wrapAngle(yaw0 + Math.PI), -0.8, 0.8) + st.side * tl.side * 0.3;
      st.aim = this.stingAim(fr, target, yaw); st.yaw = yaw; st.yaw0 = this.tailYaw ?? 0;
      this.stings = (this.stings ?? 0) + 1;
      f.events.push({ t: f.world.time, type: 'attempt', who: f.name, text: `${f.name} strikes at ${o.name} with ${this.def.name === 'scorpion-man' ? 'his' : 'its'} sting.`, cls: 'sys', attack: 'sting' });
    }
    if (st.t < K) { const u = clamp((st.t - W) / S.strike, 0, 1), e = u * u * (3 - 2 * u); this.bend = lerpB(tl.cock, st.aim.bend, e); this.tailYaw = st.yaw0 + (st.yaw - st.yaw0) * e; this.stingActive = true; return; }
    this.stingActive = st.t < H;
    if (st.t < H) return;
    if (st.t < E) { const u = smooth((st.t - H) / S.recover); this.bend = lerpB(st.aim.bend, tl.bend, u); this.tailYaw = st.yaw * (1 - u); return; }
    this.sting = null; this.stingActive = false; this.stingCool = S.cool[0] + f.puppet.rnd() * (S.cool[1] - S.cool[0]);
  }
  // every standing step: the kinematic bodies get the velocities that land them on their targets
  animate(dt) {
    this.t += dt;
    if (this.def.tail) this.updateSting(dt, this.frame());
    if (this.def.charge || this.def.hunt) this.updateGore(dt);
    const fr = this.frame();
    for (const [b, tp, tq] of this.targets(fr)) {
      if (!b.kinematic) b.setKinematic(true);
      b.vel = clampLen(vscale(vsub(tp, b.pos), 1 / dt), 14);
      let dq = qmul(tq, qconj(b.q)); if (dq.w < 0) dq = { x: -dq.x, y: -dq.y, z: -dq.z, w: -dq.w };
      b.angVel = clampLen(vscale(qtoRotVec(dq), 1 / dt), 30);
    }
    this.syncHidden();
  }
  // the hidden human legs sit on the creature's front legs (aim points for blows at the legs)
  syncHidden() {
    const P = this.f.body.parts;
    for (const [k, b] of Object.entries(this.proxy)) { P[k].pos = { ...b.pos }; P[k].vel = { ...b.vel }; P[k].q = b.q; P[k].updateDerived(); }
    if (this.def.beast) { // the hidden pelvis: the beast's shoulders (camera, distances, the root follows it when down)
      const pel = P.pelvis, main = this.parts[0].b;
      if (this.f.down && !this.rise) { const fwd = qrot(main.q, Z); pel.pos = vadd(main.pos, vscale(fwd, this.back * 0.45)); pel.vel = { ...main.vel }; }
      else { const fr = this.frame(); pel.pos = { ...fr.O }; pel.vel = { ...this.parts[0].b.vel }; pel.q = fr.R; }
      pel.updateDerived();
    }
  }
  // is this natural weapon striking now? (a sting in its strike, a horn in a charge or a gore)
  naturalActive(b) {
    const n = b.userData.natural;
    if (n === 'sting') return !!this.stingActive;
    if (n === 'bite') return !!this.goreActive;
    if (n === 'horn') { const br = this.f.brain, pp = this.f.puppet; return !!(this.goreActive || (br && br.state === 'charge' && vlen(pp.root.v) > (this.def.charge.hornV ?? 2))); }
    return false;
  }
  // a beast's gore: a quick toss of the head (driven by BeastBrain)
  updateGore(dt) {
    const B = this.def.hunt && this.def.hunt.bite;
    const G = B || (this.def.charge && this.def.charge.gore); if (!G) return;
    const g = this.gore;
    if (!g) { this.gorePitch = (this.gorePitch ?? 0) * Math.max(0, 1 - dt * 4); this.headPush = (this.headPush ?? 0) * Math.max(0, 1 - dt * 5); this.goreActive = false; return; }
    if (B) {
      // v0.13 a bite: the head draws back and up (0-0.35), snaps forward and down at the foe (0.35-0.55: the strike),
      // holds a moment, and comes back; the dip is aimed at the bitten part's height
      g.t += dt; const u = g.t / G.T, hs = this.hs, dip = g.dip ?? 0.2;
      if (u < 0.35) { const k = smooth(u / 0.35); this.headPush = -0.12 * hs * k; this.gorePitch = 0.2 * k; }
      else if (u < 0.55) { const k = smooth((u - 0.35) / 0.2); this.headPush = -0.12 * hs + (G.reach + 0.12) * hs * k; this.gorePitch = 0.2 - (0.2 + dip) * k; }
      else if (u < 0.7) { this.headPush = G.reach * hs; this.gorePitch = -dip; }
      else { const k = smooth((u - 0.7) / 0.3); this.headPush = G.reach * hs * (1 - k); this.gorePitch = -dip * (1 - k); }
      this.goreActive = u > 0.38 && u < 0.72;
      if (u >= 1) { this.gore = null; this.goreActive = false; }
      return;
    }
    g.t += dt; const u = g.t / G.T;
    // dip (0-0.3), toss up (0.3-0.55: the strike), settle
    this.gorePitch = u < 0.3 ? -0.35 * smooth(u / 0.3) : u < 0.55 ? -0.35 + (G.lift + 0.35) * smooth((u - 0.3) / 0.25) : G.lift * (1 - smooth((u - 0.55) / 0.45));
    this.goreActive = u > 0.3 && u < 0.6;
    if (u >= 1) { this.gore = null; this.goreActive = false; }
  }
  // ---------------------------------------------------------------- falls
  // the mount goes limp: dynamic bodies, soft joints between them (built now, so their rest is the pose they fell in)
  onFall() {
    const f = this.f, P = f.body.parts, w = f.world, hs = this.hs, L = f.lost;
    this.rise = null;
    const live = (b) => b && !(L && L.has(b.userData.part));
    for (const pt of this.parts) if (live(pt.b)) pt.b.setKinematic(false);
    for (const g of this.legs) for (const b of [g.a, g.b]) if (live(b)) b.setKinematic(false);
    const J = (a, b, at, lim = 0.5, tq = 260) => { if (!live(a) || !live(b)) return; const j = new Joint(a, b, at, { name: 'm:' + b.userData.part, limits: { x: [-lim, lim], y: [-lim, lim], z: [-lim, lim] }, maxTorque: tq * hs, kp: 8 }); j.mount = true; j.target = { x: 0, y: 0, z: 0, w: 1 }; j.motorScale = 0.25; w.addJoint(j); this.joints.push(j); };
    const main = this.parts[0].b;
    if (!P.pelvis.hidden) J(main, P.pelvis, P.pelvis.pos, 0.6, 400);
    for (const pt of this.parts.slice(1)) {
      if (pt.def.tail != null) continue;
      J(main, pt.b, vadd(main.pos, vscale(vsub(pt.b.pos, main.pos), 0.6)), 0.4);
    }
    let prev = main;
    for (const pt of this.parts) if (pt.def.tail != null) { const [p0] = pt.b.segment(); J(prev, pt.b, pt.def.tail === 0 ? p0 : pt.b.segment()[1], 0.5, 120); prev = pt.b; }
    for (const g of this.legs) {
      const [aTop] = [g.a.segment()[1]], [bTop] = [g.b.segment()[1]];
      J(main, g.a, aTop, 0.7, 200); J(g.a, g.b, bTop, 0.8, 120);
    }
  }
  // down: limp, then (alive, legs that can carry it) an animated rise back onto its feet
  updateDown(dt) {
    const f = this.f, pp = f.puppet, P = f.body.parts;
    this.t += dt;
    for (const j of this.joints) j.motorScale = this.rise ? 0 : f.out ? 0.05 : 0.25;
    if (!this.rise) {
      for (const j of Object.values(f.body.joints)) { j.tau = null; j.wFF = null; j.target = j.relRot(); j.kp = 10; j.motorScale = 0.4; j.strengthScale = (j.injuryScale ?? 1); }
      const main = this.parts[0].b, v = vlen(main.vel) + vlen(P.pelvis.vel);
      if (pp.downT > 2.2 && v < 0.6 && !f.out && !this.cannotStand()) this.startRise();
      this.syncHidden();
      return;
    }
    // the rise: every mount body and the pelvis are animated from where they lay to the standing pose; the man's
    // upper body follows on its muscles (the pose's arms, back and head)
    const r = this.rise; r.t += dt;
    const u = smooth(r.t / r.T), uP = smooth((r.t - 0.15 * r.T) / (0.85 * r.T));
    pp.root.v = v3();
    const pose = pp.buildPose(dt);
    pose.pelvisPos = vlerp(r.p0.pelvis, r.pelvis, uP); pose.pelvisQ = qslerp(r.q0.pelvis, pose.pelvisQ, uP);
    pp.rigPelvis = r.pelvis; // (the mount's frame is the standing one)
    const fr = this.frame(); pp.rigPelvis = pose.pelvisPos;
    const go = (b, tp, tq) => {
      b.vel = clampLen(vscale(vsub(tp, b.pos), 1 / dt), 6);
      let dq = qmul(tq, qconj(b.q)); if (dq.w < 0) dq = { x: -dq.x, y: -dq.y, z: -dq.z, w: -dq.w };
      b.angVel = clampLen(vscale(qtoRotVec(dq), 1 / dt), 12);
    };
    for (const [b, tp, tq] of this.targets(fr)) { const s = r.p0[b.userData.part]; if (!s) continue; go(b, vlerp(s.p, tp, u), qslerp(s.q, tq, u)); }
    go(P.pelvis, pose.pelvisPos, pose.pelvisQ);
    for (const k in pp.tone) pp.tone[k] = 0.6 + 0.4 * u;
    pp.drive(pose, dt);
    this.syncHidden();
    if (r.t >= r.T) this.endRise();
  }
  cannotStand() { return this.lostLegs() >= this.def.fallLegs || !legsOk(this.f); }
  startRise() {
    const f = this.f, pp = f.puppet, P = f.body.parts, main = this.parts[0].b;
    for (const j of this.joints) f.world.removeJoint(j);
    this.joints = [];
    // heading: along the body (main part's axis), from where the pelvis lies
    const ax = vflat(vsub(P.pelvis.pos, main.pos)), yaw = vlen(ax) > 0.05 ? Math.atan2(ax.x, ax.z) : pp.root.yaw;
    pp.root.p = vflat(P.pelvis.pos); pp.root.yaw = yaw; pp.wantYaw = yaw; pp.root.v = v3();
    const p0 = {}, q0 = {};
    const keep = (b) => { p0[b.userData.part] = { p: { ...b.pos }, q: { ...b.q } }; b.setKinematic(true); };
    for (const pt of this.parts) if (!(f.lost && f.lost.has(pt.def.name))) keep(pt.b);
    for (const g of this.legs) if (!this.lost(g)) { keep(g.a); keep(g.b); }
    P.pelvis.setKinematic(true);
    p0.pelvis = { ...P.pelvis.pos }; q0.pelvis = { ...P.pelvis.q };
    pp.gy = pp.gh(pp.root.p);
    const pelvis = v3(pp.root.p.x, this.def.pelvisH * this.hs + pp.gy, pp.root.p.z);
    pp.rigPelvis = pelvis;
    const fr = this.frame();
    for (const g of this.legs) { g.foot = this.home(fr, g); g.step = null; }
    this.rise = { t: 0, T: 1.6, p0: { ...p0, pelvis: p0.pelvis }, q0, pelvis };
    pp.lastQ = null;
    f.events.push({ t: f.world.time, type: 'getupStart', who: f.name, hidden: true });
  }
  endRise() {
    const f = this.f, pp = f.puppet;
    this.rise = null;
    for (const k in pp.tone) pp.tone[k] = 1;
    f.down = false; pp.state = 'stand'; pp.getUp = null; pp.poise = 0.6; pp.settle = 0.4; pp.stab = Math.max(pp.stab, 0.7); pp.stabT = 0; pp.pushV = v3();
    pp.anim = false; pp.setAnim(true);
    f.events.push({ t: f.world.time, type: 'getup', who: f.name, text: `${f.name} heaves back onto ${this.def.name === 'centaur' ? 'his hooves' : 'his legs'}.`, cls: 'good' });
  }
  // a leg (or the tail) cut off: that segment and everything beyond it come loose
  sever(arena, part) {
    const f = this.f, P = f.body.parts;
    const lost = new Set([part]);
    const g = this.legs.find((x) => x.a.userData.part === part);
    if (g) lost.add(g.b.userData.part);
    const tp = this.parts.find((x) => x.def.name === part);
    if (tp && tp.def.tail != null) for (const x of this.parts) if (x.def.tail != null && x.def.tail > tp.def.tail) lost.add(x.def.name);
    for (const j of this.joints.slice()) if (lost.has(j.b.userData.part) && !lost.has(j.a.userData.part)) { f.world.removeJoint(j); this.joints.splice(this.joints.indexOf(j), 1); }
    f.lost = new Set([...(f.lost ?? []), ...lost]);
    arena.loose = (arena.loose ?? 0) + 1;
    if (this.sting && lost.has('sting')) { this.sting = null; this.stingActive = false; }
    for (const k of lost) { const b = P[k]; b.setKinematic(false); b.group = 6000 + arena.loose; b.mount = false; b.mountLeg = false; b.lying = true; b.severedPiece = true; if (f.health.parts[k]) f.health.parts[k].severed = true; }
    arena.emit({ type: 'sever', who: f.name, part, lost: [...lost], hidden: true });
    if (!f.down && this.lostLegs() >= this.def.fallLegs) f.puppet.fall('maimed', true);
  }
  // separation from other fighters: the body as a segment from the pelvis to its rear, with a radius
  footprint() {
    const pp = this.f.puppet, fwd = v3(Math.sin(pp.root.yaw), 0, Math.cos(pp.root.yaw)), p = vflat(pp.root.p);
    return { a: vadd(p, vscale(fwd, this.front ?? 0)), b: vsub(p, vscale(fwd, this.back)), r: this.radius };
  }
}
function legsOk(f) {
  const j = f.injury && f.injury.joint; if (!j) return true;
  const leg = (s) => Math.min(j[`hip${s}`] ?? 1, j[`knee${s}`] ?? 1, j[`ankle${s}`] ?? 1);
  return Math.min(leg('L'), leg('R')) > 0.15 && (f.injury.global ?? 1) > 0.45;
}

// turn a freshly built fighter into a creature (before its Puppet is made)
export function makeCreature(f, key) {
  const def = CREATURES[key]; if (!def) return null;
  f.creature = def;
  f.mount = new Mount(f, def);
  return f.mount;
}

// v0.12b a charging beast's mind: seek (turn toward a foe, walking slowly), charge (straight at where he will be, at the
// beast's full speed, horn down), overrun (keep going past him, slowing), and up close a gore (toss of the head).
// Headings only change at the beast's turn rate, so it has a turning circle; it moves along its heading, never sideways.
export class BeastBrain {
  constructor(f, rng) { this.f = f; this.rng = rng; this.state = 'seek'; this.t = 0; this.goreCool = 1; this.target = null; this.charges = 0; this.hits = 0; }
  // v0.15 terrain: seeking or recovering, a beast walks round what it can't cross (a charge commits: a bank ends it)
  think(dt) { this.think0(dt); if (this.f.world.terrain && this.state !== 'charge') steerBeast(this.f, this.tmem ??= {}, this.target); }
  think0(dt) {
    const f = this.f, pp = f.puppet, A = f.arena, C = f.creature.charge, hs = f.body.hs ?? 1;
    this.t += dt; this.goreCool -= dt;
    if (f.down || f.out || !A) { pp.wantV = v3(); this.state = 'seek'; return; }
    const me = vflat(f.body.parts.pelvis.pos), yaw = pp.root.yaw, fwd = v3(Math.sin(yaw), 0, Math.cos(yaw));
    const foes = A.foesOf(f).filter((o) => !o.out);
    const walk = 1.1 * f.creature.speed;
    if (!foes.length) { pp.wantV = v3(); return; }
    // the foe: nearest standing one, ahead counts nearer (a beast doesn't spin round for a man behind it)
    const score = (o) => { const d = vsub(vflat(o.body.parts.pelvis.pos), me), D = vlen(d); return D * (1.6 - 0.6 * vdot(d, fwd) / Math.max(D, 1e-3)) + (o.down ? 3 : 0); };
    if (this.state === 'seek' && (!this.target || this.target.out || this.t > 2.5)) { this.target = foes.reduce((a, b) => (score(a) < score(b) ? a : b)); this.t = 0; }
    const tg = this.target; if (!tg) return;
    const tp = vflat(tg.body.parts.pelvis.pos), to = vsub(tp, me), D = vlen(to), dir = D > 1e-3 ? vscale(to, 1 / D) : fwd, cos = vdot(dir, fwd);
    // a gore: anyone standing right in front of the horn
    if (this.goreCool <= 0 && !f.mount.gore) {
      const near = foes.find((o) => { if (o.down) return false; const d = vsub(vflat(o.body.parts.pelvis.pos), me); const L = vlen(d); return L < C.gore.d * hs + (f.mount.front ?? 0) && vdot(d, fwd) > 0.7 * L; });
      if (near) { f.mount.gore = { t: 0, foe: near }; this.goreCool = C.gore.cool; f.events.push({ t: f.world.time, type: 'attempt', who: f.name, text: `${f.name} tosses its horn at ${near.name}.`, cls: 'sys', attack: 'gore' }); }
    }
    if (this.state === 'seek') {
      pp.wantYaw = Math.atan2(dir.x, dir.z);
      // turning on the spot is slow and heavy: walk on a little while turning, faster once lined up
      pp.wantV = vscale(fwd, walk * (cos > 0.9 ? 0.8 : cos > 0.5 ? 0.45 : 0.25));
      const Tn = f.world.terrain, shy = Tn && f.world.time - (pp.bankT ?? -9) < 6 && !Tn.passable(me, tp, 'beast'); // (v0.15 once balked by a bank, not straight at it again)
      if (D > C.minD * hs && D < C.maxD * hs && cos > C.aimCos && !shy) {
        const lead = clamp(D / (walk * f.creature.rush), 0, 1.5);
        this.aim = vadd(tp, vscale(vflat(tg.body.parts.pelvis.vel), lead * 0.6));
        this.state = 'charge'; this.t = 0; this.charges++;
        f.events.push({ t: f.world.time, type: 'charge', who: f.name, text: `${f.name} lowers its horn and charges at ${tg.name}!`, cls: 'warn' });
      } else if (D <= C.minD * hs && cos > 0.6) {
        // too close to build up a charge: shove in behind the horn
        pp.wantV = vscale(fwd, walk * 0.7);
      }
      return;
    }
    if (this.state === 'charge') {
      // steer a little toward where he is now (a charge commits: a few degrees per second)
      const toA = vsub(this.aim, me), along = vdot(toA, fwd);
      if (along > 1.5) { const d2 = vnorm(vsub(vadd(this.aim, vscale(vsub(tp, this.aim), 0.5)), me)); pp.wantYaw = yaw + clamp(wrapAngle(Math.atan2(d2.x, d2.z) - yaw), -0.25, 0.25); }
      else pp.wantYaw = yaw;
      pp.rushT = 0.2; pp.wantV = vscale(fwd, walk * f.creature.rush);
      const blocked = this.t > 1 && vlen(pp.root.v) < 0.6;
      if (along < -C.overrun * hs || this.t > C.maxT || blocked) { this.state = 'recover'; this.t = 0; }
      return;
    }
    // recover: slow down, then turn back for the next run
    pp.wantYaw = yaw; pp.wantV = vscale(fwd, walk * 0.5);
    if (this.t > C.recoverT) { this.state = 'seek'; this.t = 0; this.target = null; }
  }
}

// v0.15 steer a beast's heading round ground it can't take (terrain.js terrainSteer; it walks along its heading)
function steerBeast(f, mem, tg) {
  const pp = f.puppet, sp = vlen(pp.wantV); if (sp < 0.05 || f.down) return;
  const want = v3(Math.sin(pp.wantYaw) * sp, 0, Math.cos(pp.wantYaw) * sp);
  const sv = terrainSteer(f, want, mem, 'beast', tg), L = vlen(sv);
  if (L < 0.05) { pp.wantV = v3(); return; }
  const a = Math.atan2(sv.x, sv.z); if (Math.abs(wrapAngle(a - pp.wantYaw)) > 0.05) pp.wantYaw = a;
}
// v0.13 a pack hunter's mind (raptors). Circle: run round the prey at a ring out of his reach, toward his side or back
// (each raptor takes its own side; packmates share a prey). Dart: when the wait is over, or he looks away, or he is
// down, rush straight in and bite (Mount gore 'bite', aimed at his neck, arm or leg, or at whatever lies on the ground).
// Out: run on past or away a few metres, then circle again. A raptor only ever moves along its heading (it turns fast).
export class PackBrain {
  constructor(f, rng) { this.f = f; this.rng = rng; this.state = 'circle'; this.t = 0; this.biteCool = 0.5; this.target = null; this.side = rng() < 0.5 ? 1 : -1; this.wait = 1.5; this.darts = 0; this.bites = 0; }
  think(dt) { this.think0(dt); if (this.f.world.terrain) steerBeast(this.f, this.tmem ??= {}, this.target); }
  think0(dt) {
    const f = this.f, pp = f.puppet, A = f.arena, H = f.creature.hunt, hs = f.body.hs ?? 1, rng = this.rng;
    this.t += dt; this.biteCool -= dt;
    if (f.down || f.out || !A) { pp.wantV = v3(); this.state = 'circle'; return; }
    const me = vflat(f.body.parts.pelvis.pos), yaw = pp.root.yaw, fwd = v3(Math.sin(yaw), 0, Math.cos(yaw));
    const foes = A.foesOf(f).filter((o) => !o.out);
    const walk = 1.1 * f.creature.speed;
    if (!foes.length) { pp.wantV = v3(); return; }
    const pos = (o) => vflat(o.body.parts.pelvis.pos);
    // the prey: near, down, alone, already hunted by the pack (a pack works one man at a time)
    const mates = A.fighters.filter((o) => o !== f && o.team === f.team && !o.out && o.brain instanceof PackBrain);
    const score = (o) => {
      const D = vlen(vsub(pos(o), me));
      const guards = foes.filter((x) => x !== o && !x.down && vlen(vsub(pos(x), pos(o))) < 2.5).length;
      const pack = mates.filter((m) => m.brain.target === o).length;
      return D + (o.down ? -3 : 0) + guards * 1.5 - pack * 2.0 + (o === this.target ? -1.5 : 0) + (o.creature ? 4 : 0);
    };
    if (!this.target || this.target.out || (this.state === 'circle' && this.t > 3)) { const nt = foes.reduce((a, b) => (score(a) < score(b) ? a : b)); if (nt !== this.target) { this.target = nt; this.side = rng() < 0.5 ? 1 : -1; } if (this.state === 'circle') this.t = 0; }
    const tg = this.target, tp = pos(tg), to = vsub(tp, me), D = vlen(to), dir = D > 1e-3 ? vscale(to, 1 / D) : fwd;
    const tyaw = tg.puppet ? tg.puppet.root.yaw : 0, tf = v3(Math.sin(tyaw), 0, Math.cos(tyaw));
    const facing = vdot(tf, vscale(dir, -1)); // 1: he faces me
    const head = f.body.parts.head, hp = vflat(head.pos);
    // a bite: the head near a part of any foe (the prey first), in front of the jaws
    if (this.biteCool <= 0 && !f.mount.gore) {
      let best = null;
      for (const o of [tg, ...foes]) {
        const parts = o.down ? ['head', 'chest', 'abdomen', 'thighL', 'thighR', 'upperArmL', 'upperArmR'] : ['head', 'chest', 'upperArmL', 'upperArmR', 'forearmL', 'forearmR', 'thighL', 'thighR'];
        for (const k of parts) {
          const b = o.body.parts[k]; if (!b || b.hidden) continue;
          const d = vsub(vflat(b.pos), hp), L = vlen(d);
          if (L < H.bite.d * hs && vdot(d, fwd) > 0.35 * L) { const sc = L - (o === tg ? 0.3 : 0); if (!best || sc < best.sc) best = { o, k, b, sc }; }
        }
        if (best && best.o === tg) break;
      }
      if (best) {
        const dip = clamp(Math.atan2(head.pos.y - best.b.pos.y, Math.max(0.25, (H.bite.reach + 0.3) * hs)), -0.3, 1.25);
        f.mount.gore = { t: 0, foe: best.o, dip }; this.biteCool = H.bite.cool + rng() * 0.4; this.bites++;
        f.events.push({ t: f.world.time, type: 'attempt', who: f.name, text: `${f.name} snaps at ${best.o.name}'s ${PART_NAMES[best.k] || best.k}.`, cls: 'sys', attack: 'bite' });
      }
    }
    if (this.state === 'circle') {
      // a point on the ring round him, on my side of him, drifting toward his flank and back
      const away = vlen(to) > 1e-3 ? vscale(dir, -1) : vscale(fwd, -1);
      const ang = this.side * 0.9;
      const c = Math.cos(ang), sn = Math.sin(ang);
      let rd = v3(away.x * c - away.z * sn, 0, away.x * sn + away.z * c);
      // (don't stand in front of him if I can help it: slide the spot round toward his back)
      if (vdot(rd, tf) > 0.3) rd = vnorm(vadd(rd, vscale(tf, -0.6)));
      const spot = vadd(tp, vscale(rd, H.ring * hs)), toS = vsub(spot, me), dS = vlen(toS);
      const want = dS > 0.4 ? Math.atan2(toS.x, toS.z) : Math.atan2(dir.x, dir.z);
      pp.wantYaw = want;
      const al = Math.cos(wrapAngle(want - yaw));
      pp.wantV = vscale(fwd, (dS > 0.4 ? Math.min(walk, 0.6 + dS) : 0.2) * (al > 0.5 ? 1 : 0.4));
      const ready = this.t > this.wait || tg.down || facing < -0.1 || (tg.puppet && tg.puppet.move && facing < 0.5);
      if (ready && D < (H.ring + 1.6) * hs && D > 1.0 * hs) {
        this.state = 'dart'; this.t = 0; this.darts++; this.wait = H.wait[0] + rng() * (H.wait[1] - H.wait[0]);
      }
      return;
    }
    if (this.state === 'dart') {
      pp.wantYaw = Math.atan2(dir.x, dir.z);
      pp.rushT = 0.2;
      const al = vdot(dir, fwd);
      pp.wantV = vscale(fwd, walk * f.creature.rush * (al > 0.8 ? 1 : 0.5));
      // close enough: stop pushing in (the bite does the rest), then out
      // (the last strides are checked: it comes in to bite, not to ram)
      if (D < 1.9 * hs) pp.wantV = vscale(fwd, walk * (D < 0.9 * hs + (tg.down ? 0.3 : 0) ? 0.25 : 0.8));
      if (this.t > H.dartT || (f.mount.gore && f.mount.gore.t > 0.3) || f.puppet.stagger > 0) { this.state = 'out'; this.t = 0; this.outYaw = Math.atan2(dir.x, dir.z) + this.side * (1.9 + rng() * 0.6); }
      return;
    }
    // out: turn away to one side and run clear, then circle again
    pp.wantYaw = this.outYaw;
    const al = Math.cos(wrapAngle(this.outYaw - yaw));
    pp.wantV = vscale(fwd, walk * (al > 0.6 ? 1.6 : 0.7));
    if (this.t > H.runT || D > (H.ring + H.run) * hs) { this.state = 'circle'; this.t = 0; this.side = -this.side * (rng() < 0.7 ? 1 : -1); }
  }
}
