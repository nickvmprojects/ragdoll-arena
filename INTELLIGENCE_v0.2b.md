# Ragdoll Arena: Intelligence Document v0.2b

Purpose: future sessions should understand *why* the code looks the way it does, what has already
been tried, and what not to repeat. Read this before changing balance or footwork code.

---

## 1. The road so far

**v0.1**
- Custom engine (sequential impulses, 240 Hz), a 16-part body and muscle-only balance.
- Balance meant pose motors toward IK targets, with the hips placed to keep the COM over the
  feet. Footwork used capture-point stepping.
- The fighters could stand, walk and step to catch a shove.

**v0.2-wip**
- Added: weapons as physics bodies held by a strength-limited grip; attacks as attempted motions
  (swing planes, thrust with lunge, jab, shove, kick, charge); the Brain AI; stamina from joint
  power; contact logging; a staged get-up.
- The user then asked for real stances: "think sumo". This brought per-weapon stance variants
  and deliberate footwork that shifts the weight before lifting a foot.

**v0.2 balance push (this session)**
- The user made balance the priority: "the project's biggest challenge".
- Built `balance.js`: virtual model control. The desired COM motion becomes a ground force, the
  ground force becomes a COP inside the soles, and per-foot Jacobian-transpose torques (`j.tau`)
  deliver it. This needed a new torque mode in the physics joints.

**v0.2b (today)**
- Found and fixed four real bugs (§3).
- Built a survival metric.
- Showed that the remaining killer is recovery stepping (§4).

## 2. What went right
- **Self-verification tooling is the project's best asset.** These turned guesses into facts many
  times:
  - headless runs, `survive.mjs`;
  - per-tick probes printing loads, COP, requested vs delivered ground force and joint torques;
  - Playwright contact sheets.
  - Rule: **never tune without a probe that shows the mechanism.**
- **Physically grounded fixes beat parameter sweeps.** Every real gain came from finding a
  modelling error:
  - J^T applying force at the COM instead of the foot's COP (it gave the wrong-sign force);
  - the COP clamp changing the push direction;
  - the weapon left out of the COM;
  - a foot "landing" 1.5 cm above the floor;
  - the vertical force collapsing in the COP math.
- **Standing still is solid**: 0–1/16 falls in 20 s idle; formation mostly good.
- **A torque-mode joint plus a pose motor with the leftover budget** is a clean way to mix
  "push the ground like this" with "keep the leg's shape".

## 3. Bugs found today (and how they were found)
1. **Rear foot never landed.**
   - The step ended on "contact within 1 cm"; the foot stopped about 1.5 cm short because the hips
     were too high to reach that far back.
   - In stand mode the balance code then treated the airborne foot as support, moved the weight
     toward it, and the leg flung up.
   - The Brain saw `mode==='stand'` and attacked on effectively one foot.
   - Found by tracing foot `y`, load and contact per tick.
   - Fixed with real ground detection, an anchored airborne foot that reaches down, hip height
     limited by leg reach, and the attack gate `bothPlanted`.
2. **Torso moment ignored in COP feasibility.**
   - M was added as hip torque, and its reaction went into the ankles and tipped the feet.
   - Now pitch and roll become a COP shift (lower priority than the COM) and yaw becomes a
     two-foot couple.
   - No measurable change on its own, but physically correct; keep it.
3. **Vertical force collapse.**
   - When the hip-height goal dropped below the pelvis, the requested Fy fell to about 0.25 mg.
   - Every COP offset (F·H/Fy) then looked huge, so the COP was "clamped" all the time.
   - Found by comparing requested and measured ground force (240 N vs 890 N).
   - Fixed with `FyC = max(Fy, 0.85 mg)`.
5. **Leg torques sized for the requested, not the carried, vertical load** (fixed Dec 6, follow-up session).
   - `FyC` fixed the COP geometry, but the J^T torques still used the requested `Fy`, which drops
     to 0.45–0.9 mg whenever the hips sink. Ankle torque is roughly COP offset × vertical load, so
     the delivered COP fell short of the planned one (probe: planned COP z 1.20, delivered 1.23,
     COM drifting past it at 0.11 m/s while "clamped"). The ankle strength cap used the same low
     load.
   - Fix: `BAL.fyTau` (default on) sizes foot forces with `max(Fy, FyC)`.
   - Result: idle falls 4/16 → 0/16, formation 4/12 → 0/12, mace stance shove 0/60 (never settled)
     → 23/60, no-attack survival 7.9/8.0 s → 14.7/10.5 s, attack survival 6.6/3.1 s → 8.6/4.5 s.
   - Note: the committed v0.2b code measured idle 4/16, not the 1/16 in the handoff.
   - Retested on top of it (no clear win, not kept): balanceCatch + singleKd, catchThresh 0.05/0.07,
     comGlide 0.5/1, glide, hipStrategy 0.5, smoothLoad, stepT 0.24, slower attacks (`Brain.tempo`,
     new, default 1; 0.4–0.75 gave no clear gain). `hybrid` gave 0 falls but the fighters barely attack.
4. **Old metric was saturated.** `swing_test` counted falls, but each fighter falls about once and
   rarely gets up, so it always read "≈1 per fighter". `survive.mjs` measures time to first fall
   and the states leading up to it.

## 4. What is still wrong: recovery stepping (critical path)

**Evidence.** In 90%+ of falls the last 0.5–1 s is continuous `stepC` (catch steps).
Half of the falls happen with no attack at all, during approach footwork.

**Mechanism seen in traces** (seed 7, Domas):
- A catch step starts with the torso already pitched about 0.45 rad.
- In step mode the legacy stance-leg rule "hip holds the torso upright in world space" snaps the
  pelvis back.
- The reaction kicks the *stance* foot backward at 2–3 m/s while it carries 1200–1800 N. The COM
  is launched forward and the capture point runs away.
- The swing foot lands too late and in the wrong place; the next catch step starts even worse.

**Tried, and did not help:**

| change | result |
|---|---|
| catch threshold 0.03 → 0.06 | no gain |
| hip strategy 0.5 | no gain |
| softer COM gains (kp 15, kd 8) | no gain |
| spine stiffness 12 → 40 / 100 | no gain |
| capture-point foot choice vs lighter foot | identical |
| rate-limiting the stance hip in step mode (0.05 / 0.1 rad per tick) | **worse** |
| slow hip sinking (0.4 m/s) | **worse** |
| *earlier sessions:* catch steps on the new balance controller | runaway chains; that is why they are legacy now |
| *earlier sessions:* COM-goal glide, margin clamp, smoothed load, wide or deep stances, turned hips | regressions |

**Concrete plans (in the order I would try them):**

1. **Stance leg in single support via balance.js**, with *only* vertical support, torso
   orientation and zero horizontal COM gains. Earlier, single support used kp 0 but still added
   COM damping and was mixed with stepping logic. Do it as a clean, separate mode, and verify with
   a single-shove test (`stanceShove`) that one catch step stops the body. Today's
   per-foot-wrench rewrite makes this more promising than when it was last tried.
