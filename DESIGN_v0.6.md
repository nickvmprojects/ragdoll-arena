# Ragdoll Arena v0.6: design (physics-driven animation)

Agreed with Nick on Dec 8 2026. This replaces the "physics drives everything" plan in `DESIGN.md` for combat and
movement. The damage model, materials, combat log, body tinting and integrity tab are kept.

## Goal
A battle engine with "Dark Souls combat and Dwarf Fortress mechanics": deliberate, readable moves with timing
windows, stamina and poise, and DF-style bodies (parts, tissue layers, armour, wounds that change what a creature can
do). Later: many units, other creatures, set pieces (a Dota fight, the Way of Kings bridge charges).

What Nick does not want, from his own words:
- Dark Souls hits that clip through the target, and canned "sent flying" animations.
- Half-Life 2 bowling pins: everybody a paper bag of foam.
- Chaos and jitter. He prefers slower, deliberate moves.

## The approach: an active ragdoll that follows authored animation
Euphoria (GTA IV, Red Dead) and Exanima work this way.

1. **The body is always physical.** The 16-part ragdoll from v0.1-v0.5 stays, with real masses (72-88 kg fighters,
   1.2 kg sword, 1.8 kg mace).
2. **Animation is the target, not the result.** Every frame a kinematic *rig* (`src/v6/rig.js`) builds the pose the
   fighter wants: root position and heading, pelvis height and tilt, trunk twist and lean, foot plants, the
   weapon hand's position and blade direction, the off hand, the head. Two-bone IK turns it into a world orientation
   for every part, then into a target for every joint.
3. **Muscles chase the target with limited strength.** Each joint's motor drives toward its target (with the
   target's own angular velocity fed forward), capped by the joint's strength × injury × fatigue × *tone*. Tone is
   per body region and is what reactions change (a flinch, a stagger, going limp).
4. **Moves are key poses with timing windows** (`src/v6/moves.js`). 4-6 keys per move, each with a time, the hand
   and blade, trunk, pelvis and an optional step. Phases: wind-up (telegraphed, cancellable), active (the blade is
   dangerous; the strike key is re-aimed at the target body part), recovery (committed, vulnerable). Each move has
   a stamina cost, a reach, and the poise it adds while active (hyper-armour, as in Dark Souls).
5. **Locomotion is procedural stepping** (`src/v6/locomotion.js`): the root moves with a capped speed and
   acceleration; feet are planted and lifted in alternation along arcs, so fighters step, never shuffle.
   The stance (foot spacing, lead foot, knee bend) comes from the weapon, as in v0.5.
6. **Balance: a bounded hidden assist** (Exanima style, Nick approved it on Dec 6). A torque on the pelvis and chest
   toward the rig's upright heading, and a force on the pelvis toward the rig's root, both capped (well under body
   weight) and scaled by `balance` (0..1), which drops with poise damage, wounds, fatigue and stagger. The leg
   muscles still carry the weight through the planted feet, so feet can slip and legs can buckle.
   Every assist impulse is logged, so we always know how much "cheating" there is.
7. **Hits are real.** Weapons are physical bodies in a grip of limited strength. A blow delivers whatever impulse
   the collision produces; damage goes through the v0.3-v0.5 layered model unchanged.
8. **Reactions are chosen from the measured impulse**, and keep its momentum:
   - flinch (small): the struck region's tone dips for ~0.15 s and the rig leans away a little;
   - stagger (medium): the rig root takes the blow's velocity change, a stagger step is planned along it, the move
     in progress is interrupted, balance drops for ~0.5 s;
   - knockdown (big, or poise broken, or the body tipped past what the assist can hold): muscles slacken to a low
     tone and pure physics takes over. A creature's mass and poise decide where those thresholds are, so a troll's
     club throws a man and a man's sword only rocks a troll.
9. **Clashes are physical.** Blades meet as bodies; grip and arm strength are finite, so a heavy blow beats a light
   parry aside, equal blows bind (the v0.5 bind yield stays), and the clang is logged by contact speed.
10. **Getting up** is an animated sequence the muscles follow (roll to the side, hands and knees, kneel, stand),
    with the assist ramping back in. Wounded legs make it slower or impossible.
11. **Poise and stamina** (Dark Souls): poise is a small pool that impulses drain and that refills after ~1.5 s
    without being hit; stamina pays for moves, blocks and steps and limits how often a fighter can act.
12. **AI** picks moves from what it sees: distance, the opponent's phase (punish recovery, parry or back off from
    a wind-up), its own stamina and poise, and whether the opponent is down (a downward strike).

## What carries over
- `physics.js` (one addition: feed-forward joint velocity `j.wFF`), `body.js`, `math.js`.
- Weapons, grip and self-collision from `combat.js`; the weapon bind yield from `sim.js`.
- `anatomy.js`, `damage.js`, `injury.js`: wounds, bleeding, consciousness; injury still scales joint strength,
  and now also balance and poise.
- `render.js`, `integrity.js`, the DF-style log and body tinting.
- The old controller, balance, get-up and brain stay in `src/` as reference but are not in the v0.6 build.

## Data-driven bodies (for later milestones)
A creature = a body plan (parts, joints, masses, strengths, layers) + a stance + a move set + poise/stamina numbers.
The rig only needs to know which chains are legs, arms and trunk. M1 keeps the human plan but writes the rig and
moves against named chains so a second body plan does not need new controller code.

## Milestones
1. **M1, 1v1 sword vs mace** that matches or beats v0.5l on feel. Review numbers on multi-seed headless runs against
   v0.5l: falls, blows landed, attacks per minute, down time, stance quality, first real wound, plus pose-tracking
   error and assist impulse (new).
2. **M2, 5v5** with level of detail: full physics near the camera, cheaper simulation for the back ranks. Maybe a
   faster physics engine (Rapier WASM) if the browser can't keep up.
3. **M3, a second creature** (a heavier brute or a quadruped) from data.

## Numbers we review on every build
`tools/v6_probe.mjs` (multi-seed, parallel via `tools/par_v6.sh`):
- attacks and blows landed per fighter-minute, blow energy, first real wound, fights that end;
- falls, get-ups, down time;
- stance: foot spacing and trunk tilt while standing;
- pose tracking: mean angular error of each region vs the rig (degrees), weapon tip speed at contact;
- assist: mean and peak assist force and torque, and its share of the body's weight.
