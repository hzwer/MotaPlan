'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {start, summary} = require('./runtime/session');
const {play} = require('./runtime/native-branch');
const {observe} = require('./transfer');
const {position} = require('./strategy/branches');
const {partition, expedition} = require('./strategy/region');
const {save} = require('../pipeline/artifacts');
const fastPages = new WeakSet();

function assess() {
  const {hero, floorId} = core.status;
  const offset = core.floorIds.indexOf(floorId);
  const ids = core.floorIds.slice(offset, offset + 10);
  const ratio = core.floors[floorId].ratio;
  if (offset % 10 || !ratio || ids.length !== 10) throw Error('Not a region entrance');
  const {width, height} = core.floors[floorId];
  const tiles = [], walls = [], enemies = new Set();
  const heals = {greenPotion: 3000 * ratio, bluePotion: 1500 * ratio, redPotion: 500 * ratio};
  const gems = ['redGem', 'blueGem', 'greenGem'];
  const stairs = [];
  for (const [level, floor] of ids.entries()) {
    if (core.floors[floor].width !== width || core.floors[floor].height !== height ||
      core.floors[floor].ratio !== ratio) throw Error('Unexpected map dimensions or ratio');
    const ends = {};
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const event = core.getBlock(x, y, floor)?.event;
      const id = event?.id || '';
      if (id === 'yellowWall' && event.noPass) walls.push(tiles.length);
      const enemy = event?.cls === 'enemys';
      if (enemy) enemies.add(id);
      if (id.endsWith('Floor')) ends[id] = tiles.length;
      const gate = enemy || id === 'yellowDoor';
      const reward = event?.cls === 'items';
      tiles.push((level === 0 && id === 'downFloor' && (hero.loc.x !== x || hero.loc.y !== y)) ||
        (!gate && !reward && event?.noPass) ? null :
        {level, x, y, id, gate, reward, hp: heals[id] || 0});
    }
    stairs.push(ends);
  }
  for (let level = 1; level < stairs.length; level++) {
    const first = stairs[level - 1].upFloor, second = stairs[level].downFloor;
    if (!tiles[first] || !tiles[second]) throw Error('Missing staircase');
    tiles[first].link = second;
    tiles[second].link = first;
  }
  const [attack, defense] = gems.map(id => tiles.filter(tile => tile?.id === id).length);
  const costs = {};
  for (const id of enemies) {
    const table = costs[id] = [];
    for (let red = 0; red <= attack; red++) for (let blue = 0; blue <= defense; blue++) {
      const stats = {atk: hero.atk + red * ratio, def: hero.def + blue * ratio, hp: hero.hp, mdef: hero.mdef};
      const info = core.getDamageInfo(core.material.enemys[id], stats);
      if (!Number.isFinite(info?.damage)) throw Error(`Missing damage for ${id}`);
      table.push(info.damage);
    }
  }
  const flight = !core.flags.flyNearStair && core.itemCount('fly') &&
    ids.every(id => core.floors[id].canFlyTo && core.floors[id].canFlyFrom)
    ? {ids, anchor: offset >= 10 ? core.floorIds[offset - 10] : null, stairs} : null;
  return JSON.stringify({width, height, tiles, walls, costs, flight, stride: defense + 1, health: hero.hp, ratio,
    keys: core.itemCount('yellowKey'), axes: core.itemCount('pickaxe'), mirrors: core.itemCount('centerFly'),
    spawn: hero.loc.y * width + hero.loc.x, bossIndex: tiles.findIndex(tile => tile?.id === 'swordsman')});
}

async function regionFor(page) {
  const {tiles, width, height, spawn, bossIndex, costs, stride, health, ratio, keys, axes, mirrors, walls, flight} = JSON.parse(await page.evaluate(assess));
  const {groups, owner} = partition(tiles, width, height);
  const start = owner.get(spawn), boss = owner.get(bossIndex);
  assert.ok(Number.isInteger(start) && Number.isInteger(boss));
  const damage = (tile, stock) => tile.id === 'yellowDoor' ? 0 :
    Math.max(0, costs[tile.id][stock.redGem * stride + stock.blueGem] - 6 * ratio * stock.greenGem);
  return {groups, start, boss, health, damage, tiles, width, height, spawn, ratio, keys, axes, mirrors, walls, flight};
}

