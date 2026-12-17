import {slerp} from './animation.js';
import {compileAsync} from './compile-async.js';
import {RecipeError} from './compile.js';
import {minus,plus,quat,rotate,zero} from './geometry.js';
import {framesAt,hierarchy,rotationKey,solveTwoBone} from './ik.js';
import {align,qConjugate,qDistance,qIdentity,qMultiply,qUnit} from './quaternion.js';
import type {MotionTrack,OrientationKey,Q,Recipe,V3} from './types.js';

export type GripWindow={from:number;to:number;fadeIn?:number;fadeOut?:number};
export type MovingGripChain={
 root:string;mid:string;tip:string;target:string;
 /** A moving pole marker ID or an explicit point in world space. */
 pole:string|V3;
 /** Local position in meters relative to target. */
 targetOffset?:V3;
 /** Free retains base local wrist motion. Target/rest locks world orientation. */
 orient?:'target'|'rest'|'free';
 /** Euler degrees relative to target orientation. Only used with orient:target. */
 wristOffset?:V3;
 window?:GripWindow;
};
export type MovingGripOptions={clip:string;name?:string;chains:readonly MovingGripChain[];sampleRate?:number;maxMeters?:number;maxDegrees?:number};
const fail=(p:string,message:string):never=>{throw new RecipeError([{code:'MOVING_GRIP',path:p,message,severity:'error'}]);};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
function requireKeys(x:unknown,keys:string[],p:string){
 if(!object(x)||Object.keys(x).some(k=>!keys.includes(k)))fail(p,'Use {'+keys.join(', ')+'}.');
}
const number=(x:unknown,lo:number,hi:number,p:string)=>typeof x==='number'&&Number.isFinite(x)&&x>=lo&&x<=hi?x:fail(p,'Use a number from '+lo+' to '+hi+'.');
const vector=(x:unknown,p:string):V3=>Array.isArray(x)&&x.length===3&&x.every(n=>Number.isFinite(n)&&Math.abs(n)<=10000)
 ?x as unknown as V3:fail(p,'Use a finite [x,y,z].');
const validName=(x:unknown)=>typeof x==='string'&&x.trim().length>0&&x.length<=100;
const smooth=(t:number)=>t*t*(3-2*t);

