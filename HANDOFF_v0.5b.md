# Ragdoll Arena — Handoff v0.5b: weapon handling, mace entry, hit energy, get-up fixes (Dec 7)

Read HANDOFF_v0.5-combat.md, INTELLIGENCE_v0.2b.md §4f–4g and REFERENCE_footage.md (PR 4) first.
Branch: `claude/project-thread-ojl9so` (continues PR 3's branch `claude/project-thread-ccycb9`).
Live build republished (label "v0.5b").

## Nick's feedback this answers
1. Weapons meeting while standing knock fighters off balance; "are rebounds too strong?"
2. The mace swivels in the grip and ends up in Domas's own body (armpit).
3. (v0.5 Next list) the mace can't get through the sword's reach; hits are weak; face-down get-ups fail.

## Findings
- **No bounce.** Weapon–weapon contacts are fully inelastic (tools/clash_probe.mjs: median separation
  speed after a clash 0 % of the approach speed, penetration < 7 mm). What tipped fighters was the
  guards: both point at the other's face, the blades cross, and each arm kept driving through the bind
  at 60–120 N for seconds. 9 of 16 falls in 16 duels came within 1.5 s of a clash.
- **Weapons never collided with their wielder** (same collision group). That is the "mace in the
  armpit". Grip slip itself is rare (< 1 % of the time > 30°, recovers within ~0.5 s).
- **Hit energy.** Sword cuts arrive at 13–20 m/s at the contact (free-air peak 23–27 m/s), but the
  wound energy E = min(Ekin, ½·J·v) used the solver's impulse, and the weapon (two light bodies on a
  70 N·m grip) reacts like ~0.3 kg at the sweet spot and is knocked aside within a step: ~10 J.
- **Mace never got in**: the sword fighter backed away whenever the mace closed (both "wait at
  max(threat)+margin"), and a planned step-in needed both feet planted, which never happened mid-rush.
- **Get-up**: face-down roll pushed with only 0.5 chest weights (stalled flat); the crouch got stuck
  with the weight on the heels (feet can't pull the COM forward); the sword held in a chest-relative
  guard pointed into the floor as the trunk reclined and propped the fighter over.

## What changed (all with knobs; defaults on)
- `sim.js` **Bind** (`Bind.F0` 40 N, `min` 0.25): the weapon arm's motor strength scales by
  1/(1+F/F0) with the smoothed weapon-on-weapon force F (`f.bind`). `BIND='{"on":false}'` restores.
- `combat.js` **WEAPON_SELF**: weapons collide with their own body except handR/forearmR while
  standing; off on the floor (pinned weapons broke get-ups); back on after standing only once clear.
  `gripLim` 0.52 rad: grip joint cone ±30° (real hammer grip, footage §3).
- **Mace** 0.62 m (was 0.52), sweet 0.55. **Chamber guard** (`Brain.maceChamber`): held over the
  shoulder, head behind the neck (= the overhead wind-up key); overhead/diagonal wind-up × 0.25,
  others × 0.7 (`chamberWindup`, `chamberWindupOther`).
- **Out-reached fighter waits for an opening** (`Brain.punish`): no plan until the other's blow is in
  follow/recover or just ended, then a `rush` plan (overhead/diagonal for the mace), speed boost,
  3 s timeout, and the blow launches in range even mid-step if the capture point is inside the base
  (`rushAnyFoot`). After `openWait` 4 s without an opening it plans normally.
- **Hold ground** (`Brain.holdGround`): a fighter without a plan doesn't back away from a foe walking
  into its reach (only inside its own shortest blow).
- `damage.js` **DMG.transfer** 0.5: wound energy is at least half the closing kinetic energy
  (½·mEff·v²) for weapon hits. Estimate for Nick to tune (DMG='{"transfer":..}' headless).
- `getup.js`: `rollPush` 4 (was 0.5, capped by arm strength), `carry` (weapon arm aimed forward/up in
  world space while sitting and crouching), `leanBoost` 1.0 (crouch stuck on the heels: chest leans
  further over the knees, free arm reaches forward, then the hand comes off). Off-by-default tries
  kept: `fistPost`, `twoHand`, `sideReach`, `postBack/postSide` (no gain).

## Numbers (32 duels × 40 s, tools/duel_probe.mjs via 4×8 seeds)
| | v0.5 | v0.5b |
|---|---|---|
| falls | 42 | 15–25 (noisy) |
| falls within 1.5 s of a weapon clash (16 duels) | 9 | 3 |
| weapon passing into own body (standing) | 1–3 % of time | 0 % |
| mace (Domas) attacks / strike hits | ~41 / 20 → 43 / 8 after spacing | 30–34 / 10–17 |
| wound energy median / p90 (sword) | ~10 / 25–66 J | 11–24 / 78–147 J |
| serious wounds | 2–7 | 13 |
Regression: idle 0/16, form 0/12, `survive.mjs 8 30` 29.7 s (v0.5 ~21–24), swing_test 1 fall/55
attacks, `getup_pbench.sh 16` 25/32 (same as v0.4b/v0.5). New `tools/getup_angles.mjs` (knockdowns
from 8 directions, 2 fighters, 4 seeds = 64): 35 → 45–51/64.

## Known issues / next
1. **Get-up after real duel falls is still poor** (`tools/duel_getup.mjs`, CALM=1: 6–8/32). Urist
   stands 6/8; **Domas almost never** (1/17): he falls at Urist's feet (after a rush) and the sit-up
   drives his trunk into Urist's legs. Next: on the floor, first scoot/roll away from the opponent and
   turn the feet toward him (the technical stand-up faces the opponent), then sit.
2. **Swords land with the flat ~60 % of strike hits** (tools/swing_speed.mjs: diagonal 0/6 edge-on at
   peak speed). Likely the wrist/pronation limits trim the IK hand orientation (armIK + `reach()` at
   0.92 of limits). Fixing it makes edge hits (cuts) much more common.
3. Footage §1: enter *with* the blow from 1.05–1.2 m, then exit or clinch. The mace rush is a first
   step; the sword still plants and then swings. No clinch state yet (footage: 60 % of the fight).
   REFERENCE_footage.md §10 (one-handed sword, no shield, = the sim's setup): the chamber happens
   during the last approach step (~0.25 s), the cut takes 0.15–0.25 s with the arm straight at contact,
   and the off hand grabs the sword arm up close. §11: hit reactions are a trunk fold plus one catch
   step, back in guard in 0.8–1.2 s. The sparring in the clips is pulled; keep the sim's blows at full force.
4. Mace stance from footage: stagger ~0.30 hs, lean 10–20° (not changed yet; check idle/form after).
5. Severed limbs still attached; drop the weapon when the grip hand is crippled.

## Tools (new)
- `tools/clash_probe.mjs` (bounce, penetration, clash force `meanBindN`, falls after clashes),
  `tools/grip_probe.mjs` (grip slip, weapon inside own body), `tools/swing_speed.mjs` (sweet-spot
  speed and edge alignment per attack), `tools/getup_angles.mjs`, `tools/gu_trace.mjs` (get-up trace;
  `SHOVE=angle,who` for knockdowns), `tools/frames.mjs` (headless side/top stick pictures of Node runs:
  `REL=1 CALM=1 node tools/frames.mjs out.png seed t1,t2,..`; matches the Node benches exactly).
- `duel_probe.mjs` now reports per fighter (`per`: attacks, strike hits, wound energy).
