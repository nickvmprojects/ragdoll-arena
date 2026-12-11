// v0.11 body types (Nick, Dec 11: "shorter and broad for dwarves, taller and swole for orcs, taller and thin for agile
// elves and so on"). A race only changes the body: height (every part and pose scales with it, so does the reach of
// each blow: moves.js movesFor), mass (heavier for the height = thicker limbs, body.js), relative strength (muscle
// torque per kg-metre, so a big orc is not weaker for his size), agility (walk and turn speed, blow tempo), endurance
// (stamina regen, blow cost) and toughness (skin, fat and muscle thickness, bone strength). Kits (weapon, armour)
// stay separate: any race can carry any kit.
//   height: x a 1.75 m man; mass: kg at that height; str: relative strength; agi, endu, tough: x the human.
//   look: skin (head colour), beard / ears / tusks drawn by render.js.
export const RACES = {
  human: { name: 'human', height: 1.0, mass: 78, str: 1.0, agi: 1.0, endu: 1.0, tough: 1.0, look: {} },
  dwarf: { name: 'dwarf', height: 0.78, mass: 76, str: 1.2, agi: 0.88, endu: 1.4, tough: 1.2, look: { beard: '#7a4a26', skin: '#d8a888' } },
  orc: { name: 'orc', height: 1.12, mass: 118, str: 1.25, agi: 0.95, endu: 1.1, tough: 1.25, aggro: 1.3, look: { skin: '#6f8a4a', tusks: true } },
  elf: { name: 'elf', height: 1.1, mass: 66, str: 0.95, agi: 1.3, endu: 1.1, tough: 0.9, look: { skin: '#f0dcc4', ears: true } },
  // v0.11 a hill giant: 3.3 m, half a tonne, very tough; slow to turn and to swing, but every blow is a club of 14 kg
  giant: { name: 'giant', height: 1.9, mass: 520, str: 1.0, agi: 0.7, endu: 1.6, tough: 3.2, aggro: 3, woundK: 3, look: { skin: '#b89878', beard: '#6a5038' } },
  goblin: { name: 'goblin', height: 0.7, mass: 36, str: 0.95, agi: 1.35, endu: 0.9, tough: 0.85, look: { skin: '#8aa04e', ears: true } },
};
export const RACE_KEYS = Object.keys(RACES);
// a mixed line draws races in this order (so every side gets the same mix)
export const RACE_MIX = ['human', 'dwarf', 'orc', 'elf', 'goblin'];

// a kit's stats on this race's body: height and mass replace the kit's (the kit's small spread around the average man
// stays as a factor), absolute strength = relative strength x mass ratio x height (torque for the same motion grows
// with mass x lever)
export function raceStats(kitStats, race) {
  const R = typeof race === 'string' ? RACES[race] : race;
  if (!R || R.name === 'human') return kitStats;
  const ks = kitStats || { mass: 78, height: 1, strength: 1 };
  const height = (ks.height ?? 1) * R.height, mass = Math.round((ks.mass ?? 78) / 78 * R.mass);
  return { ...ks, height, mass, strength: +((ks.strength ?? 1) * R.str * (mass / (ks.mass ?? 78)) * (height / (ks.height ?? 1))).toFixed(2), agility: R.agi, endurance: R.endu };
}
