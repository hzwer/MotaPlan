'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const {roster, tower, shopActions} = require('./strategy/towers');
const {play, keyboard} = require('./runtime/native-branch');
const {start, useTool, summary} = require('./runtime/session');
const {position} = require('./strategy/branches');
const {plan} = require('./strategy/macro');
const {context, ordered, describe} = require('../strategy/features');
const {evaluate} = require('../strategy/decide');
const {FloorMemory} = require('./strategy/floor-memory');
const tree = require('../model/policy.json');
const {save} = require('../pipeline/artifacts');

const limits = {actions: 120};

function observe(includeMap = false) {
  const {floorId, hero, checkBlock} = core.status;
  const floor = core.floors[floorId];
  const {x, y, direction} = hero.loc;
  const width = floor.width || floor.map[0].length, height = floor.height || floor.map.length;
  const items = Object.assign({}, ...Object.values(hero.items));
  const blocks = {}, damage = {}, enemies = {}, losses = {};
  function battle(id, col, row) {
    const key = `${col},${row}`;
    if (!(key in losses)) losses[key] = core.getDamage ? core.getDamage(id, col, row, floorId) : core.enemys.getDamage(id);
    return losses[key];
  }
  const access = core.generateMovableArray?.(floorId);
  const directions = [['up', 0, -1], ['left', -1, 0], ['right', 1, 0], ['down', 0, 1]];
  const queue = [{col: x, row: y}];
  const mask = Array(width * height).fill(0);
  const targets = [];
  const seen = new Set();
  mask[y * width + x] = 1;
  function tile(col, row) {
    const key = `${col},${row}`;
    if (!(key in blocks)) {
      const block = core.getBlock(col, row, floorId);
      const event = block?.event || block?.block?.event;
      blocks[key] = event ? {id: event.id, cls: event.cls === 'enemy48' ? 'enemys' : event.cls,
        trigger: event.trigger, canBreak: event.canBreak, solid: !!event.noPass} : null;
      damage[key] = checkBlock?.damage?.[key] || 0;
    }
    return blocks[key];
  }
  for (let index = 0; index < queue.length; index++) {
    const point = queue[index];
    for (const [dir, dx, dy] of directions) {
      const col = point.col + dx, row = point.row + dy;
      const key = `${col},${row}`, offset = row * width + col;
      if (col < 0 || row < 0 || col >= width || row >= height || mask[offset] || seen.has(key)) continue;
      const permitted = access?.[point.col]?.[point.row];
      if (Array.isArray(permitted) ? !permitted.includes(dir) : !core.canMoveHero(point.col, point.row, dir)) continue;
      const info = tile(col, row);
      const id = info?.id || '';
      seen.add(key);
      let category;
      if (info?.trigger === 'changeFloor' || floor.changeFloor?.[key] || /Portal$/.test(id)) category = 'stair';
      else if (info?.cls === 'items') category = /Potion/.test(id) ? 'potion' : 'collect';
      else if (info?.cls === 'enemys') category = 'fight';
      else if (info?.trigger === 'openDoor' || /Door$/.test(id)) category = 'door';
      else if (info?.trigger && info.trigger !== 'null') category = 'event';
      else if (info?.solid || core.noPass(col, row, floorId)) continue;
      else if (damage[key]) category = 'hazard';
      if (!category) {
        mask[offset] = 1;
        queue.push({col, row, parent: point, dir});
        continue;
      }
      if (damage[key] >= hero.hp) continue;
      if (category === 'door' && /^(yellow|red|blue|green)Door$/.test(id) && !items[id.replace(/Door$/, 'Key')]) continue;
      let loss = 0;
      if (category === 'fight') {
        const enemy = core.material.enemys[id];
        if (!enemy) continue;
        loss = battle(id, col, row);
        if (!Number.isFinite(loss) || loss + damage[key] >= hero.hp) continue;
        enemies[id] = {money: enemy.money, hp: enemy.hp, atk: enemy.atk, def: enemy.def};
      }
      const path = [dir];
      for (let prev = point; prev.parent; prev = prev.parent) path.push(prev.dir);
      targets.push({floor: floorId, x: col, y: row, id, category, kind: 'interact',
        frontier: {dir, fid: floorId, info}, loss, path: path.reverse()});
      for (let nearX = Math.max(0, col - 2); nearX <= Math.min(width - 1, col + 2); nearX++) {
        for (let nearY = Math.max(0, row - 2); nearY <= Math.min(height - 1, row + 2); nearY++) tile(nearX, nearY);
      }
    }
  }
  const {hp, atk, def, money, experience} = hero;
  const flags = {};
  for (const key of ['times1', 'realFly', 'magicImmune', 'f49_sealed']) flags[key] = core.getFlag(key, 0) || 0;
  const view = {floorId, title: floor.title || floorId, hard: core.status.hard, x, y, dir: direction,
    hp, atk, def, money, experience, items, flags, enemies, targets,
    blocks: includeMap ? {...blocks} : blocks, damage: includeMap ? {...damage} : damage, width, height, mask,
    level: core.floorIds.indexOf(floorId), map: {ratio: floor.ratio, upFloor: floor.upFloor, downFloor: floor.downFloor}};
  if (!includeMap) return view;
  view.cells = [];
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const key = `${col},${row}`, info = tile(col, row);
    const id = info?.id || '', change = floor.changeFloor?.[key];
    const exit = !!change || info?.trigger === 'changeFloor' || /^(up|down)Floor$/.test(id);
    const forward = exit && (change?.floorId === ':next' || id === 'upFloor' ||
      core.floorIds.indexOf(change?.floorId) > view.level);
    const enemy = info?.cls === 'enemys';
    const requires = /^(yellow|red|blue|green)Door$/.test(id) ? id.replace(/Door$/, 'Key') :
      info?.canBreak || id === 'yellowWall' ? 'pickaxe' : null;
    const wall = !!info?.solid && !requires && !exit && !enemy && info.cls !== 'items' && info.trigger !== 'action';
    const cost = enemy && core.material.enemys[id] ? battle(id, col, row) : 0;
    const loss = Math.max(0, damage[key]) + (Number.isFinite(cost) ? Math.max(0, cost) : 1e12);
    view.cells.push({id, exit, forward, requires, wall, solid: !!info?.solid, loss});
  }
  return view;
}

