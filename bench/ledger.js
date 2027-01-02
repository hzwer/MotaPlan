'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

function ledger(start, plan, record) {
  const healing = plan.order.reduce((total, tile) => total + (tile.hp || 0), 0);
  const combat = start + healing - record.before.hp;
  const boss = record.damage;
  const end = record.state.hp;
  for (const value of [start, healing, combat, boss, end]) assert.ok(Number.isSafeInteger(value) && value >= 0);
  assert.equal(record.before.hp, plan.stock.hp);
  assert.equal(end, plan.margin);
  assert.equal(end, start + healing - combat - boss);
  const count = token => record.route.filter(input => input === token).length;
  const mirrors = count('item:centerFly'), axes = count('item:pickaxe');
  assert.equal(mirrors, plan.spent.mirrors);
  assert.equal(axes, plan.spent.axes);
  return {healing, combat, boss, end, mirrors, axes, links: plan.order.filter(tile => tile.id === 'mirror').length,
    flights: record.route.filter(input => input.startsWith('fly:')).length, inputs: record.route.length};
}

function audit(folder, from, to) {
  const read = (index, name) => JSON.parse(fs.readFileSync(path.join(folder, String(index), `${name}.json`)));
  const manifest = read('.', 'manifest');
  assert.ok(Number.isInteger(from) && from >= manifest.prefix && Number.isInteger(to) && to <= 100 && from < to);
  const start = read(from - 1, 'verified').state.hp;
  let hp = start;
  const totals = {};
  for (let index = from; index < to; index++) {
    const row = ledger(hp, read(index, 'plan'), read(index, 'verified'));
    hp = row.end;
    for (const [key, value] of Object.entries(row)) {
      if (key !== 'end') totals[key] = (totals[key] || 0) + value;
    }
  }
  return {from, to, start, ...totals, end: hp};
}

if (require.main === module) {
  const [folder, from, to = '100'] = process.argv.slice(2);
  console.log(JSON.stringify(audit(folder, Number(from), Number(to))));
}
module.exports = {ledger, audit};