/** Bake rigid two-bone IK against animated prop markers, preserving the source pose outside grip windows. */
export async function followGrips(recipe:Recipe,request:MovingGripOptions){
 requireKeys(request,['clip','name','chains','sampleRate','maxMeters','maxDegrees'],'$grip');
 const rate=number(request.sampleRate??60,8,120,'$grip.sampleRate'),maxMeters=number(request.maxMeters??.002,.00001,1,'$grip.maxMeters');
 const maxDegrees=number(request.maxDegrees??.75,.001,20,'$grip.maxDegrees');
 const name=request.name??request.clip;
 if(!Number.isInteger(rate))fail('$grip.sampleRate','Use a whole number.');
 if(!validName(request.clip)||!validName(name))fail('$grip.name','Specify a named source clip and an optional output clip.');
 if(name!==request.clip&&recipe.clips?.some(x=>x.name===name))fail('$grip.name','Use a new output name or replace the source clip by its original name.');
 if(!Array.isArray(request.chains)||!request.chains.length||request.chains.length>8)fail('$grip.chains','Provide 1–8 independent limb chains.');
 const scene=await compileAsync(recipe),authored=recipe.clips?.find(x=>x.name===request.clip),clip=scene.clips.find(x=>x.name===request.clip);
 if(!authored||!clip)return fail('$grip.clip','Could not find the named source clip.');
 const parent=hierarchy(scene),byId=new Map(scene.nodes.map((n,i)=>[n.name,i])),bones=new Map<number,number>();
 scene.skins.forEach((s,i)=>s.joints.forEach(j=>bones.set(j,i)));
 const find=(v:unknown,p:string)=>typeof v==='string'&&byId.has(v)?byId.get(v)!:fail(p,'Use an existing source node ID (not an export alias).');
 const rest=framesAt(scene,{name:'rest',duration:0,loop:false,channels:[]},0).frames;
 const affected=new Set<number>(),solvedBones=new Set<number>();
 const chains=request.chains.map((raw,i)=>{
  const c=raw as MovingGripChain,p='$grip.chains.'+i;
  requireKeys(c,['root','mid','tip','target','pole','targetOffset','orient','wristOffset','window'],p);
  const root=find(c.root,p+'.root'),mid=find(c.mid,p+'.mid'),tip=find(c.tip,p+'.tip'),target=find(c.target,p+'.target');
  const skin=bones.get(root);
  if(skin===undefined||bones.get(mid)!==skin||bones.get(tip)!==skin||parent.get(mid)!==root||parent.get(tip)!==mid)
   fail(p,'Choose directly connected root, mid and tip joints on one rig.');
  for(const j of [root,mid,tip]){
   if(solvedBones.has(j))fail(p,'Grip chains cannot share joints.');
   solvedBones.add(j);
  }
  const pole=typeof c.pole==='string'?find(c.pole,p+'.pole'):vector(c.pole,p+'.pole');
  const orient=c.orient??'target';
  if(!['target','rest','free'].includes(orient))fail(p+'.orient','Choose target, rest or free.');
  if(c.wristOffset!==undefined&&orient!=='target')fail(p+'.wristOffset','Wrist offset is relative to target orientation; use orient:target.');
  const targetOffset=vector(c.targetOffset??zero,p+'.targetOffset'),qOffset=quat(vector(c.wristOffset??zero,p+'.wristOffset'));
  const w=c.window??{from:0,to:authored.duration};
  requireKeys(w,['from','to','fadeIn','fadeOut'],p+'.window');
  const from=number(w.from,0,authored.duration,p+'.window.from'),to=number(w.to,from,authored.duration,p+'.window.to');
  const duration=to-from;
  if(duration<.01)fail(p+'.window','Provide a contact window of at least .01s.');
  const fadeIn=number(w.fadeIn??(from>0?Math.min(.14,duration/4):0),0,duration,p+'.window.fadeIn');
  const fadeOut=number(w.fadeOut??(to<authored.duration?Math.min(.14,duration/4):0),0,duration,p+'.window.fadeOut');
  if(fadeIn+fadeOut>=duration)fail(p+'.window','Leave a locked interval between fades.');
  if((from>0&&!fadeIn)||(to<authored.duration&&!fadeOut))fail(p+'.window','Interior release or engagement needs a nonzero fade to avoid a pop.');
  if(clip.channels.some(t=>(t.node===mid||t.node===tip)&&t.path==='translation'))fail(p,'Move the shoulder or parent, not the elbow or wrist translation.');
  return {c,p,root,mid,tip,target,pole,orient,targetOffset,qOffset,from,to,fadeIn,fadeOut,rootKeys:[] as OrientationKey[],midKeys:[] as OrientationKey[],tipKeys:[] as OrientationKey[]};
 });
 const scan=(node:number|undefined,p:string,checkNested:boolean)=>{
  for(let j=node;j!==undefined;j=parent.get(j)){
   if(checkNested&&solvedBones.has(j))fail(p,'A goal, pole or solved limb cannot depend on a solved joint.');
   if(scene.nodes[j].scale.some(x=>Math.abs(x-1)>1e-8))fail(p,'Moving grips require rigid, unscaled chains and target paths.');
   affected.add(j);
  }
 };
 for(const x of chains){
  scan(x.tip,x.p,false);scan(parent.get(x.root),x.p+'.root',true);scan(x.target,x.p+'.target',true);
  if(typeof x.pole==='number')scan(x.pole,x.p+'.pole',true);
 }
 if(clip.channels.some(c=>affected.has(c.node)&&(c.path==='scale'||c.interpolation==='STEP')))
  fail('$grip.clip','Animated scale or step channels in a solved chain or target path are not supported.');
 const frames=Math.ceil(rate*authored.duration);
 if(frames>=256)fail('$grip.sampleRate','This bake needs over 256 keys. Lower the rate or use a shorter clip.');
 const times=new Map<number,number>();
 const add=(t:number)=>{const key=Math.fround(t);if(!times.has(key))times.set(key,t);};
 Array.from({length:frames+1},(_,i)=>authored.duration*i/frames).forEach(add);
 for(const x of chains)[x.from,x.to,x.from+x.fadeIn,x.to-x.fadeOut].forEach(add);
 if(times.size>256)fail('$grip.sampleRate','More than 256 baked keys after retaining grip boundaries. Lower the rate or shorten the clip.');
 const ticks=[...times.values()].sort((a,b)=>a-b);
 const strength=(x:typeof chains[number],t:number)=>{
  if(t<x.from-1e-8||t>x.to+1e-8)return 0;
  return smooth(Math.max(0,Math.min(1,x.fadeIn?(t-x.from)/x.fadeIn:1,x.fadeOut?(x.to-t)/x.fadeOut:1)));
 };
 const targetPoint=(x:typeof chains[number],f:ReturnType<typeof framesAt>['frames'])=>plus(f[x.target].p,rotate(x.targetOffset,f[x.target].q));
 const wristGoal=(x:typeof chains[number],f:ReturnType<typeof framesAt>['frames']):Q=>x.orient==='rest'?rest[x.tip].q:qUnit(qMultiply(f[x.target].q,x.qOffset));
 for(const t of ticks){
  const {local,frames:f}=framesAt(scene,clip,t);
  for(const x of chains){
   let a=local[x.root].q,b=local[x.mid].q,c=local[x.tip].q;
   const s=strength(x,t);
   if(s>1e-8){
    const shoulder=f[x.root], elbow=local[x.mid].p, wrist=local[x.tip].p,goal=targetPoint(x,f),pier=typeof x.pole==='number'?f[x.pole].p:x.pole;
    let next:ReturnType<typeof solveTwoBone>;
    try{next=solveTwoBone(shoulder.p,goal,pier,Math.hypot(...elbow),Math.hypot(...wrist));}
    catch(e){return fail(x.p+'.target','At '+t.toFixed(4)+' s: '+(e instanceof Error?e.message:String(e)));}
    const globalRoot=align(shoulder.q,elbow,minus(next.mid,shoulder.p));
    const globalMid=align(qUnit(qMultiply(globalRoot,b)),wrist,minus(goal,next.mid));
    const p=parent.get(x.root),parentRot=p===undefined?qIdentity:f[p].q;
    a=slerp(a,qUnit(qMultiply(qConjugate(parentRot),globalRoot)),s);
    b=slerp(b,qUnit(qMultiply(qConjugate(globalRoot),globalMid)),s);
    if(x.orient!=='free')c=slerp(c,qUnit(qMultiply(qConjugate(globalMid),wristGoal(x,f))),s);
   }
   x.rootKeys.push(rotationKey(scene,x.root,t,a));x.midKeys.push(rotationKey(scene,x.mid,t,b));
   if(x.orient!=='free')x.tipKeys.push(rotationKey(scene,x.tip,t,c));
  }
 }
 const take=new Set(chains.flatMap(x=>[x.root,x.mid,...(x.orient==='free'?[]:[x.tip])]).map(i=>scene.nodes[i].name));
 const tracks=authored.tracks.flatMap((x):MotionTrack[]=>{
  if(!take.has(x.node))return [x];
  const {turn:_,orient:__,...keep}=x;return keep.move||keep.stretch?[keep]:[];
 });
 for(const x of chains){
  tracks.push({node:x.c.root,orient:x.rootKeys},{node:x.c.mid,orient:x.midKeys});
  if(x.tipKeys.length)tracks.push({node:x.c.tip,orient:x.tipKeys});
 }
 const output={...authored,name,tracks};
 const next={...recipe,clips:name===request.clip?(recipe.clips??[]).map(c=>c.name===name?output:c):[...(recipe.clips??[]),output]};
 const compiled=await compileAsync(next),c=compiled.clips.find(x=>x.name===name)!;
 const results=chains.map(x=>({tip:x.c.tip,target:x.c.target,orient:x.orient,lockedSamples:0,peakMeters:0,peakDegrees:0,at:0}));
 const subframes=ticks.flatMap((t,i)=>i===0?[t]:[ticks[i-1]+(t-ticks[i-1])/3,ticks[i-1]+(t-ticks[i-1])*2/3,t]);
 for(const t of subframes){
  const f=framesAt(compiled,c,t).frames;
  for(const [i,x] of chains.entries()){
   if(strength(x,t)<1-1e-8)continue;
   const r=results[i],error=Math.hypot(...minus(targetPoint(x,f),f[x.tip].p));
   r.lockedSamples++;
   if(error>r.peakMeters){r.peakMeters=error;r.at=t;}
   if(x.orient!=='free')r.peakDegrees=Math.max(r.peakDegrees,qDistance(f[x.tip].q,wristGoal(x,f))*180/Math.PI);
   if(error>maxMeters||r.peakDegrees>maxDegrees)
    fail(x.p+'.target','At '+t.toFixed(4)+' s the baked grip drifts '+(1000*error).toFixed(3)+' mm / '+r.peakDegrees.toFixed(3)+'°. Raise sampleRate or soften the motion.');
  }
 }
 if(results.some(x=>!x.lockedSamples))fail('$grip.chains','A window had no fully locked samples.');
 return {recipe:next,report:{clip:name,duration:c.duration,sampleRate:rate,keys:ticks.length,checks:subframes.length,chains:results}};
}
