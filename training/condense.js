'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {CasePolicy} = require('../opening/policy');
const features = require('../opening/features');

const [source, teacher, output] = process.argv.slice(2);
const policy = new CasePolicy({model: source, width: 1, bounds: true, horizon: 4, strategic: true});
const {schema, vectors, weights} = policy.caseModel;
const {plan} = JSON.parse(fs.readFileSync(teacher)).checkpoint;
const game = new policy.engine.MotaGame(false);
const frames = [], pinned = new Set();
const width = 48, shortlist = 192;
const actionKey = action => JSON.stringify([action.kind, action.floor, action.x, action.y,
  action.choices, action.item, action.frontier?.dir]);

function distances(vector, indices, end = weights.length) {
  return indices.map(index => policy.distance(vector, vectors[index], end));
}

function describe(action) {
  const neighbors = policy.nearestState(game);
  const before = features.state(policy, game, schema);
  const transformed = policy.transform(before);
  const indices = vectors.map((_, index) => index);
  const prefix = distances(transformed, indices, schema.stateSize);
  const near = indices.sort((left, right) => prefix[left] - prefix[right]).slice(0, shortlist);
  const target = game.clone(false);
  policy.applySearch(target, action);
  const chosen = policy.transform(features.vector(policy, game, action, target, schema, before));
  const costs = distances(chosen, near);
  const cap = Math.max(action.statisticalIntent.distance, [...costs].sort((a, b) => a - b)[3]);
  const rivals = near.map(() => Infinity);
  const progress = policy.progressKey(game);
  for (const {option, lower} of policy.orderedChoices(game, near.map(i => ({i})), before)) {
    if (lower > cap + 1e-10) break;
    if (actionKey(option) === actionKey(action)) continue;
    const after = game.clone(false);
    try { policy.applySearch(after, option); } catch { continue; }
    if (!policy.valid(game, after) || policy.progressKey(after) === progress) continue;
    const value = policy.transform(features.vector(policy, game, option, after, schema, before));
    for (let slot = 0; slot < near.length; slot++) {
      const index = near[slot];
      if (prefix[index] * schema.stateSize <= cap * weights.length) {
        rivals[slot] = Math.min(rivals[slot], policy.distance(value, vectors[index]));
      }
    }
  }
  if (action.lookahead) {
    pinned.add(action.statisticalIntent.prototype);
    if (action.lookahead.winner) for (const entry of neighbors.slice(0, 6)) pinned.add(entry.i);
  }
  return {near, costs, rivals, cap};
}

function accepts(frame, active) {
  let best = Infinity, rival = Infinity, kept = 0;
  for (let slot = 0; slot < frame.near.length; slot++) {
    if (!active.has(frame.near[slot])) continue;
    best = Math.min(best, frame.costs[slot]);
    rival = Math.min(rival, frame.rivals[slot]);
    if (++kept === width) break;
  }
  return kept === width && best <= frame.cap + 1e-10 && best <= rival;
}

fs.mkdirSync(output, {recursive: true});
function write(name, data) {
  const file = path.join(output, name + '.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(data));
  fs.renameSync(file + '.tmp', file);
}
const start = Date.now();
for (const action of plan) {
  if (action.rule !== 'free-pickup') frames.push(describe(action));
  policy.applySearch(game, action);
  if (frames.length % 20 === 0) write('PROGRESS', {frames: frames.length, total: plan.length});
}
const active = new Set(vectors.map((_, index) => index));
const constraints = frames.filter(frame => accepts(frame, active));
const usage = vectors.map(() => []);
for (const frame of constraints) for (const index of frame.near) usage[index].push(frame);
const votes = vectors.map(() => 0);
for (const action of plan) if (action.rule !== 'free-pickup') votes[action.statisticalIntent.prototype]++;
const order = [...active].sort((left, right) => votes[left] - votes[right]);
for (const index of order) {
  if (pinned.has(index)) continue;
  active.delete(index);
  if (!usage[index].every(frame => accepts(frame, active))) active.add(index);
}
const model = {...policy.caseModel, vectors: vectors.filter((_, index) => active.has(index)),
  source: {...policy.caseModel.source, originalCount: vectors.length,
    reduction: 'Greedy deletion with teacher-action margin checks on opening states'}};
const result = {original: vectors.length, kept: active.size, pinned: pinned.size,
  frames: frames.length, constraints: constraints.length, elapsed: (Date.now() - start) / 1000};
write('model', model);
write('COMPLETE', result);
console.log(result);
