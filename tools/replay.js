const fs=require('fs'),path=require('path'),http=require('http');
const {goals,slimeIds}=require('../strategy/objectives');
async function simulate(obj,{dataRoot=process.env.MOTA_GAME||'game-delivery',timeoutSeconds=600,progress=null,metric='hp',controller=null,observer=null}={}){
 dataRoot=path.resolve(dataRoot);
 metric=metric||JSON.parse(fs.readFileSync(path.join(dataRoot,'objective.json'),'utf8')).metric;
 const ranks={yellow_keys:'黄钥匙',blue_keys:'蓝钥匙',monsters:'存活怪物数量',max_stats:'最高攻防和',min_stats:'最低攻防和'};
 if(!goals.includes(metric)&&!Object.hasOwn(ranks,metric))throw Error('Unknown objective');
 const rank=Object.hasOwn(ranks,metric)?ranks[metric]:'生命';
 const {decode}=require(path.join(dataRoot,'codec.js')),tokens=decode(dataRoot,obj);
 if(metric==='min_moves'&&tokens.some(t=>t.startsWith('move:')))throw Error('Direct movement teleport commands are not allowed for min_moves');
 const {chromium}=require('playwright');
 function asset(name){
  if(name==='__all_floors__.js'){const data=(new Function('return ('+fs.readFileSync(path.join(dataRoot,'project/data.js'),'utf8').split('=').slice(1).join('=')+')'))();return{type:'application/javascript',body:data.main.floorIds.map(f=>fs.readFileSync(path.join(dataRoot,'project/floors',f+'.js'),'utf8')).join('\n')};}
  for(const base of [dataRoot,path.join(dataRoot,'web')]){
   const p=path.resolve(base,name);if(!p.startsWith(base+path.sep)||!fs.existsSync(p)||!fs.statSync(p).isFile())continue;
   let body=fs.readFileSync(p),type=({'.js':'application/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.gif':'image/gif','.animate':'application/json'})[path.extname(p)]||'application/octet-stream';
   if(name==='main.js')body=Buffer.from(body.toString().replace(/main\.useCompress\s*=\s*true/g,'main.useCompress = false'));
   if(name==='project/data.js')body=Buffer.from(body.toString()+"\ndata_a1e2fb4a_e986_4524_b0da_9b7ba7c0874d.main.bgms=[];data_a1e2fb4a_e986_4524_b0da_9b7ba7c0874d.main.sounds=[];\n");
   return{body,type};
  }return null;
 }
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/games/upload.php'){res.writeHead(200,{'Content-Type':'text/plain'});return res.end('0');}
  if(u.pathname==='/listFile'){res.writeHead(200,{'Content-Type':'application/json'});return res.end('[]');}
  if(req.method!=='GET'||!u.pathname.startsWith('/games/51/')){res.writeHead(404);return res.end();}
  const a=asset(u.pathname.slice('/games/51/'.length)||'index.html');if(!a){res.writeHead(404);return res.end();}
  res.writeHead(200,{'Content-Type':a.type});res.end(a.body);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.MOTA_CHROMIUM});
  const page=await browser.newPage({viewport:{width:1000,height:850}}),errors=[];
  page.on('pageerror',e=>{if(errors.length<20)errors.push(e.message)});
  await page.route('**/*',route=>{
   const q=route.request(),u=new URL(q.url());
   if(u.pathname==='/games/upload.php')return route.fulfill({contentType:'text/plain',body:'0'});
  if(u.pathname==='/listFile')return route.fulfill({contentType:'application/json',body:'[]'});
   if(q.method()==='GET'&&u.hostname==='127.0.0.1'&&Number(u.port)===port)return route.continue();
   if(q.method()==='GET'&&u.pathname.startsWith('/games/51/')){const a=asset(u.pathname.slice('/games/51/'.length));if(a)return route.fulfill({contentType:a.type,body:a.body});}
   return route.abort();
  });
  await page.goto('http://127.0.0.1:'+port+'/games/51/',{waitUntil:'domcontentloaded',timeout:60000});
  await page.waitForFunction(()=>window.core&&typeof core==='object'&&core.material?.images?.images?.['hero.png']&&core.initStatus?.maps?.MT1,null,{timeout:120000});
  if(observer)await observer.before(page,tokens);
  await page.evaluate(({tokens,seed,metric,rank,slimes})=>{
   window.__terminal=null;window.__invalid=null;window.__preRank=null;window.__moves=0;
   const oldMove=core.control.moveOneStep;
   core.control.moveOneStep=function(...args){window.__moves++;return oldMove.apply(core.control,args)};core.moveOneStep=core.control.moveOneStep.bind(core.control);
   function census(){
    const types=new Set(slimes);
    const alive=core.searchBlockWithFilter(block=>['enemys','enemy48'].includes(block.event.cls),core.floorIds);
    const remaining=alive.map(({floorId,x,y,block})=>({floor:floorId,x,y,id:block.event.id}));
    return {monsters:alive.length,slimes:remaining.filter(row=>types.has(row.id)).length,remaining};
   }
   function score(){
    if(metric==='min_moves')return core.status.hero.steps;
    if(['hp','atk','def','money'].includes(metric))return core.status.hero[metric];
    if(metric==='slimes')return census().slimes;
    if(metric==='yellow_keys')return core.itemCount('yellowKey');
    if(metric==='blue_keys')return core.itemCount('blueKey');
    if(metric==='max_stats'||metric==='min_stats')return core.status.hero.atk+core.status.hero.def;
    let n=0;for(const f of core.floorIds)n+=core.searchBlockWithFilter(b=>b.event.cls==='enemys'||b.event.cls==='enemy48',f).length;
    return n;
   }
   const oldReset=core.events.resetGame;
   core.events.resetGame=function(...args){
    const r=oldReset.apply(core.events,args),hero=core.status.hero;
    const fail=m=>{window.__invalid=m;throw Error(m)};
    hero.flags=new Proxy(hero.flags,{set(t,k,v){
     if(['开启特性','addhp'].includes(k)&&v)fail('Forbidden gameplay mode change');
     if(k==='rankType'&&v!==rank)fail('Wrong native ranking');
     return Reflect.set(t,k,v)
    }});
    for(const cls of Object.keys(hero.items))hero.items[cls]=new Proxy(hero.items[cls],{set(t,k,v){if(typeof v==='number'&&(!Number.isFinite(v)||v<0))fail('Negative/invalid item count');return Reflect.set(t,k,v)}});
    core.status.hero=new Proxy(hero,{set(t,k,v){if(['hp','money','steps'].includes(k)&&typeof v==='number'&&(!Number.isFinite(v)||v<0||(k==='hp'&&v===0&&!window.__preRank)))fail('Invalid life or currency');return Reflect.set(t,k,v)}});
    window.hero=core.status.hero;window.flags=hero.flags;return r;
   };
   const oldSetFlag=core.setFlag;
   core.setFlag=function(k,v){
    if(['开启特性','addhp'].includes(k)&&v){window.__invalid='Forbidden gameplay mode change';throw Error(window.__invalid)}
    if(k==='rankType'){
     if(v!==rank||window.__preRank){window.__invalid='Wrong or repeated ranking';throw Error(window.__invalid)}
     const hp=core.status.hero.hp,keys=score();
     if(metric==='min_moves'&&keys!==window.__moves){window.__invalid='Movement counter mismatch';throw Error(window.__invalid)}
     if(!Number.isFinite(hp)||hp<=0||!Number.isSafeInteger(keys)||keys<0){window.__invalid='Invalid pre-ranking state';throw Error(window.__invalid)}
     window.__preRank={hp,keys,yellowKeys:core.itemCount('yellowKey'),money:core.status.hero.money,census:['min_moves','monsters','slimes'].includes(metric)?census():null};
    }
    return oldSetFlag.call(core,k,v);
   };
   core.events.win=function(reason){
    if(!window.__terminal)window.__terminal={status:'won',reason,hp:core.status.hero.hp,metric,score:score(),pre_ranking_hp:window.__preRank?.hp,pre_ranking_score:window.__preRank?.keys,atk:core.status.hero.atk,def:core.status.hero.def,money:core.status.hero.money,moves:core.status.hero.steps,observed_moves:window.__moves,steps:core.status.route.length,remaining:core.status.replay.toReplay?.length||0,mode:core.getFlag('versionType'),ending:core.getFlag('endingType'),rank:core.getFlag('rankType'),feature:core.getFlag('开启特性',0),addhp:core.getFlag('addhp',0)};
    if(!window.__terminal.inventory)window.__terminal.inventory={
     yellowKeys:core.itemCount('yellowKey'),money:core.status.hero.money,
     beforeYellowKeys:window.__preRank?.yellowKeys,beforeMoney:window.__preRank?.money};
    if(window.__preRank?.census&&!window.__terminal.census){
     const result=census();
     if(JSON.stringify(result)!==JSON.stringify(window.__preRank.census))window.__invalid='Terminal census mismatch';
     window.__terminal.census=result;
    }
    core.stopReplay();
   };
   core.events.lose=function(reason){window.__terminal={status:'dead',reason,hp:core.status.hero.hp};core.stopReplay();};
   core.values.moveSpeed=10;core.values.floorChangeTime=0;
   core.resetGame=core.events.resetGame;
   core.events.startGame('',seed,tokens);core.status.replay.speed=24;core.status.replay.pausing=false;
  },{tokens,seed:obj.seed,metric,rank,slimes:[...slimeIds]});
  if(controller)return await controller(page,{tokens,metric,rank});
  const start=Date.now();let result=null;
  while(Date.now()-start<timeoutSeconds*1000){
   await page.waitForTimeout(1000);
   const st=await page.evaluate(()=>({terminal:window.__terminal,invalid:window.__invalid,failed:core.status.replay?.failed,paused:core.status.replay?.pausing,remaining:core.status.replay?.toReplay?.length,hp:core.status.hero.hp,floor:core.status.floorId}));
   if(progress)progress({...st,seconds:(Date.now()-start)/1000});
   if(st.invalid)throw Error(st.invalid);
   if(st.terminal){result=st.terminal;break;}
   if(st.failed)throw Error('Original engine rejected replay');
   if(st.paused)await page.evaluate(()=>{core.status.replay.speed=24;core.status.replay.pausing=false;core.replay()});
  }
  if(!result)throw Error('Native replay timed out');
  if(result.status!=='won'||result.mode!=='纯净版'||result.ending!=='TE'||result.rank!==rank||result.feature||result.addhp||result.remaining)throw Error('Wrong ending/ranking/mode or actions after victory');
  if(!Number.isSafeInteger(result.score)||result.score<0||result.score!==result.pre_ranking_score||!(result.pre_ranking_hp>0))throw Error('Invalid metric or pre-ranking life');
  const expected=rank==='生命'?result.pre_ranking_hp:metric==='min_stats'?1000000000-99999*result.score:result.score;
  if(result.hp!==expected)throw Error('Native ranking conversion mismatch');
  if(metric==='min_moves'&&result.moves!==result.observed_moves)throw Error('Movement callback counter mismatch');
  if(observer)await observer.after(page,result);
  return{...result,seconds:(Date.now()-start)/1000,errors};
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
}
if(require.main===module){
 const a=process.argv.slice(2),get=k=>{const i=a.indexOf(k);return i<0?undefined:a[i+1]};
 simulate(JSON.parse(fs.readFileSync(get('--route'),'utf8')),{dataRoot:get('--game'),metric:get('--metric'),
 progress:s=>{if(get('--progress'))fs.writeFileSync(get('--progress'),JSON.stringify(s)+'\n')}})
 .then(r=>{const s=JSON.stringify(r,null,2)+'\n';if(get('--out'))fs.writeFileSync(get('--out'),s);else console.log(s);})
 .catch(e=>{console.error(e.stack);process.exitCode=1});
}
module.exports={simulate};