function available(view, action, attempts) {
  const x = action.site?.col ?? action.x, y = action.site?.row ?? action.y;
  action.key = `${view.floorId}:${x},${y}:${action.kind === 'shop' ? 'shop' : action.category}:${action.id}`;
  return (attempts.get(action.key) || 0) < (action.category === 'stair' ? 4 : 2);
}

function select(view, previous, attempts, name, memory) {
  const {floorId, width, height, mask, targets, level, map} = view;
  const policy = {engine: {FLOORS_BASE: {[floorId]: map}}, nav: {FLOOR_IDX: {[floorId]: level}}};
  const game = {...view, enemys: view.enemies,
    getBlockInfo: (col, row) => view.blocks[`${col},${row}`],
    getTileCheckDamage: (col, row) => view.damage[`${col},${row}`] || 0};
  const access = {bounds: {width, height}, reachable: {[floorId]: mask}, frontier: targets.map(action => action.frontier)};
  const frame = context(policy, game, 'hp', access, previous);
  const expanded = name ? targets.flatMap(action => shopActions(tower(name), action)) : targets;
  const options = ordered(policy, game, expanded).filter(action => available(view, action, attempts));
  const eligible = memory ? memory.options(view, previous, options) : options;
  const forward = eligible.filter(action => action.category !== 'stair' || action.id === 'upFloor');
  const candidates = forward.length ? forward : eligible;
  if (!candidates.length) return null;
  const tier = action => action.category === 'collect' ? 0 : action.category === 'potion' ? 1 :
    action.category === 'stair' && action.id === 'downFloor' ? 3 : 2;
  candidates.sort((first, second) => (attempts.get(first.key) || 0) - (attempts.get(second.key) || 0)
    || tier(first) - tier(second));
  for (const action of candidates) {
    game.getEnemyDamage = () => action.loss;
    const facts = describe(policy, game, access, frame, action);
    if (evaluate(tree, facts).accept) return {action, rule: 'tree'};
  }
  return {action: candidates[0], rule: 'fallback'};
}

function objective(view, config, mode, demands) {
  const blocked = new Set();
  let decision;
  for (let retry = 0; retry < 6; retry++) {
    decision = plan(view, view.cells, blocked, mode, demands);
    if (decision.stop !== 'obstructed') break;
    blocked.add(decision.index);
  }
  if (decision.action) {
    const options = shopActions(config, decision.action);
    if (options[0].kind !== 'shop') return decision;
    const choice = select({...view, targets: [decision.action]}, null, new Map(), config.name);
    decision.action = choice?.action ?? options[0];
  }
  return decision;
}

