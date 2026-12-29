'use strict';

function stairSources(game,floors){
 const reachable={};
 for(const floor of floors){
  const mask=reachable[floor]=new Uint8Array(169);
  for(let row=1;row<=11;row++)for(let col=1;col<=11;col++){
   const tile=game.getBlockInfo(col,row,floor);
   if(tile?.id==='upFloor'||tile?.id==='downFloor')mask[row*13+col]=1;
  }
 }
 return {reachable};
}

function wallDemand(policy,game){
 const floors=policy.engine.DATA.main.floorIds;
 const sources=stairSources(game,floors);
 function access(count,strictDoors=true){
  const probe=game.clone(false);
  probe.items.pickaxe=count;
  return policy.growthPotential(probe,sources,floors.length-1,{ignoreKeyInventory:true,strictDoors});
 }
 const without=access(0),withTool=access(1),ignoringDoors=access(0,false);
 const gains=[];
 for(const target of withTool.allTargets){
  const {fid,x,y}=target;
  if(target.slot==null||without.locate(fid,x,y))continue;
  const route=withTool.locate(fid,x,y);
  const walls=route.barriers.filter(point=>game.getBlockInfo(point.x,point.y,point.fid)?.canBreak);
  if(walls.length!==1)continue;
  const relaxed=ignoringDoors.locate(fid,x,y);
  const relaxedDoors=relaxed?.barriers.filter(point=>/Door$/.test(point.id)).map(point=>point.id);
  gains.push({equipment:target.id,gain:target.gain,relaxedDoors});
 }
 return gains;
}

function rescueGap(policy,game){
 if(game.flags.f26_princess||!game.flags.f40_win)return null;
 const access=policy.nav.computeFrontier(game,{allowZoneDmg:false});
 const highest=Math.max(...Object.keys(access.reachable).map(floor=>policy.nav.FLOOR_IDX[floor]));
 const relaxed=game.clone(false);
 relaxed.items.snow=Math.max(1,game.items.snow||0);
 const graph=policy.growthPotential(relaxed,access,highest,{ignoreKeyInventory:true});
 const target=graph.routes.find(route=>route.id==='princess');
 if(!target)return {reason:'no-relaxed-route'};
 const {keysNeeded,barriers}=graph.locate(target.fid,target.x,target.y);
 const missing=Object.keys(keysNeeded).find(item=>keysNeeded[item]>game.items[item]);
 const lava=barriers.some(point=>point.id==='lava');
 const need=lava&&!game.items.snow?'snow':missing;
 const available=Object.fromEntries(Object.keys(keysNeeded).map(item=>[item,game.items[item]]));
 return {need,lava,keysNeeded,available};
}

function escapeGap(policy,game,canAdvance){
 const connected=state=>Object.keys(policy.nav.computeFrontier(state,{allowZoneDmg:false}).reachable).length>1;
 if(game.flags.won||connected(game))return null;
 for(const item of ['downFly','upFly','centerFly']){
  if(game.items[item])continue;
  const probe=game.clone(false);
  probe.items[item]=1;
  for(const action of policy.options(probe,{allowedTools:new Set([item])})){
   if(action.item!==item)continue;
   const after=probe.clone(false);
   try{policy.apply(after,action);}catch{continue;}
   if(policy.valid(probe,after)&&(connected(after)||canAdvance(after)))return item;
  }
 }
 return null;
}

module.exports={wallDemand,rescueGap,escapeGap};
