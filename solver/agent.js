'use strict';
// Code policy: goal -> event/region options -> resource branches -> legal navigation.
// The supplied planning engine is a model; original H5 replay remains authoritative.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const DEFAULT_GAME = path.resolve(process.env.MOTA_GAME || path.join(__dirname, '../game-delivery'));
const TOOLS = ['pickaxe','bomb','centerFly','upFly','downFly','earthquake','bigKey','snow'];
function snapshot(g) {
  return {floor:g.floorId,x:g.x,y:g.y,hp:g.hp,atk:g.atk,def:g.def,money:g.money,
    purchases:g.flags.times1,items:{...g.items},flags:{...g.flags}};
}
function phase(g) {
  if (g.flags.won) return 'finished';
  if (g.flags.TE) return 'final-harvest';
  if (g.flags.f50_talked) return 'seal-and-return';
  if (g.flags.f26_princess && g.flags.f40_win) return 'prepare-true-ending';
  if (g.flags.f40_win) return 'late-economy';
  if (g.flags.f10_win && g.flags.realFly) return 'middle-growth';
  if (g.flags.f10_win) return 'second-region';
  if (g.flags.ambush3) return 'first-region';
  return 'opening-reset';
}
// Full identity, deliberately conservative. No unproved HP/Pareto dominance:
// more HP can lose more to half-HP events; attack/defense changes can change scripts.
function stateKey(g) {
  const sets = o => Object.fromEntries(Object.keys(o).sort().map(k=>[k,[...o[k]].sort()]));
  return crypto.createHash('sha256').update(JSON.stringify([
    g.floorId,g.x,g.y,g.dir,g.hp,g.atk,g.def,g.money,g.items,g.flags,g.maps,
    g.fgmaps,sets(g.eventsActive),sets(g.disabledBlocks),g.tradersDone,
    g.visited,g.maxVisitedIdx,g.enemys
  ])).digest('hex');
}
const {resourceGoals: objectives}=require('./objectives');
function objectiveValue(game,goal){
  if(!objectives.includes(goal))throw Error('Unknown objective');
  return goal==='yellow_keys'?game.items.yellowKey:game[goal];
}
function terminalValue(g, goal) {
  if (!(g.flags.won && g.flags.TE && g.hp>0)) return null;
  if(goal==='yellow_keys'||goal==='money')return [objectiveValue(g,goal),g.hp,g.atk+g.def,g.money,g.items.yellowKey];
  return goal==='hp' ? [g.hp,g.atk+g.def,g.money] :
    goal==='atk' ? [g.atk,g.hp,g.def,g.money] : [g.def,g.hp,g.atk,g.money];
}
function compareTuple(a,b) {
  for(let i=0;i<Math.max(a.length,b.length);i++) {
    const d=(a[i]||0)-(b[i]||0); if(d) return d;
  } return 0;
}
class HierarchicalAgent {
  constructor({gameDir=DEFAULT_GAME,goal='hp',width=24,fanout=24,maxDepth=1000,
    seconds=120,toolPositions=8,zoneDamage=true}={}) {
    if(!objectives.includes(goal)) throw Error('Unknown objective');
    Object.assign(this,{gameDir,goal,width,fanout,maxDepth,seconds,toolPositions,zoneDamage});
    this.engine=require(path.join(gameDir,'engine.js'));
    this.nav=require(path.join(gameDir,'frontier.js'));
    this.shops={};
    const walk=(v,fn)=>{if(!v||typeof v!=='object')return;fn(v);
      for(const c of Object.values(v))if(c&&typeof c==='object')walk(c,fn);};
    for(const [fid,floor] of Object.entries(this.engine.FLOORS_BASE))
      for(const [xy,event] of Object.entries(floor.events||{})){
        let shop=false,ratio=floor.ratio;
        walk(event,n=>{
          if(n.type==='insert'&&n.name==='商店')shop=true;
          if(n.type==='setValue'&&n.name==='flag:ratio'&&Number(n.value)>0)ratio=Number(n.value);
        });
        if(shop)this.shops[`${fid}:${xy}`]=ratio;
      }
    this.stats={expanded:0,simulated:0,rejected:0,duplicates:0,depth:0};
  }
  // Layer 1: constraints. Evaluate after each complete option, never repair state.
  valid(before,after) {
    if(after.hp<=0) return false;
    if(after.flags.won&&!after.flags.TE) return false;
    // Sealing before talking on 50F permanently misses TE in this game.
    if(!before.flags.f49_sealed && after.flags.f49_sealed && !before.flags.f50_talked)
      return false;
    return true;
  }
  // Layer 2: generate semantic options from the CURRENT reachable event frontier.
  // Every potion, NPC and zero-damage fight stays a choice. No absorbFree().
  options(g) {
    const r=this.nav.computeFrontier(g,{allowZoneDmg:this.zoneDamage});
    const options=[];
    for(const f of r.frontier) {
      const key=`${f.fid}:${f.x},${f.y}`,id=f.info?.id||'',cls=f.info?.cls||'';
      if(this.shops[key]) {
        // Layer 3: buy one unit or defer. Repetition permits arbitrary allocations.
        const cost=20+10*(g.flags.times1+1)*g.flags.times1;
        if(g.money>=cost) for(const c of [0,1,2])
          options.push({kind:'shop',floor:f.fid,x:f.x,y:f.y,choices:[c,3],
            category:['hp','atk','def'][c],ratio:this.shops[key],cost});
        continue; // Cancel is a no-op; deferral is choosing another option.
      }
      const category = cls==='enemys' ? 'fight' : /Door$/.test(id) ? 'door' :
        cls==='items' ? (/Potion/.test(id)?'potion':'collect') : 'event';
      // The engine resolves ordinary NPC dialogs. Additional menu choices are
      // enumerated on event tiles; failing/unchanged branches are filtered later.
      const menus=f.hasEv||cls==='npcs' ? [[],[0],[1],[2],[3]] : [[]];
      for(const choices of menus) options.push({
        kind:'interact',category,floor:f.fid,x:f.x,y:f.y,choices,id});
    }
    // Include reachable empty scripted events (frontier omits an event under hero).
    for(const [fid,mask] of Object.entries(r.reachable))
      for(const k of g.eventsActive[fid]) {
        const [x,y]=k.split(',').map(Number);
        if(mask[y*13+x]) for(const choices of [[],[0],[1],[2],[3]])
          options.push({kind:'interact',category:'event',floor:fid,x,y,choices,id:'script'});
      }
    if(g.items.superPotion>0) options.push({kind:'item',category:'water',item:'superPotion'});
    // Tool positions are macro navigation goals, not arbitrary coordinate jumps.
    // Budget is intentionally incomplete; increase it for broader remote searches.
    for(const [fid,mask] of Object.entries(r.reachable)) {
      const positions=[];
      for(let y=1;y<=11;y++) for(let x=1;x<=11;x++) if(mask[y*13+x]) {
        let adjacent=0;
        for(const d of this.engine.DIRS) {
          const inf=g.getBlockInfo(x+d.dx,y+d.dy,fid);
          if(inf&&(inf.canBreak||inf.cls==='enemys'||/Door$/.test(inf.id))) adjacent++;
        }
        const mirror=g.getBlockNum(12-x,12-y,fid)===0;
        positions.push({x,y,priority:adjacent*10+(mirror?1:0)});
      }
      positions.sort((a,b)=>b.priority-a.priority||a.y-b.y||a.x-b.x);
      for(const {x,y} of positions.slice(0,this.toolPositions))
        for(const item of TOOLS) if(g.items[item]>0)
          options.push({kind:'tool',category:'tool',floor:fid,x,y,item});
    }
    const seen=new Set();
    return options.filter(o=>{const k=JSON.stringify(o);if(seen.has(k))return false;seen.add(k);return true});
  }
  // Layer 4: all movement uses the provided legal navigator; no state teleport.
  apply(g,o) {
    if(o.kind==='item') { g.useItem(o.item); return; }
    this.nav.navigateTo(g,o.floor,o.x,o.y,{
      moveOnly:o.kind==='tool',allowZoneDmg:this.zoneDamage,
      choicesQueue:[...(o.choices||[])]});
    if(o.kind==='tool') g.useItem(o.item);
  }
  // Used for ranking only, never an upper bound or a proof of dominance.
  rank(g) {
    const flags=['ambush3','f10_win','f26_princess','f40_win','f50_talked','f49_sealed','TE'];
    const progress=flags.reduce((n,k)=>n+(g.flags[k]?1:0),0);
    const target=objectiveValue(g,this.goal);
    // Transparent lexicographic priorities, no large magic reward coefficients.
    // This is still a heuristic: exact terminal ranking is terminalValue().
    return [progress,g.maxVisitedIdx,target,g.atk+g.def,g.hp,g.money];
  }
  explanation(before,after,o) {
    const delta={hp:after.hp-before.hp,atk:after.atk-before.atk,
      def:after.def-before.def,money:after.money-before.money};
    return {phase:phase(before),goal:this.goal,option:o,delta,
      reason:o.kind==='shop'?
        `Branch on ${o.category}; shared cost ${o.cost}; keep survival and future events feasible`:
        o.category==='water'?'Branch on holy-water timing against future stat growth and HP-halving':
        o.category==='door'?'Spend a key to expose a region; compare continuations':
        o.category==='event'?'Advance or defer a scripted event using its live preconditions':
        'Compare growth, damage and newly reachable options'};
  }
  // Layer 2+3 planner: preserve several route/resource tradeoffs, rather than
  // letting the largest current target metric evict every viable growth plan.
  select(nodes) {
    nodes.sort((a,b)=>compareTuple(this.rank(b.g),this.rank(a.g)));
    const selected=[],used=new Set(),buckets=new Map();
    for(const n of nodes) {
      const bucket=`${phase(n.g)}:${Math.floor(n.g.atk/10)}:${Math.floor(n.g.def/10)}`;
      if(!buckets.has(bucket)) {buckets.set(bucket,n);selected.push(n);used.add(n);}
      if(selected.length>=Math.ceil(this.width/2)) break;
    }
    for(const n of nodes) if(!used.has(n)) {
      selected.push(n);if(selected.length>=this.width)break;
    }
    return selected;
  }
  solve({initial=null,onProgress=()=>{},resume=null}={}) {
    const start=Date.now(),deadline=start+this.seconds*1000;
    const root=initial||new this.engine.MotaGame(false);
    let beam=[{g:root,plan:[]}],best=null,deepest=beam[0],seen=new Set([stateKey(root)]);
    if(resume) {
      const g=root.clone(false);for(const o of resume)this.apply(g,o);
      beam=[{g,plan:resume}];seen=new Set([stateKey(g)]);
    }
    for(let depth=0;depth<this.maxDepth&&beam.length&&Date.now()<deadline;depth++) {
      const pool=[];
      for(const node of beam) {
        if(Date.now()>=deadline)break;
        this.stats.expanded++;
        const beforeKey=stateKey(node.g),children=[];
        for(const o of this.options(node.g)) {
          if(Date.now()>=deadline)break;
          const g=node.g.clone(false);this.stats.simulated++;
          try {this.apply(g,o);} catch {this.stats.rejected++;continue;}
          if(!this.valid(node.g,g)){this.stats.rejected++;continue;}
          const k=stateKey(g);
          if(k===beforeKey||seen.has(k)){this.stats.duplicates++;continue;}
          // Avoid movement-only loops: an option must change world/resources/flags.
          const a=snapshot(node.g),b=snapshot(g);
          delete a.floor;delete a.x;delete a.y;delete b.floor;delete b.x;delete b.y;
          if(JSON.stringify(a)===JSON.stringify(b)&&
            JSON.stringify(node.g.maps)===JSON.stringify(g.maps)&&
            JSON.stringify(node.g.eventsActive,Object.keys(node.g.eventsActive))===
              JSON.stringify(g.eventsActive,Object.keys(g.eventsActive))) {
            // Event sets are accounted for by the full key, but compare them
            // explicitly so removing an event without a stat/map delta is useful.
            const sets=z=>JSON.stringify(Object.entries(z).map(([f,v])=>[f,[...v].sort()]));
            if(sets(node.g.eventsActive)===sets(g.eventsActive))continue;
          }
          seen.add(k);
          const child={g,plan:[...node.plan,o]};
          const value=terminalValue(g,this.goal);
          if(value) {
            if(!best||compareTuple(value,terminalValue(best.g,this.goal))>0)best=child;
          } else children.push(child);
        }
        children.sort((a,b)=>compareTuple(this.rank(b.g),this.rank(a.g)));
        pool.push(...children.slice(0,this.fanout));
      }
      beam=this.select(pool);this.stats.depth=depth+1;
      if(beam.length)deepest=beam[0];
      onProgress({elapsed:(Date.now()-start)/1000,...this.stats,
        best:best?snapshot(best.g):null,frontier:beam.length,
        checkpoint:{state:snapshot(deepest.g),plan:deepest.plan}});
    }
    return {status:best?'planning-engine-te':'no-complete-route',
      goal:this.goal,elapsed:(Date.now()-start)/1000,stats:this.stats,
      best:best?snapshot(best.g):null,plan:best?best.plan:null,
      checkpoint:{state:snapshot(deepest.g),plan:deepest.plan},
      validation:'Original H5 replay required'};
  }
  // Re-run selected semantic options with recording, checking the first victory.
  compile(plan) {
    const g=new this.engine.MotaGame(true),decisions=[];
    for(const o of plan) {
      if(g.flags.won)throw Error('Plan contains post-victory actions');
      const before=g.clone(false);
      this.apply(g,o);
      if(!this.valid(before,g))throw Error('Plan became invalid during compilation');
      decisions.push(this.explanation(before,g,o));
    }
    if(!terminalValue(g,this.goal))throw Error('No legal TE in planning model');
    return {route:g.exportH5Route(),decisions,terminal:snapshot(g)};
  }
}
function atomic(file,obj) {
  fs.writeFileSync(file+'.tmp',JSON.stringify(obj,null,2));fs.renameSync(file+'.tmp',file);
}
if(require.main===module) {
  const args=process.argv.slice(2),get=(k,d)=>{const i=args.indexOf('--'+k);return i<0?d:args[i+1]};
  const out=path.resolve(get('out','./result'));fs.mkdirSync(out,{recursive:true});
  const agent=new HierarchicalAgent({goal:get('goal','hp'),gameDir:get('game',DEFAULT_GAME),
    width:+get('width',24),fanout:+get('fanout',24),seconds:+get('seconds',120),
    maxDepth:+get('depth',1000),toolPositions:+get('tool-positions',8)});
  const resumePath=get('resume',null);
  atomic(path.join(out,'STARTED.json'),{host:require('os').hostname(),goal:agent.goal,time:new Date().toISOString()});
  const result=agent.solve({resume:resumePath?JSON.parse(fs.readFileSync(resumePath)).checkpoint.plan:null,
    onProgress:p=>atomic(path.join(out,'PROGRESS.json'),p)});
  atomic(path.join(out,'RESULT.json'),result);
  if(result.plan) {
    const compiled=agent.compile(result.plan);
    atomic(path.join(out,'route.h5route.json'),compiled.route);
    atomic(path.join(out,'decisions.json'),compiled.decisions);
  }
  atomic(path.join(out,'COMPLETE.json'),{status:result.status,goal:agent.goal,stats:result.stats});
  console.log(JSON.stringify({status:result.status,goal:result.goal,best:result.best,stats:result.stats}));
}
module.exports={HierarchicalAgent,phase,stateKey,terminalValue,compareTuple,snapshot,objectives,objectiveValue};
