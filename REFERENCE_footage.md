# Reference footage study (Dec 7 2026)

Nick supplied twelve clips (clip 10 as subtitles only) (clip 6 in five parts). I only looked at stills pulled with ffmpeg, at 0.5 to 12.5 fps, and couldn't hear any narration.
> **Caveat from Nick:** clips 2 and 4 to 6 are *sparring*. The blows are deliberately pulled, softer and less vicious than real intent, and the sim should be harder. Use the clips for spacing, footwork, timing *structure* and contact behaviour. Don't use them for blow force or speed limits: real blows would be at least as fast, and heavier.

The measurements are hand estimates taken in pixels and converted to multiples of fighter stature **H** (about 1.75 m; in the sim, `hs = 1` is about 1.7 m to the top of the head).
Assume ±15% error: the camera angle is oblique, and the footage is wide-angle.

| # | Clip | Content | Usefulness |
|---|------|---------|-----------|
| 1 | `lv_0_20261206231540.mp4` (42 s) | One man explains an arming sword, then a flanged mace against a heavy bag. Waist-up shot, no feet visible. | Grip and chamber only |
| 2 | "The flanged mace, realistic non-choreographed..." (89 s, 720p) | Two men in full plate, mace + heater shield vs mace + small round shield. Side view with feet visible. Fight goes standing exchange, then clinch, takedown and ground fight. | **Best: spacing, timing, clinch** |
| 4 | "Arming sword vs war hammer, realistic non-choreographed..." (172 s, 480p; fight is 1:12 to 2:14) | Plate vs plate, **no shields**, one-handed sword vs a short war hammer. Fixed side camera for long stretches, feet visible. | **Closest to the sim's matchup** (§8) |
| 5 | "Slow Motion Video of Sword Fight 2016" (154 s, 360p; Dimicator) | Unarmored sword and buckler sparring in slow motion, from a side or oblique view with feet visible. The slow-motion factor isn't stated. | **Blade-on-blade contact** (§9) |
| 6 | `47099_1` to `_5` (about 17 min in total; Virtual Fechtschule) | Unarmored **one-handed sword without a shield** (side sword or arming sword) HEMA sparring, in masks and jackets. Mostly a fixed side camera with feet visible. Part 1 begins with a long static intro. | **Exactly the sim's sword setup** (§10) |
| 7 | "MACE ANIMATION SET (Unity Asset Store)" (280 s, 720p) | Game motion-capture or keyframed animations of a single character with no opponent: mace attacks (light, charged, running, jumping, dual), locomotion, hit reactions, death. | **Strike intent and hit-reaction shapes only** (§11) |
| 8 | "Sword & Buckler Sparring, Malcolm vs Nick" (318 s, 360p; Academy of Historical Fencing) | Unarmored **arming sword and buckler** sparring in masks and jackets. Handheld camera, close and slightly oblique, **feet in frame almost all the time**, normal speed. | **Footwork detail** (§12) |
| 9 | "How to Animate a Sword Fight: Full Creative Process" (15.6 min, 360p, with English subtitles; Winged Canvas) | A 2D animator blocks a sword sequence from *Crouching Tiger, Hidden Dragon* (film choreography, not sparring) and explains the method. | **Animation craft for steps** (§13) |
| 10 | "Footwork for Sword Fighting and How to Practice it" (11 min; **auto-subtitles only, no video**) | A HEMA instructor explains stance and the main step types aloud. | **Step catalogue** (§14) |
| 11 | `47212_1` to `_4` (about 14 min in total, 480p, with Japanese auto-subtitles) | A Japanese swordsmanship teacher (Ittō-ryū lineage) handles a HEMA feder longsword for the first time, then tries it against a bokken in paired forms (kata) and freeplay. Feet are mostly hidden by the hakama. | **Blade-contact counterpoint, not footwork** (§15) |
| 12 | "Brutal armored combat axe fight, full contact steel weapons" (234 s, 480p; Dallas, Texas) | Two men in full harness with one-handed axes (some two-handed use), several rounds, full contact. High corner camera, feet usually visible but small, with some cuts and pans. | **Armoured footwork, clinch, falls** (§16) |
| 3 | "Legionnaires vs Knight, realistic non-choreographed..." (173 s, 720p) | A knight with a longsword vs 2 to 3 legionnaires with gladius + scutum. Heavily edited, handheld, often through foliage. | Longsword range, kicks on shields, fighting on after falls |

The stills are in `docs/refs/`. Each one's caption gives what to look at.

---

## 1. Spacing: they don't stand inside striking range

Measured pelvis-to-pelvis distance, from clip 2 (mace + shield vs mace + shield):