2. **Step timing from the capture point.**
   - Swing duration T is fixed (0.26–0.32 s), but in a fast fall the foot must land sooner.
   - Use the standard LIPM timing: place at `cp_end = cp·e^{ωT} + offset` and pick T to land
     before the capture point leaves reach.
   - Verify with the 1-step capturability test: shove → exactly one step → standing.
3. **Torso first, then step.** If tilt > 0.3 rad at catch onset, use the arms and trunk (hip
   strategy) for about 100 ms before lifting a foot. Humans do this; we lift the foot immediately.
4. **A single-step recovery benchmark** as a unit test (shove impulses 20–80 N·s in 8 directions;
   pass = upright after ≤2 steps). Tune catch stepping only against that, never against duels.
5. **Reduce what causes catch steps.**
   - Windup weight shifts move the COM goal 7–15 cm in one tick. Ramp `weightBias` in time.
   - Arm swings pump yaw at 6–10 rad/s; the new two-foot yaw couple should help, so check the
     pelvis yaw rate in traces.

### 4b. Step-2 findings (Dec 6, follow-up session)
- **New benchmark `tools/recovery.mjs`** (plan item 4): settle, shove the chest with 20/35/50/65/80 N·s
  from 8 directions, stepping allowed; "up" = standing 4 s later, "clean" = up after ≤2 steps.
  2 seeds × 2 fighters = 160 runs, about 2 min (split by `IMPS='[35]'` to run in parallel).
- Baseline (fyTau on): **up 54/160, clean 31/160.** Even 20 N·s fails 7/32.
- `balanceCatch:1, singleKd:8` (catch steps on balance.js): **up 67/160, clean 44/160**; no-attack
  survival 14.7/10.5 s → 26.3/19.3 s, spar 8.6/4.5 → 9.4/5.4 s, mace shove 23 → 29/60.
  Costs: idle 0 → 1/16 (Urist, 11 steps: he keeps stepping), sword shove 14 → 12/60 and the sword
  fighter "never settled" in 20/60 runs. **Not made default** because of the idle and settling
  regressions; it is the best candidate so far.
- **Reflex boost** (`tune.reflex`, `reflexDur`, `reflexCool`, `reflexThresh`; logged as a `reflex`
  event, Nick approved the idea): +50% / +100% leg and trunk strength for 0.25 s made **no
  difference** (54→50/48; with balanceCatch 67→66/67). Strength is not the limit; it stays off.
- Tried, no gain: `bal.mHip` (leftover torso pitch/roll moment as direct hip torque; worse, 54→42–45),
  `stepReach` (reach-limited stance height while stepping; the reach was never binding),
  `stepSink` (let the stance leg sink in step mode), slower attacks (`Brain.tempo`).
- **What the traces show** (seed 1 Domas, 35 N·s from behind, balanceCatch):
  1. The shove leaves the torso pitched 0.16–0.26 rad. In stand mode the orientation moment gets
     `sM = 0` whenever the COP is already at an edge, so the lean is never corrected until a step.
  2. The catch-step swing foot **hovers 3–4 cm above the floor for 0.3 s past its planned
     landing** (u 0.9 → 1.4, load 0). The stance hip is not too high (reach never binds), so the
     swing leg's legacy IK motors (kp 22) aren't driving the foot down. Meanwhile the trunk
     over-rotates backwards (+0.18 → −0.3 rad) and the stance foot rolls onto its heel.
  3. With legacy catch steps, switching from balance.js to legacy motors at catch onset jolts both
     feet (foot speeds 0.8–1.3 m/s in the first tick). Probably part of the jitter Nick sees.
- **Fix that worked: `landKp`** (swing leg kp raised to 100 once the swing is 70% done, so the
  foot really arrives). With balanceCatch + singleKd 8: recovery **87/160 up, 48 clean**; spar
  survival **18.4 / 14.7 s** (was 8.6 / 4.5), no-attack **28.2 / 25.7 s**, idle 0/16, formation
  0/12 (2.8 steps avg, was 4.1), sword shove 13/60, mace shove 31/60. landKp 70 was similar but the
  sword fighter failed to settle in 20/60 shove runs, so 100.
- **Now the default** via `Controller.defaults = { balanceCatch: 1, singleKd: 8, landKp: 100 }`.
  `TUNE='{"balanceCatch":0,"singleKd":0,"landKp":0}'` restores v0.2b behaviour for A/B.
- Reflex on top of this (+50%) still gave nothing (spar 14.9 / 10.0 s, within noise or worse).
- **Next, in order (was):** make the swing foot land on time (drive it down with real force/torque when
  late, or end the swing on contact rather than at u); damp trunk pitch during single support;
  then retest balanceCatch as default and look at Urist's idle stepping.

### 4c. v0.3b lessons (Dec 6, late)
- **Check that a test still tests what it claims.** `tools/footwork_test.mjs` had silently been
  invalid since the Brain arrived: `Brain.intent` sets `ctrl.goal = null` when there is no
  opponent, after the test's goal was set, so "walk to the goal" tests measured standing still.
  Tests that drive `ctrl.goal` must set `f.brain = null` (or use `A.onStep` and no brain).
- **"Shuffling" was a placement constant, not a strength problem.** A momentum step that lands
  under the capture point keeps the body where it is. Landing `leadBack·vDes` behind it is what
  propels; 0.12 works, 0.15+ trips, especially sideways (crossing legs).
- **Static step-and-follow footwork is slow by design** in a wide, back-weighted stance: each
  step needs the COM to cross most of the stance, and the long thin diagonal support polygon
  after a lead step triggers catch steps that undo the step. Don't fight that; walk while far.
- **A stability assist trades realism for watchability, and its target matters.** Holding the
  trunk vertical froze the fighters; holding the controller's intended lean works.
- Metrics to watch together: attacks and falls. Settings that cut falls by keeping fighters
  apart also cut attacks to near zero (weapon ranges need ~1 m pelvis distance).
- Context: this thread's conversation was summarized once before v0.3b; the docs above are
  the source of truth for a fresh thread.

### 4d. Get-up rebuild lessons (Dec 7; HANDOFF_v0.4-getup.md)
- **Pose targets for weight-bearing limbs fight each other; contact forces don't.** Supporting limbs
  now push the floor with Jacobian-transpose torques (`(c − p_j) × F`), and pose motors only shape
  limbs. That alone took every knockdown to hands and knees (was 0/12 past the press).
- **Never scale `strengthScale` to soften a pose.** It caps the J^T support torque too (physics.js:
  tau cap = maxTorque × strengthScale). Use `motorScale` for pose softness.
- **The assist's target must match the stage.** The old get-up asked the trunk to be vertical while
  on hands and knees. Now each stage sets the orientation it wants.
