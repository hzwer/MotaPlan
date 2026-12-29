'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),{CodePolicy}=require('../solver/search'),F=require('../opening/features');
const version=process.argv.includes('--local')?4:3;
const a=new CodePolicy({seconds:1}),S=F.schema(a,version);F.init(a);
const {MotaGame,DIRS}=a.engine,originalStep=MotaGame.prototype.step,originalItem=MotaGame.prototype.useItem,
 originalEvent=MotaGame.prototype._runFloorEvent,originalChoice=MotaGame.prototype._nextChoice;
let inside=false,shop=null,rows=[];
function capture(g,o,run){
 if(inside)return run();const before=g.clone(false);let result;
 inside=true;try{result=run();}finally{inside=false;a.frCache.delete(g);a.cache.delete(g);a.markPatterns(g);}
 if(g.hp>0)rows.push(F.vector(a,before,o,g,S));return result;
}
MotaGame.prototype._runFloorEvent=function(fid,x,y,q){
 const previous=shop;shop=a.shops[`${fid}:${x},${y}`]?{fid,x,y}:null;
 try{return originalEvent.call(this,fid,x,y,q);}finally{shop=previous;}
};
MotaGame.prototype._nextChoice=function(q,d){
 const c=originalChoice.call(this,q,d);
 if(!inside&&shop&&c>=0&&c<3){
  inside=true;
  try{const h=this.clone(false),fr=a.nav.computeFrontier(this,{allowZoneDmg:false}),
   p=fr.frontier.find(p=>p.fid===shop.fid&&p.x===shop.x&&p.y===shop.y),
   o={kind:'shop',category:['hp','atk','def'][c],floor:shop.fid,x:shop.x,y:shop.y,choices:[c,3],frontier:p};
   if(p){a.applySearch(h,o);rows.push(F.vector(a,this,o,h,S));}
  }catch{}finally{inside=false;}
 }
 return c;
};
MotaGame.prototype.step=function(dir,q){
 const delta=DIRS.find(d=>d.name===dir),x=this.x+delta.dx,y=this.y+delta.dy,info=this.getBlockInfo(x,y),
 hasEv=this.eventsActive[this.floorId].has(`${x},${y}`),isShop=a.shops[`${this.floorId}:${x},${y}`];
 if(inside||isShop||(!info&&!hasEv)||['upFloor','downFloor'].includes(info?.id)){
  const result=originalStep.call(this,dir,q);a.frCache.delete(this);a.cache.delete(this);a.markPatterns(this);return result;
 }
 const id=info?.id,category=info?.cls==='enemys'?'fight':/Door$/.test(id||'')?'door':
  info?.cls==='items'?/Potion/.test(id)?'potion':'collect':'event';
 return capture(this,{kind:'interact',category,id,floor:this.floorId,x,y,choices:q?[...q]:[]},()=>originalStep.call(this,dir,q));
};
MotaGame.prototype.useItem=function(item){return capture(this,{kind:item==='superPotion'?'item':'tool',category:'tool',
 floor:this.floorId,x:this.x,y:this.y,item},()=>originalItem.call(this,item));};
const source=fs.readFileSync(process.argv[2]),trace=JSON.parse(source),
 {g}=require(path.join(a.gameDir,'fast_engine.js')).run(trace.tokens);
if(!(g.flags.won&&g.flags.TE&&g.hp>0))throw Error('Teacher did not reach a living true ending');
const log=v=>Math.sign(v)*Math.log1p(Math.abs(v)),scales=S.names.map((_,i)=>{
 const x=rows.map(r=>Math.abs(log(r[i]))).filter(v=>v>0).sort((a,b)=>a-b);return x[Math.floor(x.length*.6)]||1;}),
 weights=S.names.map((n,i)=>{
 if(n.startsWith('local_'))return 0.000001;
 if(n.startsWith('availability_')||n.startsWith('abilityDelta_')||n.startsWith('sourceDelta_')||n.startsWith('exposure_'))return 8;
 if(n.startsWith('kind_')||n.startsWith('tool_')||n.startsWith('boss_')||n.startsWith('buy_'))return 8;
 if(n.startsWith('flag_')||n.startsWith('item_')||n.startsWith('remaining_'))return 5;
 if(['atk','def','weaponCount','armorCount','regionRatio'].includes(n))return 6;
 if(['hp','money'].includes(n))return .5;
 if(n.includes('Delta')||n==='battleLoss')return 3;
 return 1.5;
});
const vectors=rows.map(r=>r.map((v,i)=>log(v)/scales[i]));
let seed=314159;for(let i=vectors.length-1;i>0;i--){seed=(Math.imul(seed,1664525)+1013904223)>>>0;let j=seed%(i+1);[vectors[i],vectors[j]]=[vectors[j],vectors[i]];}
const model={schema:S,scales,weights,vectors,source:{teacher:{hp:g.hp,atk:g.atk,def:g.def},sha256:crypto.createHash('sha256').update(source).digest('hex'),
 method:'Shuffled coordinate-free state/action-effect prototypes. No coordinates, floor IDs, ordinary monster IDs, action order or route positions stored.'}};
const D=process.env.MOTA_OUTPUT||__dirname;fs.writeFileSync(path.join(D,`CASE_MODEL-v${version}-raw.json`),JSON.stringify(model));
if(version===3)fs.writeFileSync(path.join(__dirname,'CASE_MODEL-v3-raw.json'),JSON.stringify(model));
console.log(JSON.stringify({prototypes:vectors.length,features:S.names.length,teacher:model.source.teacher}));
