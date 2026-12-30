'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {goals, routeGoals} = require('../strategy/objectives');
const {pickupFor} = require('../strategy/pickup');
const verified = require('./verified.json');
require('./policy');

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
