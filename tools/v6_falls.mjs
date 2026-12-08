// v0.7d: what empties the stability meter. For every meter fall: source, meter before, the drain that emptied it,
// footing at that moment (stepping, mid-blow), body part. Usage: node tools/v6_falls.mjs N SECS [SEED0]
import { Arena6 } from '../src/v6/sim6.js';
import { Puppet } from '../src/v6/puppet.js';
const N = +(process.argv[2] ?? 8), SECS = +(process.argv[3] ?? 40), S0 = +(process.argv[4] ?? 1);
const rows = [];
const od = Puppet.prototype.drain;
Puppet.prototype.drain = function (amount, src, dir) {
  const before = this.stab, down = this.f.down;
  const sp = this.feet.L.step || this.feet.R.step, mv = this.move;
  const r = od.call(this, amount, src, dir);
  if (r === 'down' && !down) rows.push({ src, before: +before.toFixed(2), amount: +amount.toFixed(2), foot: +this.footing().toFixed(2), step: !!sp, move: mv ? (mv.parry ? 'parry' : mv.name + ':' + mv.phase) : '-', dodge: (this.dodge ?? 0) > 0, stag: this.stagger > 0, sinceHit: +(this.f.world.time - (this._hitT ?? -9)).toFixed(2), part: this._lastPart ?? '' });
  return r;
};
const oh = Puppet.prototype.onHitStab;
Puppet.prototype.onHitStab = function (J, dir, part, src) { this._lastPart = part + ':' + J.toFixed(0); this._hitT = this.f.world.time; return oh.call(this, J, dir, part, src); };
for (let s = S0; s < S0 + N; s++) { const A = new Arena6(s, { fighters: 2 }); for (let i = 0; i < SECS * 240; i++) A.step(); }
console.log(JSON.stringify(rows));
