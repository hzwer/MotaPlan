# MotaPlan

[简体中文](README.md) · English · [Development diary](ARTICLE.en.md) · [Original post on Zhihu](https://zhuanlan.zhihu.com/p/2121204369081357900)

MotaPlan explores how one planner can play different Magic Tower games. Game-specific strategies have cleared two of the ten development games, both verified by replaying from a fresh start in the original game.

![Game-specific clears: 30,313 HP after offline refinement on 50 floors and 2,727,585,580,947,612 HP on Apeiria's 1,000 floors.](ten-towers.svg)

Replays: [50-floor True Ending](results/51-30313.h5route) · [Apeiria, all 1,000 floors](results/Apeiria-portfolio.h5route). Download the `.h5route` file and load it in the matching game's replay menu.

[10-tower planning](#10-tower-planning) · [Quick start](#quick-start) · [Project structure](docs/maintenance.md)

## Results for the 50-floor game

One [decision tree](model/policy.json) supports eight objectives. It takes the first interaction it accepts from a ranked list of reachable candidates. The default policy starts fresh without an LLM, previous plan, save file or replay. [How it works](docs/classic.en.md#core-algorithm)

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

The shared planner works backward from exits to identify gates and fights, then weighs detours for gear, healing and keys. If the next floor needs a key, it can revisit the decision before the stairs.

The first joint run resumed verified routes for **4 rounds of 45 seconds per game**. Only the 50-floor game advanced, from MT6 to MT8, raising total coverage from 49 to 51 maps. The table excludes game-specific clears. Routes can backtrack after reaching the last new map.

| Game ID | Maps | Last new map | Replay end | End HP |
| :--- | ---: | :--- | :--- | ---: |
| 51 | 8 | MT8 | MT8 | 16 |
| 24 | 8 | MT7 | MT5 | 2,085 |
| Apeiria | 10 | MT9 | MT5 | 2,105,600 |
| xinxin | 9 | main8 | main7 | 930 |
| intermediate | 1 | MT0 | MT0 | 227 |
| EasyTower | 4 | MT3 | MT1 | 796 |
| leitai | 3 | fux11 | fux11 | 641 |
| konglangxianfeng | 2 | MT1 | MT1 | 120 |
| OneStepToHell | 2 | P2 | P2 | 114,514 |
| sjwjxly | 4 | MT3 | MT3 | 1,000 |

All ten games are development targets, not a held-out test set. [Four rounds and verification scope](docs/experiments.md#10-塔联合实验) · [Run guide](docs/bench.md) · [Original survey](docs/catalog.md) (Chinese).

## Quick start

Run `npm test` from the repository root with Node.js 22+. The offline checks require neither game files nor a browser.

To solve the 50-floor game, supply the `game-delivery` directory for game51 Ver 3.0. Choose a new run ID each time.

```bash
export MOTA_GAME=/path/to/game-delivery
export MOTA_OUTPUT="$PWD/runs"
npm run solve -- example --goal hp
npm run explain -- runs/example/DECISIONS.json 1
```

The default replay is `runs/example/route.h5route.json`.

Reproducing the winning routes also requires Playwright and Chromium: [50-floor refinement](docs/classic.en.md#reproduce-the-refined-scores) · [Apeiria region planning and replay export](docs/bench.md#跨区域分配) (Chinese).
