'use strict';

const entries = [
  ['51', {classic: true, menu: [1, 1], confirmations: ['MT2:oldman', 'MT3:oldman'],
    branch: {walk: ['up'], left: ['left', 'right', 'up'], right: ['down', 'up']}}],
  ['24', {menu: [1, 0], liveCombat: true, shops: ['moneyShop', 'expShop'], keyShops: ['MT5:trader'],
    branch: {left: ['up'], right: ['left']}}],
  ['Apeiria', {branch: {walk: ['up']}}],
  ['xinxin', {menu: [0], liveCombat: true, shops: ['blueShop', 'pinkShop'], branch: {walk: ['up']},
    offers: {'main5:woman': {category: 'atk', product: '两颗红宝石', gain: 4}}}],
  ['intermediate', {hard: 'Easy', branch: {walk: ['up']}}],
  ['EasyTower', {}],
  ['leitai', {hard: 'Easy', branch: {walk: ['up']}}],
  ['konglangxianfeng', {hard: 'Easy', keyboard: true, branch: {walk: ['up']}}],
  ['OneStepToHell', {hard: 'Blind', menu: [0, 0], branch: {walk: ['left'], left: ['left'], right: ['right']}}],
  ['sjwjxly', {menu: [1, 0, 0], branch: {walk: ['down', 'down']}}]
];

const towers = new Map(entries.map(([name, entry]) => {
  const {menu = [], branch = {}, ...options} = entry;
  const tokens = menu.map(index => `choices:${index}`);
  const {walk = [], ...test} = branch;
  const fixture = {prefix: [...tokens, ...walk], ...test};
  if (options.hard) fixture.hard = options.hard;
  if (options.keyboard) fixture.keyboard = true;
  return [name, {name, menu: tokens, hard: '', shops: [], keyShops: [], confirmations: [], ...options, fixture}];
}));

function roster() {
  return [...towers.keys()];
}

function tower(name) {
  if (!towers.has(name)) throw Error(`Unknown tower: ${name}`);
  return towers.get(name);
}

function shopActions(config, action) {
  const offer = config.offers?.[`${action.floor}:${action.id}`];
  if (offer) return [{...action, kind: 'shop', category: offer.category, offer, choices: [0]}];
  const keys = config.keyShops.includes(`${action.floor}:${action.id}`);
  if (!keys && !config.shops.includes(action.id)) return [action];
  const categories = keys ? ['yellowKey', 'blueKey', 'redKey'] : ['hp', 'atk', 'def'];
  return categories.flatMap((category, index) => {
    if (category === 'hp' && ['expShop', 'pinkShop'].includes(action.id)) return [];
    return [{...action, kind: 'shop', category, choices: [index, 3]}];
  });
}

module.exports = {roster, tower, shopActions};
