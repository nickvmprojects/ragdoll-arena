# Ragdoll Arena — Handoff v0.4 get-up rebuild (work in progress, Dec 7)

Read HANDOFF_v0.3a.md (v0.3b section) and INTELLIGENCE_v0.2b.md (§4d covers this work) first.
Branch: `claude/project-thread-6qds00` (continues PR 1's branch `claude/project-thread-58avjz`).
Live build NOT republished: nobody stands yet, and Nick asked for a republish when the get-up works.

## Goal (Nick, Dec 6)
Fallen fighters should get up with a deliberate, staged, muscle-driven get-up built on the bounded
balance assist, instead of flailing on the ground. Injuries, fatigue and fresh blows should still be
able to make it fail. Slow and deliberate beats chaotic.

## Status: 0/6 stand, but every fighter now reaches hands and knees, then hands and feet
`node tools/getup_bench.mjs 3` (Urist knocked onto his back, Domas onto his front, seeds 1–3, 30 s each):
furthest stage `lunge` 2/6, `step` 4/6, stood 0/6. Before this work: 0/12 past the press.

## How the new get-up works (`src/getup.js`, rewritten)
Stages: `lie → roll (if on the back) → hands → push → quad → toes → bear → step → lunge → standing controller`.
- **Limb support by contact forces** (`push(chain, c, F)`): a supporting limb gets joint torques
  `tau_j = (c − p_j) × F` (the balance.js method), F from a PD on the chest or pelvis height and
  position (`vforce`). Arms carry the chest (`armsCarry`), kneeling legs carry the pelvis
  (`kneesCarry`, with the centre of pressure placed along the shin by `shinCop`, and two knees
  sharing the load by where the COP must be), feet carry it (`feetCarry`).
- **Pose motors only shape the limbs**: `pose(jn, q, str)` now limits only the pose motor
  (`j.motorScale = str`), never the muscle (`strengthScale` stays fatigue × injury), so support
  torques keep the full muscle. (A bug found on the way: scaling `strengthScale` capped the support
  torque too, and a kneeling hip at 0.25 could hold only 80 N·m.)
- **Assist aimed by the stage**: `GetUp.assist = { q, share }` is read by `stability.js` while down:
  it turns pelvis and chest toward `q` (prone on all fours, hips-high in bear, forward lean in the
  lunge), pitch/roll only, capped at `torque × getUp × share × stabilityLevel` (so wounds, fatigue
  and stagger weaken it). With no assist set, nothing is applied while down. The old code aimed the
  trunk vertical even on hands and knees.
- `trunkHold(sides, q)`: the supporting hips hold the pelvis orientation (pitch/roll only).
- Arms that support aim straight down in world space (`armDown`) so hands stay on the floor when the
  trunk pitches.
- Failures fall back to the last stable stage, cost a little stamina, and add rest
  (`restPerTry`). The first failure logs "X struggles to rise." (later ones are hidden).
- Handover: `ctrl.beginStandFromKneel({ crouch: true })` puts the standing controller in charge
  with the hips where they are; `Controller.defaults.riseRate` (0.3 m/s) raises them slowly.
- Tuning: `GetUp.K` (env `GETUP='{...}'` for headless tools).

## What still fails
1. **step** (bear → one foot between the hands): the foot lands only 0.05–0.4 m ahead of the hips;
   the pelvis floats up to 0.8 m and the body pitches head-down. Domas (heavier, mace) never gets past it.
2. **lunge** (push up out of the lunge): the COM sits 0.25–0.45 m ahead of the front foot (hands,
   head and weapon are far forward). The hands push it back, but as the trunk rises the hands lose
   the floor and the chest drops; the trunk then swings (trunkUp −0.75 ↔ +0.54) and stamina drains.
   This is the closest to standing (COM over the front foot at times, trunkUp 0.4).
3. It is slow: the first full pass to the lunge takes 20–25 s because of retries.

## Also in this branch
- **Bundle bug fixed**: `controller.js` and `balance.js` both defined `soleCorners` and `hull`;
  in the single-file browser bundle the controller's copy (no sole margin) silently replaced
  balance.js's. The browser build therefore ran balance with `soleMargin` 0 while headless tests used
  0.015. Now one copy (balance.js). Live-build balance may differ slightly from before.
- `tools/getup_bench.mjs` (new), `tools/getup_test.mjs` (`--trace`, `STRIDE`, `SECS`, `who` arg),
  `SCENARIOS.shove(seed, imp, ang, who)`.
- Contact sheets: `node tools/snap.mjs out.png "scenario=shove&args=150,0&seed=1&focus=0&hcam=side&sheet=..."`
  (`hcam=side|front` follows the fighter's get-up heading). Sheets of 30 s take ~2–4 min.
- Standing/fighting code untouched; headless duel check: 0 problems.

## Last experiments before the checkpoint (Dec 7, ~00:30 UTC)
- Lunge split into S (sink hips back behind the front foot, hands pushing back) and R (hands push the
  chest up, then let go; hips and trunk rise; hand over). It no longer flails: it holds a low lunge
  and sways (pelvis 0.51–0.65 m, ~1.3 s period) and never reaches R, because the "front" foot is
  actually 0.1–0.2 m *behind* the hips (hipsBack +0.17). The step stage accepts a foot only 0.05 × hs
  ahead, and with the trunk flat the COM is 0.3–0.4 m ahead of that foot.
- Geometry says why: with the trunk flat, the upper body's COM is ~0.3 m ahead of the hips, and the
  hip joint limit (−2.2 rad) plus knee placement lets the stepping foot land only ~0.1–0.2 m ahead of
  the hips. Raising the trunk to bring the COM back lifts the shoulders past arm reach (~0.6 m), so
  the hands come off before the COM is over the foot. Same deadlock killed the squat variant.

## Recommended next attempt: the "technical stand-up" (fighters' get-up)
Martial arts teach this exact problem away: from sitting, post one hand on the floor *behind* the hips,
plant the opposite foot near the hips, lift the hips (hand + foot bridge), sweep the free leg back
under the body to a knee or a foot, and stand from that lunge. The trunk stays upright the whole time,
so the COM never ends up far in front of the feet, and the hand + foot + foot base stays wide.
It also suits combat (face the foe, weapon hand free). Stages: `lie → sit (roll to side / sit up) →
post → bridge → sweep → lunge (trunk already up) → standing controller`. The building blocks exist
(`push`, `vforce`, `armDown`, `trunkHold`, assist targets, `feetCarry`).

## Next (suggested order)
1. Decide whether to keep the hands-and-feet route or go back to the half-kneel route (see §4d):
   both fail at the moment one support leaves the floor while the COM is not over what remains.
2. For the lunge: make the step land the front foot under the chest (~0.3 m ahead of the hips),
   keep the hands on the floor (arm aim from the hand target, not a fixed world angle), and only
   lift the hands once the COM is over the front foot and the trunk is above 45°.
3. Then: wounds/fatigue tests (e.g. `injuryScale` 0.5 on one leg must fail), the "don't get up when
   the foe stands over you" rule, a sparring run, the regression set, republish, docs.
