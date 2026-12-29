'use strict';
const {phase,snapshot,terminalValue,compareTuple,objectives,objectiveValue}=require('../agent');
const purchases=['hp','atk','def'];

function structuralGain(before,after,action){
 if(action.category!=='event'||purchases.some(goal=>after[goal]<before[goal])||
  after.money<before.money||Object.keys(before.items).some(item=>after.items[item]<before.items[item]))return 0;
 let openings=0;
 for(const floor of Object.keys(before.maps)){
  if(floor===action.floor)continue;
  if(before.maps[floor]!==after.maps[floor]){
   for(let row=1;row<=11;row++)for(let col=1;col<=11;col++){
    if(before.maps[floor][row][col]!==0&&after.maps[floor][row][col]===0)openings++;
   }
  }
  for(const key of after.eventsActive[floor])if(!before.eventsActive[floor].has(key))openings++;
 }
 return openings;
}

function strategyIntent(before,after,action){
 const openings=structuralGain(before,after,action);
 const stage=phase(after);
 if(phase(before)!==stage)return {stage,priority:'advance-story',openings};
 if(openings)return {stage,priority:'unlock-remote-access',openings};
 if(action.kind==='shop')return {stage,priority:'allocate-gold',openings};
 const keys=['yellowKey','blueKey','redKey'].map(item=>after.items[item]-before.items[item]);
 if(keys.some(delta=>delta>0))return {stage,priority:'restock',openings,keys};
 if(after.atk>before.atk||after.def>before.def)return {stage,priority:'growth',openings};
 return {stage,priority:'local-progress',openings};
}

function summarize(game){
 const {floor,hp,atk,def,money,purchases,items,flags}=snapshot(game);
 return {phase:phase(game),floor,hp,atk,def,money,purchases,
  yellow_keys:items.yellowKey,keys:[items.yellowKey,items.blueKey,items.redKey],
  bomb:items.bomb,earthquake:items.earthquake,upFly:items.upFly,snow:items.snow,magicImmune:flags.magicImmune,won:flags.won,TE:flags.TE};
}

function milestones(policy,plan){
 const game=new policy.engine.MotaGame(false),events=[];
 let previous=phase(game);
 for(const [index,action] of plan.entries()){
  if(game.flags.won)throw Error('Post-victory action');
  const before=summarize(game);
  policy.applySearch(game,action);
  const stage=phase(game),reason=stage!==previous?'story':
   action.kind==='shop'?'shop':action.kind==='tool'?'tool':
   game.atk+game.def>before.atk+before.def?'growth':null;
  if(reason)events.push({index,reason,before,after:summarize(game)});
  previous=stage;
 }
 return {events,baseline:summarize(game)};
}

function value(game,goal){
 const terminal=terminalValue(game,goal);
 return terminal?[1,...terminal]:[0,objectiveValue(game,goal),game.hp,game.atk+game.def,game.money,game.items.yellowKey];
}

function select(rows){
 const winners={};
 for(const goal of objectives){
  let best;
  for(const row of rows){
   const score=value(row.game,goal);
   if(!best||compareTuple(score,best)>0){best=score;winners[goal]=row;}
  }
 }
 return winners;
}

function archive(policy,rows){
 const champions=[...new Set(Object.values(select(rows)))];
 const features=new Map(rows.map(row=>{
  const {game}=row,access=policy.nav.computeFrontier(game,{allowZoneDmg:false});
  const items=Object.keys(game.items).filter(item=>game.items[item]>0&&!['yellowKey','blueKey','redKey'].includes(item));
  const shops=access.frontier.map(point=>policy.shops[`${point.fid}:${point.x},${point.y}`]).filter(Boolean);
  const tags=[phase(game),...items,'shop:'+Math.max(0,...shops)];
  if(Object.keys(access.reachable).length>1)tags.push('connected');
  if(game.flags.magicImmune)tags.push('immune');
  return [row,tags];
 }));
 const covered=new Set(),kept=[],ordered=[...new Set([...champions,...rows])];
 const gain=row=>features.get(row).filter(tag=>!covered.has(tag)).length;
 while(kept.length<champions.length){
  const chosen=ordered.reduce((best,row)=>gain(row)>gain(best)?row:best);
  kept.push(chosen);
  ordered.splice(ordered.indexOf(chosen),1);
  for(const tag of features.get(chosen))covered.add(tag);
 }
 return {champions,kept,features};
}

