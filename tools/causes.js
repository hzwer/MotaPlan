'use strict';
const fs = require('node:fs');
const {GameAdapter} = require('../strategy/game');
const {opportunities, targetFor} = require('../strategy/candidates');

function apply(policy, game, action) {
  const before = game.clone(false);
  policy.apply(game, action);
  if (!policy.valid(before, game)) throw Error('Invalid transition');
}

function withoutStep(policy, game, nodes, start, end, observe) {
  for (let index = start + 1; index <= end; index++) {
    const node = nodes[index];
    const present = observe(policy, game).targets.has(node.key);
    if (index === end) return {status: present ? 'still-candidate' : 'missing-candidate'};
    if (!present) return {status: 'inconclusive', blockedAt: node.step, reason: 'Missing intermediate candidate'};
    try {
      apply(policy, game, node.action);
    } catch (error) {
      if (error instanceof TypeError || error instanceof ReferenceError) throw error;
      return {status: 'inconclusive', blockedAt: node.step, reason: error.message};
    }
  }
}

function analyze(policy, game, decisions, window = 16, observe = opportunities) {
  const nodes = decisions.map(({action}, index) => {
    const target = targetFor(action);
    return {step: index + 1, action, target, key: JSON.stringify(target)};
  });
  const edges = [], introduced = new Map(), checkpoints = new Map();
  let current = observe(policy, game).targets;
  for (const [index, node] of nodes.entries()) {
    if (!current.has(node.key)) throw Error(`Recorded target not found at step ${node.step}`);
    const source = introduced.get(node.key);
    if (checkpoints.has(source)) {
      const result = withoutStep(policy, checkpoints.get(source).clone(false), nodes, source, index, observe);
      edges.push({from: source + 1, to: node.step, ...result});
    }
    checkpoints.delete(index - window);
    const before = game.clone(false);
    policy.apply(game, node.action);
    if (!policy.valid(before, game)) throw Error(`Invalid baseline at step ${node.step}`);
    const next = observe(policy, game).targets;
    for (const key of next.keys()) {
      if (current.has(key)) continue;
      introduced.set(key, index);
      checkpoints.set(index, before);
    }
    current = next;
  }
  return {window, nodes: nodes.map(({step, target}) => ({step, target})), edges};
}

if (require.main === module) {
  const [file, count = '32'] = process.argv.slice(2);
  const limit = Number(count);
  if (!file || !Number.isSafeInteger(limit) || limit < 1) {
    throw Error('Usage: node tools/causes.js <DECISIONS.json> [steps]');
  }
  const decisions = JSON.parse(fs.readFileSync(file, 'utf8')).slice(0, limit);
  const policy = new GameAdapter();
  const graph = analyze(policy, new policy.engine.MotaGame(false), decisions);
  console.log(JSON.stringify(graph, null, 2));
}

module.exports = {analyze};
