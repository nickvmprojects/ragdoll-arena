# Ragdoll Arena — Handoff v0.5c: edge alignment, damage tint, weapon drop + barehanded, get-up probes (Dec 7)

Read HANDOFF_v0.5b.md, INTELLIGENCE_v0.2b.md §4g–4h and REFERENCE_footage.md (PR 4) first.
Branch: `claude/project-thread-vp0bx2` (continues PR 5's branch `claude/project-thread-ojl9so`).
Live build republished (label "v0.5c").

## Nick's asks this answers
1. (v0.5b Next 2) swords landed with the flat ~60 % of strike hits.
2. "Could we have at least colored body parts to indicate damage received?"
3. "Maybe we can have them dropping the weapons in case they fall over, so they have to fight barehanded."
4. (v0.5b Next 1) mid-fight get-ups, Domas sitting up into Urist's legs.
Caveat from Nick: the footage is sparring with pulled blows. Use it for spacing, footwork and contact, never as a cap on force.

## What changed (knobs; defaults on unless said)
- **Edge-aware IK** (`combat.js armIK`, `Brain.edgeIK` 0.7, `edgeHold` 0.1). The wrist only flexes and
  deviates (its twist limit is ±0.3 rad), so the edge's roll comes from forearm pronation. The IK now
  searches the forearm twist (−1.2..1.2 rad) for the wrist-limited hand pose that best matches the
  blade direction and the edge, with a small continuity cost. Shadow test (swing_speed): diagonal
  sword cuts 0/9 → 10/10 edge-on. 32 duels: sword strike hits edge 29 / flat 44 → 39–41 / 21–22.
  Peak sweet-spot speed fell from 23–27 m/s to 15–19 m/s (real full cuts are ~12–20 m/s). `edgeIK` 1.5
  and 0.3 were worse or equal; `strikeKp` 80 gives +2 m/s, not adopted (noise in duel numbers).
- **Damage tint** (`render.js`, `RENDER.damageTint`): each body part blends from the fighter's colour
  toward its worst wound colour (yellow bruised 45 %, orange torn/cut 65 %, red broken 85 %, grey missing).
- **Weapon drop** (`combat.js DROP`, `dropWeapon`): every fall makes the hand let go (`DROP.chance` 1).
  The grip joint is removed, the weapon becomes a loose object that collides with everyone and no
  longer counts as anyone's weapon for wounds, clashes or force arrows. Log: "X loses his grip on the sword."
- **Barehanded** (`Brain.W`/`wk`/`reach` getters): jab/shove/kick take `weapons: [.., 'none']`. Unarmed
  out-reached fighters rush in at openings with a shove or kick. A downed foe gets kicked/stomped:
  range measured along the floor from the hips (0.3–0.95 hs). Unarmed fighters keep their usual lead foot
  (switching it forced steps right after standing).
- **Pick-up** (`Brain.fetch`, **off**): walk beside the weapon, `pickup` stance (pelvis 0.40 hs, lean
  0.6), reach down, `regrip()` adds a fresh grip joint (no limits until the weapon is turned into the
  ±30° cone by the hand muscles). Fails: the hand only gets to ~0.3 m above the floor and 3 in 4 fall.
  Needs a kneel (one knee down) or picking it up from the floor during the get-up. `tools/pickup_test.mjs`.
- **Winded pause** (`Brain.windedStam` 0.12): below it the fighter stands still instead of walking
  (walking on empty, wounded legs costs 1.4–3 kW and they collapsed ~1.5 s after standing).
- **Crab scoot** (`GetUp.K.scoot`, **off**): after the sit-up, if the foe's body is in the corridor the
  crouch will use, hand + feet lift the seat and shift it back, then re-post. It tips the fighter onto his
  back within 0.5 s (trunkUp 0.67 → −0.26); triggered in only 1 of 14 duel falls anyway.
- `twoHandUnarmed` (prop on both hands when unarmed) and `sideReach` re-tested: no gain (6 and 5 vs 7).

## Numbers
| | v0.5b | v0.5c |
|---|---|---|
| idle / form falls | 0/16, 0/12 | 0/16, 0/12 |
| survive.mjs 8 30 | 29.7 s | 28.0 s, fell 2/16 |
| swing_test | 1 fall / 55 att | 2 / 62 |
| getup_pbench 16 (knockdowns, now unarmed) | 25/32 | **30/32** |
| getup_angles (4 seeds) | 45–51/64 | 44/57 runs (no-drop 45/57) |
| duel_getup CALM (32 seeds): able fighters standing | ~6/12 | 7–8/14 |
| 32 duels: sword edge / flat / point strike hits | 29 / 44 / 11 | 39 / 22 / 11 |
| 32 duels: serious wounds | 13 (6 on a 2nd run) | 6 |

## Known issues / next
1. **Duel get-ups** still about half. Failures are in `sit`: the post hand stays in the air (hand ~0.6 m
   up, trunk at 0.36) when the trunk can't come up first; and in `rock` when the foe stands at the feet.
   CALM benches freeze the foe where he stood (often on the fallen legs), so they are pessimistic.
2. **Enter with the blow / clinch** (footage §1, §6, §8): not started. Plan: start the wind-up at
   1.05–1.2 m during the last step, land at 0.8–0.9 m, then step out or clinch (off-hand grabs the
   weapon arm, then shove). Exchanges in 1–2 s bursts.
3. **Pick the weapon back up**: kneel version, or grab it during the get-up when it lies within reach.
4. Serious wounds are rare (6 in 32 duels): edges now land, but mail/plate stop most of them; Nick said
   armour felt too protective. The damage model wasn't changed this round.
5. Stamina: walking on wounded legs costs 1.4–3 kW (0.1/s); fighters that get up are soon exhausted.
6. "alone" falls (no hit within 0.8 s) are still 13 of 20 falls in 32 duels.

## Tools (new)
- `tools/dp4.sh N SECS` (4 parallel duel_probe workers, totals incl. `feat` = edge/flat/point counts).
- `tools/drop_probe.mjs`, `tools/drop4.sh` (drops, pick-ups, unarmed attacks, re-falls within 3 s).
- `tools/pickup_test.mjs` (drop at the feet, foe far and passive).
- `duel_getup.mjs` takes `GETUP='{..}'` now.
