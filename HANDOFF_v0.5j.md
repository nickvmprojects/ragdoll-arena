# Ragdoll Arena — Handoff v0.5j: more trading, falls hurt less than blows (Dec 7)

Read HANDOFF_v0.5i.md first (same branch `claude/project-thread-hww1od`, PR 10). Live build "Ragdoll Arena v0.5j"
(VERSION file; release checklist in HANDOFF_v0.5i.md). About 0.4 h.

## Asks (Nick, Dec 7, 2:11 PM)
- "Fighters are still hesitating too much before striking, fights should be much shorter and filled with
  trading blows, not just staredowns." (This partly reverses v0.5g's calmer pace; deliberate *delivery* stays.)
- "Check seed 1001 ... it's more likely that the fighters will get hurt from falling or tangling with each
  other than due to actually striking each other."

## What we found
- Standing time (both up, 32 duels): 31% walking up with a blow planned, 27% holding the loaded guard out of
  range, 15% mace waiting for an opening, 13% pause after a blow, 8% striking.
- Seed 1001 (40 s): a 15 s gap with no attack; strike wounds 3–30 J; fall impacts 80–330 J, incl. an upper
  arm fractured by thrashing on the floor. Over 32 duels: median weapon-wound energy ~13 J, fall ~85 J.

## What changed
- `FallDmg.vCap` 6 m/s (speed counted for a ground impact; faster is thrashing), `FallDmg.massK` 1.5 (was the
  generic 2.5 × part mass). Fall wounds are now bruises and dents; every real wound (tear, cut, fracture) in
  32 duels came from a blow (87 vs 0).
- Brain: `cooldownScale` 2 → 0.8, `exitP` 0.6 → 0.3, `openWait` 4 → 1.5 s, `entryMax` 0.18 → 0.22 hs,
  `waitMargin` 0.2 → −0.35 m (wait just inside reach). Controller `tune.closeWalk` on (walking steps when
  closing with a plan, outside travelDist).
- Tried, no gain: arm set-point rate 2000 deg/s in the strike (weapon-wound energy unchanged).

## Numbers (32 duels × 40 s, seeds 1–32 / 33–64)
| | v0.5i | v0.5j |
|---|---|---|
| attacks | 138 / 138 (v0.5h) | 196 / 191 |
| blows that land | 81 / 82 | 112 / 112 |
| time between a fighter's attacks (median) | ~4.2 s | 4.0 / 4.8 s |
| first real (tearing) weapon wound, median per duel | ~19 s | ~15 s |
| share of standing time in measure | 75% | 75% |
| falls | 39 | 44 / 41 |
| getup_pbench 16 | 20/32 | 22/32 |

## The real bottleneck: closing distance (next thread)
About 70% of standing time is a fighter stepping toward the foe with a blow chosen. Deliberate footwork closes
~0.05 m/s (v0.5f issue 1): each step waits 0.5–0.8 s for the weight shift (`unweight` gate in
controller.js ~line 350), steps are ≤ 0.24 hs, and the foe gives ground. Cutting pauses and waits can't fix
that. Next: a fast gathering step pair (passing step / step-and-follow at ~0.3 s per step, footage §8: 3–4
steps of 0.2 s to cover 1 H) used only when closing with a plan, with a fall check on two seed blocks. The
v0.5f attempts (faster gates, longer steps) raised catch steps; a dedicated closing gait (momentum walking with
the stance kept) is the untried route.
