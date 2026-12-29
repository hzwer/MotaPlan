'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {compact} = require('./distill');

const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const model = JSON.parse(read('model/cases.json'));
const dimensions = model.schema.names.length;
assert.equal(model.schema.version, 4);
assert.equal(model.weights.length, dimensions);
assert.equal(model.scales.length, dimensions);
assert.ok(model.weights.every(weight => Number.isFinite(weight) && weight >= 0));
assert.ok(model.scales.every(scale => Number.isFinite(scale) && scale > 0));
assert.ok(model.vectors.length >= 48 && model.vectors.length < 1235);
for (const row of model.vectors) {
  assert.equal(row.length, dimensions);
  assert.ok(row.every(Number.isFinite));
}
assert.ok(!('plan' in model || 'tokens' in model || 'route' in model));
const sample = {schema: {names: ['kind_shop', 'kind_fight', 'hp']}, weights: [1, 1, 1],
  vectors: [[1,0,1], [0,1,3], [1,0,3], [0,1,5]]};
assert.deepEqual(compact(sample, 2).vectors, [[1,0,2], [0,1,4]]);
assert.throws(() => compact(sample, 1));

let checked = 0;
for (const file of ['README.md', 'AGENT_ANATOMY.md', 'MOTA_AGENT.md']) {
  const text = read(file);
  for (const section of text.split(/(?=^#{1,3} )/m).filter(part => part.trim())) {
    assert.match(section, /\.js#L\d+/, `${file}: missing code reference in ${section.split('\n')[0]}`);
  }
  for (const [,link] of text.matchAll(/\]\(([^)]+)\)/g)) {
    if (link.startsWith('https://')) continue;
    const [target, anchor] = link.split('#');
    const source = read(target);
    if (!anchor) continue;
    const range = /^L(\d+)(?:-L(\d+))?$/.exec(anchor);
    assert.ok(range, link);
    const lines = source.trimEnd().split('\n');
    const start = Number(range[1]), end = Number(range[2] || range[1]);
    assert.ok(start >= 1 && start <= end && end <= lines.length && lines[start - 1].trim(), link);
    checked++;
  }
}
console.log(`Checked ${model.vectors.length} × ${dimensions} model and ${checked} source links`);
