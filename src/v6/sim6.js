// v0.6 arena: the same world, damage model and log as v0.5, with fighters driven by the Puppet (active ragdoll
// following authored moves) and Brain6. Hit impulses feed the reaction tiers; weapon clashes recoil the blow.
import { World } from '../physics.js';
import { buildBody } from '../body.js';
import { Arena, ROSTER, FallDmg, Bind } from '../sim.js';
import { makeWeapon, weaponSelfCollide, settleGrip, dropWeapon, PART_NAMES } from '../combat.js';
import { makeHealth, MATERIALS } from '../anatomy.js';
import { resolveHit } from '../damage.js';
import { refreshInjury, updateInjury, legsCanStand } from '../injury.js';
import { v3, vlen, vscale, vsub, vadd, vflat, vdot, qrot, makeRng } from '../math.js';
import { Puppet, P6 } from './puppet.js';
import { RIG } from './rig.js';
import { Brain6 } from './brain6.js';

export const DT6 = 1 / 240;
export let WRIST6 = +(typeof process !== 'undefined' && process.env && process.env.WRIST6 || 90);
const HIT_WINDOW = 0.03;
export const YIELD = { on: 1, T: 3 };
export const FREEZE = { on: 1, v: 0.12, w: 0.6, T: 1.0 };
if (typeof process !== 'undefined' && process.env && process.env.FREEZE) Object.assign(FREEZE, JSON.parse(process.env.FREEZE));
export const CONCUSS = { on: 1, minJ: 15, helm: 0.5, dazeJ: 45, koJ: 100 };
export const REACT = { armMass: 2.0, bodyK: 3, vGlitch: 40, clashMass: 1.5, parryBrace: 2.5, oblique: 0.5 };

// v0.8 group fights: two sides, each alternating sword and mace kits (Urist's and Domas's), warm vs cool colours
const K_SWORD = { weapon: 'sword', armor: 'mailPadded', stats: ROSTER[0].stats }, K_MACE = { weapon: 'mace', armor: 'leatherPlate', stats: ROSTER[1].stats };
export const TEAMS = [
  { name: 'the Dawn Company', kits: [K_SWORD, K_MACE], names: ['Urist', 'Kib', 'Mosus', 'Litast', 'Zon', 'Fikod', 'Rigoth', 'Ast', 'Bembul', 'Datan'],
    colors: ['#c9a36b', '#c48a5c', '#d0ae7a', '#b98256', '#cfa060', '#bf9670', '#d4b484', '#b47a4c'], force: ['#4cd964', '#ffd84a', '#ff9f40', '#ff6060', '#f0f080', '#a0ff70', '#ffb0d0', '#ffe0a0'] },
  { name: 'the Iron Pact', kits: [K_MACE, K_SWORD], names: ['Domas', 'Olon', 'Vabok', 'Edem', 'Tosid', 'Sibrek', 'Lokum', 'Iden', 'Momuz', 'Erith'],
    colors: ['#8fa3b8', '#7f98ad', '#98b0c4', '#7290a8', '#8aa8b0', '#9aa0c0', '#7c9cb8', '#a0b4c8'], force: ['#4aa3ff', '#e060e0', '#40e0e0', '#9080ff', '#60c0ff', '#c080ff', '#80ffd0', '#a0c8ff'] },
  { name: 'the Moss Clan', kits: [K_SWORD, K_MACE], names: ['Ingish', 'Nil', 'Udib', 'Thob', 'Rovod', 'Sarvesh', 'Kogan', 'Avuz', 'Meng', 'Tun'],
    colors: ['#8fae78', '#7fa06a', '#9ab884', '#769a62', '#a0b87c', '#88a870', '#94b080', '#7a9c66'], force: ['#9cff5a', '#5aff9c', '#d0ff40', '#40ffb0', '#b8ff80', '#70e070', '#e0ff90', '#60d090'] },
];

