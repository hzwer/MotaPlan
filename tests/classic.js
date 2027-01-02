'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {save} = require('../pipeline/artifacts');
const verified = require('./verified.json');

const project = path.resolve(__dirname, '..');
const output = path.resolve(process.argv[2]);
const reference = path.join(output, 'reference');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const node = (args, folder = output) => execFileSync(process.execPath, args, {
  cwd: project, stdio: 'inherit', env: {...process.env, MOTA_OUTPUT: folder}
});
fs.mkdirSync(reference, {recursive: true});
const commit = execFileSync('git', ['rev-parse', 'a449a03^{commit}'], {cwd: project, encoding: 'utf8'}).trim();
execFileSync('tar', ['-x', '-C', reference], {input: execFileSync('git', ['archive', commit], {cwd: project})});
const report = {commit, elapsed: {}};
for (const [index, [goal, expected]] of Object.entries(verified.runs).entries()) {
  const times = {};
  for (const variant of index % 2 ? ['current', 'base'] : ['base', 'current']) {
    const source = variant === 'base' ? reference : project;
    const folder = path.join(output, variant);
    const run = path.join(folder, goal);
    const marker = path.join(run, 'COMPLETE.json');
    if (!fs.existsSync(marker)) node([path.join(source, 'cli.js'), 'solve', goal, '--goal', goal], folder);
    assert.equal(digest(path.join(run, 'route.h5route.json')), expected.route_sha256, `${variant}/${goal}`);
    times[variant] = JSON.parse(fs.readFileSync(marker)).elapsed;
  }
  report.elapsed[goal] = times;
  save(path.join(output, 'progress.json'), report);
  console.log(goal, times);
}
const refined = path.join(output, 'refined');
if (!fs.existsSync(refined)) node(['tools/refine.js', path.join(output, 'current'), refined]);
node(['tests/check.js', '--refined', refined]);
node(['tests/advance-shop.js', path.join(refined, 'hp-before.h5route')]);
save(path.join(output, 'COMPLETE.json'), report);
