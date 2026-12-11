// v0.11 special gear (Nick, Dec 11: "special armor that glows and protects characters against damage, but grows
// dimmer by each hit (think shardplates and Gantz suits); special versions of weapons with a much stronger impact,
// that lose power each hit until they are just regular weapons").
//
// Glowing armour (f.aura): a field over the whole body, outside every worn layer. At full charge it takes ~95% of a
// blow's energy and most of its push; each blow it takes costs charge (a fixed part per hit plus the energy it soaked
// up), so it dims hit by hit and finally goes dark (then only the armour underneath is left). Falls cost it a little.
// Empowered weapon (w.charge): its blows carry up to (1 + weaponK) x the energy and (1 + pushK) x the push, and it
// wins clashes; each landed blow costs charge until it is an ordinary weapon. Both are drawn glowing by render.js.
// All of it is applied where a hit settles (sim6 settleHits) through resolveHit's energyK, so the layer model and
// the reactions stay the same code.
export const SPEC = {
  // armour: absorb share = absMin + absK x charge; drain per blow = hitDrain + absorbed J / capJ; push x (1 - pushAbs x charge)
  absMin: 0.3, absK: 0.65, hitDrain: 0.035, capJ: 2400, fallDrain: 0.01, pushAbs: 0.7,
  // weapon: energy x (1 + weaponK x charge), reaction push x (1 + pushK x charge), clash share x (1 + clashK x charge),
  // drain per landed blow = blowDrain + delivered J / wCapJ
  weaponK: 2.2, pushK: 1.6, clashK: 2.0, blowDrain: 0.06, wCapJ: 4000, clashDrain: 0.01,
  colors: { aura: '#7fd8ff', weapon: '#ffb040' },
};
if (typeof process !== 'undefined' && process.env && process.env.SPEC) Object.assign(SPEC, JSON.parse(process.env.SPEC));

// gear options for a side (the page's setup): who gets what
export const GEAR = { none: 'no special gear', armour: 'glowing armour', weapon: 'empowered weapons', both: 'glowing armour + weapons', champ: 'one champion (both)' };
export function gearFor(gear, i) {
  if (!gear || gear === 'none') return {};
  if (gear === 'champ') return i === 0 ? { aura: true, power: true } : {};
  return { aura: gear === 'armour' || gear === 'both', power: gear === 'weapon' || gear === 'both' };
}
export function giveGear(f, g) {
  if (g.aura) f.aura = { charge: 1, name: 'glowing armour', said: 1 };
  if (g.power && f.weapon) { f.weapon.charge = 1; f.weapon.said = 1; }
}
const STEPS = [0.75, 0.5, 0.25];
const word = (c) => (c > 0.5 ? 'dims' : c > 0.25 ? 'flickers' : 'gutters');
// before a hit resolves: the energy factor (weapon power x what the armour lets through) and the push factor
export function preHit(h) {
  let eK = 1, jK = 1, wc = 0, ac = 0;
  const w = h.attacker && h.striker && h.striker.userData && h.striker.userData.weapon ? h.attacker.weapon : null;
  if (w && w.charge > 0) { wc = w.charge; eK *= 1 + SPEC.weaponK * wc; jK *= 1 + SPEC.pushK * wc; }
  const a = h.victim.aura;
  if (a && a.charge > 0) { ac = a.charge; const ab = SPEC.absMin + SPEC.absK * ac; eK *= 1 - ab; jK *= 1 - SPEC.pushAbs * ac; }
  return { eK, jK, wc, ac };
}
// after it resolved (r = resolveHit's result, its energy already scaled by eK): take the charge; return log lines
export function postHit(h, r, k) {
  const out = [];
  const E = r ? r.energy : 0;
  if (k.ac > 0) {
    const a = h.victim.aura, ab = SPEC.absMin + SPEC.absK * k.ac, soaked = E / Math.max(0.05, 1 - ab) * ab;
    a.charge = Math.max(0, a.charge - (h.ground ? SPEC.fallDrain : SPEC.hitDrain + soaked / SPEC.capJ));
    out.push(...announce(a, `${h.victim.name}'s ${a.name}`, 'goes dark'));
  }
  if (k.wc > 0) {
    const w = h.attacker.weapon;
    w.charge = Math.max(0, w.charge - SPEC.blowDrain - E / SPEC.wCapJ);
    out.push(...announce(w, `${h.attacker.name}'s blazing ${w.def.short}`, `fades: it is an ordinary ${w.def.short} now`));
  }
  return out;
}
function announce(o, who, end) {
  if (o.charge <= 0 && o.said > 0) { o.said = 0; return [{ text: `${who} ${end}!`, cls: 'bad' }]; }
  for (const s of STEPS) if (o.charge < s && o.said > s) { o.said = s; return [{ text: `${who} ${word(o.charge)} (${Math.round(o.charge * 100)}%).`, cls: 'sys' }]; }
  return [];
}
// a clash: the empowered weapon wins it (its share of the push goes up), and it costs a little charge
export function clashK(f) {
  const w = f.weapon; if (!w || !(w.charge > 0)) return 1;
  const k = 1 + SPEC.clashK * w.charge; w.charge = Math.max(0, w.charge - SPEC.clashDrain);
  return k;
}
