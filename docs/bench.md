# MotaBench · 跨塔开发指南

[项目首页](../README.md) · [实验记录](experiments.md) · [20 座候选塔调查](catalog.md)

十座塔都用于开发，没有留出集。共享的是规划方法和执行组件，不是坐标、存档或攻略。50 层也跑跨塔对照，但专用求解器和成绩独立维护。

## 快速开始

从仓库根目录运行，使用 Node.js 22+。`npm test` 只做离线检查，不需要游戏或浏览器。在线试跑需要可由 Node 加载的 Playwright、Chromium 和 H5 魔塔广场网络访问。已有 Chromium 可设置 `MOTA_CHROMIUM` 指向可执行文件。浏览器批处理应在计算节点执行，联合实验最多并行两路。

```bash
npm test
npm run bench:profile -- runs/profile
node tests/bench/profile.js runs/profile
npm run bench:plan -- runs/profile runs/hybrid hybrid
node tests/bench/towers.js runs/hybrid
```

`bench:profile` 只采集初始化元数据。若版本对照失败，先核对[调查档案](catalog.md)，不要直接覆盖旧记录。`bench:plan` 默认跑十座；只跑一座可用 `npm run bench:plan -- runs/profile runs/single hybrid EasyTower`。全组检查需要十份报告和 `COMPLETE.json`，单塔运行不能代替整组验证。

每次换代码、模式或游戏版本都用新输出目录。同目录重启用于补齐缺失的塔，不会重做已有记录。结果中的 `floors` 是首次到达顺序；`verified` 只说明通往最后一张新地图的输入已在独立新局对齐，**不等于指定结局通关**。`stop`、`error` 和 `verifyError` 分别记录停止原因、执行异常和复核异常。

## 十座开发塔

按[注册表](../bench/strategy/towers.js)顺序排列。编号沿用调查档案，游戏标识区分大小写。

