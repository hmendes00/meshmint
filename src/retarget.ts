import {sample,type Channel} from './animation.js';
import {compileAsync} from './compile-async.js';
import {RecipeError,type Compiled} from './compile.js';
import {minus,rotate,times} from './geometry.js';
import {framesAt,hierarchy} from './ik.js';
import {qConjugate,qDistance,qIdentity,qMultiply,qUnit} from './quaternion.js';
import type {MotionClip,MotionKey,MotionTrack,OrientationKey,Q,Recipe,V3} from './types.js';
import {outcome} from './outcome.js';

export type RetargetOptions={
 sourceRig:string;targetRig:string;clip:string;name:string;
 map?:Readonly<Record<string,string>>;
 /** world matches common rest-frame world axes; joint assumes homologous local joint axes. */
 basis?:'world'|'joint';
 /** Root translation only; scale is explicit in target meters per source meter. */
 rootMotion?:{scale:number};
 allowUnmapped?:boolean;
};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'RETARGET',path,message,severity:'error'}]);};
const object=(v:unknown)=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const only=(v:object,k:string[])=>Object.keys(v).every(x=>k.includes(x));
const id=(a:unknown)=>typeof a==='string'&&a.length>0&&a.length<=100;
const length=(v:V3)=>Math.hypot(...v);
const v3=(a:V3,b:V3)=>length(minus(a,b));
const tween=(c:Channel,t:number)=>sample(c,Math.min(t,c.times.at(-1)!));
const restFrames=(s:Compiled)=>framesAt(s,{name:'rest',duration:0,loop:false,channels:[]},0).frames;
const rotationDelta=(rest:Q,now:Q)=>qUnit(qMultiply(qConjugate(rest),now));
const toWorld=(rest:Q,delta:Q)=>qUnit(qMultiply(qMultiply(rest,delta),qConjugate(rest)));
const fromWorld=(rest:Q,delta:Q)=>toWorld(qConjugate(rest),delta);
const channelTimes=(c:Channel,duration:number)=>Array.from(c.times,x=>Math.min(x,duration));

