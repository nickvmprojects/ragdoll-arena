# Handoff v0.6 (active ragdoll): v0.6a + v0.6b (Dec 8 2026)

Read DESIGN_v0.6.md first (the why), then this (the state), then INTELLIGENCE_v0.2b.md §4q (lessons).
Branch `claude/project-thread-fhkq0k`, PR 12 (draft, stacked on PR 11). Live build: "Ragdoll Arena v0.6b".

## What v0.6 is
Muscles follow authored key poses (Euphoria/Exanima style); physics resolves every contact; reactions (flinch,
stagger, down) are picked from the real blow impulse. Code in `src/v6/`:
- `rig.js` kinematic rig + IK (legs two-bone, arms with elbow swivel search, forearm twist with rate limits);
- `puppet.js` the muscles (joint targets, velocity servo, FF), stepping, balance assist, reactions, get-up (P6 tunables, env `P6`);
- `moves.js` guards, moves (keys: t, hand pos h, blade dir b, twist, lean, dip), parry timings, targets;
- `brain6.js` the fencer (B6 tunables, env `B6`); `sim6.js` Arena6/Fighter6 and hit settling; `main6.js` UI.
Build: `node tools/build6.mjs` (version from `VERSION`). `tools/build.mjs` still builds v0.5.

## Review tools
- `tools/par_v6.sh N SECS` (env S0, P6, B6): 4 workers x N duels. `tools/v6_quick.sh S0`: 16 duels x 30 s, short line.
- New in v0.6b, `tools/v6_metrics.mjs` (inside the probe's `look` block), for Nick's v0.6a report:
  bladeTouchPct (opponent's weapon on my head/trunk while it is not a blow), walkInsPerMin, pointAtFacePct,
  handBehindPct, selfTanglePct (own weapon on own trunk/head/upper arms), flailRadS (forearm spin vs chest on guard),
  kneeDeg, bobCm, swayCm, weightShiftPct, holdStepsPerMin.
- `tools/v6_keycheck.mjs` (joint targets outside limits per key), `tools/v6_keyopt.mjs [kind] [cone]` (searches a
  blade direction near each key that the wrist can hold with little forearm twist; `JSON=1` for patching).
- Visual: `node tools/snap.mjs out.png "seed=2&sheet=2.6,2.7,...&focus=1&zoom=2&cam=side"` (output path first).

## v0.6b changes (Nick, Dec 8: "Domas walks into the blade face first; arms flail, stuck at armpit or back; stances stiff")
1. Spacing: the brain measures how far the opponent's point sticks out; a shorter weapon holds outside it
   (`B6.pointGap`) and enters with the blow, walking in through the wind-up (`B6.entry`, `entryV`), never walking
   onto the point (`pointAvoid`). Sword guard point raised (b [0.08,0.75,1]).
2. Body bumps are pushes, not blows: only weapons, hands and feet call `onHit` (entries had made thigh bumps knock down).
3. Arms: 39 guard/move keys re-aimed with v6_keyopt (wrist in limits, forearm twist under ~1 rad); chamber hands
   moved off the top of the head; mace guard upright beside the shoulder (was lying on it: the "armpit" look).
4. Stance life: a small bounce and weight shift while holding (`P6.stance`). A taller guard (depthAdd 0.03-0.05)
   made falls worse (+25-40%) and is off.
5. Get-up: rise waits for the trunk to come upright as well as up (`okTilt`), kneel phase 1.0 s: isolated get-up 12/12.

## Numbers (64 duels x 40 s, seeds 1-64; v0.6a = 32 duels; v0.5l = 32 duels)
| | v0.5l | v0.6a | v0.6b |
|---|---|---|---|
| attacks / fighter-min | 9.1 | ~19 | 20.6 |
| blows landed / min | 3.6 | ~5.4 | 7.6 |
| duels ended | 1/32 | 11/32 | 35/64 |
| falls per 32 duels | 43 | 54 | 40 (15 of them knock-outs) |
| down time | 37% | ~15% | 18% |
| arm R tracking error | - | 22° | 16.5° |
Look metrics (v0.6a 16 duels -> v0.6b 64): walk-ins 16.2 -> 4.6 /min, point at face 22% -> 2.7%, blade on face
or trunk 11.5% -> 5.3%, hands behind back 2.4% -> 0.85%, weapon tangled in own body 12.3% -> 8.6%, forearm spin
1.0 -> 0.86 rad/s, pelvis bob 0.05 -> 0.37 cm, weight shift 3.8 -> 7.9%.

## Weak / next
- Falls: 'low' (legs fold) still ~15 per 32 duels, mostly Domas after knee wounds (injury strength 0.3-0.45).
- Wrist anatomy: the wrist's x axis (±1.2) is radial/ulnar deviation for a hammer grip and z (±0.6) is flexion;
  real ranges are the other way round. Many chambers need the wrong axis. Fixing it means re-running v6_keyopt.
- After an entry the fighters often end chest to chest; there is no clinch or exit logic in v0.6 yet.
- Stances still deep (knee ~64°); a taller guard costs balance. Foot placement while moving is the next lever.

## v0.6c (Dec 8, Nick: "wounds do nothing; clashes don't push the fighters")
Wounds (`P6.wound`, `Puppet.limbUse / armRuined / onWound / updateSwitch`, `takeGrip` in combat.js):
- Each limb's use = min of its joints' injury strength (and the grip for the weapon hand). The weapon arm's use
  slows the whole blow (`rateMin`), loosens its tracking (kp, motor, feed-forward) and lowers the attack rate.
- A ruined weapon arm (broken or cut bone in upper arm / forearm / hand, severed, or use < 0.3) hands the weapon
  to the other hand: the off hand reaches for the handle, takes a new grip (keys are mirrored, `Puppet.wh`), the
  ruined arm hangs. Off hand blows are 0.8x as fast. Both arms ruined: the weapon drops; a disarmed fighter keeps away.
- Legs: walking speed and stride scale with the worse leg; a limp (quick off the bad leg). A broken thigh keeps
  the fighter down (legsCanStand).
- Visual check: `snap.mjs ... "seed=1&break=0:forearmR@3&sheet=..."` breaks a part's bones at time T.
Clashes (`P6.clash`, `Arena6.pendingClash`, `Puppet.onClash(speed, J, dir)`): the contact impulse is gathered
over the clash (capped at 1.5 kg x closing speed). The weapon arm gives (muscles slacken in proportion to J over
arm strength), the trunk leans with the push, poise drains, J/use > 14 N·s rocks the fighter back (0.2 s stagger),
J > 26 x use x strength tears the weapon out of the hand.
New metrics (probe `look`): blowSpeed and walkSpeed by limb state, switches, drops, disarms, clashJ, clashHandCm,
clashTrunkDeg, clashStaggers.

Numbers (64 duels x 40 s): blow speed healthy arm 6.2 m/s, hurt 4.9-5.1, off hand ~3.8; walking healthy legs 0.57,
hurt 0.46 m/s; 5 hand switches, 10 drops (4 disarms); clashes ~2.8 N·s, hand knocked ~29 cm off its pose (23 with
reactions off), trunk 6.3° (5.0). Cost: falls 40 -> ~59 per 32 duels (mostly 'low'); isolating stagger, lean,
poise and arm give each stayed within the ±8 seed noise, clash reactions off gave 50 on the same block. Duels
ended 27/64 (35). Next: balance under perturbation is the weak link (legs fold), and a weapon pick-up.

## v0.7 (Dec 8, Nick approved animated legs; also asked: severed parts must come off; mace vs sword asymmetry)
Design: DESIGN_v0.6.md "v0.7 change" and "Losing parts" (limb-loss table).
- `physics.js`: `Body.setKinematic(on)`: animated bodies (no mass for the solver, collide with dynamic bodies, skip
  ground and gravity, integrate their given velocity); joints and contacts between two animated bodies are skipped.
- `puppet.js`: `P6.anim`, `P6.stab`; `setAnim`, `animateLegs` (rate-limited velocities onto the rig), `footing`,
  `drain(amount, src, dir)`, `push`, `trunkCheck`, `onHitStab`, `knock(hold)` (a struck weapon held aside, then
  back to guard). While standing the balance assist and the fold checks are off.
- `sim6.js`: `separate()` keeps the two roots apart; bumps push both roots and drain a little; `sever(f, part)`;
  clash share from each weapon's momentum into the contact (effective mass = inertia about the hand / r², capped
  at its mass); `clashJ` events carry shA/shB.
- Mace 1.8 -> 1.4 kg (head 1.2 -> 0.9): its inertia about the hand was 2.3x the sword's (now ~1.7x).
- Metrics: probe `fallSrc` (which drain emptied the meter), `drainsPerMin`, look.clashByWeapon {share, handCm
  (hand moved vs chest in 1 s), recoverS (until he can act again)}, look.severs. weightShiftPct reads 0 now
  (animated feet carry no contact load).

Numbers (64 duels x 40 s): falls 53 per 32 duels = 27 meter + 26 knock-outs, **0 from folding legs** (v0.6c: ~59,
mostly folding); duels ended 55/64 (median 8-9 s); blows landed 10.2/min; arm tracking error 8.5° (v0.6c 20°);
clash share sword 0.70 / mace 0.30; after a clash the sword can act again in 0.62 s, the mace in 0.36 s; walk-ins
3.7/min; 8 severs/switch/drops events per 32 duels ~ 0.5 switches, 7.5 drops (6 of them disarms).
Weak / next: fights end very fast (knock-outs at ~8 s); disarms may be too common; no weapon pick-up; a fighter
missing a leg just lies there (kneel / crawl planned); stances are animated but still the same deep guard.

## v0.7b (Dec 8, Nick: names coloured in the log; short 1v1 fights are intended; footwork still stiff)
- Log: fighters' names (and "Name's") in their force-arrow colours (main6 addLog).
- Footwork (`P6.stance`): guard 4 cm taller (balance no longer limits it), rear heel raised 0.35 rad (pitch about
  the toe), stepping foot heel-off then heel-strike, the pelvis rises through a step and settles at landing, hips
  turn with the step. Bug found: with animated legs the plan must not re-read the physical feet (physPlant) or the
  physical pelvis; the raised heel fed back into the plan and tripled stepping. The root and foot plan are the truth.
- Fight length: Nick wants 1v1 short (a couple of good blows decide it); groups bring the chaos. Don't lengthen.
- Reference clips requested (thread "Gather footwork reference clips"): side-on sparring footwork, 45° view,
  slow-mo passing and gathering steps, idle guard. Next footwork pass should be built from those.
Numbers (64 duels x 40 s): falls 48.5 per 32 duels (25.5 meter + 22.5 knock-outs), 0 folding; ended 52/64;
blows landed 9.4/min; clash share sword 0.64; sword recovers 0.56 s vs mace 0.45 s.

## v0.7c (Dec 8, footwork from the reference clips; Nick: block and counter, sidestep, Domas dominates with overheads)
Live: "Ragdoll Arena v0.7c". References: REFERENCE_footage.md §12-§16 (PR 13).
- **Guard** (`P6.guard`): from the §12 numbers. Stance length 0.19 H -> ~0.4 H (sword stagger 0.72 hs, mace 0.62), width ~0.22 H,
  rear toe ~60°, 50/50 weight, hips 0.55 rad off the line, pelvis ~86% of standing. `walk.reach` 0.42 -> 0.55 and `maxStride`
  0.8: the old reach clamp kept the long guard's feet from ever arriving (constant re-stepping, falls x2).
- **Never still** (`P6.fidget`): every 0.3-0.5 s a knee sink, heel lift, rear-foot pivot on the ball, or (every 0.5-1 s) an
  adjusting step to a new spot (`fOff`, fades while moving). Statue runs: max 16 s -> 0.6 s (tools/v6_footwork.mjs).
- **Steps**: stepT 0.25 / entry 0.2, the next foot may lift at 80% of the last step (overlap), landing squash, slight lean
  into travel (`P6.gait`). Footing is weak only mid-swing (sin profile) and a long base holds better (`guard.baseK`).
  Hip sway per step cut to 0.02 (it whipped the arms once steps got quicker: flail 2.2 -> 0.9 rad/s; v0.7b 0.7).
- **Blocks** (`P6.block`): the parry reads his blow once (target part + blade angle at the aimed key), sets the blade across
  that line 0.28 m out, within arm's reach; braced parry x2.5 effective mass in the clash split, oblique blade contact
  passes less impulse (`REACT.parryBrace`, `oblique`). A met parry can turn straight into a riposte (`ripostable()`).
  Parry/clash count fixed (sim6 only counted fb's parry). Parries that met: 50 -> 140 per 64 duels.
- **Sidesteps** (B6 sideP 0.3): a read blow may be voided off its line (to his outside; away from a horizontal swing) at
  1.3 m/s (`walk.vDodge`, `dodgeAcc`); his miss is answered. Circling comes in lateral bursts (circleBurst).
- **Matchup**: Domas won 22/24 finished duels (tools/v6_matchup.mjs). Cause: Urist had no helmet; mace head blows ~70 J.
  Nick picked "steel cap for Urist" (anatomy mailPadded). Head blows now add up (`CONCUSS` in sim6: x0.5 through a helmet,
  dazed 45 J, out 100 J). Sword weights blows away from plate (`hardFor`, B6.plateW). Wins now ~10:6 Domas.
- 64 duels x 40 s vs v0.7b: ended 53 (57), end median ~14 s (7) - longer because of the cap, first real wound ~4.4 s,
  falls 124 (98; meter 81 vs 50, KO 43 vs 48), arm err ~10° (8), flail 0.9 (0.7), walk-ins 2.9/min (3.3).
- Weak / next: meter falls up ~60% (more steps = more mid-swing hits); ripostes still rare (~1 in 3 met parries; the
  riposte needs range); legs err 3-6° (rig outruns anim maxV on quick steps); pass / gather / triangle step types (§14)
  not built as distinct steps yet; armour-scaled stance (§16) not built.

## v0.7d (Dec 8, Nick: "they need to react to each other to block and counter; sidestepping is a big part; feet move faster than weapons"; coordinator: fewer meter falls, shorter duels, more ripostes)
Live: "Ragdoll Arena v0.7d". New probe `tools/v6_falls.mjs N SECS [SEED0]` (every meter fall: source, meter before,
drain, footing, move, part). `tools/v6_matchup.mjs` now also prints per defender each read's answer and whether the
blow still landed (`def`, "smash:void" = [read, landed]), riposte triggers (`ripBy`), spoiled blows, thrusts into the
approach (`intos`), what ended each duel (`lostBy`) and real wounds by part (`real`; `~` = no real damage).
- **Meter falls** (`P6.stab`): 70% of v0.7c's meter falls were small hits on a fighter already under 0.3, caught
  mid-step. A shaken fighter (meter < steadyAt 0.5) now sets his feet: walk clamped to 0.3 m/s, step threshold x1.8,
  no adjusting steps, no new blows (a riposte or a strike at a downed man still allowed); the meter refills after 0.25 s
  (not 0.5) and x1.8 while both feet are down; drains under 0.04 don't restart the wait; hits under 3 N·s don't shake
  (`hitJ0`); mid-swing footing 0.6 -> 0.7.
- **Reading a blow** (brain6): think tick 0.1 -> 0.05 s. The answer depends on the blow's line: vertical (smash, cutHigh,
  thrust) `readV` parry 0.45 / void 0.4 / back 0.1; hook `readH` 0.6/0.12/0.2; low line (cutLow, low) `readL`
  0.3/0.1/0.5 (pull the lead leg back). A parry that can't start in time turns into a void (or back) 0.08 s before his
  blow goes active. A void is quicker (`walk.vDodge` 1.3 -> 1.7 m/s, dodgeAcc 12).
- **Parry out of recovery** (`Puppet.canParry`, `P6.block.fromRecover` 0.12): a fighter whose blow was met or landed
  can cover against the riposte once 0.12 s past the rebase (not while his weapon is knocked aside). This is the
  back-and-forth: blow, parry, riposte, cover, ...
- **Ripostes**: after a met parry, a void that made him miss, (rarely, `openP`) a weapon knocked aside; the quickest
  blow that reaches, now with an entry step up to `ripEntry` 0.3 m (range was the limit). ~1 in 20 met parries -> most.
- **Blows spoiled**: a solid hit (J > `react.interruptJ` 6 N·s; arm hits x0.6) on a fighter winding up stops his blow.
- **Longer weapon** (`B6.intoP` 0.25): the sword thrusts into the mace's approach as Domas steps into its reach
  (a stop-hit after his blow starts is too late: tried as `stopP`, 23 of 28 smashes still landed; now 0).
- **Targets** (`moves alt`, `startMove(name, target)`, `pickTarget`, `TARGETS.arm` = his weapon forearm): thrust and
  cutHigh may go at the forearm of his weapon arm (weight `altW` 0.4 x hardFor). Belly thrusts dropped: the thrust's
  keys can't reach that low (aim clamp). Tendons (`P6.wound.tendons`): a forearm or hand muscle cut through ruins the arm.
- 64 duels x 40 s vs v0.7c: meter falls 81 -> 17, all falls 124 -> 67, end median ~14 -> ~8.5 s, ended 53 -> 48,
  first real wound 4.4 -> 3.7 s, landed 9.8 -> 12.5 /min, flail 0.89 -> 0.82 rad/s, arm err ~10 -> 5 deg, walk-ins 2.9 -> 1.7 /min.
  Matchup (32 x 40 s): ripostes ~4 -> ~80, voids ~40 -> ~105, parries tried ~105 -> ~83. Domas wins 21, Urist 2 (v0.7c 21:5);
  every loss is Urist's concussion (3 mace blows through the steel cap). Urist's defence works ~55-65% of the time
  (parry vs smash ~65-85%, void ~55%); Domas's ~20% (sword thrusts are hard to read).
- Weak / next: the matchup is kit-bound: the sword can't hurt Domas's plate, and the mace concusses through Urist's
  cap (asked Nick). With counters on, Domas's extra ripostes are all head smashes. Ended duels dropped a little (some
  stalemates: Urist can't finish). `openP` (attack a knocked-aside weapon) was strong for the mace (32 of its 50
  ripostes) and is near off. Thrust-to-belly needs its own low thrust keys.

