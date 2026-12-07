# Ragdoll Arena — Handoff v0.5d: enter with the blow, clinch, pick-up while lying, duel get-up fixes (Dec 7)

Read HANDOFF_v0.5c.md, INTELLIGENCE_v0.2b.md §4h–4i and REFERENCE_footage.md (PR 4) first.
Branch: `claude/project-thread-j5kgey` (continues PR 6's branch `claude/project-thread-vp0bx2`).
Live build republished (label "v0.5d"). Thread ran ~2.7 h.

## Asks this answers
1. Enter with the blow, then clinch (footage §1, §6, §8, §10). Nick: sparring blows are pulled, keep full force.
2. Duel get-ups: the sit-up stalls; the crouch rocks into a foe standing at the feet.
3. Kneeling weapon pick-up (Brain.fetch was built but off). Weapon dropping on falls was Nick's idea.
Nick's clips 47099_1/_2 attached to this thread are clip 6 parts 1–2, already studied in REFERENCE_footage §10.

## What changed (knobs; defaults on unless said)
- **Enter with the blow** (`combat.js think`, `Brain.enterBlow` true, `Brain.landWait` 0.4). When the plan
  steps in first (deliberate step), the attack now starts while the front foot is in the air: the weapon
  rises to the chamber during the step, and the windup→strike change waits until the foot is down (at most
  `landWait` s longer). The weight drive (`driveBody`) is off while that step is in the air.
  Alone (clinch off): falls 18 vs 20 baseline, attacks 236 vs 205 in 32 duels.
- **Clinch** (`combat.js CLINCH`, `Brain.startClinch/clinchThink`, `makeGrab/releaseGrab`). After a blow,
  with the fighter steady (`mode stand`, capture point in) and the pelvis gap < `enterD` 1.5 m, p = 0.45
  armed / 0.8 unarmed: **reach** (off hand to the foe's weapon wrist, footwork to `gap` 0.5 m) → **hold**
  (grab joint) → short blows (`rScale` = rMin), kicks, a shove → **break off** after 2–4.5 s (shove 50 %,
  else step back). A seized fighter grabs back with p 0.5 (mutual arm-holding, footage part 4) and his
  weapon arm keeps only `heldArm` 0.6 of its strength. Log: "X closes in and reaches for Y's arm.",
  "X seizes Y's right arm.", "Y tears his arm free of X's grip.", "X lets go of Y."
- **Force-limited joints** (`physics.js`, `Joint.maxForce`): the point constraint's accumulated impulse is
  capped (warm start too) and `j.saturated` set. The grab holds `gripF` 650 N × strength × fatigue ×
  wrist injury; saturated for > `slipT` 0.3 s (or hand > 6 cm off its anchor) = torn free.
- **Pick-up while lying** (`getup.js lie`, `GetUp.K.pickup` true, `pickReach` 0.4 hs, `pickT` 1.5 s): if the
  dropped weapon's grip lies within 0.4 hs of the right shoulder, the arm reaches for it (`reachArm`, a
  two-link reach with the elbow up) before sitting up; contact within `pickGrab` 0.08 m → `regrip`.
  The sit-stage version (`pickSit`) and "post on the left hand to free the right" (`pickSide`) are **off**:
  getting up armed cost standing success again (CALM 6/18 vs 8/17), as v0.5b found.
- **Rock tolerance** (`GetUp.K.lostT` 0.8, was 0.3): a foot lifts briefly as the weight comes onto the feet;
  that aborted the rock forward back to `sit`. CALM duel get-ups 7 → 9 of 17 able fighters; knockdowns
  30/32 unchanged. (`K.sitT` 5 also made a knob; 8 didn't help.)
- **Stand beside a downed foe** (`Brain.downSide` true): the attacker's goal is beside the fallen hips
  (perpendicular to his body axis, the side nearer the attacker), not at his feet where his crouch rises.
- Tools: `tools/clinch_trace.mjs` (grab force/slip per tick); `duel_probe` reports `ev` (clinch, grab,
  release, drop, pickup), `clfail` (why a reach was abandoned), `clinchSec`, and tags falls
  `clinch-`/`nearcl-`.

## Numbers (32 duels × 40 s unless said)
| | v0.5c | v0.5d |
|---|---|---|
| idle / form falls | 0/16, 0/12 | 0/16, 0/12 |
| survive.mjs 8 30 | 28.0 s, fell 2/16 | 30.0 s, fell 0/16 |
| swing_test | 2 falls / 62 att | 0 / 66 |
| getup_pbench 16 | 30/32 | 30/32 |
| duel_getup CALM: able fighters standing | 8/15 | 9/17 |
| duel falls (all / not clinch-tagged) | 20 | 24 / 19 (noise ±4 between seed blocks) |
| duel get-ups | 6 | 6 |
| attacks; Domas (mace) strike hits | 205; 11 | 204; 13–34 across runs |
| clinches started / grabs / clinch falls | – | 31–32 / 13–14 / 2–3 |
| weapon pick-ups / drops | – (off) | 1–3 / 21–24 |

## Known issues / next
1. **Clinches are rare** (one grab per 2–3 duels). Most reaches time out: deliberate footwork closes at
   ~0.1 m/s while the foe drifts back. Quick front-foot steps (`CLINCH.stepIn` 0.3) tripped them
   (falls 41). Next: a passing step timed with the balance controller, or a foe who holds ground.
2. **Pick-up is rare** (1–3 of ~22 drops): the weapon often ends under the back. The kneeling pick-up
   when standing (`Brain.fetch`) is still off: geometry needs pelvis ~0.3 hs plus a deep lean, or one knee down.
3. Duel get-ups still ~half: `sit` stalls (11 fails in pbench), roll fails (20) in knockdowns.
4. Armour still stops most edges (serious wounds 4–7 per 32 duels). Nick said armour felt too protective.
5. Clinch takedowns come only from pushing while held; no trips or throws yet.
