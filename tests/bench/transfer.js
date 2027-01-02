'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {observe, select, combatPhase, canRetry, shopChoice, transferProtocol} = require('../../bench/transfer');
const {roster, tower, shopActions} = require('../../bench/strategy/towers');
const {describe} = require('../../strategy/features');
const {FloorMemory} = require('../../bench/strategy/floor-memory');
const {placements} = require('../../bench/unlock');

const floorId = 'wide';
const width = 17, height = 2;
const floor = {width, height};
const hero = {hp: 20, atk: 4, def: 3, money: 0, loc: {x: 14, y: 0, direction: 'right'}, items: {keys: {}}};
const blocks = {
  '15,0': {event: {id: 'yellowDoor', trigger: 'openDoor', noPass: true}},
  '16,1': {event: {id: 'redGem', cls: 'items'}},
  '13,0': {event: {id: 'testEnemy', cls: 'enemys'}}
};
global.core = {
  status: {hero, floorId}, floors: {[floorId]: floor}, floorIds: [floorId],
  material: {enemys: {testEnemy: {hp: 10, atk: 5, def: 1}}},
  enemys: {getDamage: () => hero.hp}, getFlag: () => 0, noPass: () => false,
  canMoveHero: () => true, getBlock: (col, row) => blocks[`${col},${row}`]
};
const view = observe();
delete global.core;
assert.deepEqual(view.targets.map(target => target.id), ['redGem']);
const attempts = new Map();
const {action} = select(view, null, attempts);
assert.deepEqual(action.path, ['down', 'right', 'right']);
attempts.set(action.key, 2);
assert.equal(select(view, null, attempts), null);
const policy = {engine: {FLOORS_BASE: {wide: floor}}, nav: {FLOOR_IDX: {wide: 0}}};
const game = {...view, getTileCheckDamage: () => 0, getBlockInfo: () => null};
const facts = describe(policy, game, {bounds: floor, reachable: {wide: view.mask}},
  {highest: 0, level: 0, state: {}}, action);
assert.equal(facts['near.reachable'], 1);
assert.equal(facts['near.space'], 1);
assert.equal(facts['outer.reachable'], 1);

const panel = {started: true, locked: true, battlePanel: true, sameEnemy: true};
assert.equal(combatPhase(panel), 'confirm');
assert.equal(combatPhase({...panel, event: 'sleep'}), 'waiting');
assert.equal(combatPhase({...panel, battlePanel: false}), 'waiting');
assert.equal(combatPhase({...panel, locked: false}), 'unchanged');
assert.equal(combatPhase({...panel, locked: false, sameEnemy: false}), 'finished');
assert.equal(combatPhase({...panel, outcome: true}), 'terminal');
const before = {count: 12, hp: 100, x: 2, y: 4};
const idle = {inputs: 12, hp: 100, x: 2, y: 4, sameEnemy: true};
assert.ok(canRetry(idle, before));
for (const change of [{inputs: 13}, {hp: 99}, {x: 3}, {y: 5}, {sameEnemy: false}, {battlePanel: true},
  {moving: true}, {outcome: true}, {event: 'choices'}, {locked: true}, {started: true}]) {
  assert.ok(!canRetry({...idle, ...change}, before));
}

const money = {text: '如果你有25个金币', labels: ['生命+800', '攻击+4', '防御+4', '离开'], money: 25};
const gemMerchant = {id: 'woman', floor: 'main5'};
const [offer] = shopActions(tower('xinxin'), gemMerchant);
const gemMenu = {labels: ['要！', '离开'], text: '我这里有两颗红宝石，\n$40卖给你吧', money: 40};
assert.deepEqual(shopChoice(offer, gemMenu), {currency: 'money', cost: 40, gain: 4, index: 0, exit: 1, buy: true});
assert.equal(shopChoice(offer, {...gemMenu, money: 39}).buy, false);
assert.throws(() => shopChoice(offer, {...gemMenu, labels: ['离开', '要！']}), /single offer/);
assert.equal(shopActions(tower('xinxin'), {...gemMerchant, floor: 'main0'})[0].kind, undefined);
assert.equal(shopActions(tower('24'), gemMerchant)[0].kind, undefined);
const keyMenu = {labels: ['购买1把黄钥匙（10）', '购买1把蓝钥匙（50）', '购买1把红钥匙（100）', '离开'], money: 22};
const trader = {floor: 'MT5', id: 'trader'};
const trades = shopActions(tower('24'), trader);
assert.deepEqual(trades.map(action => shopChoice(action, keyMenu).buy), [true, false, false]);
assert.equal(shopChoice(trades[0], keyMenu).cost, 10);
assert.deepEqual(shopActions(tower('24'), {...trader, floor: 'MT12'}), [{id: 'trader', floor: 'MT12'}]);
assert.deepEqual(shopActions(tower('51'), trader), [trader]);
const defense = {id: 'moneyShop', category: 'def'};
assert.deepEqual(shopChoice(defense, money), {currency: 'money', cost: 25, gain: 4, index: 2, exit: 3, buy: true});
assert.equal(shopChoice(defense, {...money, money: 24}).buy, false);
assert.throws(() => shopChoice(defense, {...money, text: ''}), /price/);
assert.throws(() => shopChoice(defense, {...money, labels: ['防御+4']}), /choices/);
const experience = {labels: ['提升一级（100）', '增加攻击5（30）', '增加防御5（30）', '离开'], experience: 30};
const pink = {labels: ['提升1个等级(Exp70)', '增加1点攻击力(Exp20)', '增加2点防御力(Exp20)', '离开'], experience: 20};
const [attackAction, defenseAction] = shopActions(tower('xinxin'), {id: 'pinkShop'});
assert.equal(shopChoice(attackAction, pink).gain, 1);
assert.deepEqual(shopChoice(defenseAction, pink),
  {currency: 'experience', cost: 20, gain: 2, index: 2, exit: 3, buy: true});
