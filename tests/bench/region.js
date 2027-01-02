'use strict';
const assert = require('node:assert/strict');
const {partition, expedition, reorder, shortcuts} = require('../../bench/strategy/region');
const {allowance, usage} = require('../../bench/pursuit');
const {itinerary, validateFinish} = require('../../bench/campaign');
const {ledger} = require('../../bench/ledger');
const {account, allocate} = require('../../bench/strategy/allocation');
const {recost, improveOrder} = require('../../bench/frontload');

function corridor(ids, width = 4) {
  const tiles = ids.map((id, index) => ({
    id, level: Math.floor(index / width), x: index % width, y: 0,
    reward: ['yellowKey', 'redGem'].includes(id),
    gate: ['yellowDoor', 'boss', 'guard'].includes(id)
  }));
  if (width < tiles.length) {
    tiles[width - 1].link = width;
    tiles[width].link = width - 1;
  }
  const {groups, owner} = partition(tiles, width, 1);
  const damage = (tile, stock) => tile.id === 'boss' ? 110 - stock.redGem * 40 : tile.id === 'guard' ? 20 : 0;
  return {groups, start: owner.get(0), boss: owner.get(7), health: 100, damage,
    keys: 0, ratio: 1, tiles, width, height: 1, spawn: 0};
}

const weights = {base: 1, opening: 1, door: 1, noise: 0, discount: 0.5, redGem: 10};
const ids = ['', 'yellowKey', 'yellowDoor', 'upFloor', 'downFloor', 'guard', 'redGem', 'boss'];
const region = corridor(ids);
const best = expedition(region, weights, () => 0);
assert.equal(best.margin, 10);
assert.equal(best.stock.yellowKey, 0);
assert.deepEqual(best.order.map(item => item.id), ['yellowKey', 'yellowDoor', 'guard', 'redGem']);
assert.deepEqual(itinerary(region, [...best.order, region.tiles[7]]), Array(8).fill('right'));
const locked = corridor(ids.with(1, ''));
assert.equal(expedition(locked, weights, () => 0).margin, -Infinity);
assert.equal(expedition({...locked, keys: 1}, weights, () => 0).margin, 10);
assert.equal(expedition({...region, health: 20}, weights, () => 0).margin, -Infinity);
const dug = corridor(['', 'yellowKey', 'yellowDoor', 'upFloor', 'downFloor', 'dig', 'redGem', 'boss']);
Object.assign(dug.tiles[5], {id: 'dig', gate: true, tool: 'axes'});
const graph = partition(dug.tiles, 4, 1);
Object.assign(dug, {groups: graph.groups, boss: graph.owner.get(7)});
const tools = {...weights, axes: 1, axesPrice: 5};
const shortcut = expedition(dug, tools, () => 0);
assert.equal(shortcut.margin, 30);
assert.equal(expedition(dug, weights, () => 0).margin, -Infinity);
assert.equal(usage(dug, shortcut).axes, 1);
const commands = itinerary(dug, shortcut.order);
assert.deepEqual(commands.slice(-4), ['turn:right', 'item:pickaxe', 'right', 'right']);
const symmetric = corridor(ids);
assert.deepEqual(itinerary(symmetric, [{id: 'mirror', first: 0, second: 4}, ...best.order.slice(2)]),
  ['item:centerFly', 'right', 'right', 'right']);
assert.equal(allowance(0, 3), 0);
assert.equal(allowance(42, 1), 42);
assert.ok(allowance(100, 15) < allowance(100, 5));
assert.ok(allowance(100, 15, 0.26) < allowance(100, 15));
assert.equal(expedition(region, {...weights, maxDoors: 0}, () => 0).margin, -Infinity);
const flight = {...symmetric, useFlight: true, spawn: 4,
  flight: {ids: ['MT10', 'MT11'], anchor: 'MT0', stairs: [{upFloor: 3}, {downFloor: 4}]}};
assert.deepEqual(itinerary(flight, [flight.tiles[2]]), ['fly:MT10', 'left']);
const report = {route: ['item:pickaxe', 'fly:MT10'], before: {hp: 110}, damage: 50, state: {hp: 60}};
const plan = {order: [{hp: 30}], stock: {hp: 110}, margin: 60, spent: {axes: 1, mirrors: 0}};
assert.equal(ledger(100, plan, report).combat, 20);
assert.throws(() => ledger(100, plan, {...report, route: []}));
assert.throws(() => ledger(100, plan, {...report, damage: 55}));
const offer = account({order: [{id: 'yellowDoor'}, {id: 'yellowKey'}], stock: {greenGem: 1},
  spent: {axes: 0, mirrors: 0}, margin: 140}, {green: 1, ratio: 1, health: 100}, 0);
