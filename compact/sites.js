'use strict';

// Only for the second, site-selection stage, after the single-option bypass.
module.exports = function site(f) {
  const get = k => f[k] || 0;
  if (f['use.pickaxe']) return get('outer.space') === 2;
  if (f['use.bomb']) return get('near.door') === 1;
  if (f['use.earthquake']) return f.fromFrontier === 11;
  if (f['use.upFly']) return f.travel === 10;
  if (f['use.centerFly']) return [0, 9, 14].includes(get('outer.reachable') + 3 * f.travel);
  if (f['use.bigKey']) return f.fromFrontier - get('outer.door') === 7 &&
    get('outer.breakable') - get('outer.space') === 1;
  if (f['use.snow'] || f['use.downFly']) return true;
  throw Error('Unknown tool');
};
