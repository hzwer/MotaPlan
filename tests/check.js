'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {compact} = require('../training/distill');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const {goals} = require('../solver/objectives');
const documented = [...read('README.md').matchAll(/^\|[^|]+([↑↓])\s*\|[^|]*\d[^|]*\|\s*`(\w+)`\s*\|$/gm)];
assert.equal(goals.length, 8);
assert.deepEqual(documented.map(match => match[2]).sort(), [...goals].sort());
for (const [, direction, goal] of documented) assert.equal(direction, goal === 'min_moves' ? '↓' : '↑');
for (const command of Object.values(require('../package.json').scripts)) {
  const [, entry] = command.split(' ');
  assert.ok(fs.statSync(path.join(root, entry)).isFile(), entry);
}
for (const directory of ['opening', 'pipeline', 'solver', 'tools', 'training']) {
  for (const file of fs.readdirSync(path.join(root, directory)).filter(name => name.endsWith('.js'))) {
    const code = read(path.join(directory, file));
    for (const [, dependency] of code.matchAll(/require\(['"](\.[^'"]+)['"]\)/g))
      require.resolve(path.resolve(root, directory, dependency));
  }
}
console.log(`Checked ${goals.length} documented objectives, command entry points and module paths`);
const {encode, decode} = require('../opening/records');
const data = JSON.parse(read('model/cases.json'));
const model = decode(data);
assert.deepEqual(encode(model), data);
assert.equal(model.source.scope, 'first-region');
const {audit} = require('../tools/audit');
const report = audit(model, []);
assert.ok(report.rows.every(row => !row.afterBoss));
assert.ok(report.rows.every(row => !['collect', 'potion'].includes(row.kind)));
assert.throws(() => audit(model, [{}]));
assert.deepEqual(audit(model, [{rule: 'free-pickup', id: 'yellowKey'}]).pickups, {yellowKey: 1});
const {compileMetric} = require('../opening/metric');
const metric = compileMetric(model);
const probe = model.vectors[0].slice();
probe[model.schema.names.indexOf('flag_f10_win')] = 1;
for (const query of [model.vectors[0], probe]) {
  const prepared = metric.prepare(query.slice());
  for (const end of [model.schema.stateSize, query.length]) {
    for (const target of model.vectors.slice(0, 5))
      assert.equal(metric.distance(prepared, target, end), metric.distance(query, target, end));
  }
}
const {pickupFor} = require('../opening/pickup');
const point = {fid: 'test', x: 2, y: 1, info: {id: 'yellowKey', cls: 'items'}};
const start = {flags: {}, items: {yellowKey: 0}, floorId: 'test', x: 1, y: 1,
  hp: 10, atk: 1, def: 1, money: 0, getTileCheckDamage: () => 0,
  clone() { return {...this, flags: {...this.flags}, items: {...this.items}}; }};
function tryPickup(change, returnPath = true) {
  const nav = {computeFrontier: () => ({frontier: [point], reachable: {test: {14: returnPath}}})};
  return pickupFor({nav, valid: () => true, applySearch(after) { after.items.yellowKey++; change(after); }}, start);
}
assert.equal(tryPickup(() => {}).action.rule, 'free-pickup');
assert.equal(tryPickup(after => after.hp--), null);
assert.equal(tryPickup(after => { after.flags.story = true; }), null);
assert.equal(tryPickup(() => {}, false), null);
assert.equal(start.items.yellowKey, 0);
const dimensions = model.schema.names.length;
assert.equal(model.schema.version, 4);
assert.equal(model.weights.length, dimensions);
assert.equal(model.scales.length, dimensions);
assert.ok(model.weights.every(weight => Number.isFinite(weight) && weight >= 0));
assert.ok(model.scales.every(scale => Number.isFinite(scale) && scale > 0));
assert.ok(model.vectors.length >= 48 && model.vectors.length < 1235);
for (const row of model.vectors) {
  assert.equal(row.length, dimensions);
  assert.ok(row.every(Number.isFinite));
}
assert.ok(!('plan' in model || 'tokens' in model || 'route' in model));
const sample = {schema: {names: ['kind_shop', 'kind_fight', 'hp']}, weights: [1, 1, 1],
  vectors: [[1,0,1], [0,1,3], [1,0,3], [0,1,5]]};
assert.deepEqual(compact(sample, 2).vectors, [[1,0,2], [0,1,4]]);
assert.throws(() => compact(sample, 1));

const {RulePolicy} = require('../solver/actions');
assert.equal(RulePolicy.prototype.nearestState, undefined);
const visited = new Set();
function checkRuleDependencies(file) {
  if (visited.has(file)) return;
  visited.add(file);
  const code = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(code, /\b(?:CasePolicy|caseModel|nearestState|MOTA_MODEL)\b|cases\.json|\.\.\/(?:opening|training)\//, file);
  for (const [,dependency] of code.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
    checkRuleDependencies(require.resolve(path.resolve(path.dirname(file), dependency)));
  }
}
for (const entry of ['solver/search.js', 'pipeline/plan.js', 'pipeline/ending.js', 'pipeline/trim.js']) {
  checkRuleDependencies(path.join(root, entry));
}
const {CasePolicy} = require('../opening/policy');
const boundary = {firstRegion: true, nearestState() { throw Error('Lookahead crossed the boundary'); }};
const afterBoss = {flags: {f10_win: true}, hp: 1, items: {yellowKey: 0}};
assert.equal(CasePolicy.prototype.probe.call(boundary, afterBoss, 4, {}).steps, 0);
console.log(`Checked ${visited.size} downstream modules and the first-region lookahead cutoff`);

let checked = 0;
for (const file of ['README.md', 'AGENT_ANATOMY.md', 'MOTA_AGENT.md']) {
  const text = read(file);
  for (const section of text.split(/(?=^#{1,3} )/m).filter(part => part.trim())) {
    assert.match(section, /\.js#L\d+/, `${file}: missing code reference in ${section.split('\n')[0]}`);
  }
  for (const [,link] of text.matchAll(/\]\(([^)]+)\)/g)) {
    if (link.startsWith('https://')) continue;
    const [target, anchor] = link.split('#');
    const source = read(target);
    if (!anchor) continue;
    const range = /^L(\d+)(?:-L(\d+))?$/.exec(anchor);
    assert.ok(range, link);
    const lines = source.trimEnd().split('\n');
    const start = Number(range[1]), end = Number(range[2] || range[1]);
    assert.ok(start >= 1 && start <= end && end <= lines.length && lines[start - 1].trim(), link);
    checked++;
  }
}
console.log(`Checked ${model.vectors.length} × ${dimensions} model and ${checked} source links`);
