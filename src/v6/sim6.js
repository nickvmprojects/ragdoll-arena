// v0.6 arena: the same world, damage model and log as v0.5, with fighters driven by the Puppet (active ragdoll
// following authored moves) and Brain6. Hit impulses feed the reaction tiers; weapon clashes recoil the blow.
import { World } from '../physics.js';
import { buildBody } from '../body.js';
import { Arena, ROSTER, FallDmg, Bind } from '../sim.js';
import { makeWeapon, weaponSelfCollide, settleGrip, dropWeapon, PART_NAMES } from '../combat.js';
import { makeHealth, MATERIALS } from '../anatomy.js';
import { resolveHit, FEATURES } from '../damage.js';
import { refreshInjury, updateInjury, legsCanStand, Injury } from '../injury.js';
import { lim3, v3, vlen, vscale, vsub, vadd, vflat, vdot, qrot, makeRng, clamp } from '../math.js';
import { Puppet, P6 } from './puppet.js';
import { RIG } from './rig.js';
import { Brain6, RANKS } from './brain6.js';
import { makeShield, wearShield, SH } from './shields.js';
import { Bolts, XB } from './ranged.js';
import { RACES, raceStats, RACE_MIX } from './races.js';
import { preHit, postHit, clashK, gearFor, giveGear } from './special.js';
import { layTerrain, makeCrew } from './obstacles.js';
import { Terrain, LANDS, groundH, TER } from './terrain.js';
import { makeCreature, creatureTissue, shellArmor, CREATURES, BeastBrain, PackBrain } from './creatures.js';
import { TISSUE, ARMOR_SETS } from '../anatomy.js';

export const DT6 = 1 / 240;
// v0.16 step tunables for the performance experiments (env STEP6='{"hz":180,"iters":10}'); defaults = v0.15
export const STEP6 = { hz: 240, iters: 14 };
if (typeof process !== 'undefined' && process.env && process.env.STEP6) Object.assign(STEP6, JSON.parse(process.env.STEP6));
export const ARM_MIN = 0.8;
export let WRIST6 = +(typeof process !== 'undefined' && process.env && process.env.WRIST6 || 90);
const HIT_WINDOW = 0.03;
export const YIELD = { on: 1, T: 3 };
export const FREEZE = { on: 1, v: 0.12, w: 0.6, T: 1.0 };
// v0.10 level of detail: a standing fighter with no standing foe within calmD m (checked every `every` s), not hit for
// hitT s and steady, is animated whole (puppet setCalm); a foe within wakeD m, a hit or any move wakes him.
// Decided only from the simulation (never the camera), so a fight plays the same at any zoom.
export const LOD = { on: 1, calmD: 4.5, wakeD: 3.5, hitT: 1.5, stab: 0.85, every: 0.1, slow: 4 };
if (typeof process !== 'undefined' && process.env && process.env.LOD) Object.assign(LOD, JSON.parse(process.env.LOD));
if (typeof process !== 'undefined' && process.env && process.env.FREEZE) Object.assign(FREEZE, JSON.parse(process.env.FREEZE));
export const CONCUSS = { on: 1, minJ: 15, helm: 0.5, dazeJ: 45, koJ: 100 };
export const REACT = { armMass: 2.0, bodyK: 3, vGlitch: 40, clashMass: 1.5, parryBrace: 2.5, oblique: 0.5 };

// v0.8 group fights: two sides, each alternating sword and mace kits (Urist's and Domas's), warm vs cool colours
const K_SWORD = { weapon: 'sword', armor: 'mailPadded', stats: ROSTER[0].stats }, K_MACE = { weapon: 'mace', armor: 'leatherPlate', stats: ROSTER[1].stats };
// v0.9a kits with shields (sword and buckler, mace and round shield, sword or mace behind a great shield)
export const KITS = {
  sword: K_SWORD, mace: K_MACE,
  'sword+buckler': { ...K_SWORD, shield: 'buckler' }, 'sword+round': { ...K_SWORD, shield: 'round' }, 'sword+great': { ...K_SWORD, shield: 'great' },
  'mace+buckler': { ...K_MACE, shield: 'buckler' }, 'mace+round': { ...K_MACE, shield: 'round' }, 'mace+great': { ...K_MACE, shield: 'great' },
  // v0.9b two-handed (no shield): a greatsword in mail, a lance in a padded jacket and steel cap (spearmen were the light troops)
  greatsword: { ...K_SWORD, weapon: 'greatsword' }, lance: { ...K_SWORD, weapon: 'lance', armor: 'padded' },
  // v0.9c a crossbowman in a padded jacket and steel cap (stands behind his line: rear)
  crossbow: { ...K_SWORD, weapon: 'crossbow', armor: 'padded', rear: true },
  // v0.11 an archer (padded jacket and cap, behind his line like the crossbowmen)
  bow: { ...K_SWORD, weapon: 'bow', armor: 'padded', rear: true },
  // v0.11 a hill giant with an oak club, in a hide jerkin
  giant: { ...K_MACE, weapon: 'club', armor: 'padded', race: 'giant' },
  // v0.12 creatures: a centaur lancer and a centaur archer, a scorpion-man with mace and shield, a spider-man with
  // sword and buckler (any kit works on any creature)
  centaur: { ...K_SWORD, weapon: 'lance', armor: 'padded', creature: 'centaur' },
  'centaur+bow': { ...K_SWORD, weapon: 'bow', armor: 'padded', creature: 'centaur', rear: true },
  'centaur+sword': { ...K_SWORD, shield: 'round', creature: 'centaur' },
  scorpion: { ...K_MACE, shield: 'round', creature: 'scorpion' },
  spider: { ...K_SWORD, shield: 'buckler', creature: 'spider' },
  'spider+greatsword': { ...K_SWORD, weapon: 'greatsword', creature: 'spider' },
  // v0.12b a charging rhinoceros (no rider, no weapon: its horn and its weight)
  rhino: { stats: ROSTER[1].stats, weapon: null, armor: null, creature: 'rhino' },
  triceratops: { stats: ROSTER[1].stats, weapon: null, armor: null, creature: 'triceratops' },
  raptor: { stats: ROSTER[1].stats, weapon: null, armor: null, creature: 'raptor' },
};
// kits per side, in line order (v0.9a: a mixed line; opts.kits overrides)
export const LINE_KITS = {
  plain: [[K_SWORD, K_MACE], [K_MACE, K_SWORD], [K_SWORD, K_MACE]],
  // v0.9b every kit so far in one line: lances behind the shields, greatswords on the wings
  mixed: [['sword+round', 'lance', 'greatsword', 'mace+great', 'lance', 'sword+buckler'], ['mace+round', 'lance', 'sword+great', 'greatsword', 'lance', 'mace+buckler'], ['sword+great', 'lance', 'greatsword', 'mace+round', 'lance', 'sword']].map((l) => l.map((k) => KITS[k])),
  // v0.9c the same with two crossbowmen behind each line (6 in front + 2 behind)
  mixedX: [['sword+round', 'lance', 'greatsword', 'mace+great', 'lance', 'sword+buckler', 'crossbow', 'crossbow'], ['mace+round', 'lance', 'sword+great', 'greatsword', 'lance', 'mace+buckler', 'crossbow', 'crossbow'], ['sword+great', 'lance', 'greatsword', 'mace+round', 'lance', 'sword', 'crossbow', 'crossbow']].map((l) => l.map((k) => KITS[k])),
  // v0.11 the same with two archers behind each line; and a line of everything with an archer and a crossbowman
  mixedB: [['sword+round', 'lance', 'greatsword', 'mace+great', 'lance', 'sword+buckler', 'bow', 'bow'], ['mace+round', 'lance', 'sword+great', 'greatsword', 'lance', 'mace+buckler', 'bow', 'bow'], ['sword+great', 'lance', 'greatsword', 'mace+round', 'lance', 'sword', 'bow', 'bow']].map((l) => l.map((k) => KITS[k])),
  mixedXB: [['sword+round', 'lance', 'greatsword', 'mace+great', 'lance', 'sword+buckler', 'bow', 'crossbow'], ['mace+round', 'lance', 'sword+great', 'greatsword', 'lance', 'mace+buckler', 'crossbow', 'bow'], ['sword+great', 'lance', 'greatsword', 'mace+round', 'lance', 'sword', 'bow', 'crossbow']].map((l) => l.map((k) => KITS[k])),
  // v0.9c range test: crossbowmen against swordsmen (opts.kitsBy gives each side its own)
  xbow: [['crossbow'], ['sword']].map((l) => l.map((k) => KITS[k])),
  // v0.12 a mixed bestiary: centaur lancer and archer, scorpion-man, spider-men
  beasts: [['centaur+sword', 'scorpion', 'spider', 'centaur+sword', 'spider+greatsword', 'centaur+bow'], ['scorpion', 'centaur+sword', 'spider', 'centaur+bow', 'rhino', 'spider+greatsword'], ['spider', 'centaur+sword', 'scorpion', 'centaur+sword', 'spider', 'centaur+bow']].map((l) => l.map((k) => KITS[k])),
  swords: [['sword'], ['sword']].map((l) => l.map((k) => KITS[k])),
  shields: [['sword+buckler', 'mace+round', 'sword+great', 'mace', 'sword+round'], ['mace+round', 'sword+great', 'sword+buckler', 'sword', 'mace+great'], ['sword+round', 'mace+buckler', 'mace+great', 'sword', 'mace+round']].map((l) => l.map((k) => KITS[k])),
};
export const TEAMS = [
  { name: 'the Dawn Company', kits: [K_SWORD, K_MACE], names: ['Urist', 'Kib', 'Mosus', 'Litast', 'Zon', 'Fikod', 'Rigoth', 'Ast', 'Bembul', 'Datan'],
    colors: ['#c9a36b', '#c48a5c', '#d0ae7a', '#b98256', '#cfa060', '#bf9670', '#d4b484', '#b47a4c'], force: ['#4cd964', '#ffd84a', '#ff9f40', '#ff6060', '#f0f080', '#a0ff70', '#ffb0d0', '#ffe0a0'] },
  { name: 'the Iron Pact', kits: [K_MACE, K_SWORD], names: ['Domas', 'Olon', 'Vabok', 'Edem', 'Tosid', 'Sibrek', 'Lokum', 'Iden', 'Momuz', 'Erith'],
    colors: ['#8fa3b8', '#7f98ad', '#98b0c4', '#7290a8', '#8aa8b0', '#9aa0c0', '#7c9cb8', '#a0b4c8'], force: ['#4aa3ff', '#e060e0', '#40e0e0', '#9080ff', '#60c0ff', '#c080ff', '#80ffd0', '#a0c8ff'] },
  { name: 'the Moss Clan', kits: [K_SWORD, K_MACE], names: ['Ingish', 'Nil', 'Udib', 'Thob', 'Rovod', 'Sarvesh', 'Kogan', 'Avuz', 'Meng', 'Tun'],
    colors: ['#8fae78', '#7fa06a', '#9ab884', '#769a62', '#a0b87c', '#88a870', '#94b080', '#7a9c66'], force: ['#9cff5a', '#5aff9c', '#d0ff40', '#40ffb0', '#b8ff80', '#70e070', '#e0ff90', '#60d090'] },
  { name: 'the Ember Host', kits: [K_MACE, K_SWORD], names: ['Rakust', 'Ngom', 'Stodir', 'Atir', 'Ushat', 'Mebzuth', 'Kel', 'Zasit', 'Ilral', 'Tobul'],
    colors: ['#b86a6a', '#a85c5c', '#c47878', '#9c5050', '#c06a60', '#b07070', '#c88080', '#a46060'], force: ['#ff5050', '#ff8080', '#ff4090', '#ffa060', '#ff6070', '#e05050', '#ff90a0', '#ff7040'] },
];

