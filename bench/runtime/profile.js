'use strict';
const fs = require('node:fs');
const path = require('node:path');

const {roster} = require('../strategy/towers');

function summarize({main, core} = window) {
  const ids = core.floorIds;
  const floors = ids.map(id => core.floors[id]).filter(Boolean);
  const dimensions = new Set();
  const features = {};
  for (const floor of floors) {
    const width = floor.width ?? floor.map?.[0]?.length;
    const height = floor.height ?? floor.map?.length;
    dimensions.add(width && height ? `${width}x${height}` : 'unknown');
    for (const key of ['events', 'autoEvent', 'afterBattle', 'afterGetItem', 'afterOpenDoor',
      'firstArrive', 'eachArrive', 'cannotMove', 'cannotMoveIn']) {
      if (Object.keys(floor[key] ?? {}).length) features[key] = (features[key] || 0) + 1;
    }
  }
  const methods = ['events.startGame', 'events.win', 'events.lose', 'saveData', 'loadData',
    'replay', 'decodeRoute', 'moveHero', 'getDamageInfo', 'useItem'];
  const missing = methods.filter(key => typeof key.split('.').reduce((obj, field) => obj?.[field], core) !== 'function');
  return {
    engine: main.__VERSION__ ?? null, revision: main.version ?? null,
    version: core.firstData?.version ?? null, declared: ids.length, loaded: floors.length,
    dimensions: [...dimensions].sort(), features, missing
  };
}

async function profile(browser, name) {
  const page = await browser.newPage({serviceWorkers: 'block'});
  const base = `https://h5mota.com/games/${name}/`;
  try {
    await page.route('**/*', route => {
      const request = route.request();
      if (request.method() === 'GET' && request.url().startsWith(base) &&
          ['document', 'script'].includes(request.resourceType())) return route.continue();
      return route.abort();
    });
    await page.goto(base, {waitUntil: 'domcontentloaded', timeout: 20000});
    await page.waitForFunction(() => window.core?.floorIds?.length && window.core?.floors &&
      window.core.floorIds.every(id => window.core.floors[id]) && window.core.events,
    null, {timeout: 15000, polling: 250});
    return await page.evaluate(summarize);
  } finally {
    await page.close();
  }
}

async function run(directory, selected) {
  if (!directory) throw Error('Usage: node bench/runtime/profile.js <fresh-output-directory> [names...]');
  const names = roster();
  if (selected.some(name => !names.includes(name))) throw Error('Unknown tower');
  fs.mkdirSync(directory, {recursive: true});
  const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
  try {
    for (const name of selected.length ? selected : names) {
      const filename = path.join(directory, `${name}.json`);
      if (fs.existsSync(filename)) continue;
      try {
        const result = await profile(browser, name);
        const record = {name, observed: new Date().toISOString(), ...result};
        fs.writeFileSync(`${filename}.tmp`, JSON.stringify(record, null, 2) + '\n');
        fs.renameSync(`${filename}.tmp`, filename);
        console.log(name, result.engine, result.loaded, result.dimensions.length, result.missing.join(','));
      } catch (error) {
        console.error(name, error.message.split('\n')[0]);
        process.exitCode = 1;
      }
    }
  } finally {
    await browser.close();
  }
  if (names.every(name => fs.existsSync(path.join(directory, `${name}.json`)))) {
    fs.writeFileSync(path.join(directory, 'COMPLETE'), `${new Date().toISOString()}\n`);
  }
}

if (require.main === module) run(process.argv[2], process.argv.slice(3));
module.exports = {roster, summarize};
