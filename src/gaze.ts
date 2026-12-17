import {slerp,type Clip} from './animation.js';
import {compileAsync} from './compile-async.js';
import {RecipeError} from './compile.js';
import {minus,plus,rotate,times,unit,zero} from './geometry.js';
import {framesAt,hierarchy,rotationKey} from './ik.js';
import {align,qConjugate,qDistance,qIdentity,qMultiply,qUnit} from './quaternion.js';
import type {MotionTrack,OrientationKey,Recipe,V3} from './types.js';

type GazeTarget=string|V3|readonly [nodeA:string,nodeB:string];
export type GazeWindow={from:number;to:number;target:GazeTarget;easeIn?:number;easeOut?:number;strength?:number};
export type GazeOptions={clip:string;node:string;windows:readonly GazeWindow[];forward?:V3;camera?:V3;cameraWeight?:number;maxDegrees?:number;sampleRate?:number};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'GAZE',path,message,severity:'error'}]);};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const value=(x:unknown,min:number,max:number,p:string)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max?x:fail(p,'Use a number from '+min+' to '+max+'.');
const vec=(x:unknown,p:string):V3=>Array.isArray(x)&&x.length===3&&x.every(v=>Number.isFinite(v))?x as unknown as V3:fail(p,'Provide a finite [x,y,z].');
const mag=(v:V3)=>Math.hypot(...v);
const smooth=(t:number)=>t*t*(3-2*t);
/** Add a bounded gaze correction to an existing rigid joint's animation, without changing the base action or its translations. */
export async function directGaze(recipe:Recipe,options:GazeOptions){
 if(!object(options)||Object.keys(options).some(k=>!['clip','node','windows','forward','camera','cameraWeight','maxDegrees','sampleRate'].includes(k)))
  return fail('$gaze','Use {clip,node,windows,forward?,camera?,cameraWeight?,maxDegrees?,sampleRate?}.');
 const compiled=await compileAsync(recipe), authored=recipe.clips?.find(c=>c.name===options.clip);
 const source=compiled.clips.find(c=>c.name===options.clip);
 if(!authored||!source) return fail('$gaze.clip','Choose an existing motion clip.');
 const nodes=new Map(compiled.nodes.map((n,i)=>[n.name,i])),parents=hierarchy(compiled);
 const find=(x:unknown,p:string)=>typeof x==='string'&&nodes.has(x)?nodes.get(x)!:fail(p,'Use a source node ID (for example rig/head).');
 const head=find(options.node,'$gaze.node');
 if(compiled.nodes[head].skin!==undefined)fail('$gaze.node','Aim the rig joint or a rigid named pivot, not the weighted mesh.');
 const forward=vec(options.forward??[0,0,1],'$gaze.forward');
 if(mag(forward)<1e-8)fail('$gaze.forward','Use a nonzero local axis.');
 const axis=unit(forward),max=value(options.maxDegrees??32,1,100,'$gaze.maxDegrees')*Math.PI/180;
 const rate=value(options.sampleRate??48,8,90,'$gaze.sampleRate');
 if(!Number.isInteger(rate))fail('$gaze.sampleRate','Use a whole number.');
 const camera=options.camera===undefined?undefined:vec(options.camera,'$gaze.camera');
 const blend=value(options.cameraWeight??0,0,.8,'$gaze.cameraWeight');
 if(blend>0&&!camera)fail('$gaze.camera','Specify a world-space camera position when biasing the gaze.');
 const affected=new Set<number>();
 const validateChain=(i:number,p:string)=>{
  for(let j:number|undefined=i;j!==undefined;j=parents.get(j)){
   affected.add(j);
   if(compiled.nodes[j].scale.some(x=>Math.abs(x-1)>1e-8))
    fail(p,'Gaze uses rigid transform chains; avoid scaling this node or an ancestor.');
  }
 };
 validateChain(head,'$gaze.node');
 if(!Array.isArray(options.windows)||options.windows.length<1||options.windows.length>16)
  fail('$gaze.windows','Provide 1–16 ordered, non-overlapping time windows.');
 let prev=0;
 const windows=options.windows.map((w,i)=>{
  const p='$gaze.windows.'+i;
  if(!object(w)||Object.keys(w).some(k=>!['from','to','target','easeIn','easeOut','strength'].includes(k)))
   fail(p,'Use {from,to,target,easeIn?,easeOut?,strength?}.');
  const low=value(w.from,0,authored.duration,p+'.from'),high=value(w.to,low,authored.duration,p+'.to');
  if(low<prev||high-low<.003)fail(p,'Windows must increase without overlap and last at least .003s.');
  prev=high;
  const enter=value(w.easeIn??Math.min(.15,(high-low)/3),.001,high-low,p+'.easeIn');
  const leave=value(w.easeOut??Math.min(.18,(high-low)/3),.001,high-low,p+'.easeOut');
  if(enter+leave>high-low+1e-9)fail(p,'Fade-in and fade-out must fit inside the window.');
  const strength=value(w.strength??1,0,1,p+'.strength'),target=w.target;
  const marks=typeof target==='string'?[find(target,p+'.target')]:
   Array.isArray(target)&&target.length===2?[find(target[0],p+'.target.0'),find(target[1],p+'.target.1')]:[];
  const point=marks.length?zero:vec(target,p+'.target');
  for(const m of marks){
   for(let j:number|undefined=m;j!==undefined;j=parents.get(j))if(j===head)fail(p+'.target','The target cannot follow the aimed node.');
   validateChain(m,p+'.target');
  }
  return {low,high,enter,leave,strength,marks,point};
 });
 if(source.channels.some(c=>c.path==='scale'&&affected.has(c.node)))fail('$gaze.clip','Gaze does not support animated scale in the joint or target chain.');
 if(source.channels.some(c=>c.path==='rotation'&&c.node===head&&c.interpolation==='STEP'))
  fail('$gaze.clip','Use a continuous base head rotation track for baked gaze.');
 const steps=Math.ceil(rate*authored.duration),original=source.channels.find(c=>c.node===head&&c.path==='rotation');
 if(steps>255)fail('$gaze.sampleRate','More than 256 baked keys. Lower the sample rate or shorten the action.');
 const ticks=new Map<number,number>();
 for(const t of [...Array.from({length:steps+1},(_,i)=>i*authored.duration/steps),...windows.flatMap(w=>[w.low,w.high,w.low+w.enter,w.high-w.leave]),
  ...Array.from(original?.times??[]).filter(t=>t<=authored.duration)]){
  if(!ticks.has(Math.fround(t)))ticks.set(Math.fround(t),t);
 }
 if(ticks.size>256)fail('$gaze.sampleRate','More than 256 baked keys after retaining the original head and window times.');
 const times=[...ticks.values()].sort((a,b)=>a-b);
 const parentsId=parents.get(head),keys:OrientationKey[]=[];
 let peak=0,at=0;
 for(const t of times){
  const f=framesAt(compiled,source,t).frames,own=f[head],local=parentsId===undefined?qIdentity:f[parentsId].q;
  const w=windows.find(w=>t>w.low&&t<w.high);
  let world=own.q;
  if(w){
   const target=w.marks.length===2?timesVec(plus(f[w.marks[0]].p,f[w.marks[1]].p),.5):w.marks.length?f[w.marks[0]].p:w.point;
   const v=minus(target,own.p);
   if(mag(v)<1e-8)fail('$gaze.windows','A target coincides with the gaze pivot near '+t.toFixed(3)+' s.');
   let dir=unit(v);
   if(camera&&blend){
    const eye=minus(camera,own.p);
    if(mag(eye)<1e-8) fail('$gaze.camera','Camera coincides with gaze pivot near '+t.toFixed(3)+' s.');
    const mix=plus(timesVec(dir,1-blend),timesVec(unit(eye),blend));
    if(mag(mix)>1e-8)dir=unit(mix);
   }
   const targetQ=align(own.q,axis,dir),gap=qDistance(own.q,targetQ);
   const gain=w.strength*smooth(Math.min(1,(t-w.low)/w.enter,(w.high-t)/w.leave));
   world=slerp(own.q,targetQ,gap>max?gain*max/gap:gain);
   const change=qDistance(world,own.q);
   if(change>peak){peak=change;at=t;}
  }
  keys.push(rotationKey(compiled,head,t,qUnit(qMultiply(qConjugate(local),world))));
 }
 const keep=authored.tracks.flatMap((c):MotionTrack[]=>{
  if(c.node!==options.node)return [c];
  const {turn:_e,orient:_q,...rest}=c;return rest.move||rest.stretch?[rest]:[];
 });
 const clip={...authored,tracks:[...keep,{node:options.node,orient:keys}]};
 return {recipe:{...recipe,clips:(recipe.clips??[]).map(c=>c.name===clip.name?clip:c)},report:{
  clip:clip.name,node:options.node,keys:keys.length,maxAppliedDeg:peak*180/Math.PI,at,windows:windows.map(w=>[w.low,w.high]),
 }};
}
const timesVec=times;
