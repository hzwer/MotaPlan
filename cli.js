'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {goals} = require('./strategy/objectives');
const {play} = require('./pipeline/play');

const [operation, id, flag, selected, ...extra] = process.argv.slice(2);
const goal = selected || 'hp';
if (operation !== 'solve' || !id || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id) ||
    (flag !== undefined && (flag !== '--goal' || !selected)) || extra.length || !goals.includes(goal)) {
  throw Error(`Usage: node cli.js solve <new-run-id> [--goal ${goals.join('|')}]`);
}
const output = path.resolve(process.env.MOTA_OUTPUT || 'runs');
const folder = path.join(output, id);
fs.mkdirSync(output, {recursive: true});
fs.mkdirSync(folder);
play(id, goal, folder);
console.log(`Result: ${path.join(folder, 'RESULT.json')}`);
