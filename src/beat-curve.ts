import {slerp} from './animation.js';
import {times} from './geometry.js';
import {qConjugate,qMultiply,qUnit} from './quaternion.js';
import type {Q,V3} from './types.js';

const vec=(a:V3,b:V3,f:(a:number,b:number)=>number):V3=>[f(a[0],b[0]),f(a[1],b[1]),f(a[2],b[2])];
/** Shape-preserving knot velocity for nonuniform spacing. Zero at a reversal or a flat segment. */
function slope(a:number,b:number,h0:number,h1:number){
 if(Math.abs(a)<1e-12||Math.abs(b)<1e-12||Math.sign(a)!==Math.sign(b))return 0;
 const w0=2*h1+h0,w1=h1+2*h0;
 return (w0+w1)/(w0/a+w1/b);
}
export function translationTangent(p:V3,c:V3,n:V3,h0:number,h1:number):V3{
 return vec(vec(c,p,(x,y)=>(x-y)/h0),vec(n,c,(x,y)=>(x-y)/h1),(x,y)=>slope(x,y,h0,h1));
}
function qLog(q:Q):V3{
 const sign=q[3]<0?-1:1,s=Math.hypot(q[0],q[1],q[2]),k=sign*(s>1e-12?Math.atan2(s,Math.abs(q[3]))/s:1);
 return [q[0]*k,q[1]*k,q[2]*k];
}
function qExp(v:V3):Q{
 const a=Math.hypot(...v),s=a>1e-12?Math.sin(a)/a:1;return qUnit([v[0]*s,v[1]*s,v[2]*s,Math.cos(a)]);
}
/** Angular half-velocity in the knot's local frame, for quaternion exponential control points. */
export function rotationTangent(p:Q,c:Q,n:Q,h0:number,h1:number):V3{
 const inv=qConjugate(c);
 const back=times(qLog(qMultiply(inv,p)),-1/h0),forward=times(qLog(qMultiply(inv,n)),1/h1);
 return vec(back,forward,(a,b)=>slope(a,b,h0,h1));
}
export function translationCurve(a:V3,b:V3,va:V3,vb:V3,h:number,u:number):V3{
 if(u<=0)return a;if(u>=1)return b;
 const u2=u*u,u3=u2*u;
 const f=(i:number)=>(2*u3-3*u2+1)*a[i]+(-2*u3+3*u2)*b[i]+(u3-2*u2+u)*h*va[i]+(u3-u2)*h*vb[i];
 return [f(0),f(1),f(2)];
}
export function rotationCurve(a:Q,b:Q,va:V3,vb:V3,h:number,u:number):Q{
 if(u<=0)return a;if(u>=1)return b;
 const a1=qUnit(qMultiply(a,qExp(times(va,h/3)))),b1=qUnit(qMultiply(b,qExp(times(vb,-h/3))));
 const p=slerp(a,a1,u),q=slerp(a1,b1,u),r=slerp(b1,b,u);
 return slerp(slerp(p,q,u),slerp(q,r,u),u);
}
