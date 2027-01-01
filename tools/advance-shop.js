'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {unpack, replay, resume, improve} = require('./refine');
const root = path.resolve(process.env.MOTA_GAME || 'game-delivery');
const {decode} = require(path.join(root, 'codec.js'));
const {navigateTo} = require(path.join(root, 'frontier.js'));

function candidates(trace) {
  const shops = trace.events.filter(event => event.purchase && event.cost > 0);
  const plans = [];
  for (const [index, shop] of shops.entries()) {
    const previous = shops[index - 1];
    if (!previous) continue;
    const interval = trace.events.filter(event => event.index > previous.index && event.index < shop.index);
    const barrier = interval.findLastIndex(event => event.money - event.cost < shop.cost);
    const losses = interval.slice(barrier + 1).filter(event => event.loss > 0 && event.money >= shop.cost);
    if (!losses.length) continue;
    const worst = losses.reduce((left, right) => left.loss >= right.loss ? left : right);
    const batch = [shop];
    for (const next of shops.slice(index + 1)) {
      if (next.index !== batch.at(-1).index + 1 || next.floor !== shop.floor) break;
      batch.push(next);
    }
    for (const anchor of new Set([losses[0], worst])) {
      for (const store of previous.floor === shop.floor ? [shop] : [shop, previous]) {
        plans.push({anchor, store, batch});
      }
    }
  }
  return plans.sort((left, right) => right.anchor.loss - left.anchor.loss);
}

function detourToShop(trace, anchor, store, shop) {
  const game = resume(trace, anchor.index);
  game.recordRoute = true;
  const skipped = new Set();
  const obstacles = trace.events.filter(event => event.floor === store.floor &&
    event.index >= anchor.index && event.index < shop.index && !trace.actions[event.index].choices.length &&
    event.cleared && !event.destination && !event.statGain && event.loss >= 0);
  for (;;) {
    try {
      navigateTo(game, store.floor, store.col, store.row, {choicesQueue: [1, 3]});
      break;
    } catch (error) {
      if (!error.message.startsWith('Target (') || !obstacles.length) throw error;
      const point = obstacles.shift();
      if (game.getBlockInfo(point.col, point.row, store.floor)?.id !== point.id) throw error;
      if (game.isNoPass(point.col, point.row, store.floor)) skipped.add(point.index);
      navigateTo(game, store.floor, point.col, point.row);
    }
  }
  navigateTo(game, anchor.floor, anchor.x, anchor.y, {moveOnly: true});
  return {bridge: unpack(game.route), skipped};
}

function advanceShop(trace) {
  let best = trace;
  for (const {anchor, store, batch} of candidates(trace)) {
    let plan;
    try {
      plan = detourToShop(trace, anchor, store, batch[0]);
    } catch (error) {
      if (error instanceof TypeError || error instanceof ReferenceError) throw error;
      continue;
    }
    const {bridge, skipped} = plan;
    const purchases = bridge.filter(action => action.choices.length);
    if (purchases.length !== 1) continue;
    const [purchase] = purchases;
    for (const choice of [1, 2]) {
      const shop = batch.find(event => trace.actions[event.index].choices[0] === choice) || batch[0];
      const menu = trace.actions[shop.index].choices;
      if (menu.length !== 2 || menu[1] !== 3) continue;
      const actions = trace.actions.slice();
      actions[shop.index] = {...actions[shop.index], choices: [3]};
      const detour = bridge.map(action => action === purchase ? {...action, choices: [choice, 3]} : action);
      const candidate = actions.filter((action, index) => !skipped.has(index));
      candidate.splice(anchor.index, 0, ...detour);
      best = improve(trace, best, anchor.index, () => candidate);
    }
  }
  return best;
}

if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw Error('Usage: node tools/advance-shop.js <hp.h5route> <new.h5route>');
  const route = JSON.parse(fs.readFileSync(input, 'utf8'));
  const trace = replay(unpack(decode(root, route).slice(2)));
  const best = advanceShop(trace);
  fs.writeFileSync(output, JSON.stringify(best.game.exportH5Route()), {flag: 'wx'});
  console.log(`Simulator HP: ${trace.game.hp} -> ${best.game.hp}`);
}

module.exports = {advanceShop};
