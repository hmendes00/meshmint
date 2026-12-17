import {bounds,minus,plus,times,dot,cross,type Triangle} from './geometry.js';
import type {Bounds,V3} from './types.js';

type Face={xyz:Triangle;index:number};
type Node={box:Bounds;faces?:Face[];left?:Node;right?:Node};
type Sample={index:number;distance2:number;blend:V3};

function closest(v:V3,t:Triangle):{distance2:number;blend:V3}{
 const [a,b,c]=t,u=minus(b,a),w=minus(c,a),p=minus(v,a),n=cross(u,w),d=dot(n,n);
 if(d>1e-24){
  const x=dot(cross(p,w),n)/d,y=dot(cross(u,p),n)/d;
  if(x>=0&&y>=0&&x+y<=1)return {distance2:dot(p,n)**2/d,blend:[1-x-y,x,y]};
 }
 let result:{distance2:number;blend:V3}|undefined;
 for(let i=0;i<3;i++){
  const j=(i+1)%3,edge=minus(t[j],t[i]),q=minus(v,t[i]),len=dot(edge,edge);
  const at=len>0?Math.max(0,Math.min(1,dot(edge,q)/len)):0, delta=minus(v,plus(t[i],times(edge,at))),distance2=dot(delta,delta);
  if(!result||distance2<result.distance2){
   const blend:[number,number,number]=[0,0,0];blend[i]=1-at;blend[j]=at;
   result={distance2,blend};
  }
 }
 return result!;
}
export function makeNearest(faces:Face[]){
 const build=(f:Face[]):Node=>{
  const box=bounds(f.flatMap(t=>t.xyz));
  if(f.length<=8)return {box,faces:f};
  const axis=box.size.indexOf(Math.max(...box.size));
  f.sort((a,b)=>a.xyz[0][axis]+a.xyz[1][axis]+a.xyz[2][axis]-(b.xyz[0][axis]+b.xyz[1][axis]+b.xyz[2][axis])||a.index-b.index);
  const at=f.length>>1;
  return {box,left:build(f.slice(0,at)),right:build(f.slice(at))};
 };
 const tree=build(faces);
 const boxDistance=(p:V3,b:Bounds)=>p.reduce((s,x,i)=>s+Math.max(0,b.min[i]-x,x-b.max[i])**2,0);
 return (p:V3):Sample=>{
  let result:Sample|undefined;
  const scan=(n:Node,d:number)=>{
   if(result&&d>result.distance2+1e-14)return;
   if(n.faces){
    for(const f of n.faces){
     const c=closest(p,f.xyz);
     if(!result||c.distance2<result.distance2-1e-14||Math.abs(c.distance2-result.distance2)<=1e-14&&f.index<result.index)
      result={...c,index:f.index};
    }
    return;
   }
   const a=n.left!,b=n.right!,x=boxDistance(p,a.box),y=boxDistance(p,b.box);
   if(x<=y){scan(a,x);scan(b,y);}else{scan(b,y);scan(a,x);}
  };
  scan(tree,0);return result!;
 };
}