| 编号 | 作品 | 游戏标识 | 机制重点 |
|---|---|---|---|
| D02 | [50层魔塔](https://h5mota.com/tower/?name=51) | `51` | 纯净版、战损与专用策略回归 |
| D01 | [24层魔塔](https://h5mota.com/tower/?name=24) | `24` | 经典模式、金币和经验商店 |
| D03 | [Apeiria](https://h5mota.com/tower/?name=Apeiria) | `Apeiria` | 千层推进与跨层恢复 |
| D09 | [新新魔塔](https://h5mota.com/tower/?name=xinxin) | `xinxin` | 一代经典模式、随机战斗和徽章 |
| D13 | [冥中手](https://h5mota.com/tower/?name=intermediate) | `intermediate` | Easy、加点临界值 |
| D14 | [红蓝的记忆](https://h5mota.com/tower/?name=EasyTower) | `EasyTower` | 正篇、不可逆道具 |
| D15 | [七月擂台塔](https://h5mota.com/tower/?name=leitai) | `leitai` | Easy、旧版事件与资源消耗 |
| D16 | [恐狼先锋](https://h5mota.com/tower/?name=konglangxianfeng) | `konglangxianfeng` | 非比赛版、键盘输入和旧版战损 |
| D06 | [一夜登天！](https://h5mota.com/tower/?name=OneStepToHell) | `OneStepToHell` | Blind、境界、技能和变尺寸地图 |
| D07 | [暑假危机夏令营](https://h5mota.com/tower/?name=sjwjxly) | `sjwjxly` | 原版经典、跨层机关 |

## 组件与边界

| 入口 | 职责 |
|---|---|
| [塔配置](../bench/strategy/towers.js) | 难度、开局菜单、商店与输入能力。测试移动前缀不参与求解 |
| [浏览器会话](../bench/runtime/session.js) | 复用原版加载、版本与难度检查、结局处理、战斗时钟和道具使用 |
| [观察与执行](../bench/transfer.js) | 一份观测提供局部可达区域、战损和可选的整层通路图。复用 50 层的[特征](../strategy/features.js)与[决策树](../strategy/decide.js) |
| [阶段规划](../bench/strategy/macro.js) | 从出口反推钥匙、道具和战损需求。预留必要消耗，执行一步后重新观察 |
| [跨层记忆](../bench/strategy/floor-memory.js) | 根据实际经过的楼梯找可重访的楼层，不假定楼梯双向可用 |
| [分支排序](../bench/strategy/branches.js) | 保留目标路线之外的门、战斗、楼梯和破墙备选，兼顾资源和探索范围 |

`bench/macro.js` 支持 `advance`、`conserve`、`equip`、`sustain` 和 `hybrid`。前四种分别偏向推进、保留消耗品、取装备和补给；`hybrid` 在补给规划受阻或重复时交给局部策略。`bench/transfer.js` 单独测局部策略，`--local-only` 关闭跨层记忆，`--real-time` 关闭战斗动画加速。两种试跑均以 120 次交互为上限，不设 90 秒整局时限。

商店候选由注册表统一展开。24 层 `MT5` 的 `trader` 单独登记为钥匙商店，按每项标价和实际库存差额验收，不假设其他楼层或其他塔的商人也卖钥匙。随机战斗只在原版未记录输入、角色位置和血量不变、原怪物仍在且没有事件或锁定时补发一次方向键；有结算或界面变化时不重试。

## 验证与对照

```bash
node bench/runtime/native-branch.js runs/profile runs/branches
node tests/bench/native-branch.js runs/profile runs/branches
node bench/transfer.js runs/profile runs/local --local-only
node bench/transfer.js runs/profile runs/frontier
node tests/bench/transfer.js runs/frontier
node bench/unlock.js runs/profile runs/frontier runs/unlock
```

分支检查执行 A → 恢复 → B → 恢复 → A，并用两个新局复核终点。`restore` 仅证明这个开局节点可恢复；`prefix-only` 表示必须重放前缀。破墙实验依赖匹配的原版停点，不适用于任意路线。历史整组记录可用 `node tests/bench/transfer.js runs/frontier --archived` 检查内部一致性，不核对当前代码摘要。

## 区域预算

针对 Apeiria 的独立实验。[区域规划器](../bench/strategy/region.js)合并无需战斗或钥匙即可连通的格子，比较消耗和解锁的资源；[执行器](../bench/campaign.js)从游戏读取区域倍率、可用资源和原版战损查询结果，生成方向序列。预测与实战不符时停止。其他塔不可直接套用这里的宝石收益、首领或楼层结构。

```bash
npm run bench:profile -- runs/profile Apeiria
node bench/campaign.js runs/profile/Apeiria.json runs/campaign/ten 10 80
node bench/export-campaign.js runs/profile/Apeiria.json runs/campaign/ten 10 runs/Apeiria-MT100.h5route
```

`10` 为区域数，`80` 为每区的候选数。输出目录应与其他配置隔离；续跑会在两个新局中重放已有区段。每区 `candidate.json` 待复核，只有 `verified.json` 可用于导出。导出器用网页原版编码并解码核对全部输入，不接受覆盖已有录像。区段数达到命令目标后写 `COMPLETE-<区域数>.json`，它本身不是胜利标志。

长录像可在最后加 `--no-rewind`，仅关闭浏览器回放的倒带快照与进度条绘制，仍由原版执行动作和战斗。该模式在首百层用同一输入重放，十个检查点与常规模式一致。

### 加速与后段重排

`--fast` 在 `--no-rewind` 基础上用 Playwright 虚拟时钟推进原版回放定时器，保留每个输入、跨区状态及胜利检查。观察数据按整块传输；选点和导航复用访问标记与队列，不再为每个候选构造一份路径。首次生成的千层目录是后段实验的只读输入。

```bash
node bench/pursuit.js runs/profile/Apeiria.json runs/campaign/full runs/campaign/improved runs/campaign/70.save 70 100 128
node bench/campaign.js runs/profile/Apeiria.json runs/campaign/improved --recheck
node bench/export-campaign.js runs/profile/Apeiria.json runs/campaign/improved 100 runs/Apeiria-improved.h5route
node tests/bench/region.js runs/campaign/improved runs/Apeiria-improved.h5route
```

`70 100 128` 表示保留前 70 区、跑到第 100 区、每区尝试 128 套权重。缺少本地检查点时从新局重放前缀并保存。检查点只加速试算，正式验收仍从新局开始。每区先按剩余区域分配破墙镐和中心对称飞行器，规划时把破墙和镜像通路当作额外选项，再将可行方案中的战斗提前、推迟或删去。镜像通路可能需要往返多次，按最终输入逐次扣预算，不按通路条数计。`PLANNED.json` 仅表示试算结束，不能代替 `COMPLETE-100.json` 和导出校验。

完整的千层路线需连续通过 100 个区域。下列命令使用新目录，最后一条只检查已有产物，不联网：

```bash
node bench/campaign.js runs/profile/Apeiria.json runs/campaign/full 100 80 --no-rewind
node bench/export-campaign.js runs/profile/Apeiria.json runs/campaign/full 100 runs/Apeiria-win.h5route
node tests/bench/region.js runs/campaign/full runs/Apeiria-win.h5route
```

若前 99 区已有 `verified.json`，最后一区已写出 `99/candidate.json` 但复核中断，可运行 `node bench/campaign.js runs/profile/Apeiria.json runs/campaign/full --recheck`。它从新游戏重放全部区段，不重新规划。最后一层为 `MT999`，终局要求原版返回 `win: Apeiria`、存活、没有剩余输入，且实际战后生命与预测一致。胜利后无需再等角色恢复操作。

### 复盘与资源留存

`node bench/ledger.js runs/campaign/improved 70 100` 读取已复核的第 70–99 区（从 0 计，右端不含），核对入口生命、药水、区内战损、首领战损、终局余额和道具使用次数。统计基于已规划的实际拾取，不推测未访问区域的资源。

在 `bench/pursuit.js` 命令末尾加 `--capital` 可启用独立的留存实验，务必使用新目录。它在高倍率区之前优先存黄钥匙和破墙镐；如果原版允许楼层飞行，则只飞往已经进入过的楼层，降低对称飞行器在往返路径中的消耗。实际预算按输入而非图上的连线计数。未通过新局复核的区段不作为成绩。

```bash
node bench/pursuit.js runs/profile/Apeiria.json runs/campaign/full runs/campaign/capital runs/campaign/70.save 70 100 160 --capital
node bench/campaign.js runs/profile/Apeiria.json runs/campaign/capital --recheck
node bench/export-campaign.js runs/profile/Apeiria.json runs/campaign/capital 100 runs/Apeiria-capital.h5route
node tests/bench/region.js runs/campaign/capital runs/Apeiria-capital.h5route
```

`--bypass` 从已复核的 MT890 分支试算。它把集中用钥匙的时机推迟到最后 50 层，并允许从已拾取物品的位置飞到对面空地，不允许反向飞入未拾取的物品格。重排前后分别尝试删除一道关卡及因此不可达的后续动作，只有仍能击败首领且评分不降时才接受。新目录仍须单独执行上述复核和导出流程。

```bash
node bench/pursuit.js runs/profile/Apeiria.json runs/campaign/capital runs/campaign/bypass runs/campaign/capital/88/checkpoint.save 89 100 160 --bypass
```

### 跨区域分配

`bench/frontload.js` 从已复核的 `bypass` 路线取每区起点。每区保留不同开门数量和破墙成本的方案，先让红蓝宝石数量与原路线一致，再比较黄钥匙、破墙镐和对称飞行器在各区的收益。黄钥匙按路线中途的最大缺口检查，不只看区末余额。魔防的后续收益只用于粗排；真正执行前重新读取当前原版战损表，逐区重算。

```bash
node bench/frontload.js runs/profile/Apeiria.json runs/campaign/bypass runs/campaign/portfolio runs/campaign/capital/88/checkpoint.save 240
node bench/campaign.js runs/profile/Apeiria.json runs/campaign/portfolio --recheck
node bench/export-campaign.js runs/profile/Apeiria.json runs/campaign/portfolio 100 runs/Apeiria-portfolio.h5route
node tests/bench/region.js runs/campaign/portfolio runs/Apeiria-portfolio.h5route
```

输入目录需要原版分支检查点、各区 `plan.json`、`verified.json` 和全程完成回执，只有录像不够。`offers.json` 和 `plans.json` 缓存每区候选，`allocation.json` 记录选择；恢复时使用相同版本和参数，换策略需新目录。不能将预测值或 `PLANNED.json` 当成正式成绩。

## 整组推进

用 `bench:batch` 把十座塔放在同一轮中，每次最多两个独立浏览器并行，全部完成后才开始下一轮。50 层和 Apeiria 也参加，比较的是**通用规划器**，不与各自已通关的专用算法混报。命令从仓库根目录执行：

```bash
npm run bench:batch -- runs/profile runs/ten runs/search runs/hybrid 45 4
npm run bench:status -- runs/ten
node bench/history.js --compare runs/ten runs/ten-strategy
```

依次传入版本档案、独立输出目录、上一批搜索目录、阶段路线目录、每塔每轮秒数、轮数。没有历史路线时，后两个输入目录可指向空目录，从新局开始。每批只读取同一作品、同一修订的记录，并在新局核对输入和状态后接续；键盘模式逐动作复现。不同塔的路线不可互换。

第 1、3 轮还会尝试回到首次抵达最后一张新地图的楼梯口。由后缀移动序列反向对齐输入，原版分段重放必须核对实际地图访问顺序、输入和最终状态，否则回退整段重放。缺钥匙时，可从楼梯前的存档重新规划，每轮每个出口、每种钥匙至多回退一次。`round-*.json`（各塔目录）中的 `frontier`、`frontierError` 和 `replans` 分别记录分支起点、回退原因和重规划次数。

最后一条命令用于两批都完成后的对照，要求输入路径、预算、首轮起点摘要一致且无失败批次。`added` 和 `lost` 比较两条已复核路线的地图集合，`verifyErrors` 统计候选路线复核失败的轮数。终点可能位于回撤后的低层。

`more-maps` 是本轮新增地图覆盖，`higher-score` 是同等覆盖下评分提高，`unchanged` 是未刷新；`failed` 和 `unverified` 需检查异常或复核记录。`initial` 是没有先前基线的首条记录。评分提升不等于推进楼层，地图数也不表示通关。每个 `round-*.json` 汇集十座结果，`FINISHED.json` 记录完成批次数和失败项。相同参数、相同源码可从缺失批次继续，修改代码需新建输出目录。

## 长时搜索

`bench/night.js` 默认轮换九座非专用塔。使用新输出目录和**带时区的未来截止时间**；下例 `END` 由调用者设置，最后一个参数是每塔每轮秒数（10–900）。不指定塔名才会持续轮换；在末尾追加标识只跑所选塔一轮。

```bash
MOTA_MILESTONES=runs/hybrid node bench/night.js runs/profile runs/search "${END:?set END}" 360
npm run bench:status -- runs/search
node bench/history.js runs/search
```

`bench/history.js` 按完整轮次区分已复核的成绩刷新和地图覆盖增长。可在目录后指定前几轮，如 `node bench/history.js runs/search 12`。`lastGain` 是首次达到当前最大覆盖的轮次，`sinceGain` 是此后完整轮次的尝试数，`drained` 是结束时队列为空的轮数。若缺少分塔轮次记录，脚本会报错，不把缺测当成零。

`MOTA_MILESTONES` 指向已复核的阶段规划结果目录。设置时启用阶段目标，只有同名、同修订且重放对齐的路线才能接续。首轮每塔最多 90 秒，之后按轮换时长分配资源。每塔连续两次调度失败会跳过，全部失败则停止。轮换时间不是游戏难度判据。

| 文件 | 含义 |
|---|---|
| `schedule.json`、`progress.json` | 全局轮换位置、每塔当前轮计数 |
| `candidate.json`、`verified.json` | 本轮候选、独立新局复核通过的路线 |
| `round-*.json`、`error-*.json` | 每轮结果与异常 |
| `demands.json` | 阶段规划按本塔修订和来源楼梯记录的缺钥匙假设，不等于通关条件 |
| `unverified-ending.json` | 原版结算信号，仍需核对指定结局 |
| `FINISHED.json` | 调度结束，不表示全部成功 |

恢复前确认原进程已停止、输入与代码一致。沿用原目录、塔序和轮换时长；截止时间可以延长，外层任务超时也必须相应延长。未完成的轮次重跑，不恢复内存队列。不要在运行中替换任务使用的源码。

跨层补给最多保留 4 个额外的楼梯前检查点，单个序列化存档不超过 1,048,576 个字符。每条楼梯每种颜色只触发一次回退。回退后最多给 6 步阶段动作额外的队列优先级，不改变终点评分。换层或不再执行阶段动作时优先级失效。内存中的检查点不会写入 `demands.json`。
