'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {roster, summarize} = require('../../bench/runtime/profile');

const sample = summarize({main: {version: '4.4.5'}, core: {
  floorIds: ['start', 'next'],
  floors: {start: {width: 23, height: 99, events: {}, afterBattle: {boss: []}},
    next: {map: [[0, 0]], eachArrive: ['event']}},
  events: {startGame() {}}
}});
assert.deepEqual(new Set(sample.dimensions), new Set(['2x1', '23x99']));
assert.deepEqual(sample.features, {afterBattle: 1, eachArrive: 1});
assert.equal(sample.engine, null);
assert.ok(sample.missing.includes('getDamageInfo'));
assert.ok(!sample.missing.includes('events.startGame'));

const text = fs.readFileSync(path.join(__dirname, '../../docs/catalog.md'), 'utf8');
const names = roster();
const rows = text.split('\n').filter(line => line.startsWith('| D'))
  .map(line => line.split('|').slice(1, -1).map(value => value.trim()));
const active = fs.readFileSync(path.join(__dirname, '../../docs/bench.md'), 'utf8');
const ids = Array.from(active.matchAll(/^\| (D\d+) \|/gm), match => match[1]);
assert.equal(ids.length, names.length);
for (const [index, name] of names.entries()) {
  const id = ids[index];
  const entries = rows.filter(row => row[0] === id);
  assert.equal(entries.length, 3, id);
  const [tower, release, mechanics] = entries;
  assert.ok(tower[1].endsWith(`?name=${name})`), id);
  assert.ok(release[1] && release[2] && release[3], id);
  if (!process.argv[2]) continue;
  const record = JSON.parse(fs.readFileSync(path.join(process.argv[2], `${name}.json`), 'utf8'));
  assert.equal(record.name, name);
  assert.equal(record.version, release[1], `${name}: game version`);
  assert.equal(String(record.revision), release[2], `${name}: page revision`);
  assert.equal(record.engine ?? '未声明', mechanics[1], `${name}: engine`);
  assert.equal(record.loaded, record.declared, `${name}: incomplete floors`);
  assert.equal(record.loaded, Number(mechanics[2]), `${name}: floors`);
  const counts = ['autoEvent', 'afterBattle', 'eachArrive'].map(key => record.features[key] ?? 0);
  assert.equal(counts.join(' / '), mechanics[3], `${name}: event counts`);
}
console.log(process.argv[2] ? `Matched all ${names.length} runtime profiles` : `Checked ${names.length} development targets and profile extraction`);