| Phase | Distance | In metres |
|---|---|---|
| Waiting or circling, out of range | 0.75 to 1.0 H | 1.3 to 1.75 m |
| A blow starts (the passing step begins with it) | 0.6 to 0.7 H | 1.05 to 1.2 m |
| The blow lands | about 0.45 to 0.5 H | 0.8 to 0.9 m |
| Clinch (shield against shield, then wrestling) | 0.2 to 0.4 H | 0.35 to 0.7 m |

Clip 3 (longsword vs scutum): the knight waits at **0.9 to 1.3 H**. He hits with the **last third and the point** at full arm extension, reaching past the shield rim.

**The key behaviour:** fighters stay *just outside* range. They come in **with the blow**, stepping and striking together. After the blow there are only two outcomes: they go **straight into a clinch**, or they **step back out**. **I didn't see anyone stand planted inside striking range trading blows**, in either clip.

**What the sim does** (`src/combat.js`, PR 3 branch):

- It waits at `max(threat) + waitMargin`, which is about 1.9 m against a sword. That's reasonable.
- It then *walks* in to `strikeD` (about 0.86 m pelvis-to-pelvis for a mace swing) and sets `holdFeet` / `inRange` so the feet plant.
- Only then does it wind up, which takes 0.42 to 0.5 s.
- The lunge during the swing is off (`Brain.stepFirst`), because it caused falls.

So the sim spends roughly 0.5 to 0.8 s **standing still at contact distance**. This is the "too close and flailing" look Nick describes. The distance numbers are roughly right. The problem is the *order* (walk in, plant, then wind up) and how long they stay.

> Suggestion: start the windup while still outside range (at 1.05 to 1.2 m). Use the step or weight shift to *deliver* the blow, not to set it up. After the strike, either withdraw half a step or commit to a clinch or shove. Don't stay planted at 0.8 m.

## 2. Timing: a loaded guard, then a fast short delivery

In clip 2 (`docs/refs/mace_strike_timing.jpg`, 12.5 fps), one fighter holds the mace **chambered across the shoulder**, with the head behind the neck, for about **0.7 s** while the other hovers. Clip 1 shows the same chamber, mace resting on the shoulder.

From chamber to contact took **about 0.15 to 0.25 s** (2 to 3 frames at 12.5 fps). There's almost no visible windup, because the guard *is* the windup.

The sim's `ATTACKS` has a mace overhead of windup 0.50 + strike 0.26 s (≈0.76 s), and a horizontal of 0.42 + 0.24 s. That's a telegraphed, slow swing launched from a neutral guard.

> Suggestion: a mace "high guard" variant with the weapon already chambered, with windup ≈0.1 s and strike ≈0.2 s from it. The real cost is holding the guard (shoulder fatigue), not the swing.

## 3. Mace grip: the haft never swivels toward the body

In both clips, at every moment, the haft stays roughly **90 to 120° from the forearm**, like holding a hammer. The wrist is locked. When the mace is chambered, the **head sits behind the shoulder or neck**, never under the arm. I saw no slip or rotation of the haft in the hand on impact. After a blow on a shield, the mace stops and stays aligned with the forearm.

The sim's `makeWeapon` has a grip joint that is a strength-limited spring with **no angle limits**: `kp 40`, `maxTorque 70 × strength`, `passiveTorque 4`. The 1.2 kg head sits 0.45 m out. Once an impact or the IK target pushes past the spring, nothing stops the haft from folding all the way round, which matches the "mace lodges in the armpit" complaint. The mace is also short (0.52 m). The clip 1 mace looks like about 0.6 to 0.65 m, and the clip 2 maces about 0.6 to 0.7 m.

> Suggestion: give `grip` joint limits, a cone of about ±30° around neutral. A hard impact can still twist the weapon within that cone, but it can't fold back toward the wielder. Optionally, lengthen the mace to about 0.62 m.

## 4. Weapon contact: blocks absorb, nobody bounces

In clip 2, mace blows land on shields and **stop dead**. The shield gives a few cm and the striker's arm absorbs the rest. The striker **doesn't rebound** and isn't unbalanced. Often the weapon stays in contact and gets **rolled over the shield rim** for a follow-up. In clip 3, longsword thrusts **glance off** the scutum face.

**In about 6 minutes of footage (including clip 4) I saw no fighter lose balance from weapon-on-weapon or weapon-on-shield contact.** Every fall came from **body contact**: shield-to-shield pushing, wrestling in the clinch, kicks to the shield in clip 3, and trips during takedowns.

> Implication for the "clashes rebound and knock them off balance" complaint: weapon-weapon contact should be close to perfectly inelastic, with high friction or damping at the contact. The arm should be compliant at impact, so the energy goes into the arm and grip, not the trunk. Balance threats should come from shoves, kicks and clinches. The sim currently has no restitution term (contacts are inelastic), so the rebound is most likely coming from stiff arm and grip PD targets snapping back after the contact.

## 5. Stance and steps