export class Fighter6 {
  constructor(world, opts) {
    // v0.11 body types (races.js): the kit's stats on the race's body
    this.race = RACES[opts.race] || RACES.human;
    if (this.race !== RACES.human) opts = { ...opts, stats: raceStats(opts.stats, this.race) };
    this.world = world; this.name = opts.name; this.stats = opts.stats; this.color = opts.color;
    this.forceColor = opts.forceColor || opts.color;
    this.body = buildBody(world, { group: opts.group, pos: opts.pos, yaw: opts.yaw, stats: opts.stats });
    this.opponent = null; this.down = false; this.out = false; this.events = [];
    this.stamina = 1; this.fatigueScale = 1;
    this.armor = opts.armor || null;
    // v0.12 creatures (creatures.js): a man's upper body on an animal body; lifted onto it at once
    const cre = opts.creature && CREATURES[opts.creature];
    if (cre) {
      const lift = cre.pelvisH * this.body.hs - 0.97 * this.body.hs;
      for (const b of Object.values(this.body.parts)) b.pos = v3(b.pos.x, b.pos.y + lift, b.pos.z);
      makeCreature(this, opts.creature);
      const arm = [...(Array.isArray(this.armor) ? this.armor : ARMOR_SETS[this.armor] || []), ...shellArmor(cre)];
      this.health = makeHealth(arm, { tough: this.race.tough, tissue: creatureTissue(cre, TISSUE) });
      this.bloodK = cre.bloodK ?? Math.pow(cre.mass / 78, 0.75); this.woundK = cre.woundK;
      for (const [k, t] of Object.entries(creatureTissue(cre, TISSUE))) if (t.bleedK && this.health.parts[k]) this.health.parts[k].bleedK = t.bleedK;
    } else {
      this.health = makeHealth(this.armor, { tough: this.race.tough });
      if (this.race !== RACES.human) this.bloodK = Math.pow(opts.stats.mass / 78, 0.75);
      if (this.race.woundK) this.woundK = this.race.woundK;
    }
    // v0.11 small bodies (goblins, dwarves): the weapon weighs the same, so the arm and grip keep at least ARM_MIN of a
    // man's strength (a 0.3x goblin grip let a lance spin up into >40 m/s solver glitches)
    const armS = Math.max(ARM_MIN, opts.stats.strength ?? 1);
    if (armS !== (opts.stats.strength ?? 1)) for (const sd of ['L', 'R']) for (const jn of ['shoulder', 'elbow']) this.body.joints[jn + sd].maxTorque *= armS / (opts.stats.strength ?? 1);
    if (opts.weapon) { this.stats = { ...opts.stats, strength: armS }; this.weapon = makeWeapon(world, this, opts.weapon); this.stats = opts.stats; }
    for (const s of ['L', 'R']) this.body.parts['foot' + s].noWeapon = true; // v0.9b (see physics collide)
    // v0.9a a shield on the off hand (never collides with its own wielder or his weapon)
    if (opts.shield) {
      this.stats = { ...opts.stats, strength: armS }; this.shield = makeShield(world, this, opts.shield); this.stats = opts.stats;
      if (this.weapon) for (const b of this.weapon.bodies) { b.noCollide.add(this.shield.body); this.shield.body.noCollide.add(b); }
    }
    // elbow limits as rotation-vector components: flexion combined with forearm twist needs room in z (v0.6)
    // the wrist stands for every forearm muscle that turns the hand: a 45 N·m wrist could not steer a 1.2-1.8 kg weapon
    // through a 0.2 s blow (it saturated in every swing and the blade lagged 40-60°)
    for (const sd of ['L', 'R']) this.body.joints['wrist' + sd].maxTorque = WRIST6 * armS;
    for (const sd of ['L', 'R']) { const j = this.body.joints['elbow' + sd]; j.limits = lim3([-2.6, 0.1], [-1.6, 1.6], [-RIG.elbowZ, RIG.elbowZ]); }
    this.puppet = new Puppet(this);
    if (this.mount) this.mount.place();
    this.ctrl = this.puppet; // the renderer and page read ctrl.debug / ctrl.goal
    if (opts.rng) this.brain = this.creature && this.creature.hunt ? new PackBrain(this, opts.rng) : this.creature && this.creature.beast ? new BeastBrain(this, opts.rng) : new Brain6(this, opts.rng);
    this.cannotStand = this.mount ? () => this.mount.cannotStand() : () => !legsCanStand(this);
  }
}

