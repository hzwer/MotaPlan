'use strict';
const {purchases,select,summarize,frontier,expandAccess,milestones}=require('./strategy');

function options(game,action,flexible,menu){
 const {statisticalIntent,lookahead,macro,...base}=action;
 if(menu)return Array.from({length:game.items.yellowKey+1},(_,count)=>[count,count?
  {...base,choices:[...Array(count).fill(menu.unit),menu.exit]}:null]);
 const count=game.flags.times1,cost=20+10*(count+1)*count;
 const choices=flexible?[['skip',null]]:[];
 if(game.money>=cost)for(const [index,category] of purchases.entries()){
  choices.push([flexible?category:index,{...base,category,cost,choices:[index,3]}]);
 }
 return choices;
}

function upgradeShop(policy,game,action){
 const better=new Set(Object.keys(policy.shops).filter(site=>policy.shops[site]>action.ratio)
  .map(site=>site.split(':')[0]));
 if(!better.size||game.money<20+10*game.flags.times1*(game.flags.times1+1))return [];
 const choices=policy.choices(game,[]),result=[];
 const doors=choices.filter(option=>option.category==='door'&&better.has(option.floor)&&!option.choices.length);
 for(const door of [null,...doors]){
  const after=game.clone(false);
  if(door){
   try{policy.applySearch(after,door);}catch{continue;}
   if(!policy.valid(game,after))continue;
  }
  const shops=(door?policy.choices(after,[]):choices).filter(option=>option.kind==='shop'&&option.ratio>action.ratio);
  for(const shop of shops){
   if(shop.category==='hp')continue;
   result.push([`${shop.category}*${shop.ratio}${door?':unlock':''}`,door?[door,shop]:shop]);
  }
  if(!door&&shops.length)break;
 }
 return result;
}

function lastVisitOptions(policy,game,depth=0){
 const actions=policy.choices(game,[]);
 const shop=actions.filter(action=>action.kind==='shop').sort((left,right)=>right.ratio-left.ratio)[0];
 const choices=shop?options(game,shop,true):[['skip',null]];
 for(const action of actions){
  if(action.category!=='event')continue;
  const script=policy.engine.FLOORS_BASE[action.floor].events?.[`${action.x},${action.y}`];
  if(!JSON.stringify(script||{}).includes('item:yellowKey'))continue;
  if(action.choices?.length){
   if(!game.items.yellowKey||!policy.repeatMenu(script))continue;
   const after=game.clone(false);
   try{policy.applySearch(after,action);}catch{continue;}
   const sold=game.items.yellowKey-after.items.yellowKey;
   if(sold>0&&after.money>game.money)choices.push([`sell-keys:${sold}`,action]);
   continue;
  }
  const menu=policy.repeatMenu(script?.data?.flatMap(entry=>entry.true||[]));
  const buy=menu?.choices.findIndex(choice=>JSON.stringify(choice.action).includes('item:yellowKey'));
  if(!(buy>=0))continue;
  const probe=game.clone(false);
  policy.applySearch(probe,action);
  const opened=probe.getBlockInfo(action.x,action.y,action.floor);
  const sale={...action,id:opened?.id,choices:[buy,menu.exit]};
  const steps=[action];
  while(probe.money>0){
   const before=probe.money,keys=probe.items.yellowKey;
   try{policy.applySearch(probe,sale);}catch{break;}
   if(probe.money>=before||probe.items.yellowKey<=keys)break;
   steps.push(sale);
   choices.push(['buy-keys:'+ (probe.items.yellowKey-game.items.yellowKey),steps.slice()]);
  }
 }
 let wave=[{game,steps:[]}];
 for(let round=0;round<depth&&wave.length;round++){
  const pool=[];
  for(const row of wave){
   const visits=policy.choices(row.game,[]).filter(action=>['door','fight','collect','potion'].includes(action.category));
   for(const visit of [null,...visits]){
    const after=row.game.clone(false),steps=visit?[visit]:[];
    try{
     if(visit)policy.apply(after,visit);
     policy.freeClosure(after,steps,!visit);
    }catch{continue;}
    if(!steps.length||!policy.valid(row.game,after)||after.flags.won)continue;
    if(!['money','hp','atk','def'].some(field=>after[field]>row.game[field])&&
       after.items.yellowKey<=row.game.items.yellowKey)continue;
    pool.push({game:after,steps:row.steps.concat(steps)});
   }
  }
  wave=pool.length?[...new Set(Object.values(select(pool)))]:[];
  for(const row of round===0?pool:wave)for(const [label,extra] of lastVisitOptions(policy,row.game))
   choices.push([`collect:${round+1}:${choices.length}:${label}`,row.steps.concat(extra||[])]);
 }
 return choices;
}