| | Footage (clip 2, mace + shield) | Sim `STANCES.mace.guard` |
|---|---|---|
| Front-to-back foot distance | **≈0.30 H** in guard, **0.45 to 0.5 H** in a passing or lunging step | stagger 0.22 hs (braced 0.20) |
| Knees | Clearly bent at all times; pelvis about 5 to 10% below standing height | depth 0.84 |
| Trunk lean | 10 to 20° forward behind the shield, 30 to 45° bent over in the clinch | lean 0.10 rad (≈6°) |
| Shield or off-hand | Held well forward, at about 0.3 to 0.4 H from the chest | n/a (no shield) |

- Footwork is made of **real steps**: passing steps and an occasional big lunge of 0.45 to 0.5 H, each about 0.3 to 0.4 s. Between exchanges there is small re-stepping. I saw **no shuffling with both feet planted**.
- The mace stance in the sim is about 25% shorter front to back than the footage. The sword stance (0.26 to 0.30) is about right.

## 6. Clinch and ground

- In clip 2, **about 60% of the fight** (from roughly 36 s to the end) is clinch and ground. The clinch is shield against shield, both fighters bent over, pushing and turning. The takedown comes from wrestling, not from a blow.
- On the ground, the top fighter pins and strikes at close range. The bottom fighter keeps fighting from his back or knees. In clip 3, a knocked-down legionnaire fights on from his knees, and the knight does attack fallen opponents. This supports Nick's call that a standing fighter should attack someone who is down.

## 7. Priorities for the sim (my recommendation, highest first)

1. **Enter with the blow, then exit or clinch.** Don't plant at contact distance (§1). This addresses "too close" and "flailing".
2. **Grip angle limits** on the mace and the sword (§3). This addresses the armpit lodging.
3. **Weapon contact absorbs energy.** Make the arm compliant during impact, and take balance threats from body contact instead (§4). This addresses clashes that knock fighters over.
4. **A chambered high guard plus a short strike for the mace** (§2). This addresses stiff, telegraphed blows.
5. **A longer mace stance (stagger ≈0.30 hs) and more forward trunk lean** (§5).
6. Later: a clinch state, meaning shield or arm pushing and trips (§6).

None of these are implemented here. The doc is reference material only, because another thread is mid-build on the sim.

## 8. Clip 4: sword vs war hammer, no shields (added Dec 7)

This is the closest match to the sim, and it **confirms §1 to §4**. Without shields, the same pattern holds.

- **Rhythm is a cycle of measure, entry, clinch and separation.** They spend **5 to 10 s in measure**, hovering at **0.75 to 1.1 H** (1.3 to 1.9 m) pelvis to pelvis and constantly re-stepping. Then comes an **entry of about 1 s**, then **2 to 5 s of clinch** (strikes plus grappling), then they separate back to measure. I saw this twice between 1:22 and 1:52 (`sword_hammer_cycle.jpg`, `sword_hammer_measure.jpg`).
- **Guard in measure:** the swordsman keeps the **point in line**, aimed at the opponent's face or chest, at about waist to chest height, almost the whole time. The hammer is held forward at mid height. Neither one holds a weapon up and back in a big windup while waiting.
- **The lunge attack, timed** (`sword_hammer_lunge_bind.jpg`, 1:17.6). The hammer fighter launches from about 1.1 H with one big front-foot lunge, stretching his stance to about **0.5 H**. The weapons meet at about 0.75 H after **0.25 s**. They stay in contact (a bind) for about **0.25 s**. He is back in guard by about **0.8 s**. Contact stops both weapons dead, and **neither fighter is pushed back or loses balance**.
- **Running entry** (`sword_hammer_entry.jpg`, 1:22.0). The sword fighter closes from about 1.1 H to clinch in **about 1.0 s**, in 3 to 4 quick steps of about 0.2 s each with the weapon held forward. Blows land in the clinch at about 0.3 to 0.4 H.
- **Stance in measure:** about 0.25 to 0.3 H front to back, widening to 0.4 to 0.5 H on passing steps. Knees bent, trunk upright. No shuffling: every change of distance is a real step.

## 9. Clip 5: slow-motion binds (sword and buckler, unarmored)

The slow-motion factor isn't given, so I measured shapes and order of events, not real time.

- **Blades never bounce apart.** In every crossing I looked at (0:24 to 0:32 and 1:30 to 1:38), the blades **meet and stay in contact**. Over the next several slow-motion seconds they **slide and pivot about the contact point**, which is called winding. One fighter wins the line and then cuts or thrusts *along* the opponent's blade. There's no visible recoil of either sword, hand or body. Neither fighter's trunk moves backward at contact.
- Blades usually meet around the **middle of both blades**, with arms nearly straight. Each hand stays forward of its own front knee.
- **The off-hand is out in front with the weapon.** The buckler is held at arm's length beside the sword hand, covering it. It isn't held back at the chest.
- **Stances are much deeper than in armor.** Front to back is **0.5 to 0.6 H**, held for the whole exchange. The front knee is deeply bent, the rear leg is almost straight, the pelvis is at about 75 to 80% of standing height, and the trunk leans forward 20 to 30°.
- **Implication for the sim:** treat weapon-on-weapon contact as **sticky**. Use high tangential friction with zero restitution, and let the arm *yield* at the contact instead of springing back. After contact, have the attack continue *along* the line rather than reset. This is the strongest evidence yet against the current rebound on clashes.

