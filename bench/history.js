'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function summarize(rows) {
  let maps = 0, trials = 0, updates = 0, lastGain = null, sinceGain = 0, drained = 0;
  for (const [index, row] of rows.entries()) {
    assert.equal(row.round, index);
    trials += row.trials;
    sinceGain += row.trials;
    if (row.queued === 0) drained++;
    if (!row.verified) continue;
    updates++;
    if (row.best.floors.length > maps) {
      maps = row.best.floors.length;
      lastGain = index + 1;
      sinceGain = 0;
    }
  }
  return {trials, maps, updates, lastGain, sinceGain, drained};
}

function report(folder, count) {
  const read = (...parts) => JSON.parse(fs.readFileSync(path.join(folder, ...parts), 'utf8'));
  const {index, names} = read('schedule.json');
  const complete = Math.floor(index / names.length);
  const rounds = count === undefined ? complete : Number(count);
  assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && rounds <= complete && rounds <= 100,
    `Expected 1 to ${Math.min(complete, 100)} complete rounds`);
  const history = names.map(name => Array.from({length: rounds}, (_, number) => {
    const row = read(name, `round-${number}.json`);
    assert.equal(row.name, name);
    return row;
  }));
  console.table(history.map((rows, index) => ({name: names[index], ...summarize(rows)})));
  let trials = 0, updates = 0;
  const coverage = names.map(() => 0);
  for (let number = 0; number < rounds; number++) {
    for (const [index, rows] of history.entries()) {
      const row = rows[number];
      trials += row.trials;
      if (!row.verified) continue;
      updates++;
      coverage[index] = Math.max(coverage[index], row.best.floors.length);
    }
    const maps = coverage.reduce((sum, value) => sum + value, 0);
    console.log(`round=${number + 1} trials=${trials} updates=${updates} maps=${maps}`);
  }
}

function compareBatches(control, experiment) {
  const read = (...parts) => JSON.parse(fs.readFileSync(path.join(...parts), 'utf8'));
  const batch = read(control, 'batch.json');
  assert.deepEqual(read(experiment, 'batch.json'), batch, 'Different inputs or budgets');
  const {names, rounds} = batch;
  const records = [control, experiment].map(folder => {
    const finished = read(folder, 'FINISHED.json');
    assert.equal(finished.slots, names.length * rounds);
    assert.deepEqual(finished.failed, []);
    return Array.from({length: rounds}, (_, round) => read(folder, `round-${round}.json`));
  });
  return names.map((name, index) => {
    const [before, after] = records.map(rows => rows.map(round => round[index]));
    for (const row of [...before, ...after]) assert.equal(row.name, name);
    assert.deepEqual(before[0].prior, after[0].prior, `Different baseline for ${name}`);
    const [base, next] = [before.at(-1), after.at(-1)];
    const difference = (left, right) => left.filter(id => !right.includes(id)).join(',');
    const end = row => `${row.state.floorId} (${row.state.hp} HP)`;
    const failures = rows => rows.filter(row => row.verifyError).length;
    return {name, control: base.floors.length, experiment: next.floors.length,
      added: difference(next.floors, base.floors), lost: difference(base.floors, next.floors),
      oldEnd: end(base), newEnd: end(next), verifyErrors: `${failures(before)} → ${failures(after)}`};
  });
}

if (require.main === module) {
  if (process.argv[2] === '--compare') console.table(compareBatches(...process.argv.slice(3)));
  else report(...process.argv.slice(2));
}
module.exports = {summarize, compareBatches};
