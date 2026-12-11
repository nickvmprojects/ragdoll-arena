// Damage: turns a physical contact into wounds, layer by layer, and writes it up the way Dwarf
// Fortress does. Nothing here is a dice roll: the contact's speed, the masses behind it, the striking
// feature (edge, point, flange, flat...) and the layers of the struck part decide everything.
//
// 1. Energy. E = ½·m·v² with m the effective mass of the collision (the striking weapon plus some of
//    the arm behind it, against the struck part plus some of the body behind it) and v the closing
//    speed. A drawing edge (sliding along the target) cuts a little better.
// 2. A sharp feature (edge, point, flange) cuts down through the layers while it has the energy: each
//    layer costs `cut × thickness` (× `pierce` for a point). Rigid plate makes a glancing blow skid off.
//    When the cut stops, what is left of the energy becomes a blunt blow from there down, spread over
//    the area of the layer that stopped it (mail bruises, plate spreads the force wide).
// 3. A blunt blow passes down the layers: each soft tissue bruises or tears by energy density
//    (J/cm²), bone fractures by energy (more easily when concentrated), organs bruise or rupture.
//    Each layer soaks up part of the energy and widens the area for the ones below.
import { MATERIALS, SEVERITY } from './anatomy.js';
import { PART_NAMES } from './combat.js';
import { v3, vsub, qrot, qconj, vdot, vlen, vscale } from './math.js';

// striking features: how sharp (0 = blunt), contact area (cm²), verb and how the weapon is named
// v0.7e (Nick: "sword cuts disable faster"): an edge or point counts more of its closing energy (edgeTransfer): a
// cut at the centre of percussion delivers most of the blade's energy into the cut (sword blows had a median ~21 J
// counted vs 60-130 J real)
export const DMG = { transfer: 0.5, edgeTransfer: 0.8 };
if (typeof process !== 'undefined' && process.env && process.env.DMG) Object.assign(DMG, JSON.parse(process.env.DMG));

export const FEATURES = {
  edge: { sharp: 1, area: 0.4, verb: 'slashes', with: (w) => `his ${w}` },
  point: { sharp: 1, area: 0.15, point: true, verb: 'stabs', with: (w) => `his ${w}` },
  'flanged head': { sharp: 0.22, area: 1.5, verb: 'bashes', with: (w) => `his ${w}` },
  flat: { sharp: 0, area: 8, verb: 'strikes', with: (w) => `the flat of his ${w}` },
  pommel: { sharp: 0, area: 5, verb: 'strikes', with: (w) => `the pommel of his ${w}` },
  handle: { sharp: 0, area: 4, verb: 'strikes', with: (w) => `the handle of his ${w}` },
  hand: { sharp: 0, area: 8, verb: 'punches', with: (w) => `his ${w}` },
  // v0.9a shield bashes: the board spreads the blow (a shove more than a blow); a buckler's boss is a steel fist
  shield: { sharp: 0, area: 60, verb: 'bashes', with: (w) => `his ${w}` },
  // v0.9c a crossbow bolt (a square-headed point)
  bolt: { sharp: 1, area: 0.12, point: true, verb: 'shoots', with: () => 'a crossbow bolt' },
  // v0.11 a giant's club head (wide, blunt, enormous mass behind it)
  club: { sharp: 0, area: 30, verb: 'clubs', with: (w) => `his ${w}` },
  // v0.11 a war arrow (a needle bodkin: a little wider than a bolt's head, lighter behind it)
  arrow: { sharp: 1, area: 0.14, point: true, verb: 'shoots', with: () => 'an arrow' },
  boss: { sharp: 0, area: 7, verb: 'punches', with: (w) => `the boss of his ${w}` },
  foot: { sharp: 0, area: 25, verb: 'kicks', with: (w) => `his ${w}` },
  limb: { sharp: 0, area: 35, verb: 'strikes', with: (w) => `his ${w}` },
  // v0.12 a giant scorpion's sting (a curved spike of horn behind a heavy tail)
  sting: { sharp: 1, area: 0.25, point: true, verb: 'stings', with: () => 'his sting' },
  // v0.12b a rhinoceros horn: a blunt spike with two tonnes behind it
  horn: { sharp: 0.5, area: 3, point: true, verb: 'gores', with: () => 'its horn' },
  // v0.13 a raptor's jaws: rows of serrated, curved teeth (they tear more than they cut)
  bite: { sharp: 0.75, area: 2, maxE: 80, concuss: 0.2, verb: 'bites', with: () => 'its jaws' },
  ground: { sharp: 0, area: 20, verb: 'slams', with: () => 'the ground' }, // a fall (FallDmg in sim.js)
};

const rank = (state) => (state === 'severed' ? 5 : SEVERITY[state] ?? 0);
const upgrade = (layer, state) => { if (rank(state) > rank(layer.state)) layer.state = state; };

// The effective mass behind a strike: the weapon and part of the arm swinging it, or the striking
// limb with part of the body. The struck part brings part of the body behind it too.
function strikerMass(striker) {
  const u = striker.userData;
  if (u.weapon) { const w = u.owner.weapon; return w.bodies.reduce((m, b) => m + b.mass, 0) + 1.5; }
  return striker.mass * 2.0;
}

