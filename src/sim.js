// Arena: owns the physics world, the fighters and the event log. Deterministic per seed.
import { World } from './physics.js';
import { buildBody } from './body.js';
import { Controller } from './controller.js';
import { v3, makeRng, vlen, vsub, vflat } from './math.js';

export const DT = 1 / 240; // physics step (s)

export class Fighter {
  constructor(world, opts) {
    this.world = world;
    this.name = opts.name;
    this.stats = opts.stats;
    this.color = opts.color;
    this.spawnYaw = opts.yaw;
    this.seedPhase = opts.seedPhase ?? 0;
    this.body = buildBody(world, { group: opts.group, pos: opts.pos, yaw: opts.yaw, stats: opts.stats });
    this.ctrl = new Controller(this);
    this.opponent = null;
    this.down = false;
    this.events = [];
  }
}

export const ROSTER = [
  { name: 'Urist', stats: { mass: 72, height: 0.98, strength: 1.0, agility: 1.15 }, color: '#c9a36b' },
  { name: 'Domas', stats: { mass: 88, height: 1.03, strength: 1.2, agility: 0.9 }, color: '#8fa3b8' },
  { name: 'Kib', stats: { mass: 75, height: 1.0, strength: 1.05, agility: 1.1 }, color: '#b77d6a' },
  { name: 'Olon', stats: { mass: 84, height: 1.01, strength: 1.15, agility: 0.95 }, color: '#7fa889' },
];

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
        name: r.name, stats: r.stats, color: r.color, group: i + 1,
        pos: v3(s.pos.x + jitter.x, 0, s.pos.z + jitter.z), yaw: s.yaw + this.rng.range(-0.3, 0.3),
        seedPhase: this.rng.range(0, 6.28),
      });
      this.fighters.push(f);
    }
    for (let i = 0; i < count; i += 2) {
      if (this.fighters[i + 1]) { this.fighters[i].opponent = this.fighters[i + 1]; this.fighters[i + 1].opponent = this.fighters[i]; }
    }
  }
  step() {
    if (this.onStep) this.onStep();
    for (const f of this.fighters) f.ctrl.update(DT);
    this.world.step(DT);
    this.frame++;
    for (const f of this.fighters) { while (f.events.length) this.log.push(f.events.shift()); }
  }
  get time() { return this.world.time; }
}
