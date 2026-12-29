'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {CasePolicy} = require('../opening/policy');
const features = require('../opening/features');
const {describe} = require('./audit');
const {pickupFor} = require('../opening/pickup');

function score(policy, game, before, neighbors, action, after) {
  const {schema, vectors, weights} = policy.caseModel;
  const raw = features.vector(policy, game, action, after, schema, before);
  const query = policy.transform(raw);
  let distance = Infinity, prototype;
  for (const {i: index} of neighbors) {
    const cost = policy.distance(query, vectors[index]);
    if (cost < distance) {
      distance = cost;
      prototype = index;
    }
  }
  const costs = query.map((value, index) => {
    const delta = value - vectors[prototype][index];
    return delta * delta * weights[index] / query.length;
  });
  return {action, distance, prototype, costs, raw, effect: describe(policy.caseModel, query)};
}

function contrast(model, chosen, other) {
  const {names} = model.schema;
  const fields = names.map((name, index) => ({
    name, chosen: chosen.raw[index], other: other.raw[index],
    advantage: other.costs[index] - chosen.costs[index]
  })).filter(field => field.advantage !== 0);
  return fields.sort((left, right) => Math.abs(right.advantage) - Math.abs(left.advantage));
}

function explain(policy, plan, step) {
  if (!Number.isInteger(step) || step < 1 || step > plan.length) throw Error('Step outside opening plan');
  const game = new policy.engine.MotaGame(false);
  for (const action of plan.slice(0, step - 1)) policy.applySearch(game, action);
  if (game.flags.f10_win) throw Error('Not a first-region decision');
  const recorded = plan[step - 1];
  if (recorded.rule === 'free-pickup') {
    const pickup = pickupFor(policy, game);
    if (!pickup || ['floor', 'x', 'y', 'id'].some(name => pickup.action[name] !== recorded[name]))
      throw Error('Pickup does not match replay');
    const changes = ['hp', 'atk', 'def'].filter(name => pickup.after[name] !== game[name])
      .map(name => `${name} ${game[name]} → ${pickup.after[name]}`);
    if (pickup.after.items[recorded.id] !== game.items[recorded.id])
      changes.push(`${recorded.id} ${game.items[recorded.id] || 0} → ${pickup.after.items[recorded.id]}`);
    return {pickup: changes.join('、')};
  }
  const before = features.state(policy, game, policy.caseModel.schema);
  const neighbors = policy.nearestState(game);
  const progress = policy.progressKey(game);
  const candidates = new Map();
  const key = action => JSON.stringify([action.kind, action.floor, action.x, action.y,
    action.choices, action.item, action.frontier?.dir]);
  for (const action of policy.choices(game, neighbors)) {
    const after = game.clone(false);
    try { policy.applySearch(after, action); } catch { continue; }
    if (!policy.valid(game, after) || policy.progressKey(after) === progress) continue;
    const state = policy.key(after) + ':' + after.hp;
    const entry = score(policy, game, before, neighbors, action, after);
    const previous = candidates.get(state);
    if (!previous || key(action) === key(recorded) ||
        (key(previous.action) !== key(recorded) && entry.distance < previous.distance)) candidates.set(state, entry);
  }
  const distinct = [...candidates.values()];
  const chosen = distinct.find(entry => key(entry.action) === key(recorded));
  if (!chosen || chosen.prototype !== recorded.statisticalIntent?.prototype ||
      chosen.distance !== recorded.statisticalIntent.distance) throw Error('Plan and model do not match');
  const other = distinct.filter(entry => entry !== chosen).sort((left, right) => left.distance - right.distance)[0];
  return {chosen, other, count: distinct.length, lookahead: recorded.lookahead,
    fields: other ? contrast(policy.caseModel, chosen, other) : []};
}

function summary(entry) {
  const {action, effect, distance, prototype} = entry;
  const labels = ['生命', '攻击', '防御', '金币', '黄钥匙', '蓝钥匙', '红钥匙', '可达格'];
  const values = [effect.hp, effect.attack, effect.defense, effect.gold, ...effect.keys, effect.newTiles];
  const changes = values.map((value, index) => value ? `${labels[index]}${value > 0 ? '+' : ''}${value}` : '').filter(Boolean);
  const location = action.floor ? ` ${action.floor} (${action.x},${action.y})` : '';
  const choices = action.choices?.length ? ` 选项 ${action.choices.join('/')}` : '';
  return `${action.id || action.item || action.kind}${location}${choices}｜${changes.join('、') || '面板无变化'}｜原型 ${prototype}，距离 ${distance.toPrecision(6)}`;
}

function tieReason(lookahead) {
  if (!lookahead) return '没有前瞻记录，不能仅凭距离解释选择。';
  const {probes, winner} = lookahead;
  let tied = probes;
  for (const [metric, label] of [['openings', '远处新通路'], ['steps', '可继续匹配的步数'],
    ['loss', '累计距离'], ['keys', '剩余黄钥匙'], ['hp', '剩余生命']]) {
    const values = tied.map(probe => probe[metric]);
    tied = tied.filter(probe => probe[metric] === probes[winner][metric]);
    if (tied.length === 1) return `前瞻以${label}区分：${values.join(' / ')}，选中 ${probes[winner][metric]}。`;
  }
  return '前瞻后仍并列，沿用生命值和候选顺序。';
}

if (require.main === module) {
  const [file, number] = process.argv.slice(2);
  if (!file || !number) throw Error('Usage: npm run explain -- <opening/RESULT.json> <step>');
  const policy = new CasePolicy({model: process.env.MOTA_MODEL || path.join(__dirname, '../model/cases.json')});
  const {plan} = JSON.parse(fs.readFileSync(file)).checkpoint;
  const {chosen, other, count, fields, lookahead, pickup} = explain(policy, plan, Number(number));
  if (pickup) return console.log(`第 ${number} 步，免费拾取：${pickup}。无损耗、剧情标志不变、可安全返回，不查询原型。`);
  console.log(`第 ${number} 步，${count} 种不同后继状态，距离越小越好。`);
  console.log('选中：' + summary(chosen));
  if (!other) return console.log('只有一种可行结果。');
  console.log('对照：' + summary(other));
  if (other.distance === chosen.distance) {
    console.log('距离并列。' + tieReason(lookahead));
  } else if (other.distance < chosen.distance) {
    console.log('对照的局部距离更小；这里不复现跨步去重和搜索预算。');
  }
  if (fields.length) console.log('主要分差（选中值 / 对照值；正值支持选中，负值支持对照）：');
  for (const field of fields.slice(0, 4)) {
    console.log(`${field.name}  ${field.chosen} / ${field.other}  ${field.advantage.toPrecision(5)}`);
  }
}
module.exports = {explain, contrast, tieReason};
