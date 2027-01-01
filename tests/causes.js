'use strict';
const assert = require('node:assert/strict');
const {analyze} = require('../tools/causes');
const {targetFor} = require('../strategy/candidates');

const decisions = ['first', 'second', 'target'].map(id => ({action: {category: 'event', id}}));
const policy = {
  apply(game, action) { game[action.id] = true; },
  valid() { return true; }
};

function sample(secondNeedsFirst, alternate, window = 16) {
  const game = {clone() { return {...this}; }};
  function observe(adapter, state) {
    const targets = new Map();
    for (const {action} of decisions) {
      if (action.id === 'second' && secondNeedsFirst && !state.first) continue;
      if (action.id === 'target' && !state.first && !(alternate && state.second)) continue;
      const target = targetFor(action);
      targets.set(JSON.stringify(target), target);
    }
    return {targets};
  }
  return analyze(policy, game, decisions, window, observe).edges;
}

assert.deepEqual(sample(false, false), [{from: 1, to: 3, status: 'missing-candidate'}]);
assert.deepEqual(sample(false, true), [{from: 1, to: 3, status: 'still-candidate'}]);
assert.deepEqual(sample(false, false, 1), []);
const blocked = sample(true, false);
assert.equal(blocked[1].status, 'inconclusive');
assert.equal(blocked[1].blockedAt, 2);
assert.deepEqual(targetFor({kind: 'tool', category: 'tool', item: 'rope', floor: 'hall', x: 1, y: 2}),
  {category: 'tool', item: 'rope'});
console.log('Checked skipped actions, alternate sources and blocked intermediate steps');
