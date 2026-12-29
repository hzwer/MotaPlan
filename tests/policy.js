'use strict';
const assert = require('node:assert/strict');
const {evaluate} = require('../strategy/decide');
const {shorterApproach} = require('../strategy/navigation');
const {explainRule} = require('../tools/explain');
const policy = require('../model/policy.json');

assert.deepEqual(Object.keys(policy).sort(), ['root', 'rules']);
assert.equal(policy.root, policy.rules.length - 1);
const visited = new Set();
function visit(index) {
  if (visited.has(index)) return;
  visited.add(index);
  const row = policy.rules[index];
  assert.equal(row.length, 4);
  const [name, threshold, low, high] = row;
  assert.doesNotMatch(name, /^(?:x|y|floor|floorId|step|index|turn|route|position|seed)$|MT\d+/);
  assert.ok(Number.isFinite(threshold));
  assert.notEqual(low, high);
  for (const child of [low, high]) {
    if (child === 'accept' || child === 'skip') continue;
    assert.ok(Number.isInteger(child) && child >= 0 && child < index);
    visit(child);
  }
}
visit(policy.root);
assert.equal(visited.size, policy.rules.length);
const example = {root: 0, rules: [['loss', 10, 'accept', 'skip']]};
assert.equal(evaluate(example, {loss: 10}).accept, true);
assert.equal(evaluate(example, {loss: 11}).accept, false);
const decisions = [{rule: 'tree', skipped: 1, action: {id: 'bat'}, changes: {hp: -10},
  conditions: evaluate(example, {loss: 10}).conditions,
  rejected: {action: {id: 'skeleton'}, conditions: evaluate(example, {loss: 11}).conditions}}];
assert.match(explainRule(decisions, 1), /首次分叉：预计战损，选中值 10，对照值 11/);
assert.throws(() => explainRule(decisions, 0));
const game = {floorId: 'room', isNoPass: () => false,
  findPath: col => col === 2 ? ['right'] : ['up', 'left']};
const action = {category: 'fight', floor: 'room', x: 2, y: 1, frontier: {ax: 3, ay: 1, dir: 'left'}};
const engine = {DIRS: [{name:'right', dx:1, dy:0}]};
assert.equal(shorterApproach({engine}, game, action).saved, 2);
assert.equal(shorterApproach({engine}, game, {...action, category:'event'}), null);
assert.equal(shorterApproach({engine}, game, {...action, floor:'elsewhere'}), null);
console.log(`Checked ${visited.size} reachable decision nodes, explanations and navigation`);
