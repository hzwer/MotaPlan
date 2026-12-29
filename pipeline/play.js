'use strict';
const path = require('node:path');
const {GameAdapter, snapshot} = require('../strategy/game');
const {routeGoals} = require('../strategy/objectives');
const {shorten} = require('../strategy/navigation');
const {decide} = require('../strategy/decide');
const {save} = require('./artifacts');
const mode = process.env.MOTA_POLICY || 'tree';
if (!['tree', 'sine'].includes(mode)) throw Error('MOTA_POLICY must be tree or sine');
const model = mode === 'sine' ? require('../strategy/sine') : require('../model/policy.json');

function generate(policy, game, goal, folder, plan, decisions) {
  const stats = {free: 0, forced: 0, ranked: 0, tools: 0};
  while (!game.flags.won && plan.length < 2000) {
    const decision = decide(policy, game, goal, model, plan.at(-1));
    const before = game.clone(false);
    policy.apply(game, decision.action);
    if (!policy.valid(before, game)) throw Error('Invalid action');
    plan.push(decision.action);
    if (decision.rule === 'free-pickup') stats.free++;
    else if (decision.rule === 'only-option') stats.forced++;
    else stats.ranked++;
    if (decision.toolDecision) stats.tools++;
    const changes = {};
    for (const field of ['hp', 'atk', 'def', 'money']) {
      if (game[field] !== before[field]) changes[field] = game[field] - before[field];
    }
    for (const [item, value] of Object.entries(game.items)) {
      if (value !== before.items[item]) changes[item] = value - (before.items[item] || 0);
    }
    decisions.push({...decision, changes});
    if (plan.length % 50 === 0) save(path.join(folder, 'PROGRESS.json'), {goal, steps: plan.length, state:snapshot(game)});
  }
  if (!game.flags.TE || !game.flags.won || game.hp <= 0) throw Error('No living true ending');
  const output = routeGoals.includes(goal) ? shorten(policy, plan, game) : {game, plan, savings: []};
  for (const {index, saved, dir} of output.savings) decisions[index].navigation = {saved, dir};
  stats.savedMoves = output.savings.reduce((sum, entry) => sum + entry.saved, 0);
  save(path.join(folder, 'route.h5route.json'), output.game.exportH5Route());
  return {stats, checkpoint: {state: snapshot(output.game), plan: output.plan}};
}

function play(id, goal, folder) {
  const policy = new GameAdapter();
  const game = new policy.engine.MotaGame(true);
  const plan = [], decisions = [];
  const began = Date.now();
  try {
    const result = generate(policy, game, goal, folder, plan, decisions);
    const summary = {id, goal, status: 'planning-engine-te', elapsed: (Date.now() - began) / 1000};
    if (mode === 'sine') summary.policy = mode;
    save(path.join(folder, 'DECISIONS.json'), decisions);
    save(path.join(folder, 'RESULT.json'), {...summary, ...result});
    save(path.join(folder, 'COMPLETE.json'), summary);
  } catch (error) {
    save(path.join(folder, 'DECISIONS.json'), decisions);
    save(path.join(folder, 'FAILURE.json'), {goal, error: error.message, steps: plan.length, state: snapshot(game)});
    throw error;
  }
}

module.exports = {play};
