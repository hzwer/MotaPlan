'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {roster, tower} = require('../strategy/towers');
const protocol = createHash('sha256').update(fs.readFileSync(__filename))
  .update(fs.readFileSync(require.resolve('../strategy/towers'))).digest('hex');
const cases = Object.fromEntries(roster().map(name => [name, tower(name).fixture]));

async function open(browser, profile) {
  const config = tower(profile.name);
  const base = `https://h5mota.com/games/${profile.name}/`;
  const page = await browser.newPage({serviceWorkers: 'block'});
  const errors = new Set();
  page.on('pageerror', error => {
    if (errors.size < 3 && !error.message.startsWith('play() failed')) errors.add(error.message.slice(0, 120));
  });
  try {
    await page.route('**/*', route => {
      const request = route.request();
      const url = request.url().split('?')[0];
      if (request.method() !== 'GET' || !url.startsWith(base)) return route.abort();
      if (/\/sounds\/sounds(-\d+)?\.h5data$/.test(url)) {
        const emptyZip = Buffer.alloc(22);
        emptyZip.writeUInt32LE(0x06054b50);
        return route.fulfill({body: emptyZip, contentType: 'application/zip'});
      }
      if (url === base || /\.(js|css|png|gif|jpg|webp|animate)$/.test(url) ||
          /\/(animates|materials|images|tilesets|autotiles)(-\d+)?\.h5data$/.test(url)) return route.continue();
      return route.abort();
    });
    await page.goto(base, {waitUntil: 'domcontentloaded', timeout: 20000});
    await page.waitForFunction(() => window.core?.firstData && core.initStatus?.maps?.[core.firstData.floorId],
      null, {timeout: 30000});
    const identity = await page.evaluate(() => [core.firstData.version, main.version, main.__VERSION__ ?? null]);
    assert.deepEqual(identity, [profile.version, profile.revision, profile.engine], 'Release changed');
    await page.evaluate(keyboard => {
      function finish() {
        core.stopReplay();
        window.branchReady = true;
      }
      if (typeof core.control._replay_finished === 'function') {
        core.control._replay_finished = finish;
        return;
      }
      if (!keyboard) throw Error('No replay boundary');
    }, !!config.keyboard);
    return page;
  } catch (error) {
    const stage = await page.evaluate(() => document.body?.innerText.slice(0, 80)).catch(() => '');
    await page.close();
    throw Error([error.message, stage, ...errors].join(' '), {cause: error});
  }
}

async function boundary(page) {
  try {
    await page.waitForFunction(() => core.status.replay?.failed ||
      (window.branchReady && (window.outcome || (!core.status.event?.id && !core.isMoving?.()))),
    null, {timeout: 15000});
  } catch (error) {
    const details = await page.evaluate(() => [core.status.floorId, core.status.event?.id,
      core.status.event?.data?.type, core.status.replay?.toReplay?.length, core.status.route?.length,
      core.status.replay?.pausing, core.status.replay?.failed, core.isMoving?.(), window.branchReady,
      core.status.event?.ui?.text?.slice(0, 60), core.status.event?.ui?.choices?.map(choice => choice.text)]);
    throw Error(`Input boundary not reached: ${JSON.stringify(details)}`, {cause: error});
  }
  assert.ok(!await page.evaluate(() => core.status.replay?.failed), 'Replay rejected');
  const terminal = await page.evaluate(() => window.outcome ? window.terminalReplay : null);
  if (terminal) assert.ok(!terminal.failed && terminal.remaining === 0, 'Terminal replay failed or has trailing inputs');
}

async function play(page, tokens, hard) {
  await page.evaluate(({tokens, hard}) => {
    window.branchReady = false;
    if (hard !== undefined) core.events.startGame(hard, 1729, tokens);
    else core.startReplay(tokens);
    core.status.replay.speed = 24;
    if (core.status.replay.pausing) {
      core.status.replay.pausing = false;
      core.replay();
    }
  }, {tokens, hard});
  await boundary(page);
}

