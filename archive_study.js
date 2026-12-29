'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const strategy=require('./solver/strategy');
const {save,complete}=require('./solver/artifacts');
const {continueFrom,searchWidth}=require('./solver/continuation');
const {snapshot}=require('./agent'),{CasePolicy}=require('./case_policy');
const get=key=>process.argv[process.argv.indexOf('--'+key)+1];
const id=get('id'),source=get('source'),root=process.env.MOTA_OUTPUT;
const input=path.join(root,source),out=path.join(root,id),start=Date.now();
const policy=new CasePolicy({model:get('model')});
policy.explicitHazards=true;
const read=file=>JSON.parse(fs.readFileSync(file));
const write=(file,data)=>save(path.join(out,file),data);
const previous=read(path.join(input,'RESULT.json'));
function exportCandidate(directory,origin,outcome){
 assert.ok(outcome.passed&&outcome.state.won&&outcome.state.TE&&outcome.state.hp>0);
 const {plan}=read(path.join(directory,`${origin}__${outcome.goal}-finish-0.json`));
 const game=new policy.engine.MotaGame(false);
 for(const action of plan)policy.applySearch(game,action);
 assert.deepEqual(JSON.parse(JSON.stringify(strategy.summarize(game))),outcome.state);
 const {route,state}=strategy.navigate(policy,plan,game);
 write('route.h5route.json',route);
 write('checkpoint.json',{plan,state});
 return {origin,state:outcome.state,steps:plan.length};
}
function remainingResources(game){
 const access=policy.nav.computeFrontier(game,{allowZoneDmg:false});
 const highest=Math.max(...Object.keys(access.reachable).map(floor=>policy.nav.FLOOR_IDX[floor]));
 const graph=policy.growthPotential(game,access,highest,{ignoreKeyInventory:true});
 const items=[],enemies={};
 for(const floor of Object.keys(game.maps))for(let row=1;row<=11;row++)for(let col=1;col<=11;col++){
  const tile=game.getBlockInfo(col,row,floor);
  if(!tile||!['items','enemys','enemy48'].includes(tile.cls))continue;
  const route=graph.locate(floor,col,row);
  const affordable=!!route&&Object.entries(route.keysNeeded).every(([item,count])=>game.items[item]>=count);
  if(tile.cls==='items'){
   items.push({floor,id:tile.id,affordable,need:route?.keysNeeded,obstacles:route?.obstacles});
  }else{
   const group=route?(affordable?'keysEnough':'keysMissing'):'noPath';
   const entry=enemies[group]??={count:0,income:0};
   entry.count++;
   entry.income+=game.enemys[tile.id].money*(game.items.coin?2:1);
  }
 }
 return {state:strategy.summarize(game),items,enemies};
}
function traceHealth(){
 const {plan,state}=previous.checkpoint||read(path.join(input,'checkpoint.json'));
 const game=new policy.engine.MotaGame(false),changes=[];
 const lastVisit=plan.findLastIndex(action=>action.macro?.priority==='portal');
 let remaining;
 for(const [index,action] of plan.entries()){
  if(index===lastVisit)remaining=remainingResources(game);
  const {hp,atk,def}=game;
  if(previous.checkpoint)policy.apply(game,action);
  else policy.applySearch(game,action);
  if(game.hp!==hp){
   const {category,floor,x,y,id,item}=action;
   changes.push({index,category,floor,x,y,id,item,hp,atk,def,delta:game.hp-hp});
  }
 }
 assert.deepEqual(JSON.parse(JSON.stringify(snapshot(game))),state);
 return {changes,steps:plan.length,hp:game.hp,remaining};
}
if(process.argv.includes('--export-origin')||process.argv.includes('--trace-hp')){
 const origin=process.argv.includes('--export-origin')?get('export-origin'):null;
 if(origin)assert.ok(previous.finish);
 const details=origin?{candidate:exportCandidate(input,origin,previous.trials[origin].outcomes[0])}:traceHealth();
 const result={id,source,...details,elapsed:(Date.now()-start)/1000};
 complete(out,process.env.MOTA_CONTROL,result);
 return;
}
const eligible=previous.summaries?.filter(summary=>summary.passed)||
 Object.entries(previous.results).map(([branch,{state}])=>({branch,state,depth:0}));