## v0.7e (Dec 8, Nick picked "sword cuts disable faster"; "all damage more impactful, but don't spend time balancing this one matchup: the 1v1 isn't representative of the battles"; "fighters must use their weapon's full range, Urist needs better swordsmanship")
Live: "Ragdoll Arena v0.7e". New probe `tools/v6_range.mjs N SECS [SEED0]` (distance at blow start vs full reach,
time spent inside the opponent's reach).
- **Damage** (`damage.js DMG.edgeTransfer` 0.8): an edge or point counts at least 80% of its closing energy (was 50%;
  sword blows counted ~21 J vs 60-130 J real). `injury.js`: deep cuts bleed ~2x (muscle cut 0.005/s, torn 0.0018);
  hand and forearm muscle is mostly tendon (`K.muscleHand` torn 0.35, cut 0.1 of strength); a cut-through forearm or
  hand muscle ruins the arm (`P6.wound.tendons`, v0.7d).
- **Yield** (`sim6 YIELD` T 3 s): a fighter with no usable hand for a weapon, or down on legs that can't carry him,
  gives up (out, not dead; logged "can fight no more and yields"). Crippling now ends duels like a knock-out.
- **Range** (brain6): the longer weapon gives ground back and sideways (quick feet, `longSide` 1.2) when the shorter one
  steps inside his own reach (`longIn`), also out of a recovery or a parry; after a blow it steps out 80% of the time
  (`longRetreatP`); longer lunges (thrust entry 0.32 -> 0.42, cutHigh 0.28 -> 0.36).
- 64 duels x 40 s vs v0.7d: 63 end (48), median ~12 s (8.5; Urist keeps away), meter falls 11 (17), flail 0.75 rad/s
  (0.82), landed ~14/min. Urist's time inside the mace's reach 39% -> 28%. Wins (not tuned, for information): Urist 19,
  Domas 13 (v0.7d 2:21); Domas's losses are mostly yields (crippled weapon hand).
- Weak / next: Urist still starts blows ~0.16 m inside his full reach; Domas still closes 28% of the time (entries
  walk at 0.9 m/s, backing up is 0.8). Thrust to the belly needs low thrust keys. Step types (pass/gather/triangle) not built.

## v0.8a (Dec 8, Nick: "go ahead" with group fights; build on PR 14)
Live: "Ragdoll Arena v0.8a" (opens on 5 vs 5; the scenario menu has duel, 2 vs 1, 2 vs 2, 3 vs 3, 5 vs 5, 8 vs 8 via URL).
Branch `claude/project-thread-g8k0ws`, stacked on PR 14. New probes: `tools/v6_group.mjs N SECS A,B` (`0,0` = the duel
arena) and `tools/par_group.sh N SECS A,B` (4 workers); `tools/v6_perf.mjs SECS sizes` (CPU per sim second).
- **Line-ups** (`sim6 TEAMS`, `Arena6 opts.teams=[nA,nB]`, `gap`, `space`): two lines facing each other, each side
  alternating the sword kit (Urist's) and the mace kit (Domas's); warm vs cool colours, DF names. `f.team`, `f.arena`,
  `Arena6.foesOf/alliesOf/teamName`. A side with everyone out loses (`victory` log line, `A.over`). Duel path unchanged.
- **Brain** (`brain6 G6`, env `G6`): `think` = `group()` (choose `f.opponent`) + `fence()` (the v0.7e duel brain) +
  `steer()` (crowd footwork). Target score ~ distance + behind me + already taken by allies - mine already - attacking
  me - downed and near. A foe winding a blow at me who is in front (cos > `viewCos` -0.2) or already mine is turned to
  at once (`threatTurns`); one behind me goes unread (`unseen`). Steering: ally room (`allyD` 1.3), step round an ally
  in my line (and no blow through him: `blocked`), step away from a flanker within 3.2 m and give a little ground,
  spread round a shared target (`surroundA`), brisk walk when > 3 m away. A man whose attention is on someone else
  (`free`) is attacked 2.5x as often, with 0.6x the cooldown, from just inside my reach.
- `MoveRun.foe`: a blow or parry stays on the man it was started at (aim and parry keys read it).
- **Speed** (crowds): physics broadphase by group boxes, scalar `solveJoint` (bit-exact), rig swivel search every 4th
  solve (`RIG.searchEvery`, env `RIG`). 5v5 0.97x -> 1.45x real time headless; Chromium ~490 ms per sim s (8v8 ~630).
  The page shows "(NN% speed)" next to the clock if the sim falls behind.
- **View**: names over heads in group fights, "side: n of m standing" in the corner; force arrows off by default in
  groups (`forces=1` to show), the per-fighter legend only for <= 4 fighters.
- Numbers (40 s cap): 2v1 x12: the pair wins 10 (was 6/12 before `free`), median ~12 s, hits from behind 2%.
  2v2 x12: 9 end, ~20 s. 5v5 x8: 7 end within 40 s (~24-40 s), hits from behind 9%, flanked 32% of the time,
  30 unseen blows, 63 turns to a seen attacker, real wounds ~32 per fight, friendly real wounds ~0 (fallen bodies only).
  Side B won 12 of 16 finished 2v2/5v5 fights with mirrored kits (spawn geometry with right-handers; not tuned).
- Weak / next: names overlap in tight knots; fighters walk over fallen bodies (no avoidance of the downed); no
  formation or line-keeping, everyone pairs off; a disarmed man doesn't pick up a weapon; 8v8 not reviewed beyond speed;
  second creature and set pieces not started.

## v0.8b (Dec 8, Nick: "try a 10v10v10"; "if 30 work well, try 100")
Live: "Ragdoll Arena v0.8b". Menu adds 3 vs 3 vs 3, 10 vs 10 vs 10, 50 vs 50 (slow motion).
- **Any number of sides**: `opts.teams` of length K > 2 puts each line on a circle facing in (`TEAMS[2]` "the Moss Clan").
  Each beaten side gets a log line; the last side with anyone up wins (`A.over.winner`, -1 if nobody).
- **Crowd mode** (`opts.dt` 1/120 for 10v10v10 and 50v50; `opts.iters`): everything per step reads `Arena6.dt`
  (`world.h`, puppet `readLoads`, `measureBind`, rig swivel/twist rates scale with `rig.dtK`). Duel stats at 120 Hz match
  240 Hz within noise (16 duels each). Probes take env `DT=120`, `ITERS`.
- **Frozen dead** (`sim6 FREEZE`): an out fighter whose parts have been still for 1 s becomes kinematic (no muscles,
  no joints to solve). Weapons still hit it (damage still resolves).
- **Lying bodies** (`body.lying`, physics): animated (kinematic) feet and legs pass through the bodies of downed
  fighters and dropped weapons. Before, they crushed them into the floor: 700-1,100 >40 m/s "glitch" impacts per
  30-fighter fight, at both step rates; now 0. The duel changes slightly (a man stepping over a fallen opponent).
- **Speed** (CPU per simulated second, Chromium, mid-fight): 5v5 ~0.49 s, 10v10v10 ~0.80 s (real time with ~20% room),
  50v50 ~3.4 s at the start (about 0.3x speed, slower once they close; headless ~7.9 s once fighting).
  Remaining cost is spread out (joint solve ~18%, GC ~16%, rig ~13%, broadphase ~10%): 100 in real time needs a
  different tier (cheaper puppets for far fighters, fewer bodies per fighter, or a worker/WASM engine).
- 10v10v10 (4 fights, 90 s cap): 2 end at ~68 s, ~45 real wounds per fight, 8-11% of hits from behind, ~40 unread
  blows from behind per fight, flanked ~30% of the time. The Moss Clan (third side) won both finished fights (spawn
  corners touch first between the other two; not tuned). Names over heads only up to 12 fighters.

## v0.9a (Dec 8, Nick: "next priorities: a few types of shields like small bucklers, medium shields and great shields, each with its pros and cons; then lances, great swords and especially crossbows")
Live: "Ragdoll Arena v0.9a" (opens on "5 vs 5 with shields"; duels take `?scenario=duel&kits=sword+round,mace`).
Branch `claude/project-thread-a5lrug`, stacked on PR 15. Code: `src/v6/shields.js` (new), puppet (shield hand, block,
bash, costs), sim6 (`shieldImpact`, `settleBlocks`, `KITS`, `LINE_KITS`, scenario `5v5s`), brain6 (block reads, bash,
feints, shield cover in target choice), physics ('multi' shape), render (boards drawn from their outline).
- **Physics**: a shield is one rigid body made of vertical planks (`shape.type 'multi'`: capsules in one body, one
  contact per body pair, a bounding-sphere test first). The grip joint turns the board in the world (`targetWorld`:
  face toward the foe or across the incoming blow, long axis up). Only `SH.boardMax` 1.6 kg of it is in the solver;
  the rest of a heavy shield's weight hangs on the forearm as a force (a 7.5 kg board on a 0.5 kg hand shook at
  12 rad/s; now 1-3 rad/s, face within 2-5 degrees of its target).
