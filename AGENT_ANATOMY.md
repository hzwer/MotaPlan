# MotaPlan 的系统结构

[命令入口](cli.js#L5-L42)把求解、路线优化和基线搜索分开。默认求解由[调度器](pipeline/campaign.js#L11-L34)串起六个阶段。每个阶段都可以提前停止。

| 目录 | 职责 | 主要入口 |
| --- | --- | --- |
| `pipeline/` | 调度子进程、保存候选、交接存档、优化完整路线 | [主流程](pipeline/campaign.js#L37-L57) · [存档](pipeline/artifacts.js#L4-L25) |
| `opening/` | 首区免费拾取、特征编码和近邻决策 | [首区策略](opening/policy.js#L125-L163) |
| `solver/` | 可执行动作、搜索、交易、剧情和路线修复 | [动作生成](solver/actions.js#L22-L73) · [八个目标](solver/objectives.js#L3-L8) |
| `model/` | 首区原型数据 | [模型](model/cases.json) · [解码](opening/records.js#L21-L29) |
| `training/` | 离线提取示范、校准和删减原型，不参与求解 | [校准](training/calibrate.js#L8-L29) · [筛选](training/prune.js#L80-L98) |
| `tools/` | 查看决策、审计模型、原版回放、基线搜索 | [解释](tools/explain.js#L37-L76) · [验收](tools/replay.js#L118-L124) |
| `tests/` | 校验模型、阶段隔离、模块依赖和文档链接 | [检查入口](tests/check.js#L7-L24) |

## 计划与存档

计划记录的是「打开一扇门」「买一次防御」这样的交互。移动路径由导航模块计算。[执行器](solver/search.js#L115-L136)在模拟器中应用交互，[状态摘要](solver/agent.js#L7-L10)记录人物、背包和剧情状态。

[读取存档](solver/gate.js#L239-L246)时，程序从头重放动作来重建地图。两条路线即使血量相同，已打开的门和剩余的怪物也可能不同，不能只凭人物面板互换。

## 六个阶段

| 阶段 | 负责的问题 | 实现 |
| --- | --- | --- |
| `opening` | 哪些物品可以直接拿？剩余动作里哪个最接近示范？ | [免费拾取](opening/pickup.js#L5-L28) · [近邻选择](opening/policy.js#L125-L163) |
| `middle` | 没有原型以后，哪些成长路线值得继续？ | [束搜索与候选保留](solver/search.js#L587-L652) |
| `economy` | 改变购买属性或出售钥匙的数量，后续战斗还打得过吗？ | [交易窗口](solver/economy.js#L94-L164) |
| `encounter` | 要拿到一件装备，先解决哪个障碍？ | [目标评分](solver/gate.js#L31-L61) |
| `expansion` | 现在使用道具，能否打开新的可达区域？ | [工具预览](solver/gate.js#L293-L317) |
| `ending` | 通向结局还缺什么，失败后退回哪里？ | [剧情条件](solver/story.js#L26-L48) · [回退与重试](solver/continuation.js#L25-L89) |

首区结束时，[交接文件](opening/policy.js#L187-L188)只保留动作和状态，不传递原型编号、距离和前瞻标签。之后的搜索仍然受开局留下的资源和地图状态影响。

## 计划编辑

有完整路线后，`trim` 可以改变局部走法，或尝试把战斗推迟到攻防更高的时候。两种操作的检查方式不同。

- [等状态重排](pipeline/trim.js#L267-L296)：重放新旧片段，确认汇合点状态一致后才接回原路线。
- [调整战斗时机](solver/timing.js#L46-L82)：战斗顺序可能改变金币和血量，因此需要重新验证后续计划。

```bash
npm run trim -- short --source first --trim min_moves --blocks --seconds 420
npm run verify -- --route runs/short/route.h5route.json --metric min_moves
```
