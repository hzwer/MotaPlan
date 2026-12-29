# MotaPlan

一个面向 50 层《魔塔》的分层规划器。它在模拟器里选择战斗、开门、交易等动作，遇到资源不足时回到较早的决策点改写计划。找到完整路线后，再将计划编译成原版游戏可以回放的输入。

默认配置只在首区使用示范提炼的 **202 个原型**。打完第 10 层首领后，[规则搜索接手](campaign.js#L11-L34)，不再加载模型。运行时不调用语言模型。当前默认配置已验证首区交接，尚未验证全塔通关。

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
