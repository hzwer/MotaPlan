# MotaPlan

简体中文 · [English](README.en.md) · [开发手记](ARTICLE.md) · [知乎原文](https://zhuanlan.zhihu.com/p/2121204369081357900)

MotaPlan 研究怎样让同一套规划器玩不同的魔塔。十座开发塔中，已有两座通过各自的专用策略通关，均经原版从新局重放验证。

![专用路线通关成绩：50 层离线优化后剩 30,313 血，Apeiria 千层剩 2,727,585,580,947,612 血。](ten-towers.svg)

通关录像：[50 层真结局](results/51-30313.h5route) · [Apeiria 千层](results/Apeiria-portfolio.h5route)（下载 `.h5route` 后，在对应版本的原版游戏中选择「录像回放」）

[10 塔联合规划](#10-塔联合规划) · [快速开始](#快速开始) · [项目结构](docs/maintenance.md)

## 50 层实测成绩

同一棵[决策树](model/policy.json)支持八种目标。导航器找出可达的交互，决策树按启发式顺序选中第一个接受的动作。默认策略从新局开始，不调用大模型，也不读取旧计划、存档或录像。[算法详解](docs/classic.md#核心算法)

| 目标 | 默认策略 | 离线优化后 | `--goal` |
| :--- | ---: | ---: | :--- |
| 剩余生命 ↑ | 23,883 | **30,313** | `hp` |
| 攻击 ↑ | 437 | **445** | `atk` |
| 防御 ↑ | 587 | **607** | `def` |
| 剩余黄钥匙 ↑ | 17 | **18** | `yellow_keys` |
| 剩余金币 ↑ | 8,209 | **9,104** | `money` |
| 全塔存活怪物 ↑ | 113 | **114** | `monsters` |
| 其中存活史莱姆 ↑ | 28 | **28** | `slimes` |
| 成功移动步数 ↓ | 8,071 | **7,631** | `min_moves` |

两列均经原版回放验证：纯净版、正常伤害、首次存活达成真结局、剩余输入为零。每列前五项各用一局，最后三项来自同一局。成绩仅针对这张地图，不是全局最优证明。[计分与验收](tools/reproduce.js#L16-L48) · [录像校验值](tests/verified.json)

## 10 塔联合规划

通用规划器从出口反推要开的门和要打的怪，再决定是否绕路拿装备、补血或留钥匙。下一层缺钥匙时，可以退回上楼前重新规划。

第一批从已复核路线接续，每塔 **4 轮 × 45 秒**。只有 50 层从 MT6 推进到 MT8，总覆盖从 49 增至 51 张地图。下表只计通用路线，不含专用通关成绩。路线可能回撤，所以重放终点不一定是最后发现的地图。

| 作品 | 地图数 | 最后新地图 | 重放终点 | 终点生命 |
| :--- | ---: | :--- | :--- | ---: |
| 50 层魔塔 | 8 | MT8 | MT8 | 16 |
| 24 层魔塔 | 8 | MT7 | MT5 | 2,085 |
| Apeiria | 10 | MT9 | MT5 | 2,105,600 |
| 新新魔塔 | 9 | main8 | main7 | 930 |
| 冥中手 | 1 | MT0 | MT0 | 227 |
| 红蓝的记忆 | 4 | MT3 | MT1 | 796 |
| 七月擂台塔 | 3 | fux11 | fux11 | 641 |
| 恐狼先锋 | 2 | MT1 | MT1 | 120 |
| 一夜登天！ | 2 | P2 | P2 | 114,514 |
| 暑假危机夏令营 | 4 | MT3 | MT3 | 1,000 |

十座塔都参与开发，不是留出测试集。[四轮结果与复核范围](docs/experiments.md#10-塔联合实验) · [运行指南](docs/bench.md) · [最初的 20 塔调查](docs/catalog.md)

## 快速开始

使用 Node.js 22+，在仓库根目录运行 `npm test` 即可离线检查，不需要游戏文件或浏览器。

求解 50 层还需自行准备 game51 Ver 3.0 的 `game-delivery` 目录。每次使用新的运行名，避免覆盖结果。

```bash
export MOTA_GAME=/path/to/game-delivery
export MOTA_OUTPUT="$PWD/runs"
npm run solve -- example --goal hp
npm run explain -- runs/example/DECISIONS.json 1
```

默认录像是 `runs/example/route.h5route.json`。

复现专用路线还需 Playwright 和 Chromium：[50 层离线优化](docs/classic.md#复现离线优化) · [Apeiria 跨区域分配与录像导出](docs/bench.md#跨区域分配)
