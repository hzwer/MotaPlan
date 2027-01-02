'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {save} = require('../pipeline/artifacts');
const {openCampaign, regionFor, itinerary, execute, validateFinish, replay} = require('./campaign');
const {expedition, shortcuts, reorder} = require('./strategy/region');
const {position} = require('./strategy/branches');
const {observe} = require('./transfer');

function allowance(stock, remaining, growth = 0.1) {
  if (remaining === 1) return stock;
  return Math.min(stock, Math.ceil((stock + 1.6 * (remaining - 1)) * growth / ((1 + growth) ** remaining - 1)));
}

function usage(region, plan) {
  const route = itinerary(region, [...plan.order, region.groups[region.boss].tile]);
  const axes = route.filter(token => token === 'item:pickaxe').length;
  const mirrors = route.filter(token => token === 'item:centerFly').length;
  return {axes, mirrors, inputs: route.length};
}

function optimize(base, remaining, rounds, capital = false, bypass = false) {
  const region = shortcuts(base, bypass);
  region.useFlight = capital;
  const axes = allowance(base.axes, remaining, capital ? 0.26 : 0.1);
  const mirrors = allowance(base.mirrors, remaining, capital ? 0.22 : 0.1);
  const reserve = remaining > (bypass ? 5 : 11);
  const maxDoors = reserve ? (bypass ? 12 : 8) : 16 + allowance(base.keys, remaining, 0.13);
  let seed = 1729 + remaining;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const ratio = base.ratio;
  const pool = [];
  for (let iteration = 0; iteration < rounds; iteration++) {
    const weights = {
      base: ratio * (50 + 300 * random()), redGem: ratio * (1500 + 5000 * random()),
      blueGem: ratio * (1600 + 5500 * random()), greenGem: ratio * (300 + 1300 * random()),
      yellowKey: ratio * random() * 1300, pickaxe: 800 * ratio, centerFly: 800 * ratio,
      door: ratio * random() * 1800, noise: random() * 0.5, discount: 0.15 + random() * 0.4,
      opening: ratio * random() * 400, axes: iteration ? axes : 0,
      mirrors: iteration % 6 ? Math.ceil(random() * mirrors) : 0,
      axesPrice: ratio * (80 + 720 * random()), mirrorsPrice: ratio * (50 + 450 * random())
    };
    if (capital) {
      weights.maxDoors = iteration % 8 ? maxDoors : undefined;
      weights.door = ratio * (reserve ? 1500 : 25 + 250 * random());
      weights.redGem *= 2;
      weights.blueGem *= 2;
      weights.axesPrice = ratio * (150 + random() * 1500);
      weights.mirrorsPrice = ratio * (40 + random() * 400);
      weights.yellowKey = ratio * (reserve ? 2200 : 300);
    }
    const result = expedition(region, weights, random);
    if (result.margin > 0) pool.push({...result, iteration, weights});
  }
  function score(record) {
    if (remaining === 1) return record.margin;
    if (!capital) return record.score;
    const stock = record.stock;
    const retained = stock.yellowKey + (stock.pickaxe || 0) * 3 + (stock.centerFly || 0);
    return record.score + ratio * (reserve ? 1800 * retained : 0);
  }
  pool.sort((left, right) => score(right) - score(left));
  let best;
  let evaluated = 0;
  for (const plan of pool) {
    const initial = usage(region, plan);
    if (initial.mirrors > mirrors || initial.axes > axes) continue;
    const refined = reorder(region, plan, 1200, random, remaining === 1, bypass);
    for (const candidate of [plan, refined]) {
      if (best && score(candidate) <= score(best)) continue;
      const spent = candidate === plan ? initial : usage(region, refined);
      if (spent.mirrors <= mirrors && spent.axes <= axes) best = {...candidate, spent};
    }
    if (++evaluated >= 6) break;
  }
  assert.ok(best, 'No affordable plan');
  return {region, axes, mirrors, best};
}

async function restore(page, filename, checkpoint) {
  const data = fs.readFileSync(filename, 'utf8');
  await page.evaluate(raw => {
    window.branchReady = false;
    core.loadData(JSON.parse(raw), () => { window.branchReady = true; });
  }, data);
  await page.waitForFunction(() => window.branchReady && !core.status.event?.id && !core.status.lockControl);
  const view = await page.evaluate(observe);
  assert.equal(position(view), checkpoint.position, 'Stored checkpoint does not match');
}

