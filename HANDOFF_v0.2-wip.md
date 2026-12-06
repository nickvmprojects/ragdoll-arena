# Handoff — Ragdoll Arena v0.2-wip (combat in progress)

Read `DESIGN.md` first. Owner is on an Android phone; discuss design before building; only build
when explicitly told to.

## Added since v0.1
- **Weapons as physics bodies** (`src/combat.js`): sword (hilt + blade welded), mace (handle + head),
  held by a strength-limited grip joint (hard impacts twist the weapon in the hand).
- **Attempted attacks**: parametric swings (horizontal, diagonal, overhead, backhand, low cut),
  thrust with a real front-foot lunge, jab (off hand), two-hand shove, front kick (rear leg, done
  by the footwork controller), charge (run-up). Arm aiming = IK trimmed to each joint's real range,
  targets relative to the torso. Strikes launch only from a planted stance; weight goes back in the
  wind-up and drives onto the front foot in the strike; hips coil/uncoil.
- **Combat AI** (Brain): picks attacks by weapon and distance, waits to be in range and planted,
  reacts to incoming attacks (block or step back), chooses stance variants (guard / braced / mobile).
- **Stances by weapon** (`src/stances.js`): sword = fencing-like, sword-side foot leading; mace =
  squarer and lower; unarmed = boxing-like. Footwork lands each foot at its place in the stance;
  travelling steps are compact, settling steps open to the full stance.
- **Stamina** from real muscle work (torque × angular speed); low stamina weakens all muscles.
- **Contact log**: every body/weapon contact with speed, impulse and weapon feature (edge / flat /
  point / pommel / flanged head).
- **Get-up** (`src/getup.js`): limp → log roll (works) → hands → press → knees → kneel → rise.
  Press/knees stages currently FAIL — fighters rarely get up.

## Measured
- Footwork (no opponent): straight lines 9–12/20 goals, 0–1 falls; circling a point 20/20, 0 falls.
- Duels without attacks: 2 falls in 16 fighter-runs (30 s).
- Duels with attacks: ~14–16 falls in 16 fighter-runs; most right after the faller's own swing,
  some from hits (expected), a few collisions.
- Tools: `tools/combat_stats.mjs` (env NOATTACK, ONLYFIRST, NODRIVE, SKP, GKP, TUNE={...}),
  `tools/sweep.mjs` (CIRCLE=1, NOBRAIN=1, UNARMED=1), `tools/form_test.mjs`, `tools/getup_test.mjs`.

## The blocker
Balance is heuristic (IK targets for the hips + capture-point stepping, velocity-driven motors).
It holds when walking but not under the large, fast disturbances of swinging a weapon. Proposed
fix: a whole-body balance controller (desired centre-of-mass acceleration → ground reaction forces
distributed over the feet within friction/centre-of-pressure limits → joint torques via the leg
Jacobians), i.e. how modern humanoid robots stay up. Needs a torque-mode motor option in physics.js.
