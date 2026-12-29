'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {createHash}=require('crypto');
const get=key=>process.argv[process.argv.indexOf('--'+key)+1];
const root=process.env.MOTA_CONTROL||__dirname;
const gameDir=path.resolve(process.env.MOTA_GAME||path.join(__dirname,'../game-delivery'));
const {MotaGame,FLOORS_BASE,DIRS}=require(path.join(gameDir,'engine'));
const {computeFrontier,navigateTo,FLOOR_IDX}=require(path.join(gameDir,'frontier'));
const id=get('id'),out=path.join(process.env.MOTA_OUTPUT,id);
const width=Number(get('width')),seconds=Number(get('seconds'));
const saturate=process.argv.includes('--saturate');
const start=Date.now(),deadline=start+seconds*1000;
const stats={depth:0,expanded:0,tried:0,rejected:0,duplicates:0};
const save=(name,value)=>{
 const file=path.join(out,name+'.json');
 fs.writeFileSync(file+'.tmp',JSON.stringify(value));
 fs.renameSync(file+'.tmp',file);
};

const codes=new Map(),cached=new WeakMap();
function encode(grid){
 if(!grid)return 0;
 if(cached.has(grid))return cached.get(grid);
 const text=JSON.stringify(grid);
 if(!codes.has(text))codes.set(text,codes.size+1);
 cached.set(grid,codes.get(text));
 return codes.get(text);
}
function key(game){
 const sets=table=>Object.values(table).map(group=>[...group].sort());
 const world=JSON.stringify([game.maxVisitedIdx,game.atk,game.def,game.money,game.items,game.flags,
  game.tradersDone,Object.values(game.maps).map(encode),Object.values(game.fgmaps).map(encode),
  sets(game.eventsActive),sets(game.disabledBlocks)]);
 return createHash('sha256').update(world).digest('base64');
}
function rank(game){
 const {yellowKey,blueKey,redKey}=game.items;
 const events=Object.values(game.flags).filter(value=>value===true).length;
 return 100*game.maxVisitedIdx+15*events+game.atk+game.def+
  12*Math.log(game.hp)+game.money/20+3*yellowKey+8*blueKey+15*redKey;
}

