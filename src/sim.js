// Arena: owns the physics world, the fighters and the event log. Deterministic per seed.
import { World } from './physics.js';
import { buildBody } from './body.js';
import { Controller } from './controller.js';
import { v3, vadd, makeRng, vlen, vsub, vflat, vnorm, vdot, vscale, qrot } from './math.js';
import { makeWeapon, weaponSelfCollide, settleGrip, Brain, updateStamina, PART_NAMES } from './combat.js';
import { makeHealth } from './anatomy.js';
import { resolveHit } from './damage.js';
import { applyStability, staggerHit } from './stability.js';
import { refreshInjury, updateInjury, legsCanStand } from './injury.js';

export const DT = 1 / 240; // physics step (s)
const HIT_WINDOW = 0.03; // s over which an impact's impulse is gathered

export class Fighter {
  constructor(world, opts) {
    this.world = world;
    this.name = opts.name;
    this.stats = opts.stats;
    this.color = opts.color;
    this.forceColor = opts.forceColor || opts.color;
    this.spawnYaw = opts.yaw;
    this.seedPhase = opts.seedPhase ?? 0;
    this.body = buildBody(world, { group: opts.group, pos: opts.pos, yaw: opts.yaw, stats: opts.stats });
    this.ctrl = new Controller(this);
    this.opponent = null;
    this.down = false;
    this.out = false;       // unconscious or fully incapacitated (v0.3)
    this.events = [];
    this.stamina = 1;
    this.fatigueScale = 1;
    this.armor = opts.armor || null;
    this.health = makeHealth(this.armor);
    if (opts.weapon) this.weapon = makeWeapon(world, this, opts.weapon);
    if (opts.rng) this.brain = new Brain(this, opts.rng);
    this.cannotStand = () => !legsCanStand(this);
  }
}

export const ROSTER = [
  { name: 'Urist', weapon: 'sword', armor: 'mailPadded', stats: { mass: 72, height: 0.98, strength: 1.0, agility: 1.15, endurance: 1.0 }, color: '#c9a36b', forceColor: '#4cd964' },
  { name: 'Domas', weapon: 'mace', armor: 'leatherPlate', stats: { mass: 88, height: 1.03, strength: 1.2, agility: 0.9, endurance: 1.1 }, color: '#8fa3b8', forceColor: '#4aa3ff' },
  { name: 'Kib', weapon: 'sword', armor: 'fullPlate', stats: { mass: 75, height: 1.0, strength: 1.05, agility: 1.1, endurance: 1.0 }, color: '#b77d6a', forceColor: '#ff9f40' },
  { name: 'Olon', weapon: 'mace', armor: 'padded', stats: { mass: 84, height: 1.01, strength: 1.15, agility: 0.95, endurance: 1.05 }, color: '#7fa889', forceColor: '#e060e0' },
];

// Binding blades: when the weapons press on each other, the weapon arm gives instead of driving on
// at full strength (a fencer feels the pressure in the bind and stops shoving through it). Without
// this the guards, aimed at each other's faces, pushed the blades together with ~60-120 N for seconds,
// which leaned both fighters over (Nick, Dec 7: "weapons connecting knocks them off balance").
// The muscles still hold the weapon (motorScale floor), so a real blow is still stopped by a parry.
export const Bind = { on: true, F0: 40, min: 0.25, arm: ['shoulderR', 'elbowR', 'wristR'] };
function bindYield(f) {
  if (f.down) return;
  const J = f.body.joints;
  const s = Bind.on ? Math.max(Bind.min, 1 / (1 + (f.bind ?? 0) / Bind.F0)) : 1;
  for (const n of Bind.arm) if (J[n]) J[n].motorScale = s;
  f.bindScale = s;
}
if (typeof process !== 'undefined' && process.env && process.env.BIND) Object.assign(Bind, JSON.parse(process.env.BIND));

