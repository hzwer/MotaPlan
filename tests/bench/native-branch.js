'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {roster} = require('../../bench/strategy/towers');
const {cases, differences, validate, restoreAbsentTimers} = require('../../bench/runtime/native-branch');

const names = roster();
assert.deepEqual(Object.keys(cases).sort(), [...names].sort());
assert.deepEqual(differences({maps: 'a', flags: 'b'}, {flags: 'b', maps: 'a'}), []);
assert.deepEqual(differences({maps: 'a', flags: 'b'}, {maps: 'c', items: 'd'}), ['maps', 'flags', 'items']);
assert.deepEqual(differences({flags: 'a', 'hero.flags': 'b'}, {flags: 'a', 'hero.flags': 'c'}), ['hero.flags']);

const release = {name: 'OneStepToHell', version: 'Ver 2.9', engine: '2.9', revision: 200};
const loaded = {lastTime: 0, lastWeatherTime: 0, unrelated: 0};
for (const other of [{name: '24'}, {version: 'Ver 3'}, {engine: '3'}, {revision: 201}]) {
  assert.deepEqual(restoreAbsentTimers({...release, ...other}, {}, loaded), []);
}
assert.deepEqual(restoreAbsentTimers(release, {}, loaded), ['lastTime', 'lastWeatherTime']);
assert.deepEqual(loaded, {unrelated: 0});
assert.deepEqual(restoreAbsentTimers(release, {}, loaded), []);
const saved = Object.freeze({lastTime: 0, lastWeatherTime: 80});
const changed = {lastTime: 0, lastWeatherTime: 0};
assert.deepEqual(restoreAbsentTimers(release, saved, changed), []);
assert.deepEqual(differences(saved, changed), ['lastWeatherTime']);
const active = {lastTime: 1, lastWeatherTime: 0};
assert.deepEqual(restoreAbsentTimers(release, {}, active), ['lastWeatherTime']);
assert.deepEqual(active, {lastTime: 1});

function verify(profiles, results) {
  const protocol = fs.readFileSync(path.join(results, 'COMPLETE'), 'utf8').trim();
  const read = (directory, file) => JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
  const fallback = [];
  for (const name of names) {
    const profile = read(profiles, `${name}.json`);
    const report = read(results, `${name}.result.json`);
    assert.equal(profile.name, name);
    assert.equal(report.protocol, protocol);
    validate(report, profile, cases[name]);
    assert.equal(report.actions, 2 * report.left.length + report.right.length);
    assert.notDeepEqual(report.left, report.right);
    for (const field of ['hero', 'hero.loc', 'maps', 'floorId', 'route', 'hero.items']) {
      assert.ok(report.fields.includes(field), `${name} missing ${field}`);
    }
    assert.ok(report.changed.some(key => ['hero.loc', 'hero.items', 'maps', 'floorId'].includes(key)), name);
    assert.throws(() => validate({...report, revision: 'stale'}, profile, cases[name]));
    assert.throws(() => validate({...report, protocol: 'old'}, profile, cases[name]));
    if (report.mode === 'prefix-only') {
      fallback.push(name);
      assert.throws(() => validate({...report, mode: 'restore'}, profile, cases[name]));
    }
  }
  console.log(`Checked ${names.length} branch cases: ${names.length - fallback.length} restore; prefix-only: ${fallback.join(', ') || 'none'}`);
}

if (process.argv.length === 4) verify(process.argv[2], process.argv[3]);
else if (process.argv.length === 2) console.log('Checked development roster and branch comparison fields');
else throw Error('Usage: node tests/bench/native-branch.js [profile-directory result-directory]');
