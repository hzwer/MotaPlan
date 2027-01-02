'use strict';

const directions = [['up', 0, -1], ['left', -1, 0], ['right', 1, 0], ['down', 0, 1]];
const equipment = /^(sword|shield)\d+$/;
const upgrade = /Gem$|Jewel$/;

function routes(view, cells, blocked, reserve, avoid, allowance) {
  const {width, height, x, y, items, hp} = view;
  const start = y * width + x;
  const paths = new Map([[start, {cost: 0, loss: 0, steps: []}]]);
  const pending = new Set([start]);
  while (pending.size) {
    let index;
    for (const next of pending) {
      if (index === undefined || paths.get(next).cost < paths.get(index).cost) index = next;
    }
    pending.delete(index);
    const path = paths.get(index);
    if (index !== start && cells[index].exit) continue;
    const col = index % width, row = Math.floor(index / width);
    function extend(destination, dir, requires, cost, loss) {
      if (blocked.has(destination) || !Number.isFinite(cost)) return;
      const total = path.cost + cost;
      if (paths.has(destination) && paths.get(destination).cost <= total) return;
      const step = {index: destination, from: index, dir, requires};
      paths.set(destination, {cost: total, loss: path.loss + loss, steps: [...path.steps, step]});
      pending.add(destination);
    }
    for (const [dir, dx, dy] of directions) {
      const xx = col + dx, yy = row + dy;
      if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
      const next = yy * width + xx;
      const cell = cells[next];
      if (cell.wall || (cell.exit && !cell.forward) || (avoid && cell.requires === avoid)) continue;
      if (cell.requires === 'pickaxe' && !items.pickaxe) continue;
      if (allowance && cell.requires && path.steps.filter(step => step.requires === cell.requires).length >=
          (allowance[cell.requires] || 0)) continue;
      const price = cell.requires ? (items[cell.requires] ? reserve : 16) : 0;
      extend(next, dir, cell.requires, 0.02 + price + 10 * cell.loss / hp, cell.loss);
    }
    if (items.centerFly && !cells[index].solid &&
        path.steps.filter(step => step.requires === 'centerFly').length < (allowance || items).centerFly) {
      const mirror = width * height - 1 - index;
      const cell = cells[mirror];
      if (!cell.id && !cell.solid && !cell.exit && !cell.loss) {
        extend(mirror, 'mirror', 'centerFly', reserve * 2, 0);
      }
    }
  }
  return paths;
}

