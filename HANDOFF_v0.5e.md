# Ragdoll Arena — Handoff v0.5e: controlled mace, beat the blade aside, entries that happen (Dec 7)

Read HANDOFF_v0.5d.md, INTELLIGENCE_v0.2b.md §4i–4j and REFERENCE_footage.md (PR 4) first.
Branch: `claude/project-thread-so4pob` (continues PR 7's branch `claude/project-thread-j5kgey`).
Live build republished (label "v0.5e"). Milestone 1 at ~1.1 h.

## Asks this answers (Nick, Dec 7)
1. "The mace looks like a nunchaku, they swing it spinning like crazy." Controlled, deliberate moves.
2. "Still a lot of staring while very close. The swordsman walks face to face and only strikes when the
   idle blade is inches from the opponent's body." Full-range, deliberate strikes.
3. "Domas walks straight into the sword pointed at him. If he can't get in range he should strike the sword away."

## What changed (knobs; defaults on unless said)
- **Nunchaku cause: the mace chamber's elbow flipped.** In the overhead chamber the hand is straight above
  the shoulder, and the elbow "bulge" hint pointed straight down, i.e. along the arm's own line, so the
  elbow's side was decided by noise. The shoulder target jumped ~150° in one tick and the arm whipped the
  mace round. `chamberPose` now bulges the elbow forward and out (`Brain.chamberBulgeFix`).
- **IK spelling continuity** (`setArm` → `reach`, `Brain.ikUnwrap`, `ikCont` 0.25): a rotation near 180° has two
  rotation-vector spellings; clamping the wrong one against limits gave a different pose. The reachable
  spelling (least distorted by the limits) wins, with a little continuity to the last target.
- **Arm set points move at a human rate** (`Brain.armRate` deg/s: guard 300, windup 450, strike 1100, follow 700,
  recover 400; wrist × `wristRateK` 0.6). `false` turns it off.
- **Locked mace wrist** (`Brain.maceWristK` 0.5): the hand's set point uses half the wrist's flexion/deviation
  range for the mace, so the haft follows the forearm (hammer grip, footage §3).
- **Beat the blade aside** (`ATTACKS.beat`, aim `'blade'`, `Brain.aimPos`, `Brain.beat`). The out-reached mace
  (sword threat > mace threat) no longer walks in after `openWait`: when the sword is near (gap < sword
  threat + `beatEdge` 0.25, waited > `beatWait` 1.2 s, or the blade is within reach) or after `openWait` 4 s,
  he plans a beat. The head is driven straight through the blade point (above-right → below-left,
  `beatPath`), aimed at the point on the blade at `beatAimK` 0.85 × his strike distance. Right after the
  beat (`beatOpen` 0.7 s) he goes in with a rushed overhead/diagonal (`beatCharge`: a charge).
  The swordsman doesn't react to a beat as if it were a blow (no block/retreat). Log: "Domas beats aside Urist's weapon."
- **Entries happen** (`Brain.eagerEntry`): a fighter in his strike window used to wait for the footwork's
  weight shift and settle time to clear; they rarely did, so he hovered 6–10 s at the window's edge. The
  step-in now takes over from footwork, and a forward step already under way becomes the entry.
- **Step reach** (`Controller.tune.stepReach` 0.4 hs): a deliberate step's landing is kept within reach of the
  hips. A longer target left the foot hanging in the air until a catch step dragged it back (the shuffle).
- `Controller.tune.landHold` (count a just-set foot as support for N s) is built but **off** (0): more closing,
  no fewer falls.
- **Sword guard** (`Brain.guardFwd` 0.2 hs, was 0.3; `guardRise` 0.7, was 0.35): the hand nearer the body and the
  point higher, so the blade no longer rests on the foe and a blow has to travel.
- Tools: `tools/spin_probe.mjs` (weapon spin vs forearm, haft angle, full turns per 0.5 s), `tools/spin_trace.mjs`
  (per-joint speed, target jump rate, error); `duel_probe` reports per-fighter launch gap and time between
  attacks; `frames.mjs` `MID=1` (both fighters, line between them across the picture), `FS`/`FW` scale.

## Numbers
| | v0.5d | v0.5e |
|---|---|---|
| mace vs forearm spin, deg/s p50 / p90 / p99 (6×30 s) | 98 / 662 / 1381 | 38 / 422 / 909 |
| mace full turns in the hand (0.5 s windows > 360°) | 4 / 312 | 0 / 295 |
| haft vs forearm angle p10–p90 (footage: 90–120°) | 88–152° | 93–136° |
| idle / form falls | 0/16, 0/12 | 0/16, 0/12 |
| swing_test | 0 / 66 | 2 / 80 |
| survive.mjs 8 30 (seeds 1–8 + 9–16) | 0 + 5 of 32 | 4 + 5 of 32 |
| getup_pbench 16 | 30/32 | 28/32 |
| 32 duels × 40 s: attacks | 204 | 344 (mace 203, many of them beats) |
| strike hits | – | 103 |
| falls (per attack) | 24 (0.12) | 46 (0.13) |
| duel get-ups | 6 | 21 |
| close % / idle-close % | – | 13–14 / 6–7 (no-beat build: 17–19 / 8–11) |
| beats that touch the blade | – | ~1 in 3 |

## Known issues / next
1. **Closing distance is still the weak spot.** Both fighters can want to close and still hold ~1.7 m: the
   deliberate step-in is one front-foot step and the rear foot rarely follows (`tune.advance`,
   step-and-follow, exists and is off). Hovering at the window's edge is rarer but still there.
2. **Falls doubled with attacks** (per attack about the same). "Alone" falls are catch-step chains, mostly
   the swordsman. Nick prefers deliberate over chaotic: cooldowns (`Brain.cooldownScale`) can trade activity for calm.
3. **Beats miss 2 in 3**: the blade moves and the arm lags. Next: a slower, wider sweep, or aim at the forte.
4. Same as v0.5d: clinches are uncommon, pick-ups rare (1–2 of ~18 drops), armour stops most edges.