- **Kneeling legs can hold hips that are over the shins, but cannot pull back hips that drifted
  ahead of the knees** (the centre of pressure would have to be in front of the knee, where there is
  no shin). Same for feet: legs can't move the COM toward a point outside their support. Only the
  hands (pushing back) or a step can. Rock back first, then rise.
- **A knee pose on a shin lying flat controls the thigh's angle only in the flexion direction that
  presses the shin into the floor.** The other direction just lifts the foot (seen: knee 1.6 → 2.6,
  feet rising 0.1 → 0.5 m).
- **Watch the reference point.** "Pelvis over the knees" measured against the shin's contact centroid
  read 0.1 m wrong; whole-body COM (arms and a sword held forward) can sit 0.1–0.3 m ahead of the
  pelvis. Steer the COM, not the pelvis, before lifting a support.
- **Half-kneel route (tall kneel → one foot forward) failed** at the single-knee moment: a knee and
  shin form a line, laterally there is no base; shifting the hips sideways over one knee needs both
  knees sharing load by COP (implemented) plus a sideways thigh lean (implemented), and the COM must
  be behind that knee with margin, since the swinging leg moves it forward ~0.06 m. Upright on both
  knees worked well (sit back toward heels → trunk up → hips up). That version is kept in `attic/getup_halfkneel.js` (not built).
- **Hands-and-feet route (bear → step → lunge)** gets further (lunge 2/6) but deadlocks: with the trunk
  flat the COM is 0.3–0.4 m ahead of the stepped foot (the foot can't land far enough forward under
  the hip limit), and raising the trunk lifts the shoulders beyond arm reach before the COM is over the
  foot. Next try the martial-arts "technical stand-up" (hand posted behind, trunk upright throughout);
  see HANDOFF_v0.4-getup.md.
- **Before building a stage, check the geometry on paper**: segment lengths (thigh 0.43, shin 0.425,
  arm ~0.6 m), joint limits (hip flex 2.2, knee 2.6, ankle dorsiflex 0.7 rad) and where the whole-body
  COM is. Three of today's stage designs were impossible for geometric reasons that a 5-minute sketch
  shows (foot under a flat trunk, hands on the floor with the trunk at 45°, squat with the COM over the toes).
- **Bundle scope**: every src file shares one scope in index.html. Two files defining the same
  top-level name don't error in the browser; the later one silently wins. That is how the browser
  balance ran without the sole margin. Check with:
  `grep -ho "^\(export \)\?\(const\|function\|class\|let\) [A-Za-z_0-9]*" src/*.js | awk '{print $2}' | sort | uniq -d`
  (only names prefixed `gu`/`GU_` are used in getup.js for this reason).
- Process: the thread's work was checkpointed here because the conversation got long; these notes
  and HANDOFF_v0.4-getup.md are the source of truth for the next thread.

### 4e. Get-up v0.4b lessons (Dec 7; HANDOFF_v0.4b-getup.md)
- **Keep three supports until the COM is over the next base.** The route that works (sit, post hand,
  both feet, rock forward into a crouch, rise) never stands on fewer than three supports until the
  weight is over the feet. Every route that lifted a support with the COM off the remaining line
  (half-kneel, step-to-lunge, the technical stand-up's leg sweep) failed. Rate: 0/6 → 25/32.
- **Sitting up needs counterweight, not strength.** Hip flexors at full strength lift the legs, not
  the trunk. Hip pull set *below* the legs' weight moment (18 %) plus the assist sits the trunk up.
- **J^T support has a blind spot: the knee swivel.** Rotating a leg about its hip–foot line doesn't move
  the foot, so support torques never resist it; planted knees fell sideways until a swivel hold was
  added. Fade it out as the leg straightens or it oscillates.
- **World-space motor targets are not world-space holds.** The motor converts a world target into a
  desired *relative* joint velocity, so it also fights the parent moving.
- **Watch friction caps.** Horizontal ground force capped at 0.6·Fy equalled hand friction (0.6): the
  post hand slid inward. 0.35 fixed it.
- **The first frame of a stage matters.** A pose target that jumps from the current angle (knee 0.4 →
  0.9 on a loaded leg) kicked the body off the floor (pelvis +0.3 m/s, all contacts lost). Start new
  targets from the current angle.
- **After a get-up, re-sync the standing controller's state** (yaw from before the fall twisted the
  body). Look for other stale state when handing control between systems.
- **Benchmark on fresh seeds.** Tuned on seeds 1–8 it read 15/16; seeds 9–16 gave 7/16 at first. Use 16
  seeds (`tools/getup_pbench.sh 16`), and check the browser build too: Node and Chromium differ by
  ~1e-16 from the start and chaos does the rest.
- **Check the wall clock.** This whole rebuild took about an hour of session time; long debugging
  loops felt longer than they were.

### 4f. Combat spacing and wounds lessons (Dec 7; HANDOFF_v0.5-combat.md)
- **Measure the fight, not just the fall.** A duel probe with gap, idle-close time, hit position along
  the blade and attack count showed the real problem in minutes: fighters stalled at 1.7 m for ~35 s
  because forward footwork never progressed. Nick's "too close, then flailing" was that stall seen
  from outside.
- **Swing geometry decides which part of the blade lands.** With the swing keys the blade crosses the
  target line lying almost along it (θ≈5° at the crossing), so the contact point is simply the one at
  the target's distance: D ≈ 0.41·hs + s. Aim spacing at that, and shorten the hand radius when closer.
- **A step during the swing tips the body; a step before it doesn't.** The lunge (front foot steps as
  the wind-up starts) doubled falls: the step became a catch step and then a runaway chain. Stepping
  in deliberately first (weight shifted, then the foot) and striking from where it lands kept falls at
  the old level. Same for walking steps to close in at sword range (`closeWalk`): more falls.
- **Don't step onto a body.** Attacking a downed foe with a lunge/approach to point-blank tripped the
  attacker. Keep a gap and bend over instead.
- **Wire existing hooks before adding new ones.** `injuryScale`, `f.out` and `cannotStand` existed and
  were read everywhere, but nothing set them, so wounds were cosmetic.
- **"Flailing on the floor" was exhaustion.** Late-fight falls happen at stamina ~0.06; each get-up
  retry on empty muscles thrashes. Resting until stamina recovers looks better and wastes nothing.
- **Single-block A/B is noise for falls.** 16 duels × 40 s gave 16 and 26 falls for the same code on
  two seed blocks. Use both blocks; compare idle/tip/attacks (stabler) more than falls.

### 4g. v0.5b lessons (Dec 7; HANDOFF_v0.5b.md)
- **Measure the contact before blaming restitution.** "Rebounds too strong" was zero bounce: arms
  driving through a bind. A clash probe (approach vs separation speed, contact force over time) settled
  it in one run. Compliance belongs in the arm (scale the motor by the contact force), not in the solver.
