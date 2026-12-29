'use strict';

function scan(policy){
 const triggers=[],rewards=[],healing=[],story=[];
 const floors=policy.engine.FLOORS_BASE;
 for(const [fid,floor] of Object.entries(floors)){
  for(const [location,script] of Object.entries(floor.events||{})){
   const text=JSON.stringify(script);
   const [col,row]=location.split(',').map(Number);
   const site={fid,x:col,y:row};
   if(text.includes('item:superPotion'))healing.push(site);
   if(text.includes('upFloor')&&text.includes('battle'))triggers.push(site);
   const portal=[...text.matchAll(/"floorId":"([^"]+)"/g)].some(match=>
    JSON.stringify(floors[match[1]]?.events||{}).includes('redKing'));
   if(text.includes('redKing')||portal)story.push({...site,portal,seal:text.includes('whiteKing')});
  }
  for(const entries of Object.values(floor.autoEvent||{}))for(const event of Object.values(entries||{})){
   if(!event||!JSON.stringify(event.data).includes('redKey'))continue;
   const guards=event.condition.matchAll(/getBlockCls\((\d+),\s*(\d+)\)\s*!==\s*['"]enemys['"]/g);
   for(const match of guards)rewards.push({fid,x:Number(match[1]),y:Number(match[2])});
  }
 }
 return {policy,triggers,rewards,healing,story,trapped:0};
}

function offerEnding({policy,story},game,{graph,isolated,offer,scored}){
 const {f26_princess:rescued,f50_talked:talked,TE}=game.flags;
 for(const target of graph.routes){
  if(!rescued&&target.id==='princess')offer(target,3000,'rescue');
  if(TE&&target.id==='redKing')offer(target,4000,'decisive-battle');
  if(TE&&target.id==='redKey')offer(target,3500,'return-key');
 }
 if(rescued)for(const site of story){
  if(!game.eventsActive[site.fid]?.has(`${site.x},${site.y}`))continue;
  if(site.portal&&talked&&!TE||site.seal&&!talked)continue;
  offer(site,site.portal?2400:3000,site.portal?'portal':'story-event');
 }
 if(!talked||TE)return;
 for(const pattern of policy.patterns){
  if(!pattern.positive.every(clause=>policy.matches(game,pattern,clause)))continue;
  for(const clause of pattern.clauses)if(!policy.matches(game,pattern,clause))
   offer({...clause,fid:pattern.fid},3500,'complete-pattern');
 }
 if(isolated&&game.items.downFly){
  for(const action of policy.options(game,{allowedTools:new Set(['downFly'])}))
   if(action.item==='downFly')scored.push({action,score:2000,reason:'leave-isolated-area'});
 }
}

module.exports={scan,offerEnding};