function itinerary(region, order) {
  const {tiles, width, height, spawn} = region;
  const area = width * height;
  const remaining = Uint8Array.from(tiles, tile => +(!!tile?.gate || !!tile?.reward));
  const directions = [['up', 0, -1], ['down', 0, 1], ['left', -1, 0], ['right', 1, 0]];
  const adjacent = tiles.map((tile, index) => {
    if (!tile) return [];
    const edges = [];
    for (const [dir, dx, dy] of directions) {
      if (tile.x + dx < 0 || tile.x + dx >= width || tile.y + dy < 0 || tile.y + dy >= height) continue;
      const dest = index + dy * width + dx;
      const next = tiles[dest];
      if (next && (next.level || next.id !== 'downFloor')) edges.push({dir, dest, next: next.link ?? dest});
    }
    return edges;
  });
  const queue = new Int32Array(tiles.length);
  const parent = new Int32Array(tiles.length);
  const seen = new Uint32Array(tiles.length);
  const via = Array(tiles.length);
  const jumps = [];
  const flight = region.useFlight && region.flight;
  const flown = new Uint32Array(tiles.length / area);
  let highest = 0;
  let generation = 0;
  let position = spawn;
  const route = [];
  for (const item of order) {
    if (item.id === 'mirror') {
      for (const [from, to] of [[item.first, item.second], [item.second, item.first]]) {
        jumps.push([from, to]);
      }
      continue;
    }
    const target = item.level * area + item.y * width + item.x;
    if (!remaining[target]) continue;
    generation++;
    seen[position] = generation;
    queue[0] = position;
    let tail = 1;
    let head = 0;
    while (head < tail && seen[target] !== generation) {
      while (head < tail && seen[target] !== generation) {
        const current = queue[head++];
        const level = tiles[current].level;
        if (flight && flown[level] !== generation) {
          flown[level] = generation;
          for (let floor = 0; floor <= highest; floor++) {
            if (floor === level) continue;
            const end = flight.stairs[floor][level < floor ? 'downFloor' : 'upFloor'];
            if (end === undefined || seen[end] === generation) continue;
            seen[end] = generation;
            parent[end] = current;
            via[end] = `fly:${flight.ids[floor]}`;
            queue[tail++] = end;
          }
          if (seen[spawn] !== generation && flight.anchor) {
            seen[spawn] = generation;
            parent[spawn] = current;
            via[spawn] = [`fly:${flight.ids[0]}`, `fly:${flight.anchor}`];
            queue[tail++] = spawn;
          }
        }
        for (const {dir, dest, next} of adjacent[current]) {
          if (seen[next] === generation || (dest !== target && tiles[dest].gate && remaining[dest])) continue;
          seen[next] = generation;
          parent[next] = current;
          via[next] = dir;
          queue[tail++] = next;
          if (next === target) break;
        }
      }
      if (seen[target] === generation) break;
      for (const [from, to] of jumps) {
        if (seen[from] !== generation || seen[to] === generation) continue;
        seen[to] = generation;
        parent[to] = from;
        via[to] = 'item:centerFly';
        queue[tail++] = to;
      }
    }
    assert.equal(seen[target], generation, `Unreachable ${item.level}:${item.id} at ${route.length}`);
    const moves = [];
    for (let node = target; node !== position; node = parent[node]) {
      highest = Math.max(highest, tiles[node].level);
      if (Array.isArray(via[node])) moves.push(...via[node]);
      else moves.push(via[node]);
      if (tiles[node].reward) remaining[node] = 0;
    }
    remaining[target] = 0;
    position = item.gate ? parent[target] : target;
    if (item.id === 'dig') {
      const dir = moves.shift();
      route.push(...moves.reverse(), `turn:${dir}`, 'item:pickaxe');
    } else route.push(...moves.reverse());
  }
  return route;
}

async function replay(page, route) {
  for (let index = 0; index < route.length; index += 600) {
    const pending = play(page, route.slice(index, index + 600));
    if (fastPages.has(page)) {
      let done = false;
      pending.then(() => { done = true; }, () => { done = true; });
      for (let tick = 0; tick < 20 && !done; tick++) await page.clock.runFor(100);
    }
    await pending;
  }
}