export class Fighter6 {
  constructor(world, opts) {
    this.world = world; this.name = opts.name; this.stats = opts.stats; this.color = opts.color;
    this.forceColor = opts.forceColor || opts.color;
    this.body = buildBody(world, { group: opts.group, pos: opts.pos, yaw: opts.yaw, stats: opts.stats });
    this.opponent = null; this.down = false; this.out = false; this.events = [];
    this.stamina = 1; this.fatigueScale = 1;
    this.armor = opts.armor || null;
    this.health = makeHealth(this.armor);
    if (opts.weapon) this.weapon = makeWeapon(world, this, opts.weapon);
    // elbow limits as rotation-vector components: flexion combined with forearm twist needs room in z (v0.6)
    // the wrist stands for every forearm muscle that turns the hand: a 45 N·m wrist could not steer a 1.2-1.8 kg weapon
    // through a 0.2 s blow (it saturated in every swing and the blade lagged 40-60°)
    for (const sd of ['L', 'R']) this.body.joints['wrist' + sd].maxTorque = WRIST6 * (opts.stats.strength ?? 1);
    for (const sd of ['L', 'R']) { const j = this.body.joints['elbow' + sd]; j.limits = { x: [-2.6, 0.1], y: [-1.6, 1.6], z: [-RIG.elbowZ, RIG.elbowZ] }; }
    this.puppet = new Puppet(this);
    this.ctrl = this.puppet; // the renderer and page read ctrl.debug / ctrl.goal
    if (opts.rng) this.brain = new Brain6(this, opts.rng);
    this.cannotStand = () => !legsCanStand(this);
  }
}

