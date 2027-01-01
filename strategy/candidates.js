'use strict';

const tools = ['pickaxe', 'bomb', 'centerFly', 'upFly', 'downFly', 'earthquake', 'bigKey', 'snow'];
const directions = (policy, point, mask) => policy.engine.DIRS.flatMap(({dx, dy, name}) => {
  const ax = point.x - dx, ay = point.y - dy;
  return mask[ay * 13 + ax] ? [{...point, ax, ay, dir: name}] : [];
});

function available(policy, game) {
  const access = policy.access(game);
  const actions = [];
  for (const point of access.frontier) {
    const {fid: floor, x, y, info} = point;
    const id = info?.id || '';
    const shop = policy.shops[`${floor}:${x},${y}`];
    const category = shop ? 'shop' : info?.cls === 'enemys' ? 'fight' : /Door$/.test(id) ? 'door'
      : info?.cls === 'items' ? /Potion/.test(id) ? 'potion' : 'collect' : 'event';
    if (category === 'fight' && game.getEnemyDamage(id) >= game.hp) continue;
    if (category === 'door' && !game.items[id.replace(/Door$/, 'Key')]) continue;
    const emit = (choices, frontier = point) => {
      const action = {kind: shop ? 'shop' : 'interact', category, floor, x, y, choices, frontier};
      if (shop) {
        action.category = ['hp', 'atk', 'def'][choices[0]];
        action.ratio = shop;
      } else action.id = id;
      actions.push(action);
    };
    if (shop) {
      if (game.money >= 20 + 10 * game.flags.times1 * (game.flags.times1 + 1)) {
        for (const choice of [0, 1, 2]) emit([choice, 3]);
      }
    } else if (id === 'flower') {
      for (const entry of directions(policy, point, access.reachable[floor])) emit([], entry);
    } else {
      emit([]);
      if (id === 'specialTrader') {
        const menu = policy.repeatMenu(policy.engine.FLOORS_BASE[floor].events?.[`${x},${y}`]);
        if (menu?.exit === 3) {
          for (let count = 1; count <= game.items.yellowKey; count++) emit([...Array(count).fill(0), menu.exit]);
        } else emit([0, 1]);
      }
    }
  }
  for (const [floor, mask] of Object.entries(access.reachable)) {
    const level = policy.engine.FLOORS_BASE[floor];
    for (const location of Object.keys(level.changeFloor || {})) {
      const [x, y] = location.split(',').map(Number);
      if (policy.engine.DIRS.some(({dx, dy}) => mask[(y + dy) * 13 + x + dx]))
        actions.push({kind: 'interact', category: 'stair', floor, x, y, choices: []});
    }
    if (game.flags.magicImmune && !game.fgmaps[floor]) continue;
    for (let row = 1; row <= 11; row++) for (let col = 1; col <= 11; col++) {
      if (mask[row * 13 + col] || game.getBlockNum(col, row, floor)) continue;
      const damage = game.getTileCheckDamage(col, row, floor);
      if ((!damage && game.fgmaps[floor]?.[row]?.[col] !== 103) || damage >= game.hp) continue;
      for (const frontier of directions(policy, {fid: floor, x: col, y: row}, mask))
        actions.push({kind: 'interact', category: 'hazard', floor, x: col, y: row, choices: [], frontier});
    }
  }
  if (game.items.superPotion) actions.push({kind: 'item', category: 'water', item: 'superPotion'});
  for (const item of tools) if (game.items[item]) actions.push({kind: 'tool', category: 'tool', item});
  return {actions, access};
}

function placements(policy, game, access, item) {
  const sites = [];
  for (const [floor, mask] of Object.entries(access.reachable)) {
    for (let row = 1; row <= 11; row++) for (let col = 1; col <= 11; col++) {
      if (!mask[row * 13 + col]) continue;
      const probe = game.clone(false);
      probe.floorId = floor;
      probe.x = col;
      probe.y = row;
      try { policy.use(probe, item); } catch { continue; }
      sites.push({kind: 'tool', category: 'tool', item, floor, x: col, y: row});
    }
  }
  return sites;
}

function targetFor({kind, category, floor, x, y, id, item}) {
  const target = {category: kind === 'shop' ? kind : category};
  if (floor !== undefined && kind !== 'tool') Object.assign(target, {floor, x, y});
  if (id) target.id = id;
  if (item) target.item = item;
  return target;
}

function opportunities(policy, game) {
  const {access, actions} = game.flags.won ? {access: policy.access(game), actions: []} : available(policy, game);
  const targets = new Map();
  for (const action of actions) {
    const target = targetFor(action);
    targets.set(JSON.stringify(target), target);
  }
  return {access, targets};
}

function opportunityDelta(before, after) {
  const difference = (left, right) => {
    const result = [];
    for (const [key, target] of left) if (!right.has(key)) result.push(target);
    return result;
  };
  return {added: difference(after, before), removed: difference(before, after)};
}

module.exports = {available, placements, opportunities, opportunityDelta, targetFor};