- **Types** (`SHIELDS`): buckler 1.1 kg steel 32 cm (moves to a block in 0.11 s, no speed/stamina cost, blocks only
  what it is moved onto, 35% of a blocked blow's energy reaches the forearm); round 3.6 kg wood 72 cm (0.17 s, covers
  trunk and head, 7% slower walk, 10% slower turn, 0.9x stamina regen, splits after ~700 J); great 7.5 kg wood
  0.62 x 1.1 m (0.28 s, covers shins to eyes, braced 2.6x against blocked blows, 20% slower walk, 35% slower turn,
  0.8x regen, ~1400 J). Each has a bash (buckler punch, shield bash, shield charge with an entry step).
- **Block** (`Puppet.startBlock`): read once per blow like the parry, on the off hand only, so the weapon hand stays
  free; a met block is answered like a parry (`blockMet`, brain `ripBy.block`). A blow on the board (`settleBlocks`):
  the attacker's blow stops and rebounds (more off a braced board), the shield arm gives, the footing drains by
  J / brace, the board wears (`wearShield`: cracks, splits, breaks apart) and part of the energy goes through to the
  forearm (`through`: bruises, can fracture). Touches under 2.5 m/s outside a blow are not blocks.
- **The shield man's openings**: the shield turns with the trunk and opens out of the way of his own blow
  (`SH.open`), sags when he is tired (stamina < 0.35), and a ruined weapon arm drops the shield so the left hand can
  take the weapon. Attackers aim around it (`coverFor` per part in `pickTarget`) and feint high-low against a
  committed shield (`B6.feintP` 0.35).
- Probe: `tools/v9_par.sh N SECS "kitA:kitB ..."` (runs `tools/v9_shield.mjs`, aggregates with `tools/v9_agg.mjs`).
  Group probe takes `KITS=shields`.
- Numbers (8 duels x 30 s per row, vs the plain mace or sword; "landed" = blows thrown at him that hit his body):
  | kit | landed on him | real wounds taken | first real wound | stamina (mean) | walk m/s | turn rad/s | other |
  |---|---|---|---|---|---|---|---|
  | sword, no shield | 52% | 9 | 2.0 s | 0.91 | 0.69 | 0.44 | |
  | sword + buckler | 31% | 4 | 2.0 s | 0.91 | 0.66 | 0.39 | 8 forearm bruises through it |
  | sword + round | 3% | 1 | 11.9 s | 0.90 | 0.73 | 0.40 | splits/breaks vs heavy blows (2 of 8 vs the great-shield mace) |
  | sword + great | 9% | 3 | 3.6 s | 0.81 | 0.66 | 0.34 | head and shins exposed |
  | mace + round | 0-4% | 0-4 | - | 0.65-0.73 | 0.51-0.55 | 0.40 | |
  | mace + great | 9-17% | 9-10 | 3.5 s | 0.48-0.81 | 0.46-0.54 | 0.40 | charge staggers |
  Shield against shield is slow: sword+round vs sword+round ended 2 of 16 in 30 s (7% landed). 5v5 with shields
  (`5v5s`, 90 s): 2 of 4 ended (38, 51 s) vs plain 5v5 ending ~17-38 s; flail 0.8-0.9 rad/s; CPU ~+15-30% per sim s.