function hybrid(view, config, previous, attempts, memory) {
  const decision = objective(view, config, 'sustain');
  const local = select(view, previous, attempts, config.name, memory);
  if (decision.action && available(view, decision.action, attempts)) return decision;
  if (!local) return decision.action ? {stop: 'repeat-limit'} : decision;
  return {action: local.action, reason: local.rule, milestones: decision.milestones,
    blocker: decision.stop || 'repeat-limit'};
}

function shopChoice(action, menu) {
  if (action.offer) {
    const price = menu.text.match(/\$(\d+)卖给你/);
    if (!price || !Number(price[1]) || !menu.text.includes(action.offer.product) ||
        menu.labels.length !== 2 || menu.labels[0] !== '要！' || menu.labels[1] !== '离开') {
      throw Error('Unrecognized single offer');
    }
    const cost = Number(price[1]);
    return {currency: 'money', cost, gain: action.offer.gain, index: 0, exit: 1, buy: menu.money >= cost};
  }
  const currency = ['expShop', 'pinkShop'].includes(action.id) ? 'experience' : 'money';
  const exit = menu.labels.findIndex(text => /^离开/.test(text));
  const attribute = {hp: /生命|体力/, atk: /攻击/, def: /防御/,
    yellowKey: /购买\d+把黄钥匙/, blueKey: /购买\d+把蓝钥匙/, redKey: /购买\d+把红钥匙/}[action.category];
  if (!attribute) throw Error('Unrecognized shop attribute');
  const index = menu.labels.findIndex(text => attribute.test(text));
  if (exit < 0 || index < 0 || exit >= 9 || index >= 9) throw Error('Unrecognized shop choices');
  const label = menu.labels[index];
  const price = currency === 'money' && !action.category.endsWith('Key')
    ? menu.text.match(/(\d+)\s*个?金币/) : label.match(/[（(](?:Exp)?(\d+)[）)]/i);
  const gain = label.match(/(?:生命|攻击|防御)\s*\+?(\d+)/) || label.match(/增加(\d+)点/) || label.match(/购买(\d+)把/);
  if (!price || !gain || !Number(price[1]) || !Number(gain[1])) throw Error('Unrecognized shop price or gain');
  const cost = Number(price[1]);
  return {currency, cost, gain: Number(gain[1]), index, exit, buy: menu[currency] >= cost};
}

async function visitShop(page, action) {
  await page.waitForFunction(() => core.status.event?.data?.type === 'choices', null, {timeout: 10000});
  const field = action.category;
  const menu = await page.evaluate(field => {
    const {hero, event} = core.status;
    const value = field.endsWith('Key') ? core.itemCount(field) : hero[field];
    return {value, money: hero.money, experience: hero.experience, text: event.ui.text, labels: event.ui.choices.map(item => item.text)};
  }, field);
  const choice = shopChoice(action, menu);
  const {currency, cost, gain, index, exit, buy} = choice;
  if (action.offer) {
    await page.keyboard.press(String((buy ? index : exit) + 1));
  } else if (buy) {
    await page.keyboard.press(String(index + 1));
    await page.waitForFunction(({currency, balance}) => core.status.hero[currency] < balance &&
      core.status.event?.data?.type === 'choices', {currency, balance: menu[currency]}, {timeout: 10000});
  }
  if (!action.offer) await page.keyboard.press(String(exit + 1));
  await page.waitForFunction(() => !core.status.lockControl && !core.status.event?.id && !core.isMoving(),
    null, {timeout: 10000});
  const after = await page.evaluate(({currency, field}) => ({
    balance: core.status.hero[currency], value: field.endsWith('Key') ? core.itemCount(field) : core.status.hero[field]
  }), {currency, field});
  if (menu[currency] - after.balance !== (buy ? cost : 0) || after.value - menu.value !== (buy ? gain : 0)) {
    throw Error(`Shop outcome differs from displayed terms: ${field}`);
  }
  return {...choice, ...after, before: menu.value};
}

function combatPhase(state) {
  if (state.outcome) return 'terminal';
  if (!state.started || state.moving || state.event) return 'waiting';
  if (state.locked) return state.battlePanel ? 'confirm' : 'waiting';
  return state.sameEnemy ? 'unchanged' : 'finished';
}

function canRetry(state, before) {
  return !state.started && !state.outcome && !state.locked && !state.battlePanel && !state.moving && !state.event &&
    state.sameEnemy && state.inputs === before.count && state.hp === before.hp && state.x === before.x && state.y === before.y;
}

