# Performance log (v0.16, from Dec 12 2026)

Goal (Nick, Dec 12): make small and mid battles (duel up to 25v25) run faster. Define the metrics first, measure
every method against the v0.15a baseline, and put effort into the methods that give the most per hour of work
without hurting the experience.

## Metrics and tools

| Group | Metric | Tool | Why it matters |
|---|---|---|---|
| Speed | CPU ms per simulated second (median of 3 reps, after 2 s warm-up); real-time x = 1000 / that | `tools/v16_bench.mjs` | Under 1000 = the sim keeps up on one core. Under ~600 leaves room for drawing. |
| Memory | MB allocated per sim s, GC pause ms per sim s, peak heap | `tools/v16_bench.mjs` (V8 GC profiler) | Garbage causes GC pauses, which show up as hitches |
| Screen | fps, frame time p50/p95/p99, jank % (frames over 33 ms), sim speed (1.0 = no slow motion), sim and draw ms per frame, JS heap and heap sawtooth | `tools/v16_browser.mjs` (Chromium, 1280x800) | What the player sees. Container Chromium is software-rendered on shared CPU, so compare runs with each other, not with a real PC. |
| Feel | (1) Replay hash: every body's position, rotation and velocity bits after 8 s, plus log length. Identical = zero change. (2) If it differs: 8 seeded fights x 30 s on 5v5, 8v8x, rugged 8v8x and bestiary. Fight length, falls, staggers, get-ups, parries, wounds, kills, severs, clashes, glitches and distance moved; a stat is flagged when it moves 2 or more standard errors. | `tools/v16_bench.mjs` hash, `tools/v16_fidelity.mjs` | Speed must not change how battles play |
| Input | Frames from key press to the fighter's response (only for the sim-worker path) | browser bench | A worker can add a frame of lag |

Where the time goes: `tools/v16_allocprof.mjs` (garbage by function) and `node --cpu-prof`.
Comparing runs: `node tools/v16_compare.mjs base <label> [hours]` gives the gain per scenario, % per hour of work, replay identity and flagged feel stats.

**Rule for keeping or dropping a method:** keep it if it is at least 5% faster on the mid scenarios (8v8x to 25v25) and either replays identically or flags no feel stat. Keep going on a method while each round of work still gains at least about 10% per hour. Once it drops below that, move to the next pathway with the best expected return.

## Baseline (v0.15a, commit e77d8cf)

Headless (Node 22, one core of the container):

| Scenario | Fighters | CPU ms per sim s | Real-time x | GC ms per sim s | Alloc MB per sim s | Peak heap MB |
|---|---|---|---|---|---|---|
| duel | 2 | 110 | 9.09 | 6.3 | 213.6 | 23.6 |
| 5v5 | 10 | 702.2 | 1.42 | 43.8 | 1251.7 | 29.2 |
| 8v8x | 16 | 1519.3 | 0.66 | 109.4 | 2083.4 | 59.8 |
| 8v8x-rugged | 16 | 1714.5 | 0.58 | 125.8 | 2300.9 | 40.3 |
| bestiary | 16 | 2278.7 | 0.44 | 148.2 | 2921.5 | 50 |
| 12v12 | 24 | 1362.3 | 0.73 | 108.1 | 1874.1 | 71.5 |
| 25v25 | 50 | 1864.9 | 0.54 | 178.6 | 2667.9 | 85.5 |

Browser (container Chromium):

