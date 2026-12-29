'use strict';
const {available, placements} = require('./candidates');
const {context, ordered, describe} = require('./features');
const {pickupFor} = require('./pickup');
const {routeGoals} = require('./objectives');

function evaluate(tree, facts) {
  const conditions = [];
  let node = tree.root;
  while (Number.isInteger(node)) {
    const [field, limit, low, high] = tree.rules[node];
    const value = facts[field] || 0;
    conditions.push({node, field, value, operator: value <= limit ? '<=' : '>', limit});
    node = value <= limit ? low : high;
  }
  return {accept: node === 'accept', conditions};
}

function decide(policy, game, goal, tree, previous) {
  const pickup = pickupFor(policy, game);
  if (pickup) return {action: pickup.action, rule: 'free-pickup'};
  const {actions, access} = available(policy, game);
  const profile = routeGoals.includes(goal) ? 'conservation' : goal;
  const frame = context(policy, game, profile, access, previous);
  function select(options) {
    let rejected;
    const sorted = ordered(policy, game, options);
    for (const [index, action] of sorted.entries()) {
      if (sorted.length === 1) return {action, rule: 'only-option'};
      const facts = describe(policy, game, access, frame, action);
      const {accept, conditions} = evaluate(tree, facts);
      if (accept) return {action, rule: 'tree', conditions, skipped: index, rejected};
      if (!rejected) rejected = {action, conditions};
    }
    throw Error(`No accepted candidate among ${sorted.length} options`);
  }
  const decision = select(actions);
  if (decision.action.kind !== 'tool') return decision;
  const site = select(placements(policy, game, access, decision.action.item));
  return {...site, toolDecision: decision};
}
module.exports = {decide, evaluate};
