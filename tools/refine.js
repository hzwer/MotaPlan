'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {optimize} = require('./shops');
const {actionEffects} = require('../strategy/game');
const {slimeIds} = require('../strategy/objectives');
const root = path.resolve(process.env.MOTA_GAME || 'game-delivery');
const {MotaGame, DIRS, FLOORS_BASE, MAPS} = require(path.join(root, 'engine.js'));
const {decode} = require(path.join(root, 'codec.js'));
const {computeFrontier, navigateTo} = require(path.join(root, 'frontier.js'));
const directions = new Map(DIRS.map(dir => [dir.name, dir]));
const stride = 128;

function unpack(tokens) {
  const actions = [];
  for (const token of tokens) {
    if (token.startsWith('choices:')) actions.at(-1).choices.push(Number(token.slice(8)));
    else actions.push({token, choices: []});
  }
  return actions;
}

function advance(game, {token, choices}, index, events) {
  const dir = directions.get(token), floor = game.floorId;
  const hp = game.hp;
  let event;
  const col = game.x + (dir?.dx || 0), row = game.y + (dir?.dy || 0);
  if (events && (!dir || game.getBlockNum(col, row) || game.eventsActive[floor].has(`${col},${row}`) ||
      game.getTileCheckDamage(col, row) || game.fgmaps[floor]?.[row]?.[col] === 103)) {
    const block = game.getBlockInfo(col, row);
    event = {index, floor, col, row, x: game.x, y: game.y, token, id: block?.id, cls: block?.cls,
      stock: {...game.items}, purchases: game.flags.times1,
      atk: game.atk, def: game.def, money: game.money, water: game.items.superPotion, moves: game.moves, sealed: game.flags.TE};
    events.push(event);
  }
  if (dir) {
    if (!game.isNoPass(col, row)) game.moves++;
    const queue = [...choices];
    if (event && game.getTileCheckDamage(col, row) > 0) {
      const probe = game.clone(false);
      probe.hp += 100;
      event.healthScaled = probe.getTileCheckDamage(col, row) > game.getTileCheckDamage(col, row);
    }
    game.step(token, queue);
    const previous = events?.at(-1);
    if (!event && previous?.loss < 0 && !previous.returnIndex &&
        game.floorId === previous.floor && game.x === previous.x && game.y === previous.y) {
      previous.returnIndex = index + 1;
    }
    if (queue.length && !(game.flags.won && queue.length === 1 && queue[0] === 0)) throw Error('Unused menu choice');
  } else if (token.startsWith('fly:')) {
    if (!game._isNearStair() || floor === token.slice(4)) throw Error('Invalid flight');
    game.flyTo(token.slice(4));
  } else game.useItem(token.slice(5));
  if (event) {
    const {stats, items, boost, statGain} = actionEffects({...event, hp, items: event.stock}, game);
    if (dir) {
      event.loss = stats.hp ? -stats.hp : 0;
      event.cleared = !!event.id && !game.getBlockNum(col, row, floor);
      event.purchase = game.flags.times1 > event.purchases;
      event.cost = stats.money ? -stats.money : 0;
      event.boost = boost;
      if (event.cost < 0 && items.yellowKey < 0 && -items.yellowKey === choices.length - 1) {
        event.keysSold = -items.yellowKey;
      }
    }
    if (game.floorId !== floor) event.destination = game.floorId;
    event.statGain = statGain;
    event.delta = items;
  }
}

function resume(trace, index) {
  const base = Math.floor(index / stride) * stride;
  const saved = trace.checkpoints.get(base);
  const game = saved.clone(false);
  game.moves = saved.moves;
  for (let offset = base; offset < index; offset++) advance(game, trace.actions[offset]);
  return game;
}

