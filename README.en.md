# MotaPlan

[简体中文](README.md) · English

**One decision tree, eight objectives.** Starting from a fresh game of 50-floor Magic Tower, MotaPlan reaches the True Ending with **23,883 HP** left. Refining the winning route offline raises that to **30,313 HP**.

[Dev diary: The AI I couldn’t write ten years ago](ARTICLE.en.md) · [Core algorithm](#core-algorithm) · [Reproduce the scores](#reproduce-the-refined-scores)

![Policy milestones: 2 HP on floor 11, then a first win with 8,095 HP, then a win with 23,883 HP.](climb.svg)

Spend a key on a door or backtrack for a gem? The [decision tree](model/policy.json) picks the next interaction, the navigator finds a path, and the agent observes the map again after each interaction. **During play it uses no LLM, previous plan, save file or replay.**

## Results for all eight objectives

Both columns were verified in the original game. Each run reached the True Ending alive for the first time in Pure Mode with normal damage and no inputs left over. In each column, the first five scores come from separate runs and the last three from a single run. [Scoring and verification](tools/reproduce.js#L16-L48) · [Scores and replay checksums](tests/verified.json)

| Objective | Default policy | After offline refinement | `--goal` |
| :--- | ---: | ---: | :--- |
| HP remaining ↑ | 23,883 | **30,313** | `hp` |
| Attack ↑ | 437 | **445** | `atk` |
| Defense ↑ | 587 | **607** | `def` |
| Yellow keys remaining ↑ | 17 | **18** | `yellow_keys` |
| Gold remaining ↑ | 8,209 | **9,104** | `money` |
| Monsters left alive ↑ | 113 | **114** | `monsters` |
| Slimes among those survivors ↑ | 28 | **28** | `slimes` |
| Successful moves ↓ | 8,071 | **7,631** | `min_moves` |

**GPT also generated the six winning demonstrations used to train the decision tree.** During development, GPT wrote a solver, refined its algorithms after each trial, and searched for and optimized routes for different objectives. The trainer extracted decision rules from those six plans. During play, the agent neither calls GPT nor reads those plans.

These scores show what the agent can reproduce on the same map. They don't establish performance on unfamiliar maps or prove global optimality.

### Why is a potion worth 600 more HP if you wait?

The original route fights the Dark Knights on floors 42 and 48 before buying defense on floor 46. The [early shopping optimizer](tools/advance-shop.js) clears a path to the shop first and moves the same **+20 defense** purchase ahead of both fights. Damage falls from 330 to 110 and from 240 to 80. Final attack, defense, gold and purchase count stay the same.

Next, the agent gets the teleport item on floor 39 early, picks up the shield on floor 38 and teleports out. That gives it 40 more defense for the battle on floor 40. These two changes take the simulator from 28,151 to 28,531 and then 28,809 HP.

On floor 42, fetching the keys means crossing a trap twice. Each crossing halves current HP, so only 200 of an 800 HP potion would survive both crossings. The previous optimizer saved one 800 HP potion and two 200 HP potions for the return trip, finishing with 29,709 HP. The hero left floor 42 with just 11 HP and couldn't postpone another potion.

### How did taking two hits push the score past 30,000?

When the hero steps onto a damaging tile, the optimizer tries fighting an adjacent wizard scheduled for later, then stepping back. On floor 42, each fight costs 192 HP, but killing both wizards removes two 100 HP hits on the way out. Now surviving the trap is enough to get out alive.

Starting again from the 28,151 HP replay lets the hero save two 800 HP potions and one 200 HP potion for later. The hero enters the trap with 60 HP, drops to 30 and leaves with 15. That's 4 more HP on exit plus 600 more HP saved for later. The original game confirmed **30,313 HP**, a gain of **604 HP** for six extra moves, with unchanged attack, defense and gold.

### How does this work on another route?

The [timing optimizer](tools/timing.js) splits a replay at floor changes and tracks inventory, stats, HP and gold. It uses observed purchases and cleared obstacles to try shopping earlier, then ranks visits by attack and defense gained. If getting equipment takes a tool behind a locked door, the [dependency graph](tools/dependencies.js) traces those resources back to their sources. If the hero already has a spare key, the optimizer also tries leaving the key pickup in place.

It also raises HP on a cloned state to see whether tile damage increases. If so, it tries postponing self-contained healing detours until just before leaving that floor. Each pass considers up to 10 stat-boosting visits and up to 10 healing detours per visit with HP-dependent damage. Only routes that survive the True Ending with more HP on a full simulator replay qualify.

Run `node tools/timing.js input.h5route output.h5route 3` for up to three passes on another winning replay of the same game. Each accepted change refreshes the trace. A pass without improvement stops the search. The default limit is five passes. Verify new output in the original game separately.

### Reproduce the refined scores

The [route optimizer](tools/refine.js) revises purchases, pickup timing, combat order, and travel between floors after the game is won. It leaves the default policy unchanged. The [shop optimizer](tools/shops.js) still works on its own.

With Node.js 22+, Playwright, and Chromium installed, set `MOTA_GAME` to the `game-delivery` directory for game51 Ver 3.0. Use two new directories to generate the six runs, refine them, and check the replay hashes:

```bash
export MOTA_OUTPUT="$PWD/runs"
npm run reproduce -- base
node tools/refine.js runs/base runs/refined
npm run check -- --refined runs/refined
```

The optimizer saves the 28,151 HP route as `hp-before.h5route`. To check the optimization passes from that point and replay the final route in the original game:

```bash
node tests/advance-shop.js runs/refined/hp-before.h5route
npm run verify -- --route runs/refined/hp.h5route --metric hp
```

<details>
<summary>Optional: generate a single route, replay it in the original game and record an MP4</summary>

`route.h5route.json` contains game inputs, not video. The easiest way to make a video is to let the original game play back the route and record the browser window with [OBS Studio](https://obsproject.com/).

**1. Generate a route.** For example, to maximize remaining HP (`hp`), run the following from the repository root. You'll need Node.js 22+ and your own game51 Ver 3.0 environment.

```bash
export MOTA_GAME=/path/to/game-delivery
export MOTA_OUTPUT="$PWD/runs"
npm run solve -- health --goal hp
cp runs/health/route.h5route.json health.h5route
```

Already have a route? Run only the last command, replacing the source path with your file. The original game's file picker only shows `.h5route` files, so make a copy without the `.json` suffix. For each new run, choose a fresh run ID and replace `health` in the path accordingly.

**2. Record the replay.** Open the same version of Magic Tower in your browser and stay on the title screen. In OBS, add **Window Capture**, select the browser, and crop out the address bar. Click **Start Recording** in OBS, then **录像回放** (Replay) in the game and select `health.h5route`. Start at 1× and use the replay panel's arrows to adjust the speed. Wait a few seconds after finishing the game before stopping the recording.

**3. Export an MP4.** If OBS saves an `.mkv` file, choose **File → Remux Recordings**, select your recording, and convert it to `.mp4`. Remuxing doesn't re-encode the video, so there's no loss of image quality.

</details>

## Core algorithm

![From objective selection to replay verification in the original game](planner.svg)

The controller chooses one interaction per turn: fighting a monster, opening a door, buying an upgrade, or using a tool. This can involve walking many tiles, changing floors, and navigating menus. The navigator handles movement so the policy doesn't have to reconsider its target at every tile along a corridor.

Optional: after setting `MOTA_GAME`, use a fresh run ID to trace spatial changes. Each `space` entry in `DECISIONS.json` lists map and foreground edits (`tiles`) separately from gains and losses in safe reachability (`opened`, `closed`). Reachability is relative to the hero's position, not a permanent property of the map. Tracing is off by default and does not affect action selection.

```bash
MOTA_OUTPUT="$PWD/runs" MOTA_TRACE_SPACE=1 npm run solve -- spatial --goal hp
npm run explain -- runs/spatial/DECISIONS.json 1
```

`space.targets.added` and `removed` record targets entering and leaving the candidate set. Different shop options or approaches to the same target count once. In the opening, picking up a yellow key makes the yellow door a candidate. Opening it adds 25 safe tiles but only one new target: a green slime. These candidates have not passed through the decision tree and are not guaranteed to be executable.

**Would the target still be available if we skipped a step?** Run `node tools/causes.js runs/spatial/DECISIONS.json 32` to analyze the first 32 decisions. Older logs without spatial tracing also work. The tool replays from a fresh game and prints a JSON graph with one-based steps. For each selected target it tests only the latest action in the preceding 16 steps that introduced the target.

After skipping that action and replaying the intervening decisions in order, `missing-candidate` means the target disappeared and `still-candidate` means it remains a candidate. If an intermediate step fails first, the edge is `inconclusive` with a `blockedAt` step. This tests a fixed sequence, not necessity across all routes or the feasibility of a particular menu choice or tool placement.

The [main loop](pipeline/play.js#L11-L40) and [action selector](strategy/decide.js#L19-L41) work roughly as follows:

```text
select(context, candidates):
    if there is exactly one candidate, return it
    for each candidate in order of increasing estimated cost:
        combine the context and candidate features
        if the tree accepts the candidate, return it
    report failure

from a new game until the game ends:
    find all safely reachable tiles
    if a free pickup is available:
        action = pick up that item
    otherwise:
        context = describe the state, objective, and previous interaction
        action = select(context, interactions along the reachable frontier)
        if the action requires a position:
            action = select(context, valid positions tested on game copies)
    navigate to the target, act, validate the result, and update the state
```

**Reachability determines which actions are possible. Ranking determines which ones the agent checks first. The tree decides whether to act.** These three decisions don't share a single score.

### 1. Find the reachable area

The game's `frontier.js` runs a breadth-first search from the hero's position. It explores safe tiles in the four cardinal directions. When the hero can use stairs or fly to another floor, the search continues from the landing tile. It doesn't treat a fight, a locked door, or a damaging tile as an open corridor.

The [game adapter](strategy/game.js#L43-L64) produces two data structures:

| Structure | Contents | Purpose |
| --- | --- | --- |
| `reachable` | A Boolean grid per floor | Check whether the hero can safely reach a position |
| `frontier` | Objects the hero can interact with, adjacent positions, and approach directions | Generate possible interactions |

For example, the empty tile in front of a locked door is reachable. The door itself is on the frontier. A gem behind it isn't a candidate unless another path leads there. After the hero opens the door, the [executor invalidates the cache](strategy/game.js#L93-L103). The next search can then discover the gem. Battles, scripted events, and items can change the frontier in the same way.

### 2. Turn objects into candidate actions

The [candidate generator](strategy/candidates.js#L9-L63) can produce zero, one, or several actions for a single object:

- **Enemies and doors:** Reject fights that would cost at least the hero's current HP and doors for which the hero lacks a key.
- **Shops and traders:** Check the price against the hero's gold and purchase history. Consider HP, attack, and defense separately. For repeatable key sales, consider different quantities up to the available inventory.
- **Directional interactions:** If the outcome depends on the approach direction, generate an action for each reachable approach.
- **Hazards:** Ordinary navigation avoids damaging tiles. Deliberately stepping onto one is a separate candidate if the hero can survive it.

These checks rule out immediately infeasible actions. They don't guarantee that a winning continuation exists.

The [free pickup rule](strategy/pickup.js#L5-L28) tries a pickup on a copy of the game. It must cost no resources, leave story flags unchanged, and allow a safe return. The agent takes one such item and recomputes reachability. Before the ambush that resets HP, attack, and defense, only keys qualify. Automatic pickups stop after the floor 10 boss. “Free” refers to resources, not walking distance.

### 3. Rank candidates, then classify them

Computing a full route and simulating future battles for every candidate would be expensive. Instead, a [heuristic](strategy/features.js#L41-L60) orders candidates by estimated distance, floor changes, and interaction type.

On the current floor, distance is measured from the hero. On another floor, it's measured from the entry stairs. The estimate uses Manhattan distance, ignoring detours around walls. Floor changes and hazards add penalties. Tools without a selected position have a fixed cost. Ties preserve generation order.

**Ranking first doesn't guarantee selection.** The closest fight might cost HP needed for the next boss. The tree uses additional information to decide whether to skip it.

Each classification combines two groups of features:

| Features | Computed | Examples |
| --- | --- | --- |
| [State](strategy/features.js#L3-L39) | Once per interaction | Objective, attack, defense, HP and gold ranges, keys, tools, previous interaction, reachable area, accessible resources |
| [Action](strategy/features.js#L62-L105) | When the candidate is considered | Action type, target, expected HP loss, terrain damage, distance to stairs, and nearby doors, enemies, items, and empty tiles |

The objective and action are separate inputs. `goal.atk` means the run aims to maximize attack. `type.atk` means the current candidate is an attack upgrade. A run focused on HP can still buy attack, and an attack run can still buy defense.

At each [tree node](strategy/decide.js#L7-L17), the agent compares one feature with a threshold and follows the corresponding branch until it reaches a leaf:

- `skip`: Move on to the next candidate.
- `accept`: Choose this candidate and stop evaluating alternatives.

If two candidates would both pass, the earlier one wins. The tree doesn't predict the final score. A sole candidate bypasses the tree. If no candidates exist or the tree rejects them all, the agent reports failure rather than backtracking.

### 4. Learn one tree for multiple objectives

The offline trainer replayed each demonstration in the simulator, generating and ranking candidates just as the agent does at runtime. It labeled the demonstrated action `accept` and every earlier candidate `skip`. Later candidates received no label because the agent stops at the first acceptance.

This turns action selection into binary classification. The trainer used CART, choosing feature thresholds that gave the largest reduction in weighted Gini impurity and recursively splitting each subset. Training examples from different objectives shared the same tree. Including the objective as a feature let the tree branch on it when necessary.

The deployed [model](model/policy.json) merges identical subtrees and stores 1,171 decision nodes. Across the six runs, the median path for an accepted action was 13 comparisons in each run. A single interaction may also involve checking several rejected candidates.

The tree doesn't directly receive the action index, absolute coordinates, or floor number. The navigator still uses coordinates, and local terrain, relative distances, and inventory can identify familiar situations. This is why performance on the training map doesn't establish generalization.

### 5. Choose a tool, then choose where to use it

Using a pickaxe involves two questions: should the hero use it now, and where should the hero stand? Pairing every tool with every reachable tile upfront would make the candidate set grow with both inventory and explored area.

Instead, the [selector runs in two stages](strategy/decide.js#L25-L41). First, using the tool competes with actions such as fighting or opening a door. Only if the tool wins does the agent [test reachable positions](strategy/candidates.js#L65-L79) on copies of the game. The same tree then selects among positions the engine accepts.

The hero must still navigate to the chosen tile and use the tool. If no position works, the agent reports failure.

### 6. Reassess the situation after each action

The [executor](strategy/game.js#L93-L109) translates an interaction into game inputs. For a door, enemy, or trader, it walks to the chosen adjacent tile, approaches from the specified direction, and supplies any menu choices. The game's pathfinder handles ordinary movement and avoids damaging tiles.

After each interaction, the [main loop](pipeline/play.js#L11-L40) checks survival, the ending, and critical story conditions such as the seal. It records actual resource changes and uses the resulting state for the next decision. The run stops if the hero hasn't reached the True Ending alive after 2,000 interactions.

### 7. Shorten the route without changing the interactions

`monsters`, `slimes`, and `min_moves` share the `conservation` objective. Once the plan is complete, the [navigation optimizer](strategy/navigation.js#L4-L36) keeps the interaction order fixed and tries alternative approaches.

Normally, the hero walks to an adjacent tile and takes one final step toward the target. For eligible fights and pickups on the same floor without a scripted event, the optimizer also looks for a direct path to the target. If it's shorter, the last step defines a new approach position and direction.

Each shortcut must pass two checks:

1. **Local equivalence.** Execute both approaches on copies of the same state and compare [state fingerprints](strategy/game.js#L5-L18), including position, stats, inventory, maps, events, and traders. Intermediate facing directions may differ.
2. **Final equivalence.** Execute the revised plan from the start. The final state must match exactly, including facing direction. Otherwise, keep the original plan.

This reduced the route from **8,309 to 8,071 moves**, leaving 113 monsters alive, including 28 slimes. The optimization is local and doesn't guarantee a globally shortest route.

### 8. Verify the result in the original game

After the simulator reaches the True Ending, the agent exports moves, floor transitions, menu selections, and item uses. Playwright launches the original browser game and replays the inputs from a fresh start. The [final checks](tools/replay.js#L118-L124) require the correct mode and ending, a living hero, and no unused inputs.

For resource objectives, the verifier [compares stats and inventory](tools/reproduce.js#L26-L43) between the simulator and the original game. For the movement objective, it compares the game's step counter with movement callbacks and checks the [list of surviving monsters](tools/replay.js#L49-L63) before and after scoring. This distinguishes high-level interactions, recorded inputs, and tiles actually walked.
