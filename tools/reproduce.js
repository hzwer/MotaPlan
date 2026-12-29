'use strict';
const fs = require('node:fs');
const path = require('node:path');
const execute = require('node:util').promisify(require('node:child_process').execFile);
const {resourceGoals, routeGoals} = require('../strategy/objectives');
const {save} = require('../pipeline/artifacts');
const {simulate} = require('./replay');

async function reproduce(id, jobs) {
  if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id)) throw Error('Use a new run ID');
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 6) throw Error('Use 1 to 6 workers');
  const output = path.resolve(process.env.MOTA_OUTPUT || 'runs');
  fs.mkdirSync(output, {recursive: true});
  const folder = path.join(output, id);
  fs.mkdirSync(folder);
  const targets = [...resourceGoals, 'min_moves'];
  const scores = {}, receipts = {}, pageErrors = {};
  async function worker() {
    while (targets.length) {
      const goal = targets.shift();
      const run = path.join(folder, goal);
      await execute(process.execPath, [require.resolve('../cli'), 'solve', goal, '--goal', goal], {
        env: {...process.env, MOTA_OUTPUT: folder}
      });
      const read = name => JSON.parse(fs.readFileSync(path.join(run, name)));
      const expected = read('RESULT.json').checkpoint.state;
      const result = await simulate(read('route.h5route.json'), {
        metric: goal === 'min_moves' ? 'min_moves' : 'hp',
        progress: state => save(path.join(run, 'REPLAY_PROGRESS.json'), state)
      });
      save(path.join(run, 'REPLAY.json'), result);
      if (result.errors.length) pageErrors[goal] = result.errors;
      for (const field of ['hp', 'atk', 'def', 'money']) {
        if (result[field] !== expected[field]) throw Error(`${goal}: ${field} differs from simulation`);
      }
      if (result.inventory.yellowKeys !== expected.items.yellowKey ||
          result.inventory.beforeYellowKeys !== expected.items.yellowKey ||
          result.inventory.beforeMoney !== expected.money) throw Error(`${goal}: inventory mismatch`);
      const values = {...result, yellow_keys: result.inventory.yellowKeys};
      if (goal === 'min_moves') {
        for (const target of routeGoals) scores[target] = target === 'min_moves' ? result.moves : result.census[target];
      } else scores[goal] = values[goal];
      receipts[goal] = `${goal}/REPLAY.json`;
      save(path.join(folder, 'PROGRESS.json'), {scores, receipts});
    }
  }
  await Promise.all(Array.from({length: jobs}, worker));
  save(path.join(folder, 'COMPLETE.json'), {scores, receipts, pageErrors});
  console.log(JSON.stringify(scores));
}

reproduce(process.argv[2], Number(process.argv[3] || 1)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
