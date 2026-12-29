'use strict';

function schema(policy){
 const flags=Object.keys(new policy.engine.MotaGame(false).flags);
 const abilities=['cross','snow','fly','superPotion','pickaxe','bomb','centerFly','upFly','downFly','earthquake','bigKey','coin'];
 const special=['skeletonCaptain','vampire','yellowKnight','blackKing','magicDragon','blackMagician','redKing'];
 return {flags,abilities,special,featureNames:['hp','atk','def','money','purchases','weaponCount','armorCount','yellowKeys','blueKeys','redKeys','regionRatio',
  ...flags.map(f=>'flag_'+f),...abilities.map(i=>'item_'+i),...special.map(i=>'remaining_'+i),'lavaCount','redDoorCount','freeBuffAvailable','moneyGiftAvailable']};
}
function buffSites(policy){
 const out=[];
 for(const [fid,fl]of Object.entries(policy.engine.FLOORS_BASE))for(const key of Object.keys(fl.events||{})){
  const [x,y]=key.split(',').map(Number),g=new policy.engine.MotaGame(false),a=g.atk,d=g.def,h=g.hp,m=g.money;g.floorId=fid;
  try{g._runFloorEvent(fid,x,y,[0]);}catch{continue;}
  if(g.atk>=a&&g.def>=d&&g.atk+g.def>a+d&&g.hp>=h&&g.money>=m)out.push({fid,x,y});
 }
 return out;
}
function moneyGiftSites(policy){
 const out=[],base=new policy.engine.MotaGame(false);
 for(const [fid,fl]of Object.entries(policy.engine.FLOORS_BASE))for(let y=1;y<=11;y++)for(let x=1;x<=11;x++){
  const info=policy.engine.MAPS[String(fl.map[y][x])];if(info?.cls!=='npcs')continue;
  const h=base.clone(false),money=h.money;h.floorId=fid;
  h._ownDis(fid);h.disabledBlocks[fid].delete(`${x},${y}`);
  try{h._triggerBlock(x,y,[0]);}catch{continue;}
  if(h.money-money>=500)out.push({fid,x,y,num:fl.map[y][x]});
 }
 return out;
}
function encode(g,policy,s){
 let weapons=0,armor=0,lava=0,redDoors=0;const counts=Object.fromEntries(s.special.map(id=>[id,0]));
 for(const id of g.policyEquipment||[]){
  const e=policy.itemDefs[id]?.equip;if(e?.type===0)weapons++;if(e?.type===1)armor++;
 }
 for(const fid of policy.engine.DATA.main.floorIds)for(let y=1;y<=11;y++)for(let x=1;x<=11;x++){
  const info=g.getBlockInfo(x,y,fid);if(!info)continue;
  if(info.id in counts)counts[info.id]++;if(info.id==='lava')lava++;if(info.id==='redDoor')redDoors++;
 }
 const fr=policy.nav.computeFrontier(g,{allowZoneDmg:false});
 const ratio=Math.max(...Object.keys(fr.reachable).map(f=>policy.engine.FLOORS_BASE[f].ratio||0),0);
 const buffs=(policy.buffSources||[]).filter(p=>g.eventsActive[p.fid].has(`${p.x},${p.y}`)).length;
 return [g.hp,g.atk,g.def,g.money,g.flags.times1,weapons,armor,g.items.yellowKey,g.items.blueKey,g.items.redKey,ratio,
  ...s.flags.map(f=>+g.flags[f]||0),...s.abilities.map(i=>g.items[i]||0),...s.special.map(i=>counts[i]),lava,redDoors,buffs,
  (policy.moneySources||[]).filter(p=>g.maps[p.fid][p.y][p.x]===p.num).length];
}
function predict(model,x){
 let n=model.tree,rules=[];
 while(n.feature!==undefined){
  const left=x[n.feature]<=n.threshold;
  rules.push({feature:model.schema.featureNames[n.feature],value:x[n.feature],threshold:n.threshold,branch:left?'le':'gt'});
  n=left?n.left:n.right;
 }
 return {goals:n.values.map((p,i)=>({goal:model.classes[i],probability:p})).sort((a,b)=>b.probability-a.probability),rules};
}
module.exports={schema,encode,buffSites,moneyGiftSites,predict};
