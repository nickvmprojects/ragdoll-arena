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
| 5 | 10 solver passes instead of 14 | Expected ~5% (the solve loop is about 20% of the time) | | Every key stat within 1.5 standard errors | 0.1 | Pending a timing check | |
