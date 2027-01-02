'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {save} = require('../pipeline/artifacts');
const {roster, tower} = require('./strategy/towers');
const {play, restoreAbsentTimers} = require('./runtime/native-branch');
const {start, summary} = require('./runtime/session');
const {observe, select, interact, objective, verify} = require('./transfer');
const {placements} = require('./unlock');
const {position, progress, choices, frontierCut} = require('./strategy/branches');
const {DemandBook, reserveSteps} = require('./strategy/demand');

function read(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : null;
}

async function capture(page) {
  return page.evaluate(async () => {
    const data = JSON.parse(JSON.stringify(core.saveData()));
    const checkpoint = JSON.stringify(data);
    delete data.time;
    delete data.guid;
    if (main.__VERSION__ === '2.6') delete data.hashCode;
    for (const key of ['start', 'currTime', 'totalTime']) {
      if (data.hero.statistics) delete data.hero.statistics[key];
    }
    const digest = async object => {
      const canonical = JSON.stringify(object, (_, value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
      });
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
      return Array.from(new Uint8Array(bytes)).join('.');
    };
    const signature = await digest(data);
    delete data.route;
    delete data.hero.statistics;
    delete data.hero.steps;
    return {checkpoint, signature, world: await digest(data)};
  });
}

async function restore(page, profile, node) {
  await page.evaluate(checkpoint => {
    window.branchCheckpoint = checkpoint;
    window.outcome = null;
    window.branchReady = false;
    core.loadData(JSON.parse(checkpoint), () => { window.branchReady = true; });
  }, node.checkpoint);
  await page.waitForFunction(() => window.branchReady && !core.status.lockControl &&
    !core.status.event?.id && !core.status.heroMoving, null, {timeout: 8000});
  if (profile.name === 'OneStepToHell') await page.evaluate(restoreAbsentTimers, profile);
  assert.equal((await capture(page)).signature, node.signature, 'Restore mismatch');
}

function candidates(view, previous, plan, style, random) {
  const preferred = select(view, previous, new Map(), plan.name)?.action;
  const sites = view.items.pickaxe > 0 ? placements(view) : [];
  const options = choices(view, preferred, style, sites, random, plan);
  if (view.items.bomb > 0) {
    const bombs = placements(view, 'bomb').map(site => {
      const loss = view.cells?.[site.row * view.width + site.col]?.loss ?? 0;
      return {action: {kind: 'tool', category: 'tool', id: 'bomb', site, path: site.path},
        score: 7 + 5 * Math.min(1, loss / Math.max(1, view.hp)) + random()};
    });
    options.push(...bombs.sort((left, right) => right.score - left.score).slice(0, 2));
  }
  if (plan.keyboard) return options.filter(entry => entry.action.kind !== 'shop');
  return options;
}

function macroSeed(folder, profile) {
  if (!folder) return null;
  const report = read(path.join(folder, `${profile.name}.json`));
  if (!report?.verified || report.name !== profile.name || report.revision !== profile.revision) return null;
  const last = report.floors.at(-1);
  if (last.floorId !== report.verified.floorId || last.at > report.steps.length) return null;
  return {name: profile.name, route: report.verified.route, position: report.verified.key, revision: profile.revision,
    floors: report.floors.map(entry => entry.floorId), actions: report.steps.slice(0, last.at), mode: report.mode};
}

function prioritize(options, decision) {
  if (!decision.action) return options;
  const next = decision.action;
  const others = options.filter(({action}) => action !== next && !(action.id === next.id && next.site && action.site &&
    next.site.x === action.site.x && next.site.y === action.site.y && next.site.dir === action.site.dir));
  return [{action: next, score: 12, intent: decision}, ...others];
}

