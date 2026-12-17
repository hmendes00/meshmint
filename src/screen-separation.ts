import {cross,dot,minus,unit} from './geometry.js';
import type {V3} from './types.js';

type P2=readonly [number,number];
export type PoseScreenCamera={direction:V3;up?:V3;heightPx:number;orthoHeight:number};
export type PoseScreenFrame={time:number;points:Readonly<Record<string,readonly V3[]>>};
export type PoseScreenPair={id:string;a:string;b:string;window?:readonly [number,number];minGapPx?:number;maxOverlap?:number};
const epsilon=1e-9;
const turn=(a:P2,b:P2,p:P2)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
const f3=(x:V3):boolean=>Array.isArray(x)&&x.length===3&&x.every(Number.isFinite);
const err=(m:string):never=>{throw new RangeError(m);};
function hull(points:P2[]){
 const sorted=points.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 const chain=(side:P2[])=>{
  const p:P2[]=[];
  for(const x of side){
   if(p.length&&x[0]===p[p.length-1][0]&&x[1]===p[p.length-1][1])continue;
   while(p.length>1&&turn(p[p.length-2],p[p.length-1],x)<=epsilon)p.pop();
   p.push(x);
  }
  return p.slice(0,-1);
 };
 return [...chain(sorted),...chain(sorted.reverse())];
}
function area(p:readonly P2[]){
 let a=0;
 for(let i=1;i+1<p.length;i++)a+=turn(p[0],p[i],p[i+1]);
 return Math.abs(a)*.5;
}
function overlap(a:readonly P2[],b:readonly P2[]){
 let input=a;
 for(let j=0;j<b.length&&input.length;j++){
  const tmp:P2[]=[],u=b[j],v=b[(j+1)%b.length];
  let p=input[input.length-1],d=turn(u,v,p);
  for(const q of input){
   const e=turn(u,v,q);
   if((d>=0)!==(e>=0)){
    const t=d/(d-e);
    tmp.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);
   }
   if(e>=0)tmp.push(q);
   p=q;d=e;
  }
  input=tmp;
 }
 return area(input);
}
function distance(p:P2,a:P2,b:P2){
 const x=b[0]-a[0],y=b[1]-a[1];
 const t=Math.min(1,Math.max(0,((p[0]-a[0])*x+(p[1]-a[1])*y)/(x*x+y*y)));
 return Math.hypot(p[0]-a[0]-t*x,p[1]-a[1]-t*y);
}
function outsideDistance(a:readonly P2[],b:readonly P2[]){
 let d=Infinity;
 for(const [from,to] of [[a,b],[b,a]]){
  for(const p of from)for(let j=0;j<to.length;j++)d=Math.min(d,distance(p,to[j],to[(j+1)%to.length]));
 }
 return d;
}

/**
 * Audit sampled mesh-point silhouettes under an orthographic gameplay camera.
 * A hull over-estimates occupancy (e.g. it fills holes); an overlap is not
 * proof of raster occlusion. A positive gap is a conservative clearance.
 * Pass actual world-space vertex samples to include export and skinning.
 */
export function reviewScreenSeparation(frames:Iterable<PoseScreenFrame>,camera:PoseScreenCamera,pairs:readonly PoseScreenPair[]){
 if(!pairs.length)err('Provide at least one frame and pair.');
 const d=camera.direction,v=camera.up??[0,1,0];
 if(!f3(d)||!f3(v)||!Math.hypot(...d)||!Math.hypot(...v))err('Camera direction and up must be finite and nonzero.');
 const c=cross(unit(v),unit(d));
 if(Math.hypot(...c)<epsilon)err('Camera direction is parallel to up.');
 if(!Number.isFinite(camera.heightPx)||!Number.isFinite(camera.orthoHeight)||camera.heightPx<=0||camera.orthoHeight<=0)err('Use a positive finite orthographic height and viewport height.');
 const right=unit(c),up=cross(unit(d),right),scale=camera.heightPx/camera.orthoHeight;
 if(!Number.isFinite(scale))err('The pixel scale must be finite.');
 const ids=new Set<string>();
 const checks=pairs.map(pair=>{
  if(!pair.id||ids.has(pair.id)||pair.a===pair.b)err('Pair IDs must be unique and compare two different parts.');
  ids.add(pair.id);
  const {window,minGapPx=0,maxOverlap=0}=pair;
  if(window&&(!Number.isFinite(window[0])||!Number.isFinite(window[1])||window[1]<window[0]))err('Invalid time window for '+pair.id+'.');
  if(!Number.isFinite(minGapPx)||minGapPx<0||!Number.isFinite(maxOverlap)||maxOverlap<0||maxOverlap>1)err('Invalid tolerance for '+pair.id+'.');
  return {...pair,minGapPx,maxOverlap,samples:0,minGap:{px:Infinity,time:0},worstOverlap:{fraction:0,time:0}};
 });
 let previous=-Infinity;
 for(const {time,points} of frames){
  if(!Number.isFinite(time)||time<=previous)err('Frames must have finite, strictly increasing times.');
  previous=time;
  const known=new Map<string,{polygon:P2[];areaPx:number}>();
  const get=(id:string)=>{
   const seen=known.get(id); if(seen)return seen;
   const p=points[id];
   if(!Object.hasOwn(points,id)||!Array.isArray(p)||!p.every(f3))err('Missing or invalid mesh points for '+id+'.');
   const polygon=hull(p.map(x=>[dot(x,right)*scale,dot(x,up)*scale] as P2));
   const areaPx=area(polygon);
   if(!Number.isFinite(areaPx)||areaPx<=epsilon)err('Projected mesh points are degenerate for '+id+'.');
   const result={polygon,areaPx};
   known.set(id,result);return result;
  };
  for(const check of checks){
   if(check.window&&(time<check.window[0]-epsilon||time>check.window[1]+epsilon))continue;
   const a=get(check.a),b=get(check.b);
   const intersection=overlap(a.polygon,b.polygon);
   const fraction=Math.min(1,intersection/Math.min(a.areaPx,b.areaPx));
   const px=intersection>0?0:outsideDistance(a.polygon,b.polygon);
   if(px<check.minGap.px)check.minGap={px,time};
   if(!check.samples||fraction>check.worstOverlap.fraction)check.worstOverlap={fraction,time};
   check.samples++;
  }
 }
 if(previous===-Infinity)err('Provide at least one frame and pair.');
 const rows=checks.map(({id,a,b,minGapPx,maxOverlap,samples,minGap,worstOverlap})=>{
  if(!samples)err('No frames in the time window for '+id+'.');
  return {id,a,b,samples,minGapPx,maxOverlap,minGap,worstOverlap,ok:minGap.px+epsilon>=minGapPx&&worstOverlap.fraction<=maxOverlap+epsilon};
 });
 return {ok:rows.every(row=>row.ok),checks:rows};
}
