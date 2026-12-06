# Handoff — Ragdoll Arena v0.1 (stage 1 of 3)

Repo: `nickvmprojects/ragdoll-arena`. Read `DESIGN.md` first (full agreed design + tools).
Owner works from an Android phone: give ready-to-paste commands, discuss design options before
building, and only build when explicitly told to.

## State at v0.1
Done:
- Custom physics engine (no libraries), stable: joint drift < 1 cm, penetration < 0.6 cm,
  ~10× real time headless with 2 fighters.
- 16-part human body with realistic masses, joint limits and muscle strengths; stats per fighter
  (mass, height, strength, agility).
- Muscle-only balance: STAND (guard stance) + STEP (capture-point footwork, crossover catch steps).
- Canvas renderer, phone-friendly page with log, seed replay, scenario picker, debug overlay.
- Self-test tools (see DESIGN.md).

Measured (v0.1):
- Standing still: perfectly stable (ground force = body weight to the newton).
- Footwork matrix: 36/36 runs without falling; 27/36 reach the goal within 6 s (backward is slow).
- Duels 30 s: 21/32 fighter-runs stay up the whole time. Most falls = closing in with too much
  momentum and colliding (body-check), or turning while stepping.
- Shoves: 15 N·s recovered in all directions; 25–35 N·s recovered ~60%.

## Known issues / next tuning targets
1. Closing speed control: fighters (esp. heavy Domas) overshoot the engage distance and collide.
2. Push recovery above ~25 N·s, especially backward/right.
3. Backward footwork is slow.
4. Getting up after a fall: not implemented (fallen fighters go slack).
5. No self-collision inside a fighter (limbs can pass through own body) — fine for now.

## Next: stage 2
Weapons as physics objects held by a grip joint; impact events from `world.impactListeners`
(contact gives point, normal, approach speed `vn0`, impulse `ln`); layered damage incl. nerves;
DF-style log; injuries reduce `joint.strengthScale`. Then stage 3: four fighters, free-for-all,
UI polish.
