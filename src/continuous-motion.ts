/** Conservative whole-window bounds for distances between compiled node markers. */
import {sample,type Channel,type Clip} from './animation.js';
import type {Compiled} from './compile.js';
import {minus,mul,plus,rotate} from './geometry.js';
import type {Q,V3} from './types.js';
type Marker={index:number;offset:V3};
type Window=readonly [number,number];
type Rule={a:Marker;b?:Marker;window:Window;maximum:number};
type Segment={lo:number;hi:number;depth:number};
const norm=(v:readonly number[])=>Math.hypot(...v);
const vecQ=(q:Q)=>{const n=norm(q);return q.map(v=>v/n) as unknown as Q;};
const rate=(d:number,t:number)=>d===0?0:d/t;
const next=(c:Channel,t:number)=>{
 const times=c.times;
 let lo=0,hi=times.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(times[mid]<=t)lo=mid+1;else hi=mid;}
 return lo;
};
function tuple(c:Channel,i:number,size:number){
 return Array.from(c.values.subarray(i*size,(i+1)*size));
}
function linearBound(c:Channel|undefined,base:V3,t:number,componentMax=false){
 const value=(a:readonly number[])=>componentMax?Math.max(...a.map(Math.abs)):norm(a);
 if(!c)return [value(base),0];
 const j=next(c,t);
 if(c.interpolation==='STEP'||j===0||j===c.times.length)return [value(sample(c,t)),0];
 const a=tuple(c,j-1,3),b=tuple(c,j,3);
 return [Math.max(value(a),value(b)),rate(value(a.map((x,i)=>x-b[i])),c.times[j]-c.times[j-1])];
}
function angularBound(c:Channel|undefined,t:number){
 if(!c||c.interpolation==='STEP')return 0;
 const j=next(c,t);
 if(j===0||j===c.times.length)return 0;
 const a=tuple(c,j-1,4), raw=tuple(c,j,4), dt=c.times[j]-c.times[j-1];
 const qdot=a.reduce((d,x,k)=>d+x*raw[k],0),b=qdot<0?raw.map(v=>-v):raw;
 if(a.every((x,i)=>x===b[i]))return 0;
 // Every positive blend has a norm at least min(endpoint length)*cos(half the
 // angle between the normalized endpoints), times the sum of its weights.
 // Both normalized LERP and SLERP weight sums are >= 1 after the sign flip.
 const dot=Math.min(1,Math.abs(qdot)),an=norm(a),bn=norm(b);
 const min=Math.min(an,bn)*Math.sqrt((1+Math.max(0,Math.min(1,dot/(an*bn))))/2);
 if(dot>.9995)return rate(2*norm(a.map((x,k)=>x-b[k]))/min,dt);
 const angle=Math.acos(dot),u=b.map((x,k)=>(x-a[k]*dot)/Math.sin(angle));
 return rate(2*angle*(an+norm(u))/min,dt);
}
export function continuousReview(s:Compiled,clip:Clip,rules:readonly Rule[],maxDepth:number,maxIntervals:number){
 const parents=new Int32Array(s.nodes.length).fill(-1),tracks=new Map<number,Partial<Record<Channel['path'],Channel>>>();
 s.nodes.forEach((n,i)=>n.children.forEach(j=>parents[j]=i));
 for(const t of clip.channels){
  const by=tracks.get(t.node)??{};
  by[t.path]=t;tracks.set(t.node,by);
 }
 const chain=(m:Marker)=>{
  const nodes=[];
  for(let i=m.index;i>=0;i=parents[i])nodes.push(i);
  return nodes;
 };
 function point(m:Marker,nodes:number[],t:number):V3{
  let p=m.offset;
  for(const i of nodes){
   const n=s.nodes[i],c=tracks.get(i);
   p=plus((c?.translation?sample(c.translation,t):n.translation) as V3,
    rotate(mul(p,(c?.scale?sample(c.scale,t):n.scale) as V3),
    vecQ((c?.rotation?sample(c.rotation,t):n.rotation) as Q)));
  }
  return p;
 }
 function bound(m:Marker,nodes:number[],t:number){
  let r=norm(m.offset),v=0;
  for(const i of nodes){
   const n=s.nodes[i],c=tracks.get(i);
   const [translation,speed]=linearBound(c?.translation,n.translation,t);
   const [scale,delta]=linearBound(c?.scale,n.scale,t,true),omega=angularBound(c?.rotation,t);
   // d(R S p + x) = R S p' + R S' p + R' S p + x'.
   v=scale*v+(delta+omega*scale)*r+speed;
   r=scale*r+translation;
  }
  return {radius:r,speed:v};
 }
 let spent=0;
 const rows=rules.map(rule=>{
  const aNodes=chain(rule.a),bNodes=rule.b?chain(rule.b):[];
  const active=new Set([...aNodes,...bNodes]),[start,end]=rule.window;
  let shared=0;
  while(shared<Math.min(aNodes.length,bNodes.length)&&aNodes.at(-shared-1)===bNodes.at(-shared-1))shared++;
  const aLocal=aNodes.slice(0,aNodes.length-shared),bLocal=bNodes.slice(0,bNodes.length-shared),common=aNodes.slice(aNodes.length-shared);
  const relativeUpper=(mid:number,half:number)=>{
   if(!rule.b||!shared)return Infinity;
   const a=bound(rule.a,aLocal,mid),b=bound(rule.b,bLocal,mid);
   const stretch=common.reduce((v,i)=>v*linearBound(tracks.get(i)?.scale,s.nodes[i].scale,mid,true)[0],1);
   // Common translations cancel. Rotations have operator norm 1. Propagate
   // the separation through the largest possible common-chain stretch.
   const distance=norm(minus(point(rule.a,aLocal,mid),point(rule.b,bLocal,mid)));
   return stretch*(distance+(a.speed+b.speed)*half*(1+1e-12)+1e-10*Math.max(1,a.radius+b.radius));
  };
  const times=new Set([start,end]);
  for(const c of clip.channels)if(active.has(c.node))for(const t of c.times)if(t>start&&t<end)times.add(t);
  const knots=[...times].sort((a,b)=>a-b),ref=rule.b?undefined:point(rule.a,aNodes,start);
  const initial=spent;
  let low=Infinity,lowAt=start,high=-Infinity,highAt=start,certifiedUpper=0;
  let failed=false;
  let unresolved:Window|undefined;
  const measure=(t:number)=>{
   const a=point(rule.a,aNodes,t),b=rule.b?point(rule.b,bNodes,t):ref!;
   const distance=norm(minus(a,b));
   if(!Number.isFinite(distance))return undefined;
   if(distance<low){low=distance;lowAt=t;}
   if(distance>high){high=distance;highAt=t;}
   return {distance,error:1e-10*Math.max(1,norm(a)+norm(b))};
  };
  const uncertain=(w:Window)=>{unresolved??=w;};
  // STEP discontinuities are checked at each key as exact points; each bounded
  // open span uses the value on its own side of the discontinuity.
  for(const t of knots){
   if(spent>=maxIntervals){uncertain([t,end]);break;}
   spent++;
   const m=measure(t);
   if(!m){uncertain([t,t]);continue;}
   if(m.distance-m.error>rule.maximum){failed=true;break;}
   const upper=m.distance+m.error;
   if(upper>rule.maximum)uncertain([t,t]);
   certifiedUpper=Math.max(certifiedUpper,upper);
  }
  if(!failed)for(let i=1;i<knots.length;i++){
   const stack:Segment[]=[{lo:knots[i-1],hi:knots[i],depth:0}];
   while(stack.length){
    const {lo,hi,depth}=stack.pop()!,mid=lo+(hi-lo)/2;
    if(spent>=maxIntervals){uncertain([lo,end]);break;}
    if(!(mid>lo&&mid<hi)){uncertain([lo,hi]);continue;}
    spent++;
    const m=measure(mid),a=bound(rule.a,aNodes,mid),b=rule.b?bound(rule.b,bNodes,mid):{radius:norm(ref!),speed:0};
    if(!m){uncertain([lo,hi]);continue;}
    if(m.distance-m.error>rule.maximum){failed=true;break;}
    const slack=1e-10*Math.max(1,a.radius+b.radius);
    const upper=Math.min(m.distance+(a.speed+b.speed)*(hi-lo)/2*(1+1e-12)+slack,relativeUpper(mid,(hi-lo)/2)+slack);
    if(Number.isFinite(upper)&&upper<=rule.maximum){certifiedUpper=Math.max(certifiedUpper,upper);continue;}
    if(depth>=maxDepth||!Number.isFinite(upper)){uncertain([lo,hi]);continue;}
    stack.push({lo:mid,hi,depth:depth+1},{lo,hi:mid,depth:depth+1});
   }
   if(failed||spent>=maxIntervals){if(!failed&&i+1<knots.length)uncertain([knots[i],end]);break;}
  }
  const status=failed?'failed':unresolved?'inconclusive':'certified';
  return {status,low:Number.isFinite(low)?low:null,high:Number.isFinite(high)?high:null,lowAt,highAt,
   evaluations:spent-initial,upperMeters:status==='certified'?certifiedUpper:null,...(status==='inconclusive'?{unresolved}:{}),ok:status==='certified'};
 });
 return {rows,evaluations:spent};
}