async function replayFrontier(page, prior, menu, cut, demands) {
  const stair = prior.actions[cut.depth - 1];
  const before = cut.offset - (stair.path?.length || 0);
  const split = before > menu.length && before < cut.offset &&
    stair.path.every((direction, index) => prior.route[before + index] === direction);
  await page.evaluate(() => {
    const replay = core.replay;
    const visited = new Set([core.status.floorId]);
    core.replay = function (...args) {
      visited.add(core.status.floorId);
      return replay.apply(this, args);
    };
    window.finishTrace = () => {
      core.replay = replay;
      delete window.finishTrace;
      visited.add(core.status.floorId);
      return [...visited];
    };
  });
  let floors, approach, exit;
  try {
    if (split) {
      await play(page, prior.route.slice(menu.length, before));
      const view = await page.evaluate(observe, true);
      exit = view.targets.find(target => target.category === 'stair' && target.id === stair.id &&
        target.path.length === stair.path.length && target.path.every((direction, index) => direction === stair.path[index]));
      if (exit && view.floorId === prior.floors.at(-2)) {
        approach = {...await capture(page), view, floors: prior.floors.slice(0, -1), actions: prior.actions.slice(0, cut.depth - 1)};
      }
    }
    await play(page, prior.route.slice(split ? before : menu.length, cut.offset));
  } finally {
    floors = await page.evaluate(() => window.finishTrace());
  }
  assert.deepEqual(floors, prior.floors, 'Incomplete frontier history');
  assert.deepEqual(await page.evaluate(() => Array.from(core.status.route)), prior.route.slice(0, cut.offset));
  const view = await page.evaluate(observe, true);
  assert.equal(view.floorId, floors.at(-1));
  const node = {...await capture(page), view, floors, actions: prior.actions.slice(0, cut.depth)};
  await play(page, prior.route.slice(cut.offset));
  assert.equal(position(await page.evaluate(observe, true)), prior.position);
  assert.deepEqual(await page.evaluate(() => Array.from(core.status.route)), prior.route);
  if (approach) node.arrival = demands.crossing(approach, exit, view);
  return node;
}

