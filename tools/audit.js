'use strict';
const fs = require('node:fs');
const path = require('node:path');

function describe(model, row) {
  const value = name => {
    const index = model.schema.names.indexOf(name);
    if (index < 0) throw Error(`Unknown feature ${name}`);
    return Math.round(Math.sign(row[index]) * Math.expm1(Math.abs(row[index]) * model.scales[index]));
  };
  const tags = prefix => model.schema.names.filter(name => name.startsWith(prefix) && value(name) > 0)
    .map(name => name.slice(prefix.length));
  return {
    kind: tags('kind_').join('+') || 'other', afterBoss: Boolean(value('flag_f10_win')),
    purchase: tags('buy_'), tools: tags('tool_'), bosses: tags('boss_'),
    loss: value('battleLoss'), hp: value('hpDelta'), attack: value('attackDelta'),
    defense: value('defenseDelta'), gold: value('goldDelta'),
    keys: ['yellow', 'blue', 'red'].map(color => value(`${color}Delta`)),
    newTiles: value('reachableDelta'), story: value('storyDelta')
  };
}

function audit(model, plan) {
  const counts = model.vectors.map(() => 0);
  const pickups = {};
  for (const action of plan) {
    if (action.rule === 'free-pickup') {
      pickups[action.id] = (pickups[action.id] || 0) + 1;
      continue;
    }
    const index = action.statisticalIntent?.prototype;
    if (!Number.isInteger(index) || index < 0 || index >= counts.length) throw Error('Invalid prototype index');
    counts[index]++;
  }
  const rows = model.vectors.map((row, index) => ({index, hits: counts[index], ...describe(model, row)}));
  const summary = {};
  for (const row of rows) {
    const group = summary[row.kind] ??= {total: 0, beforeBoss: 0, selected: 0, hits: 0};
    group.total++;
    if (!row.afterBoss) group.beforeBoss++;
    if (row.hits) group.selected++;
    group.hits += row.hits;
  }
  return {summary, pickups, rows};
}

if (require.main === module) {
  const [result, source = path.join(__dirname, '../model/cases.json')] = process.argv.slice(2);
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const report = audit(require('../opening/records').decode(read(source)), result ? read(result).checkpoint.plan : []);
  console.log(JSON.stringify(report, null, 2));
}
module.exports = {audit, describe};
