import {sample,type Clip} from './animation.js';
import {compileAsync} from './compile-async.js';
import {RecipeError,type Compiled} from './compile.js';
import {dot,minus,plus,rotate,times,unit} from './geometry.js';
import {align,qConjugate,qDistance,qIdentity,qMultiply,qUnit} from './quaternion.js';
import type {MotionClip,MotionTrack,OrientationKey,Recipe,Q,V3} from './types.js';

export type FootChain={root:string;mid:string;tip:string;target:V3;pole:V3;lockOrientation?:boolean};
export type FootPlantOptions={rig:string;clip:string;name:string;chains:readonly FootChain[];sampleRate?:number;maxError?:number};
type Frame={p:V3;q:Q};
const zero:V3=[0,0,0];
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'IK',path,message,severity:'error'}]);};
const isVec=(a:unknown):a is V3=>Array.isArray(a)&&a.length===3&&a.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=100000);
const object=(v:unknown)=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const only=(v:object,keys:string[])=>Object.keys(v).every(k=>keys.includes(k));
const id=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=100;

export function solveTwoBone(origin:V3,goal:V3,pole:V3,a:number,b:number){
 const d=minus(goal,origin),length=Math.hypot(...d);
 if(!Number.isFinite(length)||length<1e-8||!Number.isFinite(a)||!Number.isFinite(b)||a<=1e-7||b<=1e-7)
  throw RangeError('Set a noncoincident target and positive segment lengths.');
 if(length>a+b+1e-8||length<Math.abs(a-b)-1e-8)throw RangeError('Target is outside the two-bone reach.');
 const aim=unit(d),toward=minus(pole,origin),orth=minus(toward,times(aim,dot(toward,aim)));
 if(Math.hypot(...orth)<1e-8)throw RangeError('Pole is collinear with the leg and target; move the knee guide sideways.');
 const x=(a*a-b*b+length*length)/(2*length),y=Math.sqrt(Math.max(0,a*a-x*x));
 return {mid:plus(origin,plus(times(aim,x),times(unit(orth),y))),tip:goal};
}
export function framesAt(s:Compiled,clip:Clip,t:number){
 const local=s.nodes.map(n=>({p:n.translation,q:n.rotation,k:n.scale}));
 for(const track of clip.channels){
  const value=sample(track,Math.min(t,clip.duration)),l=local[track.node];
  if(track.path==='translation')l.p=value as V3;
  else if(track.path==='rotation')l.q=qUnit(value as Q);
  else l.k=value as V3;
 }
 // Rig joints are rigid here. Space conversion is only used for rig-node chains.
 const frames:Frame[]=[];
 const walk=(i:number,parent:Frame)=>{
  const v=local[i],f={p:plus(parent.p,rotate(v.p,parent.q)),q:qUnit(qMultiply(parent.q,v.q))};frames[i]=f;
  s.nodes[i].children.forEach(j=>walk(j,f));
 };
 s.roots.forEach(i=>walk(i,{p:zero,q:qIdentity}));
 return {local,frames};
}
export function hierarchy(s:Compiled){
 const parents=new Map<number,number>();s.nodes.forEach((n,i)=>n.children.forEach(j=>parents.set(j,i)));return parents;
}
export const rotationKey=(s:Compiled,node:number,t:number,absolute:Q):OrientationKey=>[t,...qUnit(qMultiply(qConjugate(s.nodes[node].rotation),absolute))];

