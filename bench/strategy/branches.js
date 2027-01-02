'use strict';
const {createHash} = require('node:crypto');
const {shopActions} = require('./towers');

function position(view) {
  const {floorId, hp, atk, def, money, experience, items, flags, x, y, dir, blocks, mask} = view;
  return createHash('sha256').update(JSON.stringify([
    floorId, hp, atk, def, money, experience, items, flags, x, y, dir, blocks, mask
  ])).digest('hex');
}

function rank(view, action, style) {
  const {id, category, path, loss = 0} = action;
  const cost = Math.max(0, loss) / Math.max(1, view.hp);
  const pickup = /Gem|Jewel|sword|shield/i.test(id) ? 12 : 9;
  const priority = {collect: pickup, potion: style === 1 ? 3 : 8, fight: loss === 0 ? 7 : 4,
    door: 4, event: 2, hazard: 1, stair: style === 2 ? 9 : 3, tool: style === 3 ? 8 : 2};
  const benefit = action.kind === 'shop' ? 7 : priority[category] ?? 1;
  return benefit - cost * (style === 1 ? 18 : 7) - Math.min(30, path.length) / 30;
}

function progress(view, floors, initial, depth) {
  const ratio = (value, start) => Math.log2((Math.max(0, value) + 1) / (Math.max(0, start) + 1));
  const gain = ratio(view.atk, initial.atk) + ratio(view.def, initial.def);
  const life = ratio(view.hp, initial.hp);
  const keys = ['yellowKey', 'blueKey', 'redKey'].reduce((total, key) => total + (view.items[key] || 0), 0);
  const value = 22 * gain + 3 * life + Math.min(5, keys) + Math.log2(1 + Math.max(0, view.money));
  return 1000 * floors.length + Math.max(-400, Math.min(400, value)) - depth * 0.003;
}

function choices(view, preferred, style, sites, random, config) {
  const actions = view.targets.flatMap(target => {
    if (preferred?.kind === 'shop' && target.x === preferred.x && target.y === preferred.y) return [preferred];
    return shopActions(config, target);
  });
  for (const site of sites) actions.push({kind: 'tool', category: 'tool', id: 'pickaxe', site, path: site.path});
  const scored = actions.map(action => {
    const bias = preferred === action ? 2 : 0;
    return {action, score: rank(view, action, style) + bias + random() * 2};
  }).sort((first, second) => second.score - first.score);
  const keep = scored.slice(0, 3);
  for (const category of ['stair', 'door', 'tool']) {
    const extra = scored.find(entry => entry.action.category === category);
    if (extra && !keep.includes(extra)) keep.push(extra);
  }
  if (scored.length > 3) {
    const extra = scored[3 + Math.floor(random() * (scored.length - 3))];
    if (!keep.includes(extra)) keep.push(extra);
  }
  return keep;
}

function frontierCut({actions, floors, route}, menuLength) {
  if (floors.length < 2) return null;
  let level = 0;
  const arrival = actions.findIndex(action => {
    if (action.category !== 'stair') return false;
    if (action.floorId !== undefined) level = floors.indexOf(action.floorId);
    level += action.id === 'upFloor' ? 1 : action.id === 'downFloor' ? -1 : NaN;
    return level === floors.length - 1;
  });
  if (arrival < 0 || arrival === actions.length - 1) return null;
  const suffix = actions.slice(arrival + 1);
  if (!suffix[0].path?.length || suffix.some(action => !Array.isArray(action.path))) return null;
  let offset = route.length;
  const move = /^(up|down|left|right)$/;
  for (const direction of suffix.flatMap(action => action.path).reverse()) {
    while (offset > menuLength && !move.test(route[offset - 1])) offset--;
    if (offset <= menuLength || route[--offset] !== direction) return null;
  }
  if (offset <= menuLength || !move.test(route[offset - 1])) return null;
  return {offset, depth: arrival + 1};
}

module.exports = {position, progress, rank, choices, frontierCut};
