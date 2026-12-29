'use strict';
const {CodePolicy}=require('../search');
const {HierarchicalAgent}=require('../agent');
const {buffSites}=require('../goal_state');

class RulePolicy extends CodePolicy{
 constructor(opts={}){
  super(opts);
  this.buffSources=buffSites(this);
 }
 repeatMenu(script){
  if(!Array.isArray(script))return null;
  for(const loop of script){
   if(loop.type!=='while'||!Array.isArray(loop.data))continue;
   const menu=loop.data.find(entry=>entry.type==='choices');
   if(!menu)continue;
   const exit=menu.choices.findIndex(choice=>choice.action?.some(action=>action.type==='break'));
   if(exit>=0)return {exit,choices:menu.choices};
  }
  return null;
 }
 interactions(game,{frontier,reachable}){
  const index=new Map(frontier.map(point=>[`${point.fid}:${point.x},${point.y}`,point]));
  const result=[];
  for(const action of HierarchicalAgent.prototype.options.call(this,game)){
   if(action.kind==='tool'||action.kind==='item')continue;
   const point=index.get(`${action.floor}:${action.x},${action.y}`);
   if(!point)continue;
   if(action.category==='door'&&['yellowDoor','blueDoor','redDoor'].includes(action.id)&&
      !game.items[action.id.replace(/Door$/,'Key')])continue;
   const script=this.engine.FLOORS_BASE[point.fid].events?.[`${point.x},${point.y}`];
   const directional=action.id==='flower'||/direction|nextX|nextY|朝向|status:[xy]\b/.test(JSON.stringify(script||{}));
   const directions=directional?this.engine.DIRS.filter(dir=>{
    const col=point.x-dir.dx,row=point.y-dir.dy;
    return reachable[point.fid]?.[row*13+col]&&game.getBlockNum(col,row,point.fid)===0&&
     !game.eventsActive[point.fid].has(`${col},${row}`);
   }):[{name:point.dir,dx:point.x-point.ax,dy:point.y-point.ay}];
   const menu=action.kind!=='shop'&&this.repeatMenu(script);
   for(const dir of directions){
    const from={...point,ax:point.x-dir.dx,ay:point.y-dir.dy,dir:dir.name};
    if(menu){
     if(action.choices?.length)continue;
     for(const [option,choice] of menu.choices.entries()){
      if(option===menu.exit)continue;
      const match=JSON.stringify(choice.action).match(/item:(\w+)>=(\d+)/);
      const limit=match?Math.min(12,Math.floor((game.items[match[1]]||0)/Number(match[2]))):3;
      for(let count=1;count<=limit;count++)
       result.push({...action,choices:[...Array(count).fill(option),menu.exit],frontier:from});
     }
     continue;
    }
    result.push({...action,frontier:from});
    if(action.kind!=='shop'&&(point.hasEv||point.info?.cls==='npcs')&&
       action.choices?.length===1&&action.choices[0]===0)
     for(const count of [2,3])result.push({...action,choices:[...Array(count).fill(0),1],frontier:from});
   }
  }
  return result;
 }
 uniqueActions(actions){
  const seen=new Set();
  return actions.filter(action=>{
   const key=JSON.stringify([action.kind,action.floor,action.x,action.y,action.choices,action.item,action.frontier?.dir]);
   if(seen.has(key))return false;
   seen.add(key);
   return true;
  });
 }
 choices(game){
  const access=this.nav.computeFrontier(game,{allowZoneDmg:false});
  return this.uniqueActions(this.interactions(game,access));
 }
}

module.exports={RulePolicy};
