import {bounds,minus,plus,times,dot,cross,type Triangle} from './geometry.js';
import type {Bounds,V3} from './types.js';

const norm2=(v:V3)=>dot(v,v);
function segment(p:V3,a:V3,b:V3){
 const ab=minus(b,a),ap=minus(p,a),n=norm2(ab);
 return norm2(minus(ap,times(ab,n?Math.min(1,Math.max(0,dot(ab,ap)/n)):0)));
}
function triangle(p:V3,[a,b,c]:Triangle){
 const u=minus(b,a),v=minus(c,a),q=minus(p,a),n=cross(u,v),nn=norm2(n);
 if(nn>1e-30){
  const s=dot(cross(q,v),n)/nn,t=dot(cross(u,q),n)/nn;
  if(s>=0&&t>=0&&s+t<=1)return dot(n,q)**2/nn;
 }
 return Math.min(segment(p,a,b),segment(p,b,c),segment(p,c,a));
}
type Tree={box:Bounds;left?:Tree;right?:Tree;faces?:Triangle[]};
function tree(faces:Triangle[]):Tree{
 const box=bounds(faces.flat());
 if(faces.length<=8)return {box,faces};
 const i=box.size.indexOf(Math.max(...box.size));
 const ordered=[...faces].sort((a,b)=>a[0][i]+a[1][i]+a[2][i]-(b[0][i]+b[1][i]+b[2][i]));
 const mid=ordered.length>>1;
 return {box,left:tree(ordered.slice(0,mid)),right:tree(ordered.slice(mid))};
}
function boxDist(q:V3,b:Bounds){
 let d=0;for(let i=0;i<3;i++)d+=Math.max(0,b.min[i]-q[i],q[i]-b.max[i])**2;
 return d;
}
function nearest(p:V3,t:Tree,upper=Infinity):number{
 if(boxDist(p,t.box)>=upper)return upper;
 if(t.faces){for(const f of t.faces)upper=Math.min(upper,triangle(p,f));return upper;}
 const a=t.left!,b=t.right!,flip=boxDist(p,a.box)>boxDist(p,b.box);
 return nearest(p,flip?a:b,nearest(p,flip?b:a,upper));
}
const midpoint=(a:V3,b:V3)=>times(plus(a,b),.5);
/** Sample vertices, edge midpoints and centroids in each direction. Not a continuous Hausdorff bound. */
export function sampleSurfaceDistance(a:Triangle[],b:Triangle[]){
 let maximum=0,samples=0;
 const pass=(source:Triangle[],target:Tree)=>{
  const visited=new Set<string>();
  for(const [v,w,z] of source){
   for(const p of [v,w,z,midpoint(v,w),midpoint(w,z),midpoint(z,v),times(plus(plus(v,w),z),1/3)]){
    const key=p.join(',');if(visited.has(key))continue;visited.add(key);samples++;
    maximum=Math.max(maximum,nearest(p,target));
   }
  }
 };
 pass(a,tree(b));pass(b,tree(a));return {sampledMaxError:Math.sqrt(maximum),samples};
}
