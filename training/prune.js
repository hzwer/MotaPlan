'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {CasePolicy} = require('../opening/policy');
const features = require('../opening/features');
const {audit} = require('../tools/audit');

const [source, result, directory] = process.argv.slice(2);
const policy = new CasePolicy({model: source, width: 1, firstRegion: true});
const model = policy.caseModel;
const {plan, state} = JSON.parse(fs.readFileSync(result)).checkpoint;
if (!state.flags.f10_win) throw Error('Expected a completed first region');
const {rows} = audit(model, plan);
const early = rows.filter(row => !row.afterBoss);
const active = new Set(early.map(row => row.index));
const game = new policy.engine.MotaGame(false);
const frames = [];
const comparisons = [];
const key = action => JSON.stringify([action.kind, action.item, action.floor, action.x, action.y,
  action.choices, action.frontier?.dir]);
const write = (name, data) => {
  const file = path.join(directory, name + '.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(data));
  fs.renameSync(file + '.tmp', file);
};
fs.mkdirSync(directory, {recursive: true});
for (const action of plan) {
  if (game.flags.f10_win) throw Error('Plan extends beyond first region');
  if (action.rule === 'free-pickup') {
    policy.applySearch(game, action);
    continue;
  }
  const before = features.state(policy, game, model.schema);
  const prefix = policy.transform(before);
  const progress = policy.progressKey(game);
  const choices = policy.choices(game, early.map(row => ({i: row.index})));
  const competitors = [];
  const alternatives = [];
  const label = option => option.id || option.item || option.category || option.kind;
  let chosen;
  for (const option of choices) {
    const after = game.clone(false);
    try { policy.applySearch(after, option); } catch { continue; }
    if (!policy.valid(game, after) || policy.progressKey(after) === progress) continue;
    const vector = policy.transform(features.vector(policy, game, option, after, model.schema, before));
    if (key(action) === key(option)) chosen = vector;
    else {
      competitors.push(vector);
      alternatives.push(label(option));
    }
  }
  if (!chosen) throw Error(`Missing action at frame ${frames.length}`);
  const neighbors = early.map(({index}) => {
    const target = model.vectors[index];
    const distances = competitors.map(vector => policy.distance(vector, target));
    const rival = Math.min(...distances);
    return {index, distance: policy.distance(prefix, target, prefix.length),
      cost: policy.distance(chosen, target), rival, alternative: alternatives[distances.indexOf(rival)]};
  }).sort((left, right) => left.distance - right.distance);
  comparisons.push(label(action));
  frames.push(neighbors);
  policy.applySearch(game, action);
  if (frames.length % 10 === 0) write('PROGRESS', {frames: frames.length});
}
if (!game.flags.f10_win) throw Error('Failed to replay first region');

function compare(neighbors) {
  let best = Infinity, rival = Infinity, count = 0, alternative;
  for (const entry of neighbors) {
    if (!active.has(entry.index)) continue;
    best = Math.min(best, entry.cost);
    if (entry.rival < rival) {
      rival = entry.rival;
      alternative = entry.alternative;
    }
    if (++count === 48) break;
  }
  return {best, rival, alternative};
}
function accepts(neighbors) {
  const {best, rival} = compare(neighbors);
  return best <= rival;
}
if (!frames.every(accepts)) throw Error('Teacher choices are not locally optimal');
const order = early.slice().sort((left, right) => left.hits - right.hits);
let previous;
do {
  previous = active.size;
  for (const {index} of order) {
    if (!active.delete(index)) continue;
    if (!frames.every(accepts)) active.add(index);
  }
} while (previous !== active.size);
const kept = early.filter(row => active.has(row.index));
const reduced = {...model, vectors: kept.map(row => model.vectors[row.index]),
  source: {...model.source, originalCount: rows.length, scope: 'first-region', reduction: 'First-region local action ranking'}};
write('model', reduced);
write('report', {frames: frames.length, kept: kept.map(row => {
  active.delete(row.index);
  const witness = frames.findIndex(frame => !accepts(frame));
  const without = compare(frames[witness]);
  active.add(row.index);
  return {...row, witness, action: comparisons[witness], with: compare(frames[witness]), without};
})});
write('COMPLETE', {initial: rows.length, early: early.length, kept: kept.length});
