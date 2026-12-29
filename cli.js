'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const [operation, id, ...args] = process.argv.slice(2);
const scripts = {solve: 'campaign.js', classic: 'classic_beam.js', trim: 'route_trim.js'};
const option = flag => args[args.indexOf(flag) + 1];
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value);
if (!Object.hasOwn(scripts, operation) || !validId(id) || args.includes('--id')) {
  throw Error('Usage: node cli.js <solve|classic|trim> <new-run-id> [options]');
}
const game = path.resolve(process.env.MOTA_GAME || 'game-delivery');
const output = path.resolve(process.env.MOTA_OUTPUT || 'runs');
const run = path.join(output, id);
const model = path.resolve(process.env.MOTA_MODEL || path.join(__dirname, 'model/cases.json'));
for (const file of ['engine.js', 'frontier.js', 'project/items.js']) {
  if (!fs.existsSync(path.join(game, file))) throw Error(`Set MOTA_GAME: missing ${file} in ${game}`);
}
if (operation === 'trim') {
  if (!args.includes('--source') || !validId(option('--source')) || !args.includes('--trim'))
    throw Error('Use --source <existing-run-id> --trim <goal>');
  if (!['hp','atk','def','money','yellow_keys','monsters','slimes','min_moves'].includes(option('--trim')))
    throw Error('Unknown goal');
  if (args.includes('--branch') && !validId(option('--branch'))) throw Error('Invalid branch');
  if (args.includes('--blocks') && !args.includes('--reorder')) args.push('--reorder');
  if (!fs.existsSync(path.join(output, option('--source'), 'RESULT.json'))) throw Error('Missing source result');
}
if (operation === 'classic' && !args.includes('--width')) args.push('--width', '8');
if (operation !== 'solve' && !args.includes('--seconds')) args.push('--seconds', '441');
if (operation === 'solve') {
  fs.accessSync(model, fs.constants.R_OK);
  if (JSON.parse(fs.readFileSync(model)).source?.scope === 'first-region' && !args.includes('--first-region'))
    args.push('--first-region');
  args.unshift('--model', model);
}
fs.mkdirSync(output, {recursive: true});
if (fs.existsSync(run)) throw Error(`Choose a new run ID: ${run} already exists`);
fs.mkdirSync(run);
const env = {...process.env, MOTA_GAME: game, MOTA_CONTROL: output, MOTA_OUTPUT: output};
delete env.MOTA_MODEL;
execFileSync(process.execPath, [path.join(__dirname, scripts[operation]), '--id', id, ...args],
  {env, stdio: 'inherit'});
console.log(`Result: ${path.join(run, 'RESULT.json')}`);