module.exports=function allocate(policy,plan,{window,flexible,rounds,enter,harvest},progress){
 const {baseline,events}=milestones(policy,plan);
 const positions=events.filter(event=>event.reason==='shop').map(event=>event.index).slice(-window);
 if(!positions.length||positions.length>12)throw Error('Expected 1..12 purchases');
 const first=positions[0],menus=new Map(),exits=new Set([plan.length]);
 const lastVisit=flexible&&baseline.won?plan.findLastIndex(action=>action.macro?.priority==='portal'):-1;
 if(lastVisit>=first)positions.push(lastVisit);
 if(flexible){
  const highest=Math.max(...plan.map(action=>policy.nav.FLOOR_IDX[action.floor]??-1));
  const arrival=plan.findIndex(action=>policy.nav.FLOOR_IDX[action.floor]===highest);
  for(let index=first;index<plan.length;index++){
   const action=plan[index];
   if(rounds&&index>arrival&&(index===arrival+1||action.kind==='shop'||
      action.id==='yellowDoor'&&plan[index-1].id!=='yellowDoor'))exits.add(index);
   if(action.category!=='event'||!action.choices?.length)continue;
   const menu=policy.repeatMenu(policy.engine.FLOORS_BASE[action.floor].events?.[`${action.x},${action.y}`]);
   const unit=menu?.choices.findIndex(choice=>/item:yellowKey>=1\b/.test(JSON.stringify(choice.action)));
   if(unit>=0){menus.set(index,{unit,exit:menu.exit});positions.push(index);}
  }
  positions.sort((left,right)=>left-right);
 }
 const initial=new policy.engine.MotaGame(false);
 for(const action of plan.slice(0,first))policy.applySearch(initial,action);
 let rows=[{game:initial,choices:[],count:1,actions:[]}],rejected=0,simulated=0;
 const reports=[],candidates=[],cuts=[...new Set([...positions,...exits])].sort((left,right)=>left-right);
 let lastUpdate=0;
 for(const [slot,start] of cuts.slice(0,-1).entries()){
  const end=cuts[slot+1],unique=new Map(),decision=positions.includes(start);
  for(const [completed,row] of rows.entries()){
   if(Date.now()-lastUpdate>=10000){
    progress({start,end,completed,total:rows.length,distinct:unique.size,simulated,rejected});
    lastUpdate=Date.now();
   }
   const finalShop=start===lastVisit;
   const variants=finalShop?lastVisitOptions(policy,row.game,harvest):
    decision?options(row.game,plan[start],flexible,menus.get(start)):[[null,plan[start]]];
   if(flexible&&baseline.won&&!finalShop&&decision&&plan[start].kind==='shop')
    variants.push(...upgradeShop(policy,row.game,plan[start]));
   for(const [choice,replacement] of variants){
    const game=row.game.clone(false),actions=plan.slice(finalShop?start:start+1,end);
    if(replacement)actions.unshift(...[].concat(replacement));
    try{
     for(const action of actions){
      if(game.flags.won)throw Error('Post-victory action');
      simulated++;policy.applySearch(game,action);
      if(game.hp<=0||game.flags.won&&!game.flags.TE)throw Error('Invalid outcome');
     }
    }catch(error){
     if(!/Cannot defeat|insufficient|not enough|No .*Key|Invalid outcome|Post-victory|dead|died|damage/i.test(error.message))throw error;
     rejected+=row.count*(flexible?1:purchases.length**(positions.length-slot-1));continue;
    }
    const key=policy.key(game)+JSON.stringify([game.hp,game.floorId,game.x,game.y,game.dir]);
    const same=unique.get(key);
    if(same)same.count+=row.count;
    else unique.set(key,{game,stop:end,count:row.count,actions:row.actions.concat(actions),
     choices:decision?[...row.choices,choice]:row.choices});
   }
  }
  rows=[...unique.values()];
  if(!rows.length)throw Error('Baseline lost in allocation');
  if(exits.has(end))candidates.push(...rows);
  if(!flexible||exits.has(end)){
   const report={step:end,distinct:rows.length,simulated,rejected};
   if(flexible)report.shortlist=rows.length;
   else report.best=Object.fromEntries(Object.entries(select(rows)).map(([goal,row])=>
    [goal,{choices:row.choices,state:summarize(row.game)}]));
   reports.push(report);progress(report);
  }
 }
 const surviving=rows.reduce((sum,row)=>sum+row.count,0);
 if(!flexible&&surviving+rejected!==purchases.length**positions.length)throw Error('Incomplete allocation count');
 const alternatives=flexible?candidates:frontier(rows),attempts=[],stages=[];
 let wave=alternatives;
 for(let round=1;round<=rounds;round++){
  const successes=[];
  for(const row of wave){
   const trial=expandAccess(policy,row,32,enter);
   trial.tail=(row.tail||[]).concat(trial.tail);
   if(trial.reason==='expanded')successes.push(trial);
   attempts.push({round,stop:row.stop,choices:row.choices,state:summarize(trial.game),reason:trial.reason,
    added:trial.added,barrier:trial.barrier,tail:trial.tail.map(action=>[action.category,action.macro.damage])});
   progress({round,attempts:attempts.length,successes:successes.length,wave:wave.length});
  }
  stages.push({round,tried:wave.length,passed:successes.length});
  if(!successes.length)break;
  rows=wave=successes;
 }
 const report={baseline,events,positions,steps:plan.length,reports,simulated,attempts};
 if(flexible){
  if(rounds&&!stages[0]?.passed)throw Error('No viable economic branch');
  if(!rounds)report.pareto=frontier(rows).map(row=>({choices:row.choices,state:summarize(row.game)}));
  report.economy={stages,simulated,failed:rejected};
 }else Object.assign(report,{surviving,rejected,pareto:alternatives.map(row=>({choices:row.choices,state:summarize(row.game)}))});
 return {rows,report,actions:row=>plan.slice(0,first).concat(row.actions,row.tail||[])};
};

