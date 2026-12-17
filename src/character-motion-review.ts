import {sample} from './animation.js';
import {continuousReview} from './continuous-motion.js';
import {compileAsync} from './compile-async.js';
import {RecipeError,type Instance} from './compile.js';
import {minus,dot} from './geometry.js';
import {link} from './skin.js';
import type {Q,Recipe,V3} from './types.js';

type Window=readonly [start:number,end:number];
type Marker={node:string;offset?:V3};
export type CharacterMotionReview={
 clip:string;rate?:number;
 continuous?:{maxDepth?:number;maxIntervals?:number};
 plants?:readonly (Marker&{window:Window;maxMeters:number})[];
 grips?:readonly {hand:Marker;prop:Marker;window?:Window;maxMeters:number}[];
 bends?:readonly {root:string;hinge:string;tip:string;window?:Window;minDegrees:number;maxDegrees:number}[];
};
const origin:V3=[0,0,0];
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'CHARACTER_MOTION',path,message,severity:'error'}]);};
const range=(v:unknown,min:number,max:number,path:string)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:fail(path,`Expected a number from ${min} to ${max}.`);
const list=<T>(v:readonly T[]|undefined,p:string):readonly T[]=>v===undefined?[]:Array.isArray(v)&&v.length<=32&&v.every(c=>c&&typeof c==='object'&&!Array.isArray(c))?v:fail(p,'Use up to 32 check objects.');
type Check={metric:string;target:string;window:Window;minimum:number;maximum:number;low:number;high:number;lowAt:number;highAt:number;path:string;
 measure(world:Instance['world'][]):number};
const distance=(a:V3,b:V3)=>Math.hypot(...minus(a,b));