assert.equal(shopChoice(defenseAction, {...pink, experience: 19, money: 100}).buy, false);
assert.deepEqual(shopChoice({id: 'expShop', category: 'atk'}, experience),
  {currency: 'experience', cost: 30, gain: 5, index: 1, exit: 3, buy: true});
const blueShop = {text: '给我  20  个金币', labels: ['增加500点体力', '增加3点攻击力', '增加3点防御力', '离开'], money: 22};
assert.deepEqual(shopChoice({id: 'blueShop', category: 'hp'}, blueShop),
  {currency: 'money', cost: 20, gain: 500, index: 0, exit: 3, buy: true});

const memory = new FloorMemory();
const low = {floorId: 'low', hp: 10};
const high = {floorId: 'high', hp: 10};
const up = {key: 'low:up', category: 'stair'};
const down = {key: 'high:down', category: 'stair'};
const pickup = {category: 'collect'};
assert.deepEqual(memory.options(low, null, [up]), [up]);
assert.deepEqual(memory.options(high, up, [down]), [down]);
assert.deepEqual(memory.options(low, down, [up]), []);
assert.deepEqual(memory.options(low, pickup, [up]), []);
assert.deepEqual(memory.options({...low, items: {blueKey: 1}}, pickup, [up]), [up]);
assert.deepEqual(memory.options(high, up, [pickup, down]), [pickup]);

const corridor = {width: 3, height: 2, x: 0, y: 0, mask: [1, 1, 0, 0, 0, 0],
  blocks: {'2,0': {canBreak: true}, '0,1': {id: 'steelWall'}}};
assert.deepEqual(placements(corridor), [
  {x: 1, y: 0, path: ['right'], dir: 'right', col: 2, row: 0}
]);
assert.deepEqual(placements({...corridor, mask: [1, 0, 0, 0, 0, 0]}), []);

if (process.argv[2]) {
  const folder = process.argv[2];
  const archived = process.argv.includes('--archived');
  const selected = process.argv.slice(3).filter(name => name !== '--archived');
  if (archived && selected.length) throw Error('Archived runs require a complete ten-tower record');
  const read = name => JSON.parse(fs.readFileSync(path.join(folder, `${name}.json`)));
  const names = roster();
  assert.ok(selected.every(name => names.includes(name)));
  const first = read(selected[0] || names[0]);
  const protocol = selected.length ? first.protocol : fs.readFileSync(path.join(folder, 'COMPLETE'), 'utf8').trim();
  const baseline = protocol === 'effd1f4f23db4c8d284876a2b8ea2a253324143b7fef6916fd15fd7e0f2bd418';
  const adapted = protocol === 'ab65d12f7e7ddf6a7b2807cfa0b7705ab3a527fe00cde49d572a9b97d3320a8b';
  assert.match(protocol, /^[a-f0-9]{64}$/);
  if (!baseline && !adapted && !archived) {
    assert.equal(transferProtocol(first.options), protocol);
  }
  for (const name of selected.length ? selected : names) {
    const report = read(name);
    assert.equal(report.protocol, protocol);
    assert.equal(report.name, name);
    assert.deepEqual(report.options, first.options);
    assert.deepEqual(report.limits, baseline ? {actions: 120, seconds: 90} : {actions: 120});
    assert.ok(report.steps.length > 0 && report.steps.length <= report.limits.actions, name);
    assert.equal(report.tree + report.fallback, report.steps.length);
    assert.equal(report.steps.filter(step => step.rule === 'tree').length, report.tree);
    assert.equal(report.floors[0].at, 0);
    for (const [index, step] of report.steps.entries()) {
      assert.equal(step.floorId, report.floors.findLast(entry => entry.at <= index).floorId);
      assert.ok(step.path.length && step.path.every(dir => ['left', 'up', 'right', 'down'].includes(dir)));
      if (baseline) continue;
      if (step.category === 'fight' && ['24', 'xinxin'].includes(name)) {
        assert.ok(step.effect.inputs > 0);
        assert.ok([0, 1, 2, 3].includes(step.effect.confirmations));
      }
      if ((name === '24' && ['moneyShop', 'expShop'].includes(step.id)) ||
          (name === 'xinxin' && step.id === 'blueShop' && step.effect) || step.effect?.currency) {
        const {currency, cost, gain, balance, value, buy} = step.effect;
        if (currency === 'money') assert.equal(balance, step.money - (buy ? cost : 0));
        assert.equal(value, (step.effect.before ?? step[step.category]) + (buy ? gain : 0));
      }
    }
    console.log(name, [...new Set(report.floors.map(entry => entry.floorId))].join(','),
      report.tree, report.fallback, report.stop);
  }
}
console.log('Checked transfer navigation, feature bounds and repeated actions');
