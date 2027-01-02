'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {position} = require('./strategy/branches');
const {roster, tower} = require('./strategy/towers');
const {start, summary} = require('./runtime/session');
const {observe, interact, verify, objective, hybrid} = require('./transfer');
const {FloorMemory} = require('./strategy/floor-memory');
const {save} = require('../pipeline/artifacts');

async function runTower(browser, profile, mode, folder) {
  const {name, revision} = profile;
  const config = tower(name);
  const page = await start(browser, profile, config.liveCombat);
  const report = {name, revision, mode, steps: [], floors: [], stop: 'budget'};
  const seen = new Set();
  const attempts = new Map();
  const memory = new FloorMemory();
  let best, previous;
  const started = Date.now();
  try {
    for (;;) {
      const view = await page.evaluate(observe, true);
      const {floorId, hp} = view;
      const key = position(view);
      report.state = summary(view);
      if (!report.floors.some(floor => floor.floorId === floorId)) {
        report.floors.push({...report.state, at: report.steps.length});
        best = {key, ...report.state, route: await page.evaluate(() => Array.from(core.status.route))};
        save(path.join(folder, `${name}.progress.json`), report);
      }
      if (report.steps.length >= 120) break;
      if (seen.has(key)) { report.stop = 'cycle'; break; }
      seen.add(key);
      const decision = mode === 'hybrid' ? hybrid(view, config, previous, attempts, memory) : objective(view, config, mode);
      if (!decision.action) {
        report.stop = decision.stop;
        report.blocker = decision;
        break;
      }
      const {action, reason, milestones, loss} = decision;
      const {id, category, kind, path: moves, site} = action;
      report.pending = {floorId, hp, id, category, kind, path: moves, site, reason, milestones, loss, blocker: decision.blocker};
      await interact(page, action, config, config.liveCombat);
      if (action.key) attempts.set(action.key, (attempts.get(action.key) || 0) + 1);
      previous = action;
      report.steps.push(report.pending);
      delete report.pending;
      const outcome = await page.evaluate(() => window.outcome);
      if (outcome) { report.stop = outcome.method; break; }
    }
  } catch (error) {
    report.stop = 'execution';
    report.error = error.message.slice(0, 240);
  } finally {
    report.seconds = (Date.now() - started) / 1000;
    await page.close();
  }
  if (best && report.floors.length > 1) {
    try {
      const actions = report.steps.slice(0, report.floors.at(-1).at);
      await verify(browser, profile, {route: best.route, position: best.key, actions});
      report.verified = best;
    } catch (error) {
      report.verifyError = error.message.slice(0, 160);
    }
  }
  return report;
}

async function run(profiles, folder, mode, selected) {
  assert.ok(['advance', 'equip', 'conserve', 'sustain', 'hybrid'].includes(mode));
  const names = selected.length ? selected : roster();
  assert.ok(names.every(name => roster().includes(name)));
  fs.mkdirSync(folder, {recursive: true});
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    for (const name of names) {
      const profile = JSON.parse(fs.readFileSync(path.join(profiles, `${name}.json`)));
      assert.equal(name, profile.name);
      const file = path.join(folder, `${name}.json`);
      if (fs.existsSync(file)) {
        const prior = JSON.parse(fs.readFileSync(file));
        assert.equal(prior.mode, mode);
        assert.equal(prior.revision, profile.revision);
        continue;
      }
      try {
        const report = await runTower(browser, profile, mode, folder);
        save(file, report);
        console.log(name, mode, report.steps.length, report.floors.map(floor => floor.floorId),
          report.stop, report.verified?.title, report.error || report.verifyError || '');
      } catch (error) {
        console.error(name, error.message.slice(0, 300));
        process.exitCode = 1;
      }
    }
  } finally {
    await browser.close();
  }
  if (!process.exitCode) save(path.join(folder, 'COMPLETE.json'), {mode, selected: names});
}

if (require.main === module) run(...process.argv.slice(2, 5), process.argv.slice(5));