- **Collision groups hide things.** Weapon and wielder shared a group, so the weapon passed through the
  body and nobody noticed in the numbers. Turning self-collision on helps standing (falls 42 → 24) but
  hurts the floor (pinned weapons); switch it by state and re-enable only when clear.
- **Bench populations move.** A change that removes easy falls (bind) leaves the harder ones, so a
  "get-up after the first duel fall" rate can drop while the get-up code is unchanged. Separate the
  population (who fell, where, near whom) from the skill (fixed knockdown benches such as getup_angles).
- **The solver's impulse is not the blow's energy** when the striker is light articulated bodies on a
  soft grip. Use the closing kinetic energy with a transfer floor, and say it's an estimate.
- **Spacing is two-sided.** The mace could never close while the sword retreated to keep its own wait
  distance. Hold ground when the foe walks in; let the out-reached side time its entry on an opening.
- **Launch conditions can make a plan impossible.** "Both feet planted" never happens mid-rush; for a
  short chambered blow, the capture point inside the base is enough.
- **Look at the picture.** The Node-side stick renderer (tools/frames.mjs) showed in one image what
  traces didn't: a sword propped on the floor, a fighter sitting up into the other's legs.
- Process: this thread ran ~1.7 h; the docs here and HANDOFF_v0.5b.md are the source of truth.

### 4h. v0.5c lessons (Dec 7; HANDOFF_v0.5c.md)
- **Find which joint owns a degree of freedom before tuning targets.** "Flat hits" weren't tracking error:
  the edge's roll about the blade is a forearm-pronation job (the wrist twists only ±0.3 rad), and the IK
  chose pronation for the blade direction alone. Searching the twist against the joint limits fixed it.
- **Realistic can mean slower.** Edge-aligned cuts are 15–19 m/s at the sweet spot vs 23–27 before,
  which is inside the real range. Hit energy comes from the transfer floor, so it barely moved.
- **Edges don't help against plate.** Aligning edges didn't raise serious wounds: mail and plate stop them.
  Lethality questions belong to the armour model, not the swing.
- **A stance switch is a step request.** Changing the lead foot when the weapon drops forced steps right
  after standing up; keep the trained lead.
- **Exhaustion explains many re-falls.** Fighters stood up at stamina ~0.06 and collapsed walking 1.5 s
  later; check stamina before blaming balance.
- **Kinematic reach before behaviour.** The pick-up got stuck 0.3 m above the floor: pelvis 0.4 hs plus a
  1.3 rad bend can't put a 0.52 m arm on the floor. Do the geometry first (kneel needed).
- **Bench populations again.** CALM duel benches freeze the foe where he stood, often on the fallen
  legs. Compare like with like (deterministic seeds) and read the pictures (tools/frames.mjs).
- Process: this thread ran ~2 h; docs here and HANDOFF_v0.5c.md are the source of truth.

### 4i. v0.5d lessons (Dec 7; HANDOFF_v0.5d.md)
- **Look at the distances before tuning probabilities.** No clinch started at first because blows land
  from 1.4–1.6 m pelvis to pelvis, not the footage's 0.8–0.9 m; the entry limit (1.05 m) was never met.
- **A grip is a force limit, not a weld.** The grab tore loose in one tick at 380 N while both arms swung;
  650 N plus a weaker seized arm (a hand on the wrist takes its leverage) holds for seconds. Count slip
  time, not a single saturated step.
- **Fast steps are still the enemy.** Quick front-foot steps into the clinch doubled falls (41 vs 24) even
  with a capture-point gate. Closing distance stays the hard part of every behaviour.
- **Tag falls by context.** "nearcl"/"clinch" tags showed the extra falls were catch-step chains while
  reaching, then (after gating on steadiness) mostly takedowns in the clinch, which the footage supports.
- **Picking the weapon back up has a cost.** Getting up armed fails more (v0.5b, again here); grab it only
  when it's right by the hand, and leave the rest to a standing pick-up.
- **Small tolerances matter in staged controllers.** A 0.3 s "foot lost" limit aborted rocks where the
  foot lifts briefly as the weight comes on; 0.8 s gave +2 of 17 get-ups at no cost.
- Process: ~2.7 h; this thread's docs are the source of truth.

### 4j. v0.5e lessons (Dec 7; HANDOFF_v0.5e.md)
- **"Spinning" was a target jump, not a weak grip.** The grip never slipped (0° median). A per-joint trace
  (actual speed, target jump per tick, error) showed the shoulder target flipping ~150° in one tick: an IK
  hint parallel to the arm's own line. Check hints for degeneracy wherever a pose puts the hand in line
  with the shoulder (overhead chambers).
- **Rotation vectors near 180° have two spellings.** Clamping per-axis limits on the wrong one gives a
  different pose. Pick the spelling the limits distort least.
- **Rate-limit set points, not just strength.** A muscle that can move its target anywhere in one tick
  makes any decision flicker visible. Human-rate limits (300 deg/s guard, 1100 strike) look deliberate.
- **Read the veto list when an action never fires.** The step-in needed stand + no weight shift + settled
  + facing + steady at the same tick; footwork kept one of them false for 6–10 s. Let the higher-level
  intent take over from the lower-level habit.
- **A step that can't reach the floor is a shuffle.** The foot hung in the air (weight still on the other
  foot), then a catch step dragged it back. Check reach from the hips before blaming balance.
- **Aim at the thing you want to hit.** The beat needed a moving aim point on the foe's blade and a head
  path through it; the generic swing keys swept past it by 0.2–0.5 m.
- **More activity, more falls.** Attacks ×1.7 and falls ×1.9: per attack about the same. Report both.
- Process: milestone 1 at ~1.1 h; docs here and HANDOFF_v0.5e.md are the source of truth.

### 4k. v0.5f lessons (Dec 7; HANDOFF_v0.5f.md)
- **Measure the stance you see, not the one you assume.** `tools/stance_probe.mjs` showed the guard
  stagger at 0.13-0.16 hs against a 0.22-0.30 spec, and about 20 catch steps per fighter per duel.
  Sample guard time loosely (standing, no attack); requiring both feet planted picked only the moments
  when the stance had already collapsed.
- **A pose IK built from the wanted hip, not the real one, lifts the unloaded foot.** The controller
  asked for hips 3-4 cm lower than they really were; the IK bent the knee for that lower hip, so a foot
  just set down by a step rose 1-2 cm off the floor, carried no weight, counted as airborne, and a catch
  step dragged it back. Fix: pose lightly loaded legs from the real hip height (`tune.ikRealH`).
  This one change doubled the effect of everything else.
- **Tolerances hide collapses.** The reform check measured each foot against the ideal around the
  centre (0.08 hs): a stance at half its stagger has each foot only 0.07 hs off, so it never reformed.
  Check the stagger itself (`tune.stagTol`).
