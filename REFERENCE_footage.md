# Reference footage study (Dec 7 2026)

Nick supplied three clips. I only looked at stills pulled with ffmpeg, at 0.5 to 12.5 fps, and couldn't hear any narration.
The measurements are hand estimates taken in pixels and converted to multiples of fighter stature **H** (about 1.75 m; in the sim, `hs = 1` is about 1.7 m to the top of the head).
Assume ±15% error: the camera angle is oblique, and the footage is wide-angle.

| # | Clip | Content | Usefulness |
|---|------|---------|-----------|
| 1 | `lv_0_20261206231540.mp4` (42 s) | One man explains an arming sword, then a flanged mace against a heavy bag. Waist-up shot, no feet visible. | Grip and chamber only |
| 2 | "The flanged mace, realistic non-choreographed..." (89 s, 720p) | Two men in full plate, mace + heater shield vs mace + small round shield. Side view with feet visible. Fight goes standing exchange, then clinch, takedown and ground fight. | **Best: spacing, timing, clinch** |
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

**In about 5 minutes of footage I saw no fighter lose balance from weapon-on-weapon or weapon-on-shield contact.** Every fall came from **body contact**: shield-to-shield pushing, wrestling in the clinch, kicks to the shield in clip 3, and trips during takedowns.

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

## Stills

- `docs/refs/mace_spacing_keys.jpg`: clip 2, t = 29 to 38 s. Top row: out of range and chambering. Bottom row: entry, blow, collapse into the clinch.
- `docs/refs/mace_strike_timing.jpg`: clip 2, t = 28.4 to 30.0 s at 12.5 fps, timestamps burned in. Shows the held shoulder chamber, then a fast delivery.
- `docs/refs/mace_close_and_clinch.jpg`: clip 2, t = 36 to 44 s at 4 fps. The step-in leads straight into a shield-to-shield clinch.
- `docs/refs/mace_clinch_shield.jpg`: clip 2, t = 44 to 52 s. Bent-over shield wrestling before the takedown.
- `docs/refs/clip1_mace_chamber.jpg`: clip 1. Locked-wrist hammer grip and the over-shoulder chamber, with the off-hand measuring range.
- `docs/refs/longsword_vs_scutum.jpg`: clip 3, t = 31 to 34 s. Longsword waiting distance and point-first attacks on the shield.
