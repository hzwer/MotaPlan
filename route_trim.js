'use strict';
const path=require('path'),crypto=require('crypto');
const {CasePolicy}=require('./case_policy'),{snapshot,compareTuple,stateKey,objectives}=require('./agent');
const {navigate,purchases}=require('./solver/strategy');
const {loadResult,save:write}=require('./solver/artifacts');
const args=process.argv.slice(2),get=key=>args[args.indexOf('--'+key)+1];
const id=get('id'),source=get('source'),goal=get('trim'),root=process.env.MOTA_OUTPUT,out=path.join(root,id);
const resourceGoal=objectives.includes(goal);
const incomePolicy=args.includes('--income-policy')?get('income-policy'):resourceGoal||goal==='min_moves'?'off':goal;
const branch=args.includes('--branch')?get('branch'):'';
const policy=new CasePolicy({model:get('model')}),{MotaGame,DIRS}=policy.engine;
const input=loadResult(path.join(root,source,branch));
const slimeIds=new Set(['greenSlime','redSlime','blackSlime','slimelord']);
const started=Date.now(),deadline=started+1000*Number(get('seconds'));
let plan=input.checkpoint.plan,tests=0,accepted=0,lastSave=0,reapproaches=0,blockedSkips=0;
function score(game,moves){
 if(resourceGoal)return {hp:game.hp,atk:game.atk,def:game.def,money:game.money,yellow_keys:game.items.yellowKey};
 let monsters=0,slimes=0;
 for(const floor of policy.engine.DATA.main.floorIds)for(let row=1;row<=11;row++)for(let col=1;col<=11;col++){
  const block=game.getBlockInfo(col,row,floor);
  if(!['enemys','enemy48'].includes(block?.cls))continue;
  monsters++;
  if(slimeIds.has(block.id))slimes++;
 }
 return {monsters,slimes,moves,hp:game.hp,money:game.money};
}
function value(result,objective=goal){
 const {monsters,slimes,moves,hp}=result;
 if(resourceGoal)return [result[goal],hp,result.atk+result.def,result.money,result.yellow_keys];
 if(objective==='min_moves')return [-moves,monsters,slimes,hp];
 return objective==='slimes'?[slimes,monsters,-moves,hp]:[monsters,slimes,-moves,hp];
}
function replay(actions,base,from,remember,until=actions.length,reroute=false,remaining=8,events=null){
 const game=base.game.clone(false);
 let moves=base.moves;
 const step=game.step;
 game.step=function(direction,choices){
  const delta=DIRS.find(entry=>entry.name===direction);
  if(!this.isNoPass(this.x+delta.dx,this.y+delta.dy))moves++;
  return step.call(this,direction,choices);
 };
 for(let index=from;index<until;index++){
  if(game.flags.won)throw Error('Post-victory action');
  if(remember&&index%12===0)remember.set(index,{game:game.clone(false),moves});
  const before=game.clone(false);
  const action=actions[index],oldMoves=moves;
  try{policy.apply(game,action);}
  catch(error){
   const failure=Object.assign(error,{before,index});
   if(!reroute||!remaining||action.kind!=='interact'||!action.frontier||!/^(Target|Floor) .*not reachable/.test(error.message))throw failure;
   const point=policy.nav.computeFrontier(before,{allowZoneDmg:false}).frontier.find(target=>
    target.fid===action.floor&&target.x===action.x&&target.y===action.y&&target.dir!==action.frontier.dir);
   if(point){
    actions[index]={...action,frontier:point};
    reapproaches++;
   }else{
    if(action.frontier.hasEv||!['collect','fight','potion','door'].includes(action.category)||
       policy.itemDefs[action.id]?.equip||policy.protectedBattles.has(`${action.floor}:${action.x},${action.y}`))throw failure;
    actions.splice(index,1);until--;blockedSkips++;
   }
   return replay(actions,{game:before,moves:oldMoves},index,remember,until,true,remaining-1);
  }
  if(!policy.valid(before,game))throw Error('Invalid transition');
  if(events){
   let scales=false;
   if(action.category==='hazard'&&game.hp<before.hp){
    const damage=before.getTileCheckDamage(action.x,action.y,action.floor);
    before.hp-=2;
    scales=before.getTileCheckDamage(action.x,action.y,action.floor)<damage;
    before.hp+=2;
   }
   events[index]={hp:before.hp,loss:Math.max(0,before.hp-game.hp),heal:Math.max(0,game.hp-before.hp),
    gain:Math.max(0,game.atk+game.def-before.atk-before.def),scales,immune:game.flags.magicImmune&&!before.flags.magicImmune};
  }
 }
 if(until<actions.length)return {game,moves};
 if(!(game.flags.won&&game.flags.TE&&game.hp>0))throw Error('Missing living TE');
 return {game,score:score(game,moves)};
}
const seed={game:new MotaGame(false),moves:0};
let best=replay(plan,seed,0),baseline=best.score;
const rejected={},repairs=[],deletions=[],failures=[];
const comparisons={valid:0,disagree:0,movementDisagree:0};
function fundingShortlist(options,game,scheduled,site,limit=4){
 if(!['diverse','liquid'].includes(incomePolicy))return options.slice(0,limit);
 const seen=new Set(),distinct=[],duplicates=[];
 for(const fight of options){
  const effect=[scheduled.has(site(fight)),game.enemys[fight.id].money,
   game.getEnemyDamage(fight.id),slimeIds.has(fight.id)].join(':');
  if(seen.has(effect))duplicates.push(fight);
  else{seen.add(effect);distinct.push(fight);}
  if(distinct.length===limit)break;
 }
 return distinct.concat(duplicates).slice(0,limit);
}
function improves(score,change){
 comparisons.valid++;
 const prefer=objective=>compareTuple(value(score,objective),value(best.score,objective))>0;
 if(resourceGoal)return prefer(goal);
 const monsters=prefer('monsters'),slimes=prefer('slimes'),moves=prefer('min_moves');
 if(slimes!==monsters){
  comparisons.disagree++;
  comparisons.firstDisagreement??={test:tests,before:best.score,after:score,monsters,slimes,change};
 }
 if(moves!==monsters)comparisons.movementDisagree++;
 return goal==='monsters'?monsters:goal==='slimes'?slimes:moves;
}
function replaceIncome(error,candidate,anchor,base,segment,trace){
 if(incomePolicy==='off'||!error.before)return;
 const protectsSlime=segment.some(action=>slimeIds.has(action.id));
 if(incomePolicy==='slimes'&&!protectsSlime)return;
 const fights=segment.filter(action=>action.category==='fight').length;
 if(!fights)return;
 const shortage=error.message.match(/have (\d+), need (\d+)/i);
 if(!shortage)return;
 const game=error.before,needed=Number(shortage[2])-Number(shortage[1]);
 const site=action=>`${action.floor}:${action.x},${action.y}`;
 const scheduled=new Map();
 for(let index=error.index+1;index<candidate.length;index++){
  const action=candidate[index];
  if(action.category==='fight')scheduled.set(site(action),index);
 }
 const canExchange=action=>scheduled.has(site(action))||
  (incomePolicy!=='slimes'&&fights>1)||
  (incomePolicy!=='monsters'&&protectsSlime&&!slimeIds.has(action.id));
 const actions=policy.choices(game,[]);
 const options=actions.filter(action=>action.category==='fight'&&!action.choices.length&&
  canExchange(action)&&
  game.enemys[action.id].money>=needed&&game.getEnemyDamage(action.id)<game.hp);
 options.sort((left,right)=>Number(scheduled.has(site(right)))-Number(scheduled.has(site(left)))||
  game.getEnemyDamage(left.id)-game.getEnemyDamage(right.id)||
  game.enemys[right.id].money-game.enemys[left.id].money);
 if(trace){trace.eligible=options.length;trace.alternatives=[];}
 function consider(alternate,change){
  if(Date.now()>=deadline)return false;
  tests++;
  const attempt={...change};
  if(trace)trace.alternatives.push(attempt);
  try{
   const trial=replay(alternate,base,anchor,null,alternate.length,true);
   attempt.score=trial.score;
   const repair={needed,removed:segment.map(action=>action.id),...change};
   if(!improves(trial.score,repair))return false;
   repairs.push({...repair,score:trial.score});
   plan=alternate;best=trial;accepted++;return true;
  }catch(failure){
   attempt.failure=failure.message;
   rejected.replacement=(rejected.replacement||0)+1;
   if(incomePolicy==='liquid'&&!change.earlyHeal&&failure.message.startsWith('Cannot defeat')){
    const earlier=require('./solver/timing').earlyHealing(alternate,failure.index);
    if(earlier)return consider(earlier,{...change,earlyHeal:true});
   }
   if(incomePolicy==='liquid'&&change.sold&&!change.restock){
    for(const retry of require('./solver/timing').restockKey(policy,alternate,failure)){
     if(consider(retry.candidate,{...change,restock:retry.key,door:retry.door}))return true;
    }
   }
  }
 }
 const purchase=candidate[error.index],probe=game.clone(false);
 for(let index=error.index+1;index<candidate.length&&Date.now()<deadline;index++){
  if(candidate[index].kind==='shop')break;
  try{policy.apply(probe,candidate[index]);}catch{break;}
  if(probe.flags.won)break;
  if(probe.money-game.money<needed)continue;
  try{policy.apply(probe.clone(false),purchase);}catch{continue;}
  const alternate=candidate.slice();
  alternate.splice(index,0,...alternate.splice(error.index,1));
  if(consider(alternate,{delayed:index-error.index}))return;
  break;
 }
 if(incomePolicy==='liquid'){
  const sale=require('./solver/timing').keySale(policy,game,actions,needed);
  if(sale){
   const alternate=candidate.slice();
   alternate.splice(error.index,0,sale.action);
   if(consider(alternate,{sold:sale.sold,income:sale.income}))return;
  }
 }
 for(const fight of fundingShortlist(options,game,scheduled,site)){
  const alternate=candidate.slice(),future=scheduled.get(site(fight));
  if(future!==undefined)alternate.splice(future,1);
  alternate.splice(error.index,0,fight);
  if(consider(alternate,{added:fight.id,advanced:future!==undefined,
   income:game.enemys[fight.id].money,damage:game.getEnemyDamage(fight.id)}))return;
 }
}
const blocks=args.includes('--blocks');
function* reorderWindows(start,floor,local){
 const stop=plan.length-2;
 for(let next=start+1;next<Math.min(start+(local?6:45),stop);next++){
  if(local&&plan[next].floor!==floor)break;
  if(plan[next].floor!==floor)continue;
  let end=next+1;
  if(local){
   yield [next,end];
   if(blocks)while(end<stop&&end-next<3&&plan[end].floor===floor){
    end++;
    yield [next,end];
   }
  }else{
   while(end<stop&&plan[end].floor===floor)end++;
   yield [next,end];
   if(blocks)for(let size=1;size<=3&&size<end-next;size++)yield [next,next+size];
   next=end-1;
  }
 }
}
const timing=args.includes('--timing');
const allocation=args.includes('--allocation');
const bridge=args.includes('--bridge');
const redirect=args.includes('--redirect');
if(timing||allocation||redirect){
 const {timingWindows,purchaseWindows,bridgeBattle,equipmentWindows,bridgeIncome}=require('./solver/timing');
 const cache=new Map(),events=[];
 const refresh=anchor=>replay(plan,anchor?cache.get(anchor):seed,anchor,cache,plan.length,false,0,events);
 refresh(0);
 for(let start=plan.length-2;start>=0&&Date.now()<deadline;start--){
  const anchor=start-start%12;
  if(allocation&&plan[start].kind!=='shop')continue;
  if(redirect&&!plan.slice(start,start+6).some(action=>action.item==='centerFly'))continue;
  const benefits=bridge?new Set(plan.filter((_,index)=>events[index].heal||events[index].gain)):null;
  const windows=redirect?equipmentWindows(policy,plan,start,replay(plan,cache.get(anchor),anchor,null,start).game):
   allocation?purchaseWindows(plan,start,purchases):timingWindows(plan,events,start);
  let winner;
  for(let {candidate,...edit} of windows){
   if(Date.now()>=deadline)break;
   tests++;
   let trial;
   try{trial=replay(candidate,cache.get(anchor),anchor);}
   catch(error){
    const reason=error.message.split(' ')[0];
    rejected[reason]=(rejected[reason]||0)+1;
    if(redirect)failures.push({start,...edit,index:error.index,reason:error.message});
    if(!bridge)continue;
    const alternatives=redirect?bridgeIncome(policy,candidate,error):[bridgeBattle(policy,candidate,error,benefits)];
    for(const rescue of alternatives){
     if(!rescue||Date.now()>=deadline)break;
     tests++;
     try{trial=replay(rescue.candidate,cache.get(anchor),anchor);}
     catch(failure){
      rejected.bridge=(rejected.bridge||0)+1;
      if(redirect)failures.push({start,...rescue.detail,index:failure.index,reason:failure.message});
      continue;
     }
     if(improves(trial.score)&&(!winner||compareTuple(value(trial.score),value(winner.score))>0))
      winner={candidate:rescue.candidate,edit:{...edit,bridge:rescue.detail},score:trial.score};
    }
    continue;
   }
   if(!improves(trial.score))continue;
   if(!winner||compareTuple(value(trial.score),value(winner.score))>0)
    winner={candidate,edit,score:trial.score};
   if(timing)break;
  }
  if(winner){
   repairs.push({...winner.edit,start,loss:events[start].loss,before:best.score,score:winner.score});
   plan=winner.candidate;best=refresh(anchor);accepted++;
  }
  if(Date.now()-lastSave>15000){
   write(path.join(out,'PROGRESS.json'),{mode:redirect?'redirect':allocation?'allocation':'timing',start,tests,accepted,baseline,best:best.score});
   write(path.join(out,'CHECKPOINT.json'),{plan,score:best.score});
   lastSave=Date.now();
  }
 }
 best=replay(plan,seed,0);
}else if(args.includes('--reorder')){
 const cache=new Map();
 replay(plan,seed,0,cache);
 for(let start=plan.length-4;start>=1&&Date.now()<deadline;start--){
  const floor=plan[start-1].floor;
  if(!floor)continue;
  const local=plan[start].floor===floor;
  const anchor=start-start%12,base=cache.get(anchor);
  for(const [next,end] of reorderWindows(start,floor,local)){
   if(Date.now()>=deadline)break;
   const candidate=plan.slice();
   candidate.splice(start,0,...candidate.splice(next,end-next));
   tests++;
   try{
    const old=replay(plan,base,anchor,null,end+1);
    const trial=replay(candidate,base,anchor,null,end+1);
    if(trial.moves<old.moves&&stateKey(trial.game)===stateKey(old.game)){
     plan=candidate;accepted++;
     break;
    }
   }catch(error){rejected.illegal=(rejected.illegal||0)+1;}
  }
  if(Date.now()-lastSave>15000){
   write(path.join(out,'PROGRESS.json'),{mode:'reorder',start,tests,accepted});
   write(path.join(out,'CHECKPOINT.json'),{plan});
   lastSave=Date.now();
  }
 }
 best=replay(plan,seed,0);
 if(best.score.moves>baseline.moves)throw Error('Reordering increased movement');
}else for(const mode of ['visit','pocket','single']){
 const cache=new Map();
 replay(plan,seed,0,cache);
 for(let end=plan.length;end>0&&Date.now()<deadline;){
  let start=end-1;
  if(mode==='visit')while(start&&plan[start-1].floor===plan[end-1].floor)start--;
  if(mode==='pocket')while(start&&plan[start-1].floor===plan[end-1].floor&&
   plan[start].kind==='interact'&&!['door','event','stair'].includes(plan[start].category))start--;
  const segment=plan.slice(start,end);
  end=start;
  if(mode==='pocket'&&(segment.length===1||!segment.some(action=>action.category==='fight')))continue;
  if(segment.some(action=>action.category==='stair'||
   (action.kind!=='interact'&&!(resourceGoal&&action.kind==='shop'))))continue;
  if(mode==='single'&&!resourceGoal&&goal!=='min_moves'&&!segment.some(action=>action.category==='fight'))continue;
  const candidate=plan.slice(0,start).concat(plan.slice(start+segment.length));
  const anchor=start-start%12;
  const action=segment[0];
  const trace=mode==='single'&&action.category==='fight'?
   {id:action.id,floor:action.floor,x:action.x,y:action.y,before:best.score}:null;
  tests++;
  try{
   const trial=replay(candidate,cache.get(anchor),anchor,null,candidate.length,true);
   if(trace)trace.direct=trial.score;
   if(improves(trial.score,{mode,start,removed:segment.map(action=>action.id)})){
    plan=candidate;best=trial;accepted++;
   }
  }catch(error){
   const reason=error.message.split(' ')[0];
   rejected[reason]=(rejected[reason]||0)+1;
   if(trace){
    const blocked=candidate[error.index];
    trace.failure={reason:error.message,offset:error.index==null?null:error.index-start,kind:blocked?.kind,id:blocked?.id,
     hp:error.before?.hp,money:error.before?.money};
   }
   replaceIncome(error,candidate,anchor,cache.get(anchor),segment,trace);
  }
  if(trace)deletions.push({...trace,accepted:best.score!==trace.before,after:best.score});
  if(Date.now()-lastSave>15000){
   write(path.join(out,'PROGRESS.json'),{mode,end,tests,accepted,baseline,best:best.score});
   write(path.join(out,'CHECKPOINT.json'),{plan,score:best.score});
   lastSave=Date.now();
  }
 }
}
const budgetReached=Date.now()>=deadline;
if(deletions.length)write(path.join(out,'DELETIONS.json'),deletions);
if(failures.length)write(path.join(out,'FAILURES.json'),failures);
const {route}=navigate(policy,plan,best.game);
const report={id,source,branch,goal,blocks,timing,allocation,bridge,redirect,incomePolicy,comparisons,budgetReached,baseline,score:best.score,tests,accepted,rejected,repairs,reapproaches,blockedSkips,
 elapsed:(Date.now()-started)/1000,routeSHA256:crypto.createHash('sha256').update(JSON.stringify(route)).digest('hex')};
write(path.join(out,'route.h5route.json'),route);
write(path.join(out,'RESULT.json'),{...report,checkpoint:{state:snapshot(best.game),plan}});
write(path.join(process.env.MOTA_CONTROL,id+'-RESULT.json'),report);
write(path.join(out,'COMPLETE.json'),report);
