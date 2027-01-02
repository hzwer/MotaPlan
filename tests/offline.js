'use strict';
const {execFileSync} = require('node:child_process');

if (Number(process.versions.node.split('.')[0]) < 22) throw Error('MotaPlan needs Node.js 22 or newer');
for (const suite of ['check', 'bench/branches', 'bench/history', 'bench/macro', 'bench/native-branch', 'bench/profile', 'bench/region', 'bench/transfer']) {
  execFileSync(process.execPath, [require.resolve(`./${suite}`)], {stdio: 'inherit'});
}
