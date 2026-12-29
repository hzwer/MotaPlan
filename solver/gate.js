'use strict';
const strategy=require('./strategy');
const {snapshot}=require('../agent');
const {scan,offerEnding}=require('./story');
const {wallDemand,escapeGap}=require('./diagnosis');
const utilities=['bigKey','upFly','downFly','bomb','earthquake'];
const placementTools=['earthquake','bigKey','upFly'];
const key=point=>`${point.fid||point.floor}:${point.x},${point.y}`;
function equipmentDetour(policy,game,item='pickaxe',trace){
 const reachable=policy.nav.computeFrontier(game,{allowZoneDmg:false}).reachable;
 const sources=item==='bomb'?[game.floorId]:Object.keys(reachable);
 const floors=new Set(sources.filter(floor=>game.maps[floor].some(row=>
  row.some(tile=>policy.itemDefs[policy.engine.MAPS[tile]?.id]?.equip))));
 let best=null;
 for(const action of policy.options(game,{toolFloors:floors,allowedTools:new Set([item])})){
  if(action.item!==item)continue;
  if(trace)trace.screened++;
  const after=game.clone(false),steps=[action];
  try{policy.apply(after,action);policy.freeClosure(after,steps,false,action.floor);}catch{continue;}
  if(!policy.valid(game,after))continue;
  if(item==='centerFly'&&after.items.bomb&&after.floorId===action.floor){
   const combo=equipmentDetour(policy,after,'bomb',trace);
   if(combo&&policy.valid(game,combo.after)&&combo.after.atk+combo.after.def>game.atk+game.def+(best?.gain||0))
    best={after:combo.after,steps:steps.concat(combo.steps),gain:combo.after.atk+combo.after.def-game.atk-game.def};
  }
  const gain=after.atk+after.def-game.atk-game.def;
  if(gain>(best?.gain||0))best={after,steps,gain};
 }
 return best;
}
function decide(context,game,style,visited){
 const {policy,triggers,rewards}=context;
 const fr=policy.nav.computeFrontier(game,{allowZoneDmg:false});
 const isolated=Object.keys(fr.reachable).length===1;
 const highest=Math.max(...Object.keys(fr.reachable).map(floor=>policy.nav.FLOOR_IDX[floor]));
 const seekTool=style==='tools'||style==='keep-red';
 const graph=policy.growthPotential(game,fr,highest,{reserveKey:style==='keep-red'?'redKey':null});
 const options=policy.choices(game,policy.nearestState(game));
 const index=new Map();
 for(const action of options)if(action.kind==='interact'&&!action.choices?.length)index.set(key(action),action);
 const scored=[];
 const reserve=(style==='reserve'||style==='unlock')&&!game.items.blueKey,finance=style==='fund-tool';
 let funding=Infinity,keep=0;
 function offer(target,base,reason){
  const route=graph.locate(target.fid,target.x,target.y);
  if(reason==='acquire-tool'&&route)context.trace?.push({item:target.id,at:game.floorId,reachable:Object.keys(fr.reachable).length,
   first:route.first,need:route.keysNeeded,available:[game.items.yellowKey,game.items.blueKey,game.items.redKey],
   action:index.get(key(route.first))?.id,obstacles:route.obstacles});
  if(!route||Object.entries(route.keysNeeded).some(([item,count])=>game.items[item]<count))return;
  const action=index.get(key(route.first))||strategy.crossing(policy,game,fr,route.first)[0];
  if(!action)return;
  const damage=route.barriers.reduce((sum,point)=>sum+(point.cls==='enemys'?game.getEnemyDamage(point.id):0),0);
  if(context.seekReward&&(reason==='battle-reward'?damage>=game.hp:route.keysNeeded.redKey>=game.items.redKey&&route.keysNeeded.redKey>0))return;
  const doors=Object.values(route.keysNeeded).reduce((sum,count)=>sum+count,0);
  if(finance&&doors&&!['key-supply','purchase-tool'].includes(reason))return;
  if(reserve&&doors&&reason!=='purchase-blue'&&reason!=='prepare-tool')return;
  if(style==='conserve'&&reason==='restore'&&route.keysNeeded.yellowKey&&target.id==='redPotion')return;
  const exposure=action.category==='hazard'?game.getTileCheckDamage(action.x,action.y,action.floor):0;
  const score=base-doors*12-(damage+exposure)/15-route.barriers.length;
  scored.push({action,score,reason,tool:reason==='acquire-tool'?target.id:undefined});
 }
 if(context.finish)offerEnding(context,game,{graph,isolated,offer,scored});
 for(const trigger of triggers){
  if(!game.eventsActive[trigger.fid]?.has(`${trigger.x},${trigger.y}`))continue;
  if(index.has(key(trigger)))offer(trigger,10000,'resolve-encounter');
  else if(game.items.redKey)offer(trigger,300,'reach-encounter');
 }
 if(context.seekReward&&game.getEnemyDamage('blackMagician')>=game.hp){
  if(game.items.superPotion)scored.push({action:{kind:'item',category:'water',item:'superPotion'},score:50,reason:'heal-before-battle'});
  else for(const source of context.healing)
   if(game.eventsActive[source.fid].has(`${source.x},${source.y}`))offer(source,140,'find-healing');
 }
 for(const site of rewards){
  if(!game.items.redKey&&game.getBlockInfo(site.x,site.y,site.fid)?.cls==='enemys')offer(site,78,'unlock-key-reward');
 }
 if(style==='unlock')for(const pattern of policy.patterns){
  if(!pattern.positive.every(clause=>policy.matches(game,pattern,clause)))continue;
  for(const clause of pattern.clauses)if(!policy.matches(game,pattern,clause))
   offer({...clause,fid:pattern.fid},500,'prepare-tool');
 }
 for(const target of graph.allTargets)offer(target,80+target.gain*4,'equipment-or-gem');
 const clusters=new Map();
 if(style==='supply'||finance)for(const target of graph.keys){
  const first=key(target.first);
  clusters.set(first,(clusters.get(first)||0)+1/(1+target.obstacles));
 }
 for(const target of graph.keys){
  if(style==='red'&&target.id==='redKey')offer(target,1000,'secure-red-key');
  const base=target.id==='redKey'?240:target.id==='blueKey'?90:55;
  offer(target,base+(finance?75:20)*(clusters.get(key(target.first))||0),'key-supply');
 }
 for(const target of graph.routes){
  if(context.seekReward&&target.id==='blackMagician')offer(target,2000,'battle-reward');
  if(seekTool&&utilities.includes(target.id))offer(target,500,'acquire-tool');
  if(isolated&&target.fid===game.floorId&&['upFloor','downFloor'].includes(target.id)&&
     (context.seekExit||game.flags.TE||game.isWalkablePassThrough(target.first.x,target.first.y,target.fid,true)))
   offer(target,style==='return'||context.seekExit||game.flags.TE?1000:25,'return-to-network');
  if(style==='dig'&&target.id==='pickaxe')offer(target,500,'prepare-tool');
  if(target.id==='trader'&&!game.tradersDone[`${target.fid}@${target.x},${target.y}`]){
   const trade=policy.engine.TRADERS[Number(target.fid.slice(2))];
   if(finance){
    if(trade&&utilities.some(item=>trade.give[item])){
     const route=graph.locate(target.fid,target.x,target.y);
     if(route&&Object.entries(route.keysNeeded).every(([item,count])=>game.items[item]>=count)){
      funding=trade.cost;keep=route.keysNeeded.yellowKey;
      if(game.money>=funding)offer(target,2000,'purchase-tool');
     }
    }
    continue;
   }
   if(reserve&&trade?.give.blueKey&&index.has(key(target))){
    if(trade.cost<=game.money)offer(target,500,'purchase-blue');
    else funding=Math.min(funding,trade.cost);
   }
   if(!trade||trade.cost>game.money)continue;
   if(trade.give.redKey&&!game.items.redKey)offer(target,210,'purchase-gate-key');
   if(trade.give.yellowKey&&game.items.yellowKey<5)offer(target,100-trade.cost/30,'purchase-keys');
   if(trade.give.blueKey&&!game.items.blueKey)offer(target,80-trade.cost/30,'purchase-blue');
  }
  if(['redPotion','bluePotion'].includes(target.id))offer(target,finance?300:reserve||style==='hp'||style==='conserve'?140:game.hp<900?85:43,'restore');
  if((reserve||finance)&&target.cls==='enemys'&&index.has(key(target)))
   offer(target,game.enemys[target.id].money,'fund-trade');
  if(target.cls==='enemys'&&target.obstacles===0)offer(target,26,'free-income');
 }
 for(const action of options){
  if(context.seekExit&&action.kind==='interact'&&!action.choices?.length){
   const floor=policy.engine.FLOORS_BASE[action.floor],location=`${action.x},${action.y}`;
   if(floor.events?.[location]||floor.afterBattle?.[location]){
    const probe=game.clone(false);
    try{policy.applySearch(probe,action);}catch{continue;}
    if(probe.flags.f41_state>game.flags.f41_state||JSON.stringify(floor.afterBattle?.[location]||[]).includes('downFly'))
     scored.push({action,score:3000,reason:'unlock-exit'});
   }
  }
  if(Number.isFinite(funding)&&action.category==='event'&&action.choices?.length&&
     policy.repeatMenu(policy.engine.FLOORS_BASE[action.floor].events?.[`${action.x},${action.y}`])){
   const after=game.clone(false);
   try{policy.applySearch(after,action);}catch{continue;}
   const sold=game.items.yellowKey-after.items.yellowKey;
   if(sold>0&&after.money>=funding&&after.items.yellowKey>=keep)scored.push({action,score:400-sold,reason:'sell-for-trade'});
  }
  if(action.kind!=='shop'||!strategy.purchases.includes(style))continue;
  const score=action.category===style?80:action.category==='hp'?(game.hp<900?76:25):32;
  scored.push({action,score:score+action.ratio,reason:'prepare-'+action.category});
 }
 scored.sort((left,right)=>right.score-left.score);
 if(style==='tools'&&context.reservedTarget&&scored.some(entry=>entry.tool&&entry.tool!==context.reservedTarget&&entry.score>0))
  scored.sort((left,right)=>Number(left.tool===context.reservedTarget)-Number(right.tool===context.reservedTarget));
 const tested=new Set(),progress=policy.progressKey(game);
 for(const candidate of scored){
  const {action,score,reason}=candidate,signature=key(action)+action.category;
  if(tested.has(signature)||score<=0)continue;
  tested.add(signature);
  const after=game.clone(false);
  try{policy.applySearch(after,action);}catch{continue;}
  if(!policy.valid(game,after)||policy.progressKey(after)===progress)continue;
  if(action.category==='hazard'&&visited?.has(policy.key(after)))continue;
  if(reason!=='portal'&&action.category==='event'&&strategy.summarize(game).phase===strategy.summarize(after).phase){
   const preview=after.clone(false),pickups=[];
   policy.freeClosure(preview,pickups,false);
   const next=policy.nav.computeFrontier(preview,{allowZoneDmg:false});
   if(Object.keys(fr.reachable).some(floor=>!next.reachable[floor])){
    if(style==='def'&&preview.def>game.def){
     const exit=strategy.expandAccess(policy,{game:preview},12,false);
     if(exit.added?.some(floor=>fr.reachable[floor]))
      return {after:exit.game,action:{...action,macro:{priority:'gear-round-trip'}},follow:pickups.concat(exit.tail)};
    }
    context.trapped++;continue;
   }
  }
  return {after,tool:candidate.tool,action:{...action,macro:{priority:reason,score}}};
 }
 return null;
}
function supplyGaps(policy,game){
 const fr=policy.nav.computeFrontier(game,{allowZoneDmg:false});
 const highest=Math.max(...Object.keys(fr.reachable).map(floor=>policy.nav.FLOOR_IDX[floor]));
 const graph=policy.growthPotential(game,fr,highest,{ignoreKeyInventory:true});
 return graph.routes.filter(target=>policy.itemDefs[target.id]?.equip||
  ['blueKey','yellowKey','redKey',...utilities].includes(target.id))
  .map(target=>{
   const route=graph.locate(target.fid,target.x,target.y);
   return {item:target.id,floor:target.fid,keys:route.keysNeeded,first:route.first,
    damage:route.barriers.reduce((sum,tile)=>sum+(tile.cls==='enemys'?game.getEnemyDamage(tile.id):0),0)};
  });
}
function battleWindow(policy,game,enemy){
 const choices=policy.choices(game,[]);
 const fight=choices.find(action=>action.id===enemy&&!action.choices.length);
 if(!fight)return null;
 const boosts=choices.filter(action=>!action.choices?.length&&policy.buffSources.some(site=>key(site)===key(action)));
 let best=null;
 for(const buff of [null,...boosts]){
  const after=game.clone(false),steps=[];
  if(buff){
   try{policy.applySearch(after,buff);}catch{continue;}
   if(after.atk+after.def<=game.atk+game.def)continue;
   steps.push(buff);
  }
  const damage=after.getEnemyDamage(enemy);
  if(!(damage<after.hp))continue;
  try{policy.applySearch(after,fight);}catch{continue;}
  if(!policy.valid(game,after))continue;
  steps.push({...fight,macro:{priority:'battle-window',damage}});
  policy.freeClosure(after,steps,false);
  if(!best||after.hp>best.game.hp)best={game:after,steps};
 }
 return best;
}
function* reserveKeys(policy,plan){
 const pockets=[];
 for(const [start,action] of plan.entries()){
  if(action.id!=='yellowDoor'||action.macro?.priority!=='restore')continue;
  let end=start+1;
  while(plan[end]?.floor===action.floor&&plan[end].category!=='door')end++;
  const visit=plan.slice(start+1,end);
  if(visit.length&&visit.every(step=>step.category==='fight'||step.id==='redPotion'))
   pockets.push({start,end,cost:visit.filter(step=>step.id==='redPotion').length*policy.engine.FLOORS_BASE[action.floor].ratio});
 }
 pockets.sort((left,right)=>left.cost-right.cost);
 while(pockets.length){
  yield plan.filter((_,index)=>!pockets.some(({start,end})=>start<=index&&index<end));
  pockets.pop();
 }
}
module.exports=function search(policy,{goals,read,write,advance=false,required=[],finish=false,limit=Infinity,toolOrder='original'}){
const ordering=[],reservations=[],automatic=policy.reserveTool==='auto';
const summaries=[],solutions=[],partial=[],tools=[],seen=new Set(),context=scan(policy);
context.seekReward=required.includes('redKey');
context.seekExit=required.includes('downFly');
context.finish=finish;
const reserveFunds=goals.includes('money')?read('money').state.money:Infinity;
policy.explicitHazards=true;
for(const goal of goals){
 const checkpoint=read(goal),signature=JSON.stringify(checkpoint.plan);
 if(seen.has(signature))continue;
 seen.add(signature);
 let initial=new policy.engine.MotaGame(false);
 for(const action of checkpoint.plan)policy.applySearch(initial,action);
 if(JSON.stringify(snapshot(initial))!==JSON.stringify(checkpoint.state))throw Error('Checkpoint replay mismatch');
 if(automatic){
  policy.reserveTool=null;
  const gains=wallDemand(policy,initial);
  if(gains.length)policy.reserveTool='pickaxe';
  reservations.push({goal,gains,tool:policy.reserveTool});
 }
 if(context.seekExit)for(const lean of reserveKeys(policy,checkpoint.plan)){
  const trial=new policy.engine.MotaGame(false);
  try{
   for(const action of lean)policy.apply(trial,action);
   if(trial.items.yellowKey>initial.items.yellowKey&&trial.flags.times1===initial.flags.times1){
    checkpoint.plan=lean;initial=trial;break;
   }
  }catch(error){context.rejectedDetour=error.message;}
 }
 const origin=initial.clone(false);
 const initialStage=strategy.summarize(initial).phase;
 const prefix=[];
 if(!advance&&initial.items.upFly){
  const visited=new Set();
  while(Object.keys(policy.nav.computeFrontier(initial,{allowZoneDmg:false}).reachable).length===1){
   visited.add(policy.key(initial));
   const exit=decide(context,initial,'return',visited);
   if(exit?.action.macro.priority!=='return-to-network')break;
   prefix.push(exit.action);initial=exit.after;
  }
 }
 if(advance)policy.freeClosure(initial,prefix,false);
 const options=advance?policy.choices(initial,policy.nearestState(initial)):[];
 const potions=options.filter(action=>action.category==='potion');
 const shops=options.filter(action=>action.kind==='shop').sort((left,right)=>right.ratio-left.ratio);
 const plans=strategy.purchases.map(style=>({style,take:potions.length}));
 if(!advance)plans.push({style:'fund-tool',take:0});
 if(!advance&&!initial.items.redKey&&decide(context,initial,'red')?.action.macro.priority==='secure-red-key')
  plans.push({style:'red',take:0});
 if(!advance&&decide(context,initial,'tools')?.action.macro.priority==='acquire-tool')plans.push({style:'tools',take:0});
 if(!advance&&initial.items.redKey)plans.push({style:'keep-red',take:0});
 if(!advance&&initial.items.yellowKey)plans.push({style:'supply',take:0},{style:'conserve',take:0});
 if(advance){
  if(!shops.length)plans.length=0;
  if(initial.money>=reserveFunds)plans.push({style:'reserve',take:potions.length});
  if(['prepare-tool','purchase-blue'].includes(decide(context,initial,'unlock')?.action.macro.priority))
   plans.push({style:'unlock',take:potions.length});
  const limit=Math.min(4,potions.length);
  for(let index=0;index<=limit;index++)plans.push({style:'save',take:Math.round(index*potions.length/(limit||1))});
  if(policy.reserveTool!=='pickaxe'&&(initial.items.pickaxe||decide(context,initial,'dig')?.action.macro.priority==='prepare-tool'))
   plans.push(...plans.filter(plan=>plan.take===potions.length).map(plan=>({...plan,dig:true})));
 }
 const compareTool=!advance&&!finish&&placementTools.find(item=>initial.items[item]>0);
 const seekSnow=required.includes('snow')&&!initial.items.snow;
 context.reservedTarget=seekSnow&&!compareTool&&initial.items.redKey?
  decide(context,initial,'keep-red')?.tool:null;
 if(compareTool){
  const uses=policy.options(initial,{allowedTools:new Set([compareTool])}).filter(action=>action.item===compareTool);
  plans.length=0;
  if(toolOrder!=='original')uses.reverse();
  const rank=toolOrder==='effect'&&limit>0&&uses.length>=limit;
  for(const [index,use] of uses.entries()){
   const plan={style:'conserve',take:0,use,index};
   if(rank){
    const landing=initial.clone(false);
    policy.apply(landing,use);
    if(landing.items.bomb)plan.detour=equipmentDetour(policy,landing,'bomb');
    if(!plan.detour)policy.freeClosure(landing,[],false);
    const after=plan.detour?.after||landing;
    plan.gain=after.atk+after.def-initial.atk-initial.def;
   }
   plans.push(plan);
  }
  if(rank)plans.sort((left,right)=>right.gain-left.gain);
  ordering.push({tool:compareTool,uses:uses.length,screened:rank?uses.length:0,
   selected:plans.slice(0,limit-1).map(plan=>[plan.index,plan.gain??null])});
  plans.unshift({style:'conserve',take:0});
 }else if(seekSnow&&toolOrder==='effect'){
  let gear=null;
  for(const tool of ['pickaxe','centerFly']){
   if(!initial.items[tool])continue;
   const trace={tool,screened:0};
   const candidate=equipmentDetour(policy,initial,tool,trace);
   trace.gain=candidate?.gain||0;
   ordering.push(trace);
   if(trace.gain>(gear?.gain||0))gear=candidate;
  }
  if(gear)plans.splice(Math.min(plans.length,limit-1),0,{style:'gear',take:0,gear});
 }
 if(limit===0)return plans.length;
 for(const {style,take,dig=false,use,detour:screened,gear} of finish?[{style:'finish',take:0}]:plans.slice(0,limit)){
  context.trace=[];
  let game=initial.clone(false);
  const tail=prefix.slice(),history=[],visited=new Set();
  let farthest=null,restocked=false,acquired,stop;
  function tryGear(){
   if(!dig||!game.items.pickaxe)return;
   const detour=equipmentDetour(policy,game);
   if(detour){game=detour.after;tail.push(...detour.steps);}
  }
  const shop=shops.find(action=>action.category===style);
  if(gear){game=gear.after;tail.push(...gear.steps);}
  if(use){
   policy.apply(game,use);
   tail.push(use);
   if(game.items.bomb){
    const detour=screened===undefined?equipmentDetour(policy,game,'bomb'):screened;
    if(detour){game=detour.after;tail.push(...detour.steps);}
   }
  }
  function collect(actions){
   for(const action of actions){
    const after=game.clone(false);
    try{policy.apply(after,action);}catch{continue;}
    if(!policy.valid(game,after)||action.category==='potion'&&after.hp<=game.hp)continue;
    game=after;tail.push(action);
   }
  }
  collect(potions.slice(0,take).concat(shop||[]));
  for(let iteration=0;iteration<65;iteration++){
   policy.freeClosure(game,tail,false);
   visited.add(policy.key(game));
   if(context.seekExit&&game.items.downFly){acquired='downFly';break;}
   if(seekSnow&&game.items.yellowKey&&game.items.redKey){
    const trial=battleWindow(policy,game,'magicDragon');
    if(trial?.game.items.snow&&(!farthest||trial.game.hp>farthest.game.hp))
     farthest={game:trial.game,tail:tail.concat(trial.steps),depth:1};
   }
   if((style==='red'||context.seekReward)&&game.items.redKey>initial.items.redKey){acquired='redKey';break;}
   if(compareTool){
    if(Object.keys(policy.nav.computeFrontier(game,{allowZoneDmg:false}).reachable).length>1)
     farthest={game:game.clone(false),tail:tail.slice(),depth:0};
    if(iteration>=16)break;
   }
   if(['tools','keep-red','fund-tool'].includes(style)&&(acquired=utilities.find(item=>game.items[item]>initial.items[item])))break;
   if(!advance&&!finish&&game.policyEquipment?.size>(initial.policyEquipment?.size||0))break;
   if(advance){
    if((dig&&!game.items.pickaxe)||(style==='unlock'&&!game.items.centerFly)){
     const prep=decide(context,game,dig?'dig':'unlock');
     if(['prepare-tool','purchase-blue'].includes(prep?.action.macro.priority)){
      game=prep.after;tail.push(prep.action);tryGear();continue;
     }
    }
    if(!iteration)tryGear();
    const trial=strategy.expandAccess(policy,{game},32,true);
    history.push({reason:trial.reason,added:trial.added,barrier:trial.barrier,steps:trial.tail.length,
     failure:trial.failure,hp:trial.game.hp,damage:trial.tail.map(action=>action.macro.damage)});
    if(trial.reason==='expanded'){
     game=trial.game;tail.push(...trial.tail);
     tryGear();
     farthest={game:game.clone(false),tail:tail.slice(),depth:(farthest?.depth||0)+1};
     if(farthest.depth===1)collect(potions.slice(take));
     if(farthest.depth>=5)break;
     continue;
    }
    if(iteration>=(style==='reserve'?24:12))break;
   }
   const loaded=style==='supply'&&game.items.yellowKey>initial.items.yellowKey&&game.items.blueKey>=initial.items.blueKey;
   if(loaded&&Object.keys(policy.nav.computeFrontier(game,{allowZoneDmg:false}).reachable).length>1){
    restocked=true;break;
   }
   const next=decide(context,game,loaded?'return':style,visited);
   if(!next){stop='no-valid-offer';break;}
   game=next.after;tail.push(next.action,...(next.follow||[]));
   if(game.flags.won||!finish&&strategy.summarize(game).phase!==initialStage)break;
  }
  if(farthest){game=farthest.game;tail.splice(0,tail.length,...farthest.tail);}
  if(seekSnow&&game.items.snow)acquired='snow';
  const equipped=game.policyEquipment?.size>(initial.policyEquipment?.size||0);
  if(equipped&&!advance){
   const replay=origin.clone(false),shorter=[];
   for(const [index,action] of tail.entries()){
    const next=tail[index+1];
    if(action.category==='hazard'&&next?.category==='potion'&&next.floor===replay.floorId&&
       !replay.getTileCheckDamage(next.frontier.ax,next.frontier.ay)&&
       replay.findPath(next.frontier.ax,next.frontier.ay,{allowZoneDmg:false}))continue;
    policy.apply(replay,action);shorter.push(action);
   }
   if(replay.hp>game.hp&&policy.key(replay)===policy.key(game)){
    game=replay;tail.splice(0,tail.length,...shorter);
   }
  }
  let provision;
  if(!compareTool&&acquired&&placementTools.includes(acquired)&&game.hp*2<=origin.hp&&
     Object.keys(policy.nav.computeFrontier(game,{allowZoneDmg:false}).reachable).length===1){
   const required=2*(origin.hp-game.hp),prepared=origin.clone(false),supplies=[];
   provision={required,deficit:required+1-origin.hp};
   try{
    policy.collectHealth(prepared,supplies,required);
    provision.departure=prepared.hp;
    for(const action of tail)policy.applySearch(prepared,action);
    if(policy.valid(origin,prepared)&&prepared.items[acquired]>=game.items[acquired]&&prepared.hp>game.hp){
     tail.unshift(...supplies);
     game=prepared;
     provision.arrival=game.hp;
    }
   }catch(error){provision.failure=error.message;}
  }
  const returned=!!compareTool&&!!farthest,site=use&&(compareTool==='upFly'?key(use):use.floor);
  if(compareTool)acquired=utilities.find(item=>game.items[item]>initial.items[item]);
  const state=strategy.summarize(game),complete=advance||compareTool?!!farthest:restocked||equipped||!!acquired||state.phase!==initialStage;
  const passed=finish?state.won&&state.TE&&state.hp>0:complete&&required.every(item=>game.items[item]>0);
  const summary={goal,style,take,dig,state,passed,restocked,equipped,acquired,use:site,returned,actions:tail.length,history,depth:farthest?.depth||0,
   reservedTarget:style==='tools'?context.reservedTarget:undefined,provision,
   stop:finish?(state.won?'victory':stop||'iteration-limit'):undefined,
   escape:finish&&!state.won?escapeGap(policy,game,after=>{
    const next=decide({...context,trace:null},after,'finish');
    return ['portal','story-event','complete-pattern','decisive-battle'].includes(next?.action.macro.priority);
   }):undefined,
   toolTrace:context.trace.length?context.trace:undefined,
   supply:passed?undefined:supplyGaps(policy,game),
   decisions:tail.filter(action=>action.macro).map(action=>action.macro.priority)};
  summaries.push(summary);
  const plan=checkpoint.plan.concat(tail);
  if(policy.reserveTool&&tail.some(action=>action.item===policy.reserveTool))throw Error('Reserved tool consumed');
  const candidate={game,plan,choices:[goal,style,take,dig,site||null],depth:summary.depth};
  if(passed)solutions.push(candidate);
  else if(complete&&required.length&&game.hp>0&&game.atk>=origin.atk&&game.def>=origin.def&&
    game.atk+game.def>origin.atk+origin.def)partial.push(candidate);
  if(!passed&&complete&&required.length&&placementTools.includes(acquired)&&game.items[acquired]>origin.items[acquired])
   tools.push({item:acquired,game,plan});
  write(`${goal}-${style}-${take}${dig?'-dig':''}${site?'-'+site:''}.json`,{summary,plan});
  write('PROGRESS.json',{completed:summaries.length,summary});
 }
}
const attempts=solutions.map(row=>({reason:'expanded',round:row.depth,choices:row.choices,state:strategy.summarize(row.game)}));
const deepest=Math.max(...solutions.map(row=>row.depth));
return {rows:solutions.filter(row=>row.depth===deepest),partial,tools,actions:row=>row.plan,
 report:{gate:true,required,summaries,attempts,ordering,reservations,trapped:context.trapped,rejectedDetour:context.rejectedDetour}};
};
