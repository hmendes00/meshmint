import {clipsOf,slerp} from './animation.js';
import {rotationCurve,rotationTangent,translationCurve,translationTangent} from './beat-curve.js';
import {compileAsync} from './compile-async.js';
import {RecipeError} from './compile.js';
import {quat} from './geometry.js';
import {framesAt,hierarchy,rotationKey} from './ik.js';
import {qConjugate,qIdentity,qMultiply,qUnit} from './quaternion.js';
import type {MotionClip,MotionKey,MotionTrack,OrientationKey,Q,Recipe,V3} from './types.js';

export type BeatPose={move?:V3;turn?:V3;orient?:Q};
export type BeatEase='linear'|'smooth'|'in'|'out';
export type BeatJoin='through'|'hold';
export type MotionBeat={id:string;at:number;ease?:BeatEase;join?:BeatJoin;reset?:boolean;pose?:Readonly<Record<string,BeatPose|'rest'>>};
export type BeatPlan={name:string;beats:readonly MotionBeat[];loop?:boolean;sampleRate?:number;keepWorld?:readonly string[]};
const neutral:V3=[0,0,0];
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'BEATS',path,message,severity:'error'}]);};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function keys(v:unknown, allowed:readonly string[],p:string){
 if(!object(v))return fail(p,'Expected an object.');
 for(const k of Object.keys(v))if(!allowed.includes(k))fail(p+'.'+k,'Use only '+allowed.join(', ')+'.');
}
const named=(v:unknown,p:string,max=100)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max?v:fail(p,'Use a nonempty name up to '+max+' characters.');
const vec=(v:unknown,len:number,limit:number,p:string)=>{
 if(!Array.isArray(v)||v.length!==len||v.some(x=>typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>limit))
  return fail(p,'Provide '+len+' finite coordinates within ±'+limit+'.');
 return v as number[];
};
const easing=(kind:BeatEase,t:number)=>kind==='linear'?t:kind==='in'?t*t:kind==='out'?1-(1-t)**2:t*t*(3-2*t);
type Delta={v:V3;q:Q};
const rest:Delta={v:neutral,q:qIdentity};
const maxDist=1e-10;
const equalV=(a:V3,b:V3)=>a.every((x,i)=>Math.abs(x-b[i])<maxDist);
const equalQ=(a:Q,b:Q)=>Math.abs(a.reduce((sum,x,i)=>sum+x*b[i],0))>1-maxDist;
/** Expand sparse named whole-body beats into portable local GLB keys. The recipe remains unchanged. */
export async function buildBeatClip(recipe:Recipe,plan:BeatPlan){
 keys(plan,['name','beats','loop','sampleRate','keepWorld'],'$beats');
 const name=named(plan.name,'$beats.name'),rate=plan.sampleRate??24;
 if(!Number.isInteger(rate)||rate<8||rate>60)fail('$beats.sampleRate','Choose a whole number from 8 to 60.');
 if(plan.loop!==undefined&&typeof plan.loop!=='boolean')fail('$beats.loop','Use true or false.');
 if(!Array.isArray(plan.beats)||plan.beats.length<2||plan.beats.length>64)fail('$beats.beats','Provide 2 to 64 named beats.');
 const s=await compileAsync(recipe),nodes=new Map(s.nodes.map((n,i)=>[n.name,i])),parents=hierarchy(s),joints=new Set(s.skins.flatMap(r=>r.joints));
 const poses=new Map<string,Delta[]>(),names=new Set<string>(),timeline:{id:string;at:number;ease:BeatEase;join?:BeatJoin}[]=[];
 const channels=new Map<string,{move:boolean;orient:boolean}>();
 const lookup=(id:string,p:string)=>{const i=nodes.get(named(id,p));if(i===undefined||s.nodes[i].skin!==undefined)
  return fail(p,'Use an existing rigid node or source joint ID (rig/joint), not an exported alias or a skinned mesh.');return i;};
 for(const [i,b] of plan.beats.entries()){
  const p='$beats.beats.'+i;
  keys(b,['id','at','ease','join','reset','pose'],p);
  const id=named(b.id,p+'.id',64);
  if(names.has(id))fail(p+'.id','Beat IDs must be unique.');
  names.add(id);
  if(!Number.isFinite(b.at)||b.at<0||b.at>30||(!i&&b.at!==0)||(i>0&&Math.fround(b.at)<=Math.fround(timeline[i-1].at)))
   fail(p+'.at','Start at 0; later beats must increase after float32 rounding and end by 30s.');
  if(b.reset!==undefined&&typeof b.reset!=='boolean')fail(p+'.reset','Use true or false.');
  const ease=b.ease??'smooth';
  if(!['linear','smooth','in','out'].includes(ease))fail(p+'.ease','Choose linear, smooth, in or out.');
  if(b.join!==undefined&&!['through','hold'].includes(b.join))fail(p+'.join','Use through or hold.');
  if(b.join==='through'&&(i===0||i===plan.beats.length-1))fail(p+'.join','Through needs a preceding and following beat; use hold at endpoints.');
  timeline.push({id,at:b.at,ease,...(b.join?{join:b.join}:{})});
  if(b.pose!==undefined&&!object(b.pose))fail(p+'.pose','Use a map of node IDs to local offsets or "rest".');
  for(const v of poses.values())v.push(b.reset?rest:v.at(-1)!);
  for(const [node,payload] of Object.entries(b.pose??{})){
   const path=p+'.pose.'+node;
   lookup(node,path);
   if(!poses.has(node))poses.set(node,Array<Delta>(i+1).fill(rest));
   const list=poses.get(node)!,h=channels.get(node)??{move:false,orient:false};
   channels.set(node,h);
   if(payload==='rest'){list[i]=rest;continue;}
   keys(payload,['move','turn','orient'],path);
   if(!Object.keys(payload).length)fail(path,'Provide move, turn, orient, or the string "rest".');
   if(payload.turn!==undefined&&payload.orient!==undefined)fail(path,'Use turn or orient, not both.');
   let {v,q}=list[i];
   if(payload.move!==undefined){v=vec(payload.move,3,1e4,path+'.move') as unknown as V3;h.move=true;}
   if(payload.turn!==undefined){q=qUnit(quat(vec(payload.turn,3,1e4,path+'.turn') as unknown as V3));h.orient=true;}
   if(payload.orient!==undefined){
    const v=vec(payload.orient,4,1.00001,path+'.orient') as unknown as Q;
    if(Math.abs(Math.hypot(...v)-1)>1e-4)fail(path+'.orient','Use a unit quaternion [x,y,z,w].');
    q=qUnit(v);h.orient=true;
   }
   list[i]={v,q};
  }
 }
 const duration=timeline.at(-1)!.at;
 if(duration<.001)fail('$beats.beats','Clip duration must be at least .001s.');
 const locks=plan.keepWorld??[];
 if(!Array.isArray(locks)||locks.length>16||new Set(locks).size!==locks.length)
  fail('$beats.keepWorld','List at most 16 different joint IDs.');
 const lockIds=locks.map((id:string)=>lookup(id,'$beats.keepWorld'));
 const locked=new Set(lockIds);
 for(const i of lockIds){
  if(!joints.has(i))fail('$beats.keepWorld','World orientation lock only supports rigid joints.');
  if(channels.get(s.nodes[i].name)?.orient)fail('$beats.keepWorld','Do not author turn/orient on a locked joint; animate its parent.');
  for(let p=parents.get(i);p!==undefined;p=parents.get(p))if(locked.has(p))fail('$beats.keepWorld','Do not nest two orientation locks.');
 }
 if(plan.loop)for(const [id,data] of poses){
  if(!equalV(data[0].v,data.at(-1)!.v)||!equalQ(data[0].q,data.at(-1)!.q))fail('$beats.beats','Loop must end at its first pose: '+id+'.');
 }
 const timing:{t:number;slot:number;u:number;curve:boolean}[]=[{t:0,slot:0,u:0,curve:false}];
 for(let i=1;i<timeline.length;i++){
  const low=timeline[i-1].at,high=timeline[i].at,dt=high-low;
  const curve=timeline[i-1].join!==undefined||timeline[i].join!==undefined;
  const steps=curve||timeline[i].ease!=='linear'||locks.length?Math.ceil(dt*rate):1;
  for(let j=1;j<=steps;j++){
   const t=j===steps?high:low+dt*j/steps;
   if(Math.fround(t)<=Math.fround(timing.at(-1)!.t))fail('$beats.beats.'+i+'.at','Those generated times collide after float32 rounding.');
   timing.push({t,slot:i,u:curve?j/steps:easing(timeline[i].ease,j/steps),curve});
  }
 }
 if(timing.length>256)fail('$beats.sampleRate','Baked clip has '+timing.length+' samples; lower sampleRate, set long holds to linear, or split the clip.');
 const tracks:MotionTrack[]=[];
 for(const [node,data] of poses){
  const h=channels.get(node)!;
  const move:MotionKey[]=[],orient:OrientationKey[]=[];
  const tangent=(i:number,kind:'move'|'orient'):V3=>{
   if(timeline[i].join!=='through'||i===0||i===timeline.length-1)return neutral;
   const p=data[i-1],c=data[i],n=data[i+1],h0=timeline[i].at-timeline[i-1].at,h1=timeline[i+1].at-timeline[i].at;
   return kind==='move'?translationTangent(p.v,c.v,n.v,h0,h1):rotationTangent(p.q,c.q,n.q,h0,h1);
  };
  const vt=h.move?data.map((_,i)=>tangent(i,'move')):[],qt=h.orient?data.map((_,i)=>tangent(i,'orient')):[];
  for(const {t,slot,u,curve} of timing){
   const i=Math.max(0,slot-1),a=data[i],b=data[slot],d=timeline[slot].at-timeline[i].at;
   if(h.move){
    const v=curve?translationCurve(a.v,b.v,vt[i],vt[slot],d,u):
     [a.v[0]+u*(b.v[0]-a.v[0]),a.v[1]+u*(b.v[1]-a.v[1]),a.v[2]+u*(b.v[2]-a.v[2])] as V3;
    move.push([t,...v]);
   }
   if(h.orient)orient.push([t,...(curve?rotationCurve(a.q,b.q,qt[i],qt[slot],d,u):slerp(a.q,b.q,u))]);
  }
  if(h.move||h.orient)tracks.push({node,...(h.move?{move}:{}),...(h.orient?{orient}:{})});
 }
 if(!tracks.length&&!locks.length)fail('$beats.beats','At least one beat must author motion.');
 const out:MotionClip={name,duration,loop:plan.loop===true,tracks};
 if(lockIds.length){
  const baseline=tracks.length?clipsOf([out],s.nodes,failAdapter)[0]:{name,duration,loop:out.loop===true,channels:[]};
  const restClip={name,duration,loop:false,channels:[]},restFrames=framesAt(s,restClip,0).frames;
  const corrections=lockIds.map(node=>({node,keys:[] as OrientationKey[]}));
  for(const {t} of timing){
   const {frames}=framesAt(s,baseline,t);
   for(const c of corrections){
    const p=parents.get(c.node),q=p===undefined?qIdentity:frames[p].q;
    c.keys.push(rotationKey(s,c.node,t,qMultiply(qConjugate(q),restFrames[c.node].q)));
   }
  }
  for(const c of corrections)tracks.push({node:s.nodes[c.node].name,orient:c.keys});
 }
 clipsOf([out],s.nodes,failAdapter);
 return {clip:out,report:{name,duration,beats:timeline,samples:timing.length,channels:tracks.reduce((s,x)=>s+Number(!!x.orient)+Number(!!x.move),0),locks:[...locks]}};
}
const failAdapter=(code:string,path:string,message:string):never=>{throw new RecipeError([{code,path,message,severity:'error'}]);};