assert.equal(offer.minimum, 1);
assert.equal(offer.keys, 0);
const initial = {hp: 100, keys: 1, axes: 0, mirrors: 0};
const spend = {...offer, keys: -1, gain: 60, id: 1};
const later = {...offer, gain: 100};
assert.deepEqual(allocate(initial, [[offer, spend], [later]]).picks, [0, 0]);
assert.deepEqual(allocate({...initial, keys: 2}, [[offer, spend], [later]]).picks, [1, 0]);
assert.throws(() => allocate(initial, [[{...offer, requiredAxes: 1}]]), /affordable/);
const saveKey = {...offer, minimum: 0, gain: 0};
const spendKey = {...offer, keys: -1, gain: 90, id: 1};
const investLater = {...spendKey, gain: 150};
const reserve = allocate(initial, [[saveKey, spendKey], [saveKey, investLater]], 1);
assert.deepEqual(reserve.picks, [0, 1]);
assert.equal(reserve.hp, 250);
const available = {...region, axes: 0, mirrors: 0};
const restored = recost(available, JSON.parse(JSON.stringify({...best, weights})));
assert.equal(restored.margin, best.margin);
assert.equal(improveOrder(available, restored, 42).margin, best.margin);
assert.throws(() => recost(available, {order: [region.tiles[2]]}));
const refined = reorder(region, {...best, weights}, 30, () => 0.5);
assert.equal(refined.margin, best.margin);
const island = corridor(['', 'yellowKey', 'guard', '', 'redGem', '', '', 'boss'], 8);
island.walls = [];
assert.ok(!shortcuts(island).groups.some(group => group.tile.id === 'mirror'));
const islands = shortcuts(island, true);
const jump = islands.groups.find(group => group.tile.id === 'mirror');
assert.ok(islands.groups[islands.start].edges.includes(jump.index));
assert.ok(!islands.groups[jump.edges[1]].edges.includes(jump.index));
const crossing = expedition(islands, {...weights, mirrors: 1, mirrorsPrice: 0}, () => 0);
assert.equal(crossing.margin, 30);
assert.equal(crossing.order[1], jump.tile);
assert.deepEqual(itinerary(islands, crossing.order), ['right', 'item:centerFly', 'left', 'left']);
const branch = corridor(['', 'guard', 'guard', 'upFloor', 'downFloor', '', 'redGem', 'boss']);
branch.health = 150;
branch.groups[branch.start].edges.push(branch.groups.find(group => group.nodes.includes(4)).index);
const detour = {order: branch.tiles.slice(1, 3), weights};
const trimmed = reorder(branch, detour, 0, () => 0, true, true);
assert.equal(trimmed.margin, 80);
assert.deepEqual(trimmed.order, [branch.tiles[6]]);
assert.equal(reorder(region, {...best, weights}, 0, () => 0, true, true).margin, best.margin);
const outcome = {method: 'win', reason: 'Apeiria'};
const terminal = {remaining: 0, failed: false, length: 500};
const record = {outcome, before: {hp: 100}, damage: 90, margin: 10, state: {floorId: 'MT999', hp: 10}};
validateFinish(record, outcome, terminal, 500);
for (const change of [{remaining: 1}, {failed: true}, {length: 499}]) {
  assert.throws(() => validateFinish(record, outcome, {...terminal, ...change}, 500));
}
assert.throws(() => validateFinish(record, {method: 'lose'}, terminal, 500));
assert.throws(() => validateFinish({...record, damage: 91}, outcome, terminal, 500));
console.log('Checked region links, gate budget and generated inputs');

if (process.argv[2]) {
  const fs = require('node:fs');
  const path = require('node:path');
  const {createHash} = require('node:crypto');
  const [folder, filename] = process.argv.slice(2);
  assert.ok(filename, 'Expected <campaign-directory> <export.h5route>');
  const read = file => JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
  const completed = read('COMPLETE-100.json');
  const final = read('99/verified.json');
  const replay = fs.readFileSync(filename);
  const header = JSON.parse(replay);
  const receipt = JSON.parse(fs.readFileSync(`${filename}.json`));
  assert.equal(completed.regions, 100);
  assert.equal(completed.name, 'Apeiria');
  assert.equal(header.name, completed.name);
  assert.equal(header.version, completed.version);
  assert.equal(header.hard, final.state.hard);
  assert.equal(header.seed, 1729);
  assert.ok(header.route.length);
  assert.deepEqual(final.state, receipt.state);
  assert.equal(receipt.revision, completed.revision);
  assert.equal(receipt.inputs, completed.length);
  assert.equal(createHash('sha256').update(replay).digest('hex'), receipt.sha256);
  validateFinish(final, completed.outcome, completed.terminal, completed.length);
  console.log(`Matched ${completed.length} inputs, terminal receipt and exported replay checksum`);
}