- Weak / next: shield fights between equals are long (feints and bashes help but not much); own weapon passes through
  own shield (no self-collision); no shield wall formation yet (the group brain pairs off); the 1v1 win table is not
  balanced (by Nick's rule).

## v0.9b (Dec 8): greatsword and lance (two-handed)
Live: "Ragdoll Arena v0.9b" (opens on "6 vs 6 all weapons": `6v6m`, `LINE_KITS.mixed`). Kits `greatsword`, `lance`.
- **Weapons** (`combat.js WEAPONS`): greatsword 2.2 kg, 1.18 m from the hand, long hilt; lance (on foot: an ash war spear,
  2.3 kg, point 2 m out, butt 0.63 m behind the hand). `def.two` puts the off hand on the haft: a point joint
  (`takeGrip2`, `TWOHAND.maxForce` 900 N, no muscles in it: the hand turns freely), taken when the hand is within 7 cm,
  let go on falls, switches and drops. The lance's front hand slides (`two.slide`: the joint's anchor moves along the
  shaft to the hand every step). The off hand aims at the real haft (it hangs and lags the pose by 20-30 cm), smoothed;
  its arm runs at 0.15 tone while holding (two stiff arms fought each other through the haft). `selfSkip`: the hilt
  and butt ride along the wielder's belly and hip without colliding.
- **Moves** (`moves.js`): greatsword cutHigh / thrust / cutLow / down (reach 1.25-1.4, wind-ups ~25% longer, more
  stamina); lance thrust / thrustHigh / thrustLow / down (reach 2.05-2.15, quick). Stances `greatsword`, `lance`
  (left foot leads) in `stances.js` and `P6.guard`.
- **Brain**: a man out-reached by > 0.5 m waits outside the point and rushes in (`B6.rush*`, `P6.walk.rushK` 1.7x
  speed) once the thrust is spent, his weapon knocked aside, or his own block or parry met it; a shield man walks in
  behind the shield. Inside its point the lance has nothing and gives ground.
- Numbers (8 duels x 30 s, vs the plain mace): greatsword lands 71% of its blows, takes 10 real wounds vs the mace's 19;
  lance: the mace man manages 6.5 attacks/min (22 vs the sword), 24% of them land, first real wound on him at 1.3 s,
  but once inside he wins (3 of 5 ended); a round shield walks in behind its board (3% of lance thrusts land on him).
  Greatsword vs round shield: the greatsword man's stamina averages 0.47 (blocked heavy blows cost him).
  Two-handed grip held 95-99% of standing time. Arm calm: flail metric ~0.95-1.2 (sword vs mace 0.97 in the same
  probe); the lance's front forearm swings with the shaft (~1.4 rad/s rig swing vs 0.5 for a free off hand).
- Weak / next: the lance's front arm moves a lot (it follows the shaft); no half-swording, pommel strikes or binds
  with the greatsword; no set-against-charge (brace the butt) yet; no horses (the couched lance).

## v0.9c (in progress, Dec 8): crossbows. Thread stopped here for a fresh one (context hygiene)
Status: groundwork committed, nothing a player can see yet (VERSION stays v0.9b, live artifact unchanged).
- Done: `WEAPONS.crossbow` (`combat.js`: stock along Z + prod across X via the new per-part `axis` in `makeWeapon`;
  `two {at:0.28}` puts the left hand under the fore-stock; `ranged {boltMass 0.075, speed 48 (86 J), reload 6 s,
  nut 0.3, spread 0.012 rad}`; `tip:0` so `weaponTip` (brain6) reads the stock's end; `selfSkip` arms/chest/head as it
  rides at the shoulder). `weaponFeature` (`sim.js`) treats stock and prod as a club ('handle'). `FEATURES.bolt`
  (`damage.js`: sharp point, area 0.12) and "shoots X in the Y with a crossbow bolt" in `describe`.
  Smoke check after these edits: greatsword vs lance and round shield vs mace duels run as before.
