// Anatomy and armor: what each body part is made of, from the outside in.
//
// Every body part is a stack of layers: worn armor first, then skin, fat, muscle, bone and (for the
// head and trunk) organs. A strike works its way down the stack (see damage.js).
//
// Material numbers are engineering estimates, meant to be tuned by watching fights:
//  cut     energy (J) an edge needs to cut through 1 cm of the material
//  pierce  multiplier on `cut` for a point (a point concentrates force: cheaper for most materials,
//          but mail rings and plate resist points relatively better than flesh does)
//  absorb  share of the blunt energy reaching this layer that it soaks up (the rest goes deeper)
//  spread  how much a rigid or stiff layer widens the struck area for the layers under it
//  bruise / tear   blunt energy density (J/cm²) that bruises / tears the tissue
//  rigid   plate: a glancing edge or point skids off instead of biting in
export const MATERIALS = {
  // armor
  padded: { name: 'padded jacket', cut: 12, pierce: 0.6, absorb: 0.3, spread: 2.0, armor: true },
  mail: { name: 'mail', cut: 300, pierce: 0.35, absorb: 0.06, spread: 1.6, armor: true },
  leather: { name: 'leather', cut: 45, pierce: 0.8, absorb: 0.15, spread: 2.0, armor: true },
  plate: { name: 'steel', cut: 4000, pierce: 0.7, absorb: 0.15, spread: 4.0, armor: true, rigid: true },
  // tissue
  skin: { name: 'skin', cut: 10, pierce: 0.5, absorb: 0.05, spread: 1, bruise: 1.2, tear: 9 },
  fat: { name: 'fat', cut: 3, pierce: 0.5, absorb: 0.15, spread: 1, bruise: 2.5, tear: 14 },
  muscle: { name: 'muscle', cut: 8, pierce: 0.5, absorb: 0.3, spread: 1, bruise: 3, tear: 16 },
  bone: { name: 'bone', cut: 70, pierce: 1.0, absorb: 0.35, spread: 1.5, bone: true },
  organ: { name: 'organ', cut: 4, pierce: 0.5, absorb: 0.5, spread: 1, bruise: 2, tear: 8, organ: true },
};

// Tissue thickness in cm (average adult man; scaled by nothing yet), bone strength in joules of
// blunt energy that fractures it when delivered over ~4 cm², and the organs under the bone.
// Limb segments can be severed by an edge that cuts through everything.
export const TISSUE = {
  head: { skin: 0.4, fat: 0.2, muscle: 0.3, bone: { name: 'skull', t: 0.7, breakJ: 45 }, organs: ['brain'] },
  chest: { skin: 0.2, fat: 1.2, muscle: 2.0, bone: { name: 'ribs', t: 1.0, breakJ: 40 }, organs: ['left lung', 'right lung', 'heart'] },
  abdomen: { skin: 0.2, fat: 2.0, muscle: 1.5, organs: ['guts', 'liver', 'stomach'] },
  pelvis: { skin: 0.2, fat: 2.0, muscle: 4.0, bone: { name: 'hip bone', t: 2.0, breakJ: 90 } },
  upperArmL: { skin: 0.2, fat: 0.6, muscle: 2.5, bone: { name: 'bone', t: 2.0, breakJ: 55 }, limb: true },
  upperArmR: { skin: 0.2, fat: 0.6, muscle: 2.5, bone: { name: 'bone', t: 2.0, breakJ: 55 }, limb: true },
  forearmL: { skin: 0.2, fat: 0.4, muscle: 2.0, bone: { name: 'bones', t: 1.6, breakJ: 35 }, limb: true },
  forearmR: { skin: 0.2, fat: 0.4, muscle: 2.0, bone: { name: 'bones', t: 1.6, breakJ: 35 }, limb: true },
  handL: { skin: 0.3, fat: 0.2, muscle: 0.6, bone: { name: 'bones', t: 0.8, breakJ: 18 }, limb: true },
  handR: { skin: 0.3, fat: 0.2, muscle: 0.6, bone: { name: 'bones', t: 0.8, breakJ: 18 }, limb: true },
  thighL: { skin: 0.2, fat: 1.0, muscle: 4.5, bone: { name: 'bone', t: 3.0, breakJ: 110 }, limb: true },
  thighR: { skin: 0.2, fat: 1.0, muscle: 4.5, bone: { name: 'bone', t: 3.0, breakJ: 110 }, limb: true },
  shinL: { skin: 0.2, fat: 0.4, muscle: 2.0, bone: { name: 'bones', t: 2.2, breakJ: 60 }, limb: true },
  shinR: { skin: 0.2, fat: 0.4, muscle: 2.0, bone: { name: 'bones', t: 2.2, breakJ: 60 }, limb: true },
  footL: { skin: 0.3, fat: 0.3, muscle: 0.8, bone: { name: 'bones', t: 1.2, breakJ: 30 }, limb: true },
  footR: { skin: 0.3, fat: 0.3, muscle: 0.8, bone: { name: 'bones', t: 1.2, breakJ: 30 }, limb: true },
};