function combatGrowth(game,candidates,step){
 const enemies=new Set();
 for(const floor of Object.keys(game.maps))for(let row=1;row<=11;row++)for(let col=1;col<=11;col++){
  const tile=game.getBlockInfo(col,row,floor);
  if(tile?.cls==='enemys')enemies.add(tile.id);
 }
 const ranked=candidates.map(candidate=>{
  const after=candidate.game;
  const damage=Array.from(enemies,enemy=>after.getEnemyDamage(enemy));
  return {candidate,alive:damage.filter(cost=>cost<after.hp).length,free:damage.filter(cost=>cost===0).length};
 });
 ranked.sort((left,right)=>right.alive-left.alive||right.free-left.free||right.candidate.game.hp-left.candidate.game.hp);
 step.combat={types:enemies.size,ranking:ranked.map(({candidate,alive,free})=>{
  const {hp,atk,def}=candidate.game;
  return {hp,atk,def,alive,free};
 })};
 return ranked[0].candidate;
}

function frontier(rows){
 const dominates=(left,right)=>left.every((score,index)=>score>=right[index])&&left.some((score,index)=>score>right[index]);
 let kept=[];
 for(const row of rows){
  const scores=objectives.map(goal=>objectiveValue(row.game,goal));
  if(kept.some(other=>dominates(other.scores,scores)))continue;
  kept=kept.filter(other=>!dominates(scores,other.scores));
  kept.push({row,scores});
 }
 return kept.map(entry=>entry.row);
}

function crossing(policy,game,frontier,barrier){
 const block=game.getBlockInfo(barrier.x,barrier.y,barrier.fid);
 const item=block?.id==='lava'?'snow':block?.canBreak?'pickaxe':null;
 if(item&&item===policy.reserveTool)return [];
 if(block&&!(item&&game.items[item]>0))return [];
 const actions=[];
 for(const direction of policy.engine.DIRS){
  const ax=barrier.x-direction.dx,ay=barrier.y-direction.dy;
  if(!frontier.reachable[barrier.fid]?.[ay*13+ax])continue;
  if(block)actions.push({kind:'tool',category:'tool',item,floor:barrier.fid,x:ax,y:ay});
  else actions.push({kind:'interact',category:'hazard',floor:barrier.fid,x:barrier.x,y:barrier.y,
   choices:[],frontier:{...barrier,ax,ay,dir:direction.name}});
 }
 return actions;
}

