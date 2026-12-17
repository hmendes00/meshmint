import {sample,slerp,type AnimPath,type Clip} from './animation.js';
import {compileAsync} from './compile-async.js';
import {RecipeError} from './compile.js';
import {qConjugate,qMultiply,qUnit} from './quaternion.js';
import type {MotionClip,MotionKey,MotionTrack,Q,Recipe,V3} from './types.js';

type Cue={clip:string;time:number;rate?:number};
export type PoseBridge={id:string;from:Cue;to:Cue;seconds:number;sampleRate?:number};
type BuiltCue={clip:Clip;time:number;rate:number};
type BridgeReport={id:string;seconds:number;samples:number;tracks:number;channels:number;from:{clip:string;time:number;rate:number;end:number};to:{clip:string;time:number;rate:number;end:number}};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'POSE_BRIDGE',path,message,severity:'error'}]);};
const obj=(v:unknown,p:string,k:string[])=>{
 if(!v||typeof v!=='object'||Array.isArray(v))return fail(p,'Use an object.');
 const o=v as Record<string,unknown>;for(const a of Object.keys(o))if(!k.includes(a))fail(p+'.'+a,'Unknown field. Use '+k.join(', ')+'.');
 return o;
};
const num=(x:unknown,a:number,b:number,p:string)=>typeof x==='number'&&Number.isFinite(x)&&x>=a&&x<=b?x:fail(p,'Use a number from '+a+' to '+b+'.');
const selectTime=(cue:BuiltCue,t:number)=>{
 const at=cue.time+cue.rate*t,d=cue.clip.duration;
 return cue.clip.loop?((at%d)+d)%d:Math.min(d,Math.max(0,at));
};
type MutableTrack={node:string;move?:MotionKey[];stretch?:MotionKey[];orient?:[number,number,number,number,number][]};

/** Add real local-TRS pose transitions. Does not edit existing clips, rig, metadata, or geometry. */
export async function bridgePoses(recipe:Recipe,options:readonly PoseBridge[]):Promise<{recipe:Recipe;report:{bridges:BridgeReport[]}}> {
 if(!Array.isArray(options)||!options.length||options.length>16)fail('$bridge','Provide 1–16 independent bridge descriptions.');
 const scene=await compileAsync(recipe);
 if(scene.clips.length+options.length>64)fail('$bridge','Source plus bridges would exceed the 64 clip limit.');
 const byName=new Map(scene.clips.map(c=>[c.name,c])),used=new Set(byName.keys()),report:BridgeReport[]=[],bridges:MotionClip[]=[];
 const cue=(v:unknown,p:string):BuiltCue=>{
  const o=obj(v,p,['clip','time','rate']);
  const clip=typeof o.clip==='string'?byName.get(o.clip):undefined;
  if(!clip)return fail(p+'.clip','Choose an original clip: '+[...byName.keys()].join(', ')+'.');
  const frame=num(o.time,0,clip.duration+1e-5,p+'.time'),time=Math.min(frame,clip.duration);
  return {clip,time,rate:num(o.rate??1,0,4,p+'.rate')};
 };
 for(const [i,raw] of options.entries()){
  const p='$bridge.'+i,o=obj(raw,p,['id','from','to','seconds','sampleRate']),id=o.id;
  if(typeof id!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(id)||used.has(id))return fail(p+'.id','Use a unique new clip ID (letters, digits, hyphens, underscore).');
  used.add(id);
  const from=cue(o.from,p+'.from'),to=cue(o.to,p+'.to'),seconds=num(o.seconds,.025,2,p+'.seconds');
  const rate=num(o.sampleRate??60,12,120,p+'.sampleRate');
  if(!Number.isInteger(rate))fail(p+'.sampleRate','Use a whole number of samples per second.');
  const steps=Math.ceil(seconds*rate),keys=new Map<number,MutableTrack>();
  const assoc=(c:Clip)=>new Map(c.channels.map(x=>[x.node+':'+x.path,x]));
  const a=assoc(from.clip),b=assoc(to.clip);
  const merged=new Set([...a.keys(),...b.keys()]);
  for(const key of merged){
   const left=a.get(key),right=b.get(key),c=(left??right)!;
   const original=scene.nodes[c.node],rest=original[c.path],track=keys.get(c.node)??{node:original.name};
   if(c.path==='scale'&&original.scale.some(n=>Math.abs(n)<1e-6))fail(p,'Cannot bridge scale on near-singular node '+original.name+'.');
   const pathFor:Record<AnimPath,'move'|'stretch'|'orient'>={translation:'move',scale:'stretch',rotation:'orient'};
   const tag=pathFor[c.path],link:MotionKey[]|[number,number,number,number,number][]=[];
   for(let j=0;j<=steps;j++){
    const t=j===steps?seconds:seconds*j/steps,u=j/steps,w=u*u*u*(10+u*(-15+6*u)); // Quintic easing keeps pose derivatives continuous at the splice.
    const av=left?sample(left,selectTime(from,t)):rest,bv=right?sample(right,selectTime(to,t)):rest;
    if(c.path==='rotation'){
     const absolute=slerp(av as Q,bv as Q,w),relative=qUnit(qMultiply(qConjugate(qUnit(original.rotation)),absolute));
     (link as [number,number,number,number,number][]).push([t,...relative]);
    }else{
     const blend=av.map((n,k)=>n+(bv[k]-n)*w) as unknown as V3;
     const relative=blend.map((n,k)=>c.path==='translation'?n-original.translation[k]:n/original.scale[k]) as unknown as V3;
     (link as MotionKey[]).push([t,...relative]);
    }
   }
   if(tag==='orient')track.orient=link as typeof track.orient;
   else track[tag]=link as MotionKey[];
   keys.set(c.node,track);
  }
  const tracks=[...keys.values()] as MotionTrack[];
  bridges.push({name:id,duration:seconds,tracks});
  const brief=(c:BuiltCue)=>({clip:c.clip.name,time:selectTime(c,0),rate:c.rate,end:selectTime(c,seconds)});
  report.push({id,seconds,samples:steps+1,tracks:tracks.length,channels:merged.size,from:brief(from),to:brief(to)});
 }
 return {recipe:{...recipe,clips:[...(recipe.clips??[]),...bridges]},report:{bridges:report}};
}
