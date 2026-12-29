'use strict';
const path = require('node:path');
const {createHash} = require('node:crypto');

function snapshot(game) {
  return {
    floor: game.floorId, x: game.x, y: game.y, hp: game.hp, atk: game.atk, def: game.def,
    money: game.money, purchases: game.flags.times1, items: {...game.items}, flags: {...game.flags}
  };
}

function stateKey(game) {
  const sets = groups => Object.fromEntries(Object.keys(groups).sort().map(key => [key, [...groups[key]].sort()]));
  return createHash('sha256').update(JSON.stringify([
    snapshot(game), game.dir, game.maps, game.fgmaps, sets(game.eventsActive), sets(game.disabledBlocks),
    game.tradersDone, game.visited, game.maxVisitedIdx, game.enemys
  ])).digest('hex');
}

function shopIndex(floors) {
  const shops = {};
  function containsShop(script) {
    if (!script || typeof script !== 'object') return false;
    if (script.type === 'insert' && script.name === '商店') return true;
    return Object.values(script).some(containsShop);
  }
  for (const [floor, level] of Object.entries(floors)) {
    for (const [location, script] of Object.entries(level.events || {})) {
      if (containsShop(script)) shops[`${floor}:${location}`] = level.ratio || 1;
    }
  }
  return shops;
}

class GameAdapter {
  constructor(directory = process.env.MOTA_GAME || 'game-delivery') {
    this.engine = require(path.resolve(directory, 'engine.js'));
    this.nav = require(path.resolve(directory, 'frontier.js'));
    this.shops = shopIndex(this.engine.FLOORS_BASE);
    this.cache = new WeakMap();
  }

  access(game) {
    if (this.cache.has(game)) return this.cache.get(game);
    const access = this.nav.computeFrontier(game, {allowZoneDmg: false});
    const known = new Set(access.frontier.map(point => `${point.fid}:${point.x},${point.y}`));
    for (const [fid, mask] of Object.entries(access.reachable)) {
      for (let row = 1; row <= 11; row++) for (let col = 1; col <= 11; col++) {
        if (!mask[row * 13 + col]) continue;
        const info = game.getBlockInfo(col, row, fid);
        const hasEv = game.eventsActive[fid].has(`${col},${row}`);
        if ((!info && !hasEv) || ['upFloor', 'downFloor'].includes(info?.id)) continue;
        if (known.has(`${fid}:${col},${row}`)) continue;
        for (const {name, dx, dy} of this.engine.DIRS) {
          const ax = col - dx, ay = row - dy;
          if (!mask[ay * 13 + ax] || game.getBlockNum(ax, ay, fid) || game.eventsActive[fid].has(`${ax},${ay}`)) continue;
          access.frontier.push({fid, x: col, y: row, info, hasEv, num: game.getBlockNum(col, row, fid), ax, ay, dir: name});
          break;
        }
      }
    }
    this.cache.set(game, access);
    return access;
  }

  repeatMenu(script) {
    if (!Array.isArray(script)) return null;
    for (const loop of script) {
      if (loop.type !== 'while' || !Array.isArray(loop.data)) continue;
      const menu = loop.data.find(entry => entry.type === 'choices');
      if (!menu) continue;
      const exit = menu.choices.findIndex(choice => choice.action?.some(action => action.type === 'break'));
      if (exit >= 0) return {exit};
    }
    return null;
  }

  use(game, item) {
    if (item !== 'snow') return game.useItem(item);
    if (!(game.items.snow > 0)) throw Error('No snow ability');
    let changed = false;
    for (const {dx, dy} of this.engine.DIRS) {
      const col = game.x + dx, row = game.y + dy;
      if (game.getBlockInfo(col, row)?.id !== 'lava') continue;
      game.removeBlock(col, row);
      changed = true;
    }
    if (!changed) throw Error('No adjacent lava to freeze');
    if (game.recordRoute) game.route.push('item:snow');
    game._checkAutoEvents();
  }

  apply(game, action) {
    this.cache.delete(game);
    const {frontier, kind, item, floor, x, y, choices = []} = action;
    if (kind === 'item') return this.use(game, item);
    if (frontier) {
      this.nav.navigateTo(game, frontier.fid, frontier.ax, frontier.ay, {moveOnly: true, allowZoneDmg: false});
      game.step(frontier.dir, [...choices]);
    } else {
      this.nav.navigateTo(game, floor, x, y, {moveOnly: kind === 'tool', allowZoneDmg: false, choicesQueue: [...choices]});
      if (kind === 'tool') this.use(game, item);
    }
  }

  valid(before, after) {
    if (after.hp <= 0 || (after.flags.won && !after.flags.TE)) return false;
    return before.flags.f49_sealed || !after.flags.f49_sealed || before.flags.f50_talked;
  }
}

module.exports = {GameAdapter, snapshot, stateKey};