| Scenario | fps | p50 ms | p95 ms | p99 ms | Jank % | Sim speed | Sim ms/frame | Draw ms/frame | Heap MB | Heap sawtooth MB |
|---|---|---|---|---|---|---|---|---|---|---|
| duel | 60 | 16.7 | 16.7 | 16.8 | 0 | 1 | 1.4 | 0.4 | 13 | 12.1 |
| 5v5 | 53 | 16.7 | 33.3 | 66.6 | 4.4 | 0.99 | 9.6 | 1.3 | 25.6 | 37 |
| 8v8x | 22 | 50 | 66.7 | 83.3 | 71.4 | 0.93 | 38.3 | 2.1 | 44 | 97.6 |
| 8v8x-rugged | 14.4 | 66.7 | 83.4 | 100.1 | 98.2 | 0.72 | 48.6 | 10.2 | 33.8 | 70.8 |
| 12v12 | 12.6 | 83.4 | 116.6 | 133.3 | 86 | 1.16 | 70.4 | 2.8 | 36.1 | 72.8 |
| 25v25 | 7.1 | 150 | 183.2 | 183.4 | 100 | 0.73 | 126.2 | 5.6 | 60.2 | 131.1 |

What the baseline says:
- The sim is almost all of the frame. Drawing is 1-6 ms, except rugged terrain at 10 ms.
- The page runs as many sim steps as it needs each frame, so a slow sim shows up as a low fps (22 fps on 8v8x) rather than slow motion.
- CPU profile (8v8x): physics 45% (joint solver 12%, collisions 10%), garbage collection 12%, small vector math 13%, rig and puppet 22%, AI under 2%.
- Garbage is 1.2-2.9 GB per simulated second.

## Pathways tried

| # | Pathway | Mid-scenario speed gain | Memory / GC | Feel | Hours | Kept? | Notes |
|---|---|---|---|---|---|---|---|
| 1 | Garbage-free core, round 1: solver impulses in place; joint-limit objects moved off the `{x,y,z}` hidden class (they made every vector field a boxed "any" field in V8, so each vector write allocated); collision pass computes segments once, number keys, typed-array pair sort; unrolled matrix helpers | 5v5 22.6%, 8v8x 18.4%, 25v25 17.0% (A/B paired medians) | alloc -31% (5v5), -30% (8v8x), -21% (25v25); GC ms -10 to -35% | Replays bit-identical (hash) | 0.6 | Kept | ~30% per hour. The hidden-class fix was found with `node --trace-generalization`. |
| 2 | Collision broadphase: each body's own box test against the other group's box before pairing (looser than the exact pair test by 1 cm, so nothing that would collide is dropped); cheapest distance test first | Cumulative with 1: 5v5 ~30-39%, 8v8x ~24-39%, 25v25 ~33-36% | Pair sort mostly gone from the profile | Replays bit-identical | 0.3 | Kept | The best return so far, about 50-60% per hour |
| 3 | Scalar contact solve (no temporaries); joint-limit impulses in a typed array (a keyed store of doubles boxed every write) | Within A/B noise on top of 2; alloc 1.25 GB -> 0.78 GB per sim s on 5v5 | GC ms per sim s about halved on 5v5 | Replays bit-identical | 0.3 | Kept | Cheap; mostly memory |
| 4 | 120 Hz physics step (motion-changing) | ~2x fewer steps | | **Fails:** crossbow hits drop from 11.5 to 1.5 per 8v8x fight (z -8), and parries rise (z +3.8). The stock wobbles too much to settle on the aim line. | 0.2 | Dropped | Big battles (over 18 a side) already run at 120 Hz, so **their crossbows were mostly missing before v0.16** |
| 5 | 10 solver passes instead of 14 | Expected ~5% (the solve loop is about 20% of the time) | | Every key stat within 1.5 standard errors, **but** the new wobble metric (`shake`, how much the chest's and head's spin changes between screen frames) rises 8-11% (z +2.5 to +4.5 in all four scenarios) | 0.2 | Dropped | The solver sits close to its stability limit; fewer passes show as visible jitter |
| 6 | 180 Hz physics step | ~25% fewer steps | | Stats hold; shake +8-11% (z +2.5 to +6.5); crossbow hits drop in the bestiary (z -2.6) | 0.3 | Dropped | Same story as 5. 200 Hz keeps crossbow hits but would likely shake too. |
| 7 | New metric: `shake` (visible wobble) added to the feel check after 5 and 6 passed every older stat | | | | 0.2 | Kept (tool) | The stats alone would have let a visibly shakier build through |
| 8 | Page steps at the arena's own step (bug fix) | Crowd battles (over 18 a side, 120 Hz) were stepped every 1/240 s of real time, so they ran at **double speed** whenever the CPU kept up, and used twice the CPU | | Big battles now play at true speed | 0.1 | Kept | Found while setting up 120 Hz tests |
| 9 | Terrain cell colours cached in the renderer | Rugged draw time 10.4 -> 7.1 and 14.5 -> 8.9 ms per frame (paired browser runs) | | Identical picture | 0.2 | Kept | |
| 10 | In-page perf readout (perf button or `?perf=1`) | | | | 0.2 | Kept (tool) | fps, slowest 5% of frames, sim and draw ms per frame, sim speed, Hz, heap |