- **Choose the stepping foot by intent, not by distance.** "The foot furthest from its ideal place"
  often picked the foot that had just moved and stepped it straight back. After a step opens the
  stance, the *other* foot follows (`tune.follow`).
- **Tried and dropped:** a scripted quick step pair without the weight shift (more catch steps and
  falls); stiffer or looser weight-shift gates (catch steps doubled); longer steps (stepReach 0.5,
  more catch steps); walking-gait closing in range (more falls); a hip-sink for the airborne foot (no gain).
- Process: about 1.3 h. Run-to-run spread on 32 duels is about ±6 falls: compare configs on the same seeds
  and don't read a 5-fall difference as real.

### 4l. v0.5g lessons (Dec 7; HANDOFF_v0.5g.md)
- **Count outcomes per attack, not hits per duel.** A per-attack probe (launch distance vs striking
  distance, outcome, phase) showed in one run that entries were launched ~0.5 m short and that a third of
  all attacks were mace beats that never touched the body. Hits per duel hid both.
- **A step moves the shoulders half as far as the foot.** The entry window used the full lunge length; the
  front foot travelled it, the body only half. Size launch windows by what the body travels.
- **Measure the gate before setting it.** Running with the gate off and binning hits by distance at the end
  of the wind-up gave per-weapon tolerances (sword lands ~85% out to 0.3 hs; mace falls to zero past
  0.2 hs). A single guessed tolerance (0.06 hs) called off 169 good blows.
- **Calmer is fewer, better attacks.** Longer pauses, fewer beats and a loaded chamber gave fewer attacks
  but more hits; falls didn't move. Pace and accuracy aren't a trade-off here.
- Process: ~0.6 h to milestone. Run-to-run spread is still ±6 falls on 32 duels; check two seed blocks.

### 4m. v0.5h lessons (Dec 7; HANDOFF_v0.5h.md)
- **Know the neutral grip.** The hand holds the weapon square to the forearm (hammer grip). Swing keys that
  ask the blade to sweep 220° about a locked wrist were ~100° unreachable, so the head trailed the hand. Trace
  commanded vs wanted vs actual orientation per tick before tuning distances.
- **Triggers that fire "after a wait" become habits.** The beat fired whenever a timer ran out, so it was 70%
  of the mace's actions. Tie an action to the situation it answers (his point in line).
