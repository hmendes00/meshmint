import {outlinePath,outlineVertexLimit} from './outline-path.js';
import {buildEditable} from './editing.js';
import earcut from './vendor/earcut.js';
import {sweepMesh} from './sweep.js';
import {branchMesh} from './branch.js';
import {loftMesh} from './loft.js';
import type {SolidKernel} from './solid.js';
import type {Shape, V2, V3, Q, Bounds} from './types.js';
export type Triangle = readonly [V3,V3,V3];
export const zero:V3=[0,0,0];
export const plus=(a:V3,b:V3):V3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
export const minus=(a:V3,b:V3):V3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const times=(a:V3,k:number):V3=>[a[0]*k,a[1]*k,a[2]*k];
export const dot=(a:V3,b:V3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross=(a:V3,b:V3):V3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const unit=(v:V3):V3=>times(v,1/Math.hypot(...v));
export const mul=(a:V3,b:V3):V3=>[a[0]*b[0],a[1]*b[1],a[2]*b[2]];
export const rotate=(p:V3,q:Q):V3=>{const u:V3=[q[0],q[1],q[2]],v=times(cross(u,p),2);return plus(plus(p,times(v,q[3])),cross(u,v))};
export const quat=(r:V3):Q=>{const [x,y,z]=r.map(v=>v*Math.PI/360),[a,b,c]=[Math.sin(x),Math.sin(y),Math.sin(z)],[d,e,f]=[Math.cos(x),Math.cos(y),Math.cos(z)];return [a*e*f-d*b*c,d*b*f+a*e*c,d*e*c-a*b*f,d*e*f+a*b*c]};
export function bounds(iter:Iterable<V3>):Bounds{
 const mn=[Infinity,Infinity,Infinity],mx=[-Infinity,-Infinity,-Infinity];for(const p of iter)for(let i=0;i<3;i++){mn[i]=Math.min(mn[i],p[i]);mx[i]=Math.max(mx[i],p[i])}
 if(mn[0]===Infinity)return {min:zero,max:zero,size:zero};
 const stable=(a:number[])=>a.map(v=>Object.is(v,-0)?0:v) as unknown as V3;
 return {min:stable(mn),max:stable(mx),size:stable(mx.map((v,i)=>v-mn[i]))};
}
export const outlineTurn=(a:V2,b:V2,c:V2)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const turn=outlineTurn;
export const outlineEpsilon=1e-10;
const E=outlineEpsilon;
function on(a:V2,b:V2,p:V2){return Math.abs(turn(a,b,p))<E&&p[0]>=Math.min(a[0],b[0])-E&&p[0]<=Math.max(a[0],b[0])+E&&p[1]>=Math.min(a[1],b[1])-E&&p[1]<=Math.max(a[1],b[1])+E}
export function outlineEdgesIntersect(a:V2,b:V2,c:V2,d:V2){
 const sign=(x:number)=>Math.abs(x)<E?0:Math.sign(x);
 return (sign(turn(a,b,c))*sign(turn(a,b,d))<0&&sign(turn(c,d,a))*sign(turn(c,d,b))<0)||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b);
}
const intersects=outlineEdgesIntersect;
// A tracing/export tool can put multiple points on one straight edge. Only
// remove the middle vertex if the walk continues forward and the determinant
// is zero within floating-point roundoff, not a geometric simplification tolerance.
type OutlineLoop={points:readonly V2[];source:number[]};
const edgeRef=(source:number[],i:number)=>`edge [${source[i]}→${source[(i+1)%source.length]}]`;
export function cleanExtrudeLoop(input:readonly V2[]):OutlineLoop{
 const source=input.map((_,i)=>i);
 if(input.length<4||input.length>outlineVertexLimit)return {points:input,source};
 const points=[...input];
 for(let i=0;i<points.length&&points.length>3;){
  const a=points[(i+points.length-1)%points.length],b=points[i],c=points[(i+1)%points.length];
  const ax=b[0]-a[0],ay=b[1]-a[1],bx=c[0]-b[0],by=c[1]-b[1];
  const p=ax*by,q=ay*bx;
  if(ax*bx+ay*by>0&&Math.abs(p-q)<=8*Number.EPSILON*(Math.abs(p)+Math.abs(q))){
   points.splice(i,1);source.splice(i,1);i=Math.max(0,i-1);
  }else i++;
 }
 return {points,source};
}
export function polygon(input:readonly V2[],source=input.map((_,i)=>i)){
 let p=[...input];if(p.length<3||p.length>outlineVertexLimit)throw Error(`Provide 3–${outlineVertexLimit} outline points.`);
 for(let i=0;i<p.length;i++){
  const u=p[i],v=p[(i+1)%p.length];
  if(Math.hypot(u[0]-v[0],u[1]-v[1])<E)throw Error(`Remove repeated outline vertices; do not repeat the first point. Check ${edgeRef(source,i)}.`);
 }
 for(let i=0;i<p.length;i++){
  const prior=(i+p.length-1)%p.length,[a,u,v]=[p[prior],p[i],p[(i+1)%p.length]];
  if(Math.abs(turn(a,u,v))<E)throw Error(`Remove collinear consecutive outline points at vertex [${source[i]}], between ${edgeRef(source,prior)} and ${edgeRef(source,i)}.`);
  for(let j=i+2;j<p.length;j++)if(!(i===0&&j===p.length-1)&&intersects(u,v,p[j],p[(j+1)%p.length]))
   throw Error(`Outline edges cross or touch; use a simple polygon. Check ${edgeRef(source,i)} and ${edgeRef(source,j)}.`);
 }
 // Rebase area at one vertex so translated small profiles retain their winding.
 const area=p.reduce((n,a,i)=>n+turn(p[0],a,p[(i+1)%p.length]),0);
 if(Math.abs(area)<E)throw Error('Outline has no usable area.');if(area<0){p.reverse();source=[...source].reverse()}
 const ix=p.map((_,i)=>i),ears:[number,number,number][]=[];
 while(ix.length>3){let found=false; for(let i=0;i<ix.length;i++){
   const a=ix[(i+ix.length-1)%ix.length],b=ix[i],c=ix[(i+1)%ix.length];
   if(turn(p[a],p[b],p[c])<=E||ix.some(j=>j!==a&&j!==b&&j!==c&&turn(p[a],p[b],p[j])>=-E&&turn(p[b],p[c],p[j])>=-E&&turn(p[c],p[a],p[j])>=-E))continue;
   ears.push([a,b,c]);ix.splice(i,1);found=true;break;
 }if(!found)throw Error(`Cannot triangulate this outline. Simplify the remaining vertices [${ix.map(i=>source[i]).join(', ')}].`)}
 ears.push([ix[0],ix[1],ix[2]]);return {p,ears,source};
}
export class GeometryError extends Error{
 constructor(public field:string,message:string,public code?:string){super(message)}
}
type Axis=0|1|2;
const axes=[0,1,2] as const;
const signs=[-1,1] as const;
const bevelFail=(why:string):never=>{throw new GeometryError('bevel',why)};
function bevelBox(size:V3,b:number):Triangle[]{
 const h=times(size,.5), inside=h.map(x=>x-b);
 if(inside.some(x=>x<=1e-6))bevelFail('Use a bevel smaller than half the shortest box dimension.');
 const t:Triangle[]=[];
 const f=(p:V3[],n:V3)=>{
  if(dot(cross(minus(p[1],p[0]),minus(p[2],p[0])),n)<0)p.reverse();
  for(let i=1;i<p.length-1;i++)t.push([p[0],p[i],p[i+1]]);
 };
 const v=(values:Record<number,number>):V3=>[values[0]??0,values[1]??0,values[2]??0];
 for(const a of axes){const [i,j]=axes.filter(k=>k!==a);for(const s of signs)
  f([[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,w])=>v({[a]:s*h[a],[i]:u*inside[i],[j]:w*inside[j]})),v({[a]:s}));
 }
 for(const a of axes){const [i,j]=axes.filter(k=>k!==a);for(const s of signs)for(const q of signs){
  const pt=(end:number,side:Axis)=>v({[a]:end*inside[a],[i]:s*(side===i?h[i]:inside[i]),[j]:q*(side===j?h[j]:inside[j])});
  f([pt(-1,i),pt(1,i),pt(1,j),pt(-1,j)],v({[i]:s,[j]:q}));
 }}
 for(const a of signs)for(const b of signs)for(const c of signs){
  const sign:V3=[a,b,c];
  f(axes.map(i=>v({0:a*(i===0?h[0]:inside[0]),1:b*(i===1?h[1]:inside[1]),2:c*(i===2?h[2]:inside[2])})),sign);
 }return t;
}
export function insetPolygon(p:V2[],b:number):V2[]{
 for(let i=0;i<p.length;i++)if(turn(p[i],p[(i+1)%p.length],p[(i+2)%p.length])<=E)
   bevelFail('Extrusion bevels need a strictly convex outline. Remove bevel for concave profiles.');
 const ns=p.map((a,i):V2=>{const z=p[(i+1)%p.length],dx=z[0]-a[0],dy=z[1]-a[1],d=Math.hypot(dx,dy);return [-dy/d,dx/d]});
 const inset=p.map((a,i):V2=>{
  const n=ns[i],prev=ns[(i+ns.length-1)%ns.length],q=b/(1+n[0]*prev[0]+n[1]*prev[1]);
  return [a[0]+(n[0]+prev[0])*q,a[1]+(n[1]+prev[1])*q];
 });
 if(inset.some((a,i)=>!Number.isFinite(a[0])||!Number.isFinite(a[1])||
  turn(a,inset[(i+1)%p.length],inset[(i+2)%p.length])<=E||
  p.some((o,j)=>(a[0]-o[0])*ns[j][0]+(a[1]-o[1])*ns[j][1]<b-1e-8)))
    bevelFail('Inset collapses the outline. Use a smaller bevel.');
 return inset;
}
function bevelExtrude(p:V2[],ears:[number,number,number][],depth:number,b:number):Triangle[]{
 const h=depth/2;if(h-b<=1e-6)bevelFail('Use a bevel smaller than half the extrusion depth.');
 const ps=insetPolygon(p,b),z=h-b,t:Triangle[]=[];
 const pt=(a:V2,y:number):V3=>[a[0],a[1],y];
 const q=(a:V3,b:V3,c:V3,d:V3)=>t.push([a,b,c],[a,c,d]);
 for(const [a,b,c] of ears)t.push([pt(ps[a],h),pt(ps[b],h),pt(ps[c],h)],[pt(ps[c],-h),pt(ps[b],-h),pt(ps[a],-h)]);
 for(let i=0;i<p.length;i++){
  const j=(i+1)%p.length;
  q(pt(ps[i],-h),pt(ps[j],-h),pt(p[j],-z),pt(p[i],-z));
  q(pt(p[i],-z),pt(p[j],-z),pt(p[j],z),pt(p[i],z));
  q(pt(p[i],z),pt(p[j],z),pt(ps[j],h),pt(ps[i],h));
 }return t;
}
function within(r:V2[],p:V2){
 let inside=false;
 for(let i=0,j=r.length-1;i<r.length;j=i++){const a=r[i],b=r[j];
  if(on(a,b,p))return false;
  if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
 }return inside;
}
function touchingEdges(a:V2[],b:V2[]){
 for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)
  if(intersects(a[i],a[(i+1)%a.length],b[j],b[(j+1)%b.length]))return [i,j] as const;
}
function checkedPolygon(loop:OutlineLoop,field:string){
 try{return polygon(loop.points,loop.source)}catch(e){throw new GeometryError(field,e instanceof Error?e.message:'Invalid loop.')}
}
function perforated(outline:OutlineLoop,holes:readonly OutlineLoop[],depth:number):Triangle[]{
 const outer=checkedPolygon(outline,'outline'),rings:V2[][]=[outer.p],sources=[outer.source];
 for(let i=0;i<holes.length;i++){
  const field='holes.'+i;
  const parsed=checkedPolygon(holes[i],field),hole=parsed.p.reverse(),source=[...parsed.source].reverse();
  const contact=touchingEdges(outer.p,hole),outside=hole.findIndex(p=>!within(outer.p,p));
  if(contact||outside>=0)throw new GeometryError(field,'The hole must be strictly inside the outline without touching or crossing it. '+(contact?`Hole ${edgeRef(source,contact[1])} meets outline ${edgeRef(outer.source,contact[0])}.`:`Hole vertex [${source[outside]}] is outside the outline.`));
  for(let j=1;j<rings.length;j++){
   const prior=rings[j],contact=touchingEdges(prior,hole);
   if(contact||within(prior,hole[0])||within(hole,prior[0]))throw new GeometryError(field,'Holes may not overlap, touch, or nest. '+(contact?`Hole ${edgeRef(source,contact[1])} meets holes.${j-1} ${edgeRef(sources[j],contact[0])}.`:`This hole and holes.${j-1} are nested.`));
  }
  rings.push(hole);sources.push(source);
 }
 const vertices=rings.flat(),ends:number[]=[];let offset=0;
 for(const ring of rings.slice(0,-1)){offset+=ring.length;ends.push(offset)}
 const indices=earcut(vertices.flat(),ends),h=depth/2, t:Triangle[]=[];
 if(!indices.length)throw new GeometryError('holes','Could not triangulate the capped outline.');
 const pt=(v:V2,z:number):V3=>[v[0],v[1],z];
 const edgeKey=(a:number,b:number)=>[a,b].sort((a,b)=>a-b).join('/');
 const edges=new Set<string>(); const edgeCount=new Map<string,number>();
 for(let i=0;i<indices.length;i+=3){
  let [a,b,c]=indices.slice(i,i+3);
  const area=turn(vertices[a],vertices[b],vertices[c]);
  if(Math.abs(area)<E)throw new GeometryError('holes','A cap triangle collapsed; separate adjacent edge coordinates.');
  if(area<0)[b,c]=[c,b];
  t.push([pt(vertices[a],h),pt(vertices[b],h),pt(vertices[c],h)],[pt(vertices[c],-h),pt(vertices[b],-h),pt(vertices[a],-h)]);
  for(const [u,v] of [[a,b],[b,c],[c,a]]){const k=edgeKey(u,v);edgeCount.set(k,(edgeCount.get(k)??0)+1)}
 }
 offset=0;
 for(const ring of rings){
  for(let i=0;i<ring.length;i++){
   const j=(i+1)%ring.length;
   edges.add(edgeKey(offset+i,offset+j)); const a=ring[i],b=ring[j];
   t.push([pt(a,-h),pt(b,-h),pt(b,h)],[pt(a,-h),pt(b,h),pt(a,h)]);
  }
  offset+=ring.length;
 }
 if([...edges].some(k=>edgeCount.get(k)!==1)||[...edgeCount].some(([k,n])=>n!==(edges.has(k)?1:2)))throw new GeometryError('holes','Cap does not match the boundary loops. Shift exactly aligned hole edges slightly or split the panel.');
 return t;
}
/**
 * Triangulate a profile with optional holes for sweep caps. Loops come back
 * outline first (counterclockwise) then holes (clockwise); triangle indices
 * address the loops concatenated in that order and wind counterclockwise.
 */
