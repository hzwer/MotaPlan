'use strict';
const {snapshot}=require('../agent');
const {summarize,select,combatGrowth}=require('./strategy');
const {rescueGap}=require('./diagnosis');
const searchGate=require('./gate');

const searchWidth=8;
const keyTypes=row=>summarize(row.game).keys.filter(count=>count>0).length;

function chooseProgress(current,trial,step){
 const {need}=step.gap;
 const resources=trial.rows.filter(row=>row.game.items[need]>current.game.items[need]);
 const equipment=trial.rows.filter(row=>row.game.policyEquipment?.size>(current.game.policyEquipment?.size||0));
 step.improved=resources.length;
 for(const [effect,rows] of [['resource',resources],['equipment',equipment],['growth',trial.partial]]){
  if(!rows.length)continue;
  step.effect=effect;
  const chosen=effect==='growth'?combatGrowth(current.game,rows,step):select(rows).hp;
  step.after=summarize(chosen.game);
  return chosen;
 }
 return null;
}

function continueFrom(policy,start,{finish,repair,budget,toolOrder,lookahead,limit,write}){
 const repairs=[];
 const preparationRounds=Math.floor(budget/searchWidth)-2;
 let current=start,remaining=budget,calls=0,fallback,retried=false;

 function search(origin,goal,options){
  return searchGate(policy,{
   goals:[goal],
   read:()=>({plan:origin.plan,state:snapshot(origin.game)}),
   write:(file,data)=>write(file,data,options.limit),
   ...options
  });
 }

 function acquire(gap){
  const step={gap,before:summarize(current.game)};
  repairs.push(step);
  if(!gap?.need)return false;
  if(!remaining){step.stop='budget';return false;}
  function expand(origin,reserved=0){
   calls++;
   const trial=search(origin,'repair'+calls,{
    required:[gap.need],limit:Math.min(searchWidth,remaining-reserved),toolOrder
   });
   remaining-=trial.report.summaries.length;
   if(trial.report.ordering.length)(step.ordering??=[]).push(...trial.report.ordering);
   return trial;
  }
  const initialBudget=remaining;
  const trial=expand(current);
  const tool=trial.tools[0];
  const checkingSites=trial.report.ordering.some(entry=>entry.selected);
  if(lookahead&&!trial.rows.length&&tool&&!checkingSites){
   const reserve=searchWidth*Math.max(0,preparationRounds+1-repairs.length);
   previewTool(current,trial,tool,step,remaining-reserve,()=>expand(tool,reserve));
  }
  step.attempts=initialBudget-remaining;
  step.remaining=remaining;
  const chosen=chooseProgress(current,trial,step);
  if(!chosen)return false;
  current=chosen;
  if(!retried&&step.effect==='growth'){
   const alternative=trial.partial.reduce((best,row)=>keyTypes(row)>keyTypes(best)?row:best,current);
   if(alternative!==current)fallback={candidate:alternative,need:gap.need,step:repairs.length};
  }
  return true;
 }

 while(repair&&repairs.length<preparationRounds+Number(retried)){
  const gap=rescueGap(policy,current.game);
  if(acquire(gap))continue;
  if(!remaining||retried||!fallback||fallback.need!==gap?.need||keyTypes(fallback.candidate)<=keyTypes(current))break;
  retried=true;
  current=fallback.candidate;
  repairs.at(-1).retry={from:fallback.step,state:summarize(current.game)};
 }
 let result=search(current,'probe',{finish,limit});
 if(!limit)return result;
 const blocked=result.report.summaries[0];
 if(repair&&blocked?.escape&&acquire({need:blocked.escape,reason:'isolated',blocked:blocked.state})){
  result=search(current,'retry',{finish:true,limit});
 }
 result.report.repairs=repairs;
 return result;
}

function previewTool(current,trial,tool,step,available,expand){
 const growth=rows=>rows.length?summarize(combatGrowth(current.game,rows,{}).game):null;
 step.withoutPreview=growth(trial.partial);
 step.previews=[];
 if(available<2){step.deferred='reserve-remaining-rounds';return;}
 const next=expand();
 step.previews.push({item:tool.item,attempts:next.report.summaries.length,
  partial:next.partial.length,bestGrowth:growth(next.partial)});
 trial.rows.push(...next.rows);
 trial.partial.push(...next.partial);
}

module.exports={continueFrom,searchWidth};
