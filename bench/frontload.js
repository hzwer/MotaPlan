'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {save} = require('../pipeline/artifacts');
const {regionFor, openCampaign, execute, validateFinish} = require('./campaign');
const {usage, restore} = require('./pursuit');
const {shortcuts, expedition, reorder} = require('./strategy/region');
const {account, allocate} = require('./strategy/allocation');

function portfolio(base, prior, index, rounds) {
  const region = shortcuts(base, true);
  region.useFlight = true;
  const entry = {health: base.health, ratio: base.ratio, green: prior.stock.greenGem};
  const plans = [prior];
  let seed = 1729 + index;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const pool = new Map();
  for (let iteration = 0; iteration < rounds; iteration++) {
    const fraction = 0.45 + random() * 1.55;
    const weights = {...prior.weights, axes: Math.round(prior.spent.axes * fraction),
      mirrors: Math.ceil((prior.spent.mirrors + 2) * random() * 1.9),
      maxDoors: 8 + Math.floor(random() * 40),
      redGem: base.ratio * (3000 + random() * 12000), blueGem: base.ratio * (3200 + random() * 14500),
      yellowKey: base.ratio * random() * 1000, door: base.ratio * random() * 500,
      axesPrice: base.ratio * (60 + random() * 1100), mirrorsPrice: base.ratio * (30 + random() * 350),
      noise: random() * 0.38, discount: 0.05 + random() * 0.48};
    const result = expedition(region, weights, random);
    if (result.margin <= 0 || result.stock.redGem !== prior.stock.redGem || result.stock.blueGem !== prior.stock.blueGem) continue;
    const bucket = `${Math.floor(result.stock.doors / 7)}:${Math.floor(fraction * 2)}`;
    if (result.margin > (pool.get(bucket)?.margin ?? 0)) pool.set(bucket, {...result, weights, iteration});
  }
  for (const plan of pool.values()) {
    const refined = reorder(region, plan, 900, random, index === 99, true);
    for (const candidate of [plan, refined]) {
      if (candidate.stock.redGem !== prior.stock.redGem || candidate.stock.blueGem !== prior.stock.blueGem) continue;
      const spent = usage(region, candidate);
      plans.push({...candidate, spent});
    }
  }
  return {plans, offers: plans.map((plan, id) => account(plan, entry, id))};
}

function recost(region, plan) {
  const stock = {hp: region.health, yellowKey: region.keys, redGem: 0, blueGem: 0, greenGem: 0};
  for (const item of plan.order) {
    if (item.tool) continue;
    if (item.gate) {
      if (item.id === 'yellowDoor') assert.ok(--stock.yellowKey >= 0);
      else stock.hp -= region.damage(item, stock);
      assert.ok(stock.hp > 0, 'Lethal combat');
    } else if (item.hp) stock.hp += item.hp;
    else stock[item.id] = (stock[item.id] || 0) + 1;
  }
  const margin = stock.hp - region.damage(region.groups[region.boss].tile, stock);
  assert.ok(margin > 0);
  const spent = usage(region, plan);
  assert.ok(spent.axes <= region.axes && spent.mirrors <= region.mirrors);
  return {...plan, stock, margin, spent, score: margin};
}

function improveOrder(region, original, seed) {
  const tiles = new Map(region.groups.filter(group => group.tile.id === 'mirror')
    .map(group => [`${group.tile.first}:${group.tile.second}`, group.tile]));
  const order = original.order.map(tile => tile.id === 'mirror' ? tiles.get(`${tile.first}:${tile.second}`) :
    region.tiles[(tile.level * region.height + tile.y) * region.width + tile.x]);
  assert.ok(order.every(Boolean));
  let best = {...original, order};
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let pass = 0; pass < 4; pass++) {
    const trial = reorder(region, best, 10000, random, true, false);
    if (trial.margin <= best.margin || ['redGem', 'blueGem', 'greenGem', 'yellowKey', 'pickaxe', 'centerFly']
      .some(id => (trial.stock[id] || 0) < (original.stock[id] || 0))) continue;
    const spent = usage(region, trial);
    if (spent.axes <= original.spent.axes && spent.mirrors <= original.spent.mirrors) best = {...trial, spent};
  }
  return best;
}

