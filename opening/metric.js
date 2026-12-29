'use strict';

function compileMetric({vectors, weights}) {
  const baseline = vectors[0];
  const varies = baseline.map((value, index) => vectors.some(row => row[index] !== value));
  const prepared = new WeakMap();
  function prepare(query) {
    const indices = [];
    for (let index = 0; index < query.length; index++) {
      if (varies[index] || query[index] !== baseline[index]) indices.push(index);
    }
    prepared.set(query, indices);
    return query;
  }

  function distance(query, target, end = query.length) {
    const indices = prepared.get(query);
    let sum = 0;
    for (let slot = 0; slot < (indices ? indices.length : end); slot++) {
      const index = indices ? indices[slot] : slot;
      if (index >= end) break;
      const delta = query[index] - target[index];
      sum += delta * delta * weights[index];
    }
    return sum / end;
  }
  return {prepare, distance, varying: varies.filter(Boolean).length};
}

module.exports = {compileMetric};
