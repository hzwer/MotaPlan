'use strict';
const assert = require('node:assert/strict');
const {open, play, keyboard} = require('./native-branch');
const {tower} = require('../strategy/towers');

async function enableFastCombat(page) {
  await page.clock.install();
  await page.evaluate(() => {
    const schedule = window.setTimeout;
    window.setTimeout = (callback, ...args) => schedule(callback ?? (() => {}), ...args);
  });
}

async function start(browser, profile, fast = false, inputs) {
  const config = tower(profile.name);
  const page = await open(browser, profile);
  try {
    if (fast && config.liveCombat) await enableFastCombat(page);
    await page.evaluate(() => {
      for (const method of ['win', 'lose']) {
        core.events[method] = reason => {
          window.terminalReplay = {
            remaining: core.status.replay?.toReplay?.length ?? null,
            failed: !!core.status.replay?.failed,
            length: core.status.route.length
          };
          window.outcome = {method, reason: String(reason).slice(0, 120)};
          core.stopReplay?.();
          window.branchReady = true;
        };
      }
    });
    await (config.keyboard ? keyboard : play)(page, inputs ?? config.menu, config.hard);
    assert.equal(await page.evaluate(() => core.status.hard), config.hard, 'Unexpected difficulty');
    return page;
  } catch (error) {
    await page.close();
    throw error;
  }
}

async function useTool(page, config, action) {
  const {site, id} = action;
  if (!['centerFly', 'pickaxe', 'bomb'].includes(id)) throw Error(`Unsupported tool: ${id}`);
  if (site.path.length) await (config.keyboard ? keyboard : play)(page, site.path);
  const ready = await page.evaluate(({site, id}) => {
    const loc = core.status.hero.loc;
    if (loc.x !== site.x || loc.y !== site.y) throw Error('Stand not reached');
    if (id !== 'centerFly' && loc.direction !== site.dir) core.turnHero(site.dir);
    if (id !== 'centerFly' && loc.direction !== site.dir) return false;
    if (!core.canUseItem(id)) return false;
    return core.itemCount(id);
  }, {site, id});
  if (!ready) return false;
  if (id === 'centerFly' && !config.keyboard) await play(page, ['item:centerFly']);
  else await page.evaluate(id => { core.useItem(id); }, id);
  await page.waitForFunction(() => !core.status.event?.id && !core.status.lockControl, null, {timeout: 5000});
  const after = await page.evaluate(id => ({count: core.itemCount(id), loc: core.status.hero.loc}), id);
  if (id === 'centerFly') assert.deepEqual([after.loc.x, after.loc.y], [site.col, site.row]);
  else assert.equal(after.count, ready - 1, `Unexpected ${id} use`);
  return true;
}

function summary(view) {
  const {floorId, title, hp, atk, def, money, hard, x, y} = view;
  return {floorId, title, hp, atk, def, money, hard, x, y};
}

module.exports = {start, useTool, enableFastCombat, summary};