/** Review authored contact windows against the actual compiled GLB transform tracks. Does not solve or modify motion. */
export async function reviewCharacterMotion(recipe:Recipe,settings:CharacterMotionReview){
 if(!settings||typeof settings!=='object'||Array.isArray(settings))fail('$characterMotion','Provide character motion review settings.');
 const s=await compileAsync(recipe), clip=s.clips.find(c=>c.name===settings.clip)??fail('$characterMotion.clip','Unknown clip. Use: '+s.clips.map(c=>c.name).join(', ')+'.');
 const cfg=settings.continuous;
 if(cfg!==undefined&&(!cfg||typeof cfg!=='object'||Array.isArray(cfg)||Object.keys(cfg).some(k=>k!=='maxDepth'&&k!=='maxIntervals')))fail('$characterMotion.continuous','Use {maxDepth?,maxIntervals?}.');
 const continuousInt=(v:unknown,min:number,max:number,key:string)=>Number.isInteger(v)?range(v,min,max,'$characterMotion.continuous.'+key):fail('$characterMotion.continuous.'+key,'Use a whole number.');
 const maxDepth=cfg===undefined?0:continuousInt(cfg.maxDepth??18,0,32,'maxDepth');
 const maxIntervals=cfg===undefined?0:continuousInt(cfg.maxIntervals??24000,1,100000,'maxIntervals');
 const rate=range(settings.rate??60,4,120,'$characterMotion.rate'),steps=cfg===undefined?Math.ceil(clip.duration*rate):0;
 if(steps>3600)fail('$characterMotion.rate','Use at most 3,601 uniform samples.');
 const ids=new Map(s.nodes.map((node,i)=>[node.name,i]));
 const node=(name:unknown,path:string)=>typeof name==='string'&&ids.has(name)?ids.get(name)!:fail(path,'Use an existing source node or rig/joint ID.');
 const window=(w:Window|undefined,path:string,required=false):Window=>{
  if(w===undefined&&!required)return [0,clip.duration];
  if(!Array.isArray(w)||w.length!==2)return fail(path,'Provide [start,end] in seconds.');
  const authored=(v:unknown)=>typeof v==='number'&&v>clip.duration&&Math.fround(v)===clip.duration?clip.duration:v;
  const start=range(authored(w[0]),0,clip.duration,path+'.0');
  return [start,range(authored(w[1]),start,clip.duration,path+'.1')];
 };
 const marker=(m:Marker,path:string)=>{
  if(!m||typeof m!=='object'||Array.isArray(m))fail(path,'Provide {node,offset?}.');
  const i=node(m.node,path+'.node'),v=m.offset===undefined?origin:m.offset;
  if(!Array.isArray(v)||v.length!==3||!v.every(x=>typeof x==='number'&&Number.isFinite(x)))fail(path+'.offset','Provide a finite [x,y,z].');
  return { index:i,offset:v,at:(world:Instance['world'][])=>world[i](v) };
 };
 const checks:Check[]=[],rules:Parameters<typeof continuousReview>[2][number][]=[];
 const add=(metric:string,target:string,w:Window,minimum:number,maximum:number,path:string,measure:Check['measure'])=>{
  checks.push({metric,target,window:w,minimum,maximum,path,measure,low:Infinity,high:-Infinity,lowAt:w[0],highAt:w[0]});
 };
 list(settings.plants,'$characterMotion.plants').forEach((c,i)=>{
  const p='$characterMotion.plants.'+i,m=marker(c,p),w=window(c.window,p+'.window',true);let ref:V3|undefined;
  add('plant-drift-m',c.node,w,0,range(c.maxMeters,0,100,p+'.maxMeters'),p,world=>{
   const v=m.at(world);ref??=v;return distance(v,ref);
  });
  rules.push({a:m,window:w,maximum:c.maxMeters});
 });
 list(settings.grips,'$characterMotion.grips').forEach((c,i)=>{
  const p='$characterMotion.grips.'+i,hand=marker(c.hand,p+'.hand'),prop=marker(c.prop,p+'.prop');
  const w=window(c.window,p+'.window'),max=range(c.maxMeters,0,100,p+'.maxMeters');
  add('grip-gap-m',c.hand.node+' → '+c.prop.node,w,0,max,p,world=>distance(hand.at(world),prop.at(world)));
  rules.push({a:hand,b:prop,window:w,maximum:max});
 });
 if(cfg!==undefined&&settings.bends!==undefined&&list(settings.bends,'$characterMotion.bends').length)fail('$characterMotion.bends','Continuous mode certifies only plant/grip marker distances. Audit joint angles separately.');
 list(settings.bends,'$characterMotion.bends').forEach((c,i)=>{
  const p='$characterMotion.bends.'+i,r=node(c.root,p+'.root'),h=node(c.hinge,p+'.hinge'),u=node(c.tip,p+'.tip');
  if(new Set([r,h,u]).size!==3)fail(p,'Use three distinct nodes.');
  const min=range(c.minDegrees,0,180,p+'.minDegrees'),max=range(c.maxDegrees,min,180,p+'.maxDegrees');
  add('joint-angle-deg',c.hinge,window(c.window,p+'.window'),min,max,p,world=>{
   const hinge=world[h](origin),a=minus(world[r](origin),hinge),b=minus(world[u](origin),hinge),len=Math.hypot(...a)*Math.hypot(...b);
   if(len<1e-16)fail(p,'Joint angle is undefined because two markers overlap.');
   return Math.acos(Math.max(-1,Math.min(1,dot(a,b)/len)))*180/Math.PI;
  });
 });
 if(!checks.length)fail('$characterMotion','Provide at least one plant, grip, or bend check.');
 if(cfg!==undefined){
  const result=continuousReview(s,clip,rules,maxDepth,maxIntervals);
  const rows=checks.map(({metric,target,window,minimum,maximum,path},i)=>({metric,target,window,minimum,maximum,path,...result.rows[i]}));
  return {mode:'continuous-marker-distance',clip:clip.name,duration:clip.duration,samples:result.evaluations,ok:rows.every(c=>c.ok),checks:rows};
 }
 const times=new Set(Array.from({length:steps+1},(_,i)=>steps?i*clip.duration/steps:0));
 for(const c of checks)for(const t of c.window)times.add(t);
 for(const c of clip.channels)for(const raw of c.times){
  const t=Math.min(raw,clip.duration);times.add(t);
  if(c.interpolation==='STEP'&&t>0){
   const before=t-Math.max(1e-12,t*1e-12);
   if(before>=0)times.add(before);
  }
  if(times.size>12000)fail('$characterMotion.rate','Too many unique sample times (12,000 maximum). Split the clip or reduce the sample rate.');
 }
 for(const t of [...times].sort((a,b)=>a-b)){
  const active=checks.filter(c=>t>=c.window[0]&&t<=c.window[1]);if(!active.length)continue;
  const nodes=s.nodes.map(n=>({...n}));
  for(const c of clip.channels){
   const val=sample(c,t),n=nodes[c.node];
   if(c.path==='rotation')n.rotation=val as Q;else if(c.path==='translation')n.translation=val as V3;else n.scale=val as V3;
  }
  const world:Instance['world'][]=[];
  const walk=(i:number,parent:Instance['world'])=>{const f=link(nodes[i],parent);world[i]=f;for(const j of nodes[i].children)walk(j,f);};
  for(const i of s.roots)walk(i,v=>v);
  for(const c of active){
   const v=c.measure(world);
   if(!Number.isFinite(v))fail(c.path,`Invalid world-space measurement at ${t}s.`);
   if(v<c.low){c.low=v;c.lowAt=t;}if(v>c.high){c.high=v;c.highAt=t;}
  }
 }
 const rows=checks.map(({metric,target,window,minimum,maximum,low,high,lowAt,highAt,path})=>({metric,target,window,minimum,maximum,low,high,lowAt,highAt,path,ok:low>=minimum-1e-8&&high<=maximum+1e-8}));
 return {clip:clip.name,duration:clip.duration,samples:times.size,ok:rows.every(c=>c.ok),checks:rows};
}