// Falls hurt (Nick, Dec 7: "falls also cause damage based on how they fall"). A body part that meets the
// floor faster than `vMin` m/s is a blunt blow from the ground: the impulse over the first few
// milliseconds sets the energy (so the body behind the part counts: a hand catching the whole fall hits
// harder than a hand flopping down), the part's layers and armour decide the wound. Feet and shins are
// left out (they meet the floor on every step; a stamped step is not a fall), shins count above `vSoft`
// (kneeling down is not a fall). Contact speeds above `vMax` are solver glitches, not falls.
// vCap: impact speed counted at most this (a fall from standing height is ~6 m/s; faster is thrashing);
// massK: share of the body behind the part (x part mass). v0.5j: falls hurt more than blows (median 85 J
// vs 13 J); with 6 / 1.5 fall wounds are bruises and dents, real wounds come from blows.
// v0.5k: massK 1.5 -> 1.0, perCool = one hurt per fall per fighter within this many s (was one per limb touching down)
export const FallDmg = { on: true, vCap: 6, massK: 1.0, perCool: 2, vMin: 2.2, vMax: 12, vFoot: Infinity, skip: ['footL', 'footR'], soft: ['shinL', 'shinR'], vSoft: 4, area: 20, cool: 0.4 };
if (typeof process !== 'undefined' && process.env && process.env.FALLDMG) Object.assign(FallDmg, JSON.parse(process.env.FALLDMG));

