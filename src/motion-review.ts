import {sample} from './animation.js';
import {compileAsync} from './compile-async.js';
import {RecipeError,type Instance} from './compile.js';
import {cross,dot,minus,unit,zero} from './geometry.js';
import {link} from './skin.js';
import type {Q,Recipe,V3} from './types.js';

type Drift={node:string;maxMeters:number};
type Grip={hand:string;prop:string;maxMeters:number};
type Upright={node:string;maxDegrees:number};
type Marker={node:string;offset?:V3;radius:number};
type Readability={camera:V3;target:V3;face:Marker;prop:Marker;maxOverlap?:number;
 facing?:{forward:V3;maxDegrees:number;window?:readonly [number,number]}};
export type MotionReview={clip:string;rate?:number;fixed?:readonly Drift[];grips?:readonly Grip[];upright?:readonly Upright[];readability?:Readability};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'MOTION_REVIEW',path,message,severity:'error'}]);};
const vector=(v:unknown,p:string):V3=>Array.isArray(v)&&v.length===3&&v.every(x=>typeof x==='number'&&Number.isFinite(x))?v as unknown as V3:fail(p,'Provide a finite [x,y,z].');
const bounded=(v:unknown,min:number,max:number,p:string)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:fail(p,'Use a value from '+min+' to '+max+'.');
type Peak={value:number;time:number};
const peak=(s:Peak,value:number,time:number)=>{if(value>s.value){s.value=value;s.time=time;}};
const blank=():Peak=>({value:0,time:0});
const dist=(p:V3,q:V3)=>Math.hypot(...minus(p,q));
const xyz:V3[]=[[1,0,0],[0,1,0],[0,0,1]];
function inLocal(f:Instance['world'],v:V3){
 const o=f(zero),[a,b,c]=xyz.map(v=>minus(f(v),o)),p=minus(v,o),x=cross(b,c),det=dot(a,x);
 if(Math.abs(det)<1e-14)fail('$review.grips','A hand transform is singular.');
 return [dot(p,x)/det,dot(p,cross(c,a))/det,dot(p,cross(a,b))/det] as V3;
}
const configs=<T>(list:readonly T[]|undefined,p:string):readonly T[]=>list===undefined?[]:
 Array.isArray(list)&&list.length<=32&&list.every(v=>!!v&&typeof v==='object'&&!Array.isArray(v))?list:fail(p,'Use an array of at most 32 check objects.');
