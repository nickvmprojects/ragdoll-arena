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

## Strikes that land (Dec 6, later)
- Probe finding: swings are fast (weapon tip peaks of 16–34 m/s), but only 15 strikes were thrown in
  12 duels of 30 s, launched ~1.4 m from the target, and they missed by 0.6–1 m. 147 of 172 weapon
  contacts happened outside any attack (guard weapons bumping arms and hands). Most early "wounds"
  came from that.
- `Brain.swingRange` (default 0.85) launches swings from the blade's sweet spot instead of its tip.
  Strikes that land: 17/41 → 26/41 (30 duels). Hit energies: max 37 J → 168 J, mace p90 9 → 48 J.
- Tried and left off: `Brain.stepIn` (step into the blow when the target drifts out of range: fewer
  hits), `Brain.windupScale` (shorter wind-up: no clear change).
- Few attacks overall: fighters who fall stay down, because the get-up fails (0/12 in the shove test:
  4 stuck at the roll from the back, 8 at the press where every arm and leg muscle saturates).
  That is the next fix.

## Get-up findings (Dec 6, later)
- New get-up flags in `GetUp` (all off by default; none made anyone stand): `kp`, `skipPress`,
  `rollKp`/`rollRest`, `pressLeg`, `kneelRel`, `tallKneel` (new upright-on-both-knees stage), `rest`.
- Best combination (`kp 30, skipPress, rollKp 25, rollRest 0.4`) gets 10/12 knocked-down fighters
  to the kneel (was 0 past the press), but 0/12 stand, and the legs thrash more (1.6 vs 0.9).
- What fails: in every stage, almost all arm, hip and knee muscles sit at their torque cap. That
  drains stamina from 0.8 to 0.4 in under a second, which weakens everything further. In the tall
  kneel the pelvis rises to 0.53 m, but the torso never gets upright. Posture targets alone fight
  each other. A get-up probably needs the balance.js approach (contact forces at hands, knees and
  feet → joint torques), not pose targets.
- The standing fighter no longer attacks a downed opponent (`Brain.attackDowned` restores it); it
  waits on guard. Ground attacks remain postponed.

## Next
1. Part 2: injuries feed `joint.injuryScale` / `strengthScale`, broken bones go limp, severed parts
   stop working, motor nerves, blunt stun, pain, blood loss, consciousness, end conditions.
2. Faster, more committed strikes (the weapon speed at contact) so clean hits carry real energy,
   checked against the recovery benchmark so balance doesn't regress.
3. Severed parts stay attached physically for now (only the record says severed).