function replay(actions, trace, start = 0) {
  const game = trace ? resume(trace, start) : new MotaGame(true);
  const checkpoints = new Map(), events = trace ? null : [];
  if (!trace) game.moves = 0;
  for (let index = start; index < actions.length; index++) {
    if (game.flags.won) throw Error('Inputs after victory');
    if (!trace && index % stride === 0) {
      const saved = game.clone(false);
      saved.moves = game.moves;
      checkpoints.set(index, saved);
    }
    advance(game, actions[index], index, events);
  }
  if (!game.flags.won || !game.flags.TE || game.hp <= 0) throw Error('No living true ending');
  return {actions, game, checkpoints, events};
}

function trial(trace, actions, start) {
  try {
    return replay(actions, trace, start).game;
  } catch (error) {
    if (error instanceof TypeError || error instanceof ReferenceError) throw error;
    return null;
  }
}

function improve(trace, best, start, propose) {
  let actions;
  try {
    actions = propose();
  } catch (error) {
    if (error instanceof TypeError || error instanceof ReferenceError) throw error;
    return best;
  }
  const result = trial(trace, actions, start);
  if (!result || result.hp <= best.game.hp) return best;
  const checked = replay(actions);
  return checked.game.hp > best.game.hp ? checked : best;
}

function retime(trace) {
  const index = trace.actions.findIndex(action => action.token === 'item:superPotion');
  if (index < 0) return trace;
  let best = trace;
  const seen = new Set();
  for (const event of trace.events) {
    const stats = `${event.atk}/${event.def}`;
    if ((event.index <= index && !event.water) || seen.has(stats)) continue;
    seen.add(stats);
    const actions = trace.actions.slice();
    const [water] = actions.splice(index, 1);
    actions.splice(event.index - Number(event.index > index), 0, water);
    const result = trial(trace, actions, Math.min(index, event.index));
    if (result && result.hp > best.game.hp) best = replay(actions);
  }
  return best;
}

function moves(trace) {
  const {game, events} = trace;
  const options = [];
  for (let first = 1; first < events.length; first++) {
    const prior = events[first - 1];
    for (let last = first; last < Math.min(first + 16, events.length); last++) {
      const target = events[last];
      if (events[first].floor !== target.floor || !directions.has(target.token)) continue;
      const saving = target.moves - prior.moves - 1 - Math.abs(prior.col - target.x) - Math.abs(prior.row - target.y);
      if (saving > 0) options.push({start: prior.index + 1, target, saving});
    }
  }
  for (const {start, target} of options.sort((left, right) => right.saving - left.saving || right.start - left.start)) {
    const path = resume(trace, start).findPath(target.x, target.y);
    if (!path || start + path.length >= target.index) continue;
    const actions = trace.actions.slice(0, start).concat(unpack(path), trace.actions.slice(target.index));
    const result = trial(trace, actions, start);
    if (result && result.moves < game.moves) return replay(actions);
  }
  return trace;
}

function approaches(game, target) {
  if (target.token.startsWith('fly:')) {
    if (game._isNearStair()) return [[target.token]];
    const level = FLOORS_BASE[game.floorId];
    const paths = [level.upFloor, level.downFloor].filter(Boolean)
      .filter(([col, row]) => ['upFloor', 'downFloor'].includes(game.getBlockInfo(col, row)?.id))
      .map(([col, row]) => game.findPath(col, row, {stopAdjacent: true})).filter(Boolean);
    const shortest = paths.sort((left, right) => left.length - right.length)[0];
    return shortest ? [shortest.concat(target.token)] : [];
  }
  const paths = [];
  if (['enemys', 'items'].includes(target.cls) || ['upFloor', 'downFloor'].includes(target.id)) {
    const direct = game.findPath(target.col, target.row);
    if (direct?.length) paths.push(direct);
  }
  const original = game.findPath(target.x, target.y);
  if (original) paths.push(original.concat(target.token));
  return paths;
}

