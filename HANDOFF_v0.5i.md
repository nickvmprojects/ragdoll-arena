# Ragdoll Arena — Handoff v0.5i: striking a downed fighter (Dec 7)

Read HANDOFF_v0.5h.md first (same branch `claude/project-thread-hww1od`, PR 10). Live build republished
(label "v0.5i"). About 0.5 h.

## Ask (Nick, Dec 7)
"Getting up should be hard if they are damaged. And the standing opponent should be able to seize the
opportunity to strike at the downed fighter." / "It looks like Domas has a really hard time attacking downed
opponents." (So v0.5h's harder get-ups stay.)

## What was wrong (measured with /tmp/w/down.mjs-style probes; numbers below are 32 duels × 40 s)
- In ~5 minutes of total down time only 26 blows were aimed at the downed fighter and 4 landed. The standing
  fighter spent ~85% of it holding a planned blow that never fired: every sample was "too far".
- The waiting spot beside the hips (`downGap` 0.85 hs ≈ 1.5 m from his pelvis) was out of reach of every
  blow: shoulder-to-target 1.5–1.9 m against a 0.83–1.13 m window.
- Careful fighting footwork closed ~1 m in 20 s while he rolled about.
- The blows that did go passed ~0.5 m above the body: the reach assumed the shoulder drops 0.35 hs when
  bending over; it drops far less.

## What changed (Brain defaults at the end of `src/combat.js`)
- `downAim` 0.9: with a blow chosen, stand beside the part it's aimed at, 0.9 × the blow's horizontal reach
  away, weapon shoulder toward him.
- `downWalk`: walk to that spot with walking steps (controller `dynTravel` honours `ctrl.downWalk`).
- `downHi` 0.2 hs launch window beyond striking distance; `downCool` 0.4 × the pause between blows.
- `downDrop` 0.35 → 0.15 hs (honest shoulder drop), `downBend` 0.45 → 0.8 (bend lower into the blow).
- Built, off: `downEntry` (entry step toward the downed foe), `downWalkClear` (walk only clear of his body).

## Numbers (seeds 1–32 unless noted)
| | v0.5h | v0.5i |
|---|---|---|
| blows at a downed fighter | 26 | 55 |
| of which landed | 4 | 24 |
| wounds dealt to a downed fighter | ~7 | 24 |
| mace blows (non-beat, not clinch), seeds 1–32 / 33–64 | 29 / 28 | 61 / 54 |
| falls (same probe, 32 duels) | 35 | 39 (noise ±6) |
| get-ups in duels | 9 | 7 |
| getup_pbench 16 | 20/32 | 20/32 |

## Known issues / next
1. Blows at a downed man still pass ~0.45 m from the aimed part at the median: a real downward blow needs a
   knee drop or a stab down with the point; the swing keys are built for a standing target.
2. Falls near a downed opponent (walking beside the body) are ~1 in 3 of falls; the "walk only when clear" rule
   didn't help.

## Release checklist (every published build; Nick, Dec 7: the live build still said "v0.3a")
1. Bump `VERSION` (e.g. `v0.5j`). `node tools/build.mjs` puts it in the page title and at the right of the
   control bar.
2. `node tools/live_check.mjs` (no errors).
3. Republish the artifact with `title` "Ragdoll Arena <version>" and label `<version>` (the artifact title
   does not follow the page's `<title>` on its own).
4. Update the handoff + lessons docs and the PR.