async function run(profilePath, source, output, checkpoint, rounds = '240') {
  assert.ok(Number.isSafeInteger(+rounds) && +rounds > 0);
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const profile = read(profilePath), old = read(path.join(source, 'COMPLETE-100.json'));
  assert.equal(profile.name, 'Apeiria');
  assert.equal(old.revision, profile.revision);
  assert.equal(old.outcome.method, 'win');
  assert.notEqual(path.resolve(output), path.resolve(source));
  const prefix = old.prefix;
  const from = (index, file) => path.join(source, String(index), file);
  const to = (index, file) => path.join(output, String(index), file);
  fs.mkdirSync(output, {recursive: true});
  const manifest = {name: profile.name, revision: profile.revision, version: profile.version,
    strategy: 'pursuit', allocation: 'portfolio-polished', prefix, mode: '--fast', rounds: +rounds, baseline: old.state.hp};
  const meta = path.join(output, 'manifest.json');
  if (fs.existsSync(meta)) assert.deepEqual(read(meta), manifest);
  else save(meta, manifest);
  let length = 0;
  for (let index = 0; index < 100; index++) {
    fs.mkdirSync(to(index, ''), {recursive: true});
    if (index >= prefix) continue;
    const record = read(from(index, 'verified.json'));
    length += record.length;
    save(to(index, 'verified.json'), record);
  }
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    const page = await openCampaign(browser, profile, '--fast');
    const stages = [];
    const load = index => restore(page, index === prefix ? checkpoint : from(index - 1, 'checkpoint.save'),
      read(from(index - 1, 'verified.json')));
    for (let index = prefix; index < 100; index++) {
      const file = to(index, 'offers.json');
      if (!fs.existsSync(file)) {
        await load(index);
        const base = await regionFor(page);
        const {offers, plans} = portfolio(base, read(from(index, 'plan.json')), index, +rounds);
        save(to(index, 'plans.json'), plans);
        save(file, offers);
        console.log(index, offers.length, 'candidates', Math.max(...offers.map(item => item.gain)) - offers[0].gain);
      }
      stages.push(read(file));
    }
    await load(prefix);
    const {keys, axes, mirrors, health} = await regionFor(page);
    const selection = allocate({keys, axes, mirrors, hp: health}, stages);
    console.log('estimate', selection);
    const allocation = path.join(output, 'allocation.json');
    if (fs.existsSync(allocation)) assert.deepEqual(read(allocation), selection, 'Allocation changed; use a new directory');
    else save(allocation, selection);
    for (const [slot, id] of selection.picks.entries()) {
      const index = slot + prefix;
      const marker = to(index, 'candidate.json');
      if (fs.existsSync(marker) && fs.existsSync(to(index, 'checkpoint.save'))) {
        const record = read(marker);
        await restore(page, to(index, 'checkpoint.save'), record);
        length += record.length;
        continue;
      }
      const region = shortcuts(await regionFor(page), true);
      region.useFlight = true;
      const original = recost(region, read(to(index, 'plans.json'))[id]);
      const plan = improveOrder(region, original, 1729 + index);
      save(to(index, 'plan.json'), plan);
      const record = await execute(page, region, plan, to(index, ''), index * 10);
      length += record.length;
      const terminal = await page.evaluate(() => window.terminalReplay || null);
      if (index === 99) validateFinish(record, record.outcome, terminal, length);
      save(marker, record);
      if (index !== 99) fs.writeFileSync(to(index, 'checkpoint.save'),
        await page.evaluate(() => JSON.stringify(core.saveData())), {mode: 0o600});
      save(path.join(output, 'progress.json'), {regions: index + 1, state: record.state, outcome: record.outcome,
        terminal, length, updated: new Date().toISOString()});
      console.log('candidate', index, record.state.hp, plan.stock.yellowKey, plan.spent);
    }
    save(path.join(output, 'PLANNED.json'), {regions: 100, length});
  } finally {
    await browser.close();
  }
}

if (require.main === module) run(...process.argv.slice(2));
module.exports = {portfolio, recost, improveOrder};
