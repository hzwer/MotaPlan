'use strict';
const fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
const {save,complete}=require('./solver/artifacts');
const get=key=>process.argv[process.argv.indexOf('--'+key)+1];
const id=get('id'),out=path.join(process.env.MOTA_OUTPUT,id),start=Date.now();
const env={...process.env,MOTA_OUTPUT:out,MOTA_CONTROL:out};
delete env.MOTA_MODEL;
const model=path.resolve(get('model'));
const firstRegion=process.argv.includes('--first-region');

function stages({allowEarlySpending}){
 const gate=allowEarlySpending?['--gate']:['--gate','--reserve-tool','auto'];
 return [
  {name:'opening',script:'case_policy',args:['--seconds','300','--width','1','--bounds','--horizon','4','--strategic',...(firstRegion?['--first-region']:[])]},
  ...(firstRegion?[{name:'middle',script:'search',args:['--seconds','180','--width','2']}]:[]),
  {name:'economy',script:'run_joint',args:['--window','4','--economy','--rounds','5']},
  {name:'encounter',script:'run_joint',args:gate},
  {name:'expansion',script:'run_joint',args:[...gate,'--advance']},
  {name:'ending',script:'archive_study',args:['--finish','--repair','--lookahead','--repair-budget','104','--tool-order','effect']}
 ];
}

function runStage({name,script,args},previous){
 const folder=path.join(out,name);
 fs.mkdirSync(folder,{recursive:true});
 const command=[path.join(__dirname,script+'.js'),'--id',name,...args];
 if(name==='opening')command.push('--model',model);
 if(previous==='opening')command.push('--handoff',path.join(out,previous,'HANDOFF.json'));
 if(previous)command.push('--source',previous);
 const reused=fs.existsSync(path.join(folder,'COMPLETE.json'));
 if(!reused)execFileSync(process.execPath,command,{env,stdio:'inherit'});
 const result=JSON.parse(fs.readFileSync(path.join(folder,'RESULT.json')));
 if(previous&&result.source!==previous)throw Error(`Unexpected input for ${name}`);
 return {folder,result,reused};
}

const report={id,modelScope:firstRegion?'first-region':'opening',stages:[],status:'no-complete-route'};
let previous;
for(const stage of stages({allowEarlySpending:process.argv.includes('--free-tools')})){
 const {name,args}=stage;
 save(path.join(out,'PROGRESS.json'),{...report,active:name});
 const {folder,result,reused}=runStage(stage,previous);
 report.stages.push({name,source:previous,reused,prototypes:result.stats?.prototypeCount||0,options:args.join(' '),elapsed:result.elapsed,steps:result.checkpoint?.plan.length,
  winners:Object.keys(result.results||{}),attempts:result.summaries?.length});
 if(fs.existsSync(path.join(folder,'route.h5route.json'))&&(result.candidate||result.compiled?.won)){
  fs.copyFileSync(path.join(folder,'route.h5route.json'),path.join(out,'route.h5route.json'));
  report.candidate=result.candidate||result.compiled;
  report.status='planning-engine-te';
  break;
 }
 if(result.results&&!Object.keys(result.results).length)break;
 if(firstRegion&&name==='opening'&&!result.checkpoint.state.flags.f10_win)break;
 if(name==='middle'&&!result.checkpoint.plan.some(action=>action.kind==='shop'))break;
 previous=name;
}
report.elapsed=(Date.now()-start)/1000;
complete(out,process.env.MOTA_CONTROL,report);