export function capTriangulation(outline:readonly V2[],holes:readonly (readonly V2[])[],field:string):{loops:V2[][];triangles:[number,number,number][]}{
 const outer=checkedPolygon(cleanExtrudeLoop(outline),field);
 if(!holes.length)return {loops:[outer.p],triangles:outer.ears};
 const rings:V2[][]=[outer.p];
 for(let i=0;i<holes.length;i++){
  const where='holes.'+i,parsed=checkedPolygon(cleanExtrudeLoop(holes[i]),where),hole=[...parsed.p].reverse();
  if(touchingEdges(outer.p,hole)||hole.some(p=>!within(outer.p,p)))throw new GeometryError(where,'The hole must be strictly inside the profile without touching it.');
  for(let j=1;j<rings.length;j++)if(touchingEdges(rings[j],hole)||within(rings[j],hole[0])||within(hole,rings[j][0]))
   throw new GeometryError(where,'Holes may not overlap, touch, or nest.');
  rings.push(hole);
 }
 const vertices=rings.flat(),ends:number[]=[];let offset=0;
 for(const ring of rings.slice(0,-1)){offset+=ring.length;ends.push(offset)}
 const indices=earcut(vertices.flat(),ends),triangles:[number,number,number][]=[];
 if(!indices.length)throw new GeometryError('holes','Could not triangulate the profile.');
 for(let i=0;i<indices.length;i+=3){
  let [a,b,c]=indices.slice(i,i+3);
  const area=turn(vertices[a],vertices[b],vertices[c]);
  if(Math.abs(area)<E)throw new GeometryError('holes','A cap triangle collapsed; move the hole away from the profile edge.');
  if(area<0)[b,c]=[c,b];
  triangles.push([a,b,c]);
 }
 return {loops:rings,triangles};
}
function tube(shape:Extract<Shape,{shape:'tube'}>):Triangle[]{
 const {path,radius,innerRadius=0,sides=12,steps=5}=shape;
 const center:V3[]=[];
 if(path.some((v,i)=>i>0&&Math.hypot(...minus(v,path[i-1]))<1e-5))throw new GeometryError('path','Remove repeated consecutive points.');
 for(let i=0;i<path.length-1;i++){
  const a=path[i],b=path[i+1],p=path[i-1]??minus(times(a,2),b),q=path[i+2]??minus(times(b,2),a);
  const m=times(minus(b,p),.5),n=times(minus(q,a),.5);
  for(let j=0;j<steps;j++){const t=j/steps,t2=t*t,t3=t2*t;center.push(plus(plus(times(a,2*t3-3*t2+1),times(m,t3-2*t2+t)),plus(times(b,-2*t3+3*t2),times(n,t3-t2))))}
 }
 center.push(path.at(-1)!);
 const outer:V3[][]=[],inner:V3[][]=[];
 let normal:V3|undefined;
 for(let i=0;i<center.length;i++){
  const a=center[Math.max(0,i-1)],b=center[Math.min(center.length-1,i+1)],delta=minus(b,a);
  if(Math.hypot(...delta)<1e-6)throw new GeometryError('path','The path doubles back on itself.');
  const t=unit(delta);
  if(!normal){const ref:V3=Math.abs(t[1])<.92?[0,1,0]:[1,0,0];normal=unit(cross(t,ref))}
  else{
   const projected:V3=minus(normal,times(t,dot(normal,t)));
   if(Math.hypot(...projected)<1e-6)throw new GeometryError('path','A bend is too sharp. Add another point or gentler transition.');
   normal=unit(projected);
  }
  const n:V3=normal, side=cross(t,n);
  const ring=(r:number)=>Array.from({length:sides},(_,j)=>{const angle=2*Math.PI*j/sides;return plus(center[i],plus(times(n,r*Math.cos(angle)),times(side,r*Math.sin(angle))))});
  outer.push(ring(radius));if(innerRadius)inner.push(ring(innerRadius));
 }
 const faces:Triangle[]=[];
 const quad=(a:V3,b:V3,c:V3,d:V3)=>faces.push([a,b,c],[a,c,d]);
 const last=outer.length-1;
 for(let j=0;j<sides;j++){
   const k=(j+1)%sides;
   for(let i=0;i<last;i++){
     quad(outer[i][j],outer[i][k],outer[i+1][k],outer[i+1][j]);
     if(innerRadius)quad(inner[i][k],inner[i][j],inner[i+1][j],inner[i+1][k]);
   }
   if(innerRadius){
     quad(outer[0][k],outer[0][j],inner[0][j],inner[0][k]);
     quad(outer[last][j],outer[last][k],inner[last][k],inner[last][j]);
   }else faces.push([center[0],outer[0][k],outer[0][j]],[center[last],outer[last][j],outer[last][k]]);
 }
 return faces;
}
export function triangles(s:Shape,kernel?:SolidKernel):Triangle[]{
 if(s.shape==='tube')return tube(s);
 if(s.shape==='sweep')return sweepMesh(s).faces;
 if(s.shape==='branch')return branchMesh(s).faces;
 if(s.shape==='loft')return loftMesh(s).faces;
 if(s.shape==='mesh'||(s.shape==='box'&&s.faceOps?.length))return buildEditable(s).triangles;
 if(s.shape==='solid'){
   if(!kernel)throw new GeometryError('operation','Solid modeling needs buildAsync() or a kernel from initSolidKernel().');
   const sources=s.operands.map((o,i)=>{
     try{
      const q=quat(o.rotate??zero),scale=o.scale??[1,1,1],at=o.at??zero;
      return triangles(o,kernel).map(f=>f.map(v=>plus(at,rotate(mul(v,scale),q))) as unknown as Triangle);
     }catch(e){if(e instanceof GeometryError)throw new GeometryError('operands.'+i+'.'+e.field,e.message);throw e}
   });
   if(sources.reduce((n,f)=>n+f.length,0)>80000)throw new GeometryError('operands','Solid operands exceed 80,000 input triangles.');
   try{return kernel(s.operation,sources)}catch(e){throw new GeometryError('operation',e instanceof Error?e.message:'Solid operation failed.')}
 }
 const t:Triangle[]=[];const face=(a:V3,b:V3,c:V3,d:V3)=>t.push([a,b,c],[a,c,d]);
 if(s.shape==='box'){if(s.bevel)return bevelBox(s.size,s.bevel);const [x,y,z]=times(s.size,.5);const v:V3[]=[[-x,-y,-z],[x,-y,-z],[x,y,-z],[-x,y,-z],[-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z]];for(const [a,b,c,d] of [[3,2,1,0],[4,5,6,7],[0,4,7,3],[1,2,6,5],[0,1,5,4],[3,7,6,2]])face(v[a],v[b],v[c],v[d]);return t}
 if(s.shape==='extrude'){const loop=(v:typeof s.outline,p:string)=>{try{return cleanExtrudeLoop(typeof v==='string'?outlinePath(v,s.curveTolerance):v);}catch(e){throw new GeometryError(p,e instanceof Error?e.message:'Invalid outline path.');}};
 const outline=loop(s.outline,'outline');if(s.holes?.length)return perforated(outline,s.holes.map((h,i)=>loop(h,'holes.'+i)),s.depth);const {p,ears}=checkedPolygon(outline,'outline');if(s.bevel)return bevelExtrude(p,ears,s.depth,s.bevel);const h=s.depth/2,pt=(i:number,z:number):V3=>[p[i][0],p[i][1],z];for(const [a,b,c] of ears)t.push([pt(a,h),pt(b,h),pt(c,h)],[pt(c,-h),pt(b,-h),pt(a,-h)]);for(let i=0;i<p.length;i++){const j=(i+1)%p.length;face(pt(i,-h),pt(j,-h),pt(j,h),pt(i,h))}return t}
 const sides=s.sides??12;
 let profile:readonly V2[];
 if(s.shape==='sphere'){
   const n=s.rings??8;
   profile=Array.from({length:n+1},(_,i)=>[i===0||i===n?0:s.radius*Math.sin(Math.PI*i/n),-s.radius*Math.cos(Math.PI*i/n)] as V2);
 }else if(s.shape==='cylinder'){
   const top=s.topRadius??s.radius;
   profile=[[0,-s.height/2],[s.radius,-s.height/2],...(top>0?[[top,s.height/2] as V2]:[]),[0,s.height/2]];
 }else profile=s.profile;
 const ring=(v:V2,i:number):V3=>{const a=2*Math.PI*(i%sides)/sides;return [v[0]*Math.cos(a),v[1],v[0]*Math.sin(a)]};
 for(let i=0;i<profile.length-1;i++)for(let j=0;j<sides;j++){
   const a=ring(profile[i],j),b=ring(profile[i+1],j),c=ring(profile[i+1],j+1),d=ring(profile[i],j+1);
   if(profile[i+1][0]>0)t.push([a,b,c]);if(profile[i][0]>0)t.push([a,c,d]);
 }return t;
}
