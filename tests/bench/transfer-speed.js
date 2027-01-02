'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {open, play} = require('../../bench/runtime/native-branch');
const {start} = require('../../bench/runtime/session');
const {tower} = require('../../bench/strategy/towers');
const {interact} = require('../../bench/transfer');
const {save} = require('../../pipeline/artifacts');

function readState() {
  const {hero, floorId, route} = core.status;
  const {loc, hp, atk, def, money, experience, items} = hero;
  return {floorId, loc, hp, atk, def, money, experience, items, route: Array.from(route)};
}

async function measure(browser, profile, steps, fast) {
  const page = await start(browser, profile, fast);
  const plan = tower(profile.name);
  try {
    const checkpoints = [];
    const start = performance.now();
    for (const action of steps) {
      await interact(page, action, plan, fast);
      checkpoints.push(await page.evaluate(readState));
    }
    return {ms: Math.round(performance.now() - start), checkpoints};
  } finally {
    await page.close();
  }
}

async function verify(browser, profile, checkpoints) {
  const page = await open(browser, profile);
  try {
    let offset = 0;
    for (const state of checkpoints) {
      const inputs = state.route.slice(offset);
      assert.ok(inputs.length);
      await play(page, inputs, offset === 0 ? tower(profile.name).hard : undefined);
      assert.deepEqual(await page.evaluate(readState), state);
      offset = state.route.length;
    }
    return offset;
  } finally {
    await page.close();
  }
}

async function run(profiles, routes, output) {
  if (!output) throw Error('Expected <profile-directory> <completed-runs> <new-output>');
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    fs.mkdirSync(output, {recursive: true});
    for (const [name, length] of [['24', 7], ['xinxin', 10]]) {
      const file = path.join(output, `${name}.json`);
      if (fs.existsSync(file)) continue;
      const profile = JSON.parse(fs.readFileSync(path.join(profiles, `${name}.json`)));
      const route = JSON.parse(fs.readFileSync(path.join(routes, `${name}.json`)));
      assert.equal(profile.name, name);
      assert.equal(route.name, name);
      assert.equal(route.revision, profile.revision);
      const steps = route.steps.slice(0, length);
      assert.equal(steps.length, length);
      assert.equal(steps.filter(action => action.category === 'fight').length, 3);
      const normal = await measure(browser, profile, steps, false);
      const fast = await measure(browser, profile, steps, true);
      const inputs = await verify(browser, profile, fast.checkpoints);
      const result = {name, length, inputs, realMs: normal.ms, fastMs: fast.ms,
        sameRandomStream: JSON.stringify(normal.checkpoints.at(-1).route) === JSON.stringify(fast.checkpoints.at(-1).route)};
      save(file, result);
      console.log(result);
    }
    fs.writeFileSync(path.join(output, 'COMPLETE'), new Date().toISOString());
  } finally {
    await browser.close();
  }
}

run(...process.argv.slice(2));