/** Transfer a source clip without copying its bone lengths or changing the target binding. */
export async function retargetMotion(source:Recipe,target:Recipe,options:RetargetOptions){
 if(!object(options)||!only(options,['sourceRig','targetRig','clip','name','map','basis','rootMotion','allowUnmapped']))
  return fail('$retarget','Expected {sourceRig,targetRig,clip,name,map?,basis?,rootMotion?,allowUnmapped?}.');
 const {sourceRig,targetRig,clip,name,map,basis='world',rootMotion,allowUnmapped=false}=options;
 if(!id(sourceRig)||!id(targetRig)||!id(clip)||!id(name)||target.clips?.some(c=>c.name===name))
  return fail('$retarget.name','Specify two existing rigs, a source clip, and an unused target clip name.');
 if(basis!=='world'&&basis!=='joint')return fail('$retarget.basis','Choose world or joint.');
 if(typeof allowUnmapped!=='boolean')return fail('$retarget.allowUnmapped','Use true or false.');
 if(rootMotion!==undefined&&(!object(rootMotion)||!only(rootMotion,['scale'])||typeof rootMotion.scale!=='number'||
    !Number.isFinite(rootMotion.scale)||rootMotion.scale<=0||rootMotion.scale>10))return fail('$retarget.rootMotion.scale','Use an explicit root translation scale >0 and ≤10.');
 if(map!==undefined&&!object(map))return fail('$retarget.map','Map source joint names to target joint names.');
 const [s,t]=await Promise.all([compileAsync(source),compileAsync(target)]);
 const orig=s.clips.find(c=>c.name===clip),authored=source.clips?.find(c=>c.name===clip);
 const sr=s.skins.find(q=>q.name===sourceRig),tr=t.skins.find(q=>q.name===targetRig);
 if(!orig||!authored||!sr||!tr)return fail('$retarget','Source clip or bound source/target rig was not found.');
 const sn=new Map(sr.joints.map(i=>[s.nodes[i].name.slice(sourceRig.length+1),i]));
 const tn=new Map(tr.joints.map(i=>[t.nodes[i].name.slice(targetRig.length+1),i]));
 const pairs=new Map<number,number>(),claimed=new Set<number>();
 for(const [a,b] of Object.entries(map??Object.fromEntries([...sn.keys()].filter(k=>tn.has(k)).map(k=>[k,k])))){
  if(!id(b))return fail('$retarget.map.'+a,'Use a target joint name.');
  const i=sn.get(a),j=tn.get(b);
  if(i===undefined||j===undefined||claimed.has(j))return fail('$retarget.map.'+a,'Unknown joint or duplicate target. Map each joint once.');
  pairs.set(i,j);claimed.add(j);
 }
 if(!pairs.size)return fail('$retarget.map','No mapped joints. Provide explicit source-to-target name pairs.');
 const sp=hierarchy(s),tp=hierarchy(t),worldS=restFrames(s),worldT=restFrames(t);
 for(const [a,b] of pairs){
  let srcParent=sp.get(a),dstParent=tp.get(b);
  while(srcParent!==undefined&&!pairs.has(srcParent))srcParent=sp.get(srcParent);
  while(dstParent!==undefined&&!claimed.has(dstParent))dstParent=tp.get(dstParent);
  if((srcParent===undefined?undefined:pairs.get(srcParent))!==dstParent)return fail('$retarget.map.'+s.nodes[a].name,'Mapped ancestor structure differs. Map homologous limb joints, not across branches.');
 }
 const tracks:MotionTrack[]=[],moved=[] as {source:string;target:string;path:string;keys:number}[],skipped=[] as {node:string;path:string;reason:string}[];
 const expected:{c:Channel;dest:number;rotation?: (q:Q)=>Q;move?:(v:V3)=>V3}[]=[];
 for(const c of orig.channels){
  const a=c.node,b=pairs.get(a);
  let reason:string|undefined;
  const interpolation=c.interpolation==='STEP'?'step':'linear';
  if(b===undefined)reason='node is not mapped';
  else if(c.path==='scale')reason='bone scaling is not retargeted';
  else if(c.path==='translation'&&(!rootMotion||a!==sr.skeleton||b!==tr.skeleton))
   reason='only explicitly opted-in root translation is retargeted';
  if(reason||b===undefined){
   const e={node:s.nodes[a].name,path:c.path,reason:reason??'node is not mapped'};
   if(!allowUnmapped)return fail('$retarget.clip',e.node+' '+e.path+': '+e.reason+'. Map it or set allowUnmapped explicitly.');
   skipped.push(e);continue;
  }
  const ts=channelTimes(c,authored.duration);
  if(c.path==='rotation'){
   const convert=(q:Q)=>{const d=rotationDelta(s.nodes[a].rotation,q);return basis==='joint'?d:fromWorld(worldT[b].q,toWorld(worldS[a].q,d));};
   const orient:OrientationKey[]=ts.map((time,i)=>[time,...convert(Array.from(c.values.subarray(4*i,4*i+4)) as unknown as Q)]);
   tracks.push({node:t.nodes[b].name,interpolation,orient});expected.push({c,dest:b,rotation:convert});
  }else{
   const sourceParent=sp.get(a),destParent=tp.get(b),qa=sourceParent===undefined?qIdentity:worldS[sourceParent].q,qb=destParent===undefined?qIdentity:worldT[destParent].q;
   const convert=(v:V3)=>times(rotate(rotate(minus(v,s.nodes[a].translation),qa),qConjugate(qb)),rootMotion!.scale);
   const move:MotionKey[]=ts.map((time,i)=>[time,...convert(Array.from(c.values.subarray(3*i,3*i+3)) as unknown as V3)]);
   tracks.push({node:t.nodes[b].name,interpolation,move});expected.push({c,dest:b,move:convert});
  }
  moved.push({source:s.nodes[a].name,target:t.nodes[b].name,path:c.path,keys:ts.length});
 }
 if(!tracks.length)return fail('$retarget.clip','No source tracks were transferable.');
 const added:MotionClip={name,duration:authored.duration,loop:authored.loop,tracks};
 const recipe:Recipe={...target,clips:[...target.clips??[],added]},output=await compileAsync(recipe),out=output.clips.find(x=>x.name===name)!;
 let maxRotationError=0,maxTranslationError=0,samples=0;
 for(const check of expected){
  const c=out.channels.find(q=>q.node===check.dest&&q.path===check.c.path)!;
  for(const stamp of Array.from(c.times).flatMap((time,i)=>i?[time,(time+c.times[i-1])/2]:[time])){
   const a=tween(check.c,stamp),b=tween(c,stamp);samples++;
   if(check.rotation)maxRotationError=Math.max(maxRotationError,qDistance(qMultiply(t.nodes[check.dest].rotation,check.rotation(a as Q)),b as Q)*180/Math.PI);
   if(check.move){const p=t.nodes[check.dest].translation,w=check.move(a as V3),delta:V3=[p[0]+w[0],p[1]+w[1],p[2]+w[2]];maxTranslationError=Math.max(maxTranslationError,v3(delta,b as V3));}
  }
 }
 const warnings=skipped.map(e=>({code:'RETARGET_CHANNEL_SKIPPED',path:'$retarget.clip',message:`${e.node} ${e.path}: ${e.reason}.`}));
 if(!moved.length)warnings.push({code:'RETARGET_NOTHING_MOVED',path:'$retarget.map',message:'No source channel was retargeted; the target clip has no motion from the source.'});
 return {recipe,report:{...outcome({ok:true,checked:['mapped-hierarchy','sampled-rotation-error','sampled-translation-error'],warnings}),sourceRig,targetRig,sourceClip:clip,clip:name,basis,rootTranslationScale:rootMotion?.scale??null,
  mappedJoints:pairs.size,channels:moved,skipped,samples,maxRotationErrorDeg:maxRotationError,maxTranslationError}};
}
