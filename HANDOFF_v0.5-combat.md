# Ragdoll Arena — Handoff v0.5: spacing, tip strikes, ground attacks, wounds that matter (Dec 7)

Read HANDOFF_v0.4b-getup.md and INTELLIGENCE_v0.2b.md §4e–4f first.
Branch: `claude/project-thread-ccycb9` (continues PR 2's branch `claude/project-thread-wj9zd0`).
Live build republished: https://claude.ai/artifact/ARbGB7poE8p2FYP3D5WuPm (label "v0.5 combat").

## Nick's feedback this answers (Dec 7)
1. Fighters stood too close and idle (sword beside the other's head), then flailed at point-blank range.
2. Strikes should land with the tip / sweet spot, launched from longer range.
3. The standing fighter should strike a downed opponent (it used to wait).
4. Wounded fighters flailed on the floor instead of getting up.
5. Wound consequences looked inconsistent (unhurt Urist fell, badly hurt Domas kept fighting).

## What was actually wrong
- **Stall at 1.7 m.** With a plan, the brain wanted ~1.0 m, but deliberate weight-shift footwork in
  range never got there (each step forward was undone by a catch step). Seed 1: first attack at 36 s.
  At 1.7 m the guard swords (pointed at the face, tip ~1.25 m out) reach past the other's head.
- **Wounds did nothing physical.** `joint.injuryScale` existed but was never set. Only the balance
  assist knew about leg wounds. So arm/trunk wounds had no effect at all.
- **Floor flailing** = get-up retries on empty stamina (falls late in a fight happen at stamina ~0.06;
  each retry thrashes and fails), plus a face-down roll that can't turn over when armed.

## What changed
### Brain (src/combat.js), all under `Brain.spacing` (default on; `false` restores v0.4b)
- Distances are shoulder-to-target. `strikeD(name)`: swings land at `swingR`(0.41)·hs + the weapon's
  `sweet` (sword 0.72 m = last third of the blade, mace 0.45 m = head); thrusts 0.6·hs + 0.85·length.
  Why: in the swing keys the blade crosses the target line almost along it, so the point that lands is
  the one at the target's distance (see INTELLIGENCE §4f).
- `threat()` = farthest launch distance (+ `lunge` 0.35·hs). `waitD` = max(mine, theirs) + `waitMargin`
  0.2: both wait just out of reach (mean pelvis gap 1.65 → ~1.8 m; weapons cross mid-way).
- With a plan: approach to strikeD + 0.6·lunge, then **step first** (`ctrl.requestDelib`: a deliberate
  front-foot step, weight shifted first), then strike from where it lands. After `stepPatience` 1.5 s
  without the step happening, strike anyway. Too close: the swing is shortened (`act.rScale`, hand
  nearer the body, down to `rMin` 0.55) so the sweet spot still lands.
- The lunge *during* the swing (`Brain.stepFirst=false`) is kept but off: it doubled falls.
- Kicks/jabs/shoves only when already within their range.
- Launch also needs: facing the foe (±0.35 rad), feet planted, capture point inside the base.
- **Downed foe**: `attackDowned` on by default. Overhead/diagonal/thrust at the nearest of head, chest,
  belly, thighs. Distance measured from a shoulder lowered `downDrop` 0.35·hs (bending over, spine
  `downBend` 0.45); no lunge over a body; stays ≥ `downGap` 0.85·hs away (stepping on bodies tripped
  attackers: "attacker also down" 7 → 3 of 16).
- Dazed fighters don't attack.
### Controller (src/controller.js)
- `requestDelib` (brain-requested deliberate step). `tune.atkThresh` 0.09 (default): mid-attack the
  catch-step threshold is 0.09·hs, not 0.03 (a committed blow leans over the front foot).
- Off-by-default knobs tried: `closeWalk` (walking steps to close in: more falls), `walkBack`,
  `backSpeed`.
### Injuries (new src/injury.js; numbers in `Injury.K`, estimates for Nick to tune)
- Local: each part's muscle/bone state scales the joints it drives (`DRIVES`): torn muscle 0.55, cut
  0.3, broken bone 0.12, severed 0. E.g. a cut thigh weakens hip and knee.
- Pain: −2.5 % strength per pain point, max −30 %.
- Bleeding per layer (muscle cut 0.25 %/s, ×2 for thighs/upper arms; heart 6 %/s, lungs/liver 1.2 %/s);
  small wounds clot (~90 s), organs don't. Blood < 85 % weakens, < 62 % passes out, < 50 % dies.
- Head: bruised brain → stunned 3 s (assist ×0.3, no attacks); fractured skull + bruised brain →
  knocked out; torn brain → dead. Log lines: "is stunned!", "is knocked unconscious!", "passes out
  from loss of blood.", "has bled to death.", "collapses."
- `f.out` collapses the body (muscles at 4 %), the assist turns off, the foe stops attacking.
- `legsCanStand`: two crippled legs (or global < 0.5) → the fighter stays down instead of trying.
- Integrity tab shows blood % and strength %.
### Get-up (src/getup.js)
- `tryStam` 0.3: rest on the floor until stamina recovers (max `breathMax` 8 s) before trying.
- `rollFree` (roll pushing with the free hand when armed): off, no gain.

## Numbers (tools/duel_probe.mjs, 16 duels × 40 s per block, seeds 1–16 / 17–32)
| | v0.4b | v0.5 |
|---|---|---|
| mean pelvis gap | 1.65 / 1.65 m | ~1.8 m |
| time idle at < 1.15 m | 4 / 4.5 % | ~1.5–2.5 % |
| strikes landing with the tip third | 72 / 67 % | 80–90 % |
| strikes landing with the base | 21 / 18 | 2–9 |
| contacts outside attacks (guards bumping) | 373 / 395 | 117–260 |
| falls | 24 / 20 | 16–26 (noisy, ±5) |
| blows at a downed foe | 0 | 4–17 |
Regression: idle 0/16, form 0/12, `getup_pbench.sh 16` 24/32 (v0.4b 25/32), `survive.mjs 8 30`
~21–24 s (v0.4b today 23.4 s; the survive dummy sits at 1.1 m, so the fighter first backs off).

## Tools
- `tools/duel_probe.mjs [seeds] [secs]`: gap, idle-close %, attacks, hits by blade position (tip/base),
  wound energies, falls by cause, get-ups, blows on downed, injuries. `V=1` per-event lines, `VF=1`
  fall lines, `SEED0`, `TUNE`, `BRAIN`, `JSONOUT`.
- `tools/duel_getup.mjs [seeds]`: get-up after the first real duel fall (`CALM=1`: the standing fighter
  stops attacking). v0.5: calm 10/16, attacked 7/16. Face-down roll and sit are the failing stages.
- `tools/getup_bench.mjs` takes `STAM=0.5` (stamina at the knockdown).

## Next (suggested)
1. Face-down roll while armed fails often (chest won't turn, even with 2.5× assist): look at the arm
   under the body / sword on the floor. Biggest lever on get-ups in real fights.
2. Mace vs sword: the mace has to come through the sword's reach; Domas lands few blows. Could use a
   charge or a feint.
3. Hit energies are still low (median ~10 J): weapon speed at contact.
4. Severed limbs are still attached physically. Drop the weapon when the grip hand is crippled.
