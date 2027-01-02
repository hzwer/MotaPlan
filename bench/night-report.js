'use strict';
const fs = require('node:fs');
const path = require('node:path');
if (!process.argv[2]) throw Error('Usage: node bench/night-report.js <search-directory>');
const root = path.resolve(process.argv[2]);
const read = (...parts) => {
  const file = path.join(root, ...parts);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
};
const batch = read('batch.json');
if (batch) {
  const finished = read('FINISHED.json');
  let completed = 0;
  const rows = batch.names.map(name => {
    const records = Array.from({length: batch.rounds}, (_, round) => read(name, `result-${round}.json`)).filter(Boolean);
    completed += records.length;
    const progress = read(name, 'progress.json');
    const current = progress && !records.some(row => row.round === progress.round);
    const verified = read(name, 'verified.json');
    return {
      name, rounds: records.length,
      trials: records.reduce((sum, row) => sum + (row.trials || 0), 0) + (current ? progress.trials : 0),
      initialMaps: records[0]?.prior?.maps ?? progress?.baseline?.maps ?? '-',
      maps: verified?.floors.length ?? '-', lastNew: verified?.floors.at(-1) ?? '-',
      end: verified?.state.floorId ?? '-', hp: verified?.state.hp ?? '-',
      lastResult: current ? 'in-progress' : records.at(-1)?.result || 'pending',
      failures: records.filter(row => row.result === 'failed' || row.result === 'unverified').length
    };
  });
  console.log(`${finished ? 'Finished' : 'Progress'} ${completed}/${batch.names.length * batch.rounds} slots`);
  console.table(rows);
  return;
}
const schedule = read('FINISHED.json') || read('schedule.json');
if (!schedule) throw Error('No schedule yet');
console.log(schedule.ended ? `Ended ${schedule.ended}` : `Current ${schedule.active?.name || 'between towers'}`,
  `slots=${schedule.index} deadline=${schedule.end}`);
for (const name of schedule.names) {
  const status = read(name, 'progress.json');
  const verified = read(name, 'verified.json');
  const errors = schedule.failures[name] || 0;
  const latest = !status?.best ? '-' : `${status.best.state.floorId} (${status.best.depth} actions)`;
  const checked = verified ? `lastNew=${verified.floors.at(-1)}, end=${verified.state.floorId}, ${verified.floors.length} maps, ${verified.state.hp} HP` : '-';
  console.log(name, `round=${status?.round ?? '-'}`, `trials=${status?.trials || 0}`, `candidate=${latest}`,
    `mode=${status?.mode || 'local'}`, `planned=${status?.planned || 0}`, `tools=${status?.tools || 0}`,
    `verified=${checked}`, `failedSlots=${errors}`, `updated=${status?.updated || '-'}`,
    status?.verifyError || status?.restoreError || '');
}
