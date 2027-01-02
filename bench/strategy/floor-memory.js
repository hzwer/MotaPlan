'use strict';

function resources(view) {
  const {hp, atk, def, money, experience, items, flags} = view;
  return JSON.stringify([hp, atk, def, money, experience, items, flags]);
}

class FloorMemory {
  constructor() {
    this.edges = new Map();
    this.floors = new Map();
    this.traversed = new Set();
  }

  options(view, previous, options) {
    if (previous?.category === 'stair') this.edges.set(previous.key, view.floorId);
    if (!previous || previous.category !== 'stair') this.traversed.clear();
    else this.traversed.add(previous.key);
    const state = resources(view);
    const local = options.filter(action => action.category !== 'stair');
    const stairs = options.filter(action => action.category === 'stair');
    this.floors.set(view.floorId, {state, pending: local.length > 0, stairs: stairs.map(action => action.key)});
    const unknown = stairs.filter(action => !this.edges.has(action.key));
    if (local.length || unknown.length) return [...local, ...unknown];

    const seen = new Set([view.floorId]);
    const queue = stairs.map(action => ({first: action, key: action.key}));
    for (let index = 0; index < queue.length; index++) {
      const {first, key} = queue[index];
      if (this.traversed.has(key)) continue;
      const destination = this.edges.get(key);
      if (seen.has(destination)) continue;
      seen.add(destination);
      const remembered = this.floors.get(destination);
      if (!remembered || remembered.pending || remembered.state !== state) return [first];
      for (const next of remembered.stairs) queue.push({first, key: next});
    }
    return [];
  }
}

module.exports = {FloorMemory};