function reordered(game, group, target, limit, across) {
  if (across ? group.length > 5 || limit < 15 : group.length < 2) return [];
  const paths = [];
  const orders = across ? [group] : [group.slice(1).concat(group[0]), [group.at(-1), ...group.slice(0, -1)]];
  if (group.length > 1) orders.unshift(group.slice().reverse());
  for (const order of orders) {
    const branch = game.clone(true);
    try {
      for (const point of order) {
        if (branch.route.length >= limit || branch.getBlockInfo(point.col, point.row, point.floor)?.id !== point.id) break;
        if (across) navigateTo(branch, point.floor, point.col, point.row);
        else branch.walkTo(point.col, point.row);
      }
      if (group.some(point => branch.getBlockInfo(point.col, point.row, point.floor)?.id === point.id)) continue;
      if (across) navigateTo(branch, target.floor, target.x, target.y, {moveOnly: true});
      else branch.moveTo(target.x, target.y);
      if (branch.route.length < limit) paths.push(branch.route);
    } catch (error) {
      if (error instanceof TypeError || error instanceof ReferenceError) throw error;
    }
  }
  return paths;
}

function reconnect(trace, reorder = false, across = false) {
  const {events} = trace;
  let actions = trace.actions, right = actions.length, best = trace.game.moves;
  for (let first = events.length - 1; first > 0; first--) {
    const start = events[first - 1].index + 1;
    if (start >= right) continue;
    const game = resume(trace, start);
    const options = [];
    const group = [];
    let crossed = false;
    for (const target of events.slice(first, first + (reorder ? 11 : 9))) {
      if (reorder) {
        if (target.index > right || (!across && target.floor !== game.floorId)) break;
        const transfer = target.token.startsWith('fly:') || ['upFloor', 'downFloor'].includes(target.id);
        if (!across || (crossed && !transfer)) {
          for (const path of reordered(game, group, target, target.index - start, across)) options.push({path, target});
        }
        if (['items', 'enemys'].includes(target.cls)) group.push(target);
        else if (transfer) crossed = true;
        else if (across) break;
        continue;
      }
      if (target.index >= right || target.floor !== game.floorId) continue;
      if (!directions.has(target.token) && !target.token.startsWith('fly:')) continue;
      for (const path of approaches(game, target)) {
        if (start + path.length <= target.index) options.push({path, target});
      }
    }
    if (reorder) options.sort((left, right) => (right.target.index - right.path.length) - (left.target.index - left.path.length));
    for (const {path, target} of options) {
      const bridge = unpack(path);
      if (!reorder) bridge.at(-1).choices = actions[target.index].choices;
      const candidate = actions.slice(0, start).concat(bridge, actions.slice(target.index + Number(!reorder)));
      const result = trial(trace, candidate, start);
      if (!result || result.moves >= best) continue;
      actions = candidate;
      best = result.moves;
      right = start;
      break;
    }
  }
  return actions === trace.actions ? trace : replay(actions);
}

