'use strict';

function edgeKey(floor, exit) {
  return JSON.stringify([floor, exit]);
}

class DemandBook {
  constructor(entries = []) {
    this.entries = new Map(entries);
    this.checkpoints = new Map();
    this.retried = new Set();
  }

  crossing(node, action, next) {
    if (next.floorId === node.view.floorId) return node.arrival;
    if (action.category !== 'stair') return null;
    const edge = edgeKey(node.view.floorId, action.y * node.view.width + action.x);
    const token = {edge, items: {...next.items}};
    if (node.checkpoint.length <= 1024 * 1024) {
      if (this.checkpoints.size >= 4) this.checkpoints.delete(this.checkpoints.keys().next().value);
      this.checkpoints.set(token, {...node, arrival: null, reserveSteps: 6});
    }
    return token;
  }

  learn(arrival, decision) {
    const {missing, stop} = decision;
    if (!arrival || stop !== 'missing-resource' || !/^(yellow|red|blue|green)Key$/.test(missing) ||
        arrival.items[missing] > 0) return null;
    const known = this.entries.get(arrival.edge) || [];
    if (!known.includes(missing)) this.entries.set(arrival.edge, [...known, missing]);
    const checkpoint = this.checkpoints.get(arrival);
    const request = JSON.stringify([arrival.edge, missing]);
    if (!checkpoint || this.retried.has(request)) return null;
    this.retried.add(request);
    return checkpoint;
  }

  required(floor, exit) {
    return this.entries.get(edgeKey(floor, exit)) || [];
  }
}

function reserveSteps(node, intent, next) {
  if (!intent || node.view.floorId !== next.floorId) return 0;
  return Math.max(0, (node.reserveSteps || 0) - 1);
}

function supplyBudget(hp, damage, recovery, improvedDamage) {
  if (![hp, damage, recovery, improvedDamage].every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw Error('Expected measured non-negative integer bounds');
  }
  const margin = hp + recovery - improvedDamage;
  return {directShortfall: Math.max(0, damage + 1 - hp), margin, maxTravelLoss: margin > 0 ? margin - 1 : null};
}

module.exports = {DemandBook, reserveSteps, supplyBudget};
