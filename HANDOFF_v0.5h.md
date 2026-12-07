# Ragdoll Arena — Handoff v0.5h: mace on its line, purposeful beats, falls that hurt (Dec 7)

Read HANDOFF_v0.5g.md first (same branch `claude/project-thread-hww1od`, PR 10). Live build republished
(label "v0.5h"). About 0.6 h on top of v0.5g.

## Asks
- Coordinator (Nick's standing go-ahead): keep the mace head on its aimed line; the beat-aside shouldn't be
  half of what the mace does.
- Nick, Dec 7: "Make sure that falls also cause damage based on how they fall."

## Mace head off its line (measured with a pose trace, /tmp script; see lessons §4m)
- The hand's neutral grip holds the weapon **square to the forearm** (hand +Z ⟂ forearm length), i.e. a
  hammer grip. The swing keys sweep the blade direction 220° (theta −125 → 95) in one strike; with the
  mace's halved wrist range (`maceWristK` 0.5) and ±69° pronation, the commanded hand orientation was
  ~100° from the wanted one. The head trailed the hand and passed 0.4–0.7 m from the aim point.
- Fix, `Brain.maceRadial` 1: during the strike the haft uncocks from the chamber angle into line with the
  swing radius by mid-strike (`uncockU` 0.5), and stays radial in the follow-through. The head travels on
  an arc around the shoulder through the target.
- Tried and left off: `macePerp` (choose the elbow so the forearm is square to the haft; flips the forearm),
  `maceSwingR` (launch the mace closer; no clear gain).

## Beats
- `Brain.beatInLine` 0.1: beat only when his point is aimed at me (within `inLineDeg` 25°) and the blade is
  within my beat's reach + 0.1 hs. The old triggers (any wait over `beatWait`, any wait over `openWait`)
  are gone; after `openWait` the mace simply attacks.

## Falls hurt (`FallDmg` in `src/sim.js`)
- Every body part that meets the floor faster than `vMin` 2.2 m/s (shins 4, feet never, glitches over
  `vMax` 12 ignored) is a blunt blow from the ground: the impulse over the first 30 ms sets the energy
  (capped by ½·m·v² of the part plus the body behind it), so a hand catching the whole fall hits harder
  than one flopping down. Feature `ground` (area 20 cm²) goes through the part's layers and armour like any
  blow: a helmet dents, skin and muscle bruise, a skull or a shin can break. Log: "Urist slams his head
  into the ground, bruising the skin, ... and bruising the skull!" / "Domas falls on his belly on the
  ground, denting the steel breastplate!". Ground blows don't add stagger.
- `Stability.K.deepOnly`: skin/fat bruises no longer reduce the balance assist (most fall wounds are
  those); muscle, bone and organ damage still do.

## Numbers (32 duels × 40 s, seeds 1–32 / 33–64 unless noted)
| | v0.5g | v0.5h |
|---|---|---|
| attacks | 214 / 233 | 138 / 138 |
| beats | 89 | 12 / 15 |
| mace blows that land (non-beat, not in clinch) | 10 of 36 | 14 of 29 / 11 of 28 |
| sword blows that land | 55 of 80 | 66 of 92 / 62 of 81 |
| blows on the body, total | 70 / 92 | 81 / 82 |
| falls | 47 / 45 | 30 / 28 |
| stance stagger sword / mace, catch steps (seeds 1–32) | 0.26 / 0.26, 872 | 0.28 / 0.26, 751 |
| fall wounds (seeds 1–32; 5 serious) | — | 86 |
| get-ups in duels, seeds 1–32 (falls) | 16 (40) fall damage off | 9 (35) |
| getup_pbench 16 (knockdown bench, 150 N·s) | 26/32 fall damage off | 20/32 |

## Known issues / next
1. **Fall wounds cost get-ups** (bench 26 → 20 of 32; duels 16 → 9 get-ups). A back fall hits the head at
   ~4–5 m/s, 120–190 J: skull bruised, sometimes the brain (3 s daze), and head/pelvis damage weakens
   the balance assist. Realistic, but Nick may want it softer: lower `FallDmg` energy (e.g. a chin tuck that
   halves head hits), or raise `vMin`. `FALLDMG='{"on":false}'` turns it off.
2. The mace now acts much less (about 30 blows per 32 duels): without the beat it mostly waits for an opening.
   A better entry (closing speed, v0.5f issue 1) is what it needs.
3. Attack pace may now be on the slow side (3.2 attacks per fighter-minute).