function spareKeys(trace) {
  const {actions, events} = trace;
  let best = trace;
  const sales = events.filter(event => event.keysSold);
  for (const sale of sales.reverse()) {
    const planned = new Set(events.filter(event => event.index > sale.index && event.cls === 'enemys')
      .map(event => `${event.floor}:${event.col},${event.row}`));
    const anchors = events.filter(event => event.index < sale.index && event.token.startsWith('fly:'));
    for (const anchor of anchors.slice(-5).reverse()) {
      const start = resume(trace, anchor.index);
      const seen = new Set();
      function explore(state, fights) {
        if (fights.length >= 7 || seen.size >= 100) return;
        const targets = computeFrontier(state).frontier.filter(point => point.info?.cls === 'enemys' &&
          planned.has(`${point.fid}:${point.x},${point.y}`) && state.getEnemyDamage(point.info.id) < state.hp);
        for (const point of targets) {
          const chain = fights.concat(`${point.fid}:${point.x},${point.y}`).sort();
          if (seen.has(chain.join('/'))) continue;
          const next = state.clone(true);
          let back;
          try {
            navigateTo(next, point.fid, point.ax, point.ay, {moveOnly: true});
            next.step(point.dir);
            if (next.money <= state.money) continue;
            back = next.clone(true);
            navigateTo(back, anchor.floor, anchor.x, anchor.y, {moveOnly: true});
          } catch (error) {
            if (error instanceof TypeError || error instanceof ReferenceError) throw error;
            continue;
          }
          seen.add(chain.join('/'));
          const choices = actions[sale.index].choices;
          for (let keep = choices.length - 1; keep > best.game.items.yellowKey - trace.game.items.yellowKey; keep--) {
            const candidate = actions.slice();
            candidate[sale.index] = {...candidate[sale.index], choices: choices.slice(keep)};
            candidate.splice(anchor.index, 0, ...unpack(back.route));
            const result = trial(trace, candidate, anchor.index);
            if (result && result.items.yellowKey > best.game.items.yellowKey) best = replay(candidate);
          }
          explore(next, chain);
        }
      }
      explore(start, []);
    }
  }
  return best;
}

function survivors(game) {
  let monsters = 0, slimes = 0;
  for (const map of Object.values(game.maps)) for (const row of map) for (const tile of row) {
    const block = MAPS[tile];
    if (block?.cls !== 'enemys' && block?.cls !== 'enemy48') continue;
    monsters++;
    if (slimeIds.has(block.id)) slimes++;
  }
  return {monsters, slimes};
}

function shorten(route) {
  const passes = [[moves, 12], [reconnect, 5], [trace => reconnect(trace, true), 4],
    [replaceFights, 1], [trace => reconnect(trace, true, true), 3]];
  let counts = survivors(route.game);
  for (const [pass, rounds] of passes) {
    for (let round = 0; round < rounds; round++) {
      const next = pass(route);
      if (next === route) break;
      const remaining = survivors(next.game);
      if (remaining.monsters < counts.monsters || remaining.slimes < counts.slimes) break;
      counts = remaining;
      route = next;
    }
  }
  return route.game;
}

function visit(game, point, choices = []) {
  navigateTo(game, point.fid, point.x, point.y, {choicesQueue: [...choices]});
}

function replaceFights(trace) {
  const {actions, events} = trace;
  let best = trace;
  for (const [end, flight] of events.entries()) {
    if (!flight.token.startsWith('fly:')) continue;
    for (let first = end - 1; first > 0 && events[first].cls === 'enemys'; first--) {
      const start = events[first - 1].index + 1;
      const skipped = events.slice(first, end);
      const lost = skipped.reduce((sum, event) => sum - event.cost, 0);
      const nextShop = events.slice(end).find(event => event.cost > 0 && event.money - lost < event.cost);
      if (!nextShop || skipped.length < 2) continue;
      const game = resume(trace, start);
      game.recordRoute = true;
      try {
        navigateTo(game, flight.floor, flight.x, flight.y, {moveOnly: true});
        for (let index = flight.index; index < nextShop.index; index++) advance(game, actions[index], index);
        const missing = nextShop.cost - game.money;
        if (missing > 0) {
          const target = computeFrontier(game).frontier.filter(point => point.info?.cls === 'enemys' &&
            (!slimeIds.has(point.info.id) || skipped.some(event => slimeIds.has(event.id))) &&
            !skipped.some(event => event.floor === point.fid && event.col === point.x && event.row === point.y) &&
            game.getEnemyDamage(point.info.id) === 0 && game.enemys[point.info.id].money >= missing)
            .sort((left, right) => game.enemys[right.info.id].money - game.enemys[left.info.id].money)[0];
          if (!target) continue;
          visit(game, target);
          navigateTo(game, nextShop.floor, nextShop.x, nextShop.y, {moveOnly: true});
        }
        const candidate = actions.slice(0, start).concat(unpack(game.route), actions.slice(nextShop.index));
        const result = trial(trace, candidate, start);
        if (result && result.moves < best.game.moves) best = replay(candidate);
      } catch (error) {
        if (error instanceof TypeError || error instanceof ReferenceError) throw error;
      }
    }
  }
  return best;
}

