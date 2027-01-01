'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {advance, unpack, replay, resume, improve} = require('./refine');
const {visits, equipmentPlans} = require('./dependencies');
const {advanceShop} = require('./advance-shop');
const root = path.resolve(process.env.MOTA_GAME || 'game-delivery');
const {navigateTo} = require(path.join(root, 'frontier.js'));
const {DIRS} = require(path.join(root, 'engine.js'));

function moveTo(game, point) {
  navigateTo(game, point.floor, point.x, point.y, {moveOnly: true});
}

function visit(game, point, trace) {
  const action = trace.actions[point.index];
  if (action.token.startsWith('item:')) {
    moveTo(game, point);
    advance(game, action);
  } else {
    navigateTo(game, point.floor, point.col, point.row, {choicesQueue: [...action.choices]});
  }
}

function relocate(trace, {segment, trips, last}, anchor) {
  const {entry, exit, points} = segment;
  const landing = resume(trace, entry.index + 1);
  const game = resume(trace, anchor.index);
  game.recordRoute = true;
  for (const trip of trips) {
    for (const point of trip.points) visit(game, point, trace);
  }
  moveTo(game, {floor: landing.floorId, x: landing.x, y: landing.y});
  for (let index = entry.index + 1; index <= last.index; index++) advance(game, trace.actions[index]);
  moveTo(game, anchor);

  landing.recordRoute = true;
  for (const point of points) {
    if (point.index > last.index) visit(landing, point, trace);
  }
  moveTo(landing, exit);
  const actions = trace.actions.slice();
  actions.splice(entry.index + 1, exit.index - entry.index - 1, ...unpack(landing.route));
  for (const trip of trips.slice().reverse()) {
    actions.splice(trip.entry.index, trip.exit.index - trip.entry.index + 1);
  }
  actions.splice(anchor.index, 0, ...unpack(game.route));
  return actions;
}

function advanceEquipment(trace, limit = 10) {
  let best = trace;
  for (const plan of equipmentPlans(trace.events).slice(0, limit)) {
    for (const {trips, anchors} of plan.options) {
      for (const anchor of anchors) {
        best = improve(trace, best, anchor.index, () => relocate(trace, {...plan, trips}, anchor));
      }
    }
  }
  return best;
}

function delayHealing(trace, limit = 10) {
  let best = trace;
  for (const {points, exit} of visits(trace.events)) {
    const hazard = points.find(point => point.healthScaled && point.loss > 0);
    if (!hazard) continue;
    const pickups = trace.events.filter(point => point.returnIndex <= hazard.index && point.loss < 0 &&
      !point.cost && !point.statGain && !Object.keys(point.delta).length);
    for (const potion of pickups.reverse().slice(0, limit)) {
      best = improve(trace, best, potion.index, () => {
        const game = resume(trace, exit.index);
        game.recordRoute = true;
        visit(game, potion, trace);
        moveTo(game, exit);
        const actions = trace.actions.slice();
        actions.splice(exit.index, 0, ...unpack(game.route));
        actions.splice(potion.index, potion.returnIndex - potion.index);
        return actions;
      });
    }
  }
  return best;
}

function advanceZoneFight(trace) {
  let best = trace;
  for (const tile of trace.events) {
    if (!(tile.loss > 0) || tile.id || tile.destination || tile.healthScaled) continue;
    const game = resume(trace, tile.index + 1);
    for (const dir of DIRS) {
      const col = game.x + dir.dx, row = game.y + dir.dy;
      const enemy = game.getBlockInfo(col, row);
      if (enemy?.cls !== 'enemys' || game.enemys[enemy.id].special !== 15) continue;
      const fight = trace.events.find(point => point.index > tile.index && point.floor === tile.floor &&
        point.col === col && point.row === row && point.id === enemy.id && point.cleared);
      if (!fight || trace.actions[fight.index].choices.length) continue;
      best = improve(trace, best, tile.index, () => {
        const actions = trace.actions.slice();
        const back = DIRS.find(other => other.dx === -dir.dx && other.dy === -dir.dy);
        actions.splice(tile.index + 1, 0, ...unpack([dir.name, back.name]));
        return actions;
      });
    }
  }
  return best;
}

function optimizeTiming(trace, rounds = 5) {
  if (!Number.isSafeInteger(rounds) || rounds < 1) throw Error('Expected a positive integer round limit');
  for (let round = 0; round < rounds; round++) {
    const before = trace;
    for (const transform of [advanceShop, advanceEquipment, delayHealing, advanceZoneFight]) trace = transform(trace);
    if (trace === before) break;
  }
  return trace;
}

if (require.main === module) {
  const [input, output, rounds] = process.argv.slice(2);
  if (!input || !output) throw Error('Usage: node tools/timing.js <route.h5route> <new.h5route> [rounds]');
  const {decode} = require(path.join(root, 'codec.js'));
  const route = JSON.parse(fs.readFileSync(input, 'utf8'));
  const trace = replay(unpack(decode(root, route).slice(2)));
  const best = optimizeTiming(trace, rounds === undefined ? undefined : Number(rounds));
  fs.writeFileSync(output, JSON.stringify(best.game.exportH5Route()), {flag: 'wx'});
  console.log(`Simulator HP: ${trace.game.hp} -> ${best.game.hp}`);
}

module.exports = {advanceEquipment, delayHealing, advanceZoneFight, optimizeTiming};
