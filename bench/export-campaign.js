'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {start} = require('./runtime/session');
const {save} = require('../pipeline/artifacts');

function combine(folder, count) {
  assert.ok(Number.isInteger(count) && count >= 1 && count <= 100);
  const route = [];
  let state;
  for (let index = 0; index < count; index++) {
    const record = JSON.parse(fs.readFileSync(path.join(folder, String(index), 'verified.json')));
    assert.equal(record.length, record.route.length);
    assert.equal(record.before.floorId, `MT${index * 10 + 9}`);
    assert.equal(record.before.hp - record.damage, record.margin);
    assert.equal(record.state.hp, record.margin);
    assert.ok(record.margin > 0);
    if (record.outcome) {
      assert.equal(index, 99);
      assert.equal(record.outcome.method, 'win');
    } else assert.equal(record.state.floorId, `MT${(index + 1) * 10}`);
    state = record.state;
    for (const token of record.route) {
      assert.ok(['left', 'right', 'up', 'down', 'choices:0', 'item:centerFly', 'item:pickaxe'].includes(token) ||
        /^turn:(up|down|left|right)$/.test(token) || /^fly:MT\d+$/.test(token), 'Unexpected campaign input');
      route.push(token);
    }
  }
  return {route, state};
}

async function run(profilePath, folder, count, output) {
  if (!output) throw Error('Expected <profile> <campaign-dir> <regions> <new.h5route>');
  const profile = JSON.parse(fs.readFileSync(profilePath));
  assert.equal(profile.name, 'Apeiria');
  const manifest = path.join(folder, 'manifest.json');
  const metadata = JSON.parse(fs.readFileSync(fs.existsSync(manifest) ? manifest : path.join(folder, 'COMPLETE.json')));
  assert.equal(profile.revision, metadata.revision);
  const {route, state} = combine(folder, Number(count));
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    const page = await start(browser, profile);
    const replay = await page.evaluate(tokens => {
      const route = core.encodeRoute(tokens);
      if (JSON.stringify(core.decodeRoute(route)) !== JSON.stringify(tokens)) throw Error('Route round trip failed');
      return {name: core.firstData.name, version: core.firstData.version, hard: core.status.hard,
        seed: core.getFlag('__seed__'), route};
    }, route);
    assert.equal(replay.version, profile.version);
    assert.equal(replay.seed, 1729);
    const content = JSON.stringify(replay);
    fs.writeFileSync(output, content, {flag: 'wx'});
    const receipt = {state, inputs: route.length, revision: profile.revision,
      sha256: createHash('sha256').update(content).digest('hex')};
    save(`${output}.json`, receipt);
    console.log(receipt);
  } finally {
    await browser.close();
  }
}

if (require.main === module) run(...process.argv.slice(2));
module.exports = {combine};
