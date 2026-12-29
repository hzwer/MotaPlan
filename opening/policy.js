'use strict';
const fs=require('fs'),path=require('path'),{RulePolicy}=require('../solver/actions'),{snapshot,terminalValue,compareTuple}=require('../solver/agent'),
 F=require('./features'),{pickupFor}=require('./pickup');
class CasePolicy extends RulePolicy{
 constructor(opts){super(opts);this.caseModel=require('./records').decode(JSON.parse(fs.readFileSync(opts.model)));F.init(this);
  this.width=opts.width||2;this.stats.caseDistances=0;this.stats.prototypeCount=this.caseModel.vectors.length;
  this.metric=require('./metric').compileMetric(this.caseModel);
  this.bounds=opts.bounds&&this.width===1&&this.caseModel.schema.version===4;
  this.horizon=opts.horizon||0;
  this.firstRegion=!!opts.firstRegion||this.caseModel.source?.scope==='first-region';
  this.strategy=opts.strategic?require('../solver/strategy'):null;
  this.stats.forks=0;this.stats.lookahead=0;this.stats.freePickups=0;
  if(this.bounds){
   if(!this.caseModel.weights.every(weight=>Number.isFinite(weight)&&weight>=0))throw Error('Invalid distance weights');
   this.stats.pruned=0;
  }}
 orderedChoices(game,neighbors,before){
  const options=this.choices(game,neighbors);
  if(!this.bounds)return options.map((option,index)=>({option,index,lower:0}));
  const {schema,weights,vectors,scales}=this.caseModel;
  const prefix=this.transform(before);
  const candidates=neighbors.map(({i:prototype})=>{
   const target=vectors[prototype];
   let sum=0;
   for(let index=0;index<prefix.length;index++){
    const diff=prefix[index]-target[index];
    sum+=diff*diff*weights[index];
   }
   return {target,sum};
  });
  return options.map((option,index)=>{
   const local=F.neighborhood(game,option),offset=schema.names.length-local.length;
   const values=local.map((value,slot)=>Math.log1p(value)/scales[offset+slot]);
   const kind=option.kind==='shop'?'shop':option.kind==='tool'?'tool':option.kind==='item'?'water':option.category;
   const kindIndex=schema.names.indexOf('kind_'+kind);
   let lower=Infinity;
   for(const candidate of candidates){
    let sum=candidate.sum;
    if(kindIndex>=0){
     const diff=Math.log1p(1)/scales[kindIndex]-candidate.target[kindIndex];
     sum+=diff*diff*weights[kindIndex];
    }
    for(let slot=0;slot<values.length;slot++){
     const diff=values[slot]-candidate.target[offset+slot];
     sum+=diff*diff*weights[offset+slot];
    }
    lower=Math.min(lower,sum/schema.names.length);
   }
   return {option,index,lower};
  }).sort((left,right)=>left.lower-right.lower||left.index-right.index);
 }
 probe(game,remaining,limit){
  if(!remaining||game.flags.won||this.firstRegion&&game.flags.f10_win)
   return {steps:0,loss:0,keys:game.items.yellowKey,hp:game.hp};
  const pickup=this.firstRegion&&pickupFor(this,game);
  if(pickup)return this.probe(pickup.after,remaining,limit);
  const schema=this.caseModel.schema,before=F.state(this,game,schema),neighbors=this.nearestState(game);
  const progress=this.progressKey(game),ranked=[];
  for(const {option,lower} of this.orderedChoices(game,neighbors,before)){
   if(lower>1e-7||limit.left<=0||Date.now()>=limit.deadline)break;
   limit.left--;this.stats.lookahead++;
   const after=game.clone(false);
   try{this.applySearch(after,option);}catch{continue;}
   if(!this.valid(game,after)||progress===this.progressKey(after))continue;
   const vector=this.transform(F.vector(this,game,option,after,schema,before));
   const loss=Math.min(...neighbors.map(candidate=>this.distance(vector,this.caseModel.vectors[candidate.i])));
   if(loss<=1e-7)ranked.push({after,loss});
  }
  ranked.sort((left,right)=>left.loss-right.loss);
  let best={steps:0,loss:0,keys:game.items.yellowKey,hp:game.hp};
  for(const child of ranked.slice(0,2)){
   const tail=this.probe(child.after,remaining-1,limit);
   const result={...tail,steps:tail.steps+1,loss:tail.loss+child.loss};
   if(result.steps>best.steps||result.steps===best.steps&&result.loss<best.loss)best=result;
  }
  return best;
 }
 breakTies(pool,deadline,parent){
  if(!this.horizon||!this.bounds||pool.length<2)return;
  const tied=pool.filter(child=>child.loss===pool[0].loss).slice(0,4);
  if(tied.length<2)return;
  this.stats.forks++;
  const probes=tied.map(child=>({...this.probe(child.g,this.horizon,{left:48,deadline}),
   openings:this.strategy?.strategyIntent(parent,child.g,child.plan.at(-1)).openings||0}));
  const indices=probes.map((record,index)=>index);
  indices.sort((left,right)=>probes[right].openings-probes[left].openings||probes[right].steps-probes[left].steps||
   probes[left].loss-probes[right].loss||probes[right].keys-probes[left].keys||probes[right].hp-probes[left].hp);
  const winner=indices[0],selected=tied[winner];
  selected.plan.at(-1).lookahead={probes,winner};
  pool[winner]=pool[0];pool[0]=selected;
 }
 transform(values){return this.metric.prepare(values.map((value,index)=>Math.sign(value)*Math.log1p(Math.abs(value))/this.caseModel.scales[index]));}
 distance(query,target,end){return this.metric.distance(query,target,end);}
 nearestState(g){const x=this.transform([...F.state(this,g,this.caseModel.schema)]),end=this.caseModel.schema.stateSize,
 scores=this.caseModel.vectors.map((y,i)=>({i,d:this.distance(x,y,end)}));scores.sort((a,b)=>a.d-b.d);return scores.slice(0,48);}
 choices(g,neighbors){
  const fr=this.nav.computeFrontier(g,{allowZoneDmg:false}),out=this.interactions(g,fr);
  const names=this.caseModel.schema.names,tools=new Set();
  for(const n of neighbors)for(const item of F.TOOLS){const i=names.indexOf('tool_'+item);if(i>=0&&this.caseModel.vectors[n.i][i]>0)tools.add(item);}
  if(tools.has('superPotion')&&g.items.superPotion>0)out.push({kind:'item',category:'water',item:'superPotion'});
  const floors=new Set([g.floorId]),fi=this.engine.DATA.main.floorIds.indexOf(g.floorId);
  for(const i of [fi-1,fi+1])if(i>=0&&i<this.engine.DATA.main.floorIds.length)floors.add(this.engine.DATA.main.floorIds[i]);
  if(tools.has('snow')&&g.items.snow>0)for(const [fid,mask]of Object.entries(fr.reachable)){
   let adjacent=false;
   for(let y=1;y<=11&&!adjacent;y++)for(let x=1;x<=11&&!adjacent;x++)if(mask[y*13+x])
    adjacent=this.engine.DIRS.some(d=>g.getBlockInfo(x+d.dx,y+d.dy,fid)?.id==='lava');
   if(adjacent)floors.add(fid);
  }
  if([...tools].some(t=>t!=='superPotion'))for(const o of this.options(g,{toolFloors:floors,allowedTools:tools}))
   if(o.kind==='tool'&&tools.has(o.item))out.push(o);
  return this.uniqueActions(out);
 }
 solve({onProgress=()=>{},onArchive=()=>{},resume=null,archive=null}={}){
  const start=Date.now(),deadline=start+this.seconds*1000,g=new this.engine.MotaGame(false),plan=[];
  if(resume)for(const o of resume){this.applySearch(g,o);plan.push(o);}
  let beam=[{g,plan,loss:0}],checkpoint=beam[0],best=null,seen=new Map(),lastSave=Date.now();
  if(archive){
   beam=[];
   for(const n of archive.nodes){const h=new this.engine.MotaGame(false);for(const o of n.plan)this.applySearch(h,o);
    if(JSON.stringify(snapshot(h))!==JSON.stringify(n.state))throw Error('Case archive state mismatch');
    beam.push({g:h,plan:n.plan,loss:n.loss||0});}
   if(beam.length)checkpoint=beam[0];
  }
  const save=()=>onArchive({nodes:beam.map(n=>({state:snapshot(n.g),plan:n.plan,loss:n.loss})),time:Date.now()});
  for(let depth=0;depth<2000&&beam.length&&Date.now()<deadline;depth++){
   if(this.firstRegion&&checkpoint.g.flags.f10_win)break;
   const pool=[];
   for(const n of beam){
    const pickup=this.firstRegion&&pickupFor(this,n.g);
    if(pickup){
     pool.push({g:pickup.after,index:0,plan:[...n.plan,pickup.action],loss:n.loss});
     this.stats.freePickups++;
     continue;
    }
    this.stats.expanded++;const neighbors=this.nearestState(n.g),before=F.state(this,n.g,this.caseModel.schema);
    const progress=this.progressKey(n.g);
    let cutoff=Infinity;
    for(const {option:o,index,lower} of this.orderedChoices(n.g,neighbors,before)){
     if(Date.now()>=deadline)break;
     if(this.bounds&&!n.g.flags.f50_talked&&!n.g.flags.TE&&n.loss+lower>cutoff){this.stats.pruned++;continue;}
     this.stats.simulated++;
     const h=n.g.clone(false);
     try{this.applySearch(h,o);}catch{this.stats.rejected++;continue;}
     if(this.bounds&&!h.flags.won&&n.loss+lower>cutoff){this.stats.pruned++;continue;}
     if(!this.valid(n.g,h)||progress===this.progressKey(h)){this.stats.rejected++;continue;}
     const x=this.transform(F.vector(this,n.g,o,h,this.caseModel.schema,before));
     let d=Infinity,prototype=null;
     for(const candidate of neighbors){const value=this.distance(x,this.caseModel.vectors[candidate.i]);this.stats.caseDistances++;
      if(value<d){d=value;prototype=candidate.i;}}
     if(this.bounds&&lower>d)throw Error('Invalid candidate lower bound');
     const child={g:h,index,plan:[...n.plan,{...o,statisticalIntent:{distance:d,prototype,features:'coordinate-free state and action effects'}}],loss:n.loss+d};
     const key=this.key(h)+':'+h.hp,old=seen.get(key);if(old!==undefined&&old<=child.loss)continue;seen.set(key,child.loss);
     const value=terminalValue(h,this.goal);if(value){if(!best||compareTuple(value,terminalValue(best.g,this.goal))>0)best=child;}else{
      pool.push(child);cutoff=Math.min(cutoff,child.loss);
     }
    }
   }
   pool.sort((a,b)=>a.loss-b.loss||b.g.hp-a.g.hp||a.index-b.index);
   this.breakTies(pool,deadline,beam[0].g);
   if(this.strategy&&pool.length&&this.width===1){
    const action=pool[0].plan.at(-1);
    action.macro=this.strategy.strategyIntent(beam[0].g,pool[0].g,action);
   }
   beam=pool.slice(0,this.width);
   this.stats.depth=depth+1;if(beam.length)checkpoint=beam[0];
   onProgress({elapsed:(Date.now()-start)/1000,stats:this.stats,state:snapshot(checkpoint.g),loss:checkpoint.loss,best:best?snapshot(best.g):null});
   if(Date.now()-lastSave>60000){save();lastSave=Date.now();}
   if(best)break;
  }
  save();
  return {status:best?'planning-engine-te':'no-complete-route',elapsed:(Date.now()-start)/1000,stats:this.stats,
   best:best?snapshot(best.g):null,plan:best?best.plan:null,checkpoint:{state:snapshot(checkpoint.g),plan:checkpoint.plan},loss:checkpoint.loss};
 }
}
if(require.main===module){
 const args=process.argv.slice(2),get=(k,d)=>{const i=args.indexOf('--'+k);return i<0?d:args[i+1];},
 D=process.env.MOTA_OUTPUT||__dirname,CONTROL=process.env.MOTA_CONTROL||__dirname,id=get('id','case-policy'),out=path.join(D,id);
 fs.mkdirSync(out,{recursive:true});const put=(n,v)=>{const p=path.join(out,n);fs.writeFileSync(p+'.tmp',JSON.stringify(v));fs.renameSync(p+'.tmp',p);};
 const a=new CasePolicy({model:get('model',path.join(D,'CASE_MODEL.json')),width:+get('width',2),seconds:+get('seconds',600),bounds:args.includes('--bounds'),horizon:+get('horizon',0),strategic:args.includes('--strategic'),firstRegion:args.includes('--first-region')}),resume=get('resume',null);let last=0;
 const archive=get('archive',null);
 const rewind=+get('rewind',0);
 const result=a.solve({archive:archive?JSON.parse(fs.readFileSync(archive)):null,onArchive:v=>put('CASE_ARCHIVE.json',v),
 resume:resume?JSON.parse(fs.readFileSync(resume)).checkpoint.plan.slice(0,rewind?-rewind:undefined):null,onProgress:v=>{
  put('PROGRESS.json',v);if(Date.now()-last>5000){last=Date.now();fs.writeFileSync(path.join(CONTROL,'CASE_PROGRESS.json'),JSON.stringify({id,...v}));}
 }});
 if(result.plan)try{const c=a.compile(result.plan);put('route.h5route.json',c.route);put('DECISIONS.json',c.decisions);result.compiled=c.terminal;}catch(e){put('COMPILE_ERROR.json',{error:e.message});}
 const {plan,state}=result.checkpoint;
 put('HANDOFF.json',{checkpoint:{state,plan:plan.map(({statisticalIntent,lookahead,macro,rule,...action})=>action)}});
 put('RESULT.json',result);put('COMPLETE.json',{status:result.status,best:result.best,stats:result.stats,elapsed:result.elapsed});
 fs.writeFileSync(path.join(CONTROL,id+'-RESULT.json'),JSON.stringify(result));console.log(JSON.stringify({id,status:result.status,best:result.best,stats:result.stats,checkpoint:result.checkpoint.state}));
}
module.exports={CasePolicy};