async function explore(browser, profile, folder, round, deadline, batch = null) {
  const {name} = profile;
  const plan = tower(name);
  const fast = !!plan.liveCombat;
  const file = key => path.join(folder, `${key}.json`);
  const status = {name, round, version: profile.version, revision: profile.revision,
    expanded: 0, trials: 0, accepted: 0, errors: 0, deaths: 0, tools: 0, rejectedTools: 0, restores: 0};
  const macro = !!batch || !!process.env.MOTA_MILESTONES;
  const saved = macro && read(file('demands'));
  const demands = new DemandBook(saved?.revision === profile.revision && saved.name === name ? saved.entries : []);
  const style = (round + (batch?.offset ?? 0)) % 4;
  if (macro) {
    status.mode = ['sustain', 'equip', 'advance', 'conserve'][style];
    status.planned = 0;
  }
  const page = await start(browser, profile, fast);
  const queue = [];
  const seen = new Set();
  let seed = 1729 + round;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  let best;
  let lastUpdate = 0;
  const update = () => {
    status.updated = new Date().toISOString();
    status.queued = queue.length;
    if (macro) {
      status.demands = demands.entries.size;
      save(file('demands'), {name, revision: profile.revision, entries: [...demands.entries]});
    }
    if (best) {
      status.best = {state: best.state, floors: best.floors, depth: best.actions.length};
      save(file('candidate'), best);
    }
    save(file('progress'), status);
    lastUpdate = Date.now();
  };
  try {
    const menu = plan.menu;
    const initial = await page.evaluate(observe, macro);
    const root = {...await capture(page), view: initial, floors: [initial.floorId], actions: [], priority: 0};
    queue.push(root);
    seen.add(root.world);
    update();
    const previous = read(file('verified')) || batch?.previous;
    const seedRoute = macro && macroSeed(batch?.milestones || process.env.MOTA_MILESTONES, profile);
    const prior = seedRoute && seedRoute.floors.length > (previous?.floors.length || 0) ? seedRoute : previous;
    if ((batch || prior === seedRoute || round % 2 === 1) && prior && (batch || !plan.keyboard) &&
        prior.name === name && prior.revision === profile.revision) {
      try {
        assert.deepEqual(prior.route.slice(0, menu.length), menu);
        const cut = batch && !plan.keyboard && round % 2 === 0 && frontierCut(prior, menu.length);
        let frontier;
        if (plan.keyboard) {
          for (const action of prior.actions) await interact(page, action, plan, false);
        } else if (cut) {
          try {
            frontier = await replayFrontier(page, prior, menu, cut, demands);
          } catch (error) {
            status.frontierError = error.message.slice(0, 160);
            await restore(page, profile, root);
            await play(page, prior.route.slice(menu.length));
          }
        } else await play(page, prior.route.slice(menu.length));
        const view = await page.evaluate(observe, macro);
        assert.equal(position(view), prior.position);
        const score = progress(view, prior.floors, initial, prior.actions.length);
        const endpoint = {...await capture(page), view, floors: prior.floors, actions: prior.actions, priority: score};
        queue.push(endpoint);
        seen.add(endpoint.world);
        if (frontier && !seen.has(frontier.world)) {
          queue.push({...frontier, priority: score + 1, reserveSteps: 6});
          seen.add(frontier.world);
          status.frontier = {depth: cut.depth, state: summary(frontier.view)};
        }
        if (batch) {
          assert.deepEqual(await page.evaluate(() => Array.from(core.status.route)), prior.route);
          status.baseline = {maps: prior.floors.length, depth: prior.actions.length, score, state: summary(view)};
          if (!fs.existsSync(file('verified'))) {
            save(file('verified'), {...prior, name, score, state: summary(view), checkedAt: new Date().toISOString()});
          }
        } else if (prior === seedRoute) {
          status.seedMode = prior.mode;
          best = {...prior, name, round, score, state: summary(view)};
        }
        status.resumed = prior.actions.length;
      } catch (error) {
        status.resumeError = error.message.slice(0, 160);
        if (batch) throw error;
      }
    }
    while (queue.length && Date.now() < deadline) {
      queue.sort((first, second) => second.priority - first.priority);
      const index = status.expanded % 7 === 6 ? Math.floor(queue.length * random()) : 0;
      const [node] = queue.splice(index, 1);
      status.expanded++;
      if (node.actions.length >= 1000) continue;
      let options = candidates(node.view, node.actions.at(-1), plan, style, random);
      if (macro) {
        const decision = objective(node.view, plan, status.mode, demands);
        const retry = demands.learn(node.arrival, decision);
        if (retry) {
          queue.push({...retry, priority: node.priority + 1});
          status.replans = (status.replans || 0) + 1;
        }
        options = prioritize(options, decision);
      }
      for (const {action, score, intent} of options) {
        if (Date.now() >= deadline) break;
        if (Date.now() - lastUpdate >= 20000) update();
        try {
          await restore(page, profile, node);
          status.restores++;
        } catch (error) {
          status.restoreError = error.message.slice(0, 180);
          if (!status.restores) throw error;
          break;
        }
        status.trials++;
        try {
          await interact(page, action, plan, fast);
          if (action.site) {
            status.tools++;
            status.toolUses ??= {};
            status.toolUses[action.id] = (status.toolUses[action.id] || 0) + 1;
          }
          const outcome = await page.evaluate(() => window.outcome);
          if (outcome?.method === 'lose') { status.deaths++; continue; }
          if (outcome?.method === 'win') {
            const route = await page.evaluate(() => Array.from(core.status.route));
            save(file('unverified-ending'), {name, round, outcome, route});
            status.ending = outcome;
            continue;
          }
          const view = await page.evaluate(observe, macro);
          if (!(view.hp > 0)) continue;
          const key = position(view);
          const snapshot = await capture(page);
          const remaining = reserveSteps(node, intent, view);
          const visitKey = remaining ? `supply:${snapshot.world}` : snapshot.world;
          if (seen.has(visitKey)) continue;
          seen.add(visitKey);
          const floors = node.floors.includes(view.floorId) ? node.floors : [...node.floors, view.floorId];
          const {id, category, kind, path: moves, site} = action;
          const task = intent && {reason: intent.reason, milestones: intent.milestones};
          const actions = [...node.actions, {floorId: node.view.floorId, id, category, kind, path: moves, site, task}];
          const value = progress(view, floors, initial, actions.length);
          const commitment = intent ? Math.min(8, (node.commitment || 0) + 1) : 0;
          if (intent) status.planned++;
          const priority = value + score * 0.5 + Math.log2(1 + view.targets.length) + random() * 4 +
            4 * commitment + (remaining ? 1000 : 0);
          const arrival = macro ? demands.crossing(node, action, view) : null;
          queue.push({...snapshot, view, floors, actions, priority, commitment, arrival, reserveSteps: remaining});
          status.accepted++;
          if (!best || value > best.score) {
            const route = await page.evaluate(() => Array.from(core.status.route));
            best = {name, revision: profile.revision, round, score: value, floors, actions, route,
              state: summary(view), position: key};
            if (status.accepted === 1 || floors.length > (status.best?.floors.length || 0)) update();
          }
        } catch (error) {
          if (error.code === 'TOOL_UNAVAILABLE') {
            status.rejectedTools++;
            continue;
          }
          status.errors++;
          status.lastError = error.message.slice(0, 200);
          status.lastFailedAction = {floor: node.view.floorId, kind: action.kind, id: action.id, category: action.category};
          if (status.errors > 15 && status.errors * 2 > status.trials) throw error;
        }
      }
      queue.sort((first, second) => second.priority - first.priority);
      let bytes = 0;
      const cutoff = queue.findIndex((entry, idx) => {
        bytes += entry.checkpoint.length * 2;
        return idx >= 48 || (idx > 0 && bytes > 48 * 1024 * 1024);
      });
      if (cutoff >= 0) queue.length = cutoff;
    }
  } finally {
    update();
    await page.close();
  }
  if (best && !priorBest(file('verified'), best)) {
    try {
      save(file('verified'), await verify(browser, profile, best));
      status.verified = true;
    } catch (error) {
      status.verifyError = error.message.slice(0, 200);
    }
  }
  save(file(`round-${round}`), status);
  update();
  return status;
}

