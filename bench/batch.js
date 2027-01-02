'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {save} = require('../pipeline/artifacts');
const {roster} = require('./strategy/towers');
const {explore} = require('./night');

const read = file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : null;

function compare(status, verified) {
  const base = status.baseline;
  if (!verified) return 'unverified';
  if (!base) return 'initial';
  if (verified.floors.length > base.maps) return 'more-maps';
  return status.verified ? 'higher-score' : 'unchanged';
}

function summarize(folder, round) {
  return roster().map(name => {
    const record = read(path.join(folder, name, `result-${round}.json`));
    return record || {name, round, result: 'pending'};
  });
}

async function run(profiles, folder, prior, milestones, seconds = '60', rounds = '1') {
  if (!folder || !prior || !milestones) throw Error('Expected <profiles> <new-output> <prior> <milestones> [seconds] [rounds]');
  assert.ok(Number.isInteger(+seconds) && +seconds >= 10 && +seconds <= 900);
  assert.ok(Number.isInteger(+rounds) && +rounds >= 1 && +rounds <= 24);
  const names = roster();
  const manifest = {names, profiles, prior, milestones, seconds: +seconds, rounds: +rounds};
  const file = path.join(folder, 'batch.json');
  assert.notEqual(path.resolve(folder), path.resolve(prior));
  assert.notEqual(path.resolve(folder), path.resolve(milestones));
  const inputs = names.map(name => {
    const profile = read(path.join(profiles, `${name}.json`));
    assert.equal(profile?.name, name);
    const previous = read(path.join(prior, name, 'verified.json'));
    if (previous) {
      assert.equal(previous.name, name);
      assert.equal(previous.revision, profile.revision);
    }
    return {profile, previous};
  });
  fs.mkdirSync(folder, {recursive: true});
  if (fs.existsSync(file)) assert.deepEqual(read(file), manifest);
  else save(file, manifest);
  for (let round = 0; round < +rounds; round++) {
    const pending = inputs.slice();
    async function worker() {
      while (pending.length) {
        const {profile, previous} = pending.shift();
        const {name} = profile;
        const directory = path.join(folder, name);
        const marker = path.join(directory, `result-${round}.json`);
        if (fs.existsSync(marker)) continue;
        fs.mkdirSync(directory, {recursive: true});
        const started = new Date().toISOString();
        console.log('start', started, round, name);
        let browser, result;
        try {
          browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
          const status = await explore(browser, profile, directory, round,
            Date.now() + 1000 * seconds, {previous, milestones, offset: 2});
          const verified = read(path.join(directory, 'verified.json'));
          result = {name, round, started, result: compare(status, verified), trials: status.trials,
            errors: status.errors, tools: status.toolUses, prior: status.baseline, floors: verified?.floors,
            state: verified?.state, depth: verified?.actions.length, verifyError: status.verifyError,
            restoreError: status.restoreError, lastFailedAction: status.lastFailedAction};
        } catch (error) {
          result = {name, round, started, result: 'failed', error: error.message.slice(0, 300)};
        } finally {
          if (browser) await browser.close();
        }
        result.finished = new Date().toISOString();
        save(marker, result);
        console.log(JSON.stringify(result));
      }
    }
    await Promise.all([worker(), worker()]);
    save(path.join(folder, `round-${round}.json`), summarize(folder, round));
  }
  const rows = Array.from({length: +rounds}, (_, round) => summarize(folder, round)).flat();
  const failed = rows.filter(row => ['failed', 'unverified', 'pending'].includes(row.result));
  save(path.join(folder, 'FINISHED.json'), {ended: new Date().toISOString(), slots: rows.length, failed});
  if (failed.length) process.exitCode = 1;
}

if (require.main === module) run(...process.argv.slice(2));
module.exports = {compare, summarize};
