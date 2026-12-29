'use strict';
const fs=require('fs'),path=require('path');
const {RulePolicy}=require('./solver/actions');
const strategy=require('./solver/strategy');
const economy=require('./solver/economy');
const searchGate=require('./solver/gate');
const {save,loadResult,complete}=require('./solver/artifacts');
const args=process.argv.slice(2),get=key=>args[args.indexOf('--'+key)+1];
const id=get('id'),source=get('source'),root=process.env.MOTA_OUTPUT,control=process.env.MOTA_CONTROL;
const out=path.join(root,id),policy=new RulePolicy();
if(args.includes('--reserve-tool'))policy.reserveTool=get('reserve-tool');
const previous=args.includes('--handoff')?JSON.parse(fs.readFileSync(get('handoff'))):loadResult(path.join(root,source));
policy.exactNavigation=Boolean(previous.routeSHA256&&previous.checkpoint);
const write=(file,data)=>save(path.join(out,file),data);
const read=goal=>JSON.parse(fs.readFileSync(path.join(root,source,goal,'RESULT.json'))).checkpoint;
const start=Date.now(),results={},compiled=new Map();
const flexible=args.includes('--economy');
function planStage(){
 const progress=data=>write('PROGRESS.json',data);
 if(args.includes('--omit-trade'))return economy.omitTrade(policy,
  args.includes('--branch')?read(get('branch')):previous.checkpoint,progress,
  args.includes('--save-keys'),args.includes('--retime'),args.includes('--sell-less'),args.includes('--master-key'));
 if(args.includes('--gate'))return searchGate(policy,{
  goals:args.includes('--branch')?[get('branch')]:Object.keys(previous.results),
  read,write,advance:args.includes('--advance'),finish:args.includes('--finish'),
  required:args.includes('--require-items')?get('require-items').split(','):[]
 });
 const plan=args.includes('--branch')?read(get('branch')).plan:previous.plan||previous.checkpoint.plan;
 return economy(policy,plan,{
  window:Number(get('window')),flexible,enter:flexible||args.includes('--enter'),
  harvest:args.includes('--harvest')?Number(get('harvest')):0,
  rounds:flexible?Number(get('rounds')):Number(args.includes('--expand'))
 },progress);
}
const trial=planStage();
const winners=trial.rows.length?strategy.select(trial.rows):{};
for(const [goal,winner] of Object.entries(winners)){
 const plan=trial.actions(winner);
 if(!compiled.has(winner))compiled.set(winner,strategy.navigate(policy,plan,winner.game));
 const {route,state}=compiled.get(winner);
 fs.mkdirSync(path.join(out,goal),{recursive:true});
 write(path.join(goal,'route.h5route.json'),route);
 if(goal==='hp'&&winner.game.flags.won&&winner.game.flags.TE)write('route.h5route.json',route);
 write(path.join(goal,'RESULT.json'),{checkpoint:{plan,state},goal,source});
 results[goal]={stop:winner.stop,choices:winner.choices,state:strategy.summarize(winner.game),navigation:'consistent',steps:plan.length};
}
const summary={id,source,exactNavigation:policy.exactNavigation,...trial.report,results,elapsed:(Date.now()-start)/1000};
complete(out,control,summary);
