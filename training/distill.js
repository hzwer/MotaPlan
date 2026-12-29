'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');

function compact(model, count) {
  const {vectors, weights, schema} = model;
  assert.ok(Number.isInteger(count) && count > 0 && count <= vectors.length);
  assert.ok(weights.length === schema.names.length && weights.every(value => value >= 0));
  const groups = new Map();
  const kinds = schema.names.flatMap((name, index) => /^(kind|buy|tool)_/.test(name) ? [index] : []);
  for (const vector of vectors) {
    assert.ok(vector.length === weights.length && vector.every(Number.isFinite));
    const label = kinds.filter(index => vector[index] > 0).join(',');
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(vector);
  }
  assert.ok(count >= groups.size, `At least ${groups.size} prototypes required for these action families`);
  function distance(left, right) {
    let total = 0;
    for (let index = 0; index < weights.length; index++) {
      const diff = left[index] - right[index];
      total += weights[index] * diff * diff;
    }
    return total;
  }
  function cluster(rows) {
    const mean = weights.map((_, index) => rows.reduce((sum, row) => sum + row[index], 0) / rows.length);
    const spread = rows.reduce((sum, row) => sum + distance(row, mean), 0);
    return {rows, mean, spread};
  }
  const clusters = [...groups.values()].map(cluster);
  while (clusters.length < count) {
    const target = clusters.reduce((best, part) => part.rows.length > 1 &&
      (!best || part.spread > best.spread) ? part : best, null);
    const {rows, mean} = target;
    const farthest = center => rows.reduce((best, row) =>
      distance(row, center) > distance(best, center) ? row : best);
    let left = farthest(mean), right = farthest(left);
    let pair;
    for (let iteration = 0; iteration < 6; iteration++) {
      const halves = [[], []];
      for (const row of rows) halves[Number(distance(row, left) > distance(row, right))].push(row);
      if (!halves[1].length) halves[1] = halves[0].splice(Math.ceil(rows.length / 2));
      pair = halves.map(cluster);
      left = pair[0].mean;
      right = pair[1].mean;
    }
    clusters.splice(clusters.indexOf(target), 1, ...pair);
  }
  return {...model, vectors: clusters.map(part => part.mean), source: {
    ...model.source, originalCount: vectors.length, method: 'Action-stratified weighted bisecting k-means',
    singletons: clusters.filter(part => part.rows.length === 1).length
  }};
}

if (require.main === module) {
  const [input, output, count] = process.argv.slice(2);
  const model = compact(require('../opening/records').decode(JSON.parse(fs.readFileSync(input))), Number(count));
  fs.writeFileSync(output, JSON.stringify(model), {flag: 'wx'});
  console.log(JSON.stringify({count: model.vectors.length, singletons: model.source.singletons}));
}
module.exports = {compact};
