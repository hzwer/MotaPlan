'use strict';
const fs = require('node:fs');
const {CasePolicy} = require('../opening/policy');
const {pickupFor} = require('../opening/pickup');
const features = require('../opening/features');

const [source, result, output] = process.argv.slice(2);
const policy = new CasePolicy({model: source, firstRegion: true});
const {schema, scales, weights, source: origin} = policy.caseModel;
const {plan} = JSON.parse(fs.readFileSync(result)).checkpoint;
let game = new policy.engine.MotaGame(false);
const collected = new Set();
const site = action => JSON.stringify([action.floor, action.x, action.y, action.id]);
const vectors = [];
for (const action of plan) {
  if (game.flags.f10_win) break;
  let pickup;
  while ((pickup = pickupFor(policy, game))) {
    collected.add(site(pickup.action));
    game = pickup.after;
  }
  if (collected.delete(site(action))) continue;
  const after = game.clone(false);
  policy.applySearch(after, action);
  if (!policy.valid(game, after)) throw Error('Invalid calibration action');
  vectors.push(policy.transform(features.vector(policy, game, action, after, schema)));
  game = after;
}
if (!game.flags.f10_win) throw Error('Calibration did not complete the first region');
let seed = 314159;
for (let index = vectors.length - 1; index > 0; index--) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  const slot = seed % (index + 1);
  [vectors[slot], vectors[index]] = [vectors[index], vectors[slot]];
}
const model = {schema, scales, weights, vectors, source: {scope: 'first-region',
  method: 'Shuffled decisions after greedy safe pickups', teacher: origin.teacher, sha256: origin.sha256}};
fs.writeFileSync(output, JSON.stringify(model), {flag: 'wx'});
console.log({decisions: vectors.length, hp: game.hp, atk: game.atk, def: game.def});