export class Arena {
  constructor(seed = 1, opts = {}) {
    this.seed = seed;
    this.rng = makeRng(seed);
    this.world = new World();
    this.fighters = [];
    this.log = [];
    this.frame = 0;
    const count = opts.fighters ?? 2;
    const spots = [
      { pos: v3(0, 0, -1.6), yaw: 0 }, { pos: v3(0, 0, 1.6), yaw: Math.PI },
      { pos: v3(4, 0, -1.6), yaw: 0 }, { pos: v3(4, 0, 1.6), yaw: Math.PI },
    ];
    for (let i = 0; i < count; i++) {
      const r = ROSTER[i];
      const s = spots[i];
      const jitter = v3(this.rng.range(-0.3, 0.3), 0, this.rng.range(-0.3, 0.3));
      const f = new Fighter(this.world, {
        name: r.name, stats: r.stats, color: r.color, forceColor: r.forceColor, group: i + 1, armor: opts.noArmor ? null : r.armor,
        weapon: opts.unarmed ? null : r.weapon, rng: opts.noBrain ? null : makeRng(seed * 31 + i * 7),
        pos: v3(s.pos.x + jitter.x, 0, s.pos.z + jitter.z), yaw: s.yaw + this.rng.range(-0.3, 0.3),
        seedPhase: this.rng.range(0, 6.28),
      });
      this.fighters.push(f);
    }
    this.world.impactListeners.push((c) => this.onImpact(c));
    this.world.impactListeners.push((c, h) => this.recordForce(c, h));
    this.forces = new Map(); // force arrows for the overlay: contact forces between fighters
    this.lastHit = new Map();
    this.pending = new Map(); // impacts gathering impulse before their damage is resolved
    this.contacts = 0;
    for (let i = 0; i < count; i += 2) {
      if (this.fighters[i + 1]) { this.fighters[i].opponent = this.fighters[i + 1]; this.fighters[i + 1].opponent = this.fighters[i]; }
    }
  }
  // force overlay: every contact between two fighters pushes both ways (equal and opposite).
  // Each side gets an arrow at the contact point, pointing the way it is pushed, coloured by the
  // fighter who applied the push. Kept for a moment after the contact so it can be seen.
  recordForce(c, h) {
    const ownerOf = (b) => b.userData && (b.userData.weapon ? (b.userData.owner.weapon.dropped ? null : b.userData.owner) : this.fighters.find((f) => f.body.parts[b.userData.part] === b));
    const fa = ownerOf(c.a), fb = ownerOf(c.b);
    if (!fa || !fb || fa === fb) return;
    const J = vadd(vscale(c.n, c.ln), vadd(vscale(c.t1, c.lt1 || 0), vscale(c.t2, c.lt2 || 0)));
    const F = vlen(J) / h; // newtons
    if (F < 30) return;
    const dirA = vscale(J, 1 / vlen(J)); // c.a receives +J, c.b receives -J
    const put = (key, on, by, dir) => {
      const old = this.forces.get(key);
      if (old && this.time - old.t < 0.12 && old.F >= F) return;
      this.forces.set(key, { p: { x: c.point.x, y: c.point.y, z: c.point.z }, dir, F, color: by.forceColor, by: by.name, on: on.name, t: this.time });
    };
    put(c.a.id + '<' + c.b.id, fa, fb, dirA);
    put(c.b.id + '<' + c.a.id, fb, fa, vscale(dirA, -1));
  }
  // every contact between one fighter (body or weapon) and another fighter's body is logged
  onImpact(c) {
    let A = c.a, B = c.b;
    const ownerOf = (b) => b.userData.weapon ? (b.userData.owner.weapon.dropped ? null : b.userData.owner) : this.fighters.find((f) => f.body.parts[b.userData.part] === b);
    let fa = ownerOf(A), fb = ownerOf(B);
    if (!fa || !fb || fa === fb) return;
    // B should be the struck body part (not a weapon), A the striker
    if (B.userData.weapon && !A.userData.weapon) { [A, B] = [B, A]; [fa, fb] = [fb, fa]; }
    const speed = -c.vn0, impulse = c.ln;
    const weaponHit = !!A.userData.weapon;
    if (B.userData.weapon) {
      // weapons that stay in contact touch many times: log a clash only for a real blow, once a second
      const pk = 'parry:' + [fa.name, fb.name].sort().join(':');
      if (speed > 3 && this.time - (this.lastHit.get(pk) ?? -9) > 1.0) {
        this.lastHit.set(pk, this.time);
        this.emit({ type: 'parry', text: `${fa.name}'s ${fa.weapon.def.short} clashes against ${fb.name}'s ${fb.weapon.def.short}.`, cls: 'sys' });
      }
      return;
    }
    const key = A.id + ':' + B.id;
    const pend = this.pending.get(key);
    if (pend) { pend.impulse += impulse; return; }
    if (speed < (weaponHit ? 1.0 : 1.2) && impulse < 3) return;
    if (this.time - (this.lastHit.get(key) ?? -1) < 0.25) return;
    this.lastHit.set(key, this.time);
    // (the impulse of this first step is added when the hit is created below)
    this.contacts++;
    const feature = weaponHit ? this.weaponFeature(A, c) : /hand/.test(A.userData.part) ? 'hand' : /foot|shin/.test(A.userData.part) ? 'foot' : 'limb';
    const what = weaponHit ? `${fa.name}'s ${fa.weapon.def.short} (${feature})` : `${fa.name}'s ${PART_NAMES[A.userData.part]}`;
    // the raw contact, for tools and debugging (not shown in the log)
    this.emit({
      type: 'impact', attacker: fa, victim: fb, striker: A, struck: B, speed, impulse, contact: c, feature, hidden: true,
      text: `${what} strikes ${fb.name} in the ${PART_NAMES[B.userData.part]}: ${speed.toFixed(1)} m/s, ${impulse.toFixed(1)} N·s.`,
    });
    // what it does to the body: the impact's impulse is gathered over a few milliseconds first (one
    // physics step only sees part of it), then resolved (see settleHits)
    this.pending.set(key, { t0: this.time, attacker: fa, victim: fb, striker: A, struck: B, feature, speed, slide: c.vt0, point: c.point, impulse });
  }
  weaponFeature(w, c) {
    const u = w.userData;
    if (u.kind === 'mace') return u.part === 'head' ? (u.owner && u.owner.weapon && u.owner.weapon.def.club ? 'club' : 'flanged head') : 'handle';
    if (u.part === 'hilt') return 'pommel';
    if (u.part === 'shaft' || u.part === 'stock' || u.part === 'prod') return 'handle'; // v0.9b a lance's shaft (v0.9c: the crossbow as a club)
    // which part of the blade: the point, the edge or the flat
    const axis = vnorm(qrot(w.q, v3(0, 0, 1)));
    const along = vdot(vsub(c.point, w.pos), axis);
    const n = c.a === w ? c.n : vscale(c.n, -1);
    if (along > w.shape.hl * 0.85 && Math.abs(vdot(n, axis)) > 0.5) return 'point';
    const edgeDir = qrot(w.q, v3(0, 1, 0)), flatDir = qrot(w.q, v3(1, 0, 0));
    return Math.abs(vdot(n, flatDir)) > Math.abs(vdot(n, edgeDir)) ? 'flat' : 'edge';
  }
  groundImpacts() {
    if (!FallDmg.on) return;
    for (const c of this.world.contacts) {
      const B = c.b && c.b.isGround ? c.a : c.a && c.a.isGround ? c.b : null;
      if (!B || !B.userData || B.userData.weapon || !c.ln) continue;
      const part = B.userData.part, f = part && this.fighters.find((x) => x.body.parts[part] === B);
      if (!f) continue;
      const key = 'g:' + B.id, pend = this.pending.get(key);
      if (pend) { pend.impulse += c.ln; continue; }
      const speed = -(c.vn0 ?? 0);
      const vMin = FallDmg.skip.includes(part) ? FallDmg.vFoot : FallDmg.soft.includes(part) ? FallDmg.vSoft : FallDmg.vMin;
      if (speed < vMin || speed > FallDmg.vMax || this.time - (this.lastHit.get(key) ?? -9) < FallDmg.cool) continue;
      // v0.5k (FallDmg.perCool): one hurt per fall, not one per limb that touches down while thrashing
      if (FallDmg.perCool && this.time - (this.lastHit.get('gf:' + f.name) ?? -99) < FallDmg.perCool) continue;
      this.lastHit.set(key, this.time);
      this.pending.set(key, { t0: this.time, attacker: f, victim: f, striker: B, struck: B, feature: 'ground', ground: true, speed: Math.min(speed, FallDmg.vCap ?? 99), slide: c.vt0, point: c.point, impulse: c.ln });
    }
  }
  settleHits(force = false) {
    for (const [key, h] of this.pending) {
      if (!force && this.time - h.t0 < HIT_WINDOW) continue;
      this.pending.delete(key);
      // v0.5k (FallDmg.perCool): one hurt per fall (the first that does harm), not one per limb that touches down
      if (h.ground && FallDmg.perCool && this.time - (this.lastHit.get('gf:' + h.victim.name) ?? -99) < FallDmg.perCool) continue;
      const r = resolveHit({ ...h, t: h.t0 }, h.ground ? { strikerMass: 1e6, targetK: FallDmg.massK } : {});
      if (r && h.ground && r.effects.length && FallDmg.perCool) this.lastHit.set('gf:' + h.victim.name, this.time);
      if (r && !h.ground) staggerHit(h.victim, r.energy, (e) => this.emit(e));
      if (r && h.ground) (this.fallHits ??= []).push({ t: h.t0, who: h.victim.name, part: h.struck.userData.part, speed: h.speed, energy: r.energy, effects: r.effects.length });
      if (r && r.text) {
        const serious = r.severed || r.effects.some((e) => ['fracture', 'cutbone', 'tearOrgan'].includes(e.effect) || (e.effect === 'through' && e.layer.organ));
        this.emit({ type: 'wound', source: h.ground ? 'ground' : h.striker.userData.weapon ? 'weapon' : 'body', attacker: h.attacker, victim: h.victim, part: h.struck.userData.part, energy: r.energy, effects: r.effects, severed: r.severed, text: r.text, cls: serious ? 'bad' : 'hit' });
      }
      if (r && r.effects.length && !(h.ground && FallDmg.noInjury)) refreshInjury(h.victim);
    }
  }
  // weapon-on-weapon pressure (N) each fighter's weapon feels, smoothed over ~0.1 s (see bindYield)
  measureBind() {
    const F = new Map();
    for (const c of this.world.contacts) {
      const ua = c.a.userData, ub = c.b.userData;
      if (!ua || !ub || !ua.weapon || !ub.weapon || ua.owner === ub.owner || ua.owner.weapon.dropped || ub.owner.weapon.dropped) continue;
      const n = c.ln / (this.dt ?? DT);
      F.set(ua.owner, (F.get(ua.owner) ?? 0) + n); F.set(ub.owner, (F.get(ub.owner) ?? 0) + n);
    }
    const a = (this.dt ?? DT) / 0.1;
    for (const f of this.fighters) f.bind = (f.bind ?? 0) + a * ((F.get(f) ?? 0) - (f.bind ?? 0));
  }
  emit(e) { e.t = this.time; this.log.push(e); if (this.onEvent) this.onEvent(e); }

  step() {
    if (this.onStep) this.onStep();
    for (const f of this.fighters) { if (f.brain) f.brain.think(DT); f.ctrl.update(DT); }
    for (const f of this.fighters) applyStability(f, DT);
    for (const f of this.fighters) { bindYield(f); weaponSelfCollide(f); settleGrip(f); }
    this.world.step(DT);
    this.measureBind();
    this.groundImpacts();
    this.settleHits();
    for (const [k, fo] of this.forces) if (this.time - fo.t > 0.4) this.forces.delete(k);
    for (const f of this.fighters) { updateStamina(f, DT); updateInjury(f, DT, (e) => this.emit(e)); }
    this.frame++;
    for (const f of this.fighters) { while (f.events.length) this.log.push(f.events.shift()); }
  }
  get time() { return this.world.time; }
}
