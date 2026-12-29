'use strict';
const fs=require('node:fs'),path=require('node:path');
const stage=path.basename(process.argv[1]||'');
const ruleOnly=['search.js','run_joint.js','archive_study.js','route_trim.js'].includes(stage);
if(ruleOnly){
 if(process.argv.includes('--model')||process.env.MOTA_MODEL)throw Error(`${stage} received a model`);
 const read=fs.readFileSync;
 fs.readFileSync=function(file,...args){
  if(typeof file==='string'&&['case_policy.js','case_features.js','cases.json','CASE_MODEL.json'].includes(path.basename(file)))
   throw Error(`Unexpected prototype dependency in ${stage}: ${file}`);
  return read.call(this,file,...args);
 };
 process.on('exit',()=>{
  if(require.cache[require.resolve('./case_policy')])throw Error(`Case policy loaded in ${stage}`);
 });
}
