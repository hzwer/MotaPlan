'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {roster, tower, shopActions} = require('../../bench/strategy/towers');
const {observe, hybrid} = require('../../bench/transfer');
const {position} = require('../../bench/strategy/branches');
const {FloorMemory} = require('../../bench/strategy/floor-memory');

const names = roster();
assert.equal(new Set(names).size, 10);
assert.deepEqual(names.filter(name => tower(name).classic), ['51']);
assert.throws(() => tower('unknown'), /Unknown tower/);
const document = fs.readFileSync(path.join(__dirname, '../../docs/bench.md'), 'utf8');
assert.deepEqual(Array.from(document.matchAll(/\/tower\/\?name=([\w-]+)\)/g), match => match[1]), names);
for (const name of names) {
  const config = tower(name);
  assert.deepEqual(config.fixture.prefix.filter(token => token.startsWith('choices:')), config.menu);
  assert.ok(config.menu.every(token => /^choices:\d+$/.test(token)));
  for (const id of config.shops) {
    const actions = shopActions(config, {id});
    assert.ok(actions.every(action => action.kind === 'shop' && action.id === id));
    assert.deepEqual(actions.map(action => action.category), ['expShop', 'pinkShop'].includes(id) ? ['atk', 'def'] : ['hp', 'atk', 'def']);
  }
}

const floorId = 'start';
const hero = {hp: 100, atk: 10, def: 10, loc: {x: 0, y: 0, direction: 'right'}, items: {}};
const slime = {id: 'slime', cls: 'enemy48', noPass: true};
const exit = {id: 'upFloor', trigger: 'changeFloor'};
const floor = {width: 3, height: 1, changeFloor: {'2,0': {floorId: ':next'}}};
global.core = {status: {floorId, hero}, floors: {start: floor}, floorIds: [floorId],
  getFlag: () => 0, canMoveHero: () => true, noPass: () => false,
  getBlock: col => col === 1 ? {block: {event: slime}} : col === 2 ? {event: exit} : null,
  material: {enemys: {slime: {atk: 15, def: 0, hp: 10}}}, enemys: {getDamage: () => 5}};
try {
  const local = observe();
  const full = observe(true);
  assert.equal(position(local), position(full));
  assert.equal(full.targets[0].loss, full.cells[1].loss);
  assert.equal(full.cells[2].forward, true);
  for (const name of names) {
    const choice = hybrid(full, tower(name), null, new Map(), new FloorMemory());
    assert.equal(choice.action.id, 'slime');
    assert.equal(choice.milestones[0].id, 'upFloor');
  }
  const sealed = {...full, cells: full.cells.map(cell => ({...cell, forward: false}))};
  const fallback = hybrid(sealed, tower('51'), null, new Map(), new FloorMemory());
  assert.equal(fallback.blocker, 'no-forward-route');
  assert.equal(fallback.action.id, 'slime');
} finally {
  delete global.core;
}

if (require.main === module && process.argv[2]) {
  const folder = process.argv[2];
  const read = file => JSON.parse(fs.readFileSync(path.join(folder, file)));
  const {selected, mode} = read('COMPLETE.json');
  assert.deepEqual(selected, names);
  let replayed = 0;
  for (const name of names) {
    const report = read(`${name}.json`);
    assert.equal(report.name, name);
    assert.equal(report.mode, mode);
    assert.equal(report.error, undefined, `${name}: ${report.error}`);
    if (report.floors.length > 1) {
      assert.equal(report.verified?.floorId, report.floors.at(-1).floorId, `${name}: ${report.verifyError}`);
      replayed++;
    }
  }
  console.log(`${mode}: ${names.length} reports, ${replayed} multi-map replays matched`);
}
console.log('Checked tower registry, shared observations and planner handoff');
