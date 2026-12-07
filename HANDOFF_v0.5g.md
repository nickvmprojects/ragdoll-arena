# Ragdoll Arena — Handoff v0.5g: deliberate strikes (Dec 7)

Read HANDOFF_v0.5f.md, INTELLIGENCE_v0.2b.md §4k–4l and REFERENCE_footage.md (PR 4) first.
Branch: `claude/project-thread-hww1od` (continues PR 9's branch `claude/project-thread-oqpyyg`).
Live build republished (label "v0.5g"). Milestone at ~0.6 h.

## Ask this answers (Nick, Dec 7)
"Once you're done move to the deliberate strikes." Brief: a calmer attack pace (v0.5e roughly doubled
attacks), strikes launched only from where they land (hits fell to ~57 with v0.5f's longer stances),
a loaded guard with a short delivery, keep the v0.5f stances and footwork. Nick prefers controlled,
deliberate motion over chaos.

## What was wrong (measured with the new `tools/strike_probe.mjs`)
- 312 attacks in 32 duels × 40 s, only 20% landing on the body.
- **Entries fell short.** The step-in was launched from up to a whole lunge (0.35 hs ≈ 0.6 m) beyond
  striking distance, but a front-foot step moves the shoulders only about half its length (and the foe
  often gives ground when he sees the wind-up). Entries started 0.3–0.65 m short and were still 0.2–0.6 m
  short at the cut: about 1 in 6 landed.
- **The mace's beat was a third of all attacks** (112 of 312) and almost never touched the body: it
  repeated every ~1.2 s while the mace waited outside the sword's reach.
- Blows went from the neutral guard with the full wind-up, telegraphed and slow (0.4–0.5 s).

## What changed (Brain settings, defaults set at the end of `src/combat.js`; null = v0.5f behaviour)
- `entryMax` 0.18 hs — an entry (step-in with the blow) is launched only from at most this far beyond
  striking distance; footwork closes the rest first. `entryRush` applies it to the mace's rush too.
- **Loaded guard** (`loadD` 0.25 hs, `loadMinT` 0.25 s): within 0.25 hs of the launch window the weapon goes
  up into the chosen blow's chamber at wind-up arm speed and waits there (sword over the shoulder for cuts,
  pulled back for the thrust; the mace already sits in its chamber). A blow that starts loaded has
  its wind-up cut to `loadedWindup` 0.35×, so the delivery is short and fast, like footage §2 and §10.
- **Launch gate** (`gateTol` sword 0.35 / mace 0.18 hs, `gateHold` 0.4 s): at the end of the wind-up
  the target must be within that much of striking distance. If not, the chamber is held 0.4 s, then the
  blow is called off ("Urist checks his blow: Domas is out of reach.") instead of cutting the air.
  Tolerances come from a run with the gate off: sword blows still land ~85% up to 0.3 hs out (the
  strike's weight drive carries the shoulder forward), mace blows drop to zero past 0.2 hs.
- Pace: `cooldownScale` 1 → 2 (0.5–1.5 s pause after a blow becomes 1–3 s), `exitP` 0.35 → 0.6 (step back
  out after a blow more often), `beatCool` 6 s between beats, `beatWait` 1.2 → 2.5 s.
- Tools: `tools/strike_probe.mjs` (per attack: launch distance vs striking distance, outcome body / parried /
  miss and the phase it landed in, aborted blows, hit rate by distance at the end of the wind-up, pace,
  share of time in measure; V=1 lists every attack), `tools/par_strike.sh N SECS` (4 workers, S0= first seed,
  KINDS=1 per attack kind and per-distance hit table).

## Numbers (32 duels × 40 s; seeds 1–32 and 33–64)
| | v0.5f | v0.5g |
|---|---|---|
| attacks (all, incl. beats) | 312 / 303 | 214 / 233 |
| attacks per fighter-minute | 7.3 / 7.1 | 5.0 / 5.5 |
| median time between a fighter's attacks | 2.9 / 2.8 s | 4.8 / 4.9 s |
| blows that land on the body | 60 / 55 (20% / 18%) | 70 / 92 (33% / 40%) |
| blows called off by the gate | — | 7 / 9 |
| falls | 44 / 47 | 47 / 45 (noise ±6) |
| share of standing time in measure (no one attacking) | 68% / 65% | 78% / 75% |
| stance probe: stagger sword / mace (hs) | 0.24 / 0.26 | 0.26 / 0.26 |
| stance probe: off-stance time sword / mace | 40% / 46% | 34% / 39% |
| stance probe: catch steps | 981 | 872 |
Hit share counts every weapon blow including the beats (aimed at the blade, not the body). Leaving the
beats out, sword and mace blows land roughly 60–65% (were ~30%).

## Known issues / next
1. Beats are still about half of the mace's actions (~100 per 32 duels). They now come at most every 6 s.
2. Mace blows from a planted stance land ~35–40%; when they miss the head passes 0.4–0.7 m from the aim
   point though the reach is right: the locked hammer grip puts the head off the swing line the sword
   formula assumes. Worth a per-weapon swing-geometry check.
3. Many hits register in the recover phase (blade still travelling when the timer says recover): the
   strike/follow durations are shorter than the rate-limited arm needs. Cosmetic for the log, but phase
   timing could be matched to the arm.
4. A loaded chamber can be held for 2–3 s while footwork closes in; real fighters hold ~0.7 s. A stamina
   cost for holding it, or a lower hold before the last step, would read better.
5. Closing speed (v0.5f issue 1) is unchanged.