function* actions(game){
 const {frontier,reachable}=computeFrontier(game);
 const safe=frontier.find(point=>!point.hasEv&&point.info?.cls==='items'&&
  !game.getTileCheckDamage(point.x,point.y,point.fid));
 if(safe){yield [safe.fid,safe.x,safe.y];return;}
 for(const {fid,x,y,info,hasEv} of frontier){
  if(info?.cls==='enemys'&&game.getEnemyDamage(info.id)>=game.hp)continue;
  if(hasEv||info?.cls==='npcs'){
   const event=FLOORS_BASE[fid].events?.[`${x},${y}`];
   const menus=JSON.stringify(event||{}).includes('商店')?[[0,3],[1,3],[2,3]]:[[],[0],[1],[2]];
   for(const menu of menus)yield [fid,x,y,menu];
  }else yield [fid,x,y];
 }
 if(game.items.superPotion)yield [null,null,null,[],'superPotion'];
 const tools=['pickaxe','bomb','bigKey','earthquake','centerFly','upFly','downFly','snow']
  .filter(tool=>game.items[tool]>0);
 if(!tools.length)return;
 for(const [floor,mask] of Object.entries(reachable)){
  const sites=[];
  for(let index=0;index<mask.length;index++)if(mask[index]){
   const col=index%13,row=Math.floor(index/13);
   const adjacent=DIRS.map(dir=>game.getBlockInfo(col+dir.dx,row+dir.dy,floor)).filter(Boolean);
   sites.push({col,row,adjacent});
  }
  for(const tool of tools){
   const useful=tile=>tool==='bomb'?tile.cls==='enemys':tool==='snow'?tile.id==='lava':tile.canBreak;
   const positions=sites.map(site=>({...site,count:site.adjacent.filter(useful).length}));
   positions.sort((left,right)=>right.count-left.count);
   const cap=['bigKey','earthquake'].includes(tool)?1:2;
   for(const {col,row} of positions.slice(0,cap))yield [floor,col,row,[],tool];
  }
 }
}
function apply(game,[floor,col,row,choices=[],tool]){
 if(floor)navigateTo(game,floor,col,row,{moveOnly:!!tool,choicesQueue:choices.slice()});
 if(tool)game.useItem(tool);
}
function collectFree(game,link){
 while(!game.flags.won&&game.hp>0&&Date.now()<deadline){
  const {frontier}=computeFrontier(game);
  const target=frontier.find(point=>!point.hasEv&&!game.getTileCheckDamage(point.x,point.y,point.fid)&&
   (point.info?.cls==='items'||point.info?.cls==='enemys'&&game.getEnemyDamage(point.info.id)===0));
  if(!target)break;
  const action=[target.fid,target.x,target.y];
  apply(game,action);
  link={action,previous:link};
  if(game.getBlockNum(target.x,target.y,target.fid)===target.num)break;
 }
 return link;
}
function summary(game){
 const {floorId:floor,x,y,hp,atk,def,money,items,flags}=game;
 return {floor,x,y,hp,atk,def,money,keys:[items.yellowKey,items.blueKey,items.redKey],
  won:flags.won,TE:flags.TE,highest:game.maxVisitedIdx};
}
function recover(node){
 const plan=[];
 for(let link=node.link;link;link=link.previous)plan.push(link.action);
 return plan.reverse();
}
function solve(){
 const initial=new MotaGame(false),seen=new Map([[key(initial),initial.hp]]);
 let best={game:initial,value:rank(initial)},beam=[best],lastSave=0;
 while(beam.length&&Date.now()<deadline){
  const pool=new Map();
  stats.depth++;
  for(const node of beam){
   stats.expanded++;
   for(const action of actions(node.game)){
    if(Date.now()>=deadline)break;
    stats.tried++;
    const game=node.game.clone(false);
    let link={action,previous:node.link};
    try{
     apply(game,action);
     if(saturate)link=collectFree(game,link);
    }catch{stats.rejected++;continue;}
    if(game.hp<=0||game.flags.won&&!game.flags.TE){stats.rejected++;continue;}
    const code=key(game);
    if((seen.get(code)||0)>=game.hp){stats.duplicates++;continue;}
    seen.set(code,game.hp);
    const next={game,link,value:rank(game)};
    if(game.flags.won){stats.stop='won';return next;}
    pool.set(code,next);
    if(FLOOR_IDX[game.floorId]>FLOOR_IDX[best.game.floorId]||
       game.floorId===best.game.floorId&&next.value>best.value)best=next;
   }
  }
  beam=[...pool.values()].sort((left,right)=>right.value-left.value).slice(0,width);
  if(Date.now()-lastSave>15000){
   save('PROGRESS',{stats,states:seen.size,best:summary(best.game),plan:recover(best)});
   lastSave=Date.now();
  }
 }
 stats.stop=beam.length?'time-limit':'exhausted';
 return best;
}
const winner=solve(),plan=recover(winner),game=new MotaGame(true);
for(const action of plan)apply(game,action);
assert.deepEqual(summary(game),summary(winner.game));
const route=game.exportH5Route(),state=summary(game);
save('route.h5route',route);
const result={id,width,seconds,saturate,stats,state,actions:plan.length,elapsed:(Date.now()-start)/1000};
save('RESULT',{...result,plan});
fs.writeFileSync(path.join(root,id+'-RESULT.json'),JSON.stringify(result));
console.log(JSON.stringify(result));

async function verify(){
 const {simulate}=require('./replay');
 async function controller(page){
  const until=Date.now()+240000;
  while(Date.now()<until){
   await page.waitForTimeout(500);
   const actual=await page.evaluate(()=>{
    const {hp,atk,def,money,loc}=core.status.hero;
    return {hp,atk,def,money,x:loc.x,y:loc.y,floor:core.status.floorId,
     keys:['yellowKey','blueKey','redKey'].map(item=>core.itemCount(item)),
     failed:core.status.replay?.failed,remaining:core.status.replay?.toReplay?.length,
     playing:core.isReplaying(),invalid:window.__invalid,terminal:window.__terminal,
     mode:core.getFlag('versionType'),feature:core.getFlag('开启特性',0),addhp:core.getFlag('addhp',0)};
   });
   save('NATIVE_PROGRESS',actual);
   if(actual.invalid||actual.failed||actual.terminal||(!actual.playing&&actual.remaining===0))return actual;
  }
  throw Error('Native timeout');
 }
 const actual=await simulate(route,{dataRoot:gameDir,metric:'hp',controller});
 save('NATIVE',actual);
 assert.ok(!actual.invalid&&!actual.failed&&!actual.feature&&!actual.addhp&&actual.hp>0);
 assert.equal(actual.remaining,0);
 if(state.won){
  assert.equal(actual.terminal?.status,'won');
  assert.equal(actual.terminal.ending,'TE');
 }else{
  assert.ok(!actual.playing&&!actual.terminal);
  for(const field of ['floor','x','y','hp','atk','def','money','keys'])assert.deepEqual(actual[field],state[field]);
 }
 save('COMPLETE',{...result,verified:state.won?'TE':'prefix'});
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
