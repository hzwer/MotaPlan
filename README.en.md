# MotaPlan

[简体中文](README.md) · English · [Development diary](ARTICLE.en.md) · [Original post on Zhihu](https://zhuanlan.zhihu.com/p/2121204369081357900)

**One decision tree, eight objectives.** Starting from a fresh game of 50-floor Magic Tower, MotaPlan reaches the True Ending with **23,883 HP** left. Refining the winning route offline raises that to **30,313 HP**.

**[Apeiria: all 1,000 floors cleared](docs/experiments.md).** A fresh replay consumed all 349,031 inputs and returned `win: Apeiria` with **2,727,585,580,947,612 HP**. [Reproduce and export the route](docs/bench.md#跨区域分配) (Chinese).

[10-tower planning](#10-tower-planning) · [Algorithm and reproduction](docs/classic.en.md) · [Ten-tower guide](docs/bench.md) · [Experiments](docs/experiments.md) · [Project structure](docs/maintenance.md)

![Policy milestones: 2 HP on floor 11, then a first win with 8,095 HP, then a win with 23,883 HP.](climb.svg)

## Results for the 50-floor game

The [decision tree](model/policy.json) chooses an interaction, the navigator finds a path, and the agent observes the result. The default policy uses no LLM, previous plan, save file or replay during play.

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

Both columns were verified in the original game: Pure Mode, normal damage, first living True Ending and no unused inputs. Each column uses six games; the final three rows share one game. These are results on one map, not proofs of optimality. [Scoring](tools/reproduce.js#L16-L48) · [Replay checksums](tests/verified.json)

## 10-tower planning

**Two games have verified clears**: [50-floor True Ending](results/51-30313.h5route) and [Apeiria, all 1,000 floors](results/Apeiria-portfolio.h5route). Both used game-specific optimizations, not the shared planner alone. Download the `.h5route` file and load it in the matching game's replay menu.

The shared planner works backward from exits to identify gates and fights, then weighs detours for gear, healing and keys. If the next floor needs a key, it can revisit the decision before the stairs. The games share planning logic, not coordinates or saves.

The first joint run resumed verified routes for **4 rounds of 45 seconds per game**. Coverage rose from **49 to 51 maps**, both gains in the 50-floor game. The table shows only shared-planner routes. “Last new map” follows first visits; a route may backtrack before it ends.

| Game ID | Maps before → after | Last new map | Replay end | End HP |
| :--- | ---: | :--- | :--- | ---: |
| 51 | **6 → 8** | MT8 | MT8 | 16 |
| 24 | 8 → 8 | MT7 | MT5 | 2,085 |
| Apeiria | 10 → 10 | MT9 | MT5 | 2,105,600 |
| xinxin | 9 → 9 | main8 | main7 | 930 |
| intermediate | 1 → 1 | MT0 | MT0 | 227 |
| EasyTower | 4 → 4 | MT3 | MT1 | 796 |
| leitai | 3 → 3 | fux11 | fux11 | 641 |
| konglangxianfeng | 2 → 2 | MT1 | MT1 | 120 |
| OneStepToHell | 2 → 2 | P2 | P2 | 114,514 |
| sjwjxly | 4 → 4 | MT3 | MT3 | 1,000 |

All ten games are development targets, not a held-out test set. [Four rounds and verification scope](docs/experiments.md#10-塔联合实验) · [Run guide](docs/bench.md) · [Original survey](docs/catalog.md) (Chinese).

## Quick start

Use Node.js 22 or newer from the repository root. The offline checks require neither game files nor a browser.

```bash
npm test
```

To solve the 50-floor game, supply the `game-delivery` directory for game51 Ver 3.0. Choose a new run ID each time.

```bash
export MOTA_GAME=/path/to/game-delivery
export MOTA_OUTPUT="$PWD/runs"
npm run solve -- example --goal hp
npm run explain -- runs/example/DECISIONS.json 1
```

The default replay is `runs/example/route.h5route.json`.

### Reproduce the refined scores

Reproducing **30,313 HP** also requires Playwright and Chromium. Follow the [offline refinement steps](docs/classic.en.md#reproduce-the-refined-scores).

## Core algorithm

Reachability determines which interactions are available. A heuristic orders them, and the tree picks the first action it accepts. See [candidate generation, selection and verification](docs/classic.en.md#core-algorithm).