const deepest=Math.max(...eligible.map(summary=>summary.depth));
const seen=new Set();
const rows=eligible.filter(summary=>summary.depth===deepest).map(summary=>{
 const {goal,style,take,dig,use,branch}=summary;
 const name=branch||`${goal}-${style}-${take}${dig?'-dig':''}${use?'-'+use:''}`;
 const {plan}=branch?read(path.join(input,branch,'RESULT.json')).checkpoint:read(path.join(input,name+'.json'));
 if(branch){
  const signature=JSON.stringify(plan);
  if(seen.has(signature))return null;
  seen.add(signature);
 }
 const game=new policy.engine.MotaGame(false);
 for(const action of plan)policy.applySearch(game,action);
 const state=strategy.summarize(game);
 for(const [key,value] of Object.entries(summary.state))assert.deepEqual(state[key],value,name+':'+key);
 return {name,game,plan,state};
}).filter(Boolean);
const {champions,kept,features}=strategy.archive(policy,rows);
assert.ok(champions.length);
for(const [goal,row] of Object.entries(strategy.select(rows))){
 assert.deepEqual(row.plan,read(path.join(input,goal,'RESULT.json')).checkpoint.plan);
}
const common=champions.filter(row=>kept.includes(row));
const left=champions.filter(row=>!kept.includes(row)),right=kept.filter(row=>!champions.includes(row));
const pairs=left.map((row,index)=>[row,right[index]]).concat(common.map(row=>[row]));
const names=group=>group.map(row=>row.name);
const finish=process.argv.includes('--finish');
const repair=process.argv.includes('--repair');
const lookahead=process.argv.includes('--lookahead');
const toolOrder=process.argv.includes('--tool-order')?get('tool-order'):'original';
const budget=process.argv.includes('--repair-budget')?Number(get('repair-budget')):64;
const report={id,source,finish,repair,lookahead,toolOrder,budget,candidates:rows.length,control:names(champions),archive:names(kept),trials:{}};
function run(row,limit){
 return continueFrom(policy,row,{finish,repair,budget,toolOrder,lookahead,limit,
  write(file,data,activeLimit){
   if(file==='PROGRESS.json')write(file,{origin:row.name,stage:data.summary.goal,completed:data.completed,limit:activeLimit});
   else write(row.name+'__'+file,data);
  }
 });
}
for(const pair of pairs){
 const limit=finish?1:Math.min(searchWidth,...pair.map(row=>run(row,0)));
 assert.ok(limit>0);
 for(const row of pair){
  const file=path.join(out,row.name+'-probe.json');
  if(!fs.existsSync(file)){
   const began=Date.now(),{summaries,repairs}=run(row,limit).report;
   assert.equal(summaries.length,limit);
   const passed=summaries.filter(summary=>summary.passed);
   save(file,{before:row.state,tags:features.get(row),repairs,limit,elapsed:(Date.now()-began)/1000,
    passed:passed.length,story:summaries.filter(entry=>entry.state.phase!==row.state.phase).length,
    immune:passed.filter(entry=>entry.state.magicImmune&&!row.state.magicImmune).length,
    outcomes:summaries.map(({goal,state,passed,actions,acquired,supply,decisions,stop})=>
     ({goal,state,passed,actions,acquired,supply,stop,last:decisions.slice(-4)}))});
  }
  report.trials[row.name]=read(file);
  assert.equal(report.trials[row.name].limit,limit);
 }
}
if(finish){
 const winners=Object.entries(report.trials).filter(([,trial])=>trial.passed);
 winners.sort(([,left],[,right])=>right.outcomes[0].state.hp-left.outcomes[0].state.hp);
 if(winners.length){
  const [origin,trial]=winners[0],outcome=trial.outcomes[0];
  report.candidate=exportCandidate(out,origin,outcome);
 }
}
report.elapsed=(Date.now()-start)/1000;
complete(out,process.env.MOTA_CONTROL,report);
