'use strict';
const assert = require('node:assert/strict');
const {summarize} = require('../../bench/history');

const rows = [
  {round: 0, trials: 10, verified: true, best: {floors: ['A']}},
  {round: 1, trials: 20, verified: true, best: {floors: ['A', 'B']}},
  {round: 2, trials: 30, verified: true, best: {floors: ['A', 'B']}},
  {round: 3, trials: 40, queued: 0, best: {floors: ['A', 'B', 'C']}}
];
assert.deepEqual(summarize(rows),
  {trials: 100, maps: 2, updates: 3, lastGain: 2, sinceGain: 70, drained: 1});
assert.throws(() => summarize(rows.slice(1)));
console.log('Checked verified coverage versus score updates');
