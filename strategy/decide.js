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

function decide(policy, game, goal, model, previous) {
  const pickup = pickupFor(policy, game);
  if (pickup) return {action: pickup.action, rule: 'free-pickup'};
  const {actions, access} = available(policy, game);
  const profile = routeGoals.includes(goal) ? 'conservation' : goal;
  const frame = context(policy, game, profile, access, previous);
  function select(options) {
    // Look ahead one legal option: a lone survivor must bypass the classifier.
    let action = options.next().value;
    const second = options.next().value;
    if (action && !second) return {action, rule: 'only-option'};
    let rejected, skipped = 0;
    while (action) {
      const facts = describe(policy, game, access, frame, action);
      const {accept, conditions, rule = 'tree'} = typeof model === 'function' ? model(facts) : evaluate(model, facts);
      if (accept) return {action, rule, conditions, skipped, rejected};
      if (!rejected) rejected = {action, conditions};
      skipped++;
      action = skipped === 1 ? second : options.next().value;
    }
    throw Error(`No accepted candidate among ${skipped} options`);
  }
  const decision = select(ordered(policy, game, actions).values());
  if (decision.action.kind !== 'tool') return decision;
  const site = select(placements(policy, game, access, decision.action.item));
  return {...site, toolDecision: decision};
}
module.exports = {decide, evaluate};