// resolve one contact. hit = { attacker, victim, striker, struck, feature, speed, slide, point }
// returns { effects, text, energy } and records the wound on the victim
export function resolveHit(hit, opts = {}) {
  const { attacker, victim, struck, feature } = hit;
  const F = FEATURES[feature] || FEATURES.limb;
  const partKey = struck.userData.part, part = victim.health.parts[partKey];
  if (!part || part.severed) return null;
  const ms = opts.strikerMass ?? strikerMass(hit.striker), mt = struck.mass * (opts.targetK ?? 2.5);
  const mEff = 1 / (1 / ms + 1 / mt);
  // kinetic energy of the closing motion, or (better, when the contact's impulse was gathered) the
  // energy a perfectly inelastic impact with that momentum transfer dissipates: E = ½·J·v
  const Ekin = 0.5 * mEff * hit.speed * hit.speed;
  // The gathered impulse undercounts a blade: in the solver the weapon is two light bodies on a 70 N·m
  // grip, so the blade at its sweet spot reacts like ~0.3 kg and is knocked aside within a step (median
  // 10 J for sword cuts arriving at 13 m/s). A real cut at the centre of percussion delivers most of the
  // weapon's closing energy. So at least `transfer` of the closing kinetic energy is counted (v0.5b).
  let E = hit.impulse != null ? Math.min(Ekin, Math.max(0.5 * hit.impulse * hit.speed, (hit.striker.userData.weapon ? (F.sharp >= 1 ? DMG.edgeTransfer : DMG.transfer) : 0) * Ekin)) : Ekin;
  if (F.maxE) E = Math.min(E, F.maxE); // v0.13 a bite is a squeeze of the jaws, not the whole head's momentum
  E *= opts.energyK ?? 1; // v0.11 special gear: an empowered weapon's power x what glowing armour lets through
  if (F.sharp && !F.point) E *= 1 + 0.15 * Math.min((hit.slide ?? 0) / Math.max(hit.speed, 0.1), 2);
  const energy = E;
  let sharp = F.sharp, area = opts.area ? opts.area : F.area; // (v0.9a: a blow through a shield gives its own area)
  const effects = [];
  let deflectedBy = null, stoppedBy = null, severed = false, organDone = false;
  // the organ a strike reaches depends on where it lands (left / right of the part's centre)
  const side = hit.point ? vdot(qrot(qconj(struck.q), vsub(hit.point, struck.pos)), v3(1, 0, 0)) : 0;
  const organs = part.layers.filter((l) => l.organ);
  // (v0.12b a small organ deep in a big part, a beast's brain in its skull: only blows near the part's centre line reach it)
  const off = part.organR && hit.point ? (() => { const l = qrot(qconj(struck.q), vsub(hit.point, struck.pos)); const a = (struck.shape && struck.shape.axis) || v3(0, 1, 0); return vlen(vsub(l, vscale(a, vdot(l, a)))); })() : 0;
  const organ = organs.length && !(part.organR && off > part.organR) ? organs[Math.min(organs.length - 1, Math.floor(((side > 0 ? 0.25 : 0.75) + (hit.organJitter ?? 0)) * organs.length))] : null;

  for (const layer of part.layers) {
    if (E < 0.05) break;
    if (layer.organ && (layer !== organ || organDone)) continue;
    const m = MATERIALS[layer.mat];
    if (sharp > 0) {
      // plate: a blade or point arriving at a slant skids off
      if (m.rigid && (hit.slide ?? 0) > 2.0 * hit.speed) { deflectedBy = layer; sharp = 0; E *= 0.35; area = Math.max(area, 3) * m.spread; continue; }
      const already = layer.state === 'cut' || layer.state === 'broken' && layer.mat === 'bone';
      const cost = m.cut * layer.t * (F.point ? m.pierce : 1) / sharp * (already ? 0.2 : 1);
      if (E >= cost) {
        E -= cost;
        const st = layer.mat === 'bone' ? 'broken' : layer.organ ? 'ruptured' : 'cut';
        upgrade(layer, st); effects.push({ layer, effect: layer.mat === 'bone' ? 'cutbone' : 'through' });
        if (layer.organ) organDone = true;
        continue;
      }
      // the cut stops in this layer
      if (E > 0.35 * cost) {
        if (layer.armor) { if (m.rigid) upgrade(layer, 'dented'); else upgrade(layer, 'torn'); effects.push({ layer, effect: m.rigid ? 'dent' : 'tearArmor' }); }
        else if (layer.mat === 'bone') { upgrade(layer, 'bruised'); effects.push({ layer, effect: 'chip' }); }
        else { upgrade(layer, layer.organ ? 'ruptured' : 'torn'); effects.push({ layer, effect: 'tear' }); if (layer.organ) organDone = true; }
      }
      if (layer.armor) stoppedBy = layer;
      sharp = 0; E *= 0.6; area = Math.max(area, 2) * m.spread;
      continue;
    }
    // blunt
    const d = E / area;
    if (layer.armor) {
      if (m.rigid && E > 40) { upgrade(layer, 'dented'); effects.push({ layer, effect: 'dent' }); }
    } else if (layer.mat === 'bone') {
      const conc = Math.min(2.5, Math.max(0.4, 4 / area));
      if (E * conc > layer.breakJ) { upgrade(layer, 'broken'); effects.push({ layer, effect: 'fracture' }); }
      else if (E * conc > 0.4 * layer.breakJ) { upgrade(layer, 'bruised'); effects.push({ layer, effect: 'bruise' }); }
    } else if (d > m.tear) { upgrade(layer, layer.organ ? 'ruptured' : 'torn'); effects.push({ layer, effect: layer.organ ? 'tearOrgan' : 'tear' }); if (layer.organ) organDone = true; }
    else if (d > m.bruise) { upgrade(layer, 'bruised'); effects.push({ layer, effect: 'bruise' }); if (layer.organ) organDone = true; }
    E *= 1 - m.absorb; area *= m.spread;
  }
  // an edge that went through the bone of a limb, with energy to spare, takes it off
  if (part.limb && F.sharp >= 1 && !F.point && sharp > 0 && effects.some((e) => e.effect === 'cutbone') && E > 4) { part.severed = true; severed = true; }

  if (!effects.length && (!(deflectedBy || stoppedBy) || energy < 3)) return { effects, energy, text: null };
  const wound = { t: hit.t ?? 0, by: hit.ground ? 'a fall' : attacker.name, part: partKey, feature, energy, effects: effects.map((e) => `${e.layer.name}:${e.effect}`), severed };
  victim.health.wounds.push(wound);
  return { effects, energy, severed, deflectedBy, stoppedBy, text: describe(hit, F, effects, deflectedBy, stoppedBy, severed) };
}

