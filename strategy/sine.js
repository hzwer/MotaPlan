'use strict';
const {readFileSync} = require('node:fs');
const {brotliDecompressSync} = require('node:zlib');

// JSON header, newline, then signed byte matrices. The last column is the bias.
const data = brotliDecompressSync(readFileSync(require.resolve('../model/sine.br')));
const start = data.indexOf(10) + 1;
const [fields, units, scales, widths] = JSON.parse(data.toString('utf8', 0, start));
const weights = new Int8Array(data.buffer, data.byteOffset + start, data.length - start);
const input = new Float64Array(fields.length);
const layers = widths.map(size => new Float64Array(size));

module.exports = function classify(facts) {
  let x = input, k = 0;
  for (let j = 0; j < x.length; j++) x[j] = (facts[fields[j]] || 0) / units[j];
  for (let l = 0; l < layers.length; l++) {
    const out = layers[l];
    for (let i = 0; i < out.length; i++) {
      let sum = 0;
      for (let j = 0; j < x.length; j++) sum += weights[k++] * x[j];
      const z = (sum + weights[k++]) * scales[l];
      out[i] = l === layers.length - 1 ? z : Math.sin(z);
    }
    x = out;
  }
  const value = x[0], accept = value > 0;
  const conditions = [{field: 'sineScore', value, operator: accept ? '>' : '<=', limit: 0}];
  return {rule: 'sine', accept, conditions};
};