## 10. Clip 6: one-handed sword sparring, unarmored, no shield

- **Measure:** the fighters hover at about **0.9 to 1.0 H** pelvis to pelvis. They step constantly, and the sword is usually held forward with the point toward the opponent. Each exchange is a 1 to 2 s burst, then they re-separate (part 2, 0 to 16 s). This is the same rhythm as §8.
- **Timing of a cut** (`sidesword_cut_timing.jpg`, part 2, 5.4 s, 12.5 fps). The attacker makes 2 to 3 approach steps of about 0.15 to 0.2 s each. **During** the last step the sword is raised to a high chamber, taking about 0.25 s. The cut from the chamber to the extended arm takes **about 0.15 to 0.25 s**. From the start of the raise to the hit is about 0.4 to 0.5 s. The step and the raise overlap: he is never planted and then winding up. The opponent's counter starts **within about 0.3 s** of the cut.
- **The arm is straight at contact.** The cut lands with the arm and sword nearly in one line, shoulder forward, landing with the last third of the blade. Recovery is by stepping back or passing through.
- **The off-hand is active.** Out of range, it is held back near the chest or hip, or out to the side for balance. In close it **grabs**: the opponent's sword arm, wrist or hilt. Part 4 (about 36 to 66 s) is mostly sword-arm grappling and pushing. Part 1 (2:50 to 2:58) and part 4 have entries that turn straight into a grab plus a pommel or short strike.
- **Stance:** one fighter keeps a long, low stance, about **0.45 to 0.55 H** front to back with the front knee well bent. The other uses a shorter, more upright stance of about 0.3 to 0.35 H. Both bounce lightly and step. Neither shuffles.
- Contact between blades is short and sticky, as in §9. I saw no recoil that knocked anyone back.

**What this adds for the sim:** (a) start the raise or chamber *during* the approach step, not after planting. (b) Give the off-hand a role: a balance counterweight when far, and a grab or shove when close. (c) Sparring is the lower bound on intent, so keep the sim's blows at full force.

## 11. Clip 7: game animation set (full-intent strikes, hit reactions)

Nick's idea: since the sparring is pulled, animations can stand in for *full-intent* strikes. Caveats: the motion is authored for a game, so it's exaggerated, there's no physics, and nothing is hit. Use it for **shapes and phases, not numbers**.

- **Full-intent blows are whole-body.** In the charged overhead (`anim_mace_charged_overhead.jpg`, 1:09), the weapon is raised high behind the head and held for the "charge". The delivery is **a single frame at 6.25 fps (≤0.16 s)**. The **trunk then folds forward about 70 to 80° and the knees drop**, and the follow-through carries the mace head to the ground, **past the target**. Recovery to upright takes about 0.5 s. Light attacks show the same shape at smaller amplitude: hips and shoulders rotate into the blow and the weight shifts onto the front foot.
- **For the sim:** a committed blow should recruit the trunk and legs (hip rotation, trunk flexion, a front-knee drop) and keep driving *through* the contact, not stop at the target. The cost is a 0.3 to 0.5 s recovery in which the striker is open. This pairs with the sticky contact in §4 and §9: energy goes into the target, not back into the striker.
- **Medium hit reactions** (`anim_hit_reactions.jpg`, around 2:40). Each is directional (front, back, left, right). The trunk jack-knifes or twists away from the blow, there's **one catch-step**, and the character is back in guard in about **0.8 to 1.2 s**. They don't fall. The death animation is a straight collapse. This matches the "stagger, catch-step, recover" behaviour the balance controller should aim for on a non-lethal hit.

## 12. Clip 8: sword and buckler sparring, footwork detail (added Dec 8)

Studied for the "footwork is still stiff" feedback on v0.7. Stills at 0.1, 5 and 10 fps (lower-body crop at 10 fps). The camera is handheld and moves, so timings are good to about ±0.05 s but distances are rougher than usual (±20%).

**Stance (in guard, between exchanges)**
- Front-to-back foot distance **≈0.45 to 0.6 H** for the low, aggressive fighter and **≈0.35 to 0.45 H** for the more upright one. Both are wider than the sim's sword stance (0.26 to 0.30) and match §10.
- Feet are also **apart sideways, about 0.15 to 0.25 H**. They are never on one line.
- **Front toe points at the opponent; rear foot is turned out 45 to 90°.** Both knees bend and **point the same way as their toes** (the rear knee points sideways-forward, not straight ahead). Pelvis is about 10 to 15% below standing height and the trunk is upright or leaning 10° forward.
- Weight sits slightly toward the rear foot in guard and moves forward only with an attack.