function resupply(trace, goal) {
  let best = trace.game;
  const choice = goal === 'atk' ? 1 : 2;
  for (const shop of trace.events.filter(event => event.id === 'blueShop' && event.cost > 0).reverse()) {
    const menu = trace.actions[shop.index].choices;
    if (menu[0] === choice) continue;
    let game = resume(trace, shop.index);
    game.recordRoute = true;
    try {
      game.step(shop.token, [choice, menu.at(-1)]);
      for (let index = shop.index + 1; index < trace.actions.length; index++) {
        const action = trace.actions[index];
        const dir = directions.get(action.token);
        const enemy = dir && game.getBlockInfo(game.x + dir.dx, game.y + dir.dy);
        if (enemy?.cls === 'enemys' && game.getEnemyDamage(enemy.id) >= game.hp) {
          let healed = game;
          for (const point of computeFrontier(game).frontier) {
            if (point.info?.cls !== 'items') continue;
            const branch = game.clone(true);
            visit(branch, point);
            if (branch.hp <= healed.hp) continue;
            navigateTo(branch, game.floorId, game.x, game.y, {moveOnly: true});
            healed = branch;
          }
          game = healed;
        }
        advance(game, action, index);
      }
      if (game.flags.won && game.flags.TE && game[goal] > best[goal]) {
        const actions = trace.actions.slice(0, shop.index).concat(unpack(game.route));
        best = replay(actions).game;
      }
    } catch (error) {
      if (error instanceof TypeError || error instanceof ReferenceError) throw error;
    }
  }
  return best;
}

function collect(game, floor, objective) {
  const targets = computeFrontier(game).frontier;
  let changed = false;
  for (const point of targets) {
    if (floor && floor !== point.fid) continue;
    const block = game.getBlockInfo(point.x, point.y, point.fid);
    if (!block || block.id !== point.info?.id) continue;
    if (block.cls === 'enemys' && game.enemys[block.id].money > 0 && game.getEnemyDamage(block.id) === 0) {
      visit(game, point);
    } else if (objective && block.cls === 'items') {
      visit(game, point);
    } else if (floor && objective === 'hp' && block.id === 'trader' && !game.tradersDone[`${point.fid}@${point.x},${point.y}`]) {
      const preview = game.clone(false);
      visit(preview, point, [0]);
      if (preview.hp <= game.hp) continue;
      visit(game, point, [0]);
    } else continue;
    changed = true;
  }
  return changed;
}