function fetchTool(policy,game,item){
 const steps=[];
 for(let limit=0;limit<24&&!game.items[item];limit++){
  const frontier=policy.nav.computeFrontier(game,{allowZoneDmg:false});
  const highest=Math.max(...Object.keys(frontier.reachable).map(floor=>policy.nav.FLOOR_IDX[floor]));
  const graph=policy.growthPotential(game,frontier,highest);
  const target=graph.routes.find(route=>route.id===item);
  if(!target)return null;
  const point=target.first;
  const action=policy.choices(game,[]).find(option=>option.kind==='interact'&&!option.choices.length&&
   option.floor===point.fid&&option.x===point.x&&option.y===point.y);
  if(!action)return null;
  const before=game.clone(false);
  try{policy.apply(game,action);}catch{return null;}
  if(!policy.valid(before,game)||policy.progressKey(before)===policy.progressKey(game))return null;
  steps.push(action);
 }
 return game.items[item]?steps:null;
}

module.exports.omitTrade=function(policy,{plan,state},progress,saveKeys=false,retime=false,sellLess=false,masterKey=false){
 const deals=plan.flatMap((action,index)=>{
  if(action.id!=='trader')return [];
  const trade=policy.engine.TRADERS[Number(action.floor.slice(2))];
  return trade?.give.blueKey?[{index,cost:trade.cost}]:[];
 });
 const deal=retime?{event:'buff'}:saveKeys?{index:plan.length,door:'yellowDoor'}:deals.sort((left,right)=>right.cost-left.cost)[0];
 if(!deal)throw Error('No blue key trade');
 const attempts=[],rows=[],initial=new policy.engine.MotaGame(false);
 function* detours(start,end){
  yield [start+1,[]];
  if(end>start+1)yield [end,[]];
  const tool=plan[start+1];
  if(start<=deal.index||tool?.item!=='centerFly')return;
  const before=initial.clone(false);
  for(const action of plan.slice(deal.index+1,start))policy.apply(before,action);
  const flights=policy.options(before,{toolFloors:new Set([tool.floor]),allowedTools:new Set([tool.item])});
  for(const flight of flights.filter(action=>action.item===tool.item)){
   const landing=before.clone(false);
   try{policy.apply(landing,flight);}catch{continue;}
   yield [start+2,[flight]];
   for(const action of policy.choices(landing,[])){
    if(action.floor===tool.floor&&action.category==='fight')yield [start+2,[flight,action]];
   }
  }
 }
 const equipment=actions=>actions.filter(action=>policy.itemDefs[action.id]?.equip).map(action=>action.id);
 const required=JSON.stringify(equipment(plan));
 const repair=!saveKeys&&!retime&&!state.flags.won;
 if(repair)policy.explicitHazards=true;
 function evaluate(game,actions,choices,step){
  try{
   if(JSON.stringify(equipment(actions))!==required)throw Error('Equipment changed');
   for(;step<actions.length;step++){
    if(game.flags.won)throw Error('Post-victory action');
    const before=game.clone(false);
    try{policy.apply(game,actions[step]);}catch(error){
     if(!repair)throw error;
     const action=actions[step];
     if(action.floor===plan[choices[0]].floor&&['collect','potion','fight','door'].includes(action.category)&&
        /not reachable/.test(error.message)&&!policy.itemDefs[action.id]?.equip){
      game=before;actions.splice(step--,1);continue;
     }
     if(action.id!=='blueDoor'||!error.message.includes('No blueKey')||choices.includes('replan'))throw error;
     const tail=[];
     let node=before;
     for(let depth=0;depth<6&&node.floorId!==state.floor;depth++){
      const trial=expandAccess(policy,{game:node},32,true);
      if(trial.reason!=='expanded')throw Error('Replan: '+trial.reason);
      tail.push(...trial.tail);node=trial.game;
     }
     if(node.floorId!==state.floor)throw Error('Replan did not reach checkpoint');
     actions.splice(step,actions.length-step,...tail);
     choices.push('replan');game=before;step--;continue;
    }
    if(!policy.valid(before,game))throw Error('Invalid transition');
   }
   if(JSON.stringify(equipment(actions))!==required)throw Error('Equipment changed by replan');
   if(game.floorId!==state.floor||game.flags.times1!==state.purchases||
      JSON.stringify(game.flags)!==JSON.stringify(state.flags))throw Error('Story or purchase count changed');
   if(saveKeys&&game.items.yellowKey<=state.items.yellowKey)throw Error('No net key gain');
   rows.push({game,choices,plan:actions});
   attempts.push({choices,reason:'expanded',state:summarize(game)});
  }catch(error){
   attempts.push({choices,step,reason:'rejected',error:error.message});
   const advances=choices.filter(value=>value==='early-income').length;
   if(saveKeys&&/insufficient gold|not enough gold for trader/i.test(error.message)&&advances<(sellLess?2:1)){
    const purchase=actions[step];
    const needed=(purchase.kind==='shop'?purchase.cost:policy.engine.TRADERS[Number(purchase.floor.slice(2))].cost)-game.money;
    if(sellLess&&!choices.includes('defer')){
     const probe=game.clone(false);
     for(let index=step+1;index<actions.length&&actions[index].kind!=='shop';index++){
      try{policy.apply(probe,actions[index]);}catch{break;}
      if(probe.flags.won||probe.hp<=0)break;
      if(probe.money-game.money<needed){
       if(actions[index].category!=='potion'||probe.hp<=game.hp)continue;
      }else{
       try{policy.apply(probe.clone(false),purchase);}catch{continue;}
      }
      const later=actions.slice();
      later.splice(index,0,...later.splice(step,1));
      evaluate(new policy.engine.MotaGame(false),later,[...choices,'defer',index-step],0);
      if(probe.money-game.money>=needed)break;
     }
    }
    const minimum=sellLess?1:needed;
    for(const [index,fight] of actions.entries()){
     if(index<=step||fight.category!=='fight'||game.getEnemyDamage(fight.id)>=game.hp||
        game.enemys[fight.id].money<minimum||game.getBlockInfo(fight.x,fight.y,fight.floor)?.id!==fight.id)continue;
     const probe=game.clone(false);
     try{policy.apply(probe,fight);}catch{continue;}
     if(probe.money-game.money<minimum||!policy.valid(game,probe))continue;
     const earlier=actions.slice();
     earlier.splice(step,0,...earlier.splice(index,1));
     evaluate(new policy.engine.MotaGame(false),earlier,[...choices,'early-income',index],0);
    }
   }
   if((saveKeys||retime)&&!choices.includes('early-heal')&&error.message.startsWith('Cannot defeat')){
    const earlier=require('./timing').earlyHealing(actions,step);
    if(earlier)evaluate(new policy.engine.MotaGame(false),earlier,[...choices,'early-heal'],0);
   }
  }
  progress({tested:attempts.length,accepted:rows.length});
 }
 if(retime){
  const start=plan.findIndex(action=>policy.buffSources.some(site=>
   site.fid===action.floor&&site.x===action.x&&site.y===action.y));
  if(start<0)throw Error('No stat blessing in plan');
  for(const action of plan.slice(0,start))policy.apply(initial,action);
  for(let end=start+2;end<plan.length;end++){
   const next=plan[end];
   if(next.kind!=='shop'&&next.category!=='fight'&&!next.item&&next.macro?.priority!=='portal')continue;
   const actions=plan.slice();
   actions.splice(end-1,0,...actions.splice(start,1));
   evaluate(initial.clone(false),actions,[start,end],start);
  }
  return {rows,actions:row=>row.plan,report:{deal,attempts,baseline:state}};
 }
 for(let start=0;start<plan.length;start++){
  if(masterKey&&plan[start].id==='blueDoor'&&initial.items.blueKey&&initial.items.yellowKey){
   const game=initial.clone(false),detour=fetchTool(policy,game,'bigKey');
   if(detour){
    let end=start+1;
    while(end<plan.length&&plan[end].floor===plan[start].floor&&plan[end].category!=='door')end++;
    const counts=new Map();
    for(const action of plan.slice(start))if(action.id==='yellowDoor')counts.set(action.floor,(counts.get(action.floor)||0)+1);
    const floors=new Set([...counts].filter(([,count])=>count>1).map(([floor])=>floor));
    const uses=policy.options(game,{toolFloors:floors,allowedTools:new Set(['bigKey'])});
    for(const use of uses.filter(action=>action.item==='bigKey'))for(const stop of new Set([start,start+1,end])){
     const rest=plan.slice(stop).filter(action=>action.floor!==use.floor||action.id!=='yellowDoor');
     evaluate(initial.clone(false),plan.slice(0,start).concat(detour,use,rest),[start,stop,use.floor],start);
    }
   }
  }
  if(sellLess&&plan[start].category==='event'&&plan[start].choices?.length){
   const action=plan[start],menu=policy.repeatMenu(policy.engine.FLOORS_BASE[action.floor].events?.[`${action.x},${action.y}`]);
   const unit=menu?.choices.findIndex(choice=>/item:yellowKey>=1\b/.test(JSON.stringify(choice.action)));
   if(unit>=0&&action.choices.at(-1)===menu.exit&&action.choices.slice(0,-1).every(choice=>choice===unit)){
    const actions=plan.slice(),count=action.choices.length-1;
    if(count>1)actions[start]={...action,choices:action.choices.slice(1)};
    else actions.splice(start,1);
    evaluate(initial.clone(false),actions,[start,'sell-less',count],start);
   }
  }
  if(!masterKey&&!sellLess&&(start===deal.index||plan[start].id===(deal.door||'blueDoor'))){
   let end=start+1;
   while(end<plan.length&&plan[end].floor===plan[start].floor&&(!saveKeys||plan[end].category!=='door'))end++;
   for(const [stop,insert] of detours(start,start===deal.index?start+1:end)){
    const game=initial.clone(false),choices=[start,stop,deal.index,...insert.map(action=>[action.x,action.y])];
    const actions=plan.filter((_,index)=>index!==deal.index&&(index<start||index>=stop));
    if(insert.length)actions.splice(start-1,0,...insert);
    evaluate(game,actions,choices,Math.min(start,deal.index));
   }
  }
  if(start<deal.index)policy.apply(initial,plan[start]);
 }
 if(saveKeys&&!sellLess&&!masterKey&&rows.length>1){
  const cuts=rows.slice(0,6).map(row=>row.choices.slice(0,2));
  const prefix=new policy.engine.MotaGame(false);
  for(const action of plan.slice(0,cuts[0][0]))policy.apply(prefix,action);
  for(let mask=1;mask<2**cuts.length;mask++){
   const omit=cuts.filter((_,index)=>mask&(1<<index));
   if(omit.length<2||omit.some(([start],index)=>index&&start<omit[index-1][1]))continue;
   const actions=plan.filter((_,index)=>!omit.some(([start,end])=>start<=index&&index<end));
   evaluate(prefix.clone(false),actions,omit,cuts[0][0]);
  }
 }
 return {rows,actions:row=>row.plan,report:{deal,attempts,baseline:state}};
};