async function restore(page) {
  await page.evaluate(() => {
    window.branchReady = false;
    core.loadData(JSON.parse(window.branchCheckpoint), () => { window.branchReady = true; });
  });
  await boundary(page);
}

function restoreAbsentTimers(profile, saved = JSON.parse(window.branchCheckpoint).hero.flags,
  current = core.status.hero.flags) {
  if (profile.name !== 'OneStepToHell' || profile.version !== 'Ver 2.9' ||
      profile.engine !== '2.9' || profile.revision !== 200 || !saved || !current) return [];
  const restored = [];
  for (const key of ['lastTime', 'lastWeatherTime']) {
    if (!Object.hasOwn(saved, key) && Object.hasOwn(current, key) && current[key] === 0) {
      delete current[key];
      restored.push(key);
    }
  }
  return restored;
}

async function keyboard(page, tokens, hard) {
  if (hard !== undefined) {
    await page.getByText('开始游戏', {exact: true}).first().waitFor({timeout: 15000});
    await page.clock.setFixedTime(new Date('2027-01-01T00:00:00Z'));
    await page.evaluate(hard => core.events.startGame(hard), hard);
    await page.waitForFunction(() => core.status.event?.data?.type === 'text', null, {timeout: 10000});
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !core.status.event?.id && core.status.heroStop);
  }
  for (const token of tokens) {
    const length = await page.evaluate(() => core.status.route.length);
    const key = {up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight'}[token];
    assert.ok(key, `Unsupported keyboard action: ${token}`);
    await page.keyboard.press(key);
    await page.waitForFunction(length => core.status.route.length > length && !core.status.event?.id &&
      core.status.heroStop && !core.status.heroMoving, length, {timeout: 5000});
  }
}

async function snapshot(page, tokens, save = false) {
  const result = await page.evaluate(async save => {
    const data = JSON.parse(JSON.stringify(core.saveData()));
    if (save) window.branchCheckpoint = JSON.stringify(data);
    delete data.time;
    delete data.guid;
    if (main.__VERSION__ === '2.6') delete data.hashCode;
    for (const key of ['start', 'currTime', 'totalTime']) {
      if (data.hero.statistics) delete data.hero.statistics[key];
    }
    const encode = value => JSON.stringify(value, (_, part) => {
      if (!part || typeof part !== 'object' || Array.isArray(part)) return part;
      return Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]]));
    });
    const fields = {};
    const {loc, flags, items, ...hero} = data.hero;
    delete data.hero;
    const parts = {...data, hero, 'hero.loc': loc, 'hero.flags': flags, 'hero.items': items};
    for (const [key, value] of Object.entries(parts)) {
      if (value === undefined) continue;
      const bytes = new TextEncoder().encode(encode(value));
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      fields[key] = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    }
    return {fields, route: core.decodeRoute(data.route)};
  }, save);
  assert.deepEqual(result.route, tokens);
  return result.fields;
}

function differences(first, second) {
  return [...new Set([...Object.keys(first), ...Object.keys(second)])].filter(key => first[key] !== second[key]);
}