**Guard is never still** (`buckler_guard_hold_feet.jpg`, 16.6 to 18.5 s)
- Even with both feet "planted", something moves every **0.3 to 0.5 s**: one heel lifts and drops, the rear foot pivots a few degrees on the ball, or the knees sink and rise. The pelvis bobs about **2 to 4% of H**.
- About every **0.5 to 1.0 s** one foot makes a real adjusting step of **0.05 to 0.15 H** (forward, back or sideways), then the other foot follows to restore the stance. Each foot move takes **0.15 to 0.25 s**.

**Advance and retreat**
- Advance: **front foot first, then the rear foot follows** (step and follow). Retreat: **rear foot first**, front follows. Each foot is in the air for **about 0.15 to 0.25 s**, and the follow foot lifts as or just before the first one lands, so a full step-pair takes about **0.35 to 0.5 s**.
- During steps the **heels come up**: the moving foot leaves toe-last and lands ball or flat, and the standing foot often rises onto its ball. Feet are flat only while the fighter is settled.
- Sideways and diagonal steps are common (red at 16.9 to 17.3 s steps back and out in about 0.3 s). Fighters circle; they don't only move along the line.

**Gather and lunge** (`buckler_gather_lunge_feet.jpg`, 104.2 to 106.1 s)
1. 0.0 to 0.3 s: guard, wide stance.
2. 0.4 to 0.6 s: **gathering step**. The rear foot comes up to beside or just behind the front foot, both knees bend, both heels lift. For about one frame both feet are nearly off the floor (a small hop). Total ≈ **0.25 to 0.3 s**.
3. 0.7 to 1.1 s: lands back in a stance and takes one normal advancing step (≈0.3 s).
4. 1.2 to 1.5 s: **lunge**. The front foot reaches to **≈0.8 to 0.9 H** front to back in about **0.25 to 0.3 s**. The rear leg straightens fully, and the rear foot stays down on its **inside edge**, turned out ≈90°. The front shin is about vertical with the knee over the foot. The pelvis drops to roughly **70 to 75% of standing hip height**.
5. Recovery: the front foot pushes back (or the rear foot comes forward) into guard in about 0.3 to 0.5 s.

**Hips and trunk**
- The hips turn with the feet: in a long stance the pelvis faces 30 to 45° off the opponent line. In a lunge the rear hip drives forward and the pelvis turns square.
- On a step, the pelvis travels **smoothly**. It doesn't stall while one foot is in the air, and the trunk doesn't rock.

**Why v0.7 looks stiff (likely causes, ranked)**
1. **Stance too narrow and too upright.** Widen sword guard to about 0.45 H front to back plus 0.2 H sideways, with the pelvis at 85 to 90%.
2. **No idle motion in guard.** Add continuous small heel lifts, rear-foot pivots and a 2 to 4% pelvis bob every 0.3 to 0.5 s, plus a real 0.05 to 0.15 H adjusting step every 0.5 to 1 s.
3. **Feet stay flat.** Lift the heel before the toe on every step (toe-off) and put the standing foot on its ball during the step.
4. **Knees point straight ahead.** Knees should follow the toes. The rear foot is turned out 45 to 90°, so the rear knee points out.
5. **Too few step types.** Add step-and-follow (front first on advance, rear first on retreat), sideways and diagonal steps, a gathering step with a small hop, and a lunge to 0.8 to 0.9 H with a straight rear leg.
6. **Step timing.** Use 0.15 to 0.25 s per foot and let the follow foot overlap the first foot's landing so the pelvis keeps moving.

## 13. Clip 9: animator's method for a sword sequence (added Dec 8)

Read from the subtitles plus stills every 4 to 10 s. The source is film choreography, so it's a guide to **how motion should read**, not real combat numbers. Most of it backs up §12.