### Crossbows in big battles (finding, not fixed here)
Battles over 18 a side step at 120 Hz (since v0.8b). At 120 Hz the crossbow stock never settles on the aim line: in 8v8x at 120 Hz, all 17 loosed bolts were "hurried" at an aim error of 0.113 rad, against 0 of 31 at 240 Hz (0.004 rad). Bolt hits on bodies fall from 11 to 0. So crossbows in 25v25 have mostly been missing. Options: fix the aim check for coarse steps, or run big battles at 240 Hz now that the core is faster. This is for Nick to choose.

### Browser, paired runs (v0.15a page vs the current page, back to back)
| Scenario | fps old -> new | Sim ms/frame | Draw ms/frame | Sim speed |
|---|---|---|---|---|
| 8v8x-rugged (round 1) | 14.4 -> 19.9 | 48.2 -> 31.9 | 10.4 -> 7.1 | 0.72 -> 0.90 |
| 8v8x-rugged (round 2) | 10.2 -> 15.0 | 68.0 -> 43.2 | 14.5 -> 8.9 | 0.52 -> 0.74 |
| 25v25 (round 1) | 6.9 -> 10.8 | 129.9 -> 69.1 | 6.2 -> 8.3 | 0.71 -> 0.55 (old page ran it at double speed) |
| 25v25 (round 2) | 5.9 -> 16.7 | 149.5 -> 44.1 | 7.7 -> 5.8 | 0.62 -> 0.78 |

## Scorecard: v0.16a vs v0.15a (paired A/B, 3 rounds of 4 sim s, median of per-round gains)

| Scenario | CPU per sim s, old -> new (medians, ms) | Gain | Alloc MB per sim s | GC ms per sim s | Replay |
|---|---|---|---|---|---|
| duel | 220 -> 145 | 33% | 257 -> 152 | 11.4 -> 8.9 | identical |
| 5v5 | 913 -> 492 | 43% | 1293 -> 757 | 57 -> 34 | identical |
| 8v8x | 1677 -> 1244 | 31% | 2046 -> 1310 | 136 -> 109 | identical |
| 8v8x-rugged | 2185 -> 1551 | 28% | 2286 -> 1364 | 166 -> 119 | identical |
| bestiary | 2854 -> 1895 | 33% | 2887 -> 1779 | 212 -> 150 | identical |
| 12v12 | 2033 -> 1329 | 35% | 1877 -> 1200 | 165 -> 119 | identical |
| 25v25 | (earlier paired run) | 32-36% | 2355 -> 1673 | 207 -> 169 | identical |

About 3 hours in all, of which ~1.5 h went into the kept core work (~20% per hour). The rest went into tools and into experiments that were dropped on the feel metric.

**Next, by expected return:** (1) a sim Web Worker for 60 fps drawing in mid battles (design in HANDOFF v0.16a); (2) more bit-identical work in rig/puppet vector code, which still allocates ~0.7-1.3 GB per sim s. Expect about 10% per hour there.

