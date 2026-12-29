'use strict';
const GS=require('../solver/goal_state');
const TYPES=['collect','potion','fight','door','shop','event','tool','water'];
const TOOLS=['pickaxe','bomb','centerFly','upFly','downFly','earthquake','bigKey','snow','superPotion'];
const LOCAL=['open','door','key','potion','otherItem','enemy','enemyHP','enemyAttack','enemyDefense','event'];
function neighborhood(game,option){
 const values=Array(LOCAL.length*2).fill(0);
 if(!option.floor||!Number.isInteger(option.x)||!Number.isInteger(option.y))return values;
 for(let dx=-2;dx<=2;dx++)for(let dy=-2;dy<=2;dy++){
  const radius=Math.abs(dx)+Math.abs(dy);
  if(!radius||radius>2)continue;
  const col=option.x+dx,row=option.y+dy,offset=(radius-1)*LOCAL.length;
  if(col<1||col>11||row<1||row>11)continue;
  const block=game.getBlockInfo(col,row,option.floor);
  if(game.eventsActive[option.floor].has(`${col},${row}`))values[offset+9]++;
  if(!block)values[offset]++;
  else if(/Door$/.test(block.id))values[offset+1]++;
  else if(block.cls==='items')values[offset+(/Key$/.test(block.id)?2:/Potion/.test(block.id)?3:4)]++;
  else if(block.cls==='enemys'){
   const enemy=game.enemys[block.id];
   values[offset+5]++;
   values[offset+6]+=enemy.hp;
   values[offset+7]+=enemy.atk;
   values[offset+8]+=enemy.def;
  }
 }
 return values;
}
function schema(a,version=3){
 const state=GS.schema(a);
 return {version,state,names:[...state.featureNames,...state.abilities.map(i=>'availability_'+i),...TYPES.map(s=>'kind_'+s),...['hp','atk','def'].map(s=>'buy_'+s),
 'enemyHP','enemyAttackGap','enemyDefenseGap','enemyGold','battleLoss','hpDelta','attackDelta','defenseDelta','goldDelta',
 'yellowDelta','blueDelta','redDelta','reachableDelta','ratioDelta','storyDelta','changedFlags',
 'frontierYellowDelta','frontierBlueDelta','frontierRedDelta','frontierPotionDelta','frontierGrowthDelta',
 ...TOOLS.map(s=>'tool_'+s),...state.special.map(s=>'boss_'+s),
 ...state.abilities.map(s=>'abilityDelta_'+s),...state.abilities.map(s=>'sourceDelta_'+s),...state.abilities.map(s=>'exposure_'+s),
 ...(version>=4?[1,2].flatMap(radius=>LOCAL.map(field=>`local_${radius}_${field}`)):[])],
 stateSize:state.featureNames.length+state.abilities.length};
}
function init(a){
 a.buffSources??=GS.buffSites(a);a.moneySources=GS.moneyGiftSites(a);a.caseSources=[];
 const abilities=GS.schema(a).abilities,fresh=new a.engine.MotaGame(false),effects={};
 for(const id of Object.keys(a.itemDefs)){
  const h=fresh.clone(false);try{h._pickupItem(id,h.x,h.y);}catch{continue;}
  effects[id]=abilities.filter(i=>(h.items[i]||0)>(fresh.items[i]||0));
 }
 const added=new Set(),add=(fid,x,y,item,expected,hidden=false)=>{
  const key=`${fid}:${x},${y}:${item}`;if(added.has(key))return;added.add(key);a.caseSources.push({fid,x,y,item,expected,hidden});
 };
 for(const [fid,f]of Object.entries(a.engine.FLOORS_BASE))for(let y=1;y<=11;y++)for(let x=1;x<=11;x++){
  const info=a.engine.MAPS[String(f.map[y][x])];if(!info)continue;
  for(const item of effects[info.id]||[])add(fid,x,y,item,info.id);
  if(info.id==='trader')for(const [item,n]of Object.entries(a.engine.TRADERS[Number(fid.slice(2))]?.give||{}))
   if(n>0&&abilities.includes(item))add(fid,x,y,item,'trader');
  if(['fakeWall','fakeWall2'].includes(info.id)){
   const h=fresh.clone(false);h.floorId=fid;h.x=x;h.y=y;
   try{h._triggerBlock(x,y,[]);}catch{continue;}
   const after=h.getBlockInfo(x,y,fid);if(after)for(const item of effects[after.id]||[])add(fid,x,y,item,info.id,true);
  }
 }
}
function availability(a,g,s,fr=null){
 fr=fr||a.nav.computeFrontier(g,{allowZoneDmg:false});
 return s.state.abilities.map(item=>{
  if(g.items[item]>0)return 3;
  let value=0;
  for(const p of a.caseSources||[])if(p.item===item){
   const info=g.getBlockInfo(p.x,p.y,p.fid);
   if(!info||(info.id!==p.expected&&!(p.hidden&&info.id===item)))continue;
   if(info.id==='trader'&&g.tradersDone[`${p.fid}@${p.x},${p.y}`])continue;
   const mask=fr.reachable[p.fid];if(!mask)continue;value=Math.max(value,1);
   if(a.engine.DIRS.some(d=>mask[(p.y+d.dy)*13+p.x+d.dx]))value=2;
  }
  return value;
 });
}
const story=g=>['ambush3','f10_win','f26_princess','f40_win','f50_talked','f49_sealed','TE'].reduce((n,k)=>n+Boolean(g.flags[k]),0);
function state(a,g,s){const value=GS.encode(g,a,s.state);return s.version>=3?[...value,...availability(a,g,s)]:value;}
function vector(a,g,o,h,s,beforeState=null){
 const fr=a.nav.computeFrontier(g,{allowZoneDmg:false}),next=a.nav.computeFrontier(h,{allowZoneDmg:false}),
 tiles=r=>Object.values(r.reachable).reduce((n,m)=>n+m.reduce((a,b)=>a+b,0),0),
 ratio=r=>Math.max(...Object.keys(r.reachable).map(f=>a.engine.FLOORS_BASE[f].ratio||1),0),
 amounts=r=>r.frontier.reduce((v,p)=>{
  const id=p.info?.id;if(id==='yellowKey')v[0]++;if(id==='blueKey')v[1]++;if(id==='redKey')v[2]++;
  if(id==='redPotion')v[3]+=50*(a.engine.FLOORS_BASE[p.fid].ratio||1);
  if(id==='bluePotion')v[3]+=200*(a.engine.FLOORS_BASE[p.fid].ratio||1);
  const equip=a.itemDefs[id]?.equip?.value;if(equip)v[4]+=(equip.atk||0)+(equip.def||0);
  return v;},[0,0,0,0,0]);
 const b=amounts(fr),c=amounts(next),info=o.floor?g.getBlockInfo(o.x,o.y,o.floor):null,
 e=info?.cls==='enemys'?g.enemys[info.id]:null,damage=e?g.getEnemyDamage(info.id):0,
 kind=o.kind==='shop'?'shop':o.kind==='tool'?'tool':o.kind==='item'?'water':o.category;
 const base=[...(beforeState||state(a,g,s)),...TYPES.map(t=>+(t===kind)),...[0,1,2].map(t=>+(o.kind==='shop'&&o.choices?.[0]===t)),
 e?.hp||0,e?e.atk-g.def:0,e?g.atk-e.def:0,e?.money||0,Number.isFinite(damage)?damage:100000,
 h.hp-g.hp,h.atk-g.atk,h.def-g.def,h.money-g.money,
 h.items.yellowKey-g.items.yellowKey,h.items.blueKey-g.items.blueKey,h.items.redKey-g.items.redKey,
 tiles(next)-tiles(fr),ratio(next)-ratio(fr),story(h)-story(g),
 Object.keys(g.flags).filter(k=>g.flags[k]!==h.flags[k]).length,...c.map((v,i)=>v-b[i]),
 ...TOOLS.map(t=>+(o.item===t)),...s.state.special.map(t=>+(e&&info.id===t))];
 if(s.version>=3){
  const av=availability(a,g,s,fr),hv=availability(a,h,s,next),
   exposed=(r,item)=>r.frontier.filter(p=>p.info?.id===item).length;
  base.push(...s.state.abilities.map(i=>(h.items[i]||0)-(g.items[i]||0)),
   ...hv.map((v,i)=>v-av[i]),...s.state.abilities.map(i=>exposed(next,i)-exposed(fr,i)));
 }
 if(s.version>=4)base.push(...neighborhood(g,o));
 return base.map(v=>Number.isFinite(v)?v:0);
}
module.exports={schema,init,state,vector,neighborhood,TYPES,TOOLS};
