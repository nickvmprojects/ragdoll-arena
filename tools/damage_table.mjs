// Damage sanity table: what one clean hit does, by weapon feature, speed, body part and armor.
// No physics: a synthetic contact straight into the part. Use it to tune src/anatomy.js numbers.
// usage: node tools/damage_table.mjs [part] [armorSet]     (defaults: a few of each)
import { makeHealth } from '../src/anatomy.js';
import { resolveHit } from '../src/damage.js';
import { WEAPONS, PART_NAMES } from '../src/combat.js';
import { v3 } from '../src/math.js';

const PART_MASS = { head: 5, chest: 14, abdomen: 9, pelvis: 11, upperArmL: 2, forearmL: 1.3, handL: 0.5, thighL: 8, shinL: 3.5 };
const parts = process.argv[2] ? [process.argv[2]] : ['head', 'chest', 'abdomen', 'upperArmL', 'forearmL', 'thighL'];
const armors = process.argv[3] ? [process.argv[3]] : [null, 'padded', 'mailPadded', 'leatherPlate', 'fullPlate'];
const blows = [
  ['sword', 'edge', [6, 10, 14]], ['sword', 'point', [4, 7, 10]], ['mace', 'flanged head', [6, 10, 14]],
  ['sword', 'flat', [10]], [null, 'hand', [6]],
];
const sevWord = (r) => {
  if (!r || !r.effects.length) return r && (r.deflectedBy || r.stoppedBy) ? 'stopped' : '-';
  if (r.severed) return 'SEVERED';
  const e = r.effects.filter((x) => !x.layer.armor);
  if (!e.length) return 'armor only';
  const deep = e[e.length - 1];
  return `${deep.effect} ${deep.layer.name}`;
};
for (const part of parts) {
  console.log(`\n== ${PART_NAMES[part]} ==`);
  for (const [wk, feat, speeds] of blows) {
    const row = [];
    for (const armor of armors) {
      const cells = speeds.map((spd) => {
        const victim = { name: 'Domas', health: makeHealth(armor) };
        const attacker = { name: 'Urist', weapon: wk ? { def: WEAPONS[wk], bodies: WEAPONS[wk].parts.map((p) => ({ mass: p.mass })) } : null };
        const striker = wk ? { userData: { weapon: true, owner: attacker } } : { userData: { part: 'handR' }, mass: 0.5 };
        const struck = { userData: { part }, mass: PART_MASS[part] ?? 3, q: { x: 0, y: 0, z: 0, w: 1 }, pos: v3() };
        const r = resolveHit({ attacker, victim, striker, struck, feature: feat, speed: spd, slide: 0, point: v3(-0.01, 0, 0) });
        return `${spd}m/s ${r ? r.energy.toFixed(0) : 0}J ${sevWord(r)}`;
      });
      row.push(`${(armor || 'none').padEnd(12)} ${cells.join(' | ')}`);
    }
    console.log(`  ${feat} (${wk || 'fist'})`); for (const r of row) console.log('    ' + r);
  }
}
