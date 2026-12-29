'use strict';
const assert = require('node:assert/strict');
const {decide} = require('../strategy/decide');
const {explainRule} = require('../tools/explain');
const classify = require('../strategy/sine');

// Two real candidates, with absent fields deliberately left sparse.
const take = {attack: 100, defense: 100, downFloorDistance: 5, exits: 5, floorGap: 2,
  healthBand: 10, localArea: 35, 'near.reachable': 1, 'outer.reachable': 1,
  'outer.space': 2, safeArea: 52, travel: 5, upFloorDistance: 7};
const skip = {attack: 10, blue: 1, defense: 10, downFloorDistance: 7, exits: 9, healthBand: 9,
  localArea: 43, loss: 112, 'near.reachable': 1, 'outer.reachable': 2, 'outer.space': 1,
  reward: 3, safeArea: 94, travel: 4, upFloorDistance: 13, yellow: 5};
const chosen = classify(take), rejected = classify(skip);
assert.ok(chosen.conditions[0].value > 0);
assert.ok(rejected.conditions[0].value < 0);
assert.deepEqual(classify(take), chosen);
const entry = {...chosen, action: {id: 'yellowKey'}, changes: {}, skipped: 1,
  rejected: {...rejected, action: {id: 'bat'}}};
assert.match(explainRule([entry], 1), /正弦模型得分/);

function tool(legal, accept, item = 'pickaxe') {
  const probes = [], queries = [];
  const mask = new Uint8Array(169);
  for (let x = 1; x <= 5; x++) mask[13 + x] = 1;
  const game = {x: 3, y: 1, floorId: 'room', flags: {f10_win: true, magicImmune: true},
    items: {[item]: 1}, hp: 10, money: 0, fgmaps: {}, clone() { return {...this}; },
    getTileCheckDamage: () => 0, getBlockInfo: (x, y) => x === 3 && y === 2 ? {id: 'lava'} : null};
  const policy = {engine: {FLOORS_BASE: {room: {}}, DIRS: [{dx: 0, dy: 1}]},
    nav: {FLOOR_IDX: {room: 0}}, access: () => ({frontier: [], reachable: {room: mask}}),
    use(probe) {
      assert.notEqual(probe, game);
      probes.push(probe.x);
      if (!legal.includes(probe.x)) throw Error('Cannot use here');
    }};
  const choice = decide(policy, game, 'hp', facts => {
    queries.push(facts.travel);
    return {accept: accept(queries.length), conditions: []};
  });
  assert.equal(game.x, 3);
  return [choice.action.x, choice.rule, choice.skipped, probes, queries];
}
assert.deepEqual(tool([1, 2, 4, 5], () => true), [2, 'tree', 0, [3, 2, 4], [1]]);
assert.deepEqual(tool([1, 2, 4, 5], i => i === 3), [1, 'tree', 2, [3, 2, 4, 1], [1, 1, 2]]);
assert.deepEqual(tool([5], assert.fail), [5, 'only-option', undefined, [3, 2, 4, 1, 5], []]);
assert.deepEqual(tool([3], assert.fail, 'snow'), [3, 'only-option', undefined, [3], []]);
assert.throws(() => tool([], assert.fail), /among 0 options/);
assert.throws(() => tool([1, 4], () => false), /among 2 options/);
