'use strict';
const meaning = {
  hp: '生命', atk: '攻击', def: '防御', money: '金币', yellow_keys: '黄钥匙', conservation: '保怪与少走路',
  yellowKey: '黄钥匙', blueKey: '蓝钥匙', redKey: '红钥匙', yellowDoor: '黄门', blueDoor: '蓝门', redDoor: '红门',
  yellow: '黄钥匙数', blue: '蓝钥匙数', red: '红钥匙数', attack: '攻击', defense: '防御',
  localArea: '本层可达格', safeArea: '全图安全可达格', exits: '可交互目标数', belowFrontier: '距最高可达层的层数',
  accessibleFloors: '可达楼层数', standingDamage: '脚下伤害', localEnemies: '本层可接触的敌人数',
  healthBand: '生命百位档', goldBand: '金币每 50 一档', purchases: '已购物次数', canShop: '买得起下一次升级',
  travel: '与本层起点的直线格距', floorGap: '相隔楼层数', fromFrontier: '目标距最高可达层的层数',
  downFloorDistance: '离下楼梯格距', upFloorDistance: '离上楼梯格距', menuLength: '菜单输入数',
  regionValue: '区域倍率', damagePerHit: '敌人单次伤害', hitsNeeded: '所需攻击次数', exposure: '地形伤害',
  loss: '预计战损', reward: '基础金币', above: '目标在上层', hasWater: '持有圣水',
  visibleDoors: '可接触的门数', visibleGems: '可接触的宝石数', visibleKeys: '可接触的钥匙数',
  visiblePotions: '可接触的药水数', fight: '战斗', door: '开门', collect: '拾取', potion: '药水',
  event: '事件', hazard: '危险地形', tool: '道具', stair: '楼梯', water: '使用圣水', shop: '商店',
  near: '相邻', outer: '距离两格', reachable: '安全可达格', space: '空地', enemy: '敌人',
  loot: '物品', key: '钥匙', breakable: '可破墙', lava: '岩浆', other: '其他障碍',
  up: '上', down: '下', left: '左', right: '右'
};
const labels = {goal: '目标', type: '动作类别', target: '交互对象', use: '使用道具', last: '上次交互',
  after: '上次对象', used: '上次道具', approach: '进入方向', facing: '当前朝向'};
function fieldName(field) {
  const [group, name] = field.split('.');
  if (!name) return meaning[group] || group;
  const subject = meaning[name] || name;
  return labels[group] ? `${labels[group]}为${subject}` : `${meaning[group]}的${subject}数`;
}
function actionName(action) {
  const name = action.kind === 'shop' ? `购买${meaning[action.category]}` : action.item || action.id || action.category;
  const target = action.floor ? ` ${action.floor} (${action.x},${action.y})` : '';
  return (meaning[name] || name) + target;
}
function pathText(conditions) {
  const bounds = new Map();
  for (const {field, value, operator, limit} of conditions) {
    const pair = bounds.get(field) || {lower: -Infinity, upper: Infinity, value};
    if (operator === '>') pair.lower = Math.max(pair.lower, limit);
    else pair.upper = Math.min(pair.upper, limit);
    bounds.set(field, pair);
  }
  return [...bounds].map(([field, {lower, upper, value}]) => {
    if (labels[field.split('.')[0]]) return (value ? '' : '非：') + fieldName(field);
    const low = Number.isFinite(lower) ? `${lower} < ` : '';
    const high = Number.isFinite(upper) ? ` ≤ ${upper}` : '';
    return `${low}${fieldName(field)}(${value})${high}`;
  }).join('；');
}
function explainRule(decisions, step) {
  if (!Number.isInteger(step) || step < 1 || step > decisions.length) throw Error('Step outside plan');
  const entry = decisions[step - 1];
  const lines = [`第 ${step} 步：${actionName(entry.action)}`];
  for (const choice of [entry.toolDecision, entry].filter(Boolean)) {
    if (choice.rule === 'free-pickup') lines.push('安全可达，无消耗、剧情标志不变、可返回。直接拾取，不查树。');
    else if (choice.rule === 'only-option') lines.push('生成器只给出一个候选，不查树。');
    else {
      const title = choice === entry.toolDecision ? '选道具' : entry.toolDecision ? '选位置' : '选动作';
      lines.push(`${title}：按估算代价排序，跳过 ${choice.skipped} 个候选。`);
      if (choice.rejected) {
        const split = choice.conditions.findIndex((test, index) => test.operator !== choice.rejected.conditions[index]?.operator);
        if (split >= 0) {
          const test = choice.conditions[split], other = choice.rejected.conditions[split];
          lines.push(`与 ${actionName(choice.rejected.action)} 首次分叉：${fieldName(test.field)}，选中值 ${test.value}，对照值 ${other.value}，阈值 ${test.limit}。`);
        }
      }
      lines.push(`命中条件：${pathText(choice.conditions)}`);
    }
  }
  const changes = Object.entries(entry.changes).map(([field, delta]) => `${fieldName(field)}${delta > 0 ? '+' : ''}${delta}`);
  lines.push('实际资源变化：' + (changes.join('，') || '无'));
  if (entry.space) {
    const {tiles, opened, closed, targets} = entry.space;
    lines.push(`地图图层变化：${tiles.length} 处。安全可达范围：新增 ${opened.length} 格，失去 ${closed.length} 格。`);
    if (targets) {
      for (const [label, points] of [['新增候选', targets.added], ['移出候选', targets.removed]]) {
        if (!points.length) continue;
        const preview = points.slice(0, 5).map(actionName).join('、');
        lines.push(`${label}（${points.length}）：${preview}${points.length > 5 ? '…' : ''}`);
      }
    }
  }
  if (entry.navigation) lines.push(`导航：改从${meaning[entry.navigation.dir]}向进入，少走 ${entry.navigation.saved} 步。`);
  return lines.join('\n');
}
if (require.main === module) {
  const fs = require('node:fs'), path = require('node:path');
  const [file, number] = process.argv.slice(2);
  if (!file || !number) throw Error('Usage: npm run explain -- <RESULT.json|DECISIONS.json> <step>');
  const decisions = path.join(path.dirname(file), 'DECISIONS.json');
  console.log(explainRule(JSON.parse(fs.readFileSync(decisions)), Number(number)));
}
module.exports = {explainRule};
