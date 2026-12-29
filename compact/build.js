'use strict';
// Offline only: node build.js <six-goal-run-directory> <new-output-directory>
// Use NODE_PATH=<absolute-game-directory> when training and solving.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {brotliCompressSync} = require('node:zlib');
const {MotaGame} = require('engine'), {navigateTo} = require('frontier');
const [input, output] = process.argv.slice(2);
if (!input || !output) throw Error('Usage: node compact/build.js <six-run-folder> <new-output>');
const goals = {hp: 0, atk: 1, def: 2, money: 3, yellow_keys: 4, min_moves: 5, monsters: 5, slimes: 5};
const fields = [];
for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++)
  if (Math.abs(x) + Math.abs(y) <= 2) fields.push([x, y]);
for (const key of ['z', 'dir', 'atk', 'def', 'money', 'hp']) fields.push([key, 0]);
for (const mod of [2, 3, 4, 5, 7, 8, 9, 11, 12, 13, 16, 17, 23, 32])
  for (const key of ['atk', 'def', 'money', 'hp']) fields.push([key, mod]);

const examples = [], labels = [], ids = new Map();
for (const [goal, index] of Object.entries(goals).slice(0, 6)) {
  const read = file => fs.readFileSync(path.join(input, goal, file), 'utf8');
  const game = new MotaGame();
  game.z = index;
  for (const action of JSON.parse(read('RESULT.json')).checkpoint.plan) {
    const values = fields.map(([key, m]) => typeof key === 'number'
      ? game.getBlockNum(game.x + key, game.y + m) : m ? game[key] % m : game[key]);
    const {frontier, item, choices = []} = action;
    const floor = action.floor || game.floorId;
    const x = frontier?.ax ?? action.x ?? game.x;
    // The sole unannotated staircase is entered from the south.
    const stair = action.category === 'stair';
    const y = (frontier?.ay ?? action.y ?? game.y) + Number(stair);
    const dir = stair ? 'up' : frontier?.dir || '';
    assert.ok(dir || item);
    // Relative on this floor; different origins can share a destination on another floor.
    const label = floor === game.floorId ? [x - game.x, y - game.y, dir] : [x, y, dir, floor];
    if (item || choices.length) {
      if (label.length === 3) label.push(0);
      label.push(item || 0, ...choices);
    }
    const key = JSON.stringify(label);
    if (!ids.has(key)) ids.set(key, labels.push(label) - 1);
    examples.push({values, id: ids.get(key)});
    navigateTo(game, floor, x, y, {moveOnly: true});
    if (item) game.useItem(item);
    else game.step(dir, choices);
  }
  assert.equal(JSON.stringify(game.exportH5Route()), read('route.h5route.json'), goal);
}

const log = Array.from({length: examples.length + 1}, (_, i) => i ? i * Math.log2(i) : 0);
const nodes = [], thresholds = new Map();
function train(rows) {
  const n = rows.length;
  if (rows.every(r => r.id === rows[0].id)) return labels[rows[0].id];
  const counts = new Int32Array(labels.length);
  let initial = 0, best = -Infinity, field, threshold;
  for (const {id} of rows) {
    const k = counts[id]++;
    initial += log[k + 1] - log[k];
  }
  // Reward information gain; charge a penalty when a label needs to appear on both sides.
  for (let j = 0; j < fields.length; j++) {
    const [key, m] = fields[j];
    if (typeof key === 'string' && m && ![2, 3, 5].includes(m)) continue;
    const order = rows.slice().sort((a, b) => a.values[j] < b.values[j] ? -1 : a.values[j] > b.values[j] ? 1 : 0);
    const seen = new Int32Array(labels.length);
    let sum = initial, shared = 0;
    for (let i = 1; i < n; i++) {
      const {values, id} = order[i - 1], q = values[j], l = seen[id]++, r = counts[id] - l;
      if (l === 0) shared++;
      if (r === 1) shared--;
      sum += log[l + 1] - log[l] + log[r - 1] - log[r];
      if (q === order[i].values[j]) continue;
      const size = (q > 999 ? 1.4 : q > 99 ? 1 : q > 9 ? .6 : q > 2 ? .3 : 0)
        + (typeof key === 'number' ? .25 : key === 'z' ? 0 : key === 'dir' ? .45 : m ? .6 : .3);
      const score = sum - initial + log[n] - log[i] - log[n - i] - size - 35 * shared;
      if (score > best + 1e-9) { best = score; field = j; threshold = q; }
    }
  }
  assert.ok(Number.isFinite(best), 'Conflicting actions for the same observation');
  const left = rows.filter(r => r.values[field] <= threshold);
  const right = rows.filter(r => r.values[field] > threshold);
  // Record alternative predicates implementing this exact split, including reversed splits.
  const node = {alternatives: []};
  nodes.push(node);
  for (let j = 0; j < fields.length; j++) {
    let low = left[0].values[j], high = low, min = right[0].values[j], max = min;
    for (const {values: v} of left) { if (v[j] < low) low = v[j]; if (v[j] > high) high = v[j]; }
    for (const {values: v} of right) { if (v[j] < min) min = v[j]; if (v[j] > max) max = v[j]; }
    if (!(high < min || max < low)) continue;
    const flip = max < low, start = flip ? max : high, end = flip ? low : min;
    node.alternatives.push({j, start, end, flip});
    if (!thresholds.has(j)) thresholds.set(j, new Set());
    thresholds.get(j).add(start);
  }
  node.left = train(left);
  node.right = train(right);
  return node;
}
const root = train(examples);

// Greedy cover: reuse a small set of predicates, making the data easier to compress.
const candidates = [];
for (const [j, values] of thresholds) for (const q of values) {
  const uses = [];
  for (const node of nodes) for (const alt of node.alternatives) {
    if (alt.j === j && q >= alt.start && q < alt.end) uses.push([node, alt.flip]);
  }
  candidates.push({j, q, uses, cost: JSON.stringify([...fields[j], q]).length ** .6});
}
let distinct = 0;
for (;;) {
  let best = 0, choice;
  for (const test of candidates) {
    const score = test.uses.filter(([node]) => !node.test).length / test.cost;
    if (score > best) { best = score; choice = test; }
  }
  if (!choice) break;
  distinct++;
  for (const [node, flip] of choice.uses) if (!node.test) {
    node.test = choice;
    if (flip) [node.left, node.right] = [node.right, node.left];
  }
}
for (const {values, id} of examples) {
  let node = root;
  while (node.test) node = values[node.test.j] > node.test.q ? node.right : node.left;
  assert.equal(node, labels[id]);
}
function pack(node) {
  if (!node.test) return node;
  const [key, m] = fields[node.test.j];
  return [m, key, node.test.q, pack(node.left), pack(node.right)];
}
const bytes = brotliCompressSync(JSON.stringify([goals, pack(root)]));
fs.mkdirSync(output);
fs.writeFileSync(path.join(output, 't'), bytes);
fs.copyFileSync(path.join(__dirname, 'mini.js'), path.join(output, 'run.js'));
console.log({examples: examples.length, labels: labels.length, nodes: nodes.length, distinct, model: bytes.length});
