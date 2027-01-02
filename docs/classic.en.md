# The 50-floor solver: from policy to verified replay

[Scores](../README.en.md) · [简体中文](classic.md) · [Reproduce the refined scores](#reproduce-the-refined-scores) · [Core algorithm](#core-algorithm)

## Where the extra HP comes from

GPT wrote the solver and explored routes to produce six winning demonstrations. The deployed tree learned local decisions from those plans. It does not read them during play. Offline refinement is a separate step that takes a completed replay as input.

The [early shopping optimizer](../tools/advance-shop.js) clears the path to the floor 46 shop and moves the same **+20 defense** purchase ahead of the Dark Knights on floors 42 and 48. Damage falls from 330 to 110 and from 240 to 80. Attack, defense, gold and purchase count at the end stay the same. The next change takes the teleport item on floor 39 early and uses it to leave floor 38 with the shield. This adds 40 defense for floor 40. The simulator goes from 28,151 to 28,531 to 28,809 HP.

Two trap crossings on floor 42 each halve current HP. Drinking an 800 HP potion before both crossings leaves only 200 HP of its benefit. The previous optimizer saved one 800 HP and two 200 HP potions until after the trap, leaving the floor with 11 HP and finishing with 29,709.

Fighting two adjacent wizards earlier costs 192 HP each, but removes two 100 HP hits on the way back. That allows a different mix of delayed potions: two 800 HP and one 200 HP. The hero enters the trap with 60 HP, drops to 30 and leaves with 15. The extra 4 HP on exit plus 600 more HP saved for later yields **30,313 HP**, six extra moves and unchanged final attack, defense and gold.

The [timing optimizer](../tools/timing.js) splits a replay at floor changes and tracks inventory, stats, HP and gold. A [dependency graph](../tools/dependencies.js) traces resources such as the key needed to get a tool. It also tries using spare inventory instead of moving an earlier pickup. Raising HP on a cloned state identifies tiles whose damage scales with health.

Each pass considers up to ten stat-boosting visits and ten healing detours per visit with HP-dependent damage. An improvement must survive a full simulator replay with more HP at the True Ending. `node tools/timing.js input.h5route output.h5route 3` tries up to three passes instead of the default five. A pass with no improvement stops the search. Verify new output in the original game separately.

## Reproduce the refined scores

Run from the repository root with Node.js 22+, Playwright, Chromium and a local game51 Ver 3.0 `game-delivery` directory. Use fresh output directories. The [route optimizer](../tools/refine.js) adjusts shopping, healing, combat and travel. The [shop optimizer](../tools/shops.js) can also run independently.

```bash
export MOTA_GAME=/path/to/game-delivery
export MOTA_OUTPUT="$PWD/runs"
npm run reproduce -- base
node tools/refine.js runs/base runs/refined
npm run check -- --refined runs/refined
node tests/advance-shop.js runs/refined/hp-before.h5route
npm run verify -- --route runs/refined/hp.h5route --metric hp
```

`hp-before.h5route` is the 28,151 HP starting point. The checksum check compares files, not live browser execution. The last command runs the original game. Set `MOTA_CHROMIUM` if using a custom browser executable.

For a single default run, use `npm run solve -- health --goal hp`. To record a video, copy the inputs with `cp runs/health/route.h5route.json health.h5route`. Open the matching game, choose replay on the title screen and capture the window with [OBS Studio](https://obsproject.com/). Start at 1× speed. If you recorded MKV, use OBS's remux command to export MP4.

## Core algorithm

![From objective selection to replay verification](../planner.svg)

The [main loop](../pipeline/play.js#L11-L40) plans one interaction at a time. A single interaction may involve many moves, a floor change and menu inputs. Reachability determines the options, ordering determines which to inspect first, and the [selector](../strategy/decide.js#L19-L41) decides which to execute.

1. **Reachability.** The [adapter](../strategy/game.js#L43-L64) tracks safe standing positions and a frontier of interactions. A gem behind a locked door is not a candidate until a path opens. Applying an action [invalidates cached access](../strategy/game.js#L93-L103).
2. **Candidates.** The [generator](../strategy/candidates.js#L9-L63) rejects lethal fights and doors without keys, expands shop choices and direction-sensitive approaches, and treats hazards separately. The [free pickup rule](../strategy/pickup.js#L5-L28) tests a copy for resource losses, changed story flags and a safe return. Before the ambush only keys qualify; automatic pickups stop after the floor 10 boss.
3. **Classification.** A [heuristic](../strategy/features.js#L41-L60) orders candidates by estimated distance, travel and interaction type. Combine [shared state](../strategy/features.js#L3-L39) with [action features](../strategy/features.js#L62-L108) and [evaluate the tree](../strategy/decide.js#L7-L17). The first accepted action wins. A single option is forced. If no candidate qualifies, the classic solver stops rather than backtracking.
4. **Training.** For each demonstration step, label the chosen candidate `accept`, earlier candidates `skip` and leave later candidates unlabeled. A CART tree splits by weighted Gini reduction, with the objective as an input. Sharing identical subtrees leaves [1,171 decision nodes](../model/policy.json). The median accepted path took 13 comparisons in each of six runs. The tree has no absolute coordinates, floor numbers or action indices, but local features can still identify familiar situations.
5. **Tools.** The [two-stage selector](../strategy/decide.js#L25-L41) chooses whether to use a tool before [testing positions](../strategy/candidates.js#L65-L79) on game copies. This avoids evaluating every tool at every tile on every turn.
6. **Execution.** The [executor](../strategy/game.js#L93-L109) navigates to the approach, triggers the interaction and supplies choices. The controller records actual effects and checks survival, story conditions and the ending. It stops after 2,000 interactions.
7. **Navigation.** `monsters`, `slimes` and `min_moves` share the `conservation` objective. The [shortener](../strategy/navigation.js#L4-L36) tests alternate approaches without changing interaction order. Intermediate [state fingerprints](../strategy/game.js#L5-L18) may differ in facing; the final replay must match including facing. This reduced 8,309 moves to 8,071 with 113 monsters and 28 slimes alive.
8. **Verification.** Playwright replays the inputs from a new game. The [terminal checks](../tools/replay.js#L119-L124) require the intended mode, ending, survival and zero remaining inputs. The verifier [compares resources](../tools/reproduce.js#L26-L43) and checks the [monster census](../tools/replay.js#L50-L64) before and after ranking. `node tests/native-steps.js runs/refined/hp.h5route` compares action-level observations for the HP replay.

## Inspect a decision

```bash
MOTA_OUTPUT="$PWD/runs" MOTA_TRACE_SPACE=1 npm run solve -- spatial --goal hp
npm run explain -- runs/spatial/DECISIONS.json 1
node tools/causes.js runs/spatial/DECISIONS.json 32
```

Tracing is optional and does not change the policy. `space` distinguishes tile edits, changes in safe reachability and changes in targets. The first yellow key makes the door a candidate; opening it adds 25 safe tiles but only one new target. The last command checks the first 32 decisions, using the latest action within the preceding 16 steps that introduced the target. It also accepts logs without tracing. `missing-candidate` and `still-candidate` describe this particular reordered route, not all possible plans. `inconclusive` means an intermediate action failed at `blockedAt`.