## v0.17a: the sim in a Web Worker (Dec 12, from the v0.16a handoff)

Goal: smooth 60 fps drawing in mid battles. The sim moves to its own thread; the page builds the same battle from the
same seed as a never-stepped **mirror** and draws it between the worker's snapshots.

New metrics for this pathway (added to the tools):

| Metric | Tool | Meaning |
|---|---|---|
| Picture identity | `tools/v17_mirror.mjs` | The mirror, shown at a snapshot's time, is drawn through a recording canvas next to the real arena: every draw call and argument must match, plus the body panel, kill list, fighter flags and every log line. 7 scenarios x 20 s. |
| Replay identity in the browser | `tools/v17_replay.mjs` | Worker's state hash at frame N = the page-thread build stepped to frame N in the same browser. |
| Evenness (`even`) | `tools/v16_browser.mjs` | Coefficient of variation of the shown sim speed frame to frame (0 = perfectly even motion). |
| Display lag (`lagMs`) | `tools/v16_browser.mjs` | How far the shown fight trails the newest snapshot (sim ms). |
| Input lag | `tools/v17_input.mjs` | Real ms from the frame that sends a key press to the first frame showing the sim step that took it. 0 by definition on the page-thread build. |
| Interpolation error | `tools/v17_interp.mjs` | How far drawn poses (between snapshots) stray from the true sim poses. |

### Results (container Chromium, 4 cores, paired: 2 rounds of page thread vs worker, 10 s each, averaged)

| Scenario | fps | p95 ms | p99 ms | Jank % | Sim speed | Sim ms/frame | Page heap MB (sawtooth) | Evenness | Lag (sim ms) |
|---|---|---|---|---|---|---|---|---|---|
| duel | 60 -> 60 | 16.7 -> 16.8 | 16.8 -> 16.8 | 0 -> 0 | 1 -> 1 | 1.2 -> 1.1 | 12 (11) -> 9 (7) | 0.046 -> 0.017 | 12.5 |
| 5v5 | 58 -> 60 | 16.8 -> 16.7 | 33.4 -> 16.8 | 0.7 -> 0 | 1 -> 1 | 5.8 -> 5.0 | 26 (40) -> 18 (22) | 0.007 -> 0.024 | 14.8 |
| 8v8x | 51 -> 60 | 41.6 -> 16.7 | 50 -> 16.8 | 4.4 -> 0 | 0.99 -> 1 | 12.4 -> 10.2 | 40 (97) -> 23 (28) | 0.019 -> 0.043 | 26.6 |
| 8v8x-rugged | **20.6 -> 55.1** | 66.7 -> 33.3 | 75 -> 41.7 | **79.6 -> 2.0** | 0.95 -> 1 | 30.6 -> 12.6 | 45 (110) -> 28 (48) | 0.094 -> 0.042 | 29.4 |
| 12v12 | 47 -> 59 | 33.4 -> 16.8 | 50 -> 25.1 | 6.2 -> 0.6 | 1 -> 1 | 11.8 -> 10.0 | 35 (84) -> 19 (34) | 0.017 -> 0.057 | 32.5 |
| 25v25 | **19.4 -> 56.3** | 75 -> 33.3 | 91.7 -> 33.4 | **75.6 -> 1.4** | 0.83 -> 0.93 | 37.0 -> 15.6 | 49 (91) -> 30 (47) | 0.163 -> 0.119 | 34.1 |