async function prepare(page, source, prefix, checkpointPath, latest) {
  if (fs.existsSync(checkpointPath)) return restore(page, checkpointPath, latest);
  for (let index = 0; index < prefix; index++) {
    const record = JSON.parse(fs.readFileSync(path.join(source, `${index}/verified.json`)));
    await replay(page, record.route);
    assert.equal(position(await page.evaluate(observe)), record.position, `Prefix mismatch in region ${index}`);
  }
  fs.writeFileSync(checkpointPath, await page.evaluate(() => JSON.stringify(core.saveData())), {mode: 0o600, flag: 'wx'});
}

async function run(profilePath, source, folder, checkpointPath, prefix, limit = 100, rounds = 120, mode = '') {
  prefix = Number(prefix);
  limit = Number(limit);
  rounds = Number(rounds);
  assert.ok(Number.isInteger(prefix) && prefix > 0 && prefix < limit && Number.isInteger(limit) && limit <= 100);
  assert.ok(Number.isInteger(rounds) && rounds > 0);
  assert.ok(['', '--capital', '--bypass'].includes(mode));
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const profile = read(profilePath);
  assert.equal(profile.name, 'Apeiria');
  const old = read(path.join(source, 'manifest.json'));
  assert.equal(old.revision, profile.revision);
  assert.equal(old.version, profile.version);
  assert.equal(old.name, profile.name);
  assert.notEqual(path.resolve(folder), path.resolve(source), 'Use a separate output directory');
  fs.mkdirSync(folder, {recursive: true});
  const manifest = {name: profile.name, version: profile.version, revision: profile.revision,
    prefix, rounds, strategy: 'pursuit', mode: '--fast'};
  if (mode) manifest.allocation = mode;
  const meta = path.join(folder, 'manifest.json');
  if (fs.existsSync(meta)) assert.deepEqual(read(meta), manifest);
  else save(meta, manifest);
  let length = 0, latest;
  for (let index = 0; index < prefix; index++) {
    const stage = path.join(folder, String(index));
    fs.mkdirSync(stage, {recursive: true});
    latest = read(path.join(source, `${index}/verified.json`));
    length += latest.length;
    save(path.join(stage, 'verified.json'), latest);
  }
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    const page = await openCampaign(browser, profile, '--fast');
    await prepare(page, source, prefix, checkpointPath, latest);
    assert.equal(await page.evaluate(() => core.status.route.length), length);
    for (let index = prefix; index < limit; index++) {
      const stage = path.join(folder, String(index));
      fs.mkdirSync(stage, {recursive: true});
      const marker = path.join(stage, 'candidate.json');
      if (fs.existsSync(marker) && fs.existsSync(path.join(stage, 'checkpoint.save'))) {
        const record = read(marker);
        await restore(page, path.join(stage, 'checkpoint.save'), record);
        length += record.length;
        assert.equal(await page.evaluate(() => core.status.route.length), length);
        continue;
      }
      const base = await regionFor(page);
      const {region, axes, mirrors, best} = optimize(base, 100 - index, rounds, !!mode, mode === '--bypass');
      console.log('plan', index, base.axes, base.mirrors, axes, mirrors, best.spent, best.margin);
      save(path.join(stage, 'plan.json'), best);
      const record = await execute(page, region, best, stage, index * 10);
      length += record.length;
      const terminal = await page.evaluate(() => window.terminalReplay || null);
      if (index === 99) validateFinish(record, record.outcome, terminal, length);
      save(marker, record);
      if (index !== 99) {
        const checkpoint = path.join(stage, 'checkpoint.save');
        fs.writeFileSync(`${checkpoint}.tmp`, await page.evaluate(() => JSON.stringify(core.saveData())), {mode: 0o600});
        fs.renameSync(`${checkpoint}.tmp`, checkpoint);
      }
      const progress = {regions: index + 1, state: record.state, length, outcome: record.outcome,
        terminal, updated: new Date().toISOString()};
      save(path.join(folder, 'progress.json'), progress);
      console.log('candidate', index, record.state.floorId, record.state.hp, length);
    }
    save(path.join(folder, 'PLANNED.json'), {regions: limit, length});
  } finally {
    await browser.close();
  }
}

if (require.main === module) run(...process.argv.slice(2));
module.exports = {allowance, optimize, usage, restore};
