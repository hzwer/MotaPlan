'use strict';

const neighbors = [[0, -1], [0, 1], [-1, 0], [1, 0]];

function partition(tiles, width, height) {
  const area = width * height;
  const adjacent = tiles.map((tile, index) => {
    const col = index % width, row = Math.floor(index % area / width);
    const edges = [];
    for (const [dx, dy] of neighbors) {
      const next = index + dy * width + dx;
      if (col + dx >= 0 && col + dx < width && row + dy >= 0 && row + dy < height && tiles[next]) edges.push(next);
    }
    if (tile?.link !== undefined) edges.push(tile.link);
    return edges;
  });
  const groups = [], owner = new Map();
  for (const [index, tile] of tiles.entries()) {
    if (!tile || owner.has(index)) continue;
    const group = {index: groups.length, tile, nodes: [index], rewards: [], edges: []};
    groups.push(group);
    owner.set(index, group.index);
    if (tile.gate) continue;
    for (const node of group.nodes) {
      if (tiles[node].reward) group.rewards.push(tiles[node]);
      for (const next of adjacent[node]) {
        if (owner.has(next) || tiles[next].gate) continue;
        owner.set(next, group.index);
        group.nodes.push(next);
      }
    }
  }
  for (const group of groups) {
    const edges = new Set(group.nodes.flatMap(index => adjacent[index].map(node => owner.get(node))));
    edges.delete(group.index);
    group.edges = [...edges];
  }
  return {groups, owner};
}

function shortcuts(region, cleared = false) {
  const {width, height, spawn, tiles, groups, boss} = region;
  const area = width * height;
  const layout = tiles.slice();
  for (const index of region.walls) {
    const x = index % width, y = Math.floor(index % area / width);
    if (!x || !y || x === width - 1 || y === height - 1) continue;
    const adjacent = neighbors.map(([dx, dy]) => tiles[index + dx + dy * width]).filter(Boolean);
    if (adjacent.length < 2 || adjacent.every(tile => tile.gate)) continue;
    layout[index] = {level: Math.floor(index / area), x, y, gate: true, id: 'dig', tool: 'axes'};
  }
  const graph = partition(layout, width, height);
  const pairs = new Set();
  for (let index = 0; index < tiles.length; index++) {
    const opposite = Math.floor(index / area) * area + area - 1 - index % area;
    if (index >= opposite) continue;
    const forward = tiles[opposite]?.id === '' && (tiles[index]?.id === '' || (cleared && tiles[index]?.reward));
    const reverse = tiles[index]?.id === '' && (tiles[opposite]?.id === '' || (cleared && tiles[opposite]?.reward));
    if (!forward && !reverse) continue;
    const first = graph.owner.get(index), second = graph.owner.get(opposite);
    const pair = forward && reverse ? `${Math.min(first, second)}:${Math.max(first, second)}` :
      forward ? `${first}>${second}` : `${second}>${first}`;
    if (first === second || pairs.has(pair)) continue;
    pairs.add(pair);
    const link = graph.groups.length;
    const tile = {id: 'mirror', tool: 'mirrors', first: index, second: opposite, gate: true};
    graph.groups.push({index: link, tile, nodes: [], rewards: [], edges: [first, second]});
    if (forward) graph.groups[first].edges.push(link);
    if (reverse) graph.groups[second].edges.push(link);
  }
  return {...region, tiles: layout, groups: graph.groups, start: graph.owner.get(spawn),
    boss: graph.owner.get(groups[boss].nodes[0])};
}

