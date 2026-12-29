'use strict';
const {expandAccess}=require('./strategy');

function* equipmentWindows(policy,plan,start,game){
 const floor=plan[start].floor;
 let end=start;
 while(end<plan.length&&plan[end].floor===floor)end++;
 const tool=plan.findIndex((action,index)=>index>=start&&index<end&&action.item==='centerFly');
 if(tool<0||!game.items.centerFly)return;
 const access=policy.nav.computeFrontier(game,{allowZoneDmg:false});
 const highest=Math.max(...Object.keys(access.reachable).map(name=>policy.nav.FLOOR_IDX[name]));
 const graph=policy.growthPotential(game,access,highest);
 const options=policy.choices(game,[]);
 for(const target of graph.allTargets.filter(entry=>entry.slot!=null)){
  const matches=action=>action.floor===target.fid&&action.x===target.x&&action.y===target.y&&action.id===target.id;
  if(plan.some(matches))continue;
  const first=target.first;
  for(const action of options){
   if(action.floor!==first.fid||action.x!==first.x||action.y!==first.y||action.choices?.length)continue;
   const after=game.clone(false),steps=[action];
   try{
    policy.apply(after,action);
    if(!policy.valid(game,after))continue;
    if(!matches(action)){
     const pickup=policy.choices(after,[]).find(matches);
     if(!pickup)continue;
     policy.apply(after,pickup);
     steps.push(pickup);
    }
   }catch{continue;}
   if(!policy.valid(game,after)||after.atk+after.def<=game.atk+game.def)continue;
   const routes=policy.nav.computeFrontier(after,{allowZoneDmg:false}).reachable;
   if(!Object.keys(access.reachable).some(name=>routes[name]&&name!==target.fid)){
    const exit=expandAccess(policy,{game:after},12);
    if(!exit.added?.some(name=>access.reachable[name]))continue;
    steps.push(...exit.tail);
   }
   for(let stop=tool+1;stop<=end;stop++){
    const candidate=plan.slice(0,start).concat(steps,plan.slice(stop));
    yield {candidate,kind:'equipment-detour',item:target.id,stop,inserted:steps.length};
   }
  }
 }
}

function* deferHealing(plan,events,start){
 if(!events[start].heal||plan[start].kind!=='interact')return;
 let crossed=false,attempts=0;
 for(let next=start+1;next<plan.length-1&&attempts<5;next++){
  const event=events[next];
  if(!crossed&&event.hp<=events[start].heal)return;
  crossed=crossed||event.scales;
  if(!crossed||!(event.scales||event.immune||plan[next].floor!==plan[next+1].floor||events[next+1].heal))continue;
  const candidate=plan.slice();
  candidate.splice(next,0,...candidate.splice(start,1));
  attempts++;
  yield {candidate,kind:'defer-heal',next,size:1};
  if(event.immune)return;
 }
}

function* timingWindows(plan,events,start){
 yield* deferHealing(plan,events,start);
 if(!events[start].loss)return;
 let upgrades=0;
 for(let next=start+1;next<plan.length-1&&upgrades<4;next++){
  if(!events[next].gain)continue;
  upgrades++;
  const candidate=plan.slice();
  candidate.splice(next,0,...candidate.splice(start,1));
  yield {candidate,kind:'delay-cost',next,size:1};
  let first=next;
  while(first>start+1&&next-first<3&&plan[first-1].floor===plan[next].floor)first--;
  for(const begin of new Set([next,first])){
   if(begin===start+1)continue;
   const earlier=plan.slice();
   earlier.splice(start,0,...earlier.splice(begin,next-begin+1));
   yield {candidate:earlier,kind:'advance-growth',next,size:next-begin+1};
  }
 }
}

function* purchaseWindows(plan,start,choices){
 const purchase=plan[start];
 if(purchase.kind!=='shop'||purchase.choices?.length!==2)return;
 const variants=action=>[null,...choices.map((category,index)=>({
  ...action,category,choices:[index,action.choices[1]]
 }))].filter(option=>option?.category!==action.category);
 for(const replacement of variants(purchase)){
  const first=plan.slice();
  first.splice(start,1,...(replacement?[replacement]:[]));
  const choice=replacement?.category||'skip';
  yield {candidate:first,kind:'purchase',choice};
  for(let next=start+1;next<plan.length;next++){
   const other=plan[next];
   if(other.kind!=='shop'||other.choices?.length!==2)continue;
   for(const option of variants(other)){
    const candidate=first.slice();
    candidate.splice(next-Number(!replacement),1,...(option?[option]:[]));
    yield {candidate,kind:'purchase-pair',choice,next,second:option?.category||'skip'};
   }
  }
 }
}

