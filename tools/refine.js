'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {optimize} = require('./shops');
const root = path.resolve(process.env.MOTA_GAME || 'game-delivery');
const {MotaGame, DIRS, FLOORS_BASE} = require(path.join(root, 'engine.js'));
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
  const col = game.x + (dir?.dx || 0), row = game.y + (dir?.dy || 0);
  if (events && (!dir || game.getBlockNum(col, row) || game.eventsActive[floor].has(`${col},${row}`) ||
      game.getTileCheckDamage(col, row) || game.fgmaps[floor]?.[row]?.[col] === 103)) {
    const block = game.getBlockInfo(col, row);
    events.push({index, floor, col, row, x: game.x, y: game.y, token, id: block?.id, cls: block?.cls,
      atk: game.atk, def: game.def, water: game.items.superPotion, moves: game.moves});
  }
  if (dir) {
    if (!game.isNoPass(col, row)) game.moves++;
    const queue = [...choices];
    game.step(token, queue);
    if (queue.length && !(game.flags.won && queue.length === 1 && queue[0] === 0)) throw Error('Unused menu choice');
  } else if (token.startsWith('fly:')) {
    if (!game._isNearStair() || floor === token.slice(4)) throw Error('Invalid flight');
    game.flyTo(token.slice(4));
  } else game.useItem(token.slice(5));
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

function reconnect(trace) {
  const {events} = trace;
  let actions = trace.actions, right = actions.length, best = trace.game.moves;
  for (let first = events.length - 1; first > 0; first--) {
    const start = events[first - 1].index + 1;
    if (start >= right) continue;
    const game = resume(trace, start);
    const options = [];
    for (const target of events.slice(first, first + 9)) {
      if (target.index >= right || target.floor !== game.floorId) continue;
      if (!directions.has(target.token) && !target.token.startsWith('fly:')) continue;
      for (const path of approaches(game, target)) {
        if (start + path.length <= target.index) options.push({path, target});
      }
    }
    for (const {path, target} of options) {
      const bridge = unpack(path);
      bridge.at(-1).choices = actions[target.index].choices;
      const candidate = actions.slice(0, start).concat(bridge, actions.slice(target.index + 1));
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
  const sales = events.filter(event => event.floor === 'MT28' && event.id === 'specialTrader' &&
    actions[event.index].choices.length > 1 && actions[event.index].choices.slice(0, -1).every(choice => choice === 0));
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

function shorten(route) {
  for (const [pass, rounds] of [[moves, 12], [reconnect, 5]]) {
    for (let round = 0; round < rounds; round++) {
      const next = pass(route);
      if (next === route) break;
      route = next;
    }
  }
  return route.game;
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
    write(goal, best, best[goal]);
  }
  const keys = spareKeys(load(read('yellow_keys'))).game;
  write('yellow_keys', keys, keys.items.yellowKey);
  const route = shorten(load(read('min_moves')));
  write('min_moves', route, route.moves);
}

const [input, output] = process.argv.slice(2);
if (!input || !output) throw Error('Usage: node tools/refine.js <reproduce-folder> <new-folder>');
refine(input, output);