function plan(view, cells, blocked = new Set(), mode = 'advance', demands) {
  const {width, items, targets} = view;
  const reserve = mode === 'conserve' ? 6 : 1;
  let paths = routes(view, cells, blocked, reserve);
  const nearest = predicate => [...paths.keys()].filter(index => paths.get(index).steps.length && predicate(cells[index], index))
    .sort((first, second) => paths.get(first).cost - paths.get(second).cost)[0];
  const exit = nearest(cell => cell.forward);
  const at = target => target.y * width + target.x;
  const pickups = targets.filter(target => !blocked.has(at(target)) && !target.frontier?.hasEv &&
    (target.category === 'collect' || target.category === 'potion'));
  const gain = pickups.find(target => equipment.test(target.id) || upgrade.test(target.id));
  const healing = pickups.find(target => target.category === 'potion');
  const supply = pickups.find(target => /Key$|^pickaxe$|^centerFly$/.test(target.id));
  const milestones = [];
  const needs = new Set();
  const budget = paths.get(exit) || {loss: Infinity, steps: []};
  let goal = exit;
  if (exit !== undefined) milestones.push({id: cells[exit].id || 'exit', index: exit});
  const free = gain || supply || (mode === 'sustain' || budget.loss >= view.hp * 0.6 ? healing : null);
  if (free) return {action: free, milestones, reason: 'prepare'};
  const required = {};
  for (const step of budget.steps) {
    if (step.requires) required[step.requires] = (required[step.requires] || 0) + 1;
  }
  const carry = exit === undefined ? [] : demands?.required(view.floorId, exit) || [];
  for (const key of carry) required[key] = (required[key] || 0) + 1;
  const mainPaths = paths;
  if (mode === 'equip' || mode === 'sustain' || budget.loss >= view.hp * 0.6) {
    const allowance = {...items};
    for (const [id, count] of Object.entries(required)) allowance[id] = Math.max(0, (items[id] || 0) - count);
    paths = routes(view, cells, blocked, reserve, null, allowance);
  }
  const gear = nearest(cell => equipment.test(cell.id));
  if (mode === 'sustain' || budget.loss >= view.hp * 0.6) {
    const detour = nearest((cell, index) =>
      ((upgrade.test(cell.id) && paths.get(index).loss < view.hp * 0.22) ||
       (/Potion$/.test(cell.id) && paths.get(index).loss < view.hp * 0.08)));
    if (detour !== undefined) goal = detour;
  }
  if (gear !== undefined && paths.get(gear).loss < view.hp &&
      (mode === 'equip' || mode === 'sustain' || budget.loss >= view.hp)) goal = gear;
  if (goal === exit) paths = mainPaths;
  if (goal === undefined) {
    const unlock = targets.find(action => action.category === 'event' && action.id === 'none');
    return unlock ? {action: unlock, milestones, reason: 'activate'} : {stop: 'no-forward-route'};
  }
  for (;;) {
    const path = paths.get(goal);
    const stock = {...items};
    if (goal !== exit) milestones.push({id: cells[goal].id || 'exit', index: goal});
    let missing;
    for (const step of path.steps) {
      if (step.requires && !(stock[step.requires] > 0)) {
        missing = step.requires;
        break;
      }
      if (step.requires) stock[step.requires]--;
      const id = cells[step.index].id;
      if (/Key$|^pickaxe$|^centerFly$/.test(id)) stock[id] = (stock[id] || 0) + 1;
    }
    if (!missing && goal === exit) {
      const key = carry.find(id => !(stock[id] > 0));
      if (key) {
        const allowance = {...items};
        for (const [id, count] of Object.entries(required)) allowance[id] = Math.max(0, (items[id] || 0) - count);
        paths = routes(view, cells, blocked, reserve, null, allowance);
        const source = nearest((cell, index) => cell.id === key && paths.get(index).loss < view.hp &&
          !budget.steps.some(step => step.index === index));
        if (source !== undefined) {
          goal = source;
          milestones.push({id: key, reason: 'carry-to-next-floor'});
          continue;
        }
        paths = mainPaths;
      }
    }
    if (!missing) break;
    if (needs.has(missing)) return {stop: 'missing-resource', missing, milestones};
    paths = routes(view, cells, blocked, reserve, missing);
    const source = nearest(cell => cell.id === missing);
    if (source === undefined) return {stop: 'missing-resource', missing, milestones};
    needs.add(missing);
    goal = source;
  }
  const path = paths.get(goal);
  const moves = [];
  for (const step of path.steps) {
    const {index, from, dir, requires} = step;
    const action = targets.find(target => at(target) === index);
    if (action) return {action, milestones, loss: path.loss, reason: 'route'};
    if (requires === 'centerFly' || requires === 'pickaxe') {
      const site = {x: from % width, y: Math.floor(from / width), dir, path: moves,
        col: index % width, row: Math.floor(index / width)};
      return {action: {kind: 'tool', category: 'tool', id: requires, site, path: moves},
        milestones, loss: path.loss, reason: 'bypass'};
    }
    if (!view.mask[index]) {
      if (healing) return {action: healing, milestones, loss: path.loss, reason: 'heal'};
      return {stop: 'obstructed', index, milestones};
    }
    moves.push(dir);
  }
  return {stop: 'no-interaction', milestones};
}

module.exports = {plan};
