'use strict';
const fs = require('node:fs');
const {GameAdapter} = require('../strategy/game');
const {decide, evaluate} = require('../strategy/decide');
const site = require('./sites');
const tree = require('../model/policy.json');

const output = process.argv[2];
const check = output === '--check' ? require('../strategy/sine') : null;
if (!output) throw Error('Usage: node compact/observe.js <new.csv|--check>');
const columns = [...new Set(tree.rules.map(row => row[0]))].sort();
const policy = new GameAdapter();
const fd = check ? null : fs.openSync(output, 'wx');
if (!check) fs.writeSync(fd, ['run', 'accept', ...columns].join(',') + '\n');

let count = 0, accepted = 0, margin = Infinity, sites = 0, selected = 0;
const goals = ['hp', 'atk', 'def', 'money', 'yellow_keys', 'min_moves'];
for (const [run, goal] of goals.entries()) {
  const game = new policy.engine.MotaGame(true);
  let previous, step = 0;
  function observe(facts) {
    const label = evaluate(tree, facts);
    accepted += Number(label.accept);
    count++;
    if (check) {
      const score = check(facts).conditions[0].value;
      const signed = label.accept ? score : -score;
      if (!(signed > 0)) throw Error(`${goal} step ${step}: score ${score} disagrees with tree`);
      margin = Math.min(margin, signed);
      if (facts['type.tool'] && facts.regionValue !== undefined) {
        if (site(facts) !== label.accept) throw Error(`${goal} step ${step}: site formula disagrees with tree`);
        sites++;
        selected += Number(label.accept);
      }
    } else {
      const values = columns.map(key => facts[key] || 0);
      fs.writeSync(fd, [run, Number(label.accept), ...values].join(',') + '\n');
    }
    return label;
  }
  while (!game.flags.won && ++step <= 2000) {
    previous = decide(policy, game, goal, observe, previous).action;
    policy.apply(game, previous);
  }
  if (!game.flags.TE || !game.flags.won || game.hp <= 0) throw Error(`${goal}: no living true ending`);
}
if (!check) fs.closeSync(fd);
if (count !== 76509 || accepted !== 6607) throw Error(`Unexpected trace: ${count} decisions, ${accepted} accepted`);
if (check && (sites !== 11788 || selected !== 72)) throw Error('Missing tool placements');
console.log({count, accepted, ...(check && {margin, sites, selected})});