- **Planted feet must never slide** (subtitles 4:30 to 4:52, 5:51). When a fighter steps or leaps, the foot on the ground stays exactly where it is until it lifts. He names foot placement as one of the two things that make a fight look like it moves forward instead of sliding. For the sim: pin the stance foot in world space for the whole step, and only the swing foot moves.
- **Steps go contact, down, up, contact** (1:32 to 1:50). Even fight footwork is "essentially a walk": the front foot lands (contact), the body sinks onto it (down), the rear leg pushes it up (up) as it swings through, then the next contact. This is the 2 to 4% pelvis bob from §12, tied to each step.
- **The trailing toe hovers before lift-off** (4:52 to 5:04). The back foot ends a step on the tip of its toe, just over the floor, "to give a sense of weight and momentum". This is the heel-off and toe-off from §12.
- **Line of action** (0:38 to 1:30). Keep one clean curve from the trailing foot through the spine to the head, leaning into the direction of travel. On a step forward the weight is over the front foot, the body leans forward and the back foot trails.
- **Big steps drop the hips** (6:10 to 6:24, 10:28 to 10:41). A long step or lunge stretches the front leg out, leans the trunk forward and squats the hips lower. When he cleaned up the keys, his main fix was lowering hips that were too high.
- **Landings compress** (6:24 to 6:42). After a leap both feet plant and the body "scrunches up" to soak up the momentum before the next action. For the sim: add a short knee and hip squash on landing from a lunge or hop.
- **Contrast holds with fast moves** (11:57 to 12:48). Guard and windup keys are held (3 in-betweens), and the swing in between is fast (2 in-betweens, with no extra poses drawn). The holds are what make the fast parts read. This fits the sim's loaded guard, with a quick delivery.

**What this adds for the sim:** (a) foot pinning is the first thing to check if feet look like they skate; (b) tie the pelvis bob to each foot's contact, down and up phases rather than a free-running idle bob; (c) add a landing squash after hops and lunges; (d) keep the trunk leaning along the direction of travel during a step.

## 14. Clip 10: footwork explained aloud (subtitles only, added Dec 8)

I only had the auto-generated subtitles, so this is the instructor's own description, with no measurements. It works as a spec for which step types the sim needs.

**Base stance** (0:58 to 2:25)
- Start with the feet shoulder-width apart, then take one fairly long step back. The rear toes point out **about 45°** (more is fine, but never straight ahead). Sink into the stance with the **body upright**.
- The **front toes point slightly outward** too, so the knee doesn't collapse inward. **Toes, knee and thigh stay in one line** on both legs.
- **Weight on the balls of the feet**: the heels may touch the floor, but they carry little load. Neutral is **50/50 front and back**, shifting forward or back with the guard or technique.

**Step catalogue**
1. **Passing step** (2:25 to 4:25): the rear foot passes the front, like a controlled walk in a low stance. It's **driven by the hips**, which rotate to swing the leg through, rather than the leg reaching out alone. Afterward the **new rear foot turns out to 45°**. His preference is to step first and then pivot the foot, which gives "a little extra snap" and doesn't telegraph the step.
2. **Advance and retreat** (4:25 to 5:25): **push off with the rear calf**, the front foot steps, then the rear foot follows ("one two"). Retreat is the mirror image. This is not a controlled fall like walking. The **upper body doesn't lurch**. It can be very fast.
3. **Gathering step** (5:25 to 6:40): the **rear foot comes in first**, then the front foot goes forward. You can **change your mind mid-gather**: go sideways or abort. **Gather into a lunge** covers a lot of distance, then you return to a neutral stance.
4. **Triangle step** (6:40 to 7:25): step out sideways or diagonally, the other foot follows, and **pivot on the heels to face the opponent again**. Used to circle around the opponent.
5. **Crossing step** (7:25 to 8:15): the same as the triangle step, but the legs cross. It covers more ground and can go forward then pivot out. During the cross the fighter is **easier to push over or trip**, so do it fast.

**Flow** (8:15 to 9:10): good footwork chains these together smoothly (pass, advance, triangle, gather, pass…). Half-steps and slight crosses are fine as long as balance holds.

**Head level** (5:40 to 6:00): "don't straighten out in the middle of it… keep your head level, just bend the legs". **This conflicts with §13's contact-down-up bob.** §12 measured a 2 to 4% pelvis bob in real sparring, so use that: a small pelvis bob, with the legs absorbing most of it so the head stays nearly level. Don't use the animator's walk-cycle bob.

**Hips** (9:55 to 10:40): drive passing steps by twisting the hips through the core, but **don't over-rotate**: the chest keeps facing the target during a cut.

**What this adds for the sim:** (a) a concrete set of five step types, with which foot moves first in each; (b) a heel pivot after each step that re-faces the opponent and re-angles the rear foot to 45°; (c) steps can be aborted or redirected halfway; (d) the crossing step is a natural window for a higher knockdown chance; (e) keep the head nearly level during steps.

## 15. Clip 11: a Japanese swordsman tries the longsword (added Dec 8)

I read the Japanese auto-subtitles (which are rough) and looked at stills every 10 s, plus 2.5 fps around two exchanges. This **isn't sparring**: it's a first-handling session and some slow paired forms. The hakama hide the feet, so **it adds nothing measurable on footwork**. What it does give is a contrast in how blades meet.

**Movement (what little is visible)**
- The guard is upright and relaxed, with a short stance, about **0.25 to 0.3 H** front to back, and the trunk vertical. The cut goes with **one small step forward and a slight hip drop**, at about 0.4 s per exchange (part 1, 2:48 to 2:51). Nothing like the wide HEMA stances in §12. Japanese and European styles really differ here, so the HEMA numbers stay the sim's default for its European weapons.

