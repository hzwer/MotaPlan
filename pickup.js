'use strict';

const keys = new Set(['yellowKey', 'blueKey', 'redKey']);

function pickupFor(policy, game) {
  if (game.flags.won || game.flags.f10_win) return null;
  const {frontier} = policy.nav.computeFrontier(game, {allowZoneDmg: false});
  for (const point of frontier) {
    const id = point.info?.id;
    if (point.hasEv || point.info?.cls !== 'items') continue;
    if (!keys.has(id) && !game.flags.ambush3) continue;
    if (game.getTileCheckDamage(point.x, point.y, point.fid) > 0) continue;
    const action = {kind: 'interact', category: /Potion$/.test(id) ? 'potion' : 'collect',
      floor: point.fid, x: point.x, y: point.y, id, choices: [], frontier: point, rule: 'free-pickup'};
    const after = game.clone(false);
    try { policy.applySearch(after, action); } catch { continue; }
    if (!policy.valid(game, after) || after.money !== game.money) continue;
    const attributes = ['hp', 'atk', 'def'];
    if (attributes.some(name => after[name] < game[name])) continue;
    const acquired = after.items[id] === (game.items[id] || 0) + 1;
    if (!acquired && (keys.has(id) || !attributes.some(name => after[name] > game[name]))) continue;
    if (Object.keys(game.items).some(item => !(acquired && item === id) && game.items[item] !== after.items[item])) continue;
    if (JSON.stringify(after.flags) !== JSON.stringify(game.flags)) continue;
    const {reachable} = policy.nav.computeFrontier(after, {allowZoneDmg: false});
    if (!reachable[game.floorId]?.[game.y * 13 + game.x]) continue;
    return {action, after};
  }
  return null;
}

module.exports = {pickupFor};