async function execute(page, region, best, folder, level) {
  const offset = await page.evaluate(() => core.status.route.length);
  const boss = region.groups[region.boss].tile;
  const route = itinerary(region, [...best.order, boss]).slice(0, -1);
  save(path.join(folder, 'inputs.json'), route);
  await replay(page, route);
  const view = await page.evaluate(observe);
  const target = view.targets.find(action => action.id === boss.id && action.x === boss.x && action.y === boss.y);
  assert.equal(view.level, level + 9);
  assert.ok(target, `Cannot reach ${boss.id} at ${view.floorId}`);
  assert.equal(view.hp - target.loss, best.margin, `Budget mismatch at ${view.floorId}`);
  const finish = [...target.path];
  if (level === 0 || level === 90) finish.push('choices:0');
  await replay(page, finish);
  const after = await page.evaluate(observe);
  const outcome = await page.evaluate(() => window.outcome || null);
  if (outcome) {
    assert.equal(level, 990);
    assert.equal(outcome.method, 'win');
  } else assert.equal(after.level, level + 10);
  assert.equal(after.hp, best.margin);
  const suffix = await page.evaluate(size => core.status.route.slice(size), offset);
  return {state: summary(after), position: position(after), outcome, before: summary(view), damage: target.loss,
    margin: best.margin, length: suffix.length, route: suffix};
}

function search(region, rounds, folder) {
  let seed = 1729, best;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let iteration = 0; iteration < rounds; iteration++) {
    const weights = {base: 5000 + random() * 60000, redGem: 100000 + random() * 500000,
      blueGem: 120000 + random() * 580000, greenGem: random() * 110000,
      yellowKey: random() * 180000, pickaxe: 80000, centerFly: 80000,
      door: random() * 210000, noise: random() * 0.8, discount: random() * 0.65, opening: random() * 40000};
    for (const field of ['base', 'redGem', 'blueGem', 'greenGem', 'yellowKey', 'pickaxe', 'centerFly', 'door', 'opening']) {
      weights[field] *= region.ratio / 100;
    }
    const result = expedition(region, weights, random);
    if (result.margin > 0 && result.score > (best?.score ?? -Infinity)) {
      best = {...result, iteration, weights};
    }
  }
  if (best) save(path.join(folder, 'plan.json'), best);
  return best;
}

async function openCampaign(browser, profile, mode) {
  const page = await start(browser, profile);
  if (mode) await page.evaluate(() => {
    core.control._replay_save = () => { core.status.replay.steps++; };
    core.control._replay_drawProgress = () => {};
  });
  if (mode === '--fast') {
    await page.clock.install();
    fastPages.add(page);
  }
  return page;
}

function validateFinish(record, outcome, terminal, length) {
  assert.deepEqual(record.outcome, {method: 'win', reason: 'Apeiria'});
  assert.deepEqual(outcome, record.outcome);
  assert.deepEqual(terminal, {remaining: 0, failed: false, length});
  assert.equal(record.state.floorId, 'MT999');
  assert.ok(Number.isSafeInteger(record.state.hp) && record.state.hp > 0);
  assert.equal(record.before.hp - record.damage, record.state.hp);
  assert.equal(record.margin, record.state.hp);
}