/** Sample exported transform channels without deforming meshes. Screen checks are marker proxies, not raster occlusion. */
export async function reviewMotion(recipe:Recipe,settings:MotionReview){
 if(!settings||typeof settings!=='object'||Array.isArray(settings))fail('$review','Provide motion review settings.');
 const s=await compileAsync(recipe),clip=s.clips.find(a=>a.name===settings.clip)??fail('$review.clip','Unknown clip. Use: '+s.clips.map(a=>a.name).join(', ')+'.');
 const rate=bounded(settings.rate??60,4,120,'$review.rate');
 const samples=Math.ceil(clip.duration*rate)+1;
 if(samples>3601)fail('$review.rate','Use at most 3,601 samples.');
 const lookup=new Map(s.nodes.map((n,i)=>[n.name,i]));
 const idx=(n:unknown,p:string)=>typeof n==='string'&&lookup.has(n)?lookup.get(n)!:fail(p,'Use an existing source node or rig/joint ID.');
 const fixed=configs(settings.fixed,'$review.fixed').map((c,i)=>({node:c.node,i:idx(c.node,'$review.fixed.'+i+'.node'),
  limit:bounded(c.maxMeters,0,100,'$review.fixed.'+i+'.maxMeters'),p:blank(),ref:zero}));
 const grips=configs(settings.grips,'$review.grips').map((c,i)=>({hand:c.hand,prop:c.prop,h:idx(c.hand,'$review.grips.'+i+'.hand'),i:idx(c.prop,'$review.grips.'+i+'.prop'),
  limit:bounded(c.maxMeters,0,100,'$review.grips.'+i+'.maxMeters'),p:blank(),ref:zero}));
 const upright=configs(settings.upright,'$review.upright').map((c,i)=>({node:c.node,i:idx(c.node,'$review.upright.'+i+'.node'),
  limit:bounded(c.maxDegrees,0,180,'$review.upright.'+i+'.maxDegrees'),p:blank()}));
 const r=settings.readability;
 if(r!==undefined&&(!r||typeof r!=='object'||!r.face||!r.prop))
  fail('$review.readability','Provide {camera,target,face,prop,maxOverlap?}.');
 const marker=(m:Marker,p:string)=>({i:idx(m.node,p+'.node'),p:m.offset===undefined?zero:vector(m.offset,p+'.offset'),r:bounded(m.radius,.0001,100,p+'.radius')});
 const read=r?{face:marker(r.face,'$review.readability.face'),prop:marker(r.prop,'$review.readability.prop'),p:blank(),
  camera:vector(r.camera,'$review.readability.camera'),target:vector(r.target,'$review.readability.target'),
  limit:bounded(r.maxOverlap??0,0,1,'$review.readability.maxOverlap')}:undefined;
 let facing:{axis:V3;max:number;start:number;end:number;p:Peak}|undefined;
 if(r?.facing!==undefined){
  const f=r.facing,p='$review.readability.facing';
  if(!f||typeof f!=='object'||(f.window!==undefined&&(!Array.isArray(f.window)||f.window.length!==2)))fail(p,'Use {forward,maxDegrees,window?:[start,end]}.');
  const axis=vector(f.forward,p+'.forward');
  if(Math.hypot(...axis)<1e-9)fail(p+'.forward','Use a nonzero local face normal.');
  const start=bounded(f.window===undefined?0:f.window[0],0,clip.duration,p+'.window.0'),end=bounded(f.window===undefined?clip.duration:f.window[1],start,clip.duration,p+'.window.1');
  if(Math.ceil(start*(samples-1)/clip.duration)>Math.floor(end*(samples-1)/clip.duration))fail(p+'.window','Pick a window that contains at least one sample, or raise the review rate.');
  facing={axis:unit(axis),max:bounded(f.maxDegrees,0,180,p+'.maxDegrees'),start,end,p:blank()};
 }
 const direction=read?minus(read.target,read.camera):zero;
 const upAxis:V3=[0,1,0];
 if(read&&(Math.hypot(...direction)<1e-9||Math.hypot(...cross(direction,upAxis))/Math.hypot(...direction)<1e-6))fail('$review.readability.camera','Use a nonvertical camera pointed at a different target.');
 const forward=read?unit(direction):zero,side=read?unit(cross(forward,upAxis)):zero,up=cross(side,forward);
 for(let frame=0;frame<samples;frame++){
  const t=frame*clip.duration/(samples-1),nodes=s.nodes.map(x=>({...x}));
  for(const c of clip.channels){
   const v=sample(c,t),n=nodes[c.node];
   if(c.path==='rotation')n.rotation=v as Q;
   else if(c.path==='translation')n.translation=v as V3;
   else n.scale=v as V3;
  }
  const world:Instance['world'][]=[];
  const walk=(i:number,parent:Instance['world'])=>{
   const f=link(nodes[i],parent);world[i]=f;nodes[i].children.forEach(c=>walk(c,f));
  };
  s.roots.forEach(i=>walk(i,v=>v));
  for(const x of fixed){const v=world[x.i](zero);if(!frame)x.ref=v;peak(x.p,dist(v,x.ref),t);}
  for(const x of grips){const v=inLocal(world[x.h],world[x.i](zero));if(!frame)x.ref=v;peak(x.p,dist(v,x.ref),t);}
  for(const x of upright){
   const f=world[x.i],v=unit(minus(f([0,1,0]),f(zero)));
   peak(x.p,Math.acos(Math.min(1,Math.max(-1,v[1])))*180/Math.PI,t);
  }
  if(read){
   const project=(m:typeof read.face)=>{
    const p=minus(world[m.i](m.p),read.camera),d=dot(p,forward);
    if(d<=0)fail('$review.readability.camera','A marker went behind the camera.');
    return {x:dot(p,side)/d,y:dot(p,up)/d,d,r:m.r/d,meters:m.r};
   };
   const a=project(read.face),b=project(read.prop);
   if(facing&&t>=facing.start&&t<=facing.end){
    const f=world[read.face.i],o=f(zero),v=unit(minus(f(facing.axis),o)),gaze=unit(minus(read.camera,f(read.face.p)));
    const d=Math.max(-1,Math.min(1,dot(v,gaze)));
    peak(facing.p,Math.acos(d)*180/Math.PI,t);
   }
   if(b.d-b.meters<a.d+a.meters){
    const overlap=Math.max(0,1-Math.hypot(a.x-b.x,a.y-b.y)/(a.r+b.r));
    peak(read.p,overlap,t);
   }
  }
 }
 const row=(metric:string,target:string,limit:number,p:Peak)=>({metric,target,limit,peak:p.value,time:p.time,ok:p.value<=limit+1e-8});
 const checks=[...fixed.map(c=>row('foot-drift-m',c.node,c.limit,c.p)),...grips.map(c=>row('grip-slip-m',c.hand+' → '+c.prop,c.limit,c.p)),
  ...upright.map(c=>row('world-up-deg',c.node,c.limit,c.p)),...(read?[row('screen-overlap-proxy',r!.face.node+' / '+r!.prop.node,read.limit,read.p)]:[]),
  ...(facing?[row('face-away-deg',r!.face.node,facing.max,facing.p)]:[])];
 if(!checks.length)fail('$review','Provide a fixed, grip, upright, or readability check.');
 return {clip:clip.name,duration:clip.duration,samples,ok:checks.every(c=>c.ok),checks};
}