async function finishCombat(page, action, before, fast, key) {
  const {count} = before;
  let previous, changedAt = Date.now(), confirmations = 0, retried = false;
  for (;;) {
    if (fast) await page.clock.runFor(300);
    const state = await page.evaluate(({x, y, id, floor, count}) => {
      const {hero, event, lockControl, route, floorId} = core.status;
      return {started: route.length > count, inputs: route.length, hp: hero.hp, x: hero.loc.x, y: hero.loc.y,
        moving: core.isMoving(), event: event?.data?.type || event?.id,
        locked: lockControl, battlePanel: !!core.dymCanvas?.__battle__,
        sameEnemy: floor === floorId && core.getBlockId(x, y) === id, outcome: !!window.outcome};
    }, {x: action.x, y: action.y, id: action.id, floor: action.floor, count});
    const signature = JSON.stringify(state);
    if (signature !== previous) {
      previous = signature;
      changedAt = Date.now();
    }
    const phase = combatPhase(state);
    if (phase === 'finished' || phase === 'terminal') return {confirmations, retried, inputs: state.inputs - count};
    const idle = Date.now() - changedAt;
    if (idle >= 500 && canRetry(state, before)) {
      if (retried) throw Error('Combat input not accepted after retry');
      await page.keyboard.press(key);
      retried = true;
      changedAt = Date.now();
      continue;
    }
    if (phase === 'confirm' && confirmations < 3 && idle >= (fast ? 50 : 500)) {
      await page.keyboard.press('Enter');
      confirmations++;
      changedAt = Date.now();
    }
    if (idle > 30000) throw Error(`Combat stalled: ${signature}`);
    if (!fast) await page.waitForTimeout(100);
  }
}

async function interact(page, action, config, fast) {
  if (action.site) {
    if (!await useTool(page, config, action)) {
      throw Object.assign(Error(`Tool rejected: ${action.id}`), {code: 'TOOL_UNAVAILABLE'});
    }
    return;
  }
  if (config.keyboard) {
    await keyboard(page, action.path);
    await page.waitForFunction(() => window.outcome || (!core.status.lockControl &&
      !core.status.event?.id && core.status.heroStop && !core.status.heroMoving), null, {timeout: 15000});
    return;
  }
  if (config.confirmations.includes(`${action.floor}:${action.id}`)) {
    return play(page, [...action.path, 'choices:0']);
  }
  const liveCombat = config.liveCombat && action.category === 'fight';
  if (!liveCombat && action.kind !== 'shop') return play(page, action.path);
  if (action.path.length > 1) await play(page, action.path.slice(0, -1));
  const dir = action.path.at(-1);
  const before = await page.evaluate(() => ({count: core.status.route.length, hp: core.status.hero.hp,
    x: core.status.hero.loc.x, y: core.status.hero.loc.y}));
  const key = 'Arrow' + dir[0].toUpperCase() + dir.slice(1);
  await page.keyboard.press(key);
  if (action.kind === 'shop') return visitShop(page, action);
  return finishCombat(page, action, before, fast, key);
}

async function verify(browser, profile, candidate) {
  const config = tower(profile.name);
  const page = await start(browser, profile, false, config.keyboard ? config.menu : candidate.route);
  try {
    if (config.keyboard) {
      for (const action of candidate.actions) await interact(page, action, config, false);
    }
    assert.equal(position(await page.evaluate(observe)), candidate.position, 'New game differs');
    assert.deepEqual(await page.evaluate(() => Array.from(core.status.route)), candidate.route);
    return {...candidate, checkedAt: new Date().toISOString()};
  } finally {
    await page.close();
  }
}