- **New damage sources ripple into balance.** Fall wounds fed the balance assist's wound penalty, and the
  get-up bench dropped 26 → 15 before deciding what counts (skin/fat bruises don't). Re-run the get-up bench
  whenever the health model changes.
- **Contact speeds include solver glitches.** Ground contacts reported 50–130 m/s on a few frames; cap them,
  and leave feet out (every step is a ground contact).

### 4n. v0.5i lessons (Dec 7; HANDOFF_v0.5i.md)
- **Sample the blocked state, list the vetoes.** Binning every tick of "planning a blow at a downed foe" by
  the launch conditions showed one cause (always too far); the waiting spot was set in pelvis distance
  while the window is in shoulder-to-target distance. Put goals in the same frame as the gate that fires.
- **Check assumed body geometry against the real one.** The downward reach assumed a 0.35 hs shoulder drop;
  blows passed half a metre above the body until the number was honest.

### 4o. v0.5j lessons (Dec 7; HANDOFF_v0.5j.md)
- **Compare damage sources on one scale.** Weapon wounds had a ~13 J median and falls ~85 J: the sim's own
  numbers said falls hurt more than blows, exactly what Nick saw. Cap impact speed at what a fall can reach
  and check the median per source after any damage change.
- **Pace is footwork-bound.** Halving pauses and waits moved attacks +40% but time in measure stayed 75%:
  the approach (70% of standing time) is the limit, not the brain's timers.

### 4p. v0.5k lessons (Dec 7; HANDOFF_v0.5k.md)
- **Check the defaults that actually ship.** Two `Object.assign(Brain, ...)` lines set the same keys; the older
  one came last and silently undid v0.5j. A/B runs with `BRAIN=` overrides never saw it. After changing
  defaults, print the live values (`node -e "import('./src/combat.js').then(m=>console.log(m.Brain.exitP))"`).
- **Balance damping has a reference speed.** Damping COM velocity toward zero on the stance foot is right for
  standing and wrong for walking: it braked every step to ~0.14 m/s. Damp toward the wanted velocity.
- **Goal and gate in the same numbers.** The approach goal (0.21 hs past striking distance) sat outside the
  launch window (0.18 hs): the brain walked to a spot from which it could never launch.
- **One hurt per fall.** Damage per ground contact turned one fall into several wounds (each limb touching down
  while thrashing). Count events per source, not just energy.
- **Quick stepping without a weight shift still falls** (third thread to find it): +50-100% falls in every variant.
- **A push for speed needs a loaded foot** (v0.5l, seed 116): asking the stance leg for forward force through a foot
  that had barely touched down swung the foot forward instead, and the body fell back. Gate force requests on load.
- **Crossover rules must know which way the body falls.** "Cross only in front" sent a backward-falling body's
  catch foot forward. One rule fix cut falls by about a third.
- Process: ~1 h. Fall counts on 32 duels spread ±8 between seed blocks; check 2-3 blocks before believing a change.

### 4q. v0.6 active-ragdoll lessons (Dec 8; HANDOFF_v0.6.md, DESIGN_v0.6.md)
- **Measure what the person sees.** v0.6a's metrics (falls, pace, tracking error) all looked fine while Nick saw a
  fighter walking face first into the blade and arms flopping behind the back. Each complaint now has a number
  (tools/v6_metrics.mjs); add one for every new visual complaint before fixing it.
- **Authored poses must be feasible.** Keys asking for wrist bends past the limits or forearm twists of 2-4 rad
  made the physical arm lag, unwind and spin: that is the "flailing". A search for the nearest holdable blade
  direction (tools/v6_keyopt.mjs) cut arm error 21 -> 16° and doubled hits landed. Run it after editing keys.
- **Spacing reads the point, not the body.** Reach numbers said Domas was safe; the sword point stuck out 1.0-1.2 m
  at face height. Hold outside the point and enter with the blow.
- **Bumps are not blows.** Treating thigh-on-thigh contact as a hit (Jr up to 30) knocked fighters down on entries.
- **A taller stance falls more** (+25-40% at +3-5 cm pelvis). Deep stance buys balance; liveliness has to come from
  bounce and weight shift instead.
- **Get-up success needs upright, not just height:** the old test failed rises that were still straightening.
- Fall counts on 16 duels swing 12-33 for the same build; decide on 64 duels.
- **Strength loss alone is invisible under a pose servo** (v0.6c): wounds cut joint strength, but the arm motors had
  so much headroom that a broken forearm still tracked its swing. Wounds have to change the plan too (slower blows,
  looser tracking, hand switch, limp), not only the torque cap.
- **Clash reactions cost balance**: making clashes push back through arm and trunk raised falls ~40 -> ~59 per 32
  duels, and no single part of the reaction explained it. Every added perturbation finds the weak balance.
- **Animated legs ended the folding falls** (v0.7): kinematic pelvis + legs and a stability meter turned the top fall
  cause of every build since v0.2 into zero, and arm tracking improved 20 -> 8.5° because the trunk now sits on a
  steady base. The meter is very sensitive to its scale (J 40 -> 80 took meter falls from 59 to 2 per 16 duels).
- **Clashes need a winner.** Equal and opposite contact impulses with equal reactions made a mace blow on a sword
  look like nothing. Split the reaction by each weapon's momentum into the contact, and hold the struck weapon
  aside for a moment: recovery time is the number players feel, not the impulse.

## 5. Where human help would be valuable
1. **Reference motion, even rough:**
   - a short phone video of someone doing the sword and mace stances, a slow overhead and a
     diagonal swing, from the side and from the front;
   - a few numbers read off it (foot spacing, how far the hips drop, how much the torso leans, when
     the rear heel lifts) would replace guesses in `stances.js` and `SWING_KEYS`.
2. **Decide the "realism vs watchability" line for recovery.** Real fencers stumble but rarely fall
   from their own swing. Options:
   - (a) keep pure muscles and accept slower progress;
   - (b) allow a *bounded* "reflex" budget: extra joint strength for 200 ms during recovery,
     framed as an adrenaline or reflex stat, still muscle torque and no external force;
   - (c) lower attack commitment (smaller swings) until balance catches up.
   - My suggestion: (b) as a tunable stat, logged, off by default.
3. **Accept a scoped milestone?** Given the difficulty, it may be better to build the
   body-integrity tab and the v0.3 damage model now, with fighters that fall sometimes, and return
   to balance with injuries in the loop. Falls are part of combat and generate interesting
   damage. The user asked for balance first; this is a suggestion to revisit, not a decision.
4. **Watch the build** (`?debug=1` shows the capture point in red, support in green, goal in blue)
   and describe what looks unnatural. Visual judgement has repeatedly caught things the numbers
   missed (fighters staring without swinging, self-induced falls).

## 6. Design ideas parked for later
- **Fatigue and injury as balance inputs:** `strengthScale` per joint already exists; nerve damage
  lowers it, and balance must cope automatically (a good v0.3 test).
- **Planning AI:** attack only when the capture point margin is large; abort the windup if a catch
  step becomes likely; choose stance variants (braced when hit often, mobile when chasing).
- **Body-integrity tab:**
  - DF-style list per fighter: part name, colored by worst tissue state (white none, yellow bruise,
    orange torn, red broken or severed, grey missing);
  - layers shown on tap;
  - fed by the same damage events as the log.

## 7. Process lessons
- Every published build: bump `VERSION` (shown in the app's bar and title) and republish the artifact with
  title "Ragdoll Arena <version>" (release checklist in HANDOFF_v0.5i.md).
- Always A/B on two seed blocks; run-to-run variance is ±2 s on survival.
- Keep every experiment behind a `Controller.tune` flag defaulting to the old behaviour until it
  wins. Several "fixes" today were reverted this way within minutes.
- Trace the *first* thing that goes wrong (often 0.5 s before the fall). The fall itself is noise.
- Sessions get long and context runs out: commit and write the handoff before big rewrites.

### 4r. v0.7c lessons (Dec 8; HANDOFF_v0.6.md v0.7c)
- Measure against the reference before tuning: the "stiff" stance was 0.19 H long vs 0.35-0.6 H real, and the guard
  had 16 s statue runs. tools/v6_footwork.mjs prints both.
- A longer stance needs the step reach and stride limits raised with it, or feet never land on their target and the
  fighter re-steps forever (falls doubled before this was found).
- Quicker steps + per-step hip sway whip the physical arms (forearm flail x3). Keep the pelvis quiet; let the feet move.
- "Who wins" needs its own probe (v6_matchup.mjs): Domas's dominance looked like an AI problem but was kit (no helmet).
- A parry that chases the weapon every frame moves wildly; read the blow once and set the block.
- Event bookkeeping can be one-sided (parry only counted for one contact body): check both orderings.

### 4s. v0.7d lessons (Dec 8; HANDOFF_v0.6.md v0.7d)
- Probe the falls before tuning footing: v6_falls.mjs showed most meter falls were tiny hits on a near-empty meter,
  not big hits mid-step. Recovery behaviour (set your feet, refill faster) fixed what footing numbers could not.
- Measure every defensive answer against whether the blow still landed (v6_matchup `def`): a stop-thrust after the
  mace starts is too late (0.3 s), but a thrust into the approach works. Timing windows beat reaction tuning.
- More counters amplify whoever hits harder: each new riposte path gave Domas more head smashes. Check wins after
  every reaction-loop change, and look at end causes (`lostBy`) before blaming the AI.
- A probe aggregator that concats arrays must tolerate a worker that never created the array (par_v6.sh crashed
  once no fall happened in one worker).
- Don't start a background batch and then edit the sources: later workers load the edited code.
- (4s, v0.7e) "Use the range" needs measuring (v6_range.mjs): the swordsman was in a move 72% of the time the mace
  was close, so a give-ground rule that only ran while idle did nothing. Footwork rules must also run in recoveries.
- (4s, v0.7e) Nick: don't balance the 1v1 by win rate (not representative of battles). Fix mechanics, report wins only.

### 4t. v0.8a group-fight lessons (Dec 8; HANDOFF_v0.6.md v0.8a)
- Profile before choosing a new engine: 5v5 was 0.97x real time, and three local fixes (group-box broadphase, scalar
  joint solve without temporaries, elbow swivel search every 4th solve) made it 1.45x headless and ~0.5 s per sim
  second in Chromium (8v8 ~0.63 s). Rapier was not needed. The scalar solve is bit-exact (1v1 md5 identical with
  RIG searchEvery 1); only the swivel cache changes results, within duel-to-duel noise.
- Count friendly fire by cause before "fixing" it: 26% of ally wounds looked like friendly fire, but nearly all were
  fallen bodies and weapons piling on each other, not swings. Deliberate blows at allies were ~0.
- Two on one only wins if the second man exploits the first one's hold: with plain target choice the lone fighter
  won half the 2v1s. Attacking a man whose attention is on someone else more often and from closer in (G6.freeK,
  freeIn) made the pair win 10/12.
- The flail metric (flail / guard time, counted only outside moves) is biased by how much of the time fighters are
  idle; per-sample forearm speed showed groups no worse than duels. Don't chase that number across scenarios.
- Keep a blow on the man it was started at (MoveRun.foe): the brain re-targets during a wind-up in crowds.
- (4t, v0.8b) "Glitch" counters are worth reading by cause: the >40 m/s impacts in big fights were animated feet
  (kinematic, infinite mass) crushing fallen bodies into the floor. Kinematic parts must not collide with lying ones.
- (4t, v0.8b) A 120 Hz step held up for the duel once every per-step constant was made per-second (rig rates, force =
  impulse / h, bind smoothing); search for literal 240s before changing the step.
- (4t, v0.8b) After the easy wins the cost is flat across solve, GC, rig and broadphase: crowds past ~30 need a
  level-of-detail tier, not more micro-optimisation.
### 4u. v0.9a shield lessons (Dec 8; HANDOFF_v0.6.md v0.9a)
- Mass ratios break the joint solver before strength does: a 7.5 kg board on a 0.5 kg hand shook the arm at 12-80
  rad/s even standing still. Keep the solver body light (1.6 kg) and hang the rest of the weight on the forearm as a
  force; the arm still feels it, and the speed / stamina / turn costs carry the rest.
- Don't "fix" a shaking attached body with an absolute-velocity feed-forward (wFF = -parent spin): with a light parent
  it is positive feedback (hand spin 40-80 rad/s).
- Count blocks per blow, not per contact: a mace's two bodies and a blade sliding across planks gave 2-4 "blocks" per
  blow, and guards resting on the board counted as dozens more.
- A shield held in a fixed place in the root frame makes its man invulnerable: it has to turn with the trunk and open
  for his own blow, or nobody can ever hit a shield man in front of him.
- Kinematic feet crush a fallen man's shield like they crushed fallen bodies (4t): everything a downed fighter holds
  must be marked lying.
- (4u, v0.9b) A second hand on a weapon is a closed loop: give it a point joint with no muscles (the hand turns freely)
  and a strength cap, aim the hand at the real haft (not the pose's), and make that arm soft while it holds; two stiff
  arms fighting through the haft is what shakes. Never point the off hand's wrist along a greatsword's grip: the
  twist alone was 2.4 rad/s of forearm spin.
- (4u, v0.9b) A long reach only matters if the other man can't get past it: with an open field the lance kited the
  sword forever until the brain learned to rush in once the point was spent.
- (4u, v0.9c) A projectile at 48 m/s moves 0.4 m per 120 Hz step, more than a limb's width: never give it to the
  contact solver as a body; integrate it by hand and ray-test each step's segment (nearest hit wins).
- (4u, v0.9c) A shoulder-fired stock can't be aimed through the arm rig: weapons sit square to the forearm and the wrist
  clamps 30-60 degrees short. Let the grip joint turn the stock onto the aim line in the world (keep its own roll, a roll
  target pins the grip on its cone limit) and send the off hand to the aim line, not to the pose's haft.

### 4v. v0.10a interface lessons (Dec 10; HANDOFF_v0.6.md v0.10a)
- Keep UI state out of the sim: effects are driven from log events (add a `point` to the event, never a hook in the
  physics), the camera's zoom/follow only change the view. Then replays and headless probes stay identical.
- Kill credit needs memory: wounds that bleed out later belong to whoever opened them, so bleed sources are tagged when
  they appear (refreshInjury adds them right after the wound's log event).
- Blood stains need a cap and a low drop-to-stain rate; at 1 stain per drop the floor went solid red in 15 s of 8v8.

### 4w. v0.10b performance lessons (Dec 10; HANDOFF_v0.6.md v0.10b)
- Measure the engagement distribution before building LOD by engagement: a single long line meets everywhere at once,
  so nobody is far from a foe. LOD pays only with depth (reserves) or approach phases.
- Animating a calm fighter whole is not enough by itself: his brain, rig and broadphase pairs still cost. Running his
  rig every 4th step (kinematic bodies carry velocity between) and skipping all-kinematic group pairs did more.
- Kinematic bodies are walls: a calm man's lance pushed allies in front at > 40 m/s (glitches). Calm bodies skip their
  own side.
- The real ceiling is per active ragdoll (~70-85 ms CPU per fighter per sim second at 120 Hz headless): about 25
  fighting at once in real time in this container. Bigger battles need depth, or a cheaper fighter tier.

### 4x. v0.11a lessons (Dec 11; HANDOFF_v0.6.md v0.11a)
- Relative strength isn't enough for small bodies: the weapon doesn't shrink with the wielder, so arm and grip strength
  need a floor or the solver spins the weapon (goblin + lance: 85 glitches in 2 fights, 0 with the floor).
- A lob on a compressed battlefield can't be both a visible arc and realistic speed under real gravity. Fly it slow and
  high (real gravity, visible), strike at a war arrow's speed (hitV): the chaos comes from the long flight time.
- "Miss distance" at the ground lies for lobbed shots: an arrow aimed at the chest lands ~1.5-2 m beyond its man.
- Low long shafts (a dwarf's lance) meet animated legs: the same crush as feet on corpses (4t). Shafts skip kinematic legs.
- Check every scenario path after changing spawn code: `range` (all crossbows on one side) had been NaN since v0.10b.

### 4y. v0.11b giants lessons (Dec 11)
- A big body falls from everything unless EVERY balance input scales with mass: footing, hit tiers, wound drain, and bumps. Bumps were the worst: an uncapped body-check impulse from a 520 kg mass knocked smaller men flying and the reverse impulse tipped the giant. Cap a bump at the lighter body's momentum.
- Toughness has to reach bone too (thickness + breakJ), otherwise a giant's arm still snaps on the first mace blow.
- Muscle loss per wound must shrink with size (woundK), or one cut lames the giant like a man.

### 4z. v0.12a creature lessons (Dec 11)
- Mirror per-side data in one place: legs written for the left side and used for both put the left and right legs in the same spot
  (it looked like two-legged horses until a top view).
- Global name tables (PART_NAMES, DRIVES) need unique part names per creature: the last creature defined silently renamed the others.
- A two-bone leg only has high "knees" if the femur is short and the tibia long relative to the hip-foot line (spider: 0.8 / 1.72,
  feet 1.3 m out); otherwise the tibia hangs vertical and the legs read as a table.
- Static blow tests (a scripted blow at a standing man) say little: man vs man also mostly meets the guard. Measure in fights,
  equal numbers first (3 vs 3), then outnumbered.
- People were kept a leg-span away from arachnids (separation radius included the legs) and could out-reach them forever; the legs
  don't touch people, so separation uses the body only.
- A natural weapon that picks its own moment (the sting) is far simpler than wiring it through the brain, and it turned the weakest
  creature into the strongest.

### 4z2. v0.12b rhino lessons (Dec 11)
- An animated (kinematic) part has infinite mass: anything pinned against it explodes. Cap its contact force (`contactF`) rather
  than fighting the glitch counter; the push still bowls men over.
- Separation footprints decide what can touch: a part included in the footprint can never strike. Leave weapons (horns) out.
- Scale the "one clean hit ends it" rules by size: concussion per kg of skull, a small deep brain (`organR`), organ bleed rates for
  new organ names (an unknown organ name silently fell back to 0.005 and made a 1800 kg beast immortal).
- Probe first with a log trace of one fight (/tmp-style script printing e.text) before tuning numbers: each of the three rhino
  problems (no horn contact, one-stab brain kill, concussion KO) was obvious in the first 3 s of the log.

### 4z3. v0.13a dinosaur lessons (Dec 11)
- A natural weapon's energy must be capped by what the weapon really is: a lunging head (5 kg x 2 at 12 m/s, kinematic) made
  720 J "bites" that fractured skulls through steel. Cap per feature (`maxE`) and give jaws little concussion (`concuss`).
- Any kinematic part that moves fast and isn't the weapon (the raptor's neck) becomes a club: let it meet only weapons.
- An animation that only runs inside a guard (`if (def.charge) updateGore`) silently never ends for a new creature kind: the bite
  state stayed set forever and the raptor never bit again. Trace the brain state over time first (/tmp/trace2-style).
- Cap the contact force of EVERY animated part, legs included, not just the heavy body: 600 N on legs removed nearly all
  weapon-vs-leg solver glitches for all creatures.

### 4z4. v0.13b lance charge lessons (Dec 11)
- A charge must commit: steering at a moving aim point every think made the centaur circle its man at full speed (it never
  got "past"). Lock the heading once the thrust starts or he is close.
- Anything rigidly carried by a fast heavy body (a lance on a centaur, the rider's own trunk) jams between it and a man and
  explodes in the solver. Let the weapon pass on after its strike (`passT`) and cap the trunk's push (`contactF`).
- Run old scenarios after any physics change, and check suspicious glitch counts against the previous commit
  (`git checkout <old> -- src`): the 900-glitch fallen-shield case was older than this thread.

### 4z5. v0.13c carried mantlet lessons (Dec 11)
- Measure the thing the feature is for, against the same scenario without it: "bolt wounds on the advancing side in the first
  10 s" (0 vs 16) said more than any whole-fight total, which the melee afterwards drowns.
- A formation that has to assemble in the open loses its point: men facing forward sidestep at 0.35 m/s and took 5 s to form,
  under fire. Face the spot while far from it, and at t=0 just place the crew in formation.
- A shooter that holds fire on hidden men makes cover invisible to the viewer. Let it shoot into the board: the cover is seen
  working (bolts stuck in the planks).
- Anything pressed between a person and an infinite-mass box (a shield) explodes; let thin held things pass boxes.

### 4z6. v0.14a player takeover lessons (Dec 12)
- The intent layer (wantV / wantYaw / startMove / startParry / startBlock) was already the whole interface between brain
  and body, so a player is just another brain. Keep it that way: any new AI ability should be a puppet call a player can
  make too.
- Fairness lives in the gates, not in the player code: canAct, canParry, stamina, unsteady, recovery. The only player
  rule added is the shield's 0.14 s read delay, so a held shield isn't a perfect auto-block.
- The camera must only ever be read by the page. The lock target *is* input (it changes facing and the target), so a
  determinism check must give every camera the same lock, not let each camera pick its own.
- The renderer's canvas camera (yaw/pitch/dist/target) was enough for a third-person view: eye at yaw = fighter yaw + π,
  target shifted along the view's right vector for the shoulder. Portrait phones need the distance scaled by aspect.

### 4z7. v0.15a terrain lessons (Dec 12)
- Make the new world optional at the root (no `world.terrain` = old code path) and prove it with a bit-identical replay
  against the previous commit: a single `qrot`-vs-direct rounding difference (1e-17 in a get-up hand target) was enough to
  make 4 of 6 scenarios diverge after 5 s. Trace per-frame hashes to the first differing fighter and frame.
- A smoothstep's steepest point is 1.5x its average: ditch banks designed at 1.1 grade had 1.6 in the middle and counted as
  ledges (men "fell" walking in). Use near-linear ramps where a slope class matters, and sheer steps (one cell) for ledges.
- "Can't climb back" must also mean "won't go down": beasts walked down ditch banks they couldn't leave and died trapped.
- Don't let the walking AI fall off things at all; falls should come from being driven (stagger, shove). 8 walk-off falls
  in 2 fights read as stupidity, not danger.
- Footing penalties multiply: mud x steep bank x hit took footing to 0.43 and tripled falls. Put a floor on the product.
- Measure the spec claim directly (uphill side vs downhill side), not just "it runs": the first hillside run had the
  downhill side winning 3-0.
- In a painter's renderer, terrain quads can join the sorted list if each counts as far as its farthest corner (+ margin);
  then shadows and decals must be items too, or the quads paint over them.

### 4z8. v0.16a performance lessons (Dec 12)
- **One literal can slow every vector in V8.** `{ x: [lo, hi], y: .., z: .. }` (joint limits) used the same hidden-class transitions as `{x, y, z}` vectors and generalized their fields from unboxed doubles to tagged "any". After that, every `v.x += ..` allocated a heap number. `node --trace-generalization` shows it ("x:d ... ->t"). Keep non-number xyz objects in their own class.
- A keyed store of a double (`obj[k] = 1.5` with k a variable) boxes; use a typed array with an index.
- Container timing drifts +-20% between runs. Compare only paired, back-to-back runs (median of per-round ratios), and keep a replay hash so "no behaviour change" is proven, not assumed.
- Combat stats (falls, wounds, kills, fight length) did NOT catch coarser steps or fewer solver passes. A wobble metric (change in chest and head spin between 1/60 s frames) did, at z +2.5 to +6.5. The solver runs close to its stability limit, so don't trade steps or passes for speed.
- Biggest single win: filtering bodies against the other group's box before forming pairs (the sorted pair list was ~10k a step).

### 4z9. v0.17a sim worker lessons (Dec 12)
- **Mirror instead of serialising the world.** Construction is deterministic, so the page builds the same arena and only poses, a few numbers and the log travel. A fingerprint of the built arena guards the assumption.
- **Prove the picture, don't assume it.** Drawing both arenas through a recording canvas and diffing every call found every missed field in minutes (shield cracks, creature mount flags after a sever, the lazily made injury record) and float32 rounding (a 89% vs 90% strength label; glow alpha strings). Send poses as float64: the cost is trivial.
- **Browser and Node do not replay bit-identically** (different V8 versions round some Math functions differently). Compare a worker run with the page-thread build in the same browser, never with Node.
- Interpolation pacing: snapshots arrive unevenly (8-30 ms). Advance the shown time at the worker's smoothed pace with a gentle pull toward a target lag of a few recent peak gaps; a fast correction or a tight lag clamps to the newest snapshot and stutters (40 of 295 frames at 0.75 gaps, 0 at 3 gaps).
- In the container the page's frame is mostly Chromium's software raster; the mirror itself is under 1% of the main thread.
