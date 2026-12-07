# Ragdoll Arena — Handoff v0.5k: closing in faster, blows do the damage (Dec 7)

Read HANDOFF_v0.5j.md first (base: branch `claude/project-thread-hww1od`, PR 10). This build: branch
`claude/project-thread-41u16v`. Live build "Ragdoll Arena v0.5k" (release checklist in HANDOFF_v0.5i.md). About 1 h.

## Asks (Nick, Dec 7, 1:11 PM PT)
- "Fighters are still hesitating too much before striking, fights should be much shorter and filled with
  trading blows, not just staredowns."
- "Check seed 1001 ... it's more likely that the fighters will get hurt from falling or tangling with each
  other than due to actually striking each other."

## What we found
- **v0.5j shipped without most of its pace change.** In `src/combat.js` the v0.5j `Object.assign` sat *above*
  the older v0.5g line, which reset `cooldownScale` 2, `exitP` 0.6, `entryMax` 0.18. v0.5j's A/B numbers came
  from probes with `BRAIN=` overrides, so they looked right. Fixed: newest line last.
- **Approach goal outside the launch window.** Closing with a blow planned aimed for striking distance +
  0.6 × lunge = 0.21 hs, but an entry launches only within 0.18 hs: a fighter could stop just short and wait.
- **The walk-in braked itself.** Walking steps (goal > 0.5 m) moved at 0.14 m/s against a 0.6 m/s target: on
  one foot the balance controller damps COM velocity toward *zero* (`singleKd` 8), so every step stopped the body.
- **Falls dragged on as catch-step chains.** A catch step that landed balanced kept stepping because the
  fighter still wanted to walk in; 3-4 s of catch steps, then a fall.
- **Falls hurt many times each.** ~1.8 ground wounds per fall (every limb that touched down while thrashing),
  about as much total energy as all weapon blows.

## What changed (all defaults now)
- `combat.js`: v0.5j line moved below v0.5g; `approachWin` 0.1 hs (closing goal inside the entry window),
  `closeTol` 0.03 m.
- `controller.js` / `balance.js`: `closeVRef` 1 (walking in, the stance foot's balance damps toward the wanted
  speed: `goal.v` in `balanceStep`), `catchStop` 0.5 m/s (a balanced catch step ends the step chain).
- `sim.js` `FallDmg`: `massK` 1.5 → 1.0, `perCool` 2 s (one hurt per fall per fighter, the first that does harm).
- Wound events now carry `source` ('weapon' | 'body' | 'ground').
- New tools: `tools/pace_probe.mjs` + `tools/par_pace.sh` (fight end, first real blow wound, attacks/landed per
  min, wound sources, standing-time split, closing speed).

## Numbers (32 duels × 40 s per block)
| | v0.5j as shipped (1–32 / 33–64) | v0.5k |
|---|---|---|
| attacks per fighter-minute | 5.1 / 5.0 | 7.2 (1–32); 7.0 / 6.8 on 33–64 / 65–96 before the fall change |
| first real (tearing) blow wound, median | 17 s / 22 s | 9.7 s (1–32); 12.8 / 11.5 s |
| walking-in speed | 0.14 m/s | 0.34 m/s |
| blows landing on the body (strike probe) | 112 | 159 |
| wound energy from blows : falls : body contact | 48 : 38 : 14 % (1–32) | 73 : 21 : 6 % |
| ground wounds per fall | ~1.3–1.8 | ~0.9 |
| falls | 44 / 41 | 44 (1–32); 58 / 51 pre-fall-change (spread ±8) |
| get-up bench (getup_pbench 16) | 22/32 | 25/32 |
| stance stagger sword / mace (par_stance) | 0.27 / 0.26 | 0.27 / 0.26 |

## Tried and left off (flags in `Controller.defaults` comments / code)
- `quickAdv`: a fencer's advance (front foot out, rear follows, no weight-shift wait). Closing speed 0.07 →
  0.11 m/s but falls 39 → 62-82 in every variant (load gate, speed gate, shorter steps, landing grace, shape
  gate). The first trace showed it starting from a flipped stance; gating on the stance didn't fix the falls.
- `closeShift` / `closeRear` (land the lead foot no further ahead than the capture point), `closeKd`,
  `closeTravel` 0.25 (walk all the way in): no clear gain or more falls.

## What's still weak (next)
- **Down time is ~40% of all duel time.** Falls are mostly long catch-step cascades (often after a blow's
  recover phase), and only ~25-30% of falls end in a get-up during a duel. This is now the biggest thing
  between Nick and "fights full of trading blows".
- Only 2-5 of 32 duels end within 40 s: blows land at ~25 J median against 60-130 J real (v0.3a finding);
  fight length is bound by blow energy as much as by pace.
- The last ~0.5 m is still deliberate footwork (unweight waits ~35% of closing time).