**Blade contact (from the subtitles)**
- **No katana-style deflecting parry.** He says the longsword can't do the katana's flowing parry. Because the blade is straight with a raised centre ridge, **an angled contact makes the incoming blade slide off on its own**, and contact square-on helps the attacker beat it aside (part 2, 0:36 to 0:44 and 1:18 to 1:36 roughly). He finds "**hit with the flat, then slip in**" works well: slap the opponent's blade with the flat and thrust or cut along it.
- **Beat, then strike** ("弾いて打つ") is the natural use. The sword is heavy and **"the weight really rides on it"**, so a beat carries force. But **if your own blade is beaten aside, the opening is large** because it's slow to bring back.
- **The crossguard gives much more stable blocks than a tsuba**, but it **gets in the way of the wrist** in a high shoulder chamber, and it snags on clothing.
- His view of European blades: straight, double-edged, mostly **for thrusting into armour gaps**, and long and heavy enough that "**one hit is enough**".
- Reach: he keeps remarking how far it reaches (blade about 85 cm or more).

- **Parts 3 and 4** (the last 3.5 min) are talk and demonstration, with no exchanges. The burned-in captions confirm the points above: "receiving and winding parries can't be done, because the crossguard is in the way" (part 3, 0:00 to 0:09); European armour put "defence before mobility", so the sword is built for "one hit and it's over" (0:22 to 0:30); "because there's a ridge down the middle… the angle you meet it at" decides whether it slides off (0:35 to 0:48); and it's "a sword you'd rather not meet head-on" (0:52). Part 4 is the wrap-up and asks HEMA viewers how the crossguard is kept out of the way.

**What this adds for the sim:** (a) for blade-on-blade contact, the **angle** decides it: oblique contact deflects along the blade, square contact transfers the beat (this fits the clash split by weapon momentum in v0.7); (b) a heavier weapon that is beaten aside should take **longer to recover** its line, which opens a window; (c) "beat with the flat, then thrust" is a good AI combo for the sword; (d) don't copy Japanese stances for these weapons.

## 16. Clip 12: armoured axe duel, full contact (added Dec 8)

Stills every 7.8 s for the whole clip, plus 5 fps windows at 64 to 72, 96 to 104, 120 to 128 and 184 to 192 s. The camera is high and far, so distances are ±25%. This is **full-intent contact**, unlike the sparring clips.

**Armoured footwork is plainer than unarmoured HEMA**
- **Stance is upright and short**: about **0.3 to 0.4 H** front to back, feet about shoulder width apart sideways, knees only slightly bent, and the trunk near vertical or leaning 10° forward. This matches clip 2 (§5) and is much shorter than §12's 0.45 to 0.6 H. **So stance length should depend on armour**: heavy harness gives a short, upright stance, and light or no armour gives a long, low one.
- **The approach is a walk.** Closing from range is ordinary walking with heel strikes, **about 0.4 to 0.5 s per step** (67 to 70 s, 187 to 191 s). There's no advance-and-follow fencing step.
- **Circling uses side steps and walking turns** (187 to 192 s): both fighters keep facing each other while stepping sideways about 0.1 to 0.2 H per step, every 0.4 to 0.5 s. There's no stillness: someone's feet are always moving.
- **When striking or receiving a hard blow, the base widens** to about **0.5 to 0.6 H**, often more to the side than front to back (100.6 to 101.0 s). Swings are driven by hip and trunk rotation, with the back foot pivoting.

**Fight rhythm**
- Approach at walking pace (2 to 4 s), a short exchange of 2 to 3 blows in **about 1 s**, then **straight into the clinch** (120 to 128 s: approach 0 to 4.4 s, blows 4.4 to 5.4 s, clinch from 5.8 s). In the clinch the heads are together, the feet are wide and staggered, and they push and twist. This matches §1 and §8.
- **Falls are common**: at least 4 to 5 in under 4 min (around 64 s, 2:12, 2:36, 3:38), coming out of the clinch or a wide stumble. At 64 to 66 s a fighter folds about 90° at the hips with his feet wide and staggers for about 2 s before recovering. That's the "stagger, then catch-step" behaviour of a stability meter that is low but not empty.

**What this adds for the sim:** (a) scale stance length and depth with armour weight, using §12 for light or no armour and this section for full harness; (b) closing from far away should look like a walk (heel-strike gait, about 0.45 s per step), switching to fencing steps (§14) only near measure; (c) widen the base sideways during a committed swing or when bracing for a blow; (d) a stumble can last a couple of seconds with the trunk folded before the fighter recovers or goes down.

## Stills

