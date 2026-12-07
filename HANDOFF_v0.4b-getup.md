# Ragdoll Arena — Handoff v0.4b: fighters get up (Dec 7)

Read HANDOFF_v0.4-getup.md (the failed hands-and-feet attempt) and INTELLIGENCE_v0.2b.md §4d–4e first.
Branch: `claude/project-thread-wj9zd0` (continues `claude/project-thread-6qds00`, which continues PR 1).
Live build republished: https://claude.ai/artifact/ARbGB7poE8p2FYP3D5WuPm (label "v0.4b get-up").

## Result
Knocked-down fighters now get up, muscle-driven with the bounded core assist.
- `tools/getup_pbench.sh 16` (headless, seeds 1–16, both fighters, 30 s each): **25/32 stand**, 5 of
  those fall again within ~1–5 s (they then get up again). Before: 0/6 (v0.4 hands-and-feet route).
- Same bench run inside the browser bundle (`/tmp/pagebench.mjs`, see below): 18/32 stand, 7 refall.
  The browser and Node differ by ~1e-16 from the first steps (floating point), and the get-up is
  chaotic, so single seeds disagree; the rates are what matter. Treat ~60–75 % as the true rate.
- A clean first try takes ~8–9 s from the knockdown (lie 0.9 s, sit ~2.5 s, rock ~3 s, rise ~1.5 s).
  Retries make the mean 16–19 s.
- Wounds (`node tools/getup_wounds.mjs 4`): one leg at 50 % → 8/8 stand; both legs 40 % → 7/8;
  **both legs 20 % → 0/8** (cannot get up); post arm 20 % → 7/8.
- Regression unchanged: idle 0/16 falls, form 0/12, `survive.mjs 8 30` 26.0 s, fell 5/16 (v0.3b: 26.0).

## The route (src/getup.js, `GetUp.K.route = 'squat'`)
`lie → (roll onto the back if face down) → sit → rock → squatRise → standing controller`
1. **sit**: legs lie flat as a counterweight while weak hip flexors (`sitHip` 0.18, weaker than the
   legs' weight) plus the assist tip the trunk up; the post hand (the free hand, L when armed) props
   the chest. Once up, both legs fold (feet drawn in), then the hand lifts and re-posts behind and
   beside the hips (`handBack`, `handSide`), reached with two-link IK (`postArm`).
2. **rock**: hand + both feet carry the body (forces shared by where the centre of pressure must be:
   `share()`), the hips rise to `squatH` while the COM goal moves over the feet; pelvis and chest lean
   forward. When the hand carries < 15 % and the COM is over the feet, the hand comes off.
3. **squatRise**: both feet, hips rise to `riseH`, trunk comes upright, COM kept slightly behind the
   feet's middle (`riseAhead` −0.02; falling forward out of the crouch was the main re-fall).
   Hand-over to `ctrl.beginStandFromKneel({crouch:true})` only when the capture point is over the feet
   (or early, if it is tipping off them at standing height, so a catch step can save it).

The "technical stand-up" proper (hand + one foot bridge, sweep the other leg back to a knee) is still
in the file (`route: 'sweep'`: stages bridge/sweep/kneel/rise). The bridge works (stable tripod, hips
0.33 m); the sweep fails: lifting the third support leaves a hand–foot line that the body rolls off,
and hand/foot slide. 1/6 stood once. Parked; the rock route reached 15/16 the same day.

## New building blocks (reusable)
- `share(sups, F, com)`: one ground force for the whole body, split between 1–3 supports by where the
  centre of pressure must be (segment / barycentric), each turned into J^T torques.
- `solePoint(foot, want)`: a foot's force acts at the point of its contact patch nearest the desired
  COP (fore-aft COM control through the ankles).
- `swivel(side, kneeDir)`: hip torque about the hip–foot line. Supporting legs otherwise let the knee
  fall sideways (a null-space motion J^T can't see). Fades out on a straight leg (angle ill-defined;
  it caused 4 kW hip oscillations).
- `poseSide(joint, y, z)`: pose motor holds twist/side angles, leaves the bend to the support torques.
- `aim(joint, upDir, front)`: world-space limb aim. Caution: the physics motor turns world targets into a
  *relative* velocity goal, so a world aim also resists the parent moving (it locked the hips when used
  to hold the thighs flat during the sit-up).
- Assist: `GetUp.assist.qc` aims the chest separately from the pelvis (stability.js).
- Controller: after a get-up it faces the body's current heading (`this.yaw` was stale from before
  the fall, so it twisted the body toward it), and `upGrace` (1.5 s) raises the catch-step threshold to
  0.08·hs so a small drift doesn't trigger a hasty step from the crouch.
- `K.mu` 0.35 (was 0.6): at 0.6 the hand slid (hand friction is 0.6).

## Tools
- `tools/getup_pbench.sh [N]` (new): parallel bench, seeds 1..N (`OFF=8` for 9..16), prints per-run
  results, fails by stage, stood / fell again. 16 seeds take ~50 s.
- `tools/getup_bench.mjs` now also prints fails by stage and "fell again" (`SEED0` env).
- `tools/getup_wounds.mjs [seeds]` (new): get-up with weakened limbs.
- `index.html` exposes `window.__arena` for in-browser checks. The browser bench used this session:
  load `index.html?scenario=shove&args=150,<ang>,<who>&seed=<s>&sheet=0.01`, wait for SHEET_DONE,
  then step `window.__arena` in `page.evaluate` (recreate as needed; it lived in /tmp).

## Next (suggested)
1. Re-falls after standing (5/25): mostly the standing controller from a narrow, side-by-side crouch.
   Ideas: rise higher before hand-over, or place one foot slightly forward in the fold (staggered stance).
2. Speed: rock often needs 2–3 tries (sit 10 + rock 22 fails per 32 runs). Rock fails when the feet end
   up far ahead of the COM after the fold (Domas especially); a better fold (feet nearer the hips) is the
   lever. `foldKnee` 2.5 stood more (23 vs 21) but re-fell more (13).
3. The "don't get up under the foe" rule, and a sparring run with get-ups in the loop.
4. Wounds already gate it; consider making the assist share depend on leg strength too.