// Worn armor: each item lists its material, thickness (cm) and the parts it covers.
const TORSO = ['chest', 'abdomen', 'pelvis'], UPPER_ARMS = ['upperArmL', 'upperArmR'];
const ARMS = [...UPPER_ARMS, 'forearmL', 'forearmR'], THIGHS = ['thighL', 'thighR'];
const ALL = Object.keys(TISSUE);
export const ARMOR_SETS = {
  // Urist: mail hauberk over a padded jacket, no helmet
  mailPadded: [
    { name: 'padded jacket', mat: 'padded', t: 1.5, covers: [...TORSO, ...ARMS, ...THIGHS] },
    { name: 'mail shirt', mat: 'mail', t: 0.2, covers: [...TORSO, ...UPPER_ARMS, ...THIGHS] },
    // v0.7c (pending Nick's pick): a steel cap, the usual partner of a mail shirt; without it every mace blow to the head ended the duel
    { name: 'steel cap', mat: 'plate', t: 0.08, covers: ['head'] },
  ],
  // Domas: leather jerkin, steel breastplate and helmet
  leatherPlate: [
    { name: 'leather jerkin', mat: 'leather', t: 0.4, covers: [...TORSO, ...UPPER_ARMS] },
    { name: 'steel breastplate', mat: 'plate', t: 0.15, covers: ['chest', 'abdomen'] },
    { name: 'steel helmet', mat: 'plate', t: 0.15, covers: ['head'] },
  ],
  // Kib: full plate over padding
  fullPlate: [
    { name: 'padded jacket', mat: 'padded', t: 1.0, covers: [...TORSO, ...ARMS, ...THIGHS] },
    { name: 'steel plate', mat: 'plate', t: 0.15, covers: ALL.filter((p) => p !== 'head') },
    { name: 'steel helm', mat: 'plate', t: 0.15, covers: ['head'] },
  ],
  // Olon: padded jacket only
  padded: [{ name: 'padded jacket', mat: 'padded', t: 1.5, covers: [...TORSO, ...ARMS, ...THIGHS] }],
};

// Builds a fighter's health record: per part, the layer stack (outermost first) with its state.
// Layer states: 'ok' | 'bruised' | 'dented' | 'torn' (partly cut) | 'cut' (cut through) |
// 'broken' (bone) | 'ruptured' (organ) — plus part.severed.
export function makeHealth(armorSet, opts = {}) {
  const parts = {}, k = opts.tough ?? 1; // v0.11 toughness (races): thicker soft tissue, stronger bones
  for (const [part, t0] of Object.entries(opts.tissue || TISSUE)) {
    const t = k === 1 ? t0 : { ...t0, skin: t0.skin * k, fat: t0.fat * k, muscle: t0.muscle * k, bone: t0.bone && { ...t0.bone, t: t0.bone.t * k, breakJ: t0.bone.breakJ * k } };
    const layers = [];
    const worn = (Array.isArray(armorSet) ? armorSet : ARMOR_SETS[armorSet] || []).filter((a) => a.covers.includes(part));
    for (const a of worn.slice().reverse()) layers.push({ name: a.name, mat: a.mat, t: a.t, state: 'ok', armor: true });
    layers.push({ name: 'skin', mat: 'skin', t: t.skin, state: 'ok' });
    layers.push({ name: 'fat', mat: 'fat', t: t.fat, state: 'ok' });
    layers.push({ name: 'muscle', mat: 'muscle', t: t.muscle, state: 'ok' });
    if (t.bone) layers.push({ name: t.bone.name, mat: 'bone', t: t.bone.t, breakJ: t.bone.breakJ, state: 'ok' });
    for (const o of t.organs || []) layers.push({ name: o, mat: 'organ', t: 2.0, state: 'ok', organ: true });
    parts[part] = { layers, severed: false, limb: !!t.limb, organR: t.organR ?? null };
  }
  return { parts, wounds: [] };
}

// Severity of a layer state, used for the body-integrity colors
export const SEVERITY = { ok: 0, dented: 0, bruised: 1, torn: 2, cut: 2, broken: 3, ruptured: 3 };
export function partSeverity(p) {
  if (p.severed) return 4;
  let s = 0;
  for (const l of p.layers) if (!l.armor) s = Math.max(s, SEVERITY[l.state] ?? 0);
  return s;
}