async function check(browser, profile, plan) {
  const {prefix, hard = ''} = plan;
  const execute = plan.keyboard ? keyboard : play;
  let {left, right} = plan;
  let page = await open(browser, profile);
  const traces = [];
  const repairs = [];
  let drift = [];
  try {
    await execute(page, prefix, hard);
    assert.equal(await page.evaluate(() => core.status.hard), hard, 'Wrong difficulty');
    if (!left || !right) {
      const exits = await page.evaluate(() => {
        const {x, y} = core.status.hero.loc;
        const offsets = {up: {x: 0, y: -1}, left: {x: -1, y: 0}, right: {x: 1, y: 0}, down: {x: 0, y: 1}};
        return Object.keys(offsets).filter(dir => {
          const offset = offsets[dir];
          return core.canMoveHero(x, y, dir) && !core.noPass(x + offset.x, y + offset.y);
        });
      });
      if (exits.length < 2) throw Error(`Need two exits, found: ${exits.join(',')}`);
      left = [exits[0]];
      right = [exits[1]];
    }
    const root = await snapshot(page, prefix, true);
    for (const branch of [left, right, left]) {
      if (traces.length) {
        if (!drift.length) {
          await restore(page);
          drift = differences(root, await snapshot(page, prefix));
          if (profile.name === 'OneStepToHell' && drift.length === 1 && drift[0] === 'hero.flags') {
            const restored = await page.evaluate(restoreAbsentTimers, profile);
            if (restored.length) {
              repairs.push(restored);
              drift = differences(root, await snapshot(page, prefix));
            }
          }
        }
        if (drift.length) {
          await page.close();
          page = await open(browser, profile);
          await execute(page, prefix, hard);
          assert.deepEqual(differences(root, await snapshot(page, prefix)), [], 'Fresh prefix differs');
        }
      }
      const trace = [];
      const inputs = [...prefix];
      for (const token of branch) {
        await execute(page, [token]);
        inputs.push(token);
        trace.push(await snapshot(page, inputs));
      }
      traces.push(trace);
    }
  } finally {
    await page.close();
  }
  const changed = differences(traces[0].at(-1), traces[1].at(-1));
  assert.ok(changed.some(key => ['hero.loc', 'hero.items', 'maps', 'floorId'].includes(key)), 'Branches not distinct');
  assert.deepEqual(traces[0], traces[2], 'Branch A changed after B');
  for (const [index, branch] of [left, right].entries()) {
    const fresh = await open(browser, profile);
    try {
      const inputs = [...prefix, ...branch];
      await execute(fresh, inputs, hard);
      assert.deepEqual(differences(traces[index].at(-1), await snapshot(fresh, inputs)), [], 'Fresh replay differs');
    } finally {
      await fresh.close();
    }
  }
  return {protocol, name: profile.name, version: profile.version, revision: profile.revision, engine: profile.engine,
    mode: drift.length ? 'prefix-only' : 'restore', drift, repairs, plan, left, right, changed,
    fields: Object.keys(traces[0][0]), actions: left.length + right.length + left.length};
}

function validate(report, profile, plan) {
  for (const field of ['name', 'version', 'revision', 'engine']) assert.equal(report[field], profile[field], field);
  assert.equal(report.protocol, protocol, 'Branch protocol changed; use a new output directory');
  assert.deepEqual(report.plan, plan);
  assert.equal(report.mode, report.drift.length ? 'prefix-only' : 'restore');
  assert.ok(report.left.length && report.right.length);
  assert.ok(report.fields.includes('maps') && report.fields.includes('hero.loc'));
}

async function run(profiles, output, selected) {
  if (!profiles || !output) throw Error('Expected <profile-directory> <output-directory> [names...]');
  const names = selected.length ? selected : roster();
  for (const name of names) assert.ok(roster().includes(name) && cases[name], `No branch case: ${name}`);
  fs.mkdirSync(output, {recursive: true});
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    for (const name of names) {
      const profile = JSON.parse(fs.readFileSync(path.join(profiles, `${name}.json`), 'utf8'));
      assert.equal(profile.name, name);
      const file = path.join(output, `${name}.result.json`);
      if (fs.existsSync(file)) {
        validate(JSON.parse(fs.readFileSync(file, 'utf8')), profile, cases[name]);
        continue;
      }
      try {
        const report = await check(browser, profile, cases[name]);
        validate(report, profile, cases[name]);
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(report, null, 2) + '\n');
        fs.renameSync(`${file}.tmp`, file);
        console.log(name, report.mode, 'repairs:', report.repairs, 'restore differences:', report.drift, 'branch differences:', report.changed);
      } catch (error) {
        console.error('FAIL', name, error.message.slice(0, 600));
        process.exitCode = 1;
      }
    }
  } finally {
    await browser.close();
  }
  if (!process.exitCode && !selected.length) fs.writeFileSync(path.join(output, 'COMPLETE'), `${protocol}\n`);
}

if (require.main === module) run(process.argv[2], process.argv[3], process.argv.slice(4));
module.exports = {cases, differences, validate, check, restoreAbsentTimers, open, play, keyboard};
