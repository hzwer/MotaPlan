'use strict';
const fs=require('node:fs'),path=require('node:path');

function save(file,data){
 fs.writeFileSync(file+'.tmp',JSON.stringify(data));
 fs.renameSync(file+'.tmp',file);
}

function loadResult(folder){
 const read=file=>fs.readFileSync(path.join(folder,file));
 const result=JSON.parse(read('RESULT.json'));
 if(!result.checkpoint&&result.candidate&&result.status==='planning-engine-te'){
  if(!read('route.h5route.json').equals(read('ending/route.h5route.json')))throw Error('Campaign route mismatch');
  result.checkpoint=JSON.parse(read('ending/checkpoint.json'));
  if(result.checkpoint.plan.length!==result.candidate.steps)throw Error('Campaign plan length mismatch');
 }
 return result;
}

function complete(folder,control,result){
 save(path.join(folder,'RESULT.json'),result);
 save(path.join(control,result.id+'-RESULT.json'),result);
 const {id,source,status,elapsed}=result;
 save(path.join(folder,'COMPLETE.json'),{id,source,status,elapsed});
}

module.exports={save,loadResult,complete};
