import {cross,dot,rotate,times,unit} from './geometry.js';
import type {Q,V3} from './types.js';
export const qIdentity:Q=[0,0,0,1];
export const qConjugate=(q:Q):Q=>[-q[0],-q[1],-q[2],q[3]];
export function qUnit(q:Q):Q{
 const d=Math.hypot(...q);return [q[0]/d,q[1]/d,q[2]/d,q[3]/d];
}
export function qMultiply(a:Q,b:Q):Q{
 return [
 a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
 a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
 a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
 a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2],
 ];
}
export function align(rotation:Q,restAxis:V3,desired:V3):Q{
 const a=unit(rotate(restAxis,rotation)),b=unit(desired),c=dot(a,b),x=cross(a,b);
 if(c>1-1e-12)return rotation;
 if(c < -1+1e-10){
  const d=unit(cross(a,Math.abs(a[0])<.8?[1,0,0]:[0,1,0]));return qUnit(qMultiply([d[0],d[1],d[2],0],rotation));
 }
 return qUnit(qMultiply(qUnit([x[0],x[1],x[2],1+c]),rotation));
}
export function qDistance(a:Q,b:Q){
 const p=qUnit(a),q=qUnit(b),sign=p.reduce((s,x,i)=>s+x*q[i],0)<0?-1:1;
 return 4*Math.asin(Math.min(1,Math.hypot(...p.map((x,i)=>x-sign*q[i]))/2));
}