async function recheck(profilePath, folder) {
  const read = file => JSON.parse(fs.readFileSync(path.join(folder, file)));
  const profile = JSON.parse(fs.readFileSync(profilePath));
  const settings = read('manifest.json');
  assert.equal(profile.name, 'Apeiria');
  assert.equal(profile.revision, settings.revision);
  assert.equal(profile.version, settings.version);
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    const page = await openCampaign(browser, profile, settings.mode);
    let length = 0;
    for (let index = 0; index < 100; index++) {
      const final = index === 99;
      const candidate = path.join(folder, String(index), 'candidate.json');
      const record = read(`${index}/${final || (settings.strategy === 'pursuit' && fs.existsSync(candidate)) ? 'candidate' : 'verified'}.json`);
      assert.equal(record.length, record.route.length);
      await replay(page, record.route);
      const view = await page.evaluate(observe);
      assert.deepEqual(summary(view), record.state);
      assert.equal(position(view), record.position);
      const actual = await page.evaluate(offset => ({
        route: core.status.route.slice(offset), outcome: window.outcome || null, terminal: window.terminalReplay
      }), length);
      assert.deepEqual(actual.route, record.route);
      length += actual.route.length;
      if (final) validateFinish(record, actual.outcome, actual.terminal, length);
      else {
        assert.equal(actual.outcome, null);
        assert.equal(view.level, (index + 1) * 10);
      }
      const result = {regions: index + 1, state: record.state, length, outcome: actual.outcome,
        terminal: actual.terminal, updated: new Date().toISOString()};
      if (!final && settings.strategy === 'pursuit') save(path.join(folder, `${index}/verified.json`), record);
      save(path.join(folder, 'recheck.json'), result);
      console.log('rechecked', index + 1, record.state.floorId, record.state.hp, length);
      if (final) {
        save(path.join(folder, '99/verified.json'), record);
        save(path.join(folder, 'progress.json'), result);
        save(path.join(folder, 'COMPLETE-100.json'), {...settings, ...result});
      }
    }
  } finally {
    await browser.close();
  }
}

async function run(profilePath, folder, count = 1, rounds = 80, mode = '') {
  if (count === '--recheck') return recheck(profilePath, folder);
  assert.ok(['', '--no-rewind', '--fast'].includes(mode));
  assert.ok(Number.isInteger(+count) && +count > 0 && +count <= 100);
  assert.ok(Number.isInteger(+rounds) && +rounds > 0);
  const profile = JSON.parse(fs.readFileSync(profilePath));
  assert.equal(profile.name, 'Apeiria');
  fs.mkdirSync(folder, {recursive: true});
  const manifest = path.join(folder, 'manifest.json');
  const settings = {name: profile.name, version: profile.version, revision: profile.revision, rounds: +rounds, mode};
  if (fs.existsSync(manifest)) assert.deepEqual(JSON.parse(fs.readFileSync(manifest)), settings);
  else save(manifest, settings);
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    const page = await openCampaign(browser, profile, mode);
    const check = await openCampaign(browser, profile, mode);
    let length = 0;
    let finish;
    for (let index = 0; index < count; index++) {
      const stage = path.join(folder, String(index));
      fs.mkdirSync(stage, {recursive: true});
      const marker = path.join(stage, 'verified.json');
      const prior = fs.existsSync(marker);
      let record;
      if (prior) {
        record = JSON.parse(fs.readFileSync(marker));
        await replay(page, record.route);
        assert.equal(position(await page.evaluate(observe)), record.position);
      } else {
        const region = await regionFor(page);
        const best = search(region, Number(rounds), stage);
        assert.ok(best, `No viable plan for region ${index}`);
        console.log(index, 'projected margin', best.margin, best.stock.redGem, best.stock.blueGem, best.stock.greenGem);
        record = await execute(page, region, best, stage, index * 10);
        save(path.join(stage, 'candidate.json'), record);
      }
      await replay(check, record.route);
      assert.equal(position(await check.evaluate(observe)), record.position);
      assert.deepEqual(await check.evaluate(() => window.outcome || null), record.outcome ?? null);
      assert.deepEqual(await check.evaluate(offset => core.status.route.slice(offset), length), record.route);
      length += record.route.length;
      assert.equal(await page.evaluate(() => core.status.route.length), length);
      if (index === 99) {
        const {outcome, terminal} = await check.evaluate(() => ({outcome: window.outcome, terminal: window.terminalReplay}));
        validateFinish(record, outcome, terminal, length);
        finish = {outcome, terminal, state: record.state};
      }
      if (!prior) save(marker, record);
      save(path.join(folder, 'progress.json'), {regions: index + 1, state: record.state, length,
        outcome: record.outcome || null, updated: new Date().toISOString()});
      console.log('verified', record.state.floorId, record.state.hp, record.state.atk, record.state.def, record.length);
    }
    save(path.join(folder, `COMPLETE-${count}.json`), {regions: +count, length, ...settings, ...finish});
  } finally {
    await browser.close();
  }
}

if (require.main === module) run(...process.argv.slice(2));
module.exports = {regionFor, search, itinerary, validateFinish, openCampaign, replay, execute};
