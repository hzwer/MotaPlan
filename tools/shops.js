'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(process.env.MOTA_GAME || 'game-delivery');
const {MotaGame} = require(path.join(root, 'engine.js'));
const {decode} = require(path.join(root, 'codec.js'));

function play(game, actions, start, end) {
  for (let index = start; index < end; index++) {
    const {token, choices} = actions[index];
    if (token.startsWith('fly:')) game.flyTo(token.slice(4));
    else if (token.startsWith('item:')) game.useItem(token.slice(5));
    else game.step(token, [...choices]);
    if (game.flags.won && index + 1 !== actions.length) throw Error('Early victory');
  }
}

function optimize(route) {
  const actions = [], shops = [];
  const original = new MotaGame(true);
  const tokens = Array.from(decode(root, route));
  for (let index = 2; index < tokens.length;) {
    const token = tokens[index++], choices = [];
    while (tokens[index]?.startsWith('choices:')) choices.push(Number(tokens[index++].slice(8)));
    const purchases = original.flags.times1;
    actions.push({token, choices});
    play(original, actions, actions.length - 1, actions.length);
    if (original.flags.times1 !== purchases) {
      assert.deepEqual(choices, [choices[0], 3], 'Expected one purchase per visit');
      shops.push(actions.length - 1);
    }
  }
  assert.deepEqual(original.route, tokens);
  assert(original.flags.won && original.flags.TE && original.hp > 0);
  let states = [new MotaGame(true)];
  play(states[0], actions, 0, shops[0] ?? actions.length);
  for (const [visit, index] of shops.entries()) {
    const kept = new Map();
    for (const state of states) {
      for (const choices of [[0, 3], [1, 3], [2, 3], [3]]) {
        const game = state.clone(true);
        try {
          game.step(actions[index].token, [...choices]);
          play(game, actions, index + 1, shops[visit + 1] ?? actions.length);
        } catch (error) {
          if (/^(Cannot defeat|Dead zone|Died from zone|Hero dead)/.test(error.message)) continue;
          throw error;
        }
        const key = [game.atk, game.def, game.money, game.flags.times1].join(',');
        if (game.hp > (kept.get(key)?.hp ?? 0)) kept.set(key, game);
      }
    }
    states = [...kept.values()];
  }
  return states.filter(game => game.flags.won && game.flags.TE && game.hp > 0);
}

if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw Error('Usage: node tools/shops.js <route.h5route.json> <new-folder>');
  const states = optimize(JSON.parse(fs.readFileSync(input, 'utf8')));
  assert(states.length, 'No surviving true ending');
  fs.mkdirSync(output);
  for (const goal of ['hp', 'atk', 'def', 'money']) {
    const best = states.sort((left, right) => right[goal] - left[goal] || right.hp - left.hp)[0];
    fs.writeFileSync(path.join(output, `${goal}.h5route`), JSON.stringify(best.exportH5Route()));
    console.log(goal, best[goal]);
  }
}

module.exports = {optimize};
