# Ragdoll Arena — Handoff v0.5f: fighting stances that hold (Dec 7)

Read HANDOFF_v0.5e.md, INTELLIGENCE_v0.2b.md §4j–4k and REFERENCE_footage.md (PR 4) first.
Branch: `claude/project-thread-oqpyyg` (continues PR 8's branch `claude/project-thread-so4pob`).
Live build republished (label "v0.5f"). Milestone 1 at ~1.3 h.

## Ask this answers (Nick, Dec 7)
"The fights are looking much better. I think we need to improve the footwork first, they are still not
taking proper fighting stances." Coordinator's brief: feet apart, front foot forward, knees bent (HEMA
footage); the rear foot should follow the front one when closing in; recover the stance after each step;
controlled, deliberate motion; don't add falls.

## What was wrong (measured with the new `tools/stance_probe.mjs`)
- Guard stagger (front foot ahead of rear, in hs) was **0.13–0.16**, spec 0.22–0.30: feet nearly square.
- ~20 catch steps per fighter per duel; after a front-foot step the same foot was often caught and dragged back.
- Root cause: a foot set down by a step hung 1–2 cm above the floor. The stand controller posed the legs
  from the hip height it *wanted* (3–4 cm lower than the real one), so the unloaded leg's knee bent and
  lifted the foot. It never took weight, counted as airborne, and a catch step pulled it back.
- The stance check (each foot vs. its ideal around the centre, 0.08 hs) let a half-collapsed stance pass.
- The reform step moved "the foot furthest from its ideal", often the one that had just stepped.

## What changed (all `Controller.tune` flags, now default on)
- `ikRealH` 1 — a lightly loaded leg (< `ikRealLoad` 0.3 W) is posed from the real hip height. The main fix.
- `landHold` 0.5 — a foot just set down by a planned step counts as support for 0.5 s (built in v0.5e, was off).
- `advance` 1 — step-and-follow travel: the foot on the travel side steps first, the other follows (was off).
- `follow` 1 — after any step that opens the stance (deliberate step, step-in, lunge) the *other* foot
  follows to its place in the stance around the foot that just landed (gathering step forward, front foot
  drawn back after a retreat).
- `stagTol` 0.08 hs — reform when the stagger itself is off; too short: front foot out (rear back if
  retreating); too long: rear foot gathers up (front back if retreating).
- `keepStag` 1, `keepWidth` 0.5 — in fighting range catch steps and their follow-on steps keep the stance's
  stagger (and half its width) instead of compacting to a walking gait.
- Stances (`src/stances.js`), per footage §5/§8/§10: sword guard stagger 0.30→0.32, depth 0.85→0.84,
  rear weight 0.55→0.42 (front knee bent, rear leg straighter), lean 0.06→0.08; mace guard stagger
  0.22→0.28, width 0.32→0.30, depth 0.84→0.82, rear weight 0.5→0.45, lean 0.10→0.12; braced/mobile to match.
- Built, off: `delibHull` (deliberate step aborts only outside stance foot + landing spot), `airSink`,
  `stagK`/`depthAdd` (test multipliers on stagger and depth).
- Tools: `tools/stance_probe.mjs` (stagger, width, pelvis height, knee bend, lean, off-stance %, hovering
  feet, steps by kind, what follows a front-foot step, closing speed), `tools/par_stance.sh N SECS` (4 workers).

## Numbers (32 duels × 40 s, seeds 1–32)
| | v0.5e | v0.5f |
|---|---|---|
| guard stagger sword / mace (hs) | 0.16 / 0.13 | 0.24 / 0.26 (best runs 0.28 / 0.26) |
| catch steps (both weapons) | 1276 | 981 |
| front-foot step followed by a catch of the same foot | ~1 in 4 | ~1 in 13 |
| rear foot follows a forward front step within 1 s | 43% | 49% |
| falls | 46 | 34–44 over three runs of near-final configs (spread ±6) |
| attacks / strike hits | 344 / 103 | 312–380 / 55–58 |
| idle / form falls | 0/16, 0/12 | 0/16, 0/12 |
| survive.mjs 8 30 (seeds 1–8 + 9–16) | 4 + 5 of 32 | 2 + 5 of 32 |
| getup_pbench 16 | 28/32 | 28/32 |

## Known issues / next
1. **Closing speed did not improve** (~0.05 m/s while the brain wants to close). Steps are deliberate
   (weight shift, then step), which Nick prefers, but each shift takes 0.5–0.8 s. Faster shift gates and
   longer steps both raised catch steps; a dynamic "gathering walk" is the next thing to try.
2. **Strike hits halved** (103 → ~57): longer stances keep the fighters a little further apart and blows
   fall short more often. v0.5g (deliberate strikes) should revisit strike distance.
3. Stagger reaches ~80% of spec; lateral circling still uses the old deliberate steps.
4. "Alone" falls (catch-step chains) are still most falls (34 of 44).

## Next thread: v0.5g deliberate strikes (Nick, Dec 7: "Once you're done move to the deliberate strikes")
Start from this branch (PR 9). Goals: a calmer attack pace (v0.5e raised attacks 204 → 344; `Brain.cooldownScale`
and the beat/entry eagerness are the levers), strikes launched from the right distance so they land (hits fell to
~57 with the longer stances), and blows that read as deliberate (loaded guard, short fast delivery, recovery).
Measure with `tools/duel_probe.mjs` (attacks, hits, falls, time between attacks) and `tools/stance_probe.mjs`.
