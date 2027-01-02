# 项目结构与维护约定

[首页](../README.md) · [50 层复现](classic.md) · [跨塔开发](bench.md) · [实验记录](experiments.md) · [选塔档案](catalog.md)

## 改动放在哪里

| 目录 | 职责 | 主要入口 |
|---|---|---|
| `model/` | 已部署的决策树 | [policy.json](../model/policy.json) |
| `strategy/` | 50 层策略；跨塔复用特征和树求值 | [决策](../strategy/decide.js)、[特征](../strategy/features.js) |
| `pipeline/` | 50 层对局、结果落盘 | [主循环](../pipeline/play.js)、[原子写入](../pipeline/artifacts.js) |
| `tools/` | 50 层求解后的优化、解释、原版验收 | [优化](../tools/refine.js)、[回放](../tools/replay.js) |
| `bench/strategy/` | 跨塔注册表、阶段目标、跨层记忆、分支排序 | [塔配置](../bench/strategy/towers.js)、[规划](../bench/strategy/macro.js) |
| `bench/runtime/` | 浏览器生命周期、输入、档案和读档对照 | [会话](../bench/runtime/session.js)、[分支验证](../bench/runtime/native-branch.js) |
| `bench/` | 组合实验、单路径试跑、工具实验和长时搜索 | [组合规划](../bench/macro.js)、[搜索](../bench/night.js) |
| `tests/`、`tests/bench/` | 基线和跨塔回归，按被测模块分组 | [离线入口](../tests/offline.js)、[成绩基准](../tests/verified.json) |
| `docs/` | 使用指南、机制说明、实验数据和历史调查 | 本页 |
| `runs/` | 忽略跟踪的本地结果、日志、浏览器依赖和运行快照 | 不作为源代码导入 |

依赖方向是 `bench/` 调用共享策略和落盘工具。50 层的默认求解不依赖 `bench/`，不应因实验增加在线访问、搜索预算或启动开销。开发手记及插图保留原有公开路径。

## 如何维护

1. **新增或更换塔**：先更新注册表、[开发名单](bench.md)和[版本档案](catalog.md)。新机制优先扩展已有组件，避免在规划器内按塔名写攻略。若改变塔数，同步修改 `tests/bench/towers.js` 的数量断言。
2. **变更算法**：运行 `npm test`。它不联网，检查两份首页的八项成绩、文档链接和示例入口、模块引用、十塔名单、阶段规划与分支行为。真实网页试跑不能由离线测试替代。
3. **变更成绩**：保留原版验收记录和录像摘要；更新 `tests/verified.json` 与中英文首页。跨塔进度另记在 `docs/experiments.md`，注明版本、预算、随机性和复核范围。不要用访问地图数替换通关成绩。
4. **变更目录**：同步修改 `package.json`、导入、测试和示例。`npm run check -- --refined runs/refined` 核对已生成的 50 层优化录像。带固定源码摘要的旧记录只用于历史对照，不冒充新版结果。
5. **长任务**：先核对运行编号、输入版本、工作区挂载和断点。大批量运行用独立计算节点。保留启动时源码快照；新版本使用新输出目录，不把新旧运行混合统计。

## 旧路径迁移

| 原工作区路径 | 现在的位置 |
|---|---|
| `MotaBench-10.md` | [使用指南](bench.md)和[实验记录](experiments.md) |
| `MotaBench-20.md` | [候选塔档案](catalog.md) |
| `tools/runtime-profile.js`、`tools/native-branch.js`、`tools/runtime.js` | `bench/runtime/profile.js`、`bench/runtime/native-branch.js`、`bench/runtime/session.js` |
| `tools/{macro,transfer,unlock,night,night-report}.js` | `bench/` 下同名脚本 |
| `strategy/{branches,floor-memory,macro,towers}.js` | `bench/strategy/` 下同名模块 |
| `tests/runtime-profile.js` 及其他跨塔测试 | `tests/bench/profile.js` 和 `tests/bench/` 下同名脚本 |

已发布的 `npm run solve`、`npm run explain`、`npm run reproduce`、`npm run verify` 和 `npm run check` 命令不变。