function priorBest(file, best) {
  const prior = read(file);
  return prior && prior.revision === best.revision && prior.score >= best.score;
}

function resumeSchedule(previous, names, end, slice) {
  assert.ok(Number.isFinite(Date.parse(end)), 'Invalid deadline');
  if (!previous) return {names, end, slice, index: 0, failures: {}};
  assert.deepEqual([previous.names, previous.slice], [names, slice]);
  assert.ok(Date.parse(end) >= Date.parse(previous.end), 'Cannot shorten an existing schedule on resume');
  return {...previous, end};
}

async function run(profiles, output, end, seconds, selected) {
  const deadline = Date.parse(end);
  const slice = Number(seconds) * 1000;
  assert.ok(Number.isFinite(deadline) && deadline > Date.now() && slice >= 10000 && slice <= 900000);
  const supported = roster().filter(name => !tower(name).classic);
  const first = ['EasyTower', 'leitai', 'intermediate', 'Apeiria'];
  const names = selected.length ? selected : [...first, ...supported.filter(name => !first.includes(name))];
  assert.ok(names.every(name => supported.includes(name)));
  fs.mkdirSync(output, {recursive: true});
  const file = path.join(output, 'schedule.json');
  const schedule = resumeSchedule(read(file), names, end, slice);
  while (Date.now() < deadline && names.some(name => (schedule.failures[name] || 0) < 2)) {
    const name = names[schedule.index % names.length];
    const round = Math.floor(schedule.index / names.length);
    const folder = path.join(output, name);
    fs.mkdirSync(folder, {recursive: true});
    const profile = read(path.join(profiles, `${name}.json`));
    assert.equal(profile.name, name);
    schedule.active = {name, round, since: new Date().toISOString()};
    save(file, schedule);
    if ((schedule.failures[name] || 0) < 2) {
      const browser = await require('playwright').chromium.launch({executablePath: process.env.MOTA_CHROMIUM});
      try {
        const duration = round === 0 ? Math.min(slice, 90000) : slice;
        const status = await explore(browser, profile, folder, round, Math.min(deadline, Date.now() + duration));
        console.log(JSON.stringify(status));
        schedule.failures[name] = 0;
      } catch (error) {
        schedule.failures[name] = (schedule.failures[name] || 0) + 1;
        const issue = {name, round, error: error.message.slice(0, 300)};
        save(path.join(folder, `error-${round}.json`), issue);
        console.error(JSON.stringify(issue));
      } finally {
        await browser.close();
      }
    }
    delete schedule.active;
    schedule.index++;
    save(file, schedule);
    if (selected.length && schedule.index >= names.length) break;
  }
  save(path.join(output, 'FINISHED.json'), {...schedule, ended: new Date().toISOString()});
}

if (require.main === module) run(...process.argv.slice(2, 6), process.argv.slice(6));
module.exports = {resumeSchedule, explore, candidates};
