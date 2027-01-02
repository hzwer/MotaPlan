'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const scripts = require('../package.json').scripts;
const root = path.resolve(__dirname, '..');
const {createHash} = require('node:crypto');
const {roster} = require('../bench/strategy/towers');
const banner = fs.readFileSync(path.join(root, 'ten-towers.svg'), 'utf8');
const scores = [require('./verified.json').refined.hp.hp, require('../results/Apeiria-portfolio.h5route.json').state.hp]
  .map(value => value.toLocaleString('en-US'));
assert.equal(banner.match(/xlink:href="#keep"/g).length, roster().length);
for (const score of scores) assert.ok(banner.includes(`>${score} HP</text>`));
const rounds = [0, 1, 2, 3].map(round => require(`../results/ten/round-${round}.json`));
for (const rows of rounds) assert.deepEqual(rows.map(row => row.name), roster());
for (const filename of ['README.md', 'README.en.md']) {
  const content = fs.readFileSync(path.join(root, filename), 'utf8');
  const image = content.split('\n').find(line => line.endsWith('](ten-towers.svg)'));
  for (const score of scores) assert.ok(image?.includes(score), filename);
  const chapter = content.split('## 10')[1].split('\n## ')[0];
  const rows = chapter.split('\n').filter(line => line.startsWith('|')).slice(2);
  assert.equal(rows.length, roster().length);
  for (const [index, result] of rounds.at(-1).entries()) {
    const fields = rows[index].replaceAll('**', '').split('|').map(field => field.trim());
    if (filename === 'README.en.md') assert.equal(fields[1], result.name);
    assert.deepEqual(fields.slice(2, 6), [String(result.floors.length),
      result.floors.at(-1), result.state.floorId, result.state.hp.toLocaleString('en-US')]);
  }
}
for (const [file, expected] of [
  ['51-30313.h5route', require('./verified.json').refined.hp.route_sha256],
  ['Apeiria-portfolio.h5route', require('../results/Apeiria-portfolio.h5route.json').sha256]
]) {
  const replay = fs.readFileSync(path.join(root, 'results', file));
  assert.equal(createHash('sha256').update(replay).digest('hex'), expected, file);
}
const documents = ['', 'docs'].flatMap(directory => fs.readdirSync(path.join(root, directory))
  .filter(file => file.endsWith('.md')).map(file => path.join(directory, file)));
let links = 0, commands = 0;
for (const document of documents) {
  const content = fs.readFileSync(path.join(root, document), 'utf8');
  for (const [, target] of content.matchAll(/\]\(([^)]+)\)/g)) {
    if (/^https?:\/\//.test(target)) continue;
    const [file, anchor] = target.split('#');
    const location = file ? path.resolve(root, path.dirname(document), file) : path.join(root, document);
    const label = `${document}: ${target}`;
    assert.ok(location.startsWith(root + path.sep) && fs.existsSync(location), label);
    links++;
    if (!anchor) continue;
    const lines = fs.readFileSync(location, 'utf8').trimEnd().split('\n');
    const range = /^L(\d+)(?:-L(\d+))?$/.exec(anchor);
    if (range) {
      const start = Number(range[1]), end = Number(range[2] || range[1]);
      assert.ok(start >= 1 && start <= end && end <= lines.length && lines[start - 1].trim(), label);
    } else {
      const slug = line => line.replace(/^#+\s+/, '').toLowerCase()
        .replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-');
      assert.ok(lines.some(line => /^#+\s/.test(line) && slug(line) === anchor), label);
    }
  }
  for (const [, entry] of content.matchAll(/\bnode ([\w./-]+\.js)\b/g)) {
    assert.ok(fs.existsSync(path.join(root, entry)), `${document}: ${entry}`);
    commands++;
  }
  for (const [, name] of content.matchAll(/\bnpm (?:run ([\w:-]+)|(?=test\b))/g)) {
    assert.ok(Object.hasOwn(scripts, name || 'test'), `${document}: npm ${name || 'test'}`);
    commands++;
  }
}
console.log(`Checked ${documents.length} Markdown files, ${links} local links and ${commands} command references`);