(Sim ms per frame on the worker build is the worker's own thread. It is lower than on the page thread: the sim no longer
shares a core and a heap with drawing and its garbage. The page's main-thread profile on rugged 8v8x is now ~60%
Chromium's own raster and compositing work (software rendering in the container), 17% `draw`, under 1% the mirror.)

Feel and correctness:
- **Picture identical**: 7 scenarios (duel, 8v8x, rugged, bestiary, glowing heroes, carried mantlets, 12v12) x 20 s, every
  check matches (draw calls, body panel, kills, flags, all 83-1335 log lines per fight, no values lost in transit).
  Getting there found what the page reads that changes: shield cracks (`shield.split`), creature mount flags after a
  sever, the injury record (made lazily), float32 rounding (poses now go as float64).
- **Replays bit-identical**: the worker = the page-thread build at the same frame in 4 scenarios; taking snapshots
  never touches the sim (hash identical with and without).
- **Drawn between snapshots**: mean error 0.3-0.8 mm and 0.1-0.2 degrees, p99 4-7 mm, worst 2-5 cm for one frame
  during the fastest impacts.
- **Input lag** (player takeover): 33 ms (2 frames) while playing, 50 ms (3 frames) when the smoother spectator lag is
  used. On the page-thread build a press is taken the same frame, but in mid battles those frames were 40-75 ms long,
  so the worker build answers faster there; in a duel it adds ~2 frames.
- **Evenness**: 0.02-0.06 (shown speed varies 2-6% frame to frame) where the worker keeps up; the page-thread build at a
  full 60 fps is 0.007-0.02 because 4 steps fit a frame exactly. 25v25 is 0.12 because the container's worker can't
  quite keep real time (0.93x).
- Fallbacks: `?worker=0`, contact sheets and pages without workers run as before; if the worker errs or builds a
  different battle (fingerprint check), the page restarts the fight on its own thread and says so in the log.

| # | Pathway | Gain | Memory | Feel | Hours | Kept? | Notes |
|---|---|---|---|---|---|---|---|
| 11 | Sim Web Worker + mirror drawn between snapshots | Mid battles 47-51 fps -> 59-60; rugged 8v8x and 25v25 ~20 fps -> 55-56; jank 75-80% -> 1-2% | Page heap ~40% lower, sawtooth halved | Picture identical, replay identical, +2 frames input lag in a duel | 0.7 | **Kept** | Pacing: the shown time trails the newest snapshot by 1.25 (playing) or 2.5 (watching) of the recent peak gap; tuned on `even` (0.064 -> 0.021 at 8v8x between 1.25 and 3) and clamped frames (40 -> 0 of 295) |

**Next, by expected return:** the worker's sim is now the ceiling (25v25 at 0.93x real time in the container). The
rig/puppet vector code still allocates heavily; bit-identical work there speeds every battle. A second worker
(splitting the sim) is not worth it: the physics couples every body each step.

### After the worker: the sim inside it (paired A/B against the v0.17a worktree, 3 rounds x 4 sim s)

CPU profile (8v8x, Node): flat. Physics step/solver/collide ~30% self, GC 10%, puppet update/drive/rig ~20%, the rest
spread over small vector helpers. `--trace-generalization` shows no field turning into boxed values (the v0.16 trap).

| # | Pathway | Mid-scenario speed gain | Memory / GC | Feel | Hours | Kept? | Notes |
|---|---|---|---|---|---|---|---|
| 12 | Ground contacts bucketed by body once per step (each fighter walked the whole contact list in `readLoads`), taken back in list order | 5v5 -7.6%, 8v8x +0.8%, bestiary +3.6%, 25v25 -4.4% (noise) | unchanged | Replays bit-identical | 0.2 | Dropped | The contact list is short enough that the walk was never the cost |
| 13 | `closestSegSeg` in scalar form with a reused result in the collision pass | 5v5 +4.5%, 8v8x +1.9%, bestiary +3.5%, 25v25 -10% (noise) | alloc -2 to -5% | Replays bit-identical | 0.2 | Dropped | Under the 5% bar |

Conclusion: what is left in the sim is spread thin (no function over ~11% self). Further bit-identical work would be
many small rewrites of vector code at well under 10% per hour, so per the rule this pathway stops here. Bigger sim
gains would need changes that alter motion (fewer steps or passes, which the wobble metric already rejected) or a
different physics engine, which is a design decision for Nick, not a perf tweak.
