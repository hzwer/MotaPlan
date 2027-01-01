'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {goals, routeGoals} = require('../strategy/objectives');
const {pickupFor} = require('../strategy/pickup');
const {opportunities, opportunityDelta} = require('../strategy/candidates');
const {statDelta, inventoryDelta, actionEffects} = require('../strategy/game');
const {explainRule} = require('../tools/explain');
const verified = require('./verified.json');
require('./policy');
require('./dependencies');
require('./causes');

const hero = {hp: 100, atk: 10, def: 8, money: 40, x: 1};
assert.deepEqual(statDelta(hero, {...hero, hp: 85, atk: 12, money: 0, x: 2}),
  {hp: -15, atk: 2, money: -40});
assert.deepEqual(statDelta(hero, {...hero, def: 12, hp: 180}), {hp: 80, def: 4});
assert.deepEqual(statDelta(hero, hero), {});

const startState = {...hero, items: {key: 1}};
assert.deepEqual(actionEffects(startState, {...hero, atk: 13, def: 6, items: {}}), {
  stats: {atk: 3, def: -2}, items: {key: -1}, statGain: 3, boost: false
});
assert.deepEqual(actionEffects(startState, {...startState, atk: 11, def: 10}), {
  stats: {atk: 1, def: 2}, items: {}, statGain: 3, boost: true
});

const shared = [[0, 0]];
const beforeMap = {...startState, maps: {hall: [[0, 9], [0, 0]], loft: shared}};
const afterMap = {...startState, maps: {hall: [[0, 0], [0, 0]], loft: shared}, fgmaps: {loft: [[0, 4]]}};
const access = {
  before: {reachable: {hall: Uint8Array.of(1, 0, 1, 0)}},
  after: {reachable: {hall: Uint8Array.of(1, 1, 0, 0), loft: Uint8Array.of(1, 0)}}
};
const {space} = actionEffects(beforeMap, afterMap, access);
assert.deepEqual(space, {
  tiles: [
    {layer: 'maps', floor: 'hall', x: 1, y: 0, from: 9, to: 0},
    {layer: 'fgmaps', floor: 'loft', x: 1, y: 0, from: 0, to: 4}
  ],
  opened: [{floor: 'hall', x: 1, y: 0}, {floor: 'loft', x: 0, y: 0}],
  closed: [{floor: 'hall', x: 0, y: 1}]
});
const reverse = actionEffects(afterMap, beforeMap, {before: access.after, after: access.before});
assert.deepEqual(reverse.space.closed, space.opened);
assert.deepEqual(actionEffects(beforeMap, beforeMap, {before: access.before, after: access.before}).space,
  {tiles: [], opened: [], closed: []});
assert.match(explainRule([{action: {category: 'door'}, rule: 'only-option', changes: {}, space}], 1),
  /新增 2 格，失去 1 格/);

const frontier = [
  {fid: 'hall', x: 1, y: 2, info: {id: 'yellowDoor'}},
  {fid: 'hall', x: 2, y: 2}
];
const adapter = {shops: {'hall:2,2': 1}, access: () => ({frontier, reachable: {}})};
const empty = {items: {}, money: 0, flags: {times1: 0}};
const funded = {...empty, items: {yellowKey: 1}, money: 20};
const initial = opportunities(adapter, empty).targets;
const unlocked = opportunities(adapter, funded).targets;
const targets = opportunityDelta(initial, unlocked);
assert.deepEqual(targets, {added: [
  {category: 'door', floor: 'hall', x: 1, y: 2, id: 'yellowDoor'},
  {category: 'shop', floor: 'hall', x: 2, y: 2}
], removed: []});
assert.deepEqual(opportunityDelta(unlocked, initial).removed, targets.added);
assert.deepEqual(opportunityDelta(unlocked, opportunities(adapter, funded).targets), {added: [], removed: []});
assert.match(explainRule([{action: {category: 'collect'}, rule: 'only-option', changes: {}, space: {...space, targets}}], 1),
  /新增候选（2）：黄门 hall \(1,2\)、商店 hall \(2,2\)/);