async function rollout(browser, profile, folder, options) {
  const {name} = profile;
  const plan = tower(name);
  const menu = plan.menu;
  const fast = !!(options.fast && plan.liveCombat);
  const timing = {observe: 0, select: 0, execute: 0};
  const memory = options.memory ? new FloorMemory() : null;
  const report = {name, version: profile.version, revision: profile.revision, limits, menu, options, fast, timing,
    floors: [], steps: [], tree: 0, fallback: 0, stop: 'loading'};
  const page = await start(browser, profile, fast);
  let started;
  try {
    const attempts = new Map();
    let previous;
    started = Date.now();
    while (true) {
      report.stop = 'observation';
      const before = performance.now();
      const view = await page.evaluate(observe);
      timing.observe += performance.now() - before;
      const {floorId, title, hp, atk, def, money} = view;
      report.state = summary(view);
      if (report.floors.at(-1)?.floorId !== floorId) report.floors.push({floorId, title, at: report.steps.length});
      if (hp <= 0) { report.stop = 'dead'; break; }
      if (report.steps.length >= limits.actions) { report.stop = 'action-limit'; break; }
      const choosing = performance.now();
      const decision = select(view, previous, attempts, name, memory);
      timing.select += performance.now() - choosing;
      if (!decision) {
        report.stop = !view.targets.length ? 'no-candidate' :
          memory && view.targets.some(action => action.category === 'stair' && (attempts.get(action.key) || 0) < 4)
            ? 'no-new-frontier' : 'repeat-limit';
        break;
      }
      const {action, rule} = decision;
      report.pending = {floorId, hp, atk, def, money, id: action.id, category: action.category,
        x: action.x, y: action.y, path: action.path, rule};
      report.stop = 'execution';
      const executing = performance.now();
      try {
        report.pending.effect = await interact(page, action, plan, fast);
      } finally {
        timing.execute += performance.now() - executing;
      }
      report.steps.push(report.pending);
      delete report.pending;
      report[rule]++;
      previous = action;
      const outcome = await page.evaluate(() => window.outcome);
      if (outcome) { report.stop = outcome.method; report.outcome = outcome; break; }
      attempts.set(action.key, (attempts.get(action.key) || 0) + 1);
      if (report.steps.length % 10 === 0) {
        save(path.join(folder, `${name}.progress.json`), report);
        console.log(name, report.steps.length, title, hp);
      }
    }
  } catch (error) {
    report.error = error.message.slice(0, 400);
    if (report.error.includes('Input boundary not reached')) report.stop = 'pending-event';
  } finally {
    for (const field of Object.keys(timing)) timing[field] = Math.round(timing[field]);
    report.lastObserved = await page.evaluate(() => {
      const {hero, floorId, event, route} = core.status;
      return {floorId, title: core.floors[floorId]?.title, hp: hero?.hp, event: event?.data?.type || event?.id,
        inputs: route?.length, random: route?.filter(item => item.startsWith('random:')).length};
    }).catch(() => null);
    report.seconds = started ? (Date.now() - started) / 1000 : 0;
    await page.close();
  }
  return report;
}

function transferProtocol(options) {
  const hash = createHash('sha256').update(JSON.stringify(options));
  for (const file of [__filename, './runtime/native-branch', './runtime/session', './strategy/towers', './strategy/floor-memory',
    './strategy/macro', './strategy/branches', '../strategy/features', '../strategy/decide', '../model/policy.json']) {
    hash.update(fs.readFileSync(require.resolve(file)));
  }
  return hash.digest('hex');
}

async function run(profiles, folder, selected) {
  if (!profiles || !folder) throw Error('Expected <profiles> <output-folder> [names...]');
  const options = {fast: !selected.includes('--real-time'), memory: !selected.includes('--local-only')};
  selected = selected.filter(name => !['--real-time', '--local-only'].includes(name));
  const names = roster();
  if (selected.some(name => !names.includes(name))) throw Error('Unknown tower');
  fs.mkdirSync(folder, {recursive: true});
  const protocol = transferProtocol(options);
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    for (const name of selected.length ? selected : names) {
      const profile = JSON.parse(fs.readFileSync(path.join(profiles, `${name}.json`)));
      if (profile.name !== name) throw Error('Profile mismatch');
      const file = path.join(folder, `${name}.json`);
      if (fs.existsSync(file)) {
        const old = JSON.parse(fs.readFileSync(file));
        if (old.protocol !== protocol || old.revision !== profile.revision) throw Error('Use a new output folder');
        continue;
      }
      try {
        const report = await rollout(browser, profile, folder, options);
        save(file, {...report, protocol});
        console.log(name, report.stop, report.steps.length, report.state?.title, report.error || '');
      } catch (error) {
        console.error(name, error.message.slice(0, 300));
        process.exitCode = 1;
      }
    }
  } finally {
    await browser.close();
  }
  if (!selected.length && !process.exitCode) fs.writeFileSync(path.join(folder, 'COMPLETE'), `${protocol}\n`);
}

if (require.main === module) run(process.argv[2], process.argv[3], process.argv.slice(4));
module.exports = {observe, select, combatPhase, canRetry, shopChoice, interact, verify, objective, hybrid, transferProtocol};
