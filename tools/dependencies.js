'use strict';

function visits(events) {
  const result = [];
  let entry, points = [];
  for (const event of events) {
    if (!event.destination) {
      points.push(event);
      continue;
    }
    result.push({entry, points, exit: event});
    entry = event;
    points = [];
  }
  return result;
}

function dependencies(events) {
  const lots = new Map(), edges = new Map();
  for (const point of events) {
    const used = point.token.startsWith('item:') ? point.token.slice(5) : null;
    const keys = new Set(Object.keys(point.delta));
    if (used) keys.add(used);
    for (const key of keys) {
      const change = point.delta[key] || 0;
      if (!lots.has(key)) {
        const count = point.stock[key] || 0;
        lots.set(key, count ? [{count, producer: null}] : []);
      }
      const queue = lots.get(key);
      let needed = Math.max(-change, Number(used === key));
      const parents = new Set();
      for (const lot of queue) {
        if (!needed) break;
        const amount = Math.min(lot.count, needed);
        if (lot.producer) parents.add(lot.producer);
        needed -= amount;
        if (change < 0) lot.count -= amount;
      }
      if (needed) throw Error(`Missing ${key} at action ${point.index}`);
      while (queue.length && !queue[0].count) queue.shift();
      if (change > 0) queue.push({count: change, producer: point});
      if (parents.size) {
        if (!edges.has(point)) edges.set(point, new Set());
        for (const parent of parents) edges.get(point).add(parent);
      }
    }
  }
  return edges;
}

function requiredTrips(segment, prefix, owner, edges) {
  const sources = new Set();
  const pending = [...prefix];
  while (pending.length) {
    const point = pending.pop();
    for (const producer of edges.get(point) || []) {
      const source = owner.get(producer);
      if (!source?.entry || source === segment || sources.has(source)) continue;
      if (source.exit.destination !== source.entry.floor || source.exit.index >= segment.entry.index) continue;
      sources.add(source);
      pending.push(...source.points);
    }
  }
  return [...sources].sort((left, right) => left.entry.index - right.entry.index);
}

function affordable(stock, points) {
  const available = {...stock};
  for (const point of points) {
    if (point.token.startsWith('item:') && !available[point.token.slice(5)]) return false;
    for (const [key, change] of Object.entries(point.delta)) {
      available[key] = (available[key] || 0) + change;
      if (available[key] < 0) return false;
    }
  }
  return true;
}

function equipmentPlans(events) {
  const segments = visits(events), edges = dependencies(events);
  const owner = new Map(), plans = [];
  for (const segment of segments) {
    for (const point of segment.points) owner.set(point, segment);
  }
  for (const segment of segments) {
    const {entry, points} = segment;
    const gain = points.reduce((total, point) => total + (point.statGain || 0), 0);
    if (!entry || !gain) continue;
    const last = points.findLast(point => point.statGain || point.token.startsWith('item:'));
    const prefix = points.filter(point => point.index <= last.index);
    const sources = requiredTrips(segment, prefix, owner, edges);
    const options = [];
    for (let first = sources.length; first >= 0; first--) {
      const trips = sources.slice(first);
      if (trips.some((trip, index) => index && trip.entry.index <= trips[index - 1].exit.index)) break;
      const moved = trips.flatMap(trip => trip.points).concat(prefix);
      const start = trips[0]?.entry.index ?? entry.index;
      const anchors = events.filter(event => event.index < start && event.loss > 0)
        .slice(-3).filter(event => affordable(event.stock, moved));
      if (anchors.length) options.push({trips, anchors});
    }
    if (options.length) plans.push({segment, last, options, gain});
  }
  return plans.sort((left, right) => right.gain - left.gain);
}

module.exports = {visits, dependencies, equipmentPlans};