export class Arena6 {
  constructor(seed = 1, opts = {}) {
    this.seed = seed; this.rng = makeRng(seed);
    // v0.8b crowd mode: a coarser step (1/120 s) for big battles; everything per step reads this.dt
    this.dt = opts.dt ?? DT6;
    this.world = new World(); this.fighters = []; this.log = []; this.frame = 0;
    if (opts.iters) this.world.iterations = opts.iters;
    // v0.8 group fights: teams = [nA, nB] lines up two sides facing each other (team rosters from TEAMS)
    if (opts.teams) { this.spawnTeams(opts); return; }
    const count = opts.fighters ?? 2;
    const spots = [{ pos: v3(0, 0, -1.4), yaw: 0 }, { pos: v3(0, 0, 1.4), yaw: Math.PI }, { pos: v3(4, 0, -1.4), yaw: 0 }, { pos: v3(4, 0, 1.4), yaw: Math.PI }];
    for (let i = 0; i < count; i++) {
      const r = ROSTER[i], s = spots[i];
      const jit = v3(this.rng.range(-0.3, 0.3), 0, this.rng.range(-0.3, 0.3));
      this.fighters.push(new Fighter6(this.world, {
        name: r.name, stats: r.stats, color: r.color, forceColor: r.forceColor, group: i + 1, armor: opts.noArmor ? null : r.armor,
        weapon: opts.unarmed ? null : r.weapon, rng: opts.noBrain ? null : makeRng(seed * 31 + i * 7),
        pos: v3(s.pos.x + jit.x, 0, s.pos.z + jit.z), yaw: s.yaw + this.rng.range(-0.3, 0.3),
      }));
    }
    this.listen();
    for (let i = 0; i < count; i += 2) if (this.fighters[i + 1]) { this.fighters[i].opponent = this.fighters[i + 1]; this.fighters[i + 1].opponent = this.fighters[i]; }
  }
  listen() {
    this.world.impactListeners.push((c) => this.onImpact(c));
    this.world.impactListeners.push((c, h) => this.recordForce(c, h));
    this.forces = new Map(); this.lastHit = new Map(); this.pending = new Map(); this.pendingClash = new Map(); this.contacts = 0;
  }
  // two lines facing each other across `gap` m, `space` m between neighbours; each side alternates its kits
  spawnTeams(opts) {
    const gap = opts.gap ?? 4.5, space = opts.space ?? 1.7, K = opts.teams.length;
    let gi = 0;
    // v0.8b: three or more sides stand on a circle round the middle, each line facing in (radius so the lines
    // don't touch at the ends and their fronts are gap apart)
    const maxN = Math.max(...opts.teams), R = K <= 2 ? 0 : Math.max(gap / 2 / Math.sin(Math.PI / K), ((maxN - 1) * space / 2 + 2.5) / Math.tan(Math.PI / K));
    for (let t = 0; t < K; t++) {
      const n = opts.teams[t], T = TEAMS[t % TEAMS.length];
      const ang = (2 * Math.PI * t) / K, cx = K <= 2 ? 0 : -R * Math.sin(ang), cz = K <= 2 ? (t === 0 ? -gap / 2 : gap / 2) : -R * Math.cos(ang);
      const yaw = K <= 2 ? (t === 0 ? 0 : Math.PI) : ang, rx = Math.cos(yaw), rz = -Math.sin(yaw); // along the line
      for (let i = 0; i < n; i++) {
        const kit = T.kits[i % T.kits.length], o = (i - (n - 1) / 2) * space;
        const jit = v3(this.rng.range(-0.25, 0.25), 0, this.rng.range(-0.25, 0.25));
        const f = new Fighter6(this.world, {
          name: T.names[i % T.names.length], stats: kit.stats, color: T.colors[i % T.colors.length], forceColor: T.force[i % T.force.length], group: ++gi,
          armor: opts.noArmor ? null : kit.armor, weapon: opts.unarmed ? null : kit.weapon, rng: opts.noBrain ? null : makeRng(this.seed * 31 + gi * 7),
          pos: v3(cx + o * rx + jit.x, 0, cz + o * rz + jit.z), yaw: yaw + this.rng.range(-0.2, 0.2),
        });
        f.team = t; f.arena = this; this.fighters.push(f);
      }
    }
    this.listen();
  }
  teamName(t) { const n = TEAMS[t % TEAMS.length].name; return n[0].toUpperCase() + n.slice(1); }
  foesOf(f) { return this.fighters.filter((o) => o !== f && o.team !== f.team && !o.out); }
  alliesOf(f) { return this.fighters.filter((o) => o !== f && o.team === f.team && !o.out); }
  onImpact(c) {
    let A = c.a, B = c.b;
    const ownerOf = (b) => b.userData.weapon ? (b.userData.owner.weapon.dropped ? null : b.userData.owner) : this.fighters.find((f) => f.body.parts[b.userData.part] === b);
    let fa = ownerOf(A), fb = ownerOf(B);
    if (!fa || !fb || fa === fb) return;
    let swapped = false;
    if (B.userData.weapon && !A.userData.weapon) { [A, B] = [B, A]; [fa, fb] = [fb, fa]; swapped = true; }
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
          this.pendingClash.set(ck, { t0: this.time, fa, fb, J: impulse, speed, nA, pA, pB });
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
    const feature = weaponHit ? this.weaponFeature(A, c) : /hand/.test(A.userData.part) ? 'hand' : /foot|shin/.test(A.userData.part) ? 'foot' : 'limb';
    // direction the victim is pushed: the solver gives +n to c.a
    const dir = (swapped ? 1 : -1) === 1 ? c.n : vscale(c.n, -1);
    const act = fa.puppet.move;
    this.emit({ type: 'impact', attacker: fa, victim: fb, striker: A, struck: B, speed, impulse, contact: c, feature, hidden: true,
      move: act ? act.name : null, phase: act ? act.phase : null, moveId: act ? act.id : null,
      text: `${fa.name} hits ${fb.name} in the ${PART_NAMES[B.userData.part]}: ${speed.toFixed(1)} m/s.` });
    if (weaponHit && act && act.phase === 'active') act.landed = true;
    this.pending.set(key, { t0: this.time, attacker: fa, victim: fb, striker: A, struck: B, feature, speed, slide: c.vt0, point: c.point, impulse, dir });
  }
  settleHits(force = false) {
    for (const [k, c] of this.pendingClash) {
      if (!force && this.time - c.t0 < HIT_WINDOW) continue;
      this.pendingClash.delete(k);
      // the contact impulse can't be more than the weapon's momentum (the solver also holds arms pressing on)
      let J = Math.min(c.J, REACT.clashMass * c.speed);
      // v0.7c: a set parry is braced (forte, arm and body behind it), so it stands against a heavier weapon and the
      // blow is the one knocked aside; contact along the blades (oblique) slides off and passes less of the beat
      // than square contact (reference §15)
      const braced = (f) => { const m = f.puppet.move; return m && m.parry && m.phase !== 'recover' ? REACT.parryBrace : 1; };
      const pA = c.pA * braced(c.fa), pB = c.pB * braced(c.fb);
      if (c.fa.weapon && c.fb.weapon) { const ca = Math.abs(vdot(qrot(c.fa.weapon.bodies[0].q, v3(0, 0, 1)), qrot(c.fb.weapon.bodies[0].q, v3(0, 0, 1)))); J *= 1 - REACT.oblique * ca * ca; }
      const shA = pB / (pA + pB), shB = 1 - shA; // the share of the clash each side takes
      c.fa.puppet.onClash(0, J, c.nA, shA); c.fb.puppet.onClash(0, J, vscale(c.nA, -1), shB);
      this.emit({ type: 'clashJ', a: c.fa.name, b: c.fb.name, J, speed: c.speed, shA, shB, hidden: true });
    }
    for (const [key, h] of this.pending) {
      if (!force && this.time - h.t0 < HIT_WINDOW) continue;
      this.pending.delete(key);
      if (h.ground && FallDmg.perCool && this.time - (this.lastHit.get('gf:' + h.victim.name) ?? -99) < FallDmg.perCool) continue;
      const r = resolveHit({ ...h, t: h.t0 }, h.ground ? { strikerMass: 1e6, targetK: FallDmg.massK } : {});
      if (r && h.ground && r.effects.length && FallDmg.perCool) this.lastHit.set('gf:' + h.victim.name, this.time);
      let tier = null;
      if (!h.ground) {
        // the reaction reads the blow's momentum, not the solver's whole 30 ms impulse (which also holds the
        // attacker's arm pressing on and penetration recovery): capped at (striker + arm behind it) × closing speed
        const mStr = h.striker.userData.weapon ? h.attacker.weapon.bodies.reduce((s, b) => s + b.mass, 0) + REACT.armMass : h.striker.mass * REACT.bodyK;
        h.Jr = Math.min(h.impulse, mStr * Math.max(0, h.speed));
        // bodies bumping (thigh on thigh, trunk on trunk while closing) are pushes the physics already carries, not
        // blows: only weapons, fists and feet call for a reaction (v0.6b: entries made bumps knock fighters down)
        const strikes = h.striker.userData.weapon || /hand|foot/.test(h.striker.userData.part);
        tier = strikes ? h.victim.puppet.onHit(h.Jr, h.dir, h.struck.userData.part, h.striker.userData.weapon ? 'weapon' : 'body') : 'bump';
        if (!strikes) { // a bump pushes both bodies (animated roots take it as velocity) and costs a little footing
          const vp = h.victim.puppet, ap = h.attacker.puppet;
          vp.push(h.Jr, h.dir); ap.push(h.Jr, vscale(h.dir, -1));
          if (vp.anim) vp.drain(P6.stab.pushK * h.Jr / (P6.stab.J * vp.footing()), 'push', h.dir);
          if (ap.anim) ap.drain(P6.stab.pushK * h.Jr / (P6.stab.J * ap.footing()), 'push', vscale(h.dir, -1));
        }
        // a blow that lands stops and comes back (no pressing on through the body)
        const mv = h.attacker.puppet.move;
        if (h.striker.userData.weapon && mv && !mv.parry && mv.phase !== 'recover') h.attacker.puppet.rebase('landed');
        this.emit({ type: 'blow', attacker: h.attacker, victim: h.victim, impulse: h.impulse, Jr: h.Jr, energy: r ? r.energy : 0, tier, part: h.struck.userData.part, hidden: true, weapon: !!h.striker.userData.weapon, speed: h.speed });
      }
      if (r && r.text) {
        const serious = r.severed || r.effects.some((e) => ['fracture', 'cutbone', 'tearOrgan'].includes(e.effect) || (e.effect === 'through' && e.layer.organ));
        this.emit({ type: 'wound', source: h.ground ? 'ground' : h.striker.userData.weapon ? 'weapon' : 'body', attacker: h.attacker, victim: h.victim, part: h.struck.userData.part, energy: r.energy, effects: r.effects, severed: r.severed, text: r.text, cls: serious ? 'bad' : 'hit' });
      }
      if (r && r.severed) this.sever(h.victim, h.struck.userData.part);
      if (r && r.effects.length) { refreshInjury(h.victim); h.victim.puppet.onWound(); }
      // v0.7c concussion: blows to the head add up even through a helmet (it spreads the blow, the brain still shakes);
      // dazed past dazeJ, out past koJ
      if (r && CONCUSS.on && h.struck.userData.part === 'head' && !h.ground && r.energy > CONCUSS.minJ) {
        const v = h.victim, helm = (v.health.parts.head?.layers || []).some((l) => l.armor && MATERIALS[l.mat]?.rigid);
        v.concussJ = (v.concussJ ?? 0) + r.energy * (helm ? CONCUSS.helm : 1);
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
  step() {
    if (this.onStep) this.onStep();
    this.separate();
    for (const f of this.fighters) { if (f.frozen) continue; if (f.brain) f.brain.think(this.dt); this.bindYield(f); f.puppet.update(this.dt); }
    for (const f of this.fighters) { if (f.lyingWas !== f.down) { f.lyingWas = f.down; for (const b of Object.values(f.body.parts)) b.lying = f.down; } if (f.weapon) { const ly = f.down || !!f.weapon.dropped; for (const b of f.weapon.bodies) b.lying = ly; } if (f.frozen) continue; weaponSelfCollide(f); settleGrip(f); }
    this.world.step(this.dt);
    this.measureBind();
    this.groundImpacts();
    this.settleHits();
    for (const [k, fo] of this.forces) if (this.time - fo.t > 0.4) this.forces.delete(k);
    for (const f of this.fighters) updateInjury(f, this.dt, (e) => this.emit(e));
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
        for (const b of Object.values(f.body.parts)) { b.vel = v3(); b.angVel = v3(); b.setKinematic(true); }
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
    const cut = Object.values(J).find((j) => j.b === root);
    if (cut) { this.world.removeJoint(cut); cut.cut = true; }
    const lost = new Set([part]);
    for (let grow = true; grow;) { grow = false; for (const j of Object.values(J)) { const a = j.a.userData.part, b = j.b.userData.part; if (lost.has(a) && !lost.has(b) && P[b] === j.b) { lost.add(b); grow = true; } } }
    f.lost = new Set([...(f.lost ?? []), ...lost]);
    this.loose = (this.loose ?? 0) + 1;
    for (const k of lost) {
      const b = P[k]; if (b.kinematic) b.setKinematic(false);
      b.group = 6000 + this.loose; // a loose piece: hits its former owner, the other fighter and the ground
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
      const d = vsub(vflat(F[k].body.parts.pelvis.pos), vflat(F[i].body.parts.pelvis.pos)), L = vlen(d), sep = P6.stab.sep * (a.hs + b.hs) / 2;
      if (L > sep || L < 1e-6) continue;
      const n = vscale(d, 1 / L), o = (sep - L) / 2;
      a.root.p = vsub(a.root.p, vscale(n, o)); b.root.p = vadd(b.root.p, vscale(n, o));
    }
  }
  get time() { return this.world.time; }
}
// shared with v0.5: force arrows, weapon features, ground impacts, bind measurement, the log
for (const k of ['recordForce', 'weaponFeature', 'groundImpacts', 'measureBind', 'emit']) Arena6.prototype[k] = Arena.prototype[k];

export const SCENARIOS6 = {
  duel: (seed) => new Arena6(seed, { fighters: 2 }),
  '2v1': (seed) => new Arena6(seed, { teams: [2, 1] }),
  '2v2': (seed) => new Arena6(seed, { teams: [2, 2] }),
  '3v3': (seed) => new Arena6(seed, { teams: [3, 3] }),
  '5v5': (seed) => new Arena6(seed, { teams: [5, 5], gap: 6 }),
  '8v8': (seed) => new Arena6(seed, { teams: [8, 8], gap: 7 }),
  '3way': (seed) => new Arena6(seed, { teams: [3, 3, 3], gap: 6 }),
  // crowd mode (1/120 s step) for big battles
  '10v10v10': (seed) => new Arena6(seed, { teams: [10, 10, 10], gap: 8, dt: 1 / 120 }),
  '50v50': (seed) => new Arena6(seed, { teams: [50, 50], gap: 9, space: 1.5, dt: 1 / 120 }),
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
