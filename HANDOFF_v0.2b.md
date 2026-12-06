# Ragdoll Arena — Handoff v0.2b (balance-controller work in progress)

Repo: `nickvmprojects/ragdoll-arena`. Read **INTELLIGENCE_v0.2b.md** next: it covers how we got here,
what was tried and failed, and where human input is needed.

## What the project is
A watch-only, realistic 3D physics fighting simulation inspired by Dwarf Fortress combat:
- Body integrity instead of HP bars.
- Hits come from real physical contact between bodies; no hitboxes or dice rolls.
- Every movement is an *attempted* motion driven by strength-limited joint muscles. No forced
  animations and no invisible "standing assist" forces.
- Fully custom engine, no physics libraries (a deliberate user choice), plus headless
  self-verification tools.

**Agreed scenario:**
- **Pair 1:** Urist (sword; mail over padded jacket, no helmet) vs Domas (mace; leather, steel
  breastplate and helmet).
- **Pair 2:** Kib (sword) vs Olon (mace), with the armor swapped.
- Both duels run at once; winners then rush the remaining fight; last one standing wins.
- Fighters stop only when unconscious or fully incapacitated.
- The log is written in Dwarf Fortress style.

## User's standing instructions
- At least one design back-and-forth before each new build; build only when they say so.
- Commands ready to paste, one per line, with real values (they work from an Android phone).
- Verbose "why" explanations for setup steps.
- Handoff file names carry the version.
- Before a multi-step task, say so and roughly how big it is.
- Always state how long the output took to generate.
- "This is an attempt at a realistic combat, not a standard fighting game."

## Current priority (user's words, condensed)
"Do the balance controller first… probably this project's biggest challenge… rehaul it as many
times as needed, test each iteration, make sure it does what you had in mind; then v0.3 (damage and
nerves)." They also asked for a second log tab with **DF-style body integrity**: every body part
named per fighter, colored by damage (white = none, yellow = bruise, red = serious, …).
**Not built yet.**

## Code map (`src/`, bundled into a single `index.html` by `tools/build.mjs`)
| file | role |
|---|---|
| math.js | vectors, quaternions, rng, segment closest points |
| physics.js | sequential-impulse solver at 240 Hz: capsules and boxes, ball joints with per-axis limits, velocity motors capped by strength, **torque-mode joints** (`j.tau`, capped by `maxTorque × strengthScale × tauShare`; the motor gets the leftover budget), contacts with warm starting and speculative margins, impact listeners |
| body.js | 16-part humanoid (78 kg reference), JOINT_DEFS (limits, torque), LEG geometry. Shoulder tq was restored to 160 (a sweep had left it at 80). |
| stances.js | per-weapon stances (sword lead R, mace lead L, none), each with guard, braced and mobile variants |
| **balance.js** | whole-body balance by virtual model control. See below. |
| controller.js | Controller: stand and step modes, footwork (deliberate unweight → step, catch steps, kicks, lunge requests), leg IK posture, glue to balance.js. Very large, with many `tune` flags. |
| combat.js | weapons, arm IK, attack library (swings with plane keys, thrust and lunge, jab, shove, kick, charge), Brain AI (intent, attack planning, guard, stance variants), stamina |
| getup.js | staged get-up (limp, roll, hands, press, knees, kneel, rise). The press and knees stages still mostly fail. |
| sim.js | Fighter, ROSTER, Arena (contact logging with weapon features, events) |
| scenarios.js | duel, four, stand, form, walk, shove, stanceShove, footwork |
| render.js, main.js, index.template.html | canvas renderer, UI, URL params (`scenario, seed, debug, sheet, cam, focus, zoom, args`) |

### balance.js as of v0.2b
1. A COM PD (`kp 30, kd 11`) and a height PD give the desired ground force F.
2. The COP is placed so F points from the COP through the COM. If it would leave the support
   polygon, the push is scaled down along its own direction (binary search). The COP geometry uses
   `FyC = max(Fy, 0.85 mg)`: a request to sink must not make the body look weightless (that bug
   caused permanent false clamping).
3. **New in v0.2b:** the pelvis-orientation moment M is no longer applied as a free hip torque.
   Pitch and roll become an extra COP shift (lower priority than the COM, limited to the remaining
   sole area, `sM` in the debug info). Yaw becomes a couple: the two feet push sideways in opposite
   directions, capped by friction. Leftover yaw is sole twist, capped small.
4. Each planted foot gets its share of the force at its own COP. Leg joint torques are
   `τ = (cop_i − p_joint) × f_i` (Jacobian transpose), written into `j.tau`. Posture motors keep
   35% of their strength to hold the leg's shape.