function fundUpgrade(trace, goal) {
  const {events, actions} = trace;
  const sale = events.find(event => event.keysSold);
  const flights = events.filter(event => event.token.startsWith('fly:'));
  const sweep = flights.find(event => event.sealed), exit = flights.at(-1);
  if (!sale || !sweep || sweep === exit) return trace.game;
  const shops = events.filter(event => event.id === 'blueShop' && event.cost > 0);
  const fights = events.filter(event => event.cls === 'enemys' && event.loss > 0 &&
    event.index > sale.index && event.index < sweep.index).sort((left, right) => right.loss - left.loss);
  const plans = new Map();
  for (const fight of fights.slice(0, 4)) {
    const anchor = events.findLast(event => event.index <= fight.index && event.boost) || fight;
    const shop = shops.find(event => event.index > fight.index && event.index < sweep.index);
    if (shop && anchor.index > sale.index) plans.set(anchor, shop);
  }
  if (goal === 'money') plans.set(sweep, null);
  const price = -sale.cost / sale.keysSold;
  const sell = (game, count) => {
    const menu = actions[sale.index].choices;
    if (count) navigateTo(game, sale.floor, sale.col, sale.row, {choicesQueue: [...Array(count).fill(menu[0]), menu.at(-1)]});
  };
  const worth = game => goal === 'money' ? game.money + game.items.yellowKey * price : game.hp;
  let best = trace.game;
  for (const [anchor, shop] of plans) {
    try {
      let game = resume(trace, anchor.index);
      game.recordRoute = true;
      collect(game);
      if (shop) {
        const count = Math.max(0, Math.ceil((shop.cost - game.money) / price));
        if (count > game.items.yellowKey) continue;
        sell(game, count);
        const menu = actions[shop.index].choices;
        navigateTo(game, shop.floor, shop.col, shop.row, {choicesQueue: [...menu]});
        navigateTo(game, anchor.floor, anchor.x, anchor.y, {moveOnly: true});
        for (let index = anchor.index; index < sweep.index; index++) {
          const action = actions[index];
          advance(game, index === shop.index ? {...action, choices: [menu.at(-1)]} : action, index);
        }
      }
      for (let round = 0; round < 12; round++) {
        collect(game, null, goal);
        if (!game.items.yellowKey) break;
        let winner = game;
        for (const door of computeFrontier(game).frontier.filter(point => point.info?.id === 'yellowDoor')) {
          const branch = game.clone(true);
          visit(branch, door);
          for (let depth = 0; depth < 8; depth++) {
            if (!collect(branch, door.fid, goal)) break;
          }
          if (worth(branch) > worth(winner)) winner = branch;
        }
        if (winner === game) break;
        game = winner;
      }
      if (goal === 'money') sell(game, game.items.yellowKey);
      for (const later of shops.filter(event => event.index > sweep.index && event.index < exit.index)) {
        navigateTo(game, later.floor, later.col, later.row, {choicesQueue: [...actions[later.index].choices]});
      }
      navigateTo(game, exit.floor, exit.x, exit.y, {moveOnly: true});
      const candidate = actions.slice(0, anchor.index).concat(unpack(game.route), actions.slice(exit.index));
      const result = trial(trace, candidate, anchor.index);
      if (result && result[goal] > best[goal]) best = replay(candidate).game;
    } catch (error) {
      if (error instanceof TypeError || error instanceof ReferenceError) throw error;
    }
  }
  return best;
}

function refine(input, output) {
  const read = goal => JSON.parse(fs.readFileSync(path.join(input, goal, 'route.h5route.json')));
  const load = route => replay(unpack(decode(root, route).slice(2)));
  const write = (goal, game, score) => {
    fs.writeFileSync(path.join(output, `${goal}.h5route`), JSON.stringify(game.exportH5Route()));
    console.log(goal, score);
  };
  fs.mkdirSync(output);
  const states = optimize(read('hp'));
  for (const goal of ['hp', 'atk', 'def', 'money']) {
    const baseline = load(read(goal)).game;
    const better = states.filter(game => game[goal] > baseline[goal]);
    let best = better.sort((left, right) => right[goal] - left[goal] || right.hp - left.hp)[0] || baseline;
    if (goal === 'hp') best = retime(load(best.exportH5Route())).game;
    if (goal === 'atk' || goal === 'def') best = resupply(load(best.exportH5Route()), goal);
    best = fundUpgrade(load(best.exportH5Route()), goal);
    if (goal === 'hp') {
      const {optimizeTiming} = require('./timing');
      write('hp-before', best, best.hp);
      best = optimizeTiming(load(best.exportH5Route())).game;
    }
    write(goal, best, best[goal]);
  }
  const keys = spareKeys(load(read('yellow_keys'))).game;
  write('yellow_keys', keys, keys.items.yellowKey);
  const route = shorten(load(read('min_moves')));
  write('min_moves', route, route.moves);
}

module.exports = {unpack, advance, replay, resume, improve};

if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw Error('Usage: node tools/refine.js <reproduce-folder> <new-folder>');
  refine(input, output);
}