// Dwarf Fortress style: "Urist slashes Domas in the left upper arm with his iron arming sword,
// tearing the muscle and chipping the bone!"
const PHRASE = {
  through: (l) => (l.armor ? `tearing through the ${l.name}` : l.mat === 'skin' ? `tearing the ${l.name}` : `tearing apart the ${l.name}`),
  tear: (l) => `tearing the ${l.name}`,
  tearArmor: (l) => `tearing the ${l.name}`,
  dent: (l) => `denting the ${l.name}`,
  bruise: (l) => `bruising the ${l.name}`,
  chip: (l) => `chipping the ${l.name}`,
  cutbone: (l) => `cutting through the ${l.name}`,
  fracture: (l) => (l.name === 'skull' ? 'fracturing the skull' : `fracturing the ${l.name}`),
  tearOrgan: (l) => `tearing the ${l.name}`,
};
function describe(hit, F, effects, deflectedBy, stoppedBy, severed) {
  const a = hit.attacker, v = hit.victim, where = PART_NAMES[hit.struck.userData.part];
  const weaponName = hit.striker.userData.bolt ? 'bolt' : hit.striker.userData.weapon ? a.weapon.def.name : hit.striker.userData.shield ? a.shield.def.name : PART_NAMES[hit.striker.userData.part];
  let s = hit.ground ? `${v.name} ${hit.speed > 4 ? 'slams' : 'falls on'} his ${where} ${hit.speed > 4 ? 'into' : 'on'} the ground` : `${a.name} ${F.verb} ${v.name} in the ${where} with ${F.with(weaponName)}`;
  if (deflectedBy && !effects.length) return hit.quiet ? null : `${s}, but the attack glances away from ${v.name}'s ${deflectedBy.name}!`;
  const armorOnly = effects.every((e) => e.layer.armor);
  // skin, fat and muscle all torn through reads better as one wound
  let ph = effects.map((e) => PHRASE[e.effect](e.layer));
  ph = ph.filter((p, i) => ph.indexOf(p) === i);
  const list = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]);
  const tip = F.point ? 'point' : F.sharp >= 1 ? 'edge' : 'blow';
  if (stoppedBy && (!ph.length || armorOnly)) s += (ph.length ? ', ' + list(ph) : '') + `, but the ${stoppedBy.name} stops the ${tip}`;
  else if (stoppedBy) {
    // the armor stopped the cut, but the blow still hurt what is under it
    const verb = { tearing: 'tears', bruising: 'bruises', chipping: 'chips', fracturing: 'fractures', denting: 'dents', cutting: 'cuts' };
    const third = ph.filter((p) => !effects.find((e) => e.layer.armor && PHRASE[e.effect](e.layer) === p)).map((p) => p.replace(/^(\w+)/, (w) => verb[w] || w));
    s += `, but the ${stoppedBy.name} stops the ${tip}! The blow ${list(third)}`;
  } else if (ph.length) s += ', ' + list(ph);
  s += '!';
  if (deflectedBy) s += ` The attack glances off the ${deflectedBy.name}.`;
  if (severed) s += ' The severed part sails off in an arc!';
  return s;
}

// worst state of a layer, for display
export function layerColor(state) {
  return { ok: '#e8e8e8', dented: '#c0c0c0', bruised: '#e8d050', torn: '#f09040', cut: '#f09040', broken: '#ff5040', ruptured: '#ff5040' }[state] || '#e8e8e8';
}