### controller.js changes in v0.2b
- **Real ground contact.** "Grounded" means load > 2% of body weight or a contact gap under 2 mm,
  not the old 1 cm gap. In stand mode only grounded feet form the support polygon and take part in
  balance. An airborne foot is anchored to where it was meant to land and reaches 4 cm down. Step
  landing requires a gap under 3 mm or load over 5% of body weight.
- `bothPlanted`: true after both feet have been grounded for 0.15 s. The Brain only starts an
  attack when this holds. Before, fighters attacked with the rear foot still in the air after a
  stance step.
- **Hips sink with the stance.** In stand mode the hip height is capped so both ankles stay within
  95% of leg length (`tune.reach`). It is applied instantly (`tune.sinkRate` 100); a slow sink
  tested worse.
- **Catch-step foot choice:** swing the foot farther from the capture point, unless the smoothed
  loads clearly differ. `tune.catchLighter` restores the old "lighter foot" rule; there was no
  measurable difference.
- **Step-mode stance-hip rate limit:** `tune.stepQStep`, default 10, which means off. Tested worse
  when enabled.

## Tools (`tools/`, run with `node tools/<name>`)
- **`survive.mjs [n] [secs]`** (new, the main metric now):
  - Shadow sparring: each fighter attacks a bodiless target.
  - Reports average time to first fall, how many fell, attacks made, and the last 5 states
    (sampled every 0.1 s) before each fall.
  - Environment variables: `TUNE` (JSON), `SPKP` (spine stiffness), `NOATTACK=1`, `SEED0`, `V=1`
    (per-fall lines).
- **Regression tests:**
  - `idle_test.mjs` (20 s idle stance, any fall is a bug)
  - `form_test.mjs` (stance formation)
  - `engine_test.mjs` (physics sanity)
- **Combat statistics:**
  - `combat_stats.mjs` and `par_stats.sh` (duel statistics)
  - `swing_test.mjs` and `swing_trace.mjs` (older swing metric; it saturates)
- **Probes** (written in /tmp during the session and not kept; worth recreating when needed):
  per-tick traces of the capture point and COP, foot loads, ground force requested vs delivered,
  and catch-chain internals. The pattern was: an Arena with dummy opponents, then printing
  `ctrl.balInfo`, `ctrl.debug`, the contact `ln` on the feet, and `j.tau`/`j.tauApplied`.
- `snap.mjs` / `live_check.mjs`: Playwright screenshots in headless Chrome. Use `?sheet=` for
  contact sheets.

## Numbers at handoff (8 seeds × 2 fighters, 30 s shadow spar)
| build | avg survival | fell | attacks |
|---|---|---|---|
| this morning (pre-v0.2b) | 4.4–4.6 s | 15–16/16 | 0 (could not attack under the new gate) |
| v0.2b, no attacks | 7.9 s | 13/16 | 0 |
| v0.2b, attacks on | 3.1–6.6 s | 14–16/16 | 11–16 |

Regressions to watch:
- Idle: 1/16 falls (seed 4 Domas, 6.0 s); was 0/16.
- Stance formation: 4/12 falls (was 0/12 this morning, 1/12 mid-session). The noise between runs is
  large; always A/B on two seed blocks (`SEED0=1` and `SEED0=9`).

## The one thing to know
Almost every fall ends with 1+ seconds of chained **catch steps** (`stepC`). Catch steps run on the
old "legacy" muscle control. Once a catch step starts, the fighter almost never recovers: the
stance foot gets kicked backward under load and the torso pitches past 0.5 rad. **Fixing
recovery stepping is the critical path**, more than the planted-stance controller. See
INTELLIGENCE_v0.2b.md §4.

## Pending, in order
1. Recovery stepping that actually recovers (see the intelligence doc for concrete plans).
2. DF-style body-integrity tab in the log panel (UI only, can be done anytime; it needs the v0.3
   damage model to show anything but white).
3. v0.3:
   - layered damage: armor → skin → fat → muscle → bone → organs;
   - motor nerves (severing paralyses) and blunt stun;
   - injury feeding the joint `injuryScale`;
   - consciousness and blood loss;
   - end conditions;
   - DF log wording;
   - then the four-fighter free-for-all.
4. Get-up press and knees stages.
5. Ground attacks (postponed until a planning AI exists).

## How to run
- `node tools/build.mjs`: writes `index.html`. Open it, or the published artifact:
  slug `4c513680-8520-42af-8e9d-de06c07ae940`. It was not republished for v0.2b because the visible
  behaviour barely changed.
- `node tools/survive.mjs 8 30`: the balance scoreboard.
