# MotaPlan

**一个会改写计划的 50 层魔塔求解器。** 它在模拟器里生成一份计划，遇到缺钱、缺钥匙、战斗无法存活等问题时，回到更早的决策点重算。运行时不调用语言模型。

从[阶段配置](campaign.js#L11-L21)开始读，或看两篇带源码定位的文章：[迭代出的 Agent 长什么样？](AGENT_ANATOMY.md) · [规划与修复算法详解](MOTA_AGENT.md)。

## 结构

| 问题 | 实现 |
| --- | --- |
| 怎么从开局走到结局？ | [调度与阶段交接](campaign.js#L23-L57) · [状态摘要](agent.js#L7-L10) |
| 示范影响哪些动作？ | [局部特征](case_features.js#L6-L28) · [开局距离下界与前瞻](case_policy.js#L16-L88) · [开局候选排序](case_policy.js#L110-L164) |
| 退出示范策略后怎样决策？ | [规则动作生成器](solver/actions.js#L22-L73) · [按状态给目标报价](solver/gate.js#L31-L61) · [按用途枚举工具](search.js#L221-L245) |
| 钱和钥匙为什么会不够？ | [重算交易窗口](solver/economy.js#L94-L164) · [重放候选并选优](run_joint.js#L18-L46) |
| 如何判断远处的装备值不值得拿？ | [代价图](search.js#L389-L489) · [破墙需求](solver/diagnosis.js#L15-L36) · [工具预览](solver/gate.js#L293-L317) |
| 走到死路怎么办？ | [剧情目标](solver/story.js#L26-L48) · [局部成长评分](solver/strategy.js#L95-L112) · [回溯和重试](solver/continuation.js#L25-L89) |
| 有了可行路线后还能做什么？ | [资金修复](route_trim.js#L108-L186) · [战斗时机](solver/timing.js#L46-L82) · [等状态重排](route_trim.js#L267-L296) |

## 运行

需要 **Node.js 22+**。搜索使用 Node 内置模块。仓库不分发游戏本体、美术、音乐或原始通关示范。请自行提供有权使用的 **game51 Ver 3.0 规划环境**，不是任意一份网页游戏包。接口见[引擎加载](agent.js#L48-L55)和[模拟动作](search.js#L115-L136)。

```text
game-delivery/
  engine.js      MotaGame、FLOORS_BASE、MAPS、DATA、DIRS、TRADERS
  frontier.js    computeFrontier、navigateTo、fastStepTo、FLOOR_IDX
  project/       游戏数据、地图、物品和事件定义
  libs/          游戏依赖
  codec.js       浏览器验收需要的录像编解码器
  web/           原版回放资源（也可在环境根目录）
```

```bash
npm run check
export MOTA_GAME=/path/to/game-delivery
export MOTA_OUTPUT="$PWD/runs"
npm run solve -- first
```

[命令入口](cli.js#L5-L41)会拒绝覆盖已有运行。`solve` 默认使用 `model/cases.json`，也可设置 `MOTA_MODEL` 指向自己训练的模型。`runs/first/RESULT.json` 里 `planning-engine-te` 仅表示模拟器找到了计划；`no-complete-route` 表示这次没有找到完整路线。`COMPLETE.json` 不等于原版验收通过。

## 639 个原型在哪个阶段退出？

只有 `opening` 子进程收到 [模型路径](campaign.js#L23-L34)。[交接文件](case_policy.js#L178-L180)剥离原型编号、距离、前瞻和宏观标签。经济、遭遇、扩区、结局和 `trim` 使用 `RulePolicy`，不加载近邻策略。开局产生的动作和资源仍会影响后续局面；这是隔离模型调用，不是抹掉开局产生的因果影响。

| 命令 | 最后一次允许用示范的位置 | 交接方式 |
| --- | --- | --- |
| `npm run solve -- first` | 开局初稿生成完毕；这个阶段在当前模型下最远到第 36 层，并非仅限前几层 | 经济规划器从初稿回退并改写交易 |
| `npm run solve -- strict --first-region` | 首区首领战结束，按剧情标志而非固定步数判断 | 不带模型的束搜索接手中段，再交给经济规划器 |

严格模式的[主搜索](case_policy.js#L122-L127)和[同分前瞻](case_policy.js#L51-L55)都在首区通关后停止扩展。`RESULT.json` 中 `modelScope` 标明模式，`stages[].prototypes` 标明各阶段原型数。可额外运行 `NODE_OPTIONS="--require=$PWD/check_scope.js" node cli.js solve audit`，在后续进程误读模型时[抛错](check_scope.js#L4-L16)。

两次对照都加载同一套 639 个原型，启用上述检查，从新游戏开始，不复用断点。

- 默认模式：初稿 774 个动作，最远到第 36 层，交接时在第 31 层。后四阶段原型数均为 0。最终录像与隔离前逐字节一致，原版回放达成纯净版真结局，剩 3997 血，未消费输入为 0。页面仍报告 `error is not a function`。
- 严格模式：第 236 个动作打完第 10 层首领，此后不再查询原型。中段规则搜索用时约 180 秒，束宽为 2。原版回放核验了经济阶段的第 15 层存档（806 血、32 攻、56 防）。扩区阶段没找到可负担的路径，未通关；这不代表第 15 层是规则搜索的上限。

## 验收与传统搜索对照

浏览器验收还需要 Playwright、Chromium 及完整的本地回放资源。仅对可信本地游戏环境运行，游戏脚本会在本机执行。

```bash
npm install --no-save playwright
npx playwright install chromium
npm run verify -- --route runs/first/route.h5route.json --metric hp
npm run classic -- beam8 --width 8 --seconds 441 --saturate
```

[原版重放](replay.js#L44-L120)检查纯净版、正常伤害、首次存活真结局和剩余输入。用 `--metric min_moves` 还会核对成功移动数和全图存活清单。[传统束搜索](classic_beam.js#L103-L139)不读取示范，搜索停止后调用[前缀核验](classic_beam.js#L150-L182)。只到达中间楼层不算通关。

## 专项优化

下列命令需要 `first` 已产生完整结局计划。第二条从 `keep` 的结果继续；不是冷启动。可选目标为 `hp`、`atk`、`def`、`money`、`yellow_keys`、`monsters`、`slimes`、`min_moves`，见[终局排序](route_trim.js#L16-L32)。

```bash
npm run trim -- keep --source first --trim monsters --income-policy liquid --seconds 420
npm run trim -- short --source keep --trim min_moves --blocks --seconds 420
npm run trim -- heal --source first --trim hp --timing --seconds 420
npm run verify -- --route runs/short/route.h5route.json --metric min_moves
```

## 示范与压缩

默认模型是 **639 个原型 × 185 维**，相对研究版的 1235 个样本少 596 个（48.3%）。[模型文件](model/cases.json)只有特征定义、变换参数、原型和来源摘要，不含原始示范、坐标动作表或通关录像。没有把被删的样本搬到代码里。向量中没有直接写入坐标、楼层号或步号，但固定地图的局部特征仍可能暴露位置，不能据此宣称跨地图泛化。

两种独立的压缩办法：[按动作族做二分聚类](distill.js#L5-L54)，以及[按开局局面的动作比较删减原型](condense.js#L21-L96)。后者离线读取教师开局的 `RESULT.json`，只导出筛选后的统计模型。训练局面上的一致性不能保证新局面不出错，必须从新游戏再验证。

| 压缩办法 | 运行时原型数 | 开局模块最高交互层（模拟） |
| --- | ---: | ---: |
| 原始模型 | 1235 | 36 |
| 按动作类别聚类 | 64 / 128 / 256 | 3 / 5 / 5 |
| 按候选动作排序删减 | 639 | 36 |

筛选时，先用原模型产生的开局计划采集 774 个局面。在各自的邻域里，比较原选动作和其他可行动作的距离；保留部分同分前瞻相关的原型，逐个尝试移除其他原型。只有校准局面的局部排序仍满足约束时才删。这个近似检查不是最小集证明。重新运行时，639 个原型生成的开局与原版 774 个语义动作一致。该对照使用同一张地图，不是独立测试集。原型数减少也不保证搜索更快。

若想重建自己的原始模型，需额外提供 `fast_engine.js` 和经授权的 `{"tokens":[...]}` 格式示范。用[提取器](train_case_policy_v3.js#L8-L59)生成样本，再用[权重调整脚本](adjust_case_model_v3.py#L3-L19)生成模型，最后可分别试验聚类或删减。`condense.js` 的教师计划必须由同一原始模型生成。

```bash
mkdir -p "$MOTA_OUTPUT"
node train_case_policy_v3.js /path/to/teacher.json --local
python3 adjust_case_model_v3.py --local
full="$MOTA_OUTPUT/CASE_MODEL-v4.json"
MOTA_MODEL="$full" npm run solve -- teacher
node condense.js "$full" "$MOTA_OUTPUT/teacher/opening/RESULT.json" "$MOTA_OUTPUT/reduced"
MOTA_MODEL="$MOTA_OUTPUT/reduced/model.json" npm run solve -- reduced-run
```

## 研究结果的范围

原研究版与精简模型都独立从开局走完了五阶段，未复用断点。精简模型由 `cli.js` 启动，本次求解 505.709 秒；原研究版 439.674 秒。两次导出的 1188 动作计划编译出的录像逐字节一致。使用研究环境的原版浏览器回放器复核精简版：纯净版、正常伤害、首次存活真结局、剩余输入 0，3997 血、390 攻、504 防、3069 金币、2 黄。浏览器回执另有 `error is not a function` 页面消息。仓库里的便携版 [Playwright 验收入口](replay.js#L125-L132) 依赖用户自行安装的环境。

| 回归校验 | SHA-256 |
| --- | --- |
| `model/cases.json` | `5b8548f2d9fe8837d3e0acb5fc31dcf2caa51b68e83050e4a394cacdb6a8578a` |
| `route.h5route.json` | `e30666c6c17ae747a12f46e26c5dc829f78d996e1d5337e4e0b6f6163c99c0f7` |

八项专项结果来自六条分别优化的录像：23883 血、437 攻、587 防、17 黄、8209 金币，另有同一局 113 怪、28 史莱姆、8270 步。这些是历史结果，不是一次运行的合并成绩，也未在精简模型下逐项重做。整套求解依赖[开发时设定的阶段和预算](campaign.js#L11-L21)、离线示范和本塔专用的[事件识别](solver/story.js#L3-L24)。

启发来自 [Beating Neural Nets with Code](https://trinkle23897.github.io/beating-neural-nets/)，局部重排参考了 [mota-web-explorer](https://github.com/luohuan02/mota-web-explorer)。
