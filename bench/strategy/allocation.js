'use strict';

function account(plan, entry, id) {
  let keys = 0, minimum = 0;
  for (const item of plan.order) {
    if (item.id === 'yellowDoor') minimum = Math.min(minimum, --keys);
    if (item.id === 'yellowKey') keys++;
  }
  return {
    id, minimum: -minimum, keys,
    axes: (plan.stock.pickaxe || 0) - plan.spent.axes,
    mirrors: (plan.stock.centerFly || 0) - plan.spent.mirrors,
    requiredAxes: plan.spent.axes, requiredMirrors: plan.spent.mirrors,
    gain: plan.margin - entry.health,
    guard: (plan.stock.greenGem - entry.green) * 6 * entry.ratio
  };
}

function price(start, stages, picks) {
  let {keys, axes, mirrors, hp} = start;
  let guard = 0, score = hp;
  for (let index = 0; index < stages.length; index++) {
    const offer = stages[index][picks[index]];
    if (keys < offer.minimum || axes < offer.requiredAxes || mirrors < offer.requiredMirrors) return null;
    keys += offer.keys;
    axes += offer.axes;
    mirrors += offer.mirrors;
    hp += offer.gain;
    score += offer.gain + 70 * guard;
    guard += offer.guard;
    if (hp <= 0) return null;
  }
  return {keys, axes, mirrors, hp, guard, score, picks: picks.slice()};
}

function polish(start, stages, incumbent) {
  const picks = incumbent.picks.slice();
  for (let pass = 0; pass < stages.length; pass++) {
    let best = incumbent;
    for (let first = 0; first < stages.length; first++) {
      for (let second = first; second < stages.length; second++) {
        for (const left of stages[first]) {
          picks[first] = left.id;
          for (const right of stages[second]) {
            if (first === second && left.id !== right.id) continue;
            picks[second] = right.id;
            const trial = price(start, stages, picks);
            if (trial && trial.score > best.score) best = trial;
          }
        }
        picks[first] = incumbent.picks[first];
        picks[second] = incumbent.picks[second];
      }
    }
    if (best === incumbent) break;
    incumbent = best;
    picks.splice(0, picks.length, ...best.picks);
  }
  return incumbent;
}

function allocate(start, stages, width = 1500) {
  let beam = [{...start, guard: 0, picks: []}];
  for (const [index, stage] of stages.entries()) {
    const states = new Map();
    for (const prev of beam) for (const offer of stage) {
      if (prev.keys < offer.minimum || prev.axes < offer.requiredAxes || prev.mirrors < offer.requiredMirrors) continue;
      const keys = prev.keys + offer.keys, axes = prev.axes + offer.axes, mirrors = prev.mirrors + offer.mirrors;
      const hp = prev.hp + offer.gain;
      if (hp <= 0) continue;
      const guard = prev.guard + offer.guard;
      const score = hp + guard * 70 * (stages.length - index - 1);
      const key = `${keys},${axes},${mirrors}`;
      if (score > (states.get(key)?.score ?? -Infinity)) {
        states.set(key, {keys, axes, mirrors, hp, guard, score, picks: [...prev.picks, offer.id]});
      }
    }
    if (!states.size) throw Error(`No affordable continuation at stage ${index}`);
    const all = [...states.values()];
    if (all.length <= width || index === stages.length - 1) {
      beam = all;
      continue;
    }
    const keep = new Set();
    const unit = Math.max(...stage.map(offer => Math.abs(offer.gain))) / 100;
    for (const price of [0, 0.5, 2, 6]) {
      const value = state => state.score + unit * price * (state.keys + 3 * state.axes + state.mirrors);
      all.sort((left, right) => value(right) - value(left));
      for (const state of all.slice(0, Math.ceil(width / 4))) keep.add(state);
    }
    beam = [...keep];
  }
  const baseline = price(start, stages, stages.map(() => 0));
  const winner = beam.reduce((best, state) => best.hp > state.hp ? best : state);
  const refined = polish(start, stages, price(start, stages, winner.picks));
  if (!baseline) return refined;
  const control = polish(start, stages, baseline);
  return control.score > refined.score ? control : refined;
}

module.exports = {account, allocate, price};