function expandAccess(policy,row,maxSteps=32,enter=false){
 const game=row.game.clone(false),tail=[];
 const start=policy.nav.computeFrontier(game,{allowZoneDmg:false});
 const initial=new Set(Object.keys(start.reachable)),seen=new Set();
 const finish=(reason,extra={})=>({...row,game,tail,reason,...extra});
 for(let step=0;step<=maxSteps;step++){
  const frontier=policy.nav.computeFrontier(game,{allowZoneDmg:false});
  const added=Object.keys(frontier.reachable).filter(floor=>!initial.has(floor));
  if(added.length){
   if(!enter)return finish('expanded',{added});
   const arrivals=[];
   for(const action of policy.choices(game,policy.nearestState(game))){
    if(!added.includes(action.floor)||action.kind!=='interact')continue;
    const supply=['collect','potion','fight'].includes(action.category);
    if(!supply&&!policy.explicitHazards)continue;
    const after=game.clone(false);
    try{policy.applySearch(after,action);}catch{continue;}
    if(policy.valid(game,after)&&policy.progressKey(after)!==policy.progressKey(game))
     arrivals.push({after,action,supply});
   }
   arrivals.sort((left,right)=>Number(right.supply)-Number(left.supply)||
    right.after.hp-left.after.hp||right.after.money-left.after.money);
   if(!arrivals.length){
    for(const floor of added)for(const entry of frontier.floorEntry[floor]||[]){
     if(entry.via!=='stair'||!initial.has(entry.fromFid))continue;
     const action={kind:'interact',category:'stair',floor:entry.fromFid,x:entry.sx,y:entry.sy,choices:[]};
     const after=game.clone(false);
     try{policy.apply(after,action);}catch{continue;}
     if(after.floorId===floor&&policy.valid(game,after))arrivals.push({action,after});
    }
    if(!arrivals.length)return finish('no-safe-entry',{added});
   }
   const {action,after}=arrivals[0];
   tail.push({...action,macro:{stage:phase(game),priority:'enter-region',damage:game.hp-after.hp}});
   policy.applySearch(game,action);
   return finish('expanded',{added});
  }
  if(step===maxSteps)return finish('step-limit');
  const signature=policy.progressKey(game);
  if(seen.has(signature))return finish('loop');
  seen.add(signature);
  const highest=Math.max(...Object.keys(frontier.reachable).map(floor=>policy.nav.FLOOR_IDX[floor]));
  if(game.items.centerFly>0){
   const tools=policy.options(game,{toolFloors:new Set([policy.engine.DATA.main.floorIds[highest]]),allowedTools:new Set(['centerFly'])});
   const shortcut=tools.find(action=>{
    if(action.item!=='centerFly')return false;
    const after=game.clone(false);
    try{policy.apply(after,action);}catch{return false;}
    return Object.keys(policy.nav.computeFrontier(after,{allowZoneDmg:false}).reachable).some(floor=>!initial.has(floor));
   });
   if(shortcut){
    policy.apply(game,shortcut);
    tail.push({...shortcut,macro:{priority:'skip-barriers',damage:0}});
    continue;
   }
  }
  const graph=policy.growthPotential(game,frontier,highest);
  const candidates=graph.routes.filter(route=>{
   if(route.id!=='upFloor'||!initial.has(route.fid))return false;
   const exit=policy.engine.FLOORS_BASE[route.fid].changeFloor?.[`${route.x},${route.y}`];
   return exit&&!initial.has(game._resolveFloorId(route.fid,exit.floorId));
  }).sort((left,right)=>left.obstacles-right.obstacles);
  if(!candidates.length)return finish('no-affordable-path');
  let barrier=candidates[0].first;
  if(policy.explicitHazards&&tail.some(action=>action.category==='hazard')){
   const supply=frontier.frontier.find(point=>point.fid===barrier.fid&&!point.hasEv&&
    point.info?.cls==='items'&&/^(red|blue)(Potion|Gem|Key)$/.test(point.info.id)&&
    !game.getTileCheckDamage(point.x,point.y,point.fid));
   if(supply)barrier=supply;
  }
  const options=policy.choices(game,policy.nearestState(game)).filter(action=>
   action.floor===barrier.fid&&action.x===barrier.x&&action.y===barrier.y&&action.kind==='interact');
  if(!options.length&&policy.explicitHazards)options.push(...crossing(policy,game,frontier,barrier));
  if(!options.length)return finish('missing-action',{barrier});
  let accepted=false,failure;
  for(const action of options){
   const after=game.clone(false);
   try{policy.applySearch(after,action);}catch(error){failure=error.message;continue;}
   if(!policy.valid(game,after)||policy.progressKey(after)===signature)continue;
   tail.push({...action,macro:{stage:phase(game),priority:'expand-access',damage:game.hp-after.hp}});
   policy.applySearch(game,action);accepted=true;break;
  }
  if(!accepted)return finish('blocked-action',{barrier,failure:failure||'invalid or unchanged'});
 }
}

function navigate(policy,plan,expected){
 const game=new policy.engine.MotaGame(true);
 for(const action of plan){
  if(game.flags.won)throw Error('Early victory');
  const before=game.clone(false);
  policy.apply(game,action);
  if(!policy.valid(before,game))throw Error('Invalid navigated action');
 }
 if(JSON.stringify(snapshot(game))!==JSON.stringify(snapshot(expected)))throw Error('Navigation mismatch');
 return {route:game.exportH5Route(),state:snapshot(game)};
}

module.exports={objectives,purchases,summarize,milestones,select,archive,combatGrowth,frontier,navigate,strategyIntent,expandAccess,crossing};