// v0.10: names repeat past 10 a side; a numeral keeps them apart (the log and the fighter panel go by name)
const ROMAN = ['', '', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
// v0.15 the land every new arena is laid on unless its options say otherwise (page: ?land=, probes: env LAND)
export const LAND = { kind: typeof process !== 'undefined' && process.env && process.env.LAND || 'flat' };
export class Arena6 {
  constructor(seed = 1, opts = {}) {
    this.seed = seed; this.rng = makeRng(seed);
    // v0.8b crowd mode: a coarser step (1/120 s) for big battles; everything per step reads this.dt
    this.dt = opts.dt ?? (STEP6.hz === 240 ? DT6 : 1 / STEP6.hz);
    this.world = new World(); this.fighters = []; this.log = []; this.frame = 0;
    if (opts.iters) this.world.iterations = opts.iters; else if (STEP6.iters !== 14) this.world.iterations = STEP6.iters;
    // v0.8 group fights: teams = [nA, nB] lines up two sides facing each other (team rosters from TEAMS)
    if (opts.teams) { this.spawnTeams(opts); return; }
    const count = opts.fighters ?? 2;
    this.lay(opts, { sides: 2, gap: 2.8, width: 6 });
    const spots = [{ pos: v3(0, 0, -1.4), yaw: 0 }, { pos: v3(0, 0, 1.4), yaw: Math.PI }, { pos: v3(4, 0, -1.4), yaw: 0 }, { pos: v3(4, 0, 1.4), yaw: Math.PI }];
    for (let i = 0; i < count; i++) {
      // v0.9a: opts.kits = ['sword+buckler', 'mace'] gives the duellists other kits (names and stats stay)
      const kk = opts.kits && opts.kits[i] && KITS[opts.kits[i]], r = kk ? { ...ROSTER[i], weapon: kk.weapon, armor: kk.armor, shield: kk.shield } : ROSTER[i], s = spots[i];
      const jit = v3(this.rng.range(-0.3, 0.3), 0, this.rng.range(-0.3, 0.3));
      this.fighters.push(new Fighter6(this.world, {
        race: opts.races && opts.races[i], name: r.name, stats: r.stats, color: r.color, forceColor: r.forceColor, group: i + 1, armor: opts.noArmor ? null : r.armor,
        weapon: opts.unarmed ? null : r.weapon, shield: opts.unarmed ? null : r.shield, rng: opts.noBrain ? null : makeRng(seed * 31 + i * 7),
        pos: this.onGround(s.pos.x + jit.x, s.pos.z + jit.z), yaw: s.yaw + this.rng.range(-0.3, 0.3),
      }));
    }
    this.listen();
    if (opts.terrain) layTerrain(this, opts.terrain, { sides: 2, gap: 2.8, width: 4 });
    for (let i = 0; i < count; i += 2) if (this.fighters[i + 1]) { this.fighters[i].opponent = this.fighters[i + 1]; this.fighters[i + 1].opponent = this.fighters[i]; }
  }
  // v0.15 rugged terrain (terrain.js): the land is made before anyone is placed on it (its own random stream, so a
  // flat field runs exactly as before)
  lay(opts, o) {
    const land = opts.land ?? LAND.kind; // (the page's / probe's choice applies to every scenario)
    this.land = land && land !== 'flat' && LANDS[land] ? land : 'flat';
    if (this.land !== 'flat') this.world.terrain = new Terrain(this.land, this.seed, o);
  }
  onGround(x, z) { return v3(x, groundH(this.world, x, z), z); }
  listen() {
    this.world.impactListeners.push((c) => this.onImpact(c));
    this.world.impactListeners.push((c, h) => this.recordForce(c, h));
    this.forces = new Map(); this.lastHit = new Map(); this.pending = new Map(); this.pendingClash = new Map(); this.pendingBlock = new Map(); this.contacts = 0;
    this.bolts = new Bolts(this);
  }
  // two lines facing each other across `gap` m, `space` m between neighbours; each side alternates its kits
  spawnTeams(opts) {
    const gap = opts.gap ?? 4.5, space = opts.space ?? 1.7, K = opts.teams.length;
    this.front = [];
    let gi = 0;
    // v0.8b: three or more sides stand on a circle round the middle, each line facing in (radius so the lines
    // don't touch at the ends and their fronts are gap apart)
    const maxN = Math.max(...opts.teams), R = K <= 2 ? 0 : Math.max(gap / 2 / Math.sin(Math.PI / K), ((maxN - 1) * space / 2 + 2.5) / Math.tan(Math.PI / K));
    this.lay(opts, { sides: K, gap, width: (Math.ceil(maxN / Math.max(1, opts.ranks ?? 1)) - 1) * space + 3, radius: R });
    for (let t = 0; t < K; t++) {
      const n = opts.teams[t], T = TEAMS[t % TEAMS.length];
      const ang = (2 * Math.PI * t) / K, cx = K <= 2 ? 0 : -R * Math.sin(ang), cz = K <= 2 ? (t === 0 ? -gap / 2 : gap / 2) : -R * Math.cos(ang);
      const yaw = K <= 2 ? (t === 0 ? 0 : Math.PI) : ang, rx = Math.cos(yaw), rz = -Math.sin(yaw); // along the line
      const LK = opts.sideKitObjs ? opts.sideKitObjs[t] : opts.sideKits ? opts.sideKits[t].map((k) => KITS[k]) : opts.lineKits ? LINE_KITS[opts.lineKits][t % 3] : T.kits;
      // v0.9c rear kits (crossbows) stand XB.rearGap m behind their own line, spread along it
      const kitsN = Array.from({ length: n }, (_, i) => LK[i % LK.length]), nF = kitsN.filter((k) => !k.rear).length, nR = n - nF;
      const bx = Math.sin(yaw), bz = Math.cos(yaw); // facing (the back is -facing)
      let iF = 0, iR = 0;
      // (a side of only rear kits, e.g. all crossbows, stands as a front line: v0.11 fix, perR was 0 -> NaN positions)
      const nFr = nF > 0 ? nF : n, RK = Math.max(1, Math.min(opts.ranks ?? 1, nFr)), perR = Math.ceil(nFr / RK);
      this.front[t] = perR;
      for (let i = 0; i < n; i++) {
        // v0.10 ranks: the front men fill rank 0 first, then rank 1 RANKS.gap m behind, ...; the rear (crossbows) behind all
        const kit = kitsN[i], rear = !!kit.rear && nF > 0;
        let o, back, rank = 0;
        if (rear) { o = (iR++ - (nR - 1) / 2) * space * Math.max(1, perR / Math.max(1, nR)) * 0.7; back = -(opts.rearGap ?? XB.rearGap) - (RK - 1) * RANKS.gap; }
        else { rank = Math.floor(iF / perR); const j = iF++ - rank * perR, cnt = Math.min(perR, nFr - rank * perR); o = (j - (cnt - 1) / 2) * space; back = -rank * RANKS.gap; }
        const jit = v3(this.rng.range(-0.25, 0.25), 0, this.rng.range(-0.25, 0.25));
        const rs = opts.sideRaces && opts.sideRaces[t], race = kit.race || (rs === 'mixed' ? RACE_MIX[i % RACE_MIX.length] : rs) || 'human';
        const bn = kit.creature && CREATURES[kit.creature].names; // (v0.12b beasts have beast names)
        const f = new Fighter6(this.world, {
          race, creature: kit.creature, name: bn ? bn[(i + t * 3) % bn.length] : T.names[i % T.names.length] + (i >= T.names.length ? ' ' + ROMAN[Math.floor(i / T.names.length) + 1] : ''), stats: kit.stats, color: T.colors[i % T.colors.length], forceColor: T.force[i % T.force.length], group: ++gi,
          armor: opts.noArmor ? null : kit.armor, weapon: opts.unarmed ? null : kit.weapon, shield: opts.unarmed ? null : kit.shield, rng: opts.noBrain ? null : makeRng(this.seed * 31 + gi * 7),
          pos: this.onGround(cx + o * rx + back * bx + jit.x, cz + o * rz + back * bz + jit.z), yaw: yaw + this.rng.range(-0.2, 0.2),
        });
        giveGear(f, gearFor(opts.sideGear && opts.sideGear[t], i));
        f.team = t; f.arena = this; f.rear = rear; f.rank = rank; f.reserve = rank > 0; f.idx = this.fighters.length; this.fighters.push(f);
        for (const b of [...Object.values(f.body.parts), ...(f.weapon ? f.weapon.bodies : []), ...(f.shield ? [f.shield.body] : [])]) b.team = t;
      }
    }
    this.listen();
    // v0.11 obstacles in no man's land (or round the middle for 3-4 sides)
    if (opts.terrain) layTerrain(this, opts.terrain, { sides: K, gap, width: (Math.ceil(maxN / Math.max(1, opts.ranks ?? 1)) - 1) * space + 3, radius: R });
  }
  // v0.10 kill counts: the man who put a fighter out of the fight gets the kill (friendly fire counts, and is marked).
  // Out from blood loss: whoever opened the most bleeding; knocked out, killed outright or yielded: the last man to
  // wound him (within KILL.recent s), else whoever did him the most harm. Falls and fall damage credit nobody.
  credit(f) {
    f.credited = true;
    const inj = f.injury, bled = inj && inj.blood < Injury.K.faintBlood && !inj.knockout;
    let k = null;
    if (bled) { const by = new Map(); for (const b of inj.bleeds) if (b.by) by.set(b.by, (by.get(b.by) ?? 0) + b.rate0); k = [...by].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; }
    if (!k && f.lastWoundBy && this.time - f.lastWoundT < KILL.recent) k = f.lastWoundBy;
    if (!k && f.harmBy) k = [...f.harmBy].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    if (!k) k = f.lastWoundBy ?? null;
    f.killedBy = k;
    if (!k) return;
    const ff = k.team != null && k.team === f.team;
    k.kills = (k.kills ?? 0) + 1; if (ff) k.ffKills = (k.ffKills ?? 0) + 1;
    (k.victims ??= []).push(f.name);
    this.emit({ type: 'kill', killer: k, victim: f, ff, who: k.name, text: ff ? `${k.name} has felled his own comrade ${f.name} (friendly fire).` : `${f.name} falls to ${k.name} (${k.kills} ${k.kills === 1 ? 'kill' : 'kills'}).`, cls: ff ? 'bad' : 'kill' });
  }
  emit(e) {
    Arena.prototype.emit.call(this, e);
    // who hurt whom (kill credit): real wounds only (armour alone stopping it is no wound), not falls
    if (e.type === 'wound' && e.victim) e.victim.lastSrc = e.source === 'ground' ? null : e.attacker;
    if (e.type === 'wound' && e.attacker && e.victim && e.source !== 'ground' && e.effects && e.effects.some((x) => !x.layer.armor)) {
      const v = e.victim; v.lastWoundBy = e.attacker; v.lastWoundT = this.time;
      (v.harmBy ??= new Map()).set(e.attacker, (v.harmBy.get(e.attacker) ?? 0) + (e.energy || 1));
    }
  }
  teamName(t) { const n = TEAMS[t % TEAMS.length].name; return n[0].toUpperCase() + n.slice(1); }
  foesOf(f) { return this.fighters.filter((o) => o !== f && o.team !== f.team && !o.out); }
  alliesOf(f) { return this.fighters.filter((o) => o !== f && o.team === f.team && !o.out); }
  onImpact(c) {
    let A = c.a, B = c.b;
    const ownerOf = (b) => b.userData.weapon ? (b.userData.owner.weapon.dropped ? null : b.userData.owner) : b.userData.shield ? (b.userData.owner.shield.dropped ? null : b.userData.owner) : this.fighters.find((f) => f.body.parts[b.userData.part] === b);
    let fa = ownerOf(A), fb = ownerOf(B);
    if (!fa || !fb || fa === fb) return;
    if (A.userData.shield || B.userData.shield) return this.shieldImpact(c, fa, fb);
    let swapped = false;
    if (B.userData.weapon && !A.userData.weapon) { [A, B] = [B, A]; [fa, fb] = [fb, fa]; swapped = true; }
    else if (B.userData.natural && !A.userData.weapon && !A.userData.natural) { [A, B] = [B, A]; [fa, fb] = [fb, fa]; swapped = true; } // (v0.12 the sting strikes)
    const speed = -c.vn0, impulse = c.ln;
    if (B.userData.weapon) {
      // weapon on weapon: a blow that is met recoils (both sides feel it); the log gets one clash a second
      if (speed > 2) { fa.puppet.onClash(speed); fb.puppet.onClash(speed); }
      // the clash's impulse is gathered over the contact (a few steps) and then pushes back through both fighters
      if (speed > 1 && speed < REACT.vGlitch) {
        const ck = 'clash:' + A.id + ':' + B.id, pc = this.pendingClash.get(ck);
        // +n goes to c.a: after the swap above A may be c.b
        const nA = swapped ? vscale(c.n, -1) : c.n;
        if (pc) { pc.J += impulse; pc.speed = Math.max(pc.speed, speed); }
        else {
          // who struck whom: each weapon's momentum into the contact, from its speed there and its effective mass
          // (inertia about the gripping hand / distance², at most its mass). The weaker side is knocked aside.
          const mom = (body, f, n) => {
            const w = f.weapon, hand = f.body.parts['hand' + (f.puppet.wh ?? 'R')];
            const I = w.bodies.reduce((s, b) => s + b.mass * Math.max(0.01, vlen(vsub(b.pos, hand.pos))) ** 2, 0), M = w.bodies.reduce((s, b) => s + b.mass, 0);
            const r = Math.max(0.1, vlen(vsub(c.point, hand.pos)));
            const v = vdot(body.pointVel(vsub(c.point, body.pos)), n);
            return Math.max(0, v) * Math.min(M, I / (r * r)) + 0.05;
          };
          const pA = mom(A, fa, vscale(nA, -1)), pB = mom(B, fb, nA); // each pushes into the other
          this.pendingClash.set(ck, { t0: this.time, fa, fb, J: impulse, speed, nA, pA, pB, point: c.point });
        }
      }
      const pk = 'parry:' + [fa.name, fb.name].sort().join(':');
      if (speed > 3 && this.time - (this.lastHit.get(pk) ?? -9) > 1.0) {
        this.lastHit.set(pk, this.time);
        // (whichever side is parrying: before v0.7c only fb's parry counted)
        let pf = fb, of = fa; if (!(fb.puppet.move && fb.puppet.move.parry) && fa.puppet.move && fa.puppet.move.parry) { pf = fa; of = fb; }
        const mv = pf.puppet.move, by = mv && mv.parry ? `${pf.name} parries ${of.name}'s ${of.weapon.def.short}` : `${fa.name}'s ${fa.weapon.def.short} clashes against ${fb.name}'s ${fb.weapon.def.short}`;
        if (mv && mv.parry && !mv.met) { mv.met = true; mv.metT = mv.t; }
        const om = of.puppet.move;
        this.emit({ type: 'parry', parried: !!(mv && mv.parry), who: pf.name, by: of.name, vsMove: om && !om.parry ? om.name : null, speed, text: `${by}.`, cls: 'sys' });
      }
      return;
    }
    const key = A.id + ':' + B.id;
    const pend = this.pending.get(key);
    if (pend) { pend.impulse += impulse; return; }
    // a closing speed no arm or body can make is a solver glitch (a limb spun up against a joint limit), not a blow
    if (speed > REACT.vGlitch) { this.glitches = (this.glitches ?? 0) + 1; const k = (A.kinematic ? 'K' : '') + (A.userData.weapon ? 'w' : A.userData.part) + '/' + (B.kinematic ? 'K' : '') + (B.userData.weapon ? 'w' : B.userData.part) + (fa.out || fb.out ? ' out' : '') + (fa.down || fb.down ? ' down' : ''); (this.glitchWhy ??= {})[k] = (this.glitchWhy[k] ?? 0) + 1; return; }
    const weaponHit = !!A.userData.weapon;
    if (speed < (weaponHit ? 1.0 : 1.2) && impulse < 3) return;
    if (this.time - (this.lastHit.get(key) ?? -1) < 0.25) return;
    this.lastHit.set(key, this.time);
    this.contacts++;
    const feature = weaponHit ? this.weaponFeature(A, c) : A.userData.natural ? A.userData.natural : /hand/.test(A.userData.part) ? 'hand' : /foot|shin/.test(A.userData.part) ? 'foot' : 'limb';
    // v0.12 a creature's sting only strikes while it strikes (resting on a man it is a bump)
    if (A.userData.natural && !(fa.mount && fa.mount.naturalActive(A))) return;
    // direction the victim is pushed: the solver gives +n to c.a
    const dir = (swapped ? 1 : -1) === 1 ? c.n : vscale(c.n, -1);
    const act = fa.puppet.move;
    this.emit({ type: 'impact', attacker: fa, victim: fb, striker: A, struck: B, speed, impulse, contact: c, feature, hidden: true,
      move: act ? act.name : null, phase: act ? act.phase : null, moveId: act ? act.id : null,
      text: `${fa.name} hits ${fb.name} in the ${PART_NAMES[B.userData.part]}: ${speed.toFixed(1)} m/s.` });
    if (weaponHit && act && act.phase === 'active') act.landed = true;
    // v0.13 a couched lance on a charging centaur: the body's weight is behind the point (braced arm, the horse's chest)
    const couched = A.userData.weapon && fa.puppet.move && fa.puppet.move.charge && fa.creature ? LANCE_CHARGE.mass : 0;
    const riding = A.userData.weapon && fa.brain && fa.brain.lc && fa.brain.lc.state !== 'wheel' && vlen(fa.puppet.root.v) > 2.2;
    if (couched || riding) for (const b of fa.weapon.bodies) b.passT = this.time + 0.5;
    this.pending.set(key, { t0: this.time, attacker: fa, victim: fb, striker: A, struck: B, feature, speed, slide: c.vt0, point: c.point, impulse, dir, couched });
  }
  // v0.9a a contact with a shield. Weapon on shield: a block (the blow stops and rebounds, the shield man's arm and
  // footing take what the board passes on, the board wears). Shield on body while bashing: a blow (a shove with the
  // board). Anything else (a body walking into a shield, shield on shield): a push the physics already carries.
  shieldImpact(c, fa, fb) {
    let S = c.a, O = c.b, fs = fa, fo = fb, nS = c.n; // +n is the push on c.a
    if (!S.userData.shield) { S = c.b; O = c.a; fs = fb; fo = fa; nS = vscale(c.n, -1); }
    const speed = -c.vn0, impulse = c.ln;
    if (speed > REACT.vGlitch) { this.glitches = (this.glitches ?? 0) + 1; const k = 'shield/' + (O.kinematic ? 'K' : '') + (O.userData.weapon ? 'w' : O.userData.shield ? 's' : O.userData.part) + (fs.down ? ' sdown' : '') + (fo.down ? ' odown' : '') + (fs.shield.dropped ? ' dropped' : ''); (this.glitchWhy ??= {})[k] = (this.glitchWhy[k] ?? 0) + 1; return; }
    if (O.userData.weapon) {
      if (speed < 1) return;
      // one block per blow: every contact of his weapon with my board within the window adds to it, and the same pair
      // can't block again for 0.25 s (a mace's handle and head, or a blade sliding across the planks)
      const k = 'block:' + fo.name + ':' + fs.name, pb = this.pendingBlock.get(k);
      if (pb) { pb.J += impulse; pb.speed = Math.max(pb.speed, speed); return; }
      const mv = fo.puppet.move;
      // a blade resting on the board or sliding along it is not a block (the guards touch all the time)
      if (speed < SH.blockV && !(mv && !mv.parry && mv.phase === 'active')) return;
      if (this.time - (this.lastHit.get(k) ?? -9) < 0.25) return;
      this.lastHit.set(k, this.time);
      if (mv && !mv.parry && (mv.phase === 'active' || mv.phase === 'windup') && speed > 2) fo.puppet.rebase('clash');
      const bk = fs.puppet.block; if (bk && !bk.met) { bk.met = true; bk.metT = this.time; }
      const feat = this.weaponFeature(O, c);
      this.pendingBlock.set(k, { t0: this.time, point: c.point, fs, fo, J: impulse, speed, n: nS, sharp: ['edge', 'point'].includes(feat), active: !!(bk && bk.t > bk.T * 0.6), move: mv && !mv.parry ? mv.name : null, moveId: mv ? mv.id : null });
      return;
    }
    // shield on shield: the bodies push, unless one of them is bashing: then the shove goes through the other's board
    // into his footing (a braced great shield stands it best)
    if (O.userData.shield) {
      let A_ = fs, V = fo; if (!(A_.puppet.bash && A_.puppet.bashActive())) { A_ = fo; V = fs; }
      const bs = A_.puppet.bash; if (!bs || !A_.puppet.bashActive() || bs.foe !== V || bs.landed || speed < 0.8) return;
      bs.landed = true;
      const dirV = vflat(A_ === fs ? vscale(nS, -1) : nS), Jr = (A_.shield.def.mass + (A_.shield.def.bash.body ?? SH.bashMass)) * Math.min(speed, 3) * SH.bashK, vp = V.puppet, br = V.shield.def.block.brace;
      vp.push(Jr * 0.6, dirV);
      const tier = vp.anim ? vp.drain(P6.stab.pushK * SH.bashShield * Jr / (br * P6.stab.J * vp.footing()), 'bash', dirV) : null;
      if (vp.move && !vp.move.parry && vp.move.phase === 'windup') vp.rebase('hit');
      this.emit({ type: 'bashHit', attacker: A_, victim: V, Jr, tier, onShield: true, hidden: true });
      this.emit({ type: 'bashShield', text: `${A_.name} slams his ${A_.shield.def.short} into ${V.name}'s ${V.shield.def.short}${tier === 'down' ? ', knocking him over' : tier === 'stagger' ? ', driving him back' : ''}.`, cls: tier ? 'warn' : 'sys' });
      return;
    }
    // the shield's edge or face on a body: a blow only from a bash in its active window
    const bs = fs.puppet.bash;
    if (!bs || !fs.puppet.bashActive() || bs.foe !== fo || bs.landed || speed < 0.8) return;
    const key = S.id + ':' + O.id; if (this.pending.has(key)) { this.pending.get(key).impulse += impulse; return; }
    bs.landed = true;
    this.pending.set(key, { t0: this.time, attacker: fs, victim: fo, striker: S, struck: O, feature: fs.shield.def.boss && fs.shield.kind === 'buckler' ? 'boss' : 'shield', speed, slide: c.vt0, point: c.point, impulse, dir: vscale(nS, -1), bash: true });
    this.emit({ type: 'bash', attacker: fs, victim: fo, speed, part: O.userData.part, hidden: true });
  }
  settleBlocks(force = false) {
    for (const [k, b] of this.pendingBlock) {
      if (!force && this.time - b.t0 < HIT_WINDOW) continue;
      this.pendingBlock.delete(k);
      const { fs, fo } = b, sp = fs.puppet, op = fo.puppet, S = fs.shield && fs.shield.def;
      if (!S) continue;
      const wM = fo.weapon ? fo.weapon.bodies.reduce((s, x) => s + x.mass, 0) : 1;
      const J = Math.min(b.J, (wM + REACT.armMass) * b.speed), E = Math.min(0.5 * J * b.speed, 0.5 * (wM + 1.5) * b.speed * b.speed);
      const brace = S.block.brace * (b.active ? 1.3 : 1), use = Math.max(0.2, sp.limbUse('armL')), dirS = vflat(b.n); // (b.n: the push on the shield, away from the weapon)
      // the shield man: the arm gives (more for a light shield), the body is pushed, footing drains (braced: less)
      sp.dip.armL = Math.max(sp.dip.armL, clamp(J * S.armK / (SH.armJ * use * (fs.stats.strength ?? 1)), 0, 0.8));
      sp.push(J * S.armK * 0.5, dirS);
      if (sp.anim) sp.drain(P6.stab.clashK * SH.blockStab * J / (brace * use * P6.stab.J * sp.footing()), 'block', dirS);
      // the attacker: his blow is stopped and thrown back (a braced great shield throws it back hardest)
      if (fo.weapon && !fo.weapon.dropped && !fo.down) op.onClash(0, J * SH.rebound, vflat(vscale(b.n, -1)), clamp(brace / (1 + brace), 0.4, 0.8));
      const wear = wearShield(fs, E, b.sharp);
      // what the board passes on reaches the arm behind it: a heavy blow on a small shield bruises or breaks the forearm
      // (the mace's old answer to the shield); a big board spreads it over the arm and shoulder
      let armTxt = null;
      if (S.through > 0 && E * S.through > SH.throughMin && fo.weapon) {
        const fore = fs.body.parts.forearmL;
        const r = resolveHit({ attacker: fo, victim: fs, striker: fo.weapon.bodies[fo.weapon.bodies.length - 1], struck: fore, feature: 'limb', speed: b.speed, impulse: null, t: this.time, quiet: true },
          { strikerMass: 2 * E * S.through / Math.max(1, b.speed * b.speed), targetK: 1e6, area: S.throughArea });
        if (r && r.effects.length) {
          refreshInjury(fs); sp.onWound();
          const ph = r.effects.filter((e) => !e.layer.armor).map((e) => e.effect === 'fracture' ? `breaking the ${e.layer.name} of his left forearm` : e.effect === 'bruise' ? `bruising the ${e.layer.name} of his left forearm` : null).filter(Boolean);
          if (ph.length) armTxt = `The blow jars through the ${S.short}, ${ph.filter((p, i) => ph.indexOf(p) === i).join(' and ')}!`;
          this.emit({ type: 'wound', source: 'through', attacker: fo, victim: fs, part: 'forearmL', energy: r.energy, effects: r.effects, text: armTxt, hidden: !armTxt, cls: r.effects.some((e) => e.effect === 'fracture') ? 'bad' : 'hit' });
        }
      }
      sp.blocksMet = (sp.blocksMet ?? 0) + 1; sp.blockJ = (sp.blockJ ?? 0) + J;
      const lk = 'blk:' + fs.name + ':' + fo.name, show = this.time - (this.lastHit.get(lk) ?? -9) > SH.logEvery || wear;
      if (show) this.lastHit.set(lk, this.time);
      this.emit({ type: 'block', who: fs.name, by: fo.name, point: b.point, J, E, speed: b.speed, vsMove: b.move, active: b.active, shield: fs.shield.kind, hidden: !show,
        text: `${fs.name} ${b.active ? 'blocks' : 'takes'} ${fo.name}'s ${fo.weapon ? fo.weapon.def.short : 'blow'} ${b.active ? 'with' : 'on'} his ${S.short}${wear ? ', ' + wear : ''}.`, cls: 'sys' });
    }
  }
  settleHits(force = false) {
    this.settleBlocks(force);
    for (const [k, c] of this.pendingClash) {
      if (!force && this.time - c.t0 < HIT_WINDOW) continue;
      this.pendingClash.delete(k);
      // the contact impulse can't be more than the weapon's momentum (the solver also holds arms pressing on)
      let J = Math.min(c.J, REACT.clashMass * c.speed);
      // v0.7c: a set parry is braced (forte, arm and body behind it), so it stands against a heavier weapon and the
      // blow is the one knocked aside; contact along the blades (oblique) slides off and passes less of the beat
      // than square contact (reference §15)
      const braced = (f) => { const m = f.puppet.move; return m && m.parry && m.phase !== 'recover' ? REACT.parryBrace : 1; };
      const pA = c.pA * braced(c.fa) * clashK(c.fa), pB = c.pB * braced(c.fb) * clashK(c.fb);
      if (c.fa.weapon && c.fb.weapon) { const ca = Math.abs(vdot(qrot(c.fa.weapon.bodies[0].q, v3(0, 0, 1)), qrot(c.fb.weapon.bodies[0].q, v3(0, 0, 1)))); J *= 1 - REACT.oblique * ca * ca; }
      const shA = pB / (pA + pB), shB = 1 - shA; // the share of the clash each side takes
      c.fa.puppet.onClash(0, J, c.nA, shA); c.fb.puppet.onClash(0, J, vscale(c.nA, -1), shB);
      this.emit({ type: 'clashJ', a: c.fa.name, b: c.fb.name, J, speed: c.speed, shA, shB, point: c.point, hidden: true });
    }
    for (const [key, h] of this.pending) {
      if (!force && this.time - h.t0 < HIT_WINDOW) continue;
      this.pending.delete(key);
      if (h.ground && FallDmg.perCool && this.time - (this.lastHit.get('gf:' + h.victim.name) ?? -99) < FallDmg.perCool) continue;
      h.victim.hitT = this.time; if (h.victim.puppet.calm) h.victim.puppet.setCalm(false);
      const sk = preHit(h); // v0.11 special gear
      // v0.15 striking down from above carries the body's weight; striking up at a man above is weaker
      if (this.world.terrain && h.attacker && h.victim && h.attacker !== h.victim && !h.ground && !h.bolt && h.attacker.puppet && h.victim.puppet) {
        const dh = clamp((h.attacker.puppet.gy ?? 0) - (h.victim.puppet.gy ?? 0), -1, 1);
        if (Math.abs(dh) > 0.1) sk.eK = (sk.eK ?? 1) * (dh > 0 ? 1 + TER.highJ * dh : 1 + TER.lowJ * dh);
      }
      const r = resolveHit({ ...h, t: h.t0 }, { ...(h.ground ? { strikerMass: 1e6, targetK: FallDmg.massK } : h.bolt ? { strikerMass: h.boltMass, targetK: 1e4 } : h.couched ? { strikerMass: h.attacker.weapon.bodies.reduce((m, b) => m + b.mass, 0) + 1.5 + h.couched } : {}), energyK: sk.eK });
      if (h.couched && r && h.attacker.brain && h.attacker.brain.lc) h.attacker.brain.lc.hits++;
      if (h.bolt) this.bolts.boltSettled(h, r);
      // v0.12 venom: a sting that got through the skin poisons (injury.js: weakness, then paralysis)
      if (h.feature === 'sting' && r && r.effects.some((e) => !e.layer.armor)) { const vd = h.attacker.creature?.tail?.strike?.venom ?? 0.4; h.victim.venom = Math.min(2, (h.victim.venom ?? 0) + vd); if (!h.victim.venomLogged) { h.victim.venomLogged = true; this.emit({ type: 'injury', who: h.victim.name, text: `Venom burns in ${h.victim.name}'s veins!`, cls: 'bad' }); } }
      if (r && h.ground && r.effects.length && FallDmg.perCool) this.lastHit.set('gf:' + h.victim.name, this.time);
      let tier = null;
      if (!h.ground) {
        // the reaction reads the blow's momentum, not the solver's whole 30 ms impulse (which also holds the
        // attacker's arm pressing on and penetration recovery): capped at (striker + arm behind it) × closing speed
        const mStr = h.bolt ? h.boltMass : h.striker.userData.weapon ? h.attacker.weapon.bodies.reduce((s, b) => s + b.mass, 0) + REACT.armMass : h.striker.userData.shield ? h.attacker.shield.def.mass + (h.attacker.shield.def.bash.body ?? SH.bashMass) : h.striker.mass * REACT.bodyK;
        // (a bash: the board's contact impulse undercounts the body leaning in behind it: its momentum, at most 3 m/s, counts)
        h.Jr = (h.bolt ? mStr * h.speed : h.bash ? mStr * Math.min(h.speed, 3) * SH.bashK : Math.min(h.impulse, mStr * Math.max(0, h.speed))) * sk.jK;
        // bodies bumping (thigh on thigh, trunk on trunk while closing) are pushes the physics already carries, not
        // blows: only weapons, fists and feet call for a reaction (v0.6b: entries made bumps knock fighters down)
        const strikes = h.striker.userData.weapon || h.bash || h.bolt || h.striker.userData.natural || /hand|foot/.test(h.striker.userData.part);
        tier = strikes ? h.victim.puppet.onHit(h.Jr * (h.bash ? SH.bashHit : 1), h.dir, h.struck.userData.part, h.striker.userData.weapon ? 'weapon' : 'body') : 'bump';
        if (h.bolt) this.emit({ type: 'boltHit', attacker: h.attacker, victim: h.victim, part: h.struck.userData.part, tier, energy: r ? r.energy : 0, dist: h.dist, through: !!(r && r.effects.some((e) => !e.layer.armor)), hidden: true });
        if (h.bash) this.emit({ type: 'bashHit', attacker: h.attacker, victim: h.victim, Jr: h.Jr, tier, hidden: true });
        if (!strikes) { // a bump pushes both bodies (animated roots take it as velocity) and costs a little footing
          const vp = h.victim.puppet, ap = h.attacker.puppet;
          // (v0.11 a bump can't pass more than the lighter body's momentum: a giant's animated leg walking into a man
          // gathered a huge solver impulse and threw them both off balance)
          const Jb = Math.min(h.Jr, Math.min(vp.mass, ap.mass) * Math.max(0.5, h.speed));
          vp.push(Jb, h.dir); ap.push(Jb, vscale(h.dir, -1));
          if (vp.anim) vp.drain(P6.stab.pushK * Jb / (P6.stab.J * vp.footing()), 'push', h.dir);
          if (ap.anim) ap.drain(P6.stab.pushK * Jb / (P6.stab.J * ap.footing()), 'push', vscale(h.dir, -1));
        }
        // a blow that lands stops and comes back (no pressing on through the body)
        const mv = h.attacker.puppet.move;
        if (h.striker.userData.weapon && mv && !mv.parry && mv.phase !== 'recover') h.attacker.puppet.rebase('landed');
        this.emit({ type: 'blow', point: h.point, attacker: h.attacker, victim: h.victim, impulse: h.impulse, Jr: h.Jr, energy: r ? r.energy : 0, tier, part: h.struck.userData.part, hidden: true, weapon: !!h.striker.userData.weapon, bash: !!h.bash, speed: h.speed });
      }
      if (r && r.text) {
        const serious = r.severed || r.effects.some((e) => ['fracture', 'cutbone', 'tearOrgan'].includes(e.effect) || (e.effect === 'through' && e.layer.organ));
        this.emit({ type: 'wound', point: h.point, source: h.ground ? 'ground' : h.bolt ? 'bolt' : h.striker.userData.weapon ? 'weapon' : 'body', attacker: h.attacker, victim: h.victim, part: h.struck.userData.part, energy: r.energy, effects: r.effects, severed: r.severed, text: r.text, cls: serious ? 'bad' : 'hit' });
      }
      if (sk.wc > 0 || sk.ac > 0) for (const e of postHit(h, r, sk)) this.emit({ type: 'gear', who: h.victim.name, point: h.point, ...e });
      if (r && r.severed) this.sever(h.victim, h.struck.userData.part);
      if (r && r.effects.length) { refreshInjury(h.victim); h.victim.puppet.onWound(); }
      // v0.7c concussion: blows to the head add up even through a helmet (it spreads the blow, the brain still shakes);
      // dazed past dazeJ, out past koJ
      if (r && CONCUSS.on && h.struck.userData.part === 'head' && !h.ground && r.energy > CONCUSS.minJ) {
        const v = h.victim, helm = (v.health.parts.head?.layers || []).some((l) => l.armor && MATERIALS[l.mat]?.rigid);
        v.concussJ = (v.concussJ ?? 0) + r.energy * (helm ? CONCUSS.helm : 1) * (v.creature?.concussK ?? 1) * (FEATURES[h.feature]?.concuss ?? 1); // (v0.13 jaws closing on a helmet don't ring it like a mace) (v0.12b a rhino's 40 kg skull hardly rings)
        if (!v.injury) refreshInjury(v);
        if (v.concussJ > CONCUSS.dazeJ && !v.injury.dazed) { v.injury.dazed = true; v.injury.daze = 1.5; }
        if (v.concussJ > CONCUSS.koJ && !v.injury.knockout) { v.injury.knockout = true; this.emit({ type: 'concussion', who: v.name, J: v.concussJ, hidden: true }); }
      }
    }
  }
  bindYield(f) {
    if (f.down) { f.bindScale = 1; return; }
    f.bindScale = Bind.on ? Math.max(Bind.min, 1 / (1 + (f.bind ?? 0) / Bind.F0)) : 1;
  }
  // v0.10 reserves step up when their line is short (see RANKS)
  reserves() {
    if (!this.front || this.frame % Math.max(1, Math.round(RANKS.every / this.dt)) !== 0) return;
    for (let t = 0; t < this.front.length; t++) {
      const mine = this.fighters.filter((f) => f.team === t && !f.out);
      const res = mine.filter((f) => f.reserve);
      if (!res.length) continue;
      let need = this.front[t] - mine.filter((f) => !f.reserve && !f.down && !f.rear).length;
      res.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
      for (const f of res) if (need-- > 0) { f.reserve = false; this.emit({ type: 'stepUp', who: f.name, hidden: true }); }
    }
  }
  // v0.10 who is calm (see LOD)
  lod() {
    const n = Math.max(1, Math.round(LOD.every / this.dt));
    if (!LOD.on || this.frame % n !== 0 || this.fighters[0].team == null) return;
    const up = this.fighters.filter((o) => !o.out && !o.down);
    for (const f of this.fighters) {
      const pp = f.puppet;
      if (f.out || f.down || f.frozen || !pp.anim || f.player) { if (pp.calm) pp.setCalm(false); continue; } // (v0.14 never the player's man)
      const me = f.body.parts.pelvis.pos;
      let d = 1e9; for (const o of up) if (o.team !== f.team) { const dx = o.body.parts.pelvis.pos.x - me.x, dz = o.body.parts.pelvis.pos.z - me.z, q = dx * dx + dz * dz; if (q < d) d = q; }
      d = Math.sqrt(d);
      const quiet = this.time - (f.hitT ?? -99) > LOD.hitT && pp.stab > LOD.stab && !pp.calmWake();
      if (pp.calm && (d < LOD.wakeD || !quiet)) pp.setCalm(false);
      else if (!pp.calm && d > LOD.calmD && quiet) pp.setCalm(true);
    }
  }
  step() {
    if (this.onStep) this.onStep();
    this.reserves();
    this.lod();
    if (this.crews) for (const c of this.crews) c.update(this.dt); // v0.13 carried mantlets
    this.separate();
    for (const f of this.fighters) {
      if (f.frozen) continue;
      // v0.10 a calm fighter thinks and moves his rig every LOD.slow-th step (his animated parts carry their velocity between)
      let dt = this.dt;
      if (f.puppet.calm && LOD.slow > 1) { f.calmAcc = (f.calmAcc ?? 0) + dt; if ((this.frame + (f.idx ?? 0)) % LOD.slow) continue; dt = f.calmAcc; }
      f.calmAcc = 0;
      if (f.brain) f.brain.think(dt); this.bindYield(f); f.puppet.update(dt);
    }
    // v0.9c a crossbow that was loosed this step
    for (const f of this.fighters) { const x = f.puppet.xbow; if (x && x.fire) { x.fire = false; if (f.weapon && !f.weapon.dropped) this.bolts.fire(f, this.rng); } }
    for (const f of this.fighters) { if (f.lyingWas !== f.down) { f.lyingWas = f.down; for (const b of Object.values(f.body.parts)) b.lying = f.down || !!b.severedPiece; } if (f.weapon) { const ly = f.down || !!f.weapon.dropped; for (const b of f.weapon.bodies) b.lying = ly; } if (f.shield) f.shield.body.lying = f.down || !!f.shield.dropped; if (f.frozen) continue; weaponSelfCollide(f); settleGrip(f); }
    this.world.step(this.dt);
    this.bolts.step(this.dt);
    this.measureBind();
    this.groundImpacts();
    this.settleHits();
    for (const [k, fo] of this.forces) if (this.time - fo.t > 0.4) this.forces.delete(k);
    for (const f of this.fighters) { tagBleeds(f); updateInjury(f, this.dt, (e) => this.emit(e)); if (f.out && f.outT == null) f.outT = this.time; }
    // v0.7e: a fighter who can't fight on (no hand left to hold a weapon, or legs that can't carry him) yields after
    // a few seconds: crippling cuts decide a duel as surely as a knock-out (Dwarf Fortress: the beaten give up)
    if (YIELD.on) for (const f of this.fighters) {
      if (f.out) continue;
      const pp = f.puppet, noArms = (!f.weapon || f.weapon.dropped) && pp.armRuined('L') && pp.armRuined('R');
      const noLegs = f.down && f.cannotStand();
      f.helplessT = noArms || noLegs ? (f.helplessT ?? 0) + this.dt : 0;
      if (f.helplessT > YIELD.T) {
        f.out = true; f.yielded = true;
        this.emit({ type: 'injury', who: f.name, text: `${f.name} can fight no more and yields.`, cls: 'bad' });
      }
    }
    for (const f of this.fighters) if (f.out && !f.credited) this.credit(f);
    // v0.8: a side with nobody left on his feet and fighting has lost
    // (v0.8b: with three or more sides, each beaten side gets a line; the last side with anyone up wins)
    if (this.fighters[0] && this.fighters[0].arena === this && !this.over) {
      const K = this.teamCount ??= Math.max(...this.fighters.map((f) => f.team)) + 1, live = [];
      this.beaten ??= new Set();
      for (let t = 0; t < K; t++) {
        if (!this.fighters.some((f) => f.team === t && !f.out)) { if (!this.beaten.has(t) && K > 2) this.emit({ type: 'beaten', team: t, text: `${this.teamName(t)} are beaten.`, cls: 'sys' }); this.beaten.add(t); }
        else live.push(t);
      }
      if (live.length <= 1) {
        const w = live[0] ?? -1; this.over = { winner: w, t: this.time };
        const up = this.fighters.filter((f) => f.team === w && !f.out).map((f) => f.name);
        this.emit({ type: 'victory', team: w, text: w < 0 ? 'Nobody is left standing.' : `${this.teamName(w)} win the field (${up.join(', ')} still standing).`, cls: 'sys' });
      }
    }
    // v0.8b (crowds): the out who have come to rest are frozen in place (kinematic, no joints to solve, no muscles)
    if (FREEZE.on && this.frame % 24 === 0) for (const f of this.fighters) {
      if (!f.out || f.frozen) continue;
      const still = Object.values(f.body.parts).every((b) => b.kinematic ? vlen(b.vel) < FREEZE.v : vlen(b.vel) < FREEZE.v && vlen(b.angVel) < FREEZE.w);
      f.stillT = still ? (f.stillT ?? 0) + 24 * this.dt : 0;
      if (f.stillT > FREEZE.T) {
        f.frozen = true;
        for (const b of Object.values(f.body.parts)) { b.vel = v3(); b.angVel = v3(); b.setKinematic(true); b.noWeapon = true; }
        if (f.weapon && !f.weapon.dropped) for (const b of f.weapon.bodies) { b.vel = v3(); b.angVel = v3(); b.setKinematic(true); }
      }
    }
    this.frame++;
    for (const f of this.fighters) while (f.events.length) this.log.push(f.events.shift());
  }
  // v0.7 (Nick: severed parts must come off): the joint into the cut part is removed and the part, with everything
  // beyond it (a cut forearm takes the hand), becomes a loose body. Its joints go slack; a weapon in a cut-off hand
  // falls. The fighter's health marks the whole piece severed, so the injury model, the arms and the legs see it.
  sever(f, part) {
    const P = f.body.parts, J = f.body.joints, root = P[part];
    if (!root || (f.lost && f.lost.has(part))) return;
    if (root.mount) return f.mount.sever(this, part); // v0.12 a creature's leg or tail
    const cut = Object.values(J).find((j) => j.b === root);
    if (cut) { this.world.removeJoint(cut); cut.cut = true; }
    const lost = new Set([part]);
    for (let grow = true; grow;) { grow = false; for (const j of Object.values(J)) { const a = j.a.userData.part, b = j.b.userData.part; if (lost.has(a) && !lost.has(b) && P[b] === j.b) { lost.add(b); grow = true; } } }
    f.lost = new Set([...(f.lost ?? []), ...lost]);
    this.loose = (this.loose ?? 0) + 1;
    for (const k of lost) {
      const b = P[k]; if (b.kinematic) b.setKinematic(false);
      b.group = 6000 + this.loose; // a loose piece: hits its former owner, the other fighter and the ground
      b.lying = true; b.severedPiece = true; // (v0.12 animated feet must not crush it: lying)
      if (f.health.parts[k]) f.health.parts[k].severed = true;
    }
    if (f.weapon && !f.weapon.dropped && lost.has('hand' + (f.puppet.wh ?? 'R'))) dropWeapon(f);
    this.emit({ type: 'sever', who: f.name, part, lost: [...lost], hidden: true });
  }
  // v0.7: two animated lower bodies don't collide with each other; the roots are kept apart instead (and shove a little)
  separate() {
    const F = this.fighters;
    for (let i = 0; i < F.length; i++) for (let k = i + 1; k < F.length; k++) {
      const a = F[i].puppet, b = F[k].puppet; if (!a.anim || !b.anim) continue;
      // v0.12 a creature's long body: the other is kept off the segment from its pelvis to its rear
      if (F[i].mount || F[k].mount) { this.separateMount(F[i], F[k]); continue; }
      const d = vsub(vflat(F[k].body.parts.pelvis.pos), vflat(F[i].body.parts.pelvis.pos)), L = vlen(d), sep = P6.stab.sep * (a.hs + b.hs) / 2;
      if (L > sep || L < 1e-6) continue;
      const n = vscale(d, 1 / L), o = (sep - L) / 2;
      a.root.p = vsub(a.root.p, vscale(n, o)); b.root.p = vadd(b.root.p, vscale(n, o));
    }
  }
  separateMount(A, B) {
    const fp = (f) => f.mount ? f.mount.footprint() : { a: vflat(f.puppet.root.p), b: vflat(f.puppet.root.p), r: P6.stab.sep * f.puppet.hs / 2 };
    const pa = fp(A), pb = fp(B);
    // closest points of the two segments (flat)
    const near = (p, a, b) => { const ab = vsub(b, a), L2 = vdot(ab, ab); const t = L2 > 1e-9 ? clamp(vdot(vsub(p, a), ab) / L2, 0, 1) : 0; return vadd(a, vscale(ab, t)); };
    let best = null;
    for (const [p, a, b, s] of [[pa.a, pb.a, pb.b, 1], [pa.b, pb.a, pb.b, 1], [pb.a, pa.a, pa.b, -1], [pb.b, pa.a, pa.b, -1]]) {
      const q = near(p, a, b), d = vsub(p, q), L = vlen(d);
      if (!best || L < best.L) best = { L, n: L > 1e-6 ? vscale(d, s / L) : v3(1, 0, 0) }; // n: from B toward A
    }
    const sep = pa.r + pb.r;
    if (best.L >= sep) return;
    // the lighter one gives way more
    const ma = A.puppet.mass, mb = B.puppet.mass, o = sep - best.L, ka = mb / (ma + mb);
    A.puppet.root.p = vadd(A.puppet.root.p, vscale(best.n, o * ka));
    B.puppet.root.p = vsub(B.puppet.root.p, vscale(best.n, o * (1 - ka)));
  }
  get time() { return this.world.time; }
}
// shared with v0.5: force arrows, weapon features, ground impacts, bind measurement, the log
for (const k of ['recordForce', 'weaponFeature', 'groundImpacts', 'measureBind']) Arena6.prototype[k] = Arena.prototype[k];
// v0.10: new bleeding sources carry the man whose wound opened them (refreshInjury adds them right after a wound)
export const KILL = { recent: 15 };
function tagBleeds(f) {
  const inj = f.injury; if (!inj) return;
  for (const b of inj.bleeds) if (b.rate0 == null) { b.rate0 = b.rate; b.by = f.lastSrc ?? null; }
}
// v0.10 scenario setter: sides = [{ n, kit }] where kit is a line mix (LINE_KITS) or one kit (KITS)
export const LANCE_CHARGE = { mass: 25 }; // kg behind a couched lance's point in a charge (v0.13)
export const LINE_MIXES = { beasts: 'mixed creatures', mixed: 'every weapon', mixedX: 'every weapon + 2 crossbows', mixedB: 'every weapon + 2 bows', mixedXB: 'every weapon + bow + crossbow', shields: 'shields mix', plain: 'sword and mace' };
export function customArena(seed, sides, ranks = null, terrain = null) {
  const sideKitObjs = sides.map((s, t) => LINE_KITS[s.kit] ? LINE_KITS[s.kit][t % 3] : [KITS[s.kit] || K_SWORD]);
  const M = Math.max(...sides.map((s) => s.n)), N = sides.reduce((a, s) => a + s.n, 0), xb = sides.some((s) => /X$|B$|crossbow|bow/.test(s.kit));
  return new Arena6(seed, { ranks: ranks ?? Math.max(1, Math.ceil(M / 13)), teams: sides.map((s) => s.n), sideRaces: sides.map((s) => s.race || 'human'), sideGear: sides.map((s) => s.gear || 'none'), terrain, gap: M <= 2 ? 4.5 : M <= 5 ? 6 : M <= 12 ? 8 : 9, space: M > 20 ? 1.5 : 1.7, sideKitObjs, dt: N > 18 ? 1 / 120 : undefined, ...(xb && M <= 3 ? { gap: 12 } : {}) });
}

export const SCENARIOS6 = {
  duel: (seed) => new Arena6(seed, { fighters: 2 }),
  '2v1': (seed) => new Arena6(seed, { teams: [2, 1] }),
  '2v2': (seed) => new Arena6(seed, { teams: [2, 2] }),
  '3v3': (seed) => new Arena6(seed, { teams: [3, 3] }),
  '5v5': (seed) => new Arena6(seed, { teams: [5, 5], gap: 6 }),
  '8v8': (seed) => new Arena6(seed, { teams: [8, 8], gap: 7 }),
  // v0.9a shields: mixed lines (sword and buckler, mace and round shield, great shields, some without)
  '5v5s': (seed) => new Arena6(seed, { teams: [5, 5], gap: 6, lineKits: 'shields' }),
  // v0.9b every weapon: shields, lances, greatswords
  '6v6m': (seed) => new Arena6(seed, { teams: [6, 6], gap: 7, lineKits: 'mixed' }),
  // v0.9c crossbows: the all-weapons fight with two crossbowmen behind each line; a range test (2 crossbowmen vs 3
  // swordsmen walking in from 20 m)
  '8v8x': (seed) => new Arena6(seed, { teams: [8, 8], gap: 8, lineKits: 'mixedX' }),
  range: (seed) => new Arena6(seed, { teams: [2, 3], gap: 20, sideKits: [['crossbow'], ['sword']] }),
  // v0.11 bows: 3 archers against 4 swordsmen walking in from 22 m; the all-weapons line with archers
  archery: (seed) => new Arena6(seed, { teams: [3, 4], gap: 22, sideKits: [['bow'], ['sword', 'mace']] }),
  '8v8b': (seed) => new Arena6(seed, { teams: [8, 8], gap: 8, lineKits: 'mixedB' }),
  // v0.11 body types, special gear, four sides
  races: (seed) => new Arena6(seed, { teams: [5, 5], gap: 6, lineKits: 'mixed', sideRaces: ['mixed', 'mixed'] }),
  heroes: (seed) => new Arena6(seed, { teams: [8, 8], gap: 8, lineKits: 'mixedXB', sideGear: ['champ', 'champ'], sideRaces: ['human', 'mixed'] }),
  '4way': (seed) => customArena(seed, [{ n: 12, kit: 'mixedXB', race: 'mixed' }, { n: 12, kit: 'mixed', race: 'dwarf' }, { n: 12, kit: 'mixedB', race: 'elf' }, { n: 12, kit: 'mixed', race: 'orc', gear: 'champ' }], 2, 'ruins'),
  // v0.11 a giant against five men
  giant: (seed) => new Arena6(seed, { teams: [1, 5], gap: 7, sideKits: [['giant'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword']] }),
  // v0.12 creatures
  centaurs: (seed) => new Arena6(seed, { teams: [4, 6], gap: 10, sideKits: [['centaur+sword', 'centaur+bow', 'centaur+sword', 'centaur+bow'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword+great', 'mace+round']] }),
  centaur1: (seed) => new Arena6(seed, { teams: [1, 2], gap: 7, sideKits: [['centaur+sword'], ['sword', 'mace']] }),
  scorpions: (seed) => new Arena6(seed, { teams: [3, 6], gap: 8, sideKits: [['scorpion'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword+great', 'mace+round']] }),
  spiders: (seed) => new Arena6(seed, { teams: [3, 6], gap: 8, sideKits: [['spider', 'spider+greatsword'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword+great', 'mace+round']] }),
  bestiary: (seed) => customArena(seed, [{ n: 6, kit: 'beasts' }, { n: 10, kit: 'mixedB' }]),
  creatureFall: (seed, k = 0) => { const A = new Arena6(seed, { teams: [1, 1], gap: 30, sideKits: [[['centaur+sword', 'scorpion', 'spider'][k]], ['sword']], noBrain: true }); const f = A.fighters[0]; A.onStep = () => { if (Math.abs(A.time - 1) < 0.002) { f.puppet.fall('test', true); for (const b of Object.values(f.body.parts)) if (!b.hidden) b.vel = v3(b.vel.x + 2.5, b.vel.y, b.vel.z); } }; return A; },
  // a scripted blow from a creature at a standing man (args: creature index, move index, distance)
  // v0.12b a charging rhinoceros
  rhino: (seed) => new Arena6(seed, { teams: [1, 5], gap: 12, sideKits: [['rhino'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword+great']] }),
  rhinos: (seed) => new Arena6(seed, { teams: [2, 8], gap: 14, sideKits: [['rhino'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword+great', 'mace+round', 'lance', 'crossbow']] }),
  // v0.13 a carried mantlet: 7 men (3 carry it, 4 behind) walk up on 4 crossbowmen with 2 swordsmen
  pavise: (seed) => { const A = new Arena6(seed, { teams: [7, 6], gap: 20, sideKits: [['sword', 'mace', 'sword', 'mace', 'greatsword', 'sword', 'mace'], ['crossbow', 'crossbow', 'crossbow', 'crossbow', 'sword+round', 'mace']] }); makeCrew(A, 0); return A; },
  pavises: (seed) => customArena(seed, [{ n: 10, kit: 'mixedX' }, { n: 10, kit: 'mixedX' }], null, 'carried'),
  paviseOpen: (seed) => new Arena6(seed, { teams: [7, 6], gap: 20, sideKits: [['sword', 'mace', 'sword', 'mace', 'greatsword', 'sword', 'mace'], ['crossbow', 'crossbow', 'crossbow', 'crossbow', 'sword+round', 'mace']] }),
  // v0.13 dinosaurs
  triceratops: (seed) => new Arena6(seed, { teams: [1, 8], gap: 16, sideKits: [['triceratops'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword+great', 'mace+round', 'lance', 'crossbow']] }),
  raptors: (seed) => new Arena6(seed, { teams: [5, 6], gap: 12, sideKits: [['raptor'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword+buckler', 'crossbow']] }),
  raptor3: (seed) => new Arena6(seed, { teams: [3, 3], gap: 12, sideKits: [['raptor'], ['sword+round', 'mace', 'sword']] }),
  dinos: (seed) => new Arena6(seed, { teams: [5, 10], gap: 15, sideKits: [['triceratops', 'raptor', 'raptor', 'raptor', 'raptor'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword+great', 'mace+round', 'lance', 'crossbow', 'bow', 'sword+buckler']] }),
  raptorWalk: (seed) => { const A = new Arena6(seed, { teams: [1, 1], gap: 30, sideKits: [['raptor'], ['sword']], noBrain: true }); const f = A.fighters[0]; A.onStep = () => { f.puppet.wantV = A.time > 0.5 && A.time < 4 ? v3(0, 0, 1.5) : A.time > 4 && A.time < 6 ? v3(0, 0, 5) : v3(); }; return A; },
  triWalk: (seed) => { const A = new Arena6(seed, { teams: [1, 1], gap: 30, sideKits: [['triceratops'], ['sword']], noBrain: true }); const f = A.fighters[0]; A.onStep = () => { f.puppet.wantV = A.time > 0.5 && A.time < 6 ? v3(0, 0, 1.2) : v3(); }; return A; },
  rhinoWalk: (seed) => { const A = new Arena6(seed, { teams: [1, 1], gap: 30, sideKits: [['rhino'], ['sword']], noBrain: true }); const f = A.fighters[0]; A.onStep = () => { f.puppet.wantV = A.time > 0.5 && A.time < 4 ? v3(0, 0, 1.4) : A.time < 6 ? v3(0, 0, 5) : v3(); f.puppet.rushT = A.time > 4 && A.time < 6 ? 0.1 : 0; }; return A; },
  lancers: (seed) => new Arena6(seed, { teams: [3, 6], gap: 14, sideKits: [['centaur'], ['sword+round', 'lance', 'mace', 'greatsword', 'sword+great', 'mace+round']] }),
  lancerDuel: (seed) => customArena(seed, [{ n: 1, kit: 'centaur' }, { n: 1, kit: 'sword+round' }]),
  stingDuel: (seed) => customArena(seed, [{ n: 1, kit: 'scorpion' }, { n: 1, kit: 'sword+round' }]),
  creatureBlow: (seed, k = 0, mi = 0, dist = 1.4) => {
    const A = new Arena6(seed, { teams: [1, 1], gap: dist, sideKits: [[['centaur+sword', 'scorpion', 'spider', 'sword', 'centaur'][k]], ['sword']], noBrain: true });
    const [c, m] = A.fighters, mvN = ['thrust', 'cutHigh', 'cutLow', 'smash', 'hook', 'low'][mi];
    c.opponent = m; m.opponent = c;
    A.onStep = () => { if (Math.abs(A.time - 1) < 0.002) c.puppet.startMove(mvN, mi === 0 ? 'chest' : 'head'); };
    return A;
  },
  creatureWalk: (seed, k = 0) => { const A = new Arena6(seed, { teams: [1, 1], gap: 30, sideKits: [[['centaur+sword', 'scorpion', 'spider'][k]], ['sword']], noBrain: true }); const f = A.fighters[0]; A.onStep = () => { f.puppet.wantV = A.time > 0.5 && A.time < 4 ? v3(0, 0, 2) : A.time < 6 ? v3(0, 0, 0.6) : v3(); f.puppet.wantYaw = A.time > 4 ? 1.2 : 0; }; return A; },
  // v0.11 obstacles
  ruins: (seed) => new Arena6(seed, { teams: [8, 8], gap: 9, lineKits: 'mixedXB', terrain: 'ruins' }),
  walls: (seed) => new Arena6(seed, { teams: [8, 8], gap: 10, lineKits: 'mixedX', terrain: 'walls' }),
  mantlets: (seed) => new Arena6(seed, { teams: [2, 3], gap: 20, sideKits: [['crossbow'], ['sword']], terrain: 'mantlets' }),
  rangeS: (seed) => new Arena6(seed, { teams: [2, 3], gap: 20, sideKits: [['crossbow'], ['sword+round', 'mace+great', 'sword+buckler']] }),
  rangeP: (seed) => new Arena6(seed, { teams: [2, 3], gap: 20, sideKits: [['crossbow'], ['mace']] }),
  '3way': (seed) => new Arena6(seed, { teams: [3, 3, 3], gap: 6 }),
  // crowd mode (1/120 s step) for big battles
  '10v10v10': (seed) => new Arena6(seed, { teams: [10, 10, 10], gap: 8, dt: 1 / 120 }),
  '50v50': (seed) => new Arena6(seed, { teams: [50, 50], gap: 9, space: 1.6, dt: 1 / 120, ranks: 4 }),
  '50v50line': (seed) => new Arena6(seed, { teams: [50, 50], gap: 9, space: 1.5, dt: 1 / 120 }),
  // v0.10 a 30-a-side all-weapons battle in three ranks with crossbows behind
  '30v30x': (seed) => new Arena6(seed, { teams: [30, 30], gap: 9, dt: 1 / 120, ranks: 3, lineKits: 'mixedX' }),
  stand: (seed) => { const A = new Arena6(seed, { fighters: 2, noBrain: true }); return A; },
  // fighter 0 is knocked over at 1 s (get-up check)
  fallTest: (seed, who = 0) => {
    const A = new Arena6(seed, { fighters: 2, noBrain: true }); A.who = who;
    const f = A.fighters[A.who ?? 0];
    A.onStep = () => { if (Math.abs(A.time - 1) < 0.002) { f.puppet.fall('test'); for (const b of Object.values(f.body.parts)) if (b.pos.y > 1) b.vel = v3(b.vel.x, b.vel.y, b.vel.z - 2.5); } };
    return A;
  },
  walk: (seed) => {
    const A = new Arena6(seed, { fighters: 2, noBrain: true });
    const f = A.fighters[0]; A.fighters[1].opponent = null; f.opponent = null;
    A.onStep = () => { f.puppet.wantV = A.time > 1 && A.time < 4 ? v3(0, 0, 0.8) : v3(); };
    return A;
  },
};
