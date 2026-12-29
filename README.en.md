# MotaPlan · AI Takes On the 50-Floor Magic Tower

[简体中文](README.md) · English

**When you played Magic Tower as a kid, how much HP did you have left after beating the final boss?** We gave the same AI a few different challenges: finish with as much HP as possible, save more yellow keys, and even keep more slimes alive until the end.

Try these two questions from actual runs. No installation needed. Expand each answer to see how you did.

### Floor 20: Is 687 HP enough to fight the vampire?

![The hero has 687 HP, 72 attack, and 62 defense. The vampire has 444 HP, 199 attack, and 66 defense.](duel.svg)

The hero strikes first. The two sides then take turns, each dealing damage equal to their attack minus the opponent's defense. There's a **cross** in your inventory that doubles your attack against vampires. Do you fight now or head downstairs for a potion?

<details>
<summary><b>See the fight, hit by hit</b></summary>

**The hero wins on the sixth strike with 2 HP left.**

- Each strike deals `72 × 2 − 66 = 78` damage. After five strikes, the vampire has 54 HP left.
- Each counterattack deals `199 − 62 = 137` damage. After five counterattacks, the hero has `687 − 5 × 137 = 2` HP left.
- The hero lands the sixth strike before the vampire can hit back.

Still at 2 HP, the hero picks up three yellow keys, three red gems, and three blue gems before drinking three blue potions to reach **1,202 HP**.

This was the third time the hero had fallen to exactly 2 HP in this run. The first two were on floors 7 and 10.

</details>

### Floor 32: What would you buy to finish with more HP?

You have **296 HP**, 118 attack, 180 defense, and 1,539 gold. The next upgrade costs 920 gold, and you can afford only one. Which do you pick?

| A · HP | B · Attack | C · Defense |
| :---: | :---: | :---: |
| +1,000 | +8 | +16 |

<details>
<summary><b>See where two runs diverged</b></summary>

The HP run bought **16 defense**. The attack run bought **8 attack**.

The first 644 interactions were identical. At interaction 645, the hero stood at the same shop counter and made a different choice for the first time. Both runs used [the same tree](model/policy.json). Only the objective changed.

Here's one way to compare the upgrades: if the extra defense saves 16 HP on each future hit, it saves **1,008 HP** after 63 hits. That beats buying HP outright, provided you survive long enough.

The runs also differed in later decisions, so the final gap can't be attributed to this purchase alone.

| Objective | Final HP | Final attack | Final defense |
| :--- | ---: | ---: | ---: |
| Maximize HP | **23,883** | 404 | 504 |
| Maximize attack | 14,455 | **437** | 488 |

</details>

## What happens when you change the objective?

The hero who dropped to 2 HP three times walked out of the tower with **23,883 HP**. In another run, the hero took just **8,071 steps** and left **28 slimes** alive when the final boss fell.

All six runs ended the first time the hero reached the True Ending alive in Pure Mode with normal damage, with no inputs left over. The first five objectives each have a separate run. The last three scores come from the same run. [Scoring and verification](tools/reproduce.js#L16-L48) · [Final stats and replay checksums for all six runs](tests/verified.json)

| Objective | Original game replay | `--goal` |
| :--- | ---: | :--- |
| HP remaining ↑ | **23,883** | `hp` |
| Attack ↑ | **437** | `atk` |
| Defense ↑ | **587** | `def` |
| Yellow keys remaining ↑ | **17** | `yellow_keys` |
| Gold remaining ↑ | **8,209** | `money` |
| Monsters left alive ↑ | **113** | `monsters` |
| Slimes among those survivors ↑ | **28** | `slimes` |
| Successful moves ↓ | **8,071** | `min_moves` |

These scores show what the agent can reproduce on the same map. They don't establish performance on unfamiliar maps or prove global optimality.

## Try a run yourself

<details>
<summary><b>Generate a route, replay it in the original game, or record an MP4</b></summary>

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

<details>
<summary><b>Revisit the 920-gold purchase and see which options the AI skipped</b></summary>

With Node.js 22+ and a game51 Ver 3.0 environment ready, run these commands from the repository root. If you already have a `health` or `attack` run, skip the corresponding `solve` command.

```bash
export MOTA_GAME=/path/to/game-delivery
export MOTA_OUTPUT="$PWD/runs"
npm run solve -- health --goal hp
npm run solve -- attack --goal atk
npm run explain -- runs/health/RESULT.json 645
npm run explain -- runs/attack/RESULT.json 645
```

Compare `实际资源变化` (actual resource changes) in the two outputs first, then look at `首次分叉` (first split). To inspect the vampire fight, change `645` to `503` in the HP command. Only one candidate was available, so the agent didn't consult the tree. These numbers count interactions, not individual moves. Walking ten tiles to open a door counts as one interaction.

</details>

## How it works

**GPT found the routes. A decision tree climbs the tower.** During development, GPT wrote a solver, refined its algorithms after each trial, and searched for and optimized six winning demonstrations across different objectives. A trainer extracted decision rules from those demonstrations. At play time, the agent makes no calls to GPT and reads no saved plans, saved games, or replays.

All eight objectives share [one model](model/policy.json). The policy decides what to interact with next, and the navigator decides how to get there.

![From objective selection to replay verification in the original game](planner.svg)

The controller chooses one interaction per turn: fighting a monster, opening a door, buying an upgrade, or using a tool. This can involve walking many tiles, changing floors, and navigating menus. The navigator handles movement so the policy doesn't have to reconsider its target at every tile along a corridor.

The [main loop](pipeline/play.js#L10-L37) and [action selector](strategy/decide.js#L19-L41) work roughly as follows:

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

After each interaction, the [main loop](pipeline/play.js#L10-L37) checks survival, the ending, and critical story conditions such as the seal. It records actual resource changes and uses the resulting state for the next decision. The run stops if the hero hasn't reached the True Ending alive after 2,000 interactions.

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
