# Ragdoll Arena — Handoff v0.3a (wounds you can see)

Read HANDOFF_v0.2b.md and INTELLIGENCE_v0.2b.md first (balance history; §3.5 and §4b cover the
Dec 6 balance fixes). This file covers v0.3 part 1.

## Nick's decisions for v0.3 (Dec 6)
- Lethality is part of the realism: clean hits may end a fight quickly.
- Armor and tissue numbers are Claude's estimates; Nick will adjust after watching fights.
  Special armor layers come later, once the basics work.
- The log copies Dwarf Fortress phrasing ("Urist slashes Domas in the left upper arm with his iron
  arming sword, tearing the muscle!").
- Plan: part 1 wounds + layers + body-integrity tab + DF log (this); part 2 injuries affect the body
  (muscle strength, broken bones, nerves, stun, pain, blood loss, consciousness, end conditions);
  part 3 the four-fighter free-for-all.

## What part 1 added
| file | role |
|---|---|
| `src/anatomy.js` | materials (cut, pierce, absorb, spread, bruise, tear), tissue stack per body part (skin, fat, muscle, bone, organs), armor sets, `makeHealth`, severity |
| `src/damage.js` | `resolveHit`: contact → wounds layer by layer, plus the DF-style sentence |
| `src/integrity.js` | the body-integrity tab (tap a part to see its layers) |
| `src/sim.js` | roster armor; impacts gather impulse for 30 ms (`HIT_WINDOW`), then `settleHits` resolves them and emits `wound` events. Raw `impact` events are still emitted (hidden from the log). |
| `tools/damage_table.mjs` | what one clean hit does, by feature × speed × part × armor. Use it to tune. |

**Armor:** Urist mail shirt over padded jacket, no helmet; Domas leather jerkin, steel breastplate and
helmet; Kib full plate over padding; Olon padded jacket only (DESIGN.md's version of "armor swapped").

**Energy:** `E = min(½·m_eff·v², ½·J·v)`, where m_eff is the reduced mass of (weapon + 1.5 kg of arm)
against (struck part × 2.5), v the closing speed and J the impulse gathered over 30 ms. The impulse
cap matters: single-tick closing speeds of 16–21 m/s with tiny impulses (a spinning sword when its
wielder falls) were giving 400–550 J "flat" blows that broke thigh bones.

## What it shows (12 duels × 30 s, seeds 1–12)
- About 5 wound lines per duel; Domas (mace) rarely lands (3 mace hits in 12 duels).
- Hit energies are low compared with real ones: slashes have a median of 5 J (p90 18 J, max 37 J), and flats
  p90 69 J. Real sword cuts are roughly 60–130 J. So most wounds are shallow cuts and bruises, and
  serious wounds are rare. The damage table shows that real-speed blows (10–14 m/s) are lethal. The
  limit is the attack motions (weapon speeds 5–8 m/s at contact), not the damage model.
- Damage does not affect physics yet (part 2), so all balance metrics are unchanged.

## Next
1. Part 2: injuries feed `joint.injuryScale` / `strengthScale`, broken bones go limp, severed parts
   stop working, motor nerves, blunt stun, pain, blood loss, consciousness, end conditions.
2. Faster, more committed strikes (the weapon speed at contact) so clean hits carry real energy,
   checked against the recovery benchmark so balance doesn't regress.
3. Severed parts stay attached physically for now (only the record says severed).
