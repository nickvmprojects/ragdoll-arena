import { SCENARIOS } from '../src/scenarios.js';
const res = [];
for (const imp of [15, 25, 35]) {
  const row = [];
  for (const ang of [0, 90, 180, 270]) {
    let ok = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const A = SCENARIOS.shove(seed, imp, ang);
      for (let i = 0; i < 240 * 5; i++) A.step();
      if (!A.fighters[0].down) ok++;
    }
    row.push(`${['front','left','back','right'][ang/90]}:${ok}/3`);
  }
  res.push(`impulse ${imp} N*s -> ${row.join('  ')}`);
}
console.log(res.join('\n'));
