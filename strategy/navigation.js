'use strict';
const {stateKey} = require('./game');

function shorterApproach(policy, game, action) {
  const {floor, x, y, category, frontier} = action;
  if (!frontier || frontier.hasEv || game.floorId !== floor ||
      !['fight', 'collect', 'potion'].includes(category) || game.isNoPass(x, y)) return null;
  const direct = game.findPath(x, y, {allowZoneDmg: false});
  const original = game.findPath(frontier.ax, frontier.ay, {allowZoneDmg: false});
  if (!direct?.length || !original || direct.length >= original.length + 1) return null;
  const dir = direct.at(-1);
  const {dx, dy} = policy.engine.DIRS.find(entry => entry.name === dir);
  return {action: {...action, frontier: {...frontier, ax: x - dx, ay: y - dy, dir}},
    saved: original.length + 1 - direct.length};
}

function shorten(policy, plan, expected) {
  const game = new policy.engine.MotaGame(true);
  const revised = [], savings = [];
  for (const action of plan) {
    let option = shorterApproach(policy, game, action);
    if (option) {
      const original = game.clone(false), alternate = game.clone(false);
      policy.apply(original, action);
      policy.apply(alternate, option.action);
      if (revised.length + 1 < plan.length) alternate.dir = original.dir;
      if (stateKey(alternate) !== stateKey(original)) option = null;
    }
    const selected = option?.action || action;
    if (option) savings.push({index: revised.length, saved: option.saved, dir: selected.frontier.dir});
    policy.apply(game, selected);
    revised.push(selected);
  }
  if (stateKey(game) !== stateKey(expected)) return {game: expected, plan, savings: []};
  return {game, plan: revised, savings};
}
module.exports = {shorten, shorterApproach};
