import {RecipeError} from './compile.js';
import type {MotionClip,MotionKey,MotionTrack} from './types.js';

type Axis = 'x'|'y'|'z';
export type HoistEnd = {node:string; cable?:{node:string;restLength:number}};
export type HoistCycle = {
 name:string; duration:number; rise:number;
 /** Both ends translate on the same authored axis, positive for the load. */
 axis?:Axis; load:HoistEnd; counterweight:HoistEnd;
 drum:{node:string;axis:Axis;radius:number;direction?:1|-1};
 /** Fractions of the full duration: leave rest, arrive high, leave high, arrive at rest. */
 timing?:readonly [number,number,number,number];
};
const bad=(part:string,message:string):never=>{throw new RecipeError([{code:'HOIST_CYCLE',path:'$hoist'+part,message,severity:'error'}]);};
const good=(v:unknown,lo:number,hi:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi;
const axisOf=(axis:unknown)=>axis==='x'?0:axis==='y'?1:axis==='z'?2:-1;
const isObject=(v:unknown)=>!!v&&typeof v==='object'&&!Array.isArray(v);

/** Couple two sliding ends, optional straight cables and a drum to one reversible distance curve. */
export function hoistCycle(opts:HoistCycle):MotionClip {
 if(!isObject(opts))return bad('','Provide a hoist settings object.');
 const {name,duration,rise,axis='y',load,counterweight,drum,timing=[.08,.43,.58,.93]}=opts;
 const ids=new Set<string>();
 const node=(id:unknown,p:string):string=>{
  if(typeof id!=='string'||!id.trim()||id.length>100||ids.has(id))return bad(p,'Give each animated end, cable and drum a unique node ID.');
  ids.add(id);return id;
 };
 if(typeof name!=='string'||!name.trim()||name.length>100)return bad('.name','Provide a clip name.');
 if(!good(duration,.1,120))return bad('.duration','Use a duration from 0.1 to 120 seconds.');
 if(!good(rise,.001,500))return bad('.rise','Use a positive rise in meters (0.001–500).');
 const a=axisOf(axis);
 if(a<0)return bad('.axis','Choose x, y, or z.');
 if(!Array.isArray(timing)||timing.length!==4||[...timing].some(t=>!good(t,0,1)))return bad('.timing','Provide four ordered fractions of the duration.');
 const [up0,up1,down0,down1]=timing;
 if(up1-up0<.01||down1-down0<.01||down0<up1)return bad('.timing','Keep the strokes in order and give each at least 1% of the clip.');
 if(!isObject(drum)||!good(drum.radius,.001,500)||axisOf(drum.axis)<0||(drum.direction!==undefined&&drum.direction!==1&&drum.direction!==-1))
  return bad('.drum','Provide a drum node, XYZ axis, positive radius in meters and optional direction ±1.');
 const drumNode=node(drum.node,'.drum.node');
 const theta=rise/drum.radius*180/Math.PI;
 if(theta>5760)return bad('.drum.radius','Use a larger drum radius or shorter travel (max 16 revolutions per stroke).');
 const samples=Math.max(16,Math.ceil(2*theta/75));
 const clock=new Map<number,number>([[0,0],[duration,0]]);
 const ease=(t:number)=>t*t*t*(10+t*(-15+6*t));
 for(let i=0;i<=samples;i++){
  const t=i/samples, f=ease(t);
  clock.set(duration*(i===samples?up1:up0+(up1-up0)*t),f);
  clock.set(duration*(i===samples?down1:down0+(down1-down0)*t),1-f);
 }
 const keys: [number,number][]=[];
 for(const entry of [...clock].sort(([a],[b])=>a-b)){
  const prev=keys[keys.length-1];
  if(prev&&Math.fround(prev[0])===Math.fround(entry[0])){
   if(prev[1]!==entry[1])return bad('.timing','Two different positions share a glTF time; separate the timing boundaries.');
   if(entry[0]===duration)keys[keys.length-1]=entry;
  }else keys.push(entry);
 }
 const channel=(dim:number,base:number,fn:(d:number)=>number):MotionKey[]=>keys.map(([t,d])=>{
  const xyz=[base,base,base];
  xyz[dim]=fn(d*rise);
  return [t,xyz[0],xyz[1],xyz[2]];
 });
 const tracks:MotionTrack[]=[{node:drumNode,turn:channel(axisOf(drum.axis),0,d=>d===0?0:d/drum.radius*180/Math.PI*(drum.direction??1))}];
 for(const [p,end,dir] of [['.load',load,1],['.counterweight',counterweight,-1]] as const){
  if(!isObject(end))return bad(p,'Provide an end node and optional top-anchored cable.');
  tracks.push({node:node(end.node,p+'.node'),move:channel(a,0,d=>d===0?0:d*dir)});
  if(end.cable!==undefined){
   const c=end.cable;
   if(!isObject(c)||!good(c.restLength,.001,500)||(dir===1&&c.restLength-rise<.001))return bad(p+'.cable.restLength','Give a positive rest cable length in meters with at least 1mm remaining at maximum lift.');
   tracks.push({node:node(c.node,p+'.cable.node'),stretch:channel(a,1,d=>1-dir*d/c.restLength)});
  }
 }
 return {name,duration,loop:true,tracks};
}