assert.deepEqual(inventoryDelta(
  {key: 2, rope: 1, lamp: 1, token: 1},
  {key: 1, lamp: 1, token: 0, gem: 2}
), {key: -1, rope: -1, token: -1, gem: 2});

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
assert.equal(digest(path.join(root, 'model/policy.json')), verified.model_sha256);
const text = read('README.md');
if (process.argv[2] === '--refined') {
  const folder = path.resolve(process.argv[3]);
  for (const [goal, run] of Object.entries(verified.refined)) {
    assert.equal(digest(path.join(folder, `${goal}.h5route`)), run.route_sha256, goal);
  }
  console.log('Matched all six refined replays');
}
assert.equal(goals.length, 8);
for (const document of [text, read('README.en.md')]) {
  const documented = [...document.matchAll(/^\|[^|]+([↑↓])\s*\|([^|]+)\|([^|]+)\|\s*`(\w+)`\s*\|$/gm)];
  assert.deepEqual(documented.map(match => match[4]).sort(), [...goals].sort());
  for (const [, direction, original, refined, goal] of documented) {
    assert.equal(direction, goal === 'min_moves' ? '↓' : '↑');
    const run = routeGoals.includes(goal) ? 'min_moves' : goal;
    const field = goal === 'min_moves' ? 'moves' : goal;
    assert.equal(Number(original.replace(/[*,]/g, '')), verified.runs[run][field], goal);
    assert.equal(Number(refined.replace(/[*,]/g, '')), verified.refined[run][field], goal);
  }
}
for (const command of Object.values(require('../package.json').scripts)) {
  const [, entry] = command.split(' ');
  assert.ok(fs.statSync(path.join(root, entry)).isFile(), entry);
}
for (const directory of ['pipeline', 'strategy', 'tools']) {
  for (const file of fs.readdirSync(path.join(root, directory)).filter(name => name.endsWith('.js'))) {
    const code = read(path.join(directory, file));
    for (const [, dependency] of code.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
      assert.ok(!dependency.includes('tests/'));
      require.resolve(path.resolve(root, directory, dependency));
    }
  }
}
let links = 0;
for (const [, link] of text.matchAll(/\]\(([^)]+)\)/g)) {
  if (link.startsWith('https://')) continue;
  if (link.startsWith('#')) {
    assert.ok(text.split('\n').some(line => /^#+ /.test(line) && line.replace(/^#+ /, '') === link.slice(1)), link);
    continue;
  }
  const [file, anchor] = link.split('#');
  const lines = read(file).trimEnd().split('\n');
  if (!anchor) continue;
  const range = /^L(\d+)(?:-L(\d+))?$/.exec(anchor);
  assert.ok(range, link);
  const start = Number(range[1]), end = Number(range[2] || range[1]);
  assert.ok(start >= 1 && start <= end && end <= lines.length && lines[start - 1].trim(), link);
  links++;
}
const point = {fid: 'test', x: 2, y: 1, info: {id: 'yellowKey', cls: 'items'}};
const start = {flags: {}, items: {yellowKey: 0}, floorId: 'test', x: 1, y: 1,
  hp: 10, atk: 1, def: 1, money: 0, getTileCheckDamage: () => 0,
  clone() { return {...this, flags: {...this.flags}, items: {...this.items}}; }};
function tryPickup(change, returnPath = true) {
  const access = () => ({frontier: [point], reachable: {test: {14: returnPath}}});
  return pickupFor({access, valid: () => true, apply(after) { after.items.yellowKey++; change(after); }}, start);
}
assert.equal(tryPickup(() => {}).action.rule, 'free-pickup');
assert.equal(tryPickup(after => after.hp--), null);
assert.equal(tryPickup(after => { after.flags.story = true; }), null);
assert.equal(tryPickup(() => {}, false), null);
assert.equal(start.items.yellowKey, 0);
console.log(`Checked ${goals.length} scores, ${links} code links, safe pickups and module imports`);

if (process.argv[2] && process.argv[2] !== '--refined') {
  const folder = path.resolve(process.argv[2]);
  const {scores} = JSON.parse(fs.readFileSync(path.join(folder, 'COMPLETE.json')));
  for (const [goal, run] of Object.entries(verified.runs)) {
    assert.equal(digest(path.join(folder, goal, 'route.h5route.json')), run.route_sha256, goal);
    for (const field of goal === 'min_moves' ? routeGoals : [goal])
      assert.equal(scores[field], run[field === 'min_moves' ? 'moves' : field], field);
  }
  console.log('Matched all six replays and eight scores');
}
