# MotaPlan

一个面向 50 层《魔塔》的[分层规划器](campaign.js#L11-L34)。它在模拟器里选择战斗、开门、交易等动作，遇到资源不足时回到较早的决策点改写计划。找到完整路线后，再将计划编译成原版游戏可以回放的输入。

## 202 个原型描述什么

每个原型都是示范里的一次交互，记录**行动前的局面、采取的动作、行动后的变化**。例如，打赢一只怪除了扣血和获得金币，还可能让角色接触到之前拿不到的钥匙。下表是模型里的实际记录。

| 类型 | 数量 | 记录示例 |
| --- | ---: | --- |
| 战斗 | 66 | [损失 28 血，获得 3 金币，新增 2 格可达区域，能接触到一把黄钥匙](model/cases.json#L6) |
| 拾取 | 58 | [拿到一把黄钥匙，背包里的黄钥匙从 4 把变成 5 把](model/cases.json#L7) |
| 开门 | 48 | [消耗一把蓝钥匙，多出 4 格可达区域，能接触到可回复 50 血的药水](model/cases.json#L3) |
| 药水 | 24 | [从 800 血回复到 1000 血，地图上少一瓶可取的药水](model/cases.json#L8) |
| 事件与交易 | 6 | [用 50 金币换 5 把黄钥匙](model/cases.json#L40) |

首区每次决策时，程序先按人物属性、库存和剧情状态[找出最相似的 48 个原型](case_policy.js#L89-L98)，再模拟可行动作，比较[战损、资源变化、可达范围和周围两圈地形](case_features.js#L79-L106)。例如，「能接触到钥匙」和「钥匙已经进背包」是两个不同的特征。原型给候选动作排序，不指定第几步去哪个坐标。

## Agent 如何工作

Agent 维护一组**能从头重放的候选计划**。每份计划都包含动作序列和对应的游戏状态。它可以修改早先的选择，再用模拟器检查后面的路线是否仍然成立。

1. **生成路线。** 首区用原型给交互排序，随后由[束搜索](search.js#L586-L652)保留多条成长路线，比较剧情进度、攻防、可获得的装备和剩余资源。
2. **选下一个目标。** 想拿盾牌时，[代价图](search.js#L389-L489)先找出沿途的门和敌人。[目标评分器](solver/gate.js#L44-L60)检查钥匙是否够用，扣除开门、战斗和地形代价，返回现在能处理的第一个障碍。
3. **改写计划。** 如果途中会战死，[经济规划器](solver/economy.js#L94-L164)可以回到商店，改买防御再重放战斗。如果缺少关键道具，[结局控制器](solver/continuation.js#L10-L89)会尝试先取得道具，保留有效进展，或退回其他存档。

## 代码导览

| 想了解什么 | 说明 | 代码 |
| --- | --- | --- |
| 阶段如何交接、失败后怎么办 | [系统结构](AGENT_ANATOMY.md) | [调度器](campaign.js#L37-L57) |
| 两扇门都能开，为什么选这一扇 | [动作选择](MOTA_AGENT.md) | [特征](case_features.js#L79-L106) · [排序](case_policy.js#L122-L158) |
| 如何读懂一个原型 | [模型记录](model/cases.json#L40) | [字段解码](records.js#L21-L29) · [动作摘要](audit.js#L5-L39) |
| 如何改进已有路线 | [计划编辑](AGENT_ANATOMY.md) | [战斗时机](solver/timing.js#L46-L82) · [等状态重排](route_trim.js#L267-L296) |

## 运行

需要 Node.js 22+ 和自行提供的 **game51 Ver 3.0 规划环境**。仓库不分发游戏、素材或原始示范。请只使用可信的本地环境，[引擎加载器](agent.js#L48-L55)会执行其中的脚本。

```text
game-delivery/
  engine.js        MotaGame、FLOORS_BASE、MAPS、DATA、DIRS、TRADERS
  frontier.js      computeFrontier、navigateTo、fastStepTo、FLOOR_IDX
  project/         地图、物品和事件定义
  libs/            游戏依赖
  codec.js         原版回放需要
  web/             回放资源，也可放在环境根目录
```

```bash
npm run check
export MOTA_GAME=/path/to/game-delivery
export MOTA_OUTPUT="$PWD/runs"
npm run solve -- first
node audit.js "$MOTA_OUTPUT/first/opening/RESULT.json"
```

[命令入口](cli.js#L12-L42)使用 `first` 作为运行编号，不覆盖已有目录。`audit.js` 输出每类原型的数量、命中次数和逐条效果。若用 `MOTA_MODEL` 指定其他模型，审计时将同一模型的路径作为第二个参数。

## 查看结果

查看 `runs/first/RESULT.json` 的 [status 与阶段摘要](campaign.js#L37-L57)。`no-complete-route` 表示没找到完整路线；`planning-engine-te` 表示模拟器找到候选真结局。`COMPLETE.json` 只表示运行结束。

有 `route.h5route.json` 时，可用 [Playwright 回放](replay.js#L44-L120)检查游戏模式、结局、生命值和剩余输入：

```bash
npm install --no-save playwright
npx playwright install chromium
npm run verify -- --route runs/first/route.h5route.json --metric hp
```