function keySale(policy,game,actions,needed){
 if(!game.items.yellowKey)return null;
 let best=null;
 for(const action of actions){
  if(action.category!=='event'||!action.choices?.length)continue;
  const after=game.clone(false);
  try{policy.apply(after,action);}catch{continue;}
  const sold=game.items.yellowKey-after.items.yellowKey,income=after.money-game.money;
  if(!policy.valid(game,after)||sold<=0||income<needed)continue;
  if(!best||sold<best.sold)best={sold,income,action};
 }
 return best;
}

function* bridgeIncome(policy,plan,failure){
 const {before,index}=failure;
 const shortage=failure.message.match(/have (\d+), need (\d+)/i);
 if(!before||!shortage)return;
 const needed=Number(shortage[2])-Number(shortage[1]);
 const site=action=>`${action.floor}:${action.x},${action.y}`;
 const scheduled=new Map();
 for(let next=index+1;next<plan.length;next++)if(plan[next].category==='fight')scheduled.set(site(plan[next]),next);
 const actions=policy.choices(before,[]);
 const sale=keySale(policy,before,actions,needed);
 if(sale){
  const candidate=plan.slice();
  candidate.splice(index,0,sale.action);
  yield {candidate,detail:{needed,sold:sale.sold,income:sale.income}};
 }
 const fights=actions.filter(action=>action.category==='fight'&&!action.choices.length&&
  before.getEnemyDamage(action.id)<before.hp&&before.enemys[action.id].money>=needed);
 fights.sort((left,right)=>before.getEnemyDamage(left.id)-before.getEnemyDamage(right.id)||
  Number(scheduled.has(site(right)))-Number(scheduled.has(site(left))));
 for(const fight of fights.slice(0,6)){
  const candidate=plan.slice(),future=scheduled.get(site(fight));
  if(future!==undefined)candidate.splice(future,1);
  candidate.splice(index,0,fight);
  yield {candidate,detail:{needed,added:fight.id,advanced:future!==undefined}};
 }
}

function* restockKey(policy,plan,failure){
 const {before,index}=failure;
 const missing=failure.message.match(/^No (\w+Key) at /)?.[1];
 if(!missing||!before)return;
 const choices=policy.choices(before,[]);
 const doors=choices.filter(action=>action.category==='door'&&action.id.replace(/Door$/,'Key')!==missing);
 const same=(left,right)=>left.floor===right.floor&&left.x===right.x&&left.y===right.y;
 let tried=0;
 for(const door of [null,...doors]){
  const game=before.clone(false);
  if(door){
   try{policy.apply(game,door);}catch{continue;}
   if(!policy.valid(before,game))continue;
  }
  const options=door?policy.choices(game,[]):choices;
  for(const pickup of options.filter(action=>action.id===missing)){
   if(door&&choices.some(action=>same(action,pickup)))continue;
   const steps=door?[door,pickup]:[pickup];
   const rest=plan.slice(index).filter(action=>!steps.some(step=>same(action,step)&&action.id===step.id));
   yield {candidate:plan.slice(0,index).concat(steps,rest),key:missing,door:door?.id};
   if(++tried>=3)return;
  }
 }
}

function earlyHealing(plan,index){
 const drink=plan.findIndex(action=>action.item==='superPotion');
 if(drink<=index||plan[index]?.category!=='fight')return null;
 const healing=plan.slice(index,drink).filter(action=>action.macro?.priority==='find-healing');
 const moved=new Set([...healing,plan[drink]]);
 const candidate=plan.filter((action,step)=>step<index||step>drink||!moved.has(action));
 candidate.splice(index,0,...healing,plan[drink]);
 return candidate;
}

function bridgeBattle(policy,plan,failure,benefits){
 const {before,index}=failure;
 if(!before||plan[index]?.category!=='fight')return null;
 const enemy=plan[index].id,damage=before.getEnemyDamage(enemy);
 if(!Number.isFinite(damage)||damage<before.hp)return null;
 const {frontier}=policy.nav.computeFrontier(before,{allowZoneDmg:false});
 const reachable=new Set(frontier.map(point=>`${point.fid}:${point.x},${point.y}`));
 const options=[];
 for(let next=index+1;next<plan.length;next++){
  const action=plan[next];
  if(!benefits.has(action)||action.kind==='shop')continue;
  if(action.kind==='interact'&&!reachable.has(`${action.floor}:${action.x},${action.y}`))continue;
  const after=before.clone(false);
  try{policy.apply(after,action);}catch{continue;}
  if(!policy.valid(before,after)||after.flags.won)continue;
  const reserve=after.hp-after.getEnemyDamage(enemy);
  if(reserve>0)options.push({next,reserve});
  if(options.length>=3)break;
 }
 if(!options.length)return null;
 const {next}=options.sort((left,right)=>right.reserve-left.reserve)[0];
 const candidate=plan.slice();
 candidate.splice(index,0,...candidate.splice(next,1));
 return {candidate,detail:{deficit:damage-before.hp+1,advanced:next-index,category:plan[next].category}};
}

module.exports={timingWindows,purchaseWindows,bridgeBattle,equipmentWindows,bridgeIncome,keySale,earlyHealing,restockKey};
