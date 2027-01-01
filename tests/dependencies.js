'use strict';
const assert = require('node:assert/strict');
const {dependencies, equipmentPlans} = require('../tools/dependencies');

function events(points, initial = {}) {
  const stock = {...initial};
  return points.map((point, index) => {
    const event = {token: 'up', index, stock: {...stock}, delta: {}, ...point};
    for (const [key, change] of Object.entries(event.delta)) stock[key] = (stock[key] || 0) + change;
    return event;
  });
}

const route = events([
  {loss: 10},
  {floor: 'base', destination: 'mine'},
  {delta: {ore: 1}},
  {floor: 'mine', destination: 'base'},
  {loss: 20},
  {floor: 'base', destination: 'forge'},
  {delta: {ore: -1, rope: 2, lamp: 1}},
  {floor: 'forge', destination: 'base'},
  {floor: 'base', destination: 'cave'},
  {token: 'item:rope', delta: {rope: -1}},
  {token: 'item:lamp'},
  {token: 'item:rope', delta: {rope: -1}},
  {statGain: 8},
  {floor: 'cave', destination: 'base'}
]);
const [plan] = equipmentPlans(route);
assert.deepEqual(plan.options.map(option => option.trips.map(trip => trip.entry.index)), [[5], [1, 5]]);
assert.deepEqual(plan.options.map(option => option.anchors.map(anchor => anchor.index)), [[4], [0]]);
assert.equal(plan.last.index, 12);
const lots = events([
  {delta: {coin: 2}},
  {delta: {coin: 1}},
  {delta: {coin: -1}},
  {delta: {coin: -3}}
], {coin: 1});
const edges = dependencies(lots);
assert.equal(edges.has(lots[2]), false);
assert.deepEqual([...edges.get(lots[3])], lots.slice(0, 2));
const reusable = events([
  {delta: {lens: 1}},
  {token: 'item:lens'},
  {token: 'item:lens'}
]);
const repeated = dependencies(reusable);
assert.deepEqual([...repeated.get(reusable[1])], [reusable[0]]);
assert.deepEqual([...repeated.get(reusable[2])], [reusable[0]]);
const missingAtAnchor = events([
  {loss: 5},
  {delta: {ticket: 1}},
  {floor: 'start', destination: 'end'},
  {delta: {ticket: -1}, statGain: 5},
  {floor: 'end', destination: 'start'}
]);
assert.deepEqual(equipmentPlans(missingAtAnchor), []);
assert.throws(() => dependencies(events([{delta: {coin: -1}}])), /Missing coin/);
assert.deepEqual(equipmentPlans([]), []);
console.log('Checked inventory dependencies, repeated uses and alternate pickup trips');
