'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {HierarchicalAgent,terminalValue,snapshot,compareTuple}=require('./agent');
class CodePolicy extends HierarchicalAgent {
 constructor(opts={}) {
  super({...opts,zoneDamage:false});this.risk=opts.risk||1;this.width=opts.width||96;
  this.freeLimit=opts.freeLimit||200;this.milestoneKeys=Object.entries(new this.engine.MotaGame(false).flags).filter(([,v])=>v===false).map(([k])=>k);this.stats.free=0;this.cache=new WeakMap();this.frCache=new WeakMap();
  const source=fs.readFileSync(path.join(this.gameDir,'project/items.js'),'utf8');
  this.itemDefs=(new Function('return ('+source.slice(source.indexOf('=')+1).trim()+')'))();
  this.protectedBattles=new Set();this.globalBattleConditions=new Set();
  for(const [fid,fl]of Object.entries(this.engine.FLOORS_BASE)){
   for(const field of ['afterBattle','beforeBattle'])for(const xy of Object.keys(fl[field]||{}))
    this.protectedBattles.add(`${fid}:${xy}`);
   for(const events of Object.values(fl.autoEvent||{}))for(const event of Object.values(events||{}))if(event){
    const condition=String(event.condition);
    for(const m of condition.matchAll(/core\.(?:getBlockId|getBlock)\(\s*(\d+)\s*,\s*(\d+)/g))
     this.protectedBattles.add(`${fid}:${m[1]},${m[2]}`);
    if(/hasEnemy|searchBlock/.test(condition))this.globalBattleConditions.add(fid);
   }
  }
  this.previewSites=new Set();
  for(const [fid,fl] of Object.entries(this.engine.FLOORS_BASE))
   for(const field of ['events','afterBattle'])
    for(const [xy,event] of Object.entries(fl[field]||{}))
     if(/setBlock|closeDoor|"battle"/.test(JSON.stringify(event)))this.previewSites.add(`${fid}:${xy}`);
  this.patterns=[];
  for(const [fid,fl] of Object.entries(this.engine.FLOORS_BASE))
   for(const [xy,events] of Object.entries(fl.autoEvent||{}))
    for(const [index,event] of Object.entries(events||{}))if(event){
     const clauses=[];
     const expression=String(event.condition);
     const regex=/core\.(getBlockId|getBlock)\(\s*(\d+)\s*,\s*(\d+)\s*\)\s*(===|!==|==|!=)\s*(null|'[^']+'|"[^"]+")/g;
     for(const m of expression.matchAll(regex)){
      const expected=m[5]==='null'?null:m[5].slice(1,-1);
      clauses.push({x:+m[2],y:+m[3],expected,nonempty:expected===null&&m[4].includes('!')});
     }
     const positive=clauses.filter(c=>c.expected!==null||c.nonempty);
     const negative=clauses.filter(c=>c.expected===null&&!c.nonempty);
     if(positive.length>=2&&negative.length&&clauses.length>=4)
      this.patterns.push({id:`${fid}:${xy}:${index}`,fid,clauses,positive});
    }
  const proto=this.engine.MotaGame.prototype;
  if(!proto._copiesPolicyMemory){
   const clone=proto.clone;
   proto.clone=function(...args){const g=clone.apply(this,args);
    g.policyPatternsDone=new Set(this.policyPatternsDone||[]);g.policyEquipment=new Set(this.policyEquipment||[]);g.policyMilestones=new Set(this.policyMilestones||[]);g.policyAcquiredSites=new Set(this.policyAcquiredSites||[]);g.policyTabu=(this.policyTabu||[]).map(t=>({...t}));g.policyFailureCharges=(this.policyFailureCharges||[]).map(t=>({...t}));return g;};
   proto._copiesPolicyMemory=true;
  }
  proto._policyItemDefinitions=this.itemDefs;
  if(!proto._tracksPolicyEquipment){
   const pickup=proto._pickupItem;
   proto._pickupItem=function(id,...args){
    const result=pickup.call(this,id,...args);
    this.policyAcquiredSites??=new Set();this.policyAcquiredSites.add(`${this.floorId}:${args[0]},${args[1]}:${id}`);
    if(this._policyItemDefinitions[id]?.equip){this.policyEquipment??=new Set();this.policyEquipment.add(id);}
    return result;
   };
   proto._tracksPolicyEquipment=true;
  }
  if(!proto._policySnowSemantics){
   const useItem=proto.useItem,snowDirections=this.engine.DIRS;
   proto.useItem=function(item){
    if(item!=='snow')return useItem.call(this,item);
    if(!(this.items.snow>0))throw Error('No snow ability');
    let changed=false;
    for(const d of snowDirections){
     const x=this.x+d.dx,y=this.y+d.dy;if(this.getBlockInfo(x,y)?.id==='lava'){this.removeBlock(x,y);changed=true;}
    }
    if(!changed)throw Error('No adjacent lava to freeze');
    if(this.recordRoute)this.route.push('item:snow');this._checkAutoEvents();
   };
   proto._policySnowSemantics=true;
  }
  const raw=this.nav;
  this.nav={...raw,computeFrontier:(g,opts={})=>{
   const signature=JSON.stringify(opts),cached=this.frCache.get(g);
   if(cached?.signature===signature)return cached.result;
   const r=raw.computeFrontier(g,opts),known=new Set(r.frontier.map(f=>`${f.fid}:${f.x},${f.y}`));
   for(const [fid,mask] of Object.entries(r.reachable))
    for(let y=1;y<=11;y++)for(let x=1;x<=11;x++)if(mask[y*13+x]){
     const info=g.getBlockInfo(x,y,fid),hasEv=g.eventsActive[fid].has(`${x},${y}`);
     if(!info&&!hasEv)continue;
     if(['upFloor','downFloor'].includes(info?.id))continue;
     const key=`${fid}:${x},${y}`;if(known.has(key))continue;
     for(const d of this.engine.DIRS){
      const ax=x-d.dx,ay=y-d.dy;
      if(ax<1||ax>11||ay<1||ay>11||!mask[ay*13+ax])continue;
      if(g.getBlockNum(ax,ay,fid)!==0||g.eventsActive[fid].has(`${ax},${ay}`))continue;
      r.frontier.push({fid,x,y,info,hasEv,num:g.getBlockNum(x,y,fid),ax,ay,dir:d.name,insideReachable:true});
      known.add(key);break;
     }
    }
   this.frCache.set(g,{signature,result:r});return r;
  }};
 }
 matches(g,p,c){
  const id=g.getBlockInfo(c.x,c.y,p.fid)?.id||null;
  return c.nonempty?id!==null:id===c.expected;
 }
 markPatterns(g){
  g.policyPatternsDone??=new Set();g.policyMilestones??=new Set();
  for(const k of this.milestoneKeys)if(g.flags[k])g.policyMilestones.add(k);
  for(const k of this.milestoneKeys)if(g.policyMilestones.has(k)&&!g.flags[k])g.policyMilestones.add('resolved:'+k);
  for(const p of this.patterns)
   if(p.clauses.every(c=>this.matches(g,p,c)))g.policyPatternsDone.add(p.id);
 }
 valid(before,after){
  if(!super.valid(before,after))return false;
  for(const p of this.patterns)if(!before.policyPatternsDone?.has(p.id))
   for(const c of p.positive)
    if(this.matches(before,p,c)&&!this.matches(after,p,c)&&!after.policyPatternsDone?.has(p.id))
     return false;
  return true;
 }
 apply(g,o) {
  this.cache?.delete(g);this.frCache?.delete(g);
  if(o.frontier){
   const f=o.frontier;
   this.nav.navigateTo(g,f.fid,f.ax,f.ay,{moveOnly:true,allowZoneDmg:false});
   g.step(f.dir,[...(o.choices||[])]);
  } else super.apply(g,o);
  this.markPatterns(g);
 }
 // Safe walk contraction is a search representation. Compilation uses real navigation.
 applySearch(g,o) {
  if(this.exactNavigation)return this.apply(g,o);
  this.cache?.delete(g);this.frCache?.delete(g);
  if(o.kind==='item'||o.kind==='tool')this.apply(g,o);
  else if(o.frontier){
   const f=o.frontier;
   if((f.fid!==g.floorId||f.ax!==g.x||f.ay!==g.y)&&g.getTileCheckDamage(f.ax,f.ay,f.fid)>0)
    return this.apply(g,o);
   this.nav.fastStepTo(g,f.fid,f.ax,f.ay,f.dir,[...(o.choices||[])]);
  }else this.apply(g,o);
  this.markPatterns(g);
 }
 freeClosure(g,plan,allowDoorInvestment=true,collectPotionsOn=null) {
  if(g.flags.won)return;
  for(let i=0;i<this.freeLimit;i++) {
   const {frontier}=this.nav.computeFrontier(g,{allowZoneDmg:false});
   let consumed=false;
   for(const f of frontier) {
    const id=f.info?.id||'';
    const wall=['fakeWall','fakeWall2'].includes(id);
    const ordinaryFreeFight=f.info?.cls==='enemys'&&g.items.coin===0&&
     g.getEnemyDamage(id)===0&&!this.protectedBattles.has(`${f.fid}:${f.x},${f.y}`)&&
     !this.globalBattleConditions.has(f.fid)&&!(g.fgmaps[f.fid]?.[f.y]?.[f.x])&&
     g.getBlockNum(g.x,g.y)===0&&!g.eventsActive[g.floorId].has(`${g.x},${g.y}`);
    if(f.hasEv||(!wall&&!ordinaryFreeFight&&f.info?.cls!=='items')||g.getTileCheckDamage(f.x,f.y,f.fid)>0||
      (/Potion/.test(id)&&!g.flags.magicImmune&&f.fid!==collectPotionsOn))continue;
    if(!g.flags.ambush3&&id!=='yellowKey'&&!ordinaryFreeFight)continue;
    if(wall&&this.patterns.some(p=>p.fid===f.fid&&!g.policyPatternsDone?.has(p.id)&&
      p.positive.some(c=>c.x===f.x&&c.y===f.y&&this.matches(g,p,c))))continue;
    const o={kind:'interact',category:ordinaryFreeFight?'fight':'collect',floor:f.fid,x:f.x,y:f.y,id,
      choices:[],frontier:f};
    try{this.applySearch(g,o);plan.push(o);this.stats.free++;consumed=true;break;}catch{}
   }
   if(!consumed&&allowDoorInvestment&&g.items.yellowKey>0&&g.getBlockNum(g.x,g.y)===0){
    const fr=this.nav.computeFrontier(g,{allowZoneDmg:false}),investments=[];
    for(const f of fr.frontier){
     if(f.hasEv||f.info?.id!=='yellowDoor'||this.protectedBattles.has(`${f.fid}:${f.x},${f.y}`)||
       this.engine.FLOORS_BASE[f.fid].afterOpenDoor?.[`${f.x},${f.y}`])continue;
     const o={kind:'interact',category:'door',floor:f.fid,x:f.x,y:f.y,id:f.info.id,choices:[],frontier:f};
     const h=g.clone(false),tail=[];
     try{this.applySearch(h,o);this.freeClosure(h,tail,false);}catch{continue;}
     if(!this.valid(g,h)||h.hp<g.hp||h.atk<g.atk||h.def<g.def||h.money<g.money||
       h.items.yellowKey<g.items.yellowKey||h.items.blueKey<g.items.blueKey||h.items.redKey<g.items.redKey)continue;
     const after=this.nav.computeFrontier(h,{allowZoneDmg:false});
     if(Object.entries(fr.reachable).some(([fid,m])=>m.some((v,k)=>v&&!after.reachable[fid]?.[k])))continue;
     investments.push({o,tail,gain:h.items.yellowKey-g.items.yellowKey});
    }
    investments.sort((a,b)=>b.gain-a.gain);
    if(investments.length){
     const {o}=investments[0];this.applySearch(g,o);plan.push(o);consumed=true;
    }
   }
   if(!consumed)break;
  }
 }
 options(g,{includeTools=true,toolFloors=null,allowedTools=null}={}) {
  const fr=this.nav.computeFrontier(g,{allowZoneDmg:false});
  const opts=super.options(g).filter(o=>o.kind!=='tool');
  // Reuse only certified safe frontier adjacencies for condensed simulation.
  const index=new Map(fr.frontier.map(f=>[`${f.fid}:${f.x},${f.y}`,f]));
  const filtered=opts.filter(o=>{
   if(o.category==='collect'&&o.kind==='interact')return false;
   if(o.category==='potion'){
    const mask=fr.reachable[o.floor];let passage=false;
    for(const z of this.engine.DIRS){
     const x=o.x+z.dx,y=o.y+z.dy;if(x<1||x>11||y<1||y>11||mask?.[y*13+x])continue;
     const inf=g.getBlockInfo(x,y,o.floor);
     if(!inf||inf.cls==='items'||inf.cls==='enemys'||g.eventsActive[o.floor].has(`${x},${y}`)||
       /Door$/.test(inf.id)||['upFloor','downFloor','fakeWall','fakeWall2'].includes(inf.id))passage=true;
    }
    if(!passage)return false;
   }
   const f=index.get(`${o.floor}:${o.x},${o.y}`);
   if(f)o.frontier=f;
   if(o.category==='fight') {
    const dmg=g.getEnemyDamage(o.id);
    // Potions are choices; don't discard unaffordable fights permanently.
    if(!Number.isFinite(dmg))return false;
   }
   if(o.category==='door') {
    const id=o.id.replace(/Door$/,'Key');
    if(!g.items[id])return false;
   }
   return true;
  });
  const expanded=[];
  for(const o of filtered){
   if(!o.frontier||(!o.frontier.hasEv&&o.id!=='flower')){expanded.push(o);continue;}
   const mask=fr.reachable[o.floor];let any=false;
   for(const d of this.engine.DIRS){
    const ax=o.x-d.dx,ay=o.y-d.dy;
    if(ax>=1&&ax<=11&&ay>=1&&ay<=11&&mask?.[ay*13+ax]){
     expanded.push({...o,frontier:{...o.frontier,ax,ay,dir:d.name}});any=true;
    }
   }
   if(!any)expanded.push(o);
  }
  if(!includeTools)return expanded;
  const tools=['pickaxe','bomb','centerFly','upFly','downFly','earthquake','bigKey','snow'];
  const toolSeen=new Set();
  for(const [fid,mask] of Object.entries(fr.reachable)){
   if(toolFloors&&!toolFloors.has(fid))continue;
   for(const item of tools)if(item!==this.reserveTool&&g.items[item]>0&&(!allowedTools||allowedTools.has(item))){
    let globalAdded=false;
    for(let y=1;y<=11;y++)for(let x=1;x<=11;x++)if(mask[y*13+x]){
     if(globalAdded&&['earthquake','bigKey'].includes(item))continue;
     const h=g.clone(false);h.floorId=fid;h.x=x;h.y=y;
     try{h.useItem(item);}catch{continue;}
     const structural=JSON.stringify(g.maps)!==JSON.stringify(h.maps)||
      JSON.stringify(g.flags)!==JSON.stringify(h.flags)||h.money!==g.money||h.hp!==g.hp;
     const newPosition=!fr.reachable[h.floorId]?.[h.y*13+h.x];
     if(!structural&&!newPosition)continue;
     const key=this.key(h);
     if(toolSeen.has(key))continue;toolSeen.add(key);
     expanded.push({kind:'tool',category:'tool',floor:fid,x,y,item});
     globalAdded=true;
    }
   }
  }
  return expanded;
 }
 explanation(before,after,o) {
  const a=this.forecast(before),b=this.forecast(after);
  return {...super.explanation(before,after,o),estimates:{
   availablePotionHPBefore:a.potions,availablePotionHPAfter:b.potions,
   regionalDamageBefore:a.loss,regionalDamageAfter:b.loss,
   blockedEnemiesBefore:a.blocked,blockedEnemiesAfter:b.blocked,
   accessibleFloorBefore:a.highest,accessibleFloorAfter:b.highest},
   interpretation:'Forecast is an approximate regional continuation; actual deltas come from the engine'};
 }
 collectHealth(g,plan,requirement,{bestEffort=false}={}) {
  const need=state=>typeof requirement==='function'?requirement(state):requirement;
  for(let round=0;round<120;round++){
   this.freeClosure(g,plan);
   const required=need(g);
   if(g.hp>required)return;
   if(!Number.isFinite(required))throw Error('Unbreakable opponent');
   const {frontier}=this.nav.computeFrontier(g,{allowZoneDmg:false});
   const pots=frontier.filter(f=>!f.hasEv&&['redPotion','bluePotion'].includes(f.info?.id))
    .map(f=>({f,value:(f.info.id==='redPotion'?50:200)*(this.engine.FLOORS_BASE[f.fid].ratio||1)}));
   const make=f=>({kind:'interact',category:'potion',floor:f.fid,x:f.x,y:f.y,
    id:f.info.id,choices:[],frontier:f});
   if(!pots.length){
    // Prefer ordinary supplies and affordable preparation over a unique healing tool.
    const alternatives=[];
    for(const f of frontier){
     const key=`${f.fid}:${f.x},${f.y}`;if(!this.shops[key])continue;
     const cost=20+10*g.flags.times1*(g.flags.times1+1);if(g.money<cost)continue;
     for(const c of [0,1,2]){
      const o={kind:'shop',category:['hp','atk','def'][c],floor:f.fid,x:f.x,y:f.y,
       choices:[c,3],ratio:this.shops[key],cost,frontier:f},h=g.clone(false);
      try{this.applySearch(h,o);this.freeClosure(h,[]);}catch{continue;}
      if(h.hp>need(h))alternatives.push({o,h,score:this.forecast(h).score});
     }
    }
    alternatives.sort((a,b)=>b.score-a.score);
    if(alternatives.length){const o=alternatives[0].o;this.applySearch(g,o);plan.push(o);continue;}
    if(g.items.superPotion>0){
     const o={kind:'item',category:'water',item:'superPotion'};
     this.applySearch(g,o);plan.push(o);continue;
    }
    if(bestEffort)return;
    this.stats.lastMedical={hp:g.hp,required,gold:g.money,shopCost:20+10*g.flags.times1*(g.flags.times1+1),
     reachableShops:frontier.filter(f=>this.shops[`${f.fid}:${f.x},${f.y}`]).length,heldHealing:g.items.superPotion||0};
    throw Error('No reachable survival budget');
   }
   const deficit=required-g.hp+1,total=pots.reduce((v,p)=>v+p.value,0);
   const reveal=p=>{
    const h=g.clone(false),op=make(p.f);this.applySearch(h,op);this.freeClosure(h,[]);
    const next=this.nav.computeFrontier(h,{allowZoneDmg:false}).frontier;
    const available=next.filter(f=>!f.hasEv&&['redPotion','bluePotion'].includes(f.info?.id))
     .reduce((n,f)=>n+(f.info.id==='redPotion'?50:200)*(this.engine.FLOORS_BASE[f.fid].ratio||1),0);
    return available+h.hp-g.hp-total+Math.max(0,required-need(h));
   };
   if(total<deficit){
    // Collecting an entrance potion can expose more supplies and free upgrades.
    // Refresh reachability after every pickup instead of declaring failure early.
    const ranked=pots.slice().sort((a,b)=>a.value-b.value).slice(0,12);
    for(const p of ranked){try{p.reveal=reveal(p);}catch{p.reveal=-Infinity;}}
    ranked.sort((a,b)=>b.reveal-a.reveal||a.value-b.value);
    const o=make(ranked[0].f);this.applySearch(g,o);plan.push(o);continue;
   }
   const cap=Math.min(total,deficit+Math.max(...pots.map(p=>p.value)));
   const dp=new Uint8Array(cap+1),prev=new Int32Array(cap+1).fill(-1),which=new Int16Array(cap+1).fill(-1);
   dp[0]=1;
   for(let i=0;i<pots.length;i++){
    const v=pots[i].value;
    for(let sum=cap-v;sum>=0;sum--)if(dp[sum]&&!dp[sum+v]){
     dp[sum+v]=1;prev[sum+v]=sum;which[sum+v]=i;
    }
   }
   let sum=deficit;while(sum<=cap&&!dp[sum])sum++;
   if(sum>cap)throw Error('No survival subset');
   const selected=[];while(sum>0){selected.push(pots[which[sum]]);sum=prev[sum];}
   for(const p of selected){try{p.reveal=reveal(p);}catch{p.reveal=-Infinity;}}
   selected.sort((a,b)=>b.reveal-a.reveal||a.value-b.value);
   for(const p of selected){
    if(g.hp>need(g))return;
    if(!g.getBlockInfo(p.f.x,p.f.y,p.f.fid))continue;
    const o=make(p.f);this.applySearch(g,o);plan.push(o);this.freeClosure(g,plan);
   }
  }
  if(!bestEffort)throw Error('Supply search budget exceeded');
 }
 prepareHealth(g,o,plan) {
  if(o.category==='fight')this.collectHealth(g,plan,state=>state.getEnemyDamage(o.id));
  if(!this.previewSites.has(`${o.floor}:${o.x},${o.y}`)&&o.item!=='bomb')return;
  let after=g.clone(false);
  try{this.applySearch(after,o);}
  catch(e){
   const match=String(e.message).match(/dmg[=:]\s*(\d+)/);
   if(!match)return;
   this.collectHealth(g,plan,+match[1]);
   after=g.clone(false);try{this.applySearch(after,o);}catch{return;}
  }
  const spawned=new Set();
  for(const fid of this.engine.DATA.main.floorIds)for(let y=1;y<=11;y++)for(let x=1;x<=11;x++){
   const a=after.getBlockInfo(x,y,fid),b=g.getBlockInfo(x,y,fid);
   if(a?.cls==='enemys'&&(b?.id!==a.id))spawned.add(`${fid}:${x},${y}`);
  }
  if(spawned.size<2)return;
  const scout=after.clone(false);let reserve=Math.max(0,g.hp-after.hp),steps=0;
  while(spawned.size&&steps++<40){
   const fr=this.nav.computeFrontier(scout,{allowZoneDmg:false});
   const enemies=fr.frontier.filter(f=>{
    if(f.info?.cls!=='enemys'||!spawned.has(`${f.fid}:${f.x},${f.y}`))return false;
    for(const p of this.patterns)if(p.fid===f.fid&&!scout.policyPatternsDone?.has(p.id))
     if(p.positive.some(c=>c.x===f.x&&c.y===f.y&&this.matches(scout,p,c)))return false;
    return Number.isFinite(scout.getEnemyDamage(f.info.id));
   }).sort((a,b)=>scout.getEnemyDamage(a.info.id)-scout.getEnemyDamage(b.info.id));
   const f=enemies[0];if(!f)break;
   reserve+=scout.getEnemyDamage(f.info.id);
   // Symbolic effect query estimates a budget, never replaces execution or grading.
   scout.floorId=f.fid;scout.x=f.ax;scout.y=f.ay;
   scout.removeBlock(f.x,f.y,f.fid);scout._afterBattle(f.fid,f.x,f.y,f.info.id);
   scout._checkAutoEvents();this.markPatterns(scout);this.cache.delete(scout);this.frCache.delete(scout);
   spawned.delete(`${f.fid}:${f.x},${f.y}`);
  }
  if(reserve>0){
   this.stats.lastCombatBudget={floor:o.floor,x:o.x,y:o.y,hp:g.hp,required:reserve,spawned:spawned.size};
   this.collectHealth(g,plan,reserve,{bestEffort:true});
   const canEscape=['bomb','centerFly','upFly','downFly','earthquake'].some(k=>g.items[k]>0);
   if(g.hp<=reserve&&!canEscape)throw Error('Insufficient budget for the closed combat region');
  }
 }
 progressKey(g){
  const sets=o=>Object.entries(o).map(([f,v])=>[f,[...v].sort()]);
  const fr=this.nav.computeFrontier(g,{allowZoneDmg:false});
  const reach=Object.entries(fr.reachable).map(([f,m])=>[f,Buffer.from(m).toString('base64')]);
  const hidden=Object.entries(g.visited).filter(([f])=>this.engine.FLOORS_BASE[f].isHide);
  return crypto.createHash('sha256').update(JSON.stringify([g.hp,g.atk,g.def,g.money,g.items,g.flags,
   g.maps,g.fgmaps,sets(g.eventsActive),sets(g.disabledBlocks),g.tradersDone,g.enemys,reach,hidden])).digest('hex');
 }
 // Exact world identity; poses in the same safe reachable region are contracted.
 // HP labels are kept separately; map potions remain in the signature.
 key(g) {
  const sets=o=>Object.entries(o).map(([k,v])=>[k,[...v].sort()]);
  const fr=this.nav.computeFrontier(g,{allowZoneDmg:false});
  const reach=Object.entries(fr.reachable).map(([f,m])=>[f,Buffer.from(m).toString('base64')]);
  return crypto.createHash('sha256').update(JSON.stringify([
   g.atk,g.def,g.money,g.items,g.flags,g.maps,g.fgmaps,sets(g.eventsActive),
   sets(g.disabledBlocks),g.tradersDone,g.visited,g.maxVisitedIdx,g.enemys,reach,[...(g.policyPatternsDone||[])].sort(),[...(g.policyEquipment||[])].sort(),[...(g.policyAcquiredSites||[])].sort(),g.policyTabu||[],g.policyFailureCharges||[]
  ])).digest('hex');
 }
 growthPotential(g,fr,highest,{ignoreKeyInventory=false,reserveKey=null,strictDoors=false}={}) {
  const currentRatio=this.engine.FLOORS_BASE[this.engine.DATA.main.floorIds[highest]].ratio;
  // Look through the rest of the current growth region; region boundaries come
  // from map metadata, not a fixed list of floors or action coordinates.
  let horizon=highest;
  while(horizon+1<this.engine.DATA.main.floorIds.length&&
    this.engine.FLOORS_BASE[this.engine.DATA.main.floorIds[horizon+1]].ratio===currentRatio)horizon++;
  const ids=this.engine.DATA.main.floorIds.slice(0,horizon+1),fi=new Map(ids.map((f,i)=>[f,i]));
  const size=ids.length*169,dist=new Int16Array(size).fill(32767),prev=new Int32Array(size).fill(-1),buckets=[[]];
  const pos=(f,x,y)=>fi.get(f)*169+y*13+x;
  for(const [fid,m] of Object.entries(fr.reachable))if(fi.has(fid))
   for(let k=0;k<169;k++)if(m[k]){const u=fi.get(fid)*169+k;dist[u]=0;buckets[0].push(u);}
  const enter=(fid,x,y)=>{
   const inf=g.getBlockInfo(x,y,fid);
   const unit=50*(this.engine.FLOORS_BASE[fid].ratio||1);
   const hazard=this.explicitHazards?g.getTileCheckDamage(x,y,fid):0;
   if(!inf||inf.cls==='items'||['upFloor','downFloor'].includes(inf.id))return Math.ceil(hazard/unit);
   if(inf.cls==='npcs')return 1;
   if(inf.id==='lava')return g.items.snow>0?1:Infinity;
   if(inf.cls==='enemys'){
    const damage=g.getEnemyDamage(inf.id);
    if(!Number.isFinite(damage))return Infinity;
    return Math.ceil((damage+hazard)/unit);
   }
   if(/Door$/.test(inf.id)){
    const key=inf.id.replace(/Door$/,'Key');
    const ordinary=['yellowKey','blueKey','redKey'].includes(key);
    if(!ordinary&&strictDoors)return Infinity;
    if(!ignoreKeyInventory&&ordinary&&g.items[key]<=Number(key===reserveKey))return Infinity;
    return 1;
   }
   if(g.eventsActive[fid].has(`${x},${y}`)||['fakeWall','fakeWall2','flower'].includes(inf.id))return 1;
   if(inf.canBreak&&g.items.pickaxe>0&&this.reserveTool!=='pickaxe')return 1;
   if(this.gateOpeners&&this.dependencies?.has(`${fid}:${x},${y}`)&&this.gateOpeners(g,fid,x,y).length)return 1;
   return Infinity;
  };
  const portals=this.livePortals?this.livePortals(g):(this.portalEdges||[]);
  const put=(v,d,u)=>{if(d<dist[v]&&d<=128){dist[v]=d;prev[v]=u;if(!buckets[d])buckets[d]=[];buckets[d].push(v);}};
  for(let d=0;d<=128;d++) {
   const q=buckets[d]||[];
   for(let i=0;i<q.length;i++){
    const u=q[i];if(dist[u]!==d)continue;
    const fid=ids[Math.floor(u/169)],k=u%169,x=k%13,y=Math.floor(k/13);
    const stair=['upFloor','downFloor'].includes(g.getBlockInfo(x,y,fid)?.id);
    if(!stair||fr.reachable[fid]?.[k])for(const z of this.engine.DIRS){
     const nx=x+z.dx,ny=y+z.dy;if(nx<1||nx>11||ny<1||ny>11)continue;
     const cost=enter(fid,nx,ny);if(Number.isFinite(cost))put(pos(fid,nx,ny),d+cost,u);
    }
    const cf=this.engine.FLOORS_BASE[fid].changeFloor?.[`${x},${y}`];
    if(cf&&stair){
     const to=g._resolveFloorId(fid,cf.floorId),land=this.engine.FLOORS_BASE[to]?.[cf.stair];
     if(fi.has(to)&&land)put(pos(to,...land),d,u);
    }
    for(const portal of portals)if(portal.fid===fid&&portal.x===x&&portal.y===y&&fi.has(portal.to))
     put(pos(portal.to,...portal.loc),d+1,u);
   }
  }
  const firstBarrier=u=>{
   let first=u;const seen=new Set();
   while(prev[u]>=0&&!seen.has(u)){
    seen.add(u);
    const fid=ids[Math.floor(u/169)],k=u%169,x=k%13,y=Math.floor(k/13);
    // A potion/key has zero resource cost in the relaxed path, but is still
    // a physical interaction that must be executed before walking beyond it.
    if(g.getBlockInfo(x,y,fid)||g.eventsActive[fid].has(`${x},${y}`)||portals.some(p=>p.fid===fid&&p.x===x&&p.y===y)||
       (this.explicitHazards&&!g.isWalkablePassThrough(x,y,fid,false)))first=u;
    u=prev[u];
   }
   const f=ids[Math.floor(first/169)],k=first%169;
   return {fid:f,x:k%13,y:Math.floor(k/13)};
  };
  const targets=[],keys=[],routes=[];
  for(const fid of ids)for(let y=1;y<=11;y++)for(let x=1;x<=11;x++){
   const inf=g.getBlockInfo(x,y,fid),def=inf&&this.itemDefs[inf.id];
   const d=dist[pos(fid,x,y)];if(d===32767)continue;
   if(inf||g.eventsActive[fid].has(`${x},${y}`))routes.push({fid,x,y,id:inf?.id||'script',
    cls:inf?.cls||'event',hasEv:g.eventsActive[fid].has(`${x},${y}`),
    obstacles:d,first:firstBarrier(pos(fid,x,y))});
   if(inf&&/Key$/.test(inf.id))keys.push({fid,x,y,id:inf.id,obstacles:d,
     first:firstBarrier(pos(fid,x,y)),value:1/(1+d)});
   if(!def?.itemEffect||!/(?:hero\.(?:atk|def))/.test(def.itemEffect))continue;
   const core={status:{hero:{atk:g.atk,def:g.def},thisMap:this.engine.FLOORS_BASE[fid]},
    values:this.engine.DATA.values,setFlag:()=>{}};
   try{new Function('core',def.itemEffect)(core);}catch{continue;}
   const gain=core.status.hero.atk-g.atk+core.status.hero.def-g.def;
   if(gain>0)targets.push({fid,x,y,id:inf.id,gain,slot:def.equip?.type??null,obstacles:d,first:firstBarrier(pos(fid,x,y)),value:gain/(1+d)});
  }
  targets.sort((a,b)=>b.value-a.value);
  keys.sort((a,b)=>b.value-a.value);
  return {value:targets.slice(0,3).reduce((v,t)=>v+t.value,0),targets:targets.slice(0,3),allTargets:targets,keys,routes,
   locate:(fid,x,y)=>{
    if(!fi.has(fid))return null;
    let u=pos(fid,x,y);const d=dist[u],need={yellowKey:0,blueKey:0,redKey:0},seen=new Set(),barriers=[];
    while(prev[u]>=0&&!seen.has(u)){
     seen.add(u);const f=ids[Math.floor(u/169)],k=u%169,info=g.getBlockInfo(k%13,Math.floor(k/13),f);
     if(info||g.eventsActive[f].has(`${k%13},${Math.floor(k/13)}`))barriers.push({fid:f,x:k%13,y:Math.floor(k/13),id:info?.id,cls:info?.cls});
     if(info&&/Door$/.test(info.id)){const key=info.id.replace(/Door$/,'Key');if(key in need)need[key]++;}
     u=prev[u];
    }
    return d===32767?null:{fid,x,y,obstacles:d,keysNeeded:need,barriers,first:firstBarrier(pos(fid,x,y))};
   }};
 }
 forecast(g) {
  if(this.cache.has(g))return this.cache.get(g);
  const fr=this.nav.computeFrontier(g,{allowZoneDmg:false});
  let highest=1;
  for(const fid of Object.keys(fr.reachable)) {
   const i=this.engine.DATA.main.floorIds.indexOf(fid);
   if(!this.engine.FLOORS_BASE[fid].isHide)highest=Math.max(highest,i);
  }
  let potions=0,loss=0,blocked=0,enemies=0,criticalLoss=0,criticalBlocked=0;const keySupply={yellowKey:0,blueKey:0,redKey:0},potionValues=[];
  let regionEnd=highest;
  const regionRatio=this.engine.FLOORS_BASE[this.engine.DATA.main.floorIds[highest]].ratio;
  while(regionEnd+1<this.engine.DATA.main.floorIds.length&&
   this.engine.FLOORS_BASE[this.engine.DATA.main.floorIds[regionEnd+1]].ratio===regionRatio)regionEnd++;
  for(const fid of this.engine.DATA.main.floorIds.slice(0,regionEnd+1)) {
   const ratio=this.engine.FLOORS_BASE[fid].ratio||1;
   for(let y=1;y<=11;y++)for(let x=1;x<=11;x++) {
    const info=g.getBlockInfo(x,y,fid);if(!info)continue;
    if(info.id==='redPotion'){potions+=50*ratio;potionValues.push(50*ratio);}
    if(info.id==='bluePotion'){potions+=200*ratio;potionValues.push(200*ratio);}
    if(info.id in keySupply)keySupply[info.id]++;
    if(info.cls==='enemys') {
     enemies++;const d=g.getEnemyDamage(info.id);
     const critical=!!this.engine.FLOORS_BASE[fid].afterBattle?.[`${x},${y}`];
     if(!Number.isFinite(d)){blocked++;if(critical)criticalBlocked++;}
     else {loss+=d;if(critical)criticalLoss+=d;}
    }
   }
  }
  const hp=g.hp+potions;
  // An explicitly approximate continuation model. It assumes fighting remaining
  // regional enemies; the beam can improve by opening routes and revisiting later.
  const cost=20+10*g.flags.times1*(g.flags.times1+1);
  const hpRate=100*(g.flags.times1+1)/cost;
  let cash=g.money,n=g.flags.times1,cashHP=0;
  while(cash>=20+10*n*(n+1)){
   cash-=20+10*n*(n+1);cashHP+=100*(n+1);n++;
  }
  cashHP+=cash*100*(n+1)/(20+10*n*(n+1));
  potionValues.sort((a,b)=>a-b);
  const typicalPotion=potionValues[Math.floor(potionValues.length/2)]||100*(g.flags.times1+1);
  let keyValue=0;
  for(const k of Object.keys(keySupply)){
   const supply=keySupply[k]+(g.items[k]||0);
   const scarcity=Math.sqrt((keySupply.yellowKey+(g.items.yellowKey||0)+1)/(supply+1));
   keyValue+=(g.items[k]||0)*typicalPotion*scarcity;
  }
  const budget=hp+cashHP;
  const predicted=criticalLoss+this.risk*(loss-criticalLoss)+
   criticalBlocked*budget+this.risk*(blocked-criticalBlocked)*budget/Math.max(enemies,1);
  const score=budget-predicted+keyValue;
  const progress=['ambush3','f10_win','f26_princess','f40_win','f50_talked','f49_sealed','TE']
   .reduce((n,k)=>n+Boolean(g.flags[k]),0)+.05*(g.policyMilestones?.size||0);
  const growth=this.growthPotential(g,fr,highest);
  const result={highest,potions,loss,blocked,enemies,hp,score,progress,growth,keySupply,keyValue,regionEnd,cashHP,criticalLoss,criticalBlocked,predicted};
  this.cache.set(g,result);return result;
 }
 rank(g) {
  const f=this.forecast(g);
  return [f.progress,g.atk+g.def+f.growth.value,f.highest,f.score,g.hp,g.money];
 }
 directedGrowth(node,goalIndex=0) {
  const g=node.g.clone(false),plan=[...node.plan],startStats=g.atk+g.def;
  const visited=new Set(),trace=[];
  for(let depth=0;depth<12;depth++){
   const f=this.forecast(g),targets=f.growth.targets;
   const target=targets[Math.min(goalIndex,targets.length-1)];
   if(!target)return null;
   const frontier=this.nav.computeFrontier(g,{allowZoneDmg:false}).frontier;
   let barrier=target.first;
   let action=frontier.find(o=>o.fid===barrier.fid&&o.x===barrier.x&&o.y===barrier.y);
   if(!action)return null;
   let needed=action.info?.id?.replace(/Door$/,'Key');
   if(/Door$/.test(action.info?.id||'')&&!g.items[needed]){
    const resource=f.growth.keys.find(k=>{
     if(k.id!==needed)return false;
     const b=frontier.find(o=>o.fid===k.first.fid&&o.x===k.first.x&&o.y===k.first.y);
     return b&&(!/Door$/.test(b.info?.id||'')||g.items[b.info.id.replace(/Door$/,'Key')]>0);
    });
    if(!resource)return null;
    barrier=resource.first;action=frontier.find(o=>o.fid===barrier.fid&&o.x===barrier.x&&o.y===barrier.y);
   }
   const o={kind:'interact',category:action.info?.cls==='enemys'?'fight':'event',
    id:action.info?.id||'script',floor:action.fid,x:action.x,y:action.y,
    choices:[],frontier:action,
    strategicIntent:{type:'acquire-growth',target:{floor:target.fid,x:target.x,y:target.y,id:target.id},
     estimatedBarriers:target.obstacles,missingKey:needed}};
   try{this.prepareHealth(g,o,plan);this.applySearch(g,o);plan.push(o);this.freeClosure(g,plan);}
   catch{return null;}
   if(!this.valid(node.g,g))return null;
   trace.push(o.strategicIntent);
   if(g.atk+g.def>startStats)return {g,plan,strategicTrace:trace};
   const key=this.key(g);if(visited.has(key))return null;visited.add(key);
  }
  return null;
 }
 select(nodes) {
  for(const n of nodes){n.rank=this.rank(n.g);n.forecast=this.forecast(n.g);}
  const orders=[
   (a,b)=>compareTuple(b.rank,a.rank),
   (a,b)=>b.forecast.progress-a.forecast.progress||b.forecast.score-a.forecast.score,
   (a,b)=>b.forecast.progress-a.forecast.progress||b.g.atk-a.g.atk||b.g.def-a.g.def,
   (a,b)=>b.forecast.progress-a.forecast.progress||b.g.def-a.g.def||b.g.atk-a.g.atk,
   (a,b)=>b.forecast.progress-a.forecast.progress||b.g.money-a.g.money||b.forecast.score-a.forecast.score,
   (a,b)=>b.forecast.progress-a.forecast.progress||b.forecast.highest-a.forecast.highest||b.forecast.score-a.forecast.score
  ];
  const out=[],used=new Set();
  for(const order of orders){
   const sorted=[...nodes].sort(order),buckets=new Set();let count=0;
   for(const n of sorted){
    const k=[n.g.maxVisitedIdx,n.g.atk,n.g.def,n.g.flags.times1,n.g.items.yellowKey,n.g.items.blueKey].join(',');
    if(used.has(n)||buckets.has(k))continue;
    out.push(n);used.add(n);buckets.add(k);count++;
    if(count>=Math.ceil(this.width/orders.length)||out.length>=this.width)break;
   }
   if(out.length>=this.width)break;
  }
  for(const n of nodes.sort(orders[0]))if(!used.has(n)){
   out.push(n);if(out.length>=this.width)break;
  }
  return out;
 }
 solve({onProgress=()=>{},resume=null}={}) {
  const begin=Date.now(),deadline=begin+this.seconds*1000;
  const g=new this.engine.MotaGame(false),plan=[];
  if(resume)for(const o of resume){this.applySearch(g,o);plan.push(o);}
  this.freeClosure(g,plan);
  let beam=[{g,plan}],best=null,checkpoint=beam[0],seen=new Map();
  seen.set(this.key(g),g.hp);
  for(let depth=0;depth<this.maxDepth&&beam.length&&Date.now()<deadline;depth++){
   const pool=[];
   for(let ni=0;ni<beam.length;ni++){
    const node=beam[ni];
    if(Date.now()>=deadline)break;
    this.stats.expanded++;
    if(ni%Math.max(1,Math.ceil(beam.length/6))===0)
     for(let goal=0;goal<3;goal++){
      const child=this.directedGrowth(node,goal);if(!child)continue;
      const k=this.key(child.g),old=seen.get(k);
      if(old===undefined||old<child.g.hp){seen.set(k,child.g.hp);pool.push(child);}
     }
    for(const o of this.options(node.g)){
     if(Date.now()>=deadline)break;
     this.stats.simulated++;
     const h=node.g.clone(false),p=[...node.plan];
     try{this.prepareHealth(h,o,p);this.applySearch(h,o);p.push(o);this.freeClosure(h,p);}catch{this.stats.rejected++;continue;}
     if(!this.valid(node.g,h)){this.stats.rejected++;continue;}
     const k=this.key(h),old=seen.get(k);
     // Same full world/ATK/DEF/money and safe region: more HP is monotone in
     // this planning engine's battle/half-HP transforms. Native replay checks it.
     if(old!==undefined&&old>=h.hp){this.stats.duplicates++;continue;}
     seen.set(k,h.hp);
     const child={g:h,plan:p},v=terminalValue(h,this.goal);
     if(v){if(!best||compareTuple(v,terminalValue(best.g,this.goal))>0)best=child;}
     else pool.push(child);
    }
   }
   beam=this.select(pool);this.stats.depth=depth+1;
   if(beam.length)checkpoint=beam[0];
   onProgress({elapsed:(Date.now()-begin)/1000,stats:this.stats,labels:seen.size,
    best:best?snapshot(best.g):null,state:snapshot(checkpoint.g),
    forecast:this.forecast(checkpoint.g),checkpoint:{plan:checkpoint.plan,state:snapshot(checkpoint.g)}});
  }
  const result={status:best?'planning-engine-te':'no-complete-route',elapsed:(Date.now()-begin)/1000,
   stats:this.stats,best:best?snapshot(best.g):null,plan:best?best.plan:null,
   checkpoint:{state:snapshot(checkpoint.g),plan:checkpoint.plan},risk:this.risk};
  return result;
 }
}
if(require.main===module) {
 const args=process.argv.slice(2),get=(k,d)=>{const i=args.indexOf('--'+k);return i<0?d:args[i+1]};
 const id=get('id','search'),D=process.env.MOTA_OUTPUT||__dirname,CONTROL=process.env.MOTA_CONTROL||__dirname;
 const output=path.join(D,id);fs.mkdirSync(output,{recursive:true});
 const put=(n,v)=>{const p=path.join(output,n);fs.writeFileSync(p+'.tmp',JSON.stringify(v));fs.renameSync(p+'.tmp',p)};
 const agent=new CodePolicy({seconds:+get('seconds',180),width:+get('width',96),
  maxDepth:+get('depth',500),risk:+get('risk',1),toolPositions:+get('tools',4)});
 const resume=get('handoff',get('resume',null));
 let last=0;
 const result=agent.solve({resume:resume?JSON.parse(fs.readFileSync(resume)).checkpoint.plan:null,
  onProgress:p=>{if(Date.now()-last>5000){last=Date.now();put('PROGRESS.json',p);
    fs.writeFileSync(path.join(CONTROL,'LATEST_SEARCH.json'),JSON.stringify({id,elapsed:p.elapsed,stats:p.stats,state:p.state,best:p.best,forecast:{progress:p.forecast.progress,highest:p.forecast.highest,score:p.forecast.score,potions:p.forecast.potions}}));}}});
 result.source=get('source',null);
 put('RESULT.json',result);
 if(result.plan){
  try{const c=agent.compile(result.plan);put('route.h5route.json',c.route);put('DECISIONS.json',c.decisions);
   const matched=['hp','atk','def','money'].every(k=>c.terminal[k]===result.best[k]);
   if(matched){result.compiled={...c.terminal,won:c.terminal.flags.won};put('RESULT.json',result);}
   put('COMPILE.json',{status:matched?'matched':'state-mismatch',terminal:c.terminal,expected:result.best});}
  catch(e){put('COMPILE.json',{status:'rejected',error:e.message});}
 }
 put('COMPLETE.json',{status:result.status,best:result.best,stats:result.stats,elapsed:result.elapsed});
 fs.writeFileSync(path.join(CONTROL,id+'-RESULT.json'),JSON.stringify(result));
 console.log(JSON.stringify({id,status:result.status,best:result.best,state:result.checkpoint.state,stats:result.stats,elapsed:result.elapsed}));
}
module.exports={CodePolicy};
