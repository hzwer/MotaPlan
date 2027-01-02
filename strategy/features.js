'use strict';

function context(policy, game, goal, access, previous) {
  const {hp, atk, def, money, items, flags} = game;
  const level = policy.nav.FLOOR_IDX[game.floorId];
  const floors = Object.keys(access.reachable);
  const highest = Math.max(...floors.map(id => policy.nav.FLOOR_IDX[id]));
  const state = {
    ['goal.' + goal]: 1, yellow: items.yellowKey, blue: items.blueKey, red: items.redKey,
    attack: atk, defense: def, healthBand: Math.floor(hp / 100), goldBand: Math.floor(money / 50),
    purchases: flags.times1, canShop: +(money >= 20 + 10 * flags.times1 * (flags.times1 + 1)),
    hasCross: +!!items.cross, hasCoin: +!!items.coin, hasBomb: +!!items.bomb,
    hasPickaxe: +!!items.pickaxe, hasSnow: +!!items.snow, hasFlight: +!!flags.realFly,
    hasWater: +!!items.superPotion, immune: +!!flags.magicImmune, sealed: +!!flags.f49_sealed,
    accessibleFloors: floors.length, belowFrontier: highest - level
  };
  if (previous) {
    state['last.' + previous.category] = 1;
    if (previous.id) state['after.' + previous.id] = 1;
    if (previous.item) state['used.' + previous.item] = 1;
  }
  for (const floor of floors) {
    const count = access.reachable[floor].reduce((total, open) => total + open, 0);
    if (floor === game.floorId) state.localArea = count;
    state.safeArea = (state.safeArea || 0) + count;
  }
  state.exits = access.frontier.length;
  state.standingDamage = game.getTileCheckDamage(game.x, game.y);
  state['facing.' + game.dir] = 1;
  for (const point of access.frontier) {
    const id = point.info?.id || '';
    const kind = /Key$/.test(id) ? 'visibleKeys' : /Potion$/.test(id) ? 'visiblePotions'
      : /Gem$/.test(id) ? 'visibleGems' : /Door$/.test(id) ? 'visibleDoors' : null;
    if (kind) state[kind] = (state[kind] || 0) + 1;
    if (point.fid === game.floorId && point.info?.cls === 'enemys')
      state.localEnemies = (state.localEnemies || 0) + 1;
  }
  return {level, highest, state};
}

function proximity(policy, game, action) {
  if (!action.floor) return 0;
  const floor = policy.engine.FLOORS_BASE[action.floor];
  const entry = action.floor === game.floorId ? [game.x, game.y]
    : policy.nav.FLOOR_IDX[action.floor] > policy.nav.FLOOR_IDX[game.floorId] ? floor.downFloor : floor.upFloor;
  return entry ? Math.abs(entry[0] - action.x) + Math.abs(entry[1] - action.y) : 0;
}

function ordered(policy, game, actions) {
  const level = policy.nav.FLOOR_IDX[game.floorId];
  function cost(action) {
    if (!action.floor) return 50;
    const distance = Math.abs(policy.nav.FLOOR_IDX[action.floor] - level);
    const travel = distance ? 12 + Math.min(distance, 10) : 0;
    const delay = {stair: 90, hazard: 30, event: 5, shop: 6, door: 3, fight: 2, potion: 1};
    return travel + proximity(policy, game, action) + (delay[action.kind === 'shop' ? 'shop' : action.category] || 0);
  }
  return actions.map(action => ({action, cost: cost(action)}))
    .sort((left, right) => left.cost - right.cost).map(entry => entry.action);
}

function describe(policy, game, access, frame, action) {
  const {floor, x, y, item, id, category, choices} = action;
  const facts = {...frame.state, ['type.' + category]: 1};
  if (item) facts['use.' + item] = 1;
  if (!floor) return facts;
  const level = policy.nav.FLOOR_IDX[floor];
  const map = policy.engine.FLOORS_BASE[floor];
  const mask = access.reachable[floor];
  const approach = action.frontier?.dir;
  if (approach) facts['approach.' + approach] = 1;
  if (id) facts['target.' + id] = 1;
  facts.local = +(floor === game.floorId);
  facts.travel = proximity(policy, game, action);
  facts.above = +(level > frame.level);
  facts.floorGap = Math.abs(level - frame.level);
  facts.fromFrontier = frame.highest - level;
  facts.regionValue = map.ratio || 1;
  for (const stair of ['upFloor', 'downFloor']) {
    const tile = map[stair];
    if (tile) facts[stair + 'Distance'] = Math.abs(tile[0] - x) + Math.abs(tile[1] - y);
  }
  facts.menuLength = choices?.length || 0;
  if (category === 'fight') {
    const enemy = game.enemys[id];
    facts.loss = Math.min(9999, game.getEnemyDamage(id));
    facts.reward = enemy.money || 0;
    facts.damagePerHit = Math.max(0, enemy.atk - game.def);
    facts.hitsNeeded = Math.ceil(enemy.hp / Math.max(1, game.atk - enemy.def));
  }
  facts.exposure = game.getTileCheckDamage(x, y, floor);
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
    const radius = Math.abs(dx) + Math.abs(dy);
    if (!radius || radius > 2) continue;
    const col = x + dx, row = y + dy;
    const bounds = access.bounds;
    if (bounds ? col < 0 || col >= bounds.width || row < 0 || row >= bounds.height
      : col < 1 || col > 11 || row < 1 || row > 11) continue;
    const block = game.getBlockInfo(col, row, floor);
    const name = block?.id || '';
    const kind = mask[row * (bounds?.width ?? 13) + col] ? 'reachable' : !block ? 'space' : block.cls === 'enemys' ? 'enemy'
      : /Door$/.test(name) ? 'door' : /Key$/.test(name) ? 'key' : /Potion/.test(name) ? 'potion'
      : block.cls === 'items' ? 'loot' : block.canBreak ? 'breakable' : name === 'lava' ? 'lava' : 'other';
    const tag = (radius === 1 ? 'near.' : 'outer.') + kind;
    facts[tag] = (facts[tag] || 0) + 1;
  }
  return facts;
}
module.exports = {context, ordered, describe};
