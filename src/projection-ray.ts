import {bounds,cross,dot,minus,plus,times,unit} from './geometry.js';
import type {Bounds,V3} from './types.js';

export type RayFace={a:V3;b:V3;c:V3;na:V3;nb:V3;nc:V3};
type Face=RayFace&{u:V3;v:V3;normal:V3};
type Tree={box:Bounds;left?:Tree;right?:Tree;faces?:Face[]};
export type ProjectionHit={distance:number;normal:V3};

export function rayTree(input:RayFace[]):Tree{
 const faces=input.map(f=>{const u=minus(f.b,f.a),v=minus(f.c,f.a);return {...f,u,v,normal:unit(cross(u,v))};});
 const build=(f:Face[]):Tree=>{
  const box=bounds(f.flatMap(q=>[q.a,q.b,q.c]));
  if(f.length<=8)return {box,faces:f};
  const k=box.size.indexOf(Math.max(...box.size));
  f.sort((a,b)=>a.a[k]+a.b[k]+a.c[k]-b.a[k]-b.b[k]-b.c[k]);
  const mid=f.length>>1;return {box,left:build(f.slice(0,mid)),right:build(f.slice(mid))};
 };
 return build(faces);
}
function boxEnter(box:Bounds,p:V3,d:V3,far:number){
 let near=0;
 for(let k=0;k<3;k++){
  const min=box.min[k]-1e-8,max=box.max[k]+1e-8;
  if(Math.abs(d[k])<1e-12){if(p[k]<min||p[k]>max)return Infinity;continue;}
  const a=(min-p[k])/d[k],b=(max-p[k])/d[k];
  near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));
  if(near>far)return Infinity;
 }
 return near;
}
function hit(p:V3,d:V3,f:Face,limit:number,n:V3,cos:number):ProjectionHit|undefined{
 // Filter opposite surfaces using the source geometric normal before interpolation.
 if(dot(f.normal,n)<cos)return;
 const q=cross(d,f.v),det=dot(f.u,q);
 if(Math.abs(det)<1e-14)return;
 const s=minus(p,f.a),u=dot(s,q)/det;
 if(u < -1e-7||u>1+1e-7)return;
 const r=cross(s,f.u),v=dot(d,r)/det;
 if(v < -1e-7||u+v>1+1e-7)return;
 const dist=dot(f.v,r)/det;
 if(dist < -1e-8||dist>limit+1e-8)return;
 const normal=unit(plus(plus(times(f.na,1-u-v),times(f.nb,u)),times(f.nc,v)));
 if(!Number.isFinite(normal[0])||dot(normal,n)<=1e-5)return;
 return {distance:Math.max(0,dist),normal};
}
export function projectRay(tree:Tree,p:V3,n:V3,limit:number,cos:number):ProjectionHit|undefined{
 function trace(dir:V3,top:number){
  let best:ProjectionHit|undefined;
  const walk=(t:Tree,enter:number)=>{
   if(!Number.isFinite(enter)||enter>(best?.distance??top)+1e-8)return;
   if(t.faces){
    for(const f of t.faces){const h=hit(p,dir,f,best?.distance??top,n,cos);if(h&&(!best||h.distance<best.distance))best=h;}
    return;
   }
   const a=t.left!,b=t.right!,max=best?.distance??top,x=boxEnter(a.box,p,dir,max),y=boxEnter(b.box,p,dir,max);
   if(x<=y){walk(a,x);walk(b,y);}else{walk(b,y);walk(a,x);}
  };
  walk(tree,boxEnter(tree.box,p,dir,top));return best;
 }
 const front=trace(n,limit),back=trace(times(n,-1),front?.distance??limit);
 return back&&(!front||back.distance<front.distance-1e-8)?{...back,distance:-back.distance}:front;
}