- Plan for the rest (new `src/v6/ranged.js`, add to `tools/build6.mjs` ORDER before sim6):
  1. Bolts are not solver bodies: integrate each by hand (gravity, a little drag) after `world.step`, ray-test the
     step segment against every body capsule and every shield plank (`segments()`), nearest hit wins.
  2. A hit on flesh/armour pushes a pending hit `{attacker, victim, striker:{userData:{bolt:true}, mass:0.075},
     struck, feature:'bolt', speed, slide, point, impulse:m*v, dir, bolt:true}`; `settleHits` passes
     `{strikerMass}` for bolts so `resolveHit` uses the bolt's energy, not the weapon's. Plate should usually turn it
     at range (glance off curved plate), mail/padding less so. A hit on a shield: `wearShield`, the bolt sticks
     (draw it). Stuck bolts drawn on bodies too (render.js).
  3. Puppet: `aiming` pose (stock at the right shoulder, aim dir = target chest + lead for his velocity + drop
     compensation; the bolt leaves along the PHYSICAL stock axis + spread, so a shaken arm misses), then `reloading`
     (~6 s, bow down at the feet; walking slower; can't shoot; hit while reloading = spoiled, starts again).
  4. Brain: shoot at 2.5-25 m with a clear line (no ally within 0.6 m of the line), back off behind friends while
     reloading, in close swing the crossbow as a club (or drop it and fight with a sidearm later). Shield men raise
     the board toward a shooter who is aiming at them (new trade-off: a covered man can't attack the melee man in
     front of him as well).
  5. Kit `crossbow` (padded armour), line role `rear` (crossbowmen stand 4-6 m behind their line), scenario
     `range` (2 crossbowmen vs 3 swordsmen walking in from 20 m) and `6v6m` gets 2 crossbows a side.
  6. Data review: hit rate by distance, wounds per bolt by armour, kills before contact, shield blocks of bolts,
     flail. Then bump VERSION to v0.9c, publish, push, docs.

### v0.9c shipped (Dec 9): live "Ragdoll Arena v0.9c", default scenario `8v8x`
Built (all in `src/v6/ranged.js`, puppet `xbow*`, brain `shoot`/`coverCheck`, sim6 bolts, render): bolts integrated by hand and
ray-tested (entry point bisected for the surface normal), aim / loose / span cycle, crossbow club moves, shield men raise
the board at a shooter, rear spawn (`kit.rear`), men charge at 1.8 m/s under crossbows, scenarios `range`, `rangeS`,
`rangeP`, `8v8x` (new default). Probe: `node tools/v9_range.mjs SCEN SEED0 N SECS`.
- Aim lesson: the stock can't reach the aim line through the rig (a weapon sits square to the forearm and the wrist
  clamps). Fix: while aiming the grip joint turns the stock in the world (`targetWorld` = aim line, keeping the stock's
  own roll; a roll target fought the grip's cone limit), the left hand goes to the aim line, idle fidgets off.
- Numbers: vs mail 78% of 45 bolts hit, 74% of hits wound; vs plate (mace kit) 71% hit, 2 of 17 wound; vs shields 11 of 25
  on the board; 8v8x: ~40 bolts a fight, 67/121 on bodies, 28 on shields, CPU ~1.1 s per sim s.
- Friendly fire is real (Nick, Dec 9: bolts hit whoever they hit; only the shooter himself is skipped for 0.3 s); the
  brain holds its shot while an ally stands within 0.6 m of the line: 0 friendly hits in 61 bolts (2 x 8v8x, 60 s).
- Weak / next: the carry guard holds the stock up over the shoulder; no pavise / no volley order; bolts don't hit
  weapons; crossbowmen lose any melee they get caught in.

## Approved next: performance path (Nick, Dec 8 4:29 PM PT, "I agree with your recommendation"). After the weapons
Target: 100 fighters in real time in the browser (now 50v50 runs ~0.3x). In this order, measuring after each:
1. Level of detail by distance: the full 18-part physics body only for fighters in contact, near the camera or
   falling; everyone else is a cheap 3-5 part physical body (pelvis/trunk/head + weapon) on the animated legs, and
   swaps to the full body (pose copied across) when he engages.
2. Sleep idle bodies and settled corpses (already frozen dead in v0.8b; extend to waiting men in the rear).
3. Only if 100+ still struggles: move the physics to Rapier WASM in a Web Worker.
Not GPU physics.

## v0.10a interface release (Dec 10, Nick: "go ahead" on the agreed UI bundle). Live "Ragdoll Arena v0.10a"
Branch `claude/project-thread-3lelxe`, stacked on PR 16. Everything here is view only except the kill bookkeeping
(which only reads wounds): the simulation never reads the camera, zoom, selection or effects.
- **Battle setter** (`setup…` button, or the menu's "custom"): 2-3 sides, 1-50 fighters each, a kit per side: a line
  mix (`LINE_MIXES`: every weapon, every weapon + 2 crossbows, shields mix, sword and mace) or any single `KITS` key.
  `customArena(seed, sides)` in sim6 picks gap/space and the 120 Hz crowd step past 18 fighters. URL:
  `?scenario=custom&sides=8:mixedX,8:sword+round` (the page writes it back so a setup can be bookmarked).
  Names repeat past 10 a side, so they now get numerals ("Urist II").
- **Kill counts** (`Arena6.credit`, `KILL.recent` 15 s): when a man goes out, the kill goes to whoever opened the most
  bleeding (blood-loss outs; each bleed source is tagged with the wound that opened it, `tagBleeds`), else the last man
  to really wound him within 15 s, else whoever did him the most harm. Falls credit nobody. Friendly fire counts and is
  marked (`ffKills`, a red log line). `f.kills`, `f.victims`, `f.killedBy`; log type `kill`. Probe `tools/v10_kills.mjs`.
- **Log**: serious events only by default (falls, disarms, kills, outs, and wounds reaching muscle or deeper); "everything"
  toggle; stops scrolling while the pointer is over it or it is scrolled up; time stamps; filter to the picked fighter.
- **Pick a fighter**: tap/click him (renderer keeps screen spots, `renderer.picks`): ring at his feet, the camera
  follows him (toggle), the "fighter" tab shows his body integrity beside his own log; "kills" tab is a table.
- **Zoom**: wheel, pinch, ＋/－ (`renderer.zoom` multiplies the follow distance).
- **Impact effects** (main6 `effectsFor`, from log events that now carry `point`): sparks + flash for blows (size and
  count ~ log of the reaction impulse), sparks for clashes, wood chips for blocks, blood for deep wounds (drops leave
  up to 250 small stains), dust for falls. 700 particles max.
- **Armour look** (render `ARMOUR_LOOK`): the outermost armour layer draws as a band down the limb (steel, mail grey,
  leather brown; padding is livery, no band), helmets as a cap; darker once cut or dented. Team colour stays at the edges.
- Check: `node tools/v10_ui.mjs /tmp/ui "scenario=8v8x&seed=3" 15` (screenshots, picks a fighter, zooms, runs a custom 4v4v4).

## v0.10b performance pass (Dec 10). Live "Ragdoll Arena v0.10b"
Nick approved (Dec 8) LOD by engagement + sleeping; measured first: in a one-line 50v50 every fighter is within 3.5 m of a
foe 5 s after contact, so LOD by engagement alone saves almost nothing. Nick picked (Dec 10 card) **ranks with waiting
reserves** over Rapier-in-a-worker or leaving 100 in slow motion.
- **Calm LOD** (`sim6 LOD`, `puppet setCalm/animateCalm/calmWake`): a standing fighter with no standing foe within
  `calmD` 4.5 m (checked every 0.1 s), not hit for 1.5 s, meter > 0.85, not in a move/block/bash/aim/span/switch/cover,
  is animated whole: every part, his weapon and shield become kinematic and follow the rig (weapon/shield keep the
  offset to their hand they had on entry). His brain and rig run every 4th step (`LOD.slow`). A foe within `wakeD` 3.5 m,
  any hit (settleHits) or any move hands him back to the muscles with his current velocities. Physics: groups that are
  all kinematic skip each other in the broadphase; a calm body passes through his own side (`b.calm`, `b.team`; else a
  calm lance shoved the man in front like a wall). Decided from the sim only: same fight at any zoom. Env `LOD`.
- **Ranks and reserves** (`opts.ranks`, brain6 `RANKS`, `Arena6.reserves`): the front kits fill rank 0 then rank 1
  2.2 m behind...; crossbows behind all. Reserves (`f.reserve`) stand `RANKS.hold` 3.2 m x rank behind the nearest man of
  their fighting line, facing the foe, and are released when their side's standing line is short of the first rank's
  size (lowest rank first) or a foe comes within 3 m. Setup has a ranks select (auto = one rank per 13 men per side);
  URL `&ranks=4`. Scenarios: `50v50` (4 ranks), `50v50line` (old single line), `30v30x` (3 ranks, mixedX).
- Numbers (Chromium in the cloud container, `tools/v10_speed.mjs`): 50v50 one line ~0.15x; 50v50 in 3 ranks ~0.4x;
  in 4 ranks ~0.45-0.55x once fighting (0.9x while closing); 30v30x ~0.4x (16 crossbowmen spend most of their time
  aiming/spanning, awake); 10v10v10 real time. Ceiling: ~25 fighters actually fighting at once run in real time here.
- Not done: Rapier worker (Nick chose against it for now); crowd solver trims (iterations, puppet at 60 Hz) untested.
- Probes: `tools/v10_lod.mjs SCN SECS SEED` (CPU per 5 s, calm %, glitches), `tools/v10_speed.mjs QUERY SECS` (browser).

## v0.11a (Dec 11, Nick: "go crazy": obstacles, bows, glowing gear, body types, creatures; battles at most 25x25 or 12x4; easiest to hardest; carried shield wall only once obstacles are solid). Live "Ragdoll Arena v0.11a"
Branch `claude/project-thread-gth56o`, PR 18 (draft, stacked on PR 17). Default scenario `heroes`.
- **Races** (`src/v6/races.js`, `raceStats`): height x every part and pose (hs), reach per blow via `moves.js movesFor(f)`
  (reach + (0.7 + adv) x (hs - 1)); strength = relative x mass ratio x height; `puppet.agi` (walk/side/back speed, turn,
  blow tempo sqrt), `puppet.endu` (stamina regen, blow cost); `makeHealth(armor, {tough})`. `sim6 ARM_MIN` 0.8: arm,
  wrist and weapon/shield grip never below that (goblin lance glitches). Sides: `opts.sideRaces` ('mixed' = RACE_MIX by index).
- **Special gear** (`src/v6/special.js`, `SPEC`): `f.aura.charge`, `weapon.charge`; `preHit/postHit` in sim6 settleHits through
  `resolveHit(..., {energyK})` and `h.Jr *= jK`; `clashK` in the clash share. `opts.sideGear`: none/armour/weapon/both/champ.
  Log type `gear` (shown in serious mode). Render: additive glow strokes.
- **Bows** (`combat.js WEAPONS.bow`, reuses the crossbow machinery: `puppet.xbow`, `Bolts`): `ranged.arc` lob (angle
  a0 + k·D up to max, speed solved for real gravity, `x.shotV`), `hitV` 40 m/s strike speed, `vJit`, `tol`, `aimH`, `maxD`;
  stave held upright (driveXbow uses world up for `ranged.arrow`); no spanning pose. Brain `clearShot` (lob: no ally within
  `XB.arcSafe` 1.4 m of the target; flat: line + obstacles). `XB.maxErr`: a shot still > 0.2 rad off at maxT is not loosed.
  Kits `bow`; LINE_KITS `mixedB`, `mixedXB`; scenarios `archery`, `8v8b`. Numbers: ~15-20% of arrows hit a lone walking man
  (they pass chest height ~1 m long or short; lateral ±1 m); more in crowds.
- **Obstacles** (`src/v6/obstacles.js`, `physics.js Obstacle`, `world.obstacles`): OBB pseudo-bodies (infinite mass, own
  pose/vel; contacts from the closest point of each segment, ternary search on the box's signed distance; sphere-vs-box
  reject first). Root kept out (`pushOut`, puppet locomote), brain `steerAround` after every decision (wall following with a
  remembered side per box), target score + `G6.hiddenW` 5 m for foes out of sight, bolts/arrows ray-tested (stick in wood,
  glance off stone). `OBST` types with mass / sight / tall / carry {bearers, handles}. `layTerrain(arena, kind)`:
  walls, ruins, rocks, mantlets (2 sides: in no man's land; 3-4 sides: a ring round a centre pillar). Setup "ground" select,
  URL `&terrain=`. Scenarios `ruins`, `walls`, `mantlets`. Carry plan: same box moved kinematically by bearers' hands.
- **4 sides x 25**: `TEAMS[3]` the Ember Host; setup up to 4 sides; URL `sides=n:kit:race:gear`. `4way` = 12 x 4 in 2 ranks,
  ruins: ~0.4x speed in container Chromium (CPU ~2.7 s per sim s headless).
- Fixes: a side of only rear kits spawned at NaN (v0.10b ranks: perR 0); `noKinLeg` shafts pass through animated legs and
  lying bodies; dropped shields never meet their own man.
- Probes: `tools/v11_probe.mjs SIDES|scenario n secs` (env BY=team), `tools/v11_shot.mjs out.png query secs zoomClicks`.
- Next: giants, creature system (centaur, scorpion-man, spider-man), charging beasts, carried mantlet shield wall.

## v0.11b giants (Dec 11). Live "Ragdoll Arena v0.11b". Scenario `giant` (1 giant with a club vs 5 swordsmen)
- Race `giant` (src/v6/races.js): 1.9x height, 520 kg, tough 3.2 (skin/fat/muscle AND bone thickness + breakJ scale in anatomy.makeHealth), woundK 3 (injury.js: part loss and pain divided), bloodK (bleed divided), aggro 3 (attack cooldown decays faster).
- Weight: puppet.massK = max(1, mass/100) multiplies footing(); onHitStab tiers use J/massK; leg wound drain / sqrt(massK). Bumps capped in settleHits: Jb = min(Jr, min(massV,massA)*max(0.5,speed)) so a body-check can't exceed the lighter body's momentum.
- WEAPONS.club (kindAs 'mace', 14 kg, reachAdd 0.55, damage feature 'club', blunt area 30, verb 'clubs'). moves.movesFor(f) scales reach with height.
- Numbers (headless, 4 fights): giant wins 1/4, fights 15-34 s, 7 kills total. Single fights vary a lot (seed 7: dies in 10 s). Not tuned further on purpose (no 1v1-style balancing).
- Known: a few glitches vs giant's kinematic thighs (weapon strikes), harmless.

## NEXT: creature system (designed, NOT started). Fresh thread continues on branch claude/project-thread-gth56o / PR 18
Order (easiest to hardest): centaur -> scorpion-man -> spider-man -> rhino charger -> dinosaur (only if confident) -> carried mantlet shield wall (OBST.mantlet already has carry {bearers 3, handles}; only after static obstacles are solid; Nick says they are fine so far).
Design (new file src/v6/creatures.js, add to tools/build6.mjs ORDER after v6/races):
- Data-driven CREATURES = {centaur, scorpion, spider}: lift (raise human pelvis, metres), barrel/abdomen parts (capsule sizes, mass), legs [{hip local point on barrel, segs [l1,l2(,l3)], r, mass, kneeHint}], gait groups (centaur diagonal trot pairs; spider alternating tetrapods; scorpion 4+4), stepT, stepH, thresh, speed, turn, tissue. Scorpion: tail later (sting = point feature).
- Hide human legs: remove thighs/shins/feet and hip/knee/ankle joints from world.bodies/world.joints, keep them in body.parts with .hidden so render and bolt tests skip them.
- Mount class: kinematic capsules in the fighter's collision group, userData {part, mount:true, owner:f}; Joints barrel-pelvis, hips, knees that only act once bodies go dynamic on fall.
- mount.update(dt) after puppet.animateLegs: procedural stepping (plant feet, step when foot error > thresh, by gait group), 2-bone IK, velocity-driven kinematic poses. Skip human steps() for creatures.
- puppet.js: add lift to buildPose pelvisPos y, to toW/toL y, and to block yMin/yMax clamps (~lines 276, 333).
- sim6.onImpact ownerOf: check userData.mount; add health parts + PART_NAMES for creature parts (barrel, foreleg L/R, hindleg ...). Leg damage cuts speed; losing legs -> fall.
- Fall: mount bodies go dynamic. Get-up for creatures: animated rise after a delay instead of technical stand-up.
- Render mount parts (render.js); include them in ranged.js bolt tests.
- Charging beasts later: no human torso, brain charge state (run up, impulse on contact via the bump cap with high massV), turning circle.

## v0.12a creatures (Dec 11). Live "Ragdoll Arena v0.12a". Default scenario `bestiary` (6 creatures vs 10 men with archers)
Thread "Add centaurs, scorpion-men and spider-men", same branch / PR 18. New file `src/v6/creatures.js` (build ORDER after v6/races).
- **Mount** (creatures.js): the man's upper body (pelvis up: same muscles, moves, brain) on an animal body. The man's thighs/shins/feet
  are taken out of world.bodies (and hip/knee/ankle out of world.joints), flagged `hidden`, and kept as aim points synced to the
  front legs (`syncHidden`). Animal parts are kinematic capsules in the fighter's group, added to `f.body.parts` with `b.mount`
  (legs also `b.mountLeg`). `CREATURES` is data: pelvisH, mass, speed/rush/turn, parts (c rel. pelvis), legs (hip, segs, r, knee
  hint, home spot, gait group; given for the left side, `mir` mirrors), gait (stepT, stepH, thresh, lead, maxErr, bob), look.coat,
  drive (leg wound -> man's hip/knee/ankle DRIVES, so limbUse('legL') etc. work), fallLegs. Part names have a per-creature prefix
  (leg / scLeg / spLeg) because PART_NAMES and DRIVES are global.
- Gait: `Mount.gait` replaces puppet.steps (two alternating groups; a group steps when any foot is past thresh from its home+lead;
  any foot past maxErr steps regardless); two-bone IK per leg (rig.twoBone). Puppet: `lift` added to toW/toL, pelvis height,
  block/cover clamps; creature pelvis yaw = root yaw (twist all in the back); speed/turn from the creature; mass from the creature.
- Falls: `onFall` makes the mount dynamic with soft joints built at that moment (rest = the pose it fell in); `updateDown` is a limp
  ragdoll, then after 2.2 s settled (alive, `cannotStand` false) an animated **rise** (1.6 s, every mount body + pelvis lerped to the
  standing pose, the man's upper body on muscles). f.cannotStand = mount.cannotStand (legs lost >= fallLegs or leg joints < 0.15).
- Physics: an animated creature leg meets only weapons and other creatures (`mountLeg` skip: thin kinematic legs swatting arms gave
  solver glitches); a lance never meets an animated creature leg (`noMountLeg`, its head jammed); severed pieces are `lying`.
- Arena: `separateMount` keeps people off the creature's body line (pelvis to rear, radius from its body parts, not legs); brain
  distances to a creature go to the nearest point of that line (`bodyPoint`); creatures close at their speed and charge (rush) from
  afar; `heightFor` (brain6 HEIGHT) weights targets by height difference when a creature is involved (men go for a centaur's belly,
  forelegs and arms; a centaur for heads); puppet.aim lets a creature reach lower (-0.45 - 0.6 lift).
- Anatomy: creature tissues in creatures.js `T` (horse barrel/legs thick; arachnid parts with a `chitin` shell worn as an outer
  armour layer, new MATERIALS.chitin); `bleedK` per part (arachnid leg stumps seal: 0.25, clot).
- **Scorpion sting** (natural weapon, `Mount.updateSting`): a 6-segment tail arcs over the man's shoulder; planar CCD IK with every
  bend in [lo, hi] so it always arcs over; cock 0.42 s, strike 0.15 s, hold, return; picks its own moment (foe in front within
  0.45-1.45 m, cooldown 2.2-3.6 s). Damage FEATURES.sting (point); only while `stingActive`. **Venom** (injury.js `f.venom`): a sting
  through the skin adds 0.45; weakness up to 45%, paralysis (out) past 1, wears off 0.012/s.
- Kits: centaur (lance), centaur+bow, centaur+sword, scorpion (mace+round), spider (sword+buckler), spider+greatsword; LINE_MIX `beasts`.
  Scenarios: bestiary, centaurs (4 vs 6), scorpions, spiders (3 vs 6), centaur1, lancerDuel, stingDuel; test: creatureWalk/creatureFall/
  creatureBlow (args = creature index ...).
- Numbers (headless, 4 fights x 40 s, 3 vs 3 against sword+round): centaur+sword 7 kills / 0 lost; scorpion 11 kills / 2 lost;
  spider 1 kill / 2 lost (even). Centaurs 4 vs 6 (2 archers) about even. CPU ~1.0-1.3 s per sim s for 9-10 bodies headless.
- Weak: lance centaurs land ~1 blow in 8 (men get inside the point; needs a ride-past charge, see beasts); arachnid legs read as many
  thin poles from the side; a lying creature's legs fold under it; spiders have no natural weapon yet.

## v0.12b charging rhinos (Dec 11). Live "Ragdoll Arena v0.12b". Scenarios `rhino` (1 vs 5), `rhinos` (2 vs 8), `rhinoWalk`
- `CREATURES.rhino` (beast: true): no man on top; the whole human body is hidden and kept only as aim points (chest/abdomen -> body,
  arms/hands -> head). 1800 kg, walk 1.4 m/s, charge ~5 m/s, slow turn (0.32), acc 1.5. Parts: body, head (pivots on a neck), horn
  (natural 'horn', FEATURES.horn), tail; 4 stepping legs.
- `BeastBrain` (creatures.js): seek (turn toward the nearest foe, ahead counts nearer) -> charge (lead the target, commit, steer
  ±0.25 rad) -> overrun 3 m past -> recover 0.9 s -> seek. Gore (head toss, 0.45 s, 1.6 s cooldown) on anyone right in front.
  The horn only wounds while charging fast (>2.2 m/s) or goring (`naturalActive`).
- Fixes that made it work: (1) the separation footprint of a beast ignores head and horn (they meet men physically, else the horn
  could never reach); (2) `body.contactF` (physics prepContact/solveContact): a beast's animated parts push with at most 3000 N
  (an infinitely heavy animated head pinning a man spun his trunk to 70 rad/s: hundreds of solver glitches per fight);
  (3) `ghostLimb`: a fallen beast's limp legs pass through people (they crushed corpses into a jitter); (4) head: skull 5.5 cm,
  `organR` 0.08 (damage.js: the brain is only reached by blows within 8 cm of the head's axis), `concussK` 0.15 (a 40 kg skull
  hardly rings); (5) `bloodK` 4 and organ bleed rates for creature organs (great heart/lungs, heart tube, book lungs were 0.005).
- Numbers (headless, 6 fights x 40 s, rhino vs 5 mixed men): rhino dies in ~17-35 s, kills ~1 per fight, 39 falls of men;
  2 vs 8: 7 kills / 5 lost over 3 fights. 0-30 glitches left per fight (weapon vs kinematic rhino body, ignored blows).
- Weak: men don't sidestep a charge (Brain6 dodge not built); rhinos aren't in the default bestiary; no dinosaurs yet.
- NEXT: dinosaurs (reuse BeastBrain, bipedal legs: L2 with only hind legs + tail balance), then the carried mantlet shield wall
  (OBST.mantlet has carry {bearers 3, handles}).

## v0.13a dinosaurs (Dec 11). Live "Ragdoll Arena v0.13a". Default scenario `dinos` (a triceratops and 4 raptors vs 10 men)
Thread "Add dinosaurs and carried shield wall", branch `claude/project-thread-02ewgu` (continues claude/project-thread-gth56o / PR 18).
- **Triceratops** (`CREATURES.triceratops`, beast, BeastBrain unchanged): 5000 kg, pelvisH 2.0, walk 1.2 m/s, charge ~4.4 m/s,
  turn 0.24. Body capsule, head on a neck with two brow horns + nose horn (natural 'horn', toss about the neck: gore), a frill as
  two splayed capsules (new part option `roll`), tail. Tissues `tri*` (skull 8 cm, organR 0.07). woundK 9, bloodK 8, concussK 0.06,
  contactF 4000. Scenario `triceratops` (1 vs 8): dies in 30-45 s, ~2 kills per fight.
- **Raptors** (`CREATURES.raptor`, beast + `hunt`): 180 kg biped (2 legs, gait groups 0/1), level body, neck rising to the head,
  stiff tail, little clawed arms. **PackBrain** (creatures.js): circle at `hunt.ring` 2.7 m toward the prey's flank/back (each raptor
  its own side), dart in when the wait is over / he looks away / he swings / he is down, slow the last strides (come in to bite, not
  ram), bite, run out 3 m, circle again. Prey score: near, down, alone, already hunted by packmates (a pack works one man).
  **Bite**: `Mount.updateGore` 'bite' mode (head and neck parts with `neck` draw back, lunge forward `reach` and dip to the bitten
  part's height; `headPush`), natural 'bite', active 0.38-0.72 of T. FEATURES.bite: sharp 0.75, area 2, **maxE 80** (a squeeze of
  the jaws, not the head's momentum), **concuss 0.2** (sim6 concussion multiplies by FEATURES[feature].concuss). Neck `noMen`
  (meets only weapons). Scenarios `raptors` (5 vs 6), `raptor3` (3 vs 3), `raptorWalk`, `triWalk`.
- Numbers (headless): 3 raptors vs 3 sword/mace men, 6 x 40 s: raptors 4 kills / 5 lost. 5 vs 6 mixed: 6 kills / 11 lost.
  `dinos` 3 x 50 s: dinosaurs 14 kills / 12 lost.
- **Creature legs push with at most 600 N** (`contactF` on every mount leg): weapons caught on animated legs spun up; bestiary
  glitches 50 -> 0, triceratops 97 -> 6.
- Tools: `tools/v13_sheet.mjs out.png "query" t1,t2,...` (sheet mode, `&cell=640x400`, `&focus=i&zoom=z&hcam=side`).
- Weak: raptors knock men over often (each man falls ~3-4 times in 40 s); no sickle-claw kick yet; no tyrannosaur (would reuse
  PackBrain with a big bite + BeastBrain's charge); the frill reads as two ears from some angles.

## v0.13b lance centaur charge (Dec 11). Live "Ragdoll Arena v0.13b". Scenario `lancers` (3 centaur lancers vs 6 men)
- `Brain6.lanceCharge()` (brain6.js, runs in decide() before fence for a non-beast creature with a lance): **wheel** (ride out to
  6.5 m+ at speed, turn in, pick a man ~8 m off and ahead) -> **charge** (aim 0.55 m beside him, full rush; thrust `move.charge`
  when along < reach + v·0.32; heading locked once the thrust starts or he is within 1.6 m: no homing round him) -> **past**
  (straight on 0.9 s / to 5 m) -> wheel. `lc.passes`, `lc.hits`.
- Couched lance: sim6 pending hit `couched` = `LANCE_CHARGE.mass` 25 kg added to the striker mass. After any lance contact while
  riding (> 2.2 m/s, not wheeling) the lance's bodies get `passT` 0.5 s: they pass through bodies (physics collide) instead of
  jamming between the charging centaur and the man.
- Contact caps: mounted creatures' animal parts `contactF` 2500 (default when the def has none), the rider's pelvis/abdomen/chest
  2500 (a charging centaur's trunk crushed men: 300 glitches a fight). Also physics: a fallen man's shield and another fallen body
  don't collide (pre-existing 900 glitches in 6v6m seed 1 -> 0).
- Numbers (headless, 3 x 40 s, 3 lancers vs 6 men with 3 shields): 6-7 passes per centaur, 0-4 couched hits each, many lances
  taken on shields; 0 glitches in 4 fights. Lancers still lose the war of attrition (they take many cuts riding through).
- Weak: centaurs ride into the press and get cut; no target choice by shield (they charge shield men head-on).

## v0.13c carried mantlet shield wall (Dec 11). Live "Ragdoll Arena v0.13c". Default scenario `pavise`
- `OBST.greatMantlet` (3 m x 1.9 m planks, 4 bearers, handles on the back face). `MantletCrew` (obstacles.js): bearers at the
  handles 0.5 m behind, followers in rows of (bearers-1) 0.8 m further back (`slot`); states form -> carry -> set. Form: everyone
  to his spot (at t=0 `makeCrew` shifts the crew's bodies, weapons, feet and roots straight there). Carry: heads for the nearest
  standing crossbowman (else the nearest foe), turn 0.5 rad/s, 0.8 m/s, slows/stops for a bearer > 0.3/0.9 m off his spot;
  thrown down (left standing as cover, crew freed) when a foe is 2.6 m from its front, or fewer than 2 bearers stand.
  The board is the same Obstacle moved kinematically (`setPose`, `vel`): bolts stay stuck in it, it blocks sight (men behind it
  aren't targets), it pushes others with `contactF` 1500, and its own crew pass through it (`crewGroups` in physics; pushOut /
  steerAround skip it only for its crew). Crew brains: `Brain6.decide` -> `f.crew.drive(f)` (hold the spot, face the board's way;
  far: walk there facing it). Bearers' guard: `CARRY_GUARD` (off hand on the board, weapon upright) via `puppet.carryGuard`.
- Crossbows with nothing in sight but a carried board in range shoot into it (`Brain6.atBoard`, `shotClear(.., ignore)`).
  Bows still lob over it (lobClear only checks tall boxes): the board stops crossbows, not plunging arrows.
- `makeCrew(arena, team, n)`: the n melee men nearest the middle of the line (great mantlet if >= 6, else a mantlet with 3).
  Terrain `carried` (setup "ground" select: "carried mantlets"): every side carries one. Scenarios `pavise` (7 with a great
  mantlet vs 4 crossbows + 2), `paviseOpen` (same, no board), `pavises` (10 vs 10 mixedX, both carry).
- Numbers (5 fights, first 10 s): bolt wounds on the advancing side 0 with the board (18 of 19 bolts into it) vs 16 without.
- Physics: shields skip boxes (a shield squeezed between a man and a board was crushed: 795 glitches) and any fallen body.
- Weak: the crew can't steer round static obstacles while carrying; two crews meeting just drop their boards face to face;
  no "step out, shoot, step back" for crossbowmen behind a board (they fight as usual once it is down).

## v0.14a player takeover (Dec 12, Nick: "a player takeover button when selecting a character"; PC or mobile controls; "add third person with z targeting as another camera option"). Live "Ragdoll Arena v0.14a"
Branch `claude/project-thread-j5c62l`, stacked on PR 19 (v0.13c).
- **How**: `src/v6/player.js` `PlayerBrain` replaces a fighter's `Brain6` (kept in `f.player.ai`, handed back on release). It
  only sets the intents the AI sets: `wantV`, `wantYaw`, `startMove`, `startParry`, `startBlock`, `startBash`, `dodge`,
  `rushT`, `startAim`/`lowerAim`, plus pick-up of his own dropped weapon (`regrip`, within `PLAYER.pickD` 1.3 m). Same body,
  stamina, recovery, balance meter, wounds: nothing boosted. Presses wait `PLAYER.buffer` 0.35 s for the body to be free.
  A held shield meets a blow only after it has been visible `PLAYER.react` 0.14 s (the AI reads at 0.16-0.3 s); a parry
  without a shield is on the press only (timing is the player's skill). Shield held + strike = bash. Target: the Z lock,
  else the nearest standing foe in front (`autoTarget`). Blow line from the drag/swipe: up overhead, sideways side (hook;
  weapons without one fall back to overhead), down low, click/tap the point (`LINE`/`FALLBACK`); a downed target gets `down`.
  Only `Brain6` fighters can be taken (men, giants, centaurs with weapons); beasts and raptor packs can't yet. A mantlet
  bearer taken over leaves his crew. Sim change: a player's man is never LOD-calm (`sim6 lod`).
- **Page** `src/v6/play6.js` (`Play`): input from devices, the two cameras, the HUD, the out box ("take the nearest
  comrade" / "just watch"). `🎮 play` button opens the menu (controls PC/mobile, camera, half speed); the fighter panel has
  "take over" / "release". Settings in localStorage `ragdoll.play`. URL `&play=N&pcam=tps|follow&scheme=pc|mobile`.
  - PC: WASD camera-relative, Shift run, mouse aims (follow) or turns the view (third person, pointer lock when the frame
    allows; ← → also turn), LMB click stab / drag cut (keys 1-4), hold RMB shield or parry (R parries too), Space sidestep,
    Z/Q lock, Tab next foe, F aim+shoot (looses itself when steady, as the AI's; F again lowers), E pick up, C camera.
  - Mobile: left stick (rim = run), Strike (tap stab, swipe cut), shield/parry (hold), dodge, shoot, pick up, lock; tap a
    foe to lock; drag the view to turn it. Faces the auto target within 4.5 m.
  - Follow camera: ahead of the fighter (toward his target, at most 1.2 m), auto-zoom (crowd within 6 m, a crossbow aiming
    at him, a creature charging within 14 m; frames him and his target), wider on a portrait phone. Third person: over the
    right shoulder; locked (Z-targeting) it swings behind him on the line to the target and frames both, WASD strafes round
    him. Shake from his blows/hits, a 0.12-0.2 s quarter-speed hit-stop on big hits and his falls (real-time only).
- **Checks**: `tools/v14_player.mjs SCN SECS SEEDS WHO` (headless scripted player: blows, parries, blocks, dodges, shots,
  glitches; 8v8x glitch counts match the AI-only baseline), `tools/v14_ui.mjs OUT` (Chromium: PC follow/TPS/lock, menu,
  Pixel 7 touch pad; screenshots, no page errors), `tools/v14_cam.mjs` (same seed + same scripted input with no drawing,
  arena, follow, third-person and locked cameras: identical fights).
- Weak / next: no pointer lock in some frames (then the mouse turns the view only while over it); the third-person view
  can be blocked by walls (no camera collision); player can't control beasts; no stamina cost for running.

## v0.15a rugged terrain (Dec 12, Nick: "make terrain more rugged once the obstacle collisions and its effect on pathing [work]"; scope: slopes and hills, rough ground, ledges and ditches, slope-aware pathing). Live "Ragdoll Arena v0.15a"
Branch `claude/project-thread-9gvys4`, stacked on v0.14a (PR 20). Page opens on `8v8x` on `rugged` land when there is no query.
- **Land** (`src/v6/terrain.js`, build ORDER right after `math`): `Terrain` = height map (0.5 m cells, ±44 m) + ground kind
  per cell. `h(x,z)` bilinear, `grad`, `normal`, `ground` (GROUNDS: firm, mud, rubble, scree), `gradeAlong`, `profile(a,b)`
  (steepest climb/drop, ledge drop depth), `passable(a,b,who)`, `ray(a,b)` (sight over crests), `path(a,b,who)` (A* on a
  1 m grid, edge costs cached per walker kind). Lands (`LANDS`): hills, hill, hillside (side 1 stands 2.6 m higher), ditch
  (1.2 m deep, ~45° banks, crossings filled; 3-4 sides: a ring), ledge (a 1.25 m sheer terrace with two ramps; 3-4 sides: a
  central mesa), rough (flat, mud/rubble/scree patches), rugged (hills x0.7 + a ditch across the middle third + patches).
  Its own random stream: with land `flat` the world has no terrain and every fight replays bit-identically to v0.14a
  (checked: duel, 8v8x, rhino, pavise, bestiary, ruins, 12 s, same log and head positions).
- **Choosing it**: `sim6 LAND.kind` applies to every scenario (page select next to the scenario list, URL `&land=`, probes
  env `LAND=`); `Arena6.lay()` builds it before anyone is placed; `onGround()` spawns on it.
- **Physics** (`physics.js` ground contacts): with `world.terrain`, every capsule end / box corner meets the height map with
  its normal (`gc`). Down bodies, get-ups, fall damage and dropped weapons need nothing else.
- **Standing** (puppet.js): `gy` = ground under the pelvis, carried over the lower planted foot (`updateGy`), added to
  `toW/toL`, the pelvis pose and the block clamps (like a creature's `lift`). Feet plant at `h` (ideal, step target, landing,
  `physPlant`), swing from height to height over any crest, lie flat on the slope (`footTilt` -> rig `ft.tilt`). Get-ups
  use heights from the ground (`tgtH`, `standH`, `okH`, palms `onG`); `checkFall` low pelvis is relative to the ground.
  Creatures: `Mount.home` feet on `h`, steps between heights, the rise to `pelvisH + gy`.
- **Going over it** (`terrainSpeed`, `terrainBounds`): uphill slower (1 - 1.1 x grade, banks over `TER.walk` 0.75 a 0.3x
  scramble), downhill up to 15% quicker, ground kind speed (mud 0.6, rubble 0.72, scree 0.82). Nobody climbs a ledge (grade
  > `climb` 1.3); creatures and beasts don't go up or down a bank (> 0.55 up / 0.8 down): a charge "founders against the
  bank" (event `bank`, meter drain). A man is only taken over a ledge deeper than `dropFall` 0.55 m when driven (staggering,
  shoved) or as the player: `fall('ledge')`, "tumbles off the edge". Scree slides you downhill (`slideK`).
- **Balance**: `groundFoot()` (kind x slope, floor `footMin` 0.62) multiplies `footing()`; mud holds the foot (step time
  x1.3); a foot landing on rubble/scree at speed drains the meter (`landOn`, trip x speed²), mud a little each step. In
  `drain()` for hit/clash/push: a push downhill x(1 + grade), uphill x(1 - 0.45 grade); standing above the man you fight
  x(1 - 0.45 dh) (`highStab`). Blows from above +15%/m energy, from below -35%/m (sim6 settleHits `eK`). The higher man's
  brain reach +0.3 m/m (`highReach`); `aim()` may reach 0.6 x dh lower / 0.3 x dh higher.
- **AI** (`terrainSteer`, after `steerAround` in `Brain6.think`; `steerBeast` for BeastBrain (not while charging) and
  PackBrain): toward a foe that the straight line can't reach (ledge, bank for a beast), follow an A* path (refreshed 0.8 s,
  look-ahead to the furthest straight-passable waypoint); else a fan of directions skips blocked ones and, away from the
  fight (> 2.6 m), weighs mud/rubble/scree and climbs. A beast balked by a bank won't charge straight at it again for 6 s.
  Sight: `seeLine`/`canSee` and flat shots (`shotClear`) are blocked by a crest (`Terrain.ray`); the hidden-foe target
  penalty applies on relief too.
- **Obstacles** sit on the lowest ground under their footprint (`baseH`), carried mantlets follow the ground.
- **Bolts/arrows** stop where they meet the height map, and lie on it.
- **Render** (`render.js terrainItems`): up to 64x64 lit quads round the camera target, coloured by height and ground kind
  (blended with the corners), banks and ledge faces in rock, rubble/scree speckled; sorted with the bodies (a quad counts as
  far as its farthest corner + 0.6 m) so hills hide what's behind them; shadows and blood decals are items on the ground.
  Cameras (follow, third person, page follow, sheet focus), selection rings and the player's mouse plane use the ground height.
- **Numbers** (headless; tools/v15_probe.mjs, 8v8x / rhinos, 2 fights x 30 s per land): see the table at the end of this
  section. Planted feet sit 0.3-2 cm from the ground on average. CPU: the terrain code costs ~2% (profile: rugged 1.24 vs
  flat 1.21 s per sim s); browser 25v25 in 2 ranks ~0.4x on rugged vs ~0.5x flat (busier fights).
- **High ground** (5v5 hillside, 8 fights): the uphill side falls less (stability falls 1 vs 5 in a 3-fight sample) and gets
  about as many knock-outs, but the downhill side lands more wounds overall (mostly on the uphill men's hands and forearms,
  which sit at their face height). Left there: Nick asked not to balance 1v1-style outcomes.
- **Probes**: `tools/v15_probe.mjs SCENARIO lands n secs` (ends, falls by cause incl. `ledge:stagger/shoved/player`, bank
  stops, glitches, CPU, foot error, get-ups, path searches, stuck men, ground drains).
- **Weak / next**: blocky ground-kind patches when zoomed out (one colour per quad); creature bodies stay level on slopes
  (legs reach, the body doesn't pitch); no climbing animation (a bank is just slow); ledge falls are rare now that the AI
  never walks off (only shoves and staggers); mantlet crews carry straight at banks; rugged land ~2x the meter falls of flat
  in 8v8 (mostly in the muddy ditch).

## v0.16a performance pass (Dec 12, Nick: "what can you do to further improve performance even on smaller scale battles?", then "come up with performance metrics ... measure the gains (fps wise and memory saving wise) ... how much it directly interferes with the intended user experience ... focus on the most efficient ones"). Live "Ragdoll Arena v0.16a". Branch `claude/perf-v16` (stacked on PR 21)
- **Read PERF_LOG.md first**: metrics, the v0.15a baseline, one row per pathway (gain, memory, feel, hours, kept or dropped).
- Harness: `tools/v16_bench.mjs` (headless: CPU ms per sim s, GC, allocation, replay hash), `tools/v16_ab.mjs` (paired A/B against a v0.15a worktree at /tmp/base15: `git worktree add /tmp/base15 e77d8cf`; the container's CPU speed drifts +-20%, so only paired runs mean anything), `tools/v16_browser.mjs` (Chromium fps, frame p95/p99, jank, sim and draw ms per frame, heap; 4th arg = which index.html), `tools/v16_fidelity.mjs` (8 seeds x 4 scenarios of experience stats incl. `shake`), `tools/v16_compare.mjs` (scorecard), `tools/v16_allocprof.mjs` (garbage by function).
- Kept (all replay bit-identically): solver impulses in place; `lim3()` joint-limit class (a `{x: [lo, hi]}` literal shared V8's hidden class with every vector and turned all vector fields into boxed fields: every vector write allocated); collide computes segments once, number contact keys, typed-array pair sort, per-body box prefilter, cheapest test first; scalar contact solve; typed limit impulses; unrolled matrix helpers; REGION memo; terrain colour cache in the renderer.
- Fixed: the page stepped every arena at 1/240 s of real time, so crowd battles (dt 1/120) ran at double speed when the CPU allowed. Now `arena.dt`.
- Added: perf readout (perf button, `?perf=1`); `STEP6` env tunables (hz, iters) for experiments.
- Dropped: 120 Hz, 180 Hz, 10 solver passes. They passed the combat stats but raised `shake` 8-11% (visible wobble).
- Finding (Nick choosing on a card): crowd battles (> 18 a side) run at 120 Hz, where the crossbow stock never settles: every bolt is "hurried", aim error 0.113 vs 0.004 rad, almost no body hits.
- NEXT (fresh thread): sim in a Web Worker (blob: workers are allowed in the artifact frame). Design: the main thread builds the same arena from the same seed (construction is deterministic) as a never-stepped "shadow"; the worker steps the real one and posts body poses (Float32Array, transferable) plus per-fighter view state and new log entries each frame; player input goes to the worker as messages. Risk is the long tail of state the UI reads (health, injury, xbow, stamina, lost parts, bolts) and log events that hold fighter objects (map them by name). Expected: 60 fps drawing in mid battles on multi-core PCs; sim speed itself barely changes. Further bit-identical gains: rig/puppet vector code (functional style allocates heavily), prepJoint matrices.

## v0.16b: takeover HUD body outlines, hidden menu, triple-click takeover (Dec 12 2026)
Nick: "once taken over, hide the menu below the screen, add a transparent visual outline to represent body integrity, and,
whenever an enemy is hit, also show the same outline ... with a highlight on the last part struck and a small indicator
or the damage amount"; "also allow quick takeover with a triple click". View/HUD only (the sim worker is being built in
parallel, so nothing here touches the sim).
- src/v6/hudbody.js: `drawBody(canvas, fighter, hit, now)` draws a see-through figure (seen from behind, his left on the
  left). Fill = worst tissue wound (integrity.js colours), rim = armour (steel blue; amber once dented/torn), dashed = lost.
  Parts with no place on the figure (centaur/beast bodies and legs) are chips under it. `hitWord` gives the DF-style
  worst effect of a wound ("ribs broken", "steel helmet dented").
- play6.js: my figure sits in the HUD box with blood/strength. The foe box (top right) shows the foe I last hit for 4 s,
  then fades over 1.2 s: name, figure with the struck part pulsing, blood, part + joules + what it did. It is fed by
  `blow` (then `wound`, same step) events with attacker === me. A blow with no wound shows "no wound". The part struck on
  me pulses on my own figure.
- While playing, #bar, #tabs and #pane are hidden and the view is 100dvh; M key or the HUD "menu" button toggles them.
- main6.js pick(): 3 clicks/taps within 450 ms each on the same fighter (forgiving radius, since the camera starts
  following him) take him over. It doesn't work with the PC mouse while already playing (the mouse is the weapon hand).
- Check: tools/v16b_hud.mjs (real hits in a duel); tools/v14_ui.mjs still passes with no page errors.
## v0.17a sim worker (Dec 12, Nick: metrics first, then explore perf pathways; "smooth 60 fps" step from the v0.16a handoff). Live "Ragdoll Arena v0.17a". Branch `claude/project-thread-5ejnor` (stacked on PR 22, `claude/perf-v16`)
- **Read PERF_LOG.md §v0.17a first**: numbers, new metrics, pathway row 11.
- How it works: `src/v6/mirror.js` `buildArena(spec)` (the page's battle choice as plain data; both threads build from it), `buildPrint` (fingerprint, checked before mirroring), `MirrorSrc` (worker: float64 poses of `world.bodies` + obstacles, 23 numbers per fighter, xbow state, victims, health of fighters named in new log lines + every 0.5 sim s, bolts, force arrows, log lines with fighters/bodies as indices), `Mirror` (page: interpolates poses, applies state in order, releases log lines when the shown time reaches them; its `emit` is a no-op). `src/v6/simworker.js` paces the sim to real time x rate (12 ms slices, 0.05 s max backlog -> slow motion), ~120 snapshots/s max, takes `ctl`/`take`/`release`/`input`/`hash` messages. `tools/build6.mjs` puts both in the bundle; the page starts the worker from its own script text (blob: URL); `main6.js` is skipped inside the worker.
- `main6.js` worker mode (`W`): `workerFrame()` advances the shown time `W.rT` at the worker's smoothed pace, trailing the newest snapshot by `lagK` x the recent peak snapshot gap (+4 ms): 2.5 watching, 1.25 playing (`?lagk=` to test). Player input goes as a message per frame (presses carry an id for the input-lag probe). `?worker=0` = old page-thread loop. Worker error or fingerprint mismatch -> restart on the page thread with a log line.
- Anything new that the page (render.js, integrity.js, main6.js, play6.js HUD) reads from a fighter, body, obstacle or the arena and that changes during a fight must be added to `MirrorSrc.snap` / `Mirror.state`. **Run `node tools/v17_mirror.mjs` after such changes**: it fails on any drawn difference.
- Probes: `tools/v17_mirror.mjs` (picture identity), `tools/v17_replay.mjs` (worker = page thread, same browser), `tools/v17_input.mjs` (input lag), `tools/v17_interp.mjs` (drawn-vs-true pose error), `tools/v17_ui.mjs` (page smoke: pause, speed, new fight, scenario/land change, tabs, take over, replay). `tools/v16_browser.mjs` gained `even`, `lagMs`, `worker` and a 5th arg for extra query (e.g. `worker=0`).
- Known limits: the mirror's `PlayerBrain.autoTarget` (mobile auto-facing) sees no foe move state, so it picks by distance only; bolts in flight are drawn at the earlier snapshot (not interpolated); debug overlay (`fi.ctrl.debug`) isn't mirrored.
- After v0.17a: tried readLoads bucketing and a scalar closestSegSeg (PERF_LOG rows 12-13): bit-identical but under 5%, dropped. The sim profile is flat; more micro-work is under 10% per hour. Bigger sim gains need motion-changing changes or another physics engine (Nick's call).
