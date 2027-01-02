'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {simulate} = require('../tools/replay');
const {advance, unpack} = require('../tools/refine');
const {MotaGame} = require(path.resolve(process.env.MOTA_GAME || 'game-delivery', 'engine.js'));

async function check(route) {
  const game = new MotaGame(true);
  const expected = [];
  game.moves = 0;
  const observer = {
    async before(page, tokens) {
      assert.deepEqual(Array.from(tokens.slice(0, game.route.length)), game.route);
      const actions = unpack(tokens.slice(game.route.length));
      for (const action of actions) {
        const {floorId, x, y, hp, atk, def, money} = game;
        const {yellowKey, blueKey, redKey} = game.items;
        expected.push({token: action.token, floorId, x, y, hp, atk, def, money, yellowKey, blueKey, redKey});
        advance(game, action);
      }
      assert.ok(game.flags.won && game.flags.TE);
      await page.evaluate(() => {
        window.actionStates = [];
        const dispatch = core.control._doReplayAction;
        if (typeof dispatch !== 'function') throw Error('Unsupported replay dispatcher');
        core.control._doReplayAction = function(token) {
          const {floorId, hero} = core.status;
          const {x, y} = hero.loc;
          const {hp, atk, def, money} = hero;
          window.actionStates.push({token, floorId, x, y, hp, atk, def, money,
            yellowKey: core.itemCount('yellowKey'), blueKey: core.itemCount('blueKey'), redKey: core.itemCount('redKey')});
          return dispatch.call(this, token);
        };
      });
    },
    async after(page, result) {
      const actual = await page.evaluate(() => window.actionStates);
      assert.ok(actual.length > 0);
      const differences = {};
      for (const [index, state] of actual.entries()) {
        const reference = expected[index];
        if (!reference) break;
        for (const field of Object.keys(reference)) {
          if (state[field] === reference[field]) continue;
          differences[field] ??= {count: 0, first: index, native: state[field], simulator: reference[field]};
          differences[field].count++;
        }
      }
      console.log(JSON.stringify({native: actual.length, simulator: expected.length, differences}));
      assert.equal(actual.length, expected.length);
      assert.deepEqual(differences, {});
      for (const field of ['hp', 'atk', 'def', 'money']) assert.equal(result[field], game[field], field);
    }
  };
  const result = await simulate(route, {observer, progress: state => console.log(state.remaining, state.floor)});
  console.log('Matched replay action states and final stats', result.hp);
}

check(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