- `docs/refs/mace_spacing_keys.jpg`: clip 2, t = 29 to 38 s. Top row: out of range and chambering. Bottom row: entry, blow, collapse into the clinch.
- `docs/refs/mace_strike_timing.jpg`: clip 2, t = 28.4 to 30.0 s at 12.5 fps, timestamps burned in. Shows the held shoulder chamber, then a fast delivery.
- `docs/refs/mace_close_and_clinch.jpg`: clip 2, t = 36 to 44 s at 4 fps. The step-in leads straight into a shield-to-shield clinch.
- `docs/refs/mace_clinch_shield.jpg`: clip 2, t = 44 to 52 s. Bent-over shield wrestling before the takedown.
- `docs/refs/clip1_mace_chamber.jpg`: clip 1. Locked-wrist hammer grip and the over-shoulder chamber, with the off-hand measuring range.
- `docs/refs/sword_hammer_measure.jpg`: clip 4, 1:12 to 1:25 at 2.5 fps. A long stretch in measure, then the entry.
- `docs/refs/sword_hammer_lunge_bind.jpg`: clip 4, 1:17.6 to 1:19.2 at 12.5 fps. Lunge, bind, return to guard.
- `docs/refs/sword_hammer_entry.jpg`: clip 4, 1:22.0 to 1:23.6 at 12.5 fps. A running entry into the clinch.
- `docs/refs/sword_hammer_cycle.jpg`: clip 4, 1:36 to 1:56. The clinch, separation, measure, entry and clinch cycle.
- `docs/refs/slowmo_bind_side.jpg`: clip 5, 1:30 to 1:38 (slow motion), side view. A long stance, then blades meet, wind and stay in contact.
- `docs/refs/slowmo_bind_buckler.jpg`: clip 5, 0:24 to 0:32 (slow motion). A deep lunge stance, a bind, and the buckler held forward.
- `docs/refs/sidesword_measure_exchanges.jpg`: clip 6 part 2, 0 to 16 s at 2 fps. Measure distance, bursts of exchange, separation.
- `docs/refs/sidesword_cut_timing.jpg`: clip 6 part 2, 5.4 to 7.0 s at 12.5 fps. Approach steps, a raise during the step, the cut, then the counter.
- `docs/refs/sidesword_grapple_overview.jpg`: clip 6 part 4, overview every 3 s. Close-range grabs of the sword arm.
- `docs/refs/anim_mace_charged_overhead.jpg`: clip 7, 1:09 to 1:11.4 at 6.25 fps. Held raise, an instant slam, trunk fold and follow-through to the ground.
- `docs/refs/anim_hit_reactions.jpg`: clip 7, 2:40 to 2:47 at 2.5 fps. A death collapse, then medium hit reactions (trunk fold, catch-step, recover).
- `docs/refs/longsword_vs_scutum.jpg`: clip 3, t = 31 to 34 s. Longsword waiting distance and point-first attacks on the shield.
- `docs/refs/buckler_stance_keys.jpg`: clip 8, frames at 17.0, 105.6, 44.4 and 104.8 s. A guard stance, a full lunge (straight rear leg), a deep wide stance with knees over toes, and a gather step (feet together).
- `docs/refs/buckler_gather_lunge_feet.jpg`: clip 8, 104.2 to 106.1 s at 10 fps, feet only. Guard, gathering step with a small hop, advance, lunge.
- `docs/refs/buckler_adjust_steps_feet.jpg`: clip 8, 42.6 to 44.5 s at 10 fps, feet only. Small adjusting steps on the balls of the feet, then a step out into a deep wide stance.
- `docs/refs/buckler_guard_hold_feet.jpg`: clip 8, 16.6 to 18.5 s at 10 fps, feet only. A "still" guard with heel lifts and pivots, and a retreat-and-out step by the opponent.
- `docs/refs/buckler_footwork_5fps.jpg`: clip 8, 12 to 20 s at 5 fps. Entries, lunges and returns to guard.
- `docs/refs/animtut_blocking_keys.jpg`: clip 9, 2:00 to 6:50, every 10 s. The line-of-action notes, then the blocked keys with the planted feet marked (red arrows at about 4:50).
- `docs/refs/jp_longsword_vs_bokken.jpg`: clip 11 part 1, 2:40 to 2:52 at 2.5 fps. The first exchanges of longsword vs bokken, with an upright, short stance and a small step with the cut.
- `docs/refs/jp_longsword_overview.jpg`: clip 11 part 2, every 11 s. Paired forms and experiments with the flat.
- `docs/refs/axe_approach_clinch.jpg`: clip 12, 120 to 128 s at 5 fps. A walking approach, a short exchange, then the clinch.
- `docs/refs/axe_exchange_circling.jpg`: clip 12, 184 to 192 s at 5 fps. An exchange, separation, then both circle with side steps.
- `docs/refs/axe_close_range_feet.jpg`: clip 12, 96 to 104 s at 5 fps. Close-range footwork and a widened base during swings.
