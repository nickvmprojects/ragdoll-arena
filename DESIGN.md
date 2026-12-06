# Ragdoll Arena — Design

A watch-only fighting simulation inspired by Dwarf Fortress combat: no HP bars. Bodies are
physically simulated, hits come from real collisions between weapons and bodies, and damage is
resolved through layered anatomy. Everything is written from scratch (no physics or rendering
libraries) so every system can be changed and self-tested.

## Agreed design (Dec 2026 discussion)

### Fighters and fights
- Watch only (no player control). Two views: the 3D simulation and a Dwarf Fortress-style text log.
- **Four fighters, two simultaneous duels.** When a duel ends, the winner rushes the other fight;
  it continues as a free-for-all until one is left standing.
- **Pair 1:** Urist (swordsman, chainmail over a padded jacket, no helmet) vs Domas (mace-bearer,
  leather, steel breastplate and helmet).
- **Pair 2:** same weapons, swapped armor emphasis: swordsman in full plate vs mace-bearer in a
  padded jacket only.
- Weapons: ~1.2 kg arming sword (edge, point, flat, pommel — a sword can be used blunt) and a
  ~1.8 kg flanged mace.

### Physics drives everything
- No hitboxes or attack rolls. AI only chooses an *intent* (attack target, guard); joint muscles
  try to carry it out; physics decides what actually happens (blocked, glancing, full hit).
- Strike force emerges from wielder strength (muscle torque limits), weapon mass, swing speed and
  how much body weight goes into it. Target mass matters (light targets get knocked back).

### Damage model (stage 2)
- Contact feature (edge / point / flat / flange) sets contact area → pressure.
- Layers resolved in order: armor → skin → fat → muscle → bone → organs, each with hardness and
  thickness. An edge that can't cut a layer converts to blunt force through it (mail stops cuts but
  bruises; plate deflects and spreads).
- **Nerves** at real positions/depths (median, ulnar, radial, sciatic, femoral, spinal cord…):
  severing a motor nerve paralyses the muscles it serves even if they're intact (e.g. ulnar cut →
  grip fails → weapon drops; spinal cord → paralysis below). Blunt hits can temporarily stun a nerve.
- Pain feeds into willingness to fight (DF-style). Blood loss weakens everything over time.
- Injuries feed back into physics: cut tendon/nerve → that joint's motor strength drops; broken
  bone → limb goes floppy; leg wounds make the stance fail.
- Text log written exactly in Dwarf Fortress style, to honour it.

### Balance and movement (no "standing assist")
- No external forces hold fighters up. Balance is muscles + intent, like a combatant:
  - STAND mode: guard stance; legs shift the hips so the centre of mass stays over the feet.
  - STEP mode: rhythmic footwork; each landing spot is chosen from momentum (capture point);
    the standing hip keeps the torso upright; crossover catch steps when shoved sideways.
  - Ankles can only push as hard as the weight on that foot allows (toe/heel lever asymmetry).
- Injuries will weaken these same muscles, so falls emerge from damage.

## Architecture
| File | Role |
|---|---|
| `src/math.js` | vectors, quaternions, matrices, seeded RNG, segment distance |
| `src/physics.js` | rigid bodies (capsule/box), ball joints with limits + muscle motors, contacts with friction + speculative margins (anti-tunnelling), sequential impulse solver, impact events |
| `src/body.js` | 16-part human: dimensions, masses, joint limits, muscle strengths |
| `src/controller.js` | motor control: stand/step modes, IK, balance, guard pose |
| `src/sim.js` | Arena, Fighter, roster, deterministic stepping (240 Hz) |
| `src/scenarios.js` | duel, four, stand, walk, footwork, shove |
| `src/render.js` | canvas renderer (perspective capsules, shadows, debug dots) |
| `src/main.js` | page: real-time loop, controls, log, test-sheet mode |
| `tools/build.mjs` | bundles everything into one self-contained `index.html` |

Every fight is reproducible from its **seed** (shown on screen).

## Self-verification tools
- `node tools/headless.mjs 12 30` — 12 duels × 30 s, flags falls, explosions, joint separation, penetration.
- `node tools/headless.mjs 6 20 --four` — four-fighter runs. `--push` adds shoves (`--impulse=30`).
- `node tools/footwork_test.mjs` — move in 6 directions × 3 seeds × 2 body types.
- `node tools/shove_test.mjs` — shove strength × direction matrix.
- `node tools/sweep.mjs '{"leadBack":[0.02,0.05]}'` — parameter sweeps over footwork tuning.
- `node tools/snap.mjs out.png "scenario=duel&seed=6&focus=0&debug=1&sheet=5.2,5.4,5.6"` —
  headless-Chrome contact sheet of chosen moments (camera: `cam=side|front|top`, `zoom=2.5`).
- `node tools/live_check.mjs out.png "seed=7" 8` — real-time page at phone size, console errors.
- Debug dots (debug button / `debug=1`): red = capture point, green = support centre,
  yellow = intended hips, blue = movement goal.
