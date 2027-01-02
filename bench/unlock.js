'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {play, keyboard} = require('./runtime/native-branch');
const {start, useTool} = require('./runtime/session');
const {tower} = require('./strategy/towers');
const {observe, select, interact} = require('./transfer');
const {save} = require('../pipeline/artifacts');

function placements(view, tool = 'pickaxe') {
  const {width, height, mask, blocks, x, y} = view;
  const queue = [{x, y, path: []}];
  const visited = new Set([y * width + x]);
  const sites = [];
  for (let index = 0; index < queue.length; index++) {
    const point = queue[index];
    for (const [dir, dx, dy] of [['up', 0, -1], ['left', -1, 0], ['right', 1, 0], ['down', 0, 1]]) {
      const col = point.x + dx, row = point.y + dy;
      if (col < 0 || row < 0 || col >= width || row >= height) continue;
      const offset = row * width + col;
      if (visited.has(offset)) continue;
      if (mask[offset]) {
        visited.add(offset);
        queue.push({x: col, y: row, path: [...point.path, dir]});
      } else {
        const block = blocks[`${col},${row}`];
        const eligible = tool === 'bomb' ? block?.cls === 'enemys' : block?.canBreak || block?.id === 'yellowWall';
        if (eligible) sites.push({...point, dir, col, row});
      }
    }
  }
  return sites;
}

async function arrive(browser, profile, baseline) {
  const plan = tower(profile.name);
  const inputs = plan.keyboard ? plan.menu : [...baseline.menu, ...baseline.steps.flatMap(step => step.path)];
  const page = await start(browser, profile, false, inputs);
  try {
    if (plan.keyboard) {
      for (const action of baseline.steps) await interact(page, action, plan, false);
    }
    const view = await page.evaluate(observe);
    for (const field of ['floorId', 'hp', 'atk', 'def', 'money', 'hard']) {
      assert.equal(view[field], baseline.state[field], field);
    }
    if (!plan.keyboard) assert.deepEqual([view.x, view.y], [baseline.state.x, baseline.state.y]);
    assert.ok(view.targets.every(action => action.category === 'stair'));
    assert.ok(view.items.pickaxe > 0);
    return {page, view};
  } catch (error) {
    await page.close();
    throw error;
  }
}

async function use(page, plan, site) {
  if (site.path.length) await (plan.keyboard ? keyboard : play)(page, site.path);
  const before = await page.evaluate(observe);
  const used = await useTool(page, plan, {id: 'pickaxe', site: {...site, path: []}});
  if (!used) return null;
  const next = await page.evaluate(observe);
  const targets = next.targets.filter(action => !before.targets.some(old =>
    old.x === action.x && old.y === action.y && old.id === action.id && old.category === action.category));
  return {next, targets};
}

function fingerprint(view) {
  const {floorId, hp, atk, def, money, items, x, y, dir, mask} = view;
  return {floorId, hp, atk, def, money, items, x, y, dir, mask,
    targets: view.targets.map(target => [target.id, target.x, target.y, target.loss])};
}

async function experiment(browser, profile, baseline) {
  const {page, view} = await arrive(browser, profile, baseline);
  const sites = placements(view);
  const plan = tower(profile.name);
  const results = [];
  try {
    await page.evaluate(() => { window.unlockRoot = JSON.stringify(core.saveData()); });
    for (const [index, site] of sites.entries()) {
      if (index) {
        await page.evaluate(() => new Promise(resolve => core.loadData(JSON.parse(window.unlockRoot), () => resolve())));
        assert.deepEqual(fingerprint(await page.evaluate(observe)), fingerprint(view));
      }
      const result = await use(page, plan, site);
      if (!result) continue;
      const targets = result.targets.map(target => target.id || target.category);
      const reward = result.targets.reduce((sum, action) =>
        sum + ({collect: 4, potion: 4, stair: 3, fight: 1, door: 1}[action.category] || 0), 0);
      results.push({site, targets, reward, state: fingerprint(result.next)});
    }
  } finally {
    await page.close();
  }
  const best = results.sort((first, second) => second.reward - first.reward)[0];
  const summary = {name: profile.name, prefix: baseline.steps.length, sites: sites.length, legal: results.length,
    unlocked: results.filter(entry => entry.targets.length).length, steps: []};
  if (!best?.reward) return summary;
  const fresh = await arrive(browser, profile, baseline);
  try {
    let {next: current} = await use(fresh.page, plan, best.site);
    assert.deepEqual(fingerprint(current), best.state);
    summary.site = best.site;
    summary.targets = best.targets;
    const attempts = new Map();
    let previous;
    while (summary.steps.length < 12 && current.floorId === view.floorId && current.hp > 0) {
      const choice = select(current, previous, attempts, profile.name);
      if (!choice) break;
      const {action} = choice;
      await interact(fresh.page, action, plan, false);
      current = await fresh.page.evaluate(observe);
      summary.steps.push({id: action.id, path: action.path, floorId: current.floorId, hp: current.hp});
      attempts.set(action.key, (attempts.get(action.key) || 0) + 1);
      previous = action;
    }
    return summary;
  } finally {
    await fresh.page.close();
  }
}

async function run(profiles, folder, output) {
  if (!output) throw Error('Expected <profiles> <completed-transfer> <output>');
  const protocol = fs.readFileSync(path.join(folder, 'COMPLETE'), 'utf8').trim();
  fs.mkdirSync(output, {recursive: true});
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    for (const name of ['EasyTower', 'leitai', 'konglangxianfeng']) {
      const file = path.join(output, `${name}.json`);
      if (fs.existsSync(file)) {
        assert.equal(JSON.parse(fs.readFileSync(file)).protocol, protocol);
        continue;
      }
      const profile = JSON.parse(fs.readFileSync(path.join(profiles, `${name}.json`)));
      const baseline = JSON.parse(fs.readFileSync(path.join(folder, `${name}.json`)));
      assert.equal(profile.name, name);
      assert.equal(baseline.name, name);
      assert.equal(baseline.protocol, protocol);
      if (tower(name).keyboard) {
        const index = baseline.steps.findLastIndex(step => step.category === 'stair');
        assert.ok(index > 0, 'No departure checkpoint');
        const {floorId, hp, atk, def, money} = baseline.steps[index];
        baseline.steps.length = index;
        baseline.state = {floorId, hp, atk, def, money, hard: baseline.state.hard};
      } else assert.equal(baseline.stop, 'no-candidate');
      try {
        const result = await experiment(browser, profile, baseline);
        save(file, {protocol, ...result});
        console.log(name, result.sites, result.legal, result.unlocked, result.targets, result.steps.length);
      } catch (error) {
        console.error(name, error.message.slice(0, 300));
        process.exitCode = 1;
      }
    }
  } finally {
    await browser.close();
  }
  if (!process.exitCode) fs.writeFileSync(path.join(output, 'COMPLETE'), `${protocol}\n`);
}

if (require.main === module) run(...process.argv.slice(2));
module.exports = {placements, use};