/** Bake explicit world-space foot goals into ordinary local GLB animation keys. */
export async function plantFeet(recipe:Recipe,options:FootPlantOptions){
 if(!object(options)||!only(options,['rig','clip','name','chains','sampleRate','maxError']))return fail('$ik','Expected {rig,clip,name,chains,sampleRate?,maxError?}.');
 const {rig,clip,name,chains,sampleRate=60,maxError=.001}=options;
 if(!id(rig)||!id(clip)||!id(name)||recipe.clips?.some(c=>c.name===name))return fail('$ik.name','Specify existing rig and input clip IDs and a new output clip name.');
 if(!Number.isInteger(sampleRate)||sampleRate<6||sampleRate>120)return fail('$ik.sampleRate','Choose a sample rate from 6 to 120 Hz.');
 if(typeof maxError!=='number'||!Number.isFinite(maxError)||maxError<=0||maxError>1)return fail('$ik.maxError','Choose a positive foot drift budget up to 1 meter.');
 if(!Array.isArray(chains)||!chains.length||chains.length>8)return fail('$ik.chains','Provide 1–8 nonoverlapping limb chains.');
 const s=await compileAsync(recipe),base=s.clips.find(c=>c.name===clip),authored=recipe.clips?.find(c=>c.name===clip),skin=s.skins.find(r=>r.name===rig);
 if(!base||!authored||!skin)return fail('$ik','Could not find an existing bound rig and source clip.');
 if(base.channels.some(x=>x.path==='scale'&&skin.joints.includes(x.node)))return fail('$ik.clip','Scaled joint animation is not supported for foot planting.');
 const parents=hierarchy(s),label=new Map(skin.joints.map(i=>[s.nodes[i].name.slice(rig.length+1),i])),seen=new Set<number>(),rest=framesAt(s,{...base,channels:[]},0).frames;
 const entries=(chains as readonly FootChain[]).map((c,i)=>{
  const p='$ik.chains.'+i;
  if(!object(c)||!only(c,['root','mid','tip','target','pole','lockOrientation'])||!isVec(c.target)||!isVec(c.pole)||
   c.lockOrientation!==undefined&&typeof c.lockOrientation!=='boolean')return fail(p,'Use {root,mid,tip,target:[x,y,z],pole:[x,y,z],lockOrientation?}.');
  const a=label.get(c.root),b=label.get(c.mid),d=label.get(c.tip);
  if(a===undefined||b===undefined||d===undefined||parents.get(b)!==a||parents.get(d)!==b)return fail(p,'Choose three directly connected joints in root, mid, tip order.');
  if([a,b,d].some(j=>seen.has(j)))return fail(p,'Foot chains must not share joints.');
  [a,b,d].forEach(j=>seen.add(j));
  if(base.channels.some(k=>k.path==='translation'&&(k.node===b||k.node===d)))return fail(p,'Remove animated knee and ankle translations before solving a rigid chain.');
  return {c,a,b,d,p,parent:parents.get(a),rkeys:[] as OrientationKey[],mkeys:[] as OrientationKey[],tkeys:[] as OrientationKey[]};
 });
 for(const e of entries){
  for(let j=e.parent;j!==undefined;j=parents.get(j))if(seen.has(j))return fail(e.p,'A chain cannot be nested below another solved chain.');
 }
 if(base.channels.some(k=>k.path==='translation'&&k.interpolation==='STEP'))return fail('$ik.clip','Use continuous translation keys when baking foot plants.');
 const frames=Math.ceil(authored.duration*sampleRate);
 if(frames+1>256)return fail('$ik.sampleRate','More than 256 samples. Shorten the clip or reduce the sample rate.');
 const times=Array.from({length:frames+1},(_,i)=>authored.duration*i/frames);
 for(const t of times){
  const {local,frames:world}=framesAt(s,base,t);
  for(const e of entries){
   const r=world[e.a],m=local[e.b].p,k=local[e.d].p,parent=e.parent===undefined?qIdentity:world[e.parent].q;
   let solved:ReturnType<typeof solveTwoBone>;
   try{solved=solveTwoBone(r.p,e.c.target,e.c.pole,Math.hypot(...m),Math.hypot(...k));}
   catch(error){return fail(e.p+'.target','At '+t.toFixed(4)+' s: '+(error instanceof Error?error.message:String(error)));}
   const rq=align(r.q,m,minus(solved.mid,r.p)),mq=align(qMultiply(rq,local[e.b].q),k,minus(solved.tip,solved.mid));
   e.rkeys.push(rotationKey(s,e.a,t,qMultiply(qConjugate(parent),rq)));
   e.mkeys.push(rotationKey(s,e.b,t,qMultiply(qConjugate(rq),mq)));
   if(e.c.lockOrientation!==false)e.tkeys.push(rotationKey(s,e.d,t,qMultiply(qConjugate(mq),rest[e.d].q)));
  }
 }
 const cooked=new Set(entries.flatMap(e=>e.tkeys.length?[e.a,e.b,e.d]:[e.a,e.b]).map(i=>s.nodes[i].name));
 const tracks:MotionTrack[]=authored.tracks.flatMap(t=>{
  if(!cooked.has(t.node))return [t];
  const {turn:_turn,orient:_orient,...keep}=t;return keep.move||keep.stretch?[keep]:[];
 });
 for(const e of entries){
  for(const [i,list] of [[e.a,e.rkeys],[e.b,e.mkeys],[e.d,e.tkeys]] as const)if(list.length)tracks.push({node:s.nodes[i].name,orient:list});
 }
 const baked:MotionClip={name,duration:authored.duration,loop:authored.loop,tracks};
 const output:Recipe={...recipe,clips:[...recipe.clips??[],baked]},out=await compileAsync(output),channel=out.clips.find(c=>c.name===name)!;
 const checks=entries.map(e=>({root:e.c.root,mid:e.c.mid,tip:e.c.tip,target:e.c.target,lockedOrientation:e.tkeys.length>0,maxDrift:0,maxRotationErrorDeg:0}));
 for(const t of times.flatMap((v,i)=>i===0?[v]:[(times[i-1]+v)/2,v])){
  const at=framesAt(out,channel,t).frames;
  for(const [i,e] of entries.entries()){
   const f=at[e.d],k=checks[i],error=Math.hypot(...minus(f.p,e.c.target));k.maxDrift=Math.max(error,k.maxDrift);
   if(e.tkeys.length)k.maxRotationErrorDeg=Math.max(k.maxRotationErrorDeg,qDistance(f.q,rest[e.d].q)*180/Math.PI);
   if(k.maxDrift>maxError)return fail(e.p+'.target','Interpolated ankle drift '+k.maxDrift.toFixed(6)+' m exceeds '+maxError+' near '+t.toFixed(4)+' s. Raise sampleRate or reduce body motion.');
  }
 }
 return {recipe:output,report:{clip:name,duration:authored.duration,sampleRate,samples:times.length,checks:times.length*2-1,maxError,chains:checks}};
}