function expedition(region, weights, random) {
  const {groups, start, boss, health, damage} = region;
  const taken = new Uint8Array(groups.length), frontier = new Set(), order = [];
  const visited = new Uint32Array(groups.length);
  let generation = 0, benefit, count;
  const stock = {redGem: 0, blueGem: 0, greenGem: 0, yellowKey: region.keys, hp: health,
    axes: weights.axes || 0, mirrors: weights.mirrors || 0};
  function collect(index) {
    if (taken[index]) return;
    taken[index] = 1;
    frontier.delete(index);
    const group = groups[index];
    for (const item of group.rewards) {
      if (item.hp) stock.hp += item.hp;
      else stock[item.id] = (stock[item.id] || 0) + 1;
      order.push(item);
    }
    for (const next of group.edges) {
      if (taken[next]) continue;
      if (groups[next].tile.gate) frontier.add(next);
      else collect(next);
    }
  }
  function look(current, depth) {
    for (const next of groups[current].edges) {
      if (visited[next] === generation || taken[next] || next === boss) continue;
      const node = groups[next];
      if (node.tile.gate) {
        if (depth >= 2 || frontier.has(next) || node.tile.tool) continue;
        visited[next] = generation;
        look(next, depth + 1);
      } else {
        visited[next] = generation;
        for (const item of node.rewards) {
          if (!depth) count++;
          benefit += (item.hp || weights[item.id] || 0) * weights.discount ** depth;
        }
        if (depth < 2) look(next, depth);
      }
    }
  }
  function open(index) {
    const tile = groups[index].tile;
    if (tile.tool) stock[tile.tool]--;
    else stock.hp -= damage(tile, stock);
    if (tile.id === 'yellowDoor') {
      stock.yellowKey--;
      stock.doors++;
    }
    order.push(tile);
    collect(index);
  }
  stock.doors = 0;
  collect(start);
  let best = null;
  while (frontier.size) {
    if (frontier.has(boss)) {
      const margin = stock.hp - damage(groups[boss].tile, stock);
      const score = margin + region.ratio * (2000 * (stock.redGem + stock.blueGem) + 320 * stock.greenGem);
      if (margin > 0 && (!best || score > best.score)) best = {margin, score, stock: {...stock}, order: order.slice()};
    }
    let choice, score = -Infinity;
    for (const index of frontier) {
      if (index === boss) continue;
      const tile = groups[index].tile;
      if (tile.id === 'yellowDoor' && (!stock.yellowKey || stock.doors >= weights.maxDoors)) continue;
      if (tile.tool && !stock[tile.tool]) continue;
      const loss = tile.tool ? 0 : damage(tile, stock);
      if (loss >= stock.hp) continue;
      generation++;
      visited[index] = generation;
      benefit = weights.base;
      count = 0;
      look(index, 0);
      if (tile.tool && !count && (benefit === weights.base || tile.id === 'mirror')) continue;
      const price = tile.tool ? weights[tile.tool + 'Price'] :
        tile.id === 'yellowDoor' ? weights.door / Math.sqrt(stock.yellowKey) : loss;
      const value = (benefit + count * weights.opening) / (weights.base + price) *
        (1 + weights.noise * random());
      if (value > score) {
        choice = index;
        score = value;
      }
    }
    if (choice === undefined) break;
    open(choice);
  }
  return best || {margin: -Infinity, stock, order};
}

function reorder(region, candidate, iterations, random, final = false, prune = false) {
  const {groups, start, boss, health, damage, ratio} = region;
  const byTile = new Map(groups.map(group => [group.tile, group.index]));
  const taken = new Uint32Array(groups.length);
  const reachable = new Uint32Array(groups.length);
  let generation = 0;
  function evaluate(order, connected) {
    generation++;
    const stock = {redGem: 0, blueGem: 0, greenGem: 0, yellowKey: region.keys, hp: health,
      axes: candidate.weights.axes, mirrors: candidate.weights.mirrors};
    const path = [];
    function take(index) {
      taken[index] = generation;
      for (const item of groups[index].rewards) {
        if (item.hp) stock.hp += item.hp;
        else stock[item.id] = (stock[item.id] || 0) + 1;
        path.push(item);
      }
      for (const next of groups[index].edges) {
        if (taken[next] === generation) continue;
        if (groups[next].tile.gate) reachable[next] = generation;
        else take(next);
      }
    }
    take(start);
    for (const index of order) {
      if (reachable[index] !== generation || taken[index] === generation) {
        if (connected) continue;
        return null;
      }
      if (connected) connected.push(index);
      const tile = groups[index].tile;
      if (tile.tool) stock[tile.tool]--;
      else if (tile.id === 'yellowDoor') {
        if (!stock.yellowKey) return null;
        stock.yellowKey--;
      } else {
        stock.hp -= damage(tile, stock);
        if (stock.hp <= 0) return null;
      }
      path.push(tile);
      take(index);
    }
    if (reachable[boss] !== generation) return null;
    const margin = stock.hp - damage(groups[boss].tile, stock);
    if (margin <= 0) return null;
    const score = final ? margin : margin + ratio * (2000 * (stock.redGem + stock.blueGem) + 320 * stock.greenGem);
    return {score, margin, order: path, stock};
  }
  let gates = candidate.order.filter(tile => tile.gate).map(tile => byTile.get(tile));
  let best = evaluate(gates);
  if (!best) return candidate;
  const before = best.margin;
  function trim() {
    for (let index = gates.length - 1; index >= 0; index--) {
      const connected = [];
      const trial = evaluate(gates.toSpliced(index, 1), connected);
      if (trial && trial.score >= best.score) {
        best = trial;
        gates = connected;
      }
    }
  }
  if (prune) trim();
  for (let step = 0; step < iterations && gates.length; step++) {
    const next = gates.slice();
    const index = Math.floor(random() * gates.length);
    const [gate] = next.splice(index, 1);
    if (step % 5) {
      const dest = Math.floor(random() * gates.length);
      if (index === dest) continue;
      next.splice(dest, 0, gate);
    }
    const trial = evaluate(next);
    if (trial && (trial.score > best.score || (trial.score === best.score && next.length < gates.length))) {
      best = trial;
      gates = next;
    }
  }
  if (prune) trim();
  return {...candidate, ...best, before};
}

module.exports = {partition, expedition, shortcuts, reorder};
