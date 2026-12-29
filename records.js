'use strict';
const fs = require('node:fs');

function encode(model) {
  const {vectors, ...metadata} = model;
  const {names} = model.schema;
  const records = vectors.map(row => Object.fromEntries(names.map((name, index) => {
    const raw = Math.sign(row[index]) * Math.expm1(Math.abs(row[index]) * model.scales[index]);
    if (Math.abs(raw - Math.round(raw)) > 1e-7) throw Error(`Nonintegral ${name}`);
    return [name, Math.round(raw)];
  })));
  const defaults = {};
  for (const name of names) {
    const first = records[0][name];
    if (first && records.every(record => record[name] === first)) defaults[name] = first;
    for (const record of records) if (!record[name] || name in defaults) delete record[name];
  }
  return {...metadata, defaults, records};
}

function decode(data) {
  if (data.vectors) return data;
  const {records, defaults, ...model} = data;
  model.vectors = records.map(record => model.schema.names.map((name, index) => {
    const value = record[name] ?? defaults[name] ?? 0;
    return Math.sign(value) * Math.log1p(Math.abs(value)) / model.scales[index];
  }));
  return model;
}

if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  const {records, ...metadata} = encode(JSON.parse(fs.readFileSync(input)));
  const lines = records.map(record => '  ' + JSON.stringify(record));
  const header = JSON.stringify(metadata).slice(0, -1);
  fs.writeFileSync(output, `${header},\n"records":[\n${lines.join(',\n')}\n]}\n`, {flag: 'wx'});
}
module.exports = {encode, decode};
