/**
 * Loft: cross-sections blended along a path. Every section is brought to one
 * vertex count and starts at the same place (where a ray from its center
 * toward +X leaves it), so neighboring rings pair up without twisting. The
 * path is sampled and framed exactly as sweep does it.
 */
import {GeometryError,cleanExtrudeLoop,cross,dot,minus,plus,polygon,times,type Triangle} from './geometry.js';
import {sweepCenterline,sweepFrames,type SweepMesh} from './sweep.js';
import type {Shape,V2,V3} from './types.js';

export type LoftShape=Extract<Shape,{shape:'loft'}>;
export type LoftStats={sections:number;match:'points'|'length';ringVertices:number;rings:number;triangles:number};
export type LoftMesh=SweepMesh&{stats:LoftStats;/** Per ring: center, side and up axes and the 2D loop, for alignment checks. */ rings:{center:V3;side:V3;up:V3;loop:V2[]}[]};
export const loftTriangleLimit=80000;
export const loftVertexLimit=512;
const fail=(field:string,message:string,code='LOFT'):never=>{throw new GeometryError(field,message,code);};
const len2=(a:V2,b:V2)=>Math.hypot(b[0]-a[0],b[1]-a[1]);

type Loop={points:V2[];/** False for points added on a straight edge (ray crossings, resampling). */ corner:boolean[]};
type Anchored=Loop&{/** 0–1 around the loop: each quarter runs between ray crossings, by arc length. */ frac:number[]};
const area2=(p:readonly V2[])=>{let a=0,cx=0,cy=0;for(let i=0;i<p.length;i++){const [x0,y0]=p[i],[x1,y1]=p[(i+1)%p.length],w=x0*y1-x1*y0;a+=w;cx+=(x0+x1)*w;cy+=(y0+y1)*w;}return [cx/(3*a),cy/(3*a)] as V2;};
/** A cleaned, counterclockwise profile; its authored first point stays first. */
export function profileLoop(profile:readonly V2[],field:string):Loop{
 const cleaned=cleanExtrudeLoop(profile);
 let p:V2[],source:number[];
 try{({p,source}=polygon(cleaned.points,cleaned.source));}catch(e){return fail(field,e instanceof Error?e.message:'Invalid profile.','LOFT_SECTION');}
 const k=source.indexOf(Math.min(...source)),points=[...p.slice(k),...p.slice(0,k)];
 return {points,corner:points.map(()=>true)};
}
/** Farthest crossing of a ray from c along d with the loop: edge index and position on it. */
function crossing(p:readonly V2[],c:V2,d:V2){
 let best:{t:number;edge:number;s:number}|undefined;
 for(let i=0;i<p.length;i++){
  const a=p[i],b=p[(i+1)%p.length],e:V2=[b[0]-a[0],b[1]-a[1]],den=d[0]*e[1]-d[1]*e[0];
  if(Math.abs(den)<1e-15)continue;
  const w:V2=[a[0]-c[0],a[1]-c[1]],t=(w[0]*e[1]-w[1]*e[0])/den,s=(w[0]*d[1]-w[1]*d[0])/den;
  if(s<0||s>1||t<=0)continue;
  if(!best||t>best.t)best={t,edge:i,s};
 }
 return best;
}
/**
 * Start a loop where the +X ray from its center leaves it, add the +Y, -X and -Y crossings,
 * and give every point a fraction: each quarter between crossings runs by arc length. When the
 * crossings are missing or out of order (a hooked profile), fractions run by arc length over the whole loop.
 */
export function anchorLoop(l:Loop,center:V2):Anchored{
 let points=[...l.points],corner=[...l.corner];
 const size=Math.max(...points.map(q=>len2(q,center)));
 const insert=(d:V2)=>{
  const hit=crossing(points,center,d);if(!hit)return -1;
  const at:V2=[center[0]+d[0]*hit.t,center[1]+d[1]*hit.t],j=(hit.edge+1)%points.length;
  if(len2(points[hit.edge],at)<1e-9*size)return hit.edge;
  if(len2(points[j],at)<1e-9*size)return j;
  points.splice(hit.edge+1,0,at);corner.splice(hit.edge+1,0,false);return hit.edge+1;
 };
 const s0=insert([1,0]);
 if(s0<0){
  // The ray misses (the center lies outside): start at the rightmost point.
  let k=0;for(let i=1;i<points.length;i++)if(points[i][0]>points[k][0])k=i;
  points=[...points.slice(k),...points.slice(0,k)];corner=[...corner.slice(k),...corner.slice(0,k)];
  return {points,corner,frac:arcFractions(points)};
 }
 points=[...points.slice(s0),...points.slice(0,s0)];corner=[...corner.slice(s0),...corner.slice(0,s0)];
 const marks=[0];
 for(const d of [[0,1],[-1,0],[0,-1]] as V2[]){
  const before=points.map(q=>q),k=insert(d);
  // An insert before an earlier mark shifts it.
  if(k>=0&&points.length>before.length)for(let m=0;m<marks.length;m++)if(marks[m]>=k&&m>0)marks[m]++;
  marks.push(k);
 }
 const arc=arcFractions(points);
 if(marks.some(m=>m<0)||marks.some((m,i)=>i>0&&m<=marks[i-1]))return {points,corner,frac:arc};
 const bounds=[...marks.map(m=>arc[m]),1],frac=arc.map(x=>{let q=0;while(q<3&&x>=bounds[q+1])q++;return (q+(x-bounds[q])/(bounds[q+1]-bounds[q]))/4;});
 return {points,corner,frac};
}
/** Arc-length fraction (0 to 1) of each point of a closed loop, from its first point. */
export function arcFractions(points:readonly V2[]){
 const d=[0];for(let i=1;i<points.length;i++)d.push(d[i-1]+len2(points[i-1],points[i]));
 const total=d.at(-1)!+len2(points.at(-1)!,points[0]);
 return d.map(x=>x/total);
}
/** Sample a loop at increasing fractions; its own points come back exactly with their corner flags. */
export function sampleLoop(l:Anchored,at:readonly number[]):Loop{
 const f=l.frac,m=l.points.length,points:V2[]=[],corner:boolean[]=[];
 let i=0;
 for(const x of at){
  while(i<m-1&&f[i+1]<=x)i++;
  if(f[i]===x){points.push(l.points[i]);corner.push(l.corner[i]);continue;}
  const a=l.points[i],b=l.points[(i+1)%m],end=i+1<m?f[i+1]:1,t=(x-f[i])/(end-f[i]);
  points.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);corner.push(false);
 }
 return {points,corner};
}
const ellipseLoop=(rx:number,ry:number,n:number):Loop=>({points:Array.from({length:n},(_,k)=>{const a=2*Math.PI*k/n;return [rx*Math.cos(a),ry*Math.sin(a)] as V2;}),corner:Array.from({length:n},()=>true)});
/**
 * Triangulate a counterclockwise loop whose non-corner points lie on straight edges.
 * Ears come from the corners; a triangle edge that spans extra points is fanned so
 * the cap shares every wall vertex. Indices past the loop address `extra` points.
 */
function capOf(loop:Loop,field:string):{tris:[number,number,number][];extra:V2[]}{
 const corners=loop.corner.flatMap((c,i)=>c?[i]:[]);
 let ears:[number,number,number][];
 try{ears=polygon(corners.map(i=>loop.points[i])).ears;}catch(e){return fail(field,'A cap cannot be triangulated: '+(e instanceof Error?e.message:'invalid loop.'),'LOFT_SECTION');}
 const n=loop.points.length,k=corners.length,tris:[number,number,number][]=[],extra:V2[]=[];
 // Loop indices from corner a to the next corner b (exclusive), when a→b is a boundary edge.
 const between=(a:number,b:number)=>(b===(a+1)%k)?Array.from({length:(corners[b]-corners[a]+n)%n-1},(_,j)=>(corners[a]+1+j)%n):[];
 for(const [a,b,c] of ears){
  const ring=[[a,b],[b,c],[c,a]].flatMap(([x,y])=>[corners[x],...between(x,y)]);
  if(ring.length===3){tris.push([ring[0],ring[1],ring[2]]);continue;}
  const sides=[[a,b],[b,c],[c,a]].filter(([x,y])=>between(x,y).length>0);
  if(sides.length===1){
   // Fan from the corner opposite the split edge.
   const [x,y]=sides[0],z=[a,b,c].find(v=>v!==x&&v!==y)!,chain=[corners[x],...between(x,y),corners[y]];
   for(let i=0;i+1<chain.length;i++)tris.push([chain[i],chain[i+1],corners[z]]);
   continue;
  }
  const cx=ring.reduce((s,i)=>s+loop.points[i][0],0)/ring.length,cy=ring.reduce((s,i)=>s+loop.points[i][1],0)/ring.length;
  const center=n+extra.push([cx,cy])-1;
  for(let i=0;i<ring.length;i++)tris.push([ring[i],ring[(i+1)%ring.length],center]);
 }
 return {tris,extra};
}
/** Monotone cubic (Fritsch–Carlson) slopes for values at increasing knots: smooth, with no overshoot. */
function slopes(x:readonly number[],y:readonly number[]){
 const n=x.length,d=x.slice(1).map((_,i)=>(y[i+1]-y[i])/(x[i+1]-x[i])),m=new Array<number>(n);
 m[0]=d[0];m[n-1]=d[n-2];
 for(let i=1;i<n-1;i++){
  if(d[i-1]*d[i]<=0){m[i]=0;continue;}
  const h0=x[i]-x[i-1],h1=x[i+1]-x[i],w1=2*h1+h0,w2=h1+2*h0;
  m[i]=(w1+w2)/(w1/d[i-1]+w2/d[i]);
 }
 return m;
}
export function loftMesh(s:LoftShape):LoftMesh{
 const count=s.sections.length,sides=s.sides??12;
 // 1. Sections as loops. Equal-count profiles, or circles and ellipses only, pair point by point; otherwise every section
 //    is anchored at its four ray crossings and sampled at every section's fractions.
 if(s.sections.some(q=>typeof q.profile==='string'))fail('sections','Internal: profile paths are resolved before meshing.');
 let raw=s.sections.map((q,i):Loop=>q.profile!==undefined?profileLoop(q.profile as readonly V2[],'sections.'+i+'.profile')
  :q.ellipse?ellipseLoop(q.ellipse[0],q.ellipse[1],sides):ellipseLoop(q.radius!,q.radius!,sides));
 const authored=s.sections.filter(q=>q.profile!==undefined).length;
 // Circles and ellipses all start on +X with the same sides, so they pair point by point too.
 const match:'points'|'length'=authored===0||authored===count&&raw.every(l=>l.points.length===raw[0].points.length)?'points':'length';
 if(match==='length'){
  const anchored=raw.map((l,i)=>anchorLoop(l,s.sections[i].profile!==undefined?area2(l.points):[0,0]));
  const all=[...new Set(anchored.flatMap(l=>l.frac))].sort((a,b)=>a-b).filter((x,i,a)=>i===0||x-a[i-1]>1e-9);
  if(all.length>loftVertexLimit)fail('sections','The sections need '+all.length+' points around; the limit is '+loftVertexLimit+'. Give the profiles equal point counts or fewer points.','LOFT_LIMIT');
  raw=anchored.map(l=>sampleLoop(l,all));
 }
 const n=raw[0].points.length;
 const loops=raw.map((l,i)=>{
  const q=s.sections[i],a=(q.rotate??0)*Math.PI/180,c=Math.cos(a),sn=Math.sin(a);
  const [kx,ky]=q.scale===undefined?[1,1]:typeof q.scale==='number'?[q.scale,q.scale]:q.scale;
  return {points:l.points.map(([x,y]):V2=>[(x*c-y*sn)*kx,(x*sn+y*c)*ky]),corner:l.corner};
 });
 const at=s.sections.map((q,i)=>q.at??(count===1?0:i/(count-1)));
 for(let i=1;i<count;i++)if(!(at[i]>at[i-1]))fail('sections.'+i+'.at','Place sections in increasing order along the path (at from 0 to 1).','LOFT_SECTION');
 // 2. Path samples and stations: every path sample, every section, and divisions between sections.
 const points=sweepCenterline(s);
 if(points.length<2)fail('path','The path needs at least two distinct samples.');
 const arc=[0];for(let i=1;i<points.length;i++)arc.push(arc[i-1]+Math.hypot(...minus(points[i],points[i-1])));
 const total=arc.at(-1)!;
 if(total<1e-6)fail('path','The path has no length.');
 const smooth=s.interpolation==='smooth',div=s.divisions??(smooth?4:0);
 const wanted=[...arc.map(a=>a/total),...at.filter(u=>u>=0&&u<=1)];
 for(let i=0;i+1<count;i++)for(let k=1;k<=div;k++)wanted.push(at[i]+(at[i+1]-at[i])*k/(div+1));
 const stations=[...new Set(wanted.filter(u=>u>=0&&u<=1))].sort((a,b)=>a-b).filter((u,i,a)=>i===0||u-a[i-1]>1e-9);
 if(stations[0]!==0)stations.unshift(0);
 if(stations.at(-1)!<1-1e-9)stations.push(1);else stations[stations.length-1]=1;
 const rings=stations.length;
 const caps=s.caps!==false;
 const capCount=caps?2*(n+4):0;
 if(2*n*(rings-1)+capCount>loftTriangleLimit)fail('steps','This loft exceeds '+loftTriangleLimit.toLocaleString('en-US')+' triangles. Reduce steps, divisions, sides or profile points.','LOFT_LIMIT');
 const where=(u:number):V3=>{
  const x=u*total;let i=0;while(i<points.length-2&&arc[i+1]<x)i++;
  const t=(x-arc[i])/(arc[i+1]-arc[i]||1);return plus(points[i],times(minus(points[i+1],points[i]),t));
 };
 const centers=stations.map(where);
 // 3. Profiles at each station.
 const m=smooth&&count>2?Array.from({length:n},(_,k)=>[0,1].map(c=>slopes(at,loops.map(l=>l.points[k][c])))):undefined;
 const profileAt=(u:number):V2[]=>{
  if(u<=at[0])return loops[0].points;
  if(u>=at[count-1])return loops[count-1].points;
  let i=0;while(i<count-2&&at[i+1]<u)i++;
  const h=at[i+1]-at[i],t=(u-at[i])/h,A=loops[i].points,B=loops[i+1].points;
  if(!m)return A.map((p,k):V2=>[p[0]+(B[k][0]-p[0])*t,p[1]+(B[k][1]-p[1])*t]);
  const t2=t*t,t3=t2*t,h00=2*t3-3*t2+1,h10=t3-2*t2+t,h01=-2*t3+3*t2,h11=t3-t2;
  return A.map((p,k):V2=>[0,1].map(c=>h00*p[c]+h10*h*m[k][c][i]+h01*B[k][c]+h11*h*m[k][c][i+1]) as unknown as V2);
 };
 const profiles=stations.map(profileAt);
 // 4. Frames along the stations, as in sweep.
 let frames;
 try{frames=sweepFrames(centers,false,s.up);}catch(e){return fail('path',e instanceof Error?e.message:'Invalid path.','SWEEP');}
 const {tangents,r,bends}=frames;
 const ringInfo=centers.map((p,i)=>({center:p,side:cross(r[i],tangents[i]),up:r[i],loop:profiles[i]}));
 const ring=centers.map((p,i)=>{
  const {side,up}=ringInfo[i],{dir,factor}=bends[i];
  return profiles[i].map(([x,y])=>{
   let o=plus(times(side,x),times(up,y));
   if(factor!==1)o=plus(o,times(dir,dot(o,dir)*(factor-1)));
   return plus(p,o);
  });
 });
 // 5. Walls, with UVs around (fraction of each ring's perimeter, in mean-perimeter meters) and along (meters).
 const around=profiles.map(l=>{const d=[0];for(let k=1;k<=n;k++)d.push(d[k-1]+len2(l[k-1],l[k%n]));return d;});
 const perimeter=around.reduce((sum,d)=>sum+d[n],0)/rings;
 const faces:Triangle[]=[],uv:(readonly [V2,V2,V2])[]=[],capFlags:boolean[]=[];
 for(let i=0;i+1<rings;i++)for(let k=0;k<n;k++){
  const k1=(k+1)%n,a=ring[i][k],b=ring[i][k1],c=ring[i+1][k1],d=ring[i+1][k];
  const u=(j:number,kk:number)=>around[j][kk]/around[j][n]*perimeter;
  const ua:V2=[u(i,k),stations[i]*total],ub:V2=[u(i,k+1),stations[i]*total],uc:V2=[u(i+1,k+1),stations[i+1]*total],ud:V2=[u(i+1,k),stations[i+1]*total];
  faces.push([a,b,c],[a,c,d]);uv.push([ua,ub,uc],[ua,uc,ud]);capFlags.push(false,false);
 }
 if(caps){
  for(const [j,forward] of [[rings-1,true],[0,false]] as const){
   const loop={points:profiles[j],corner:loops[j===0?0:count-1].corner};
   const {tris,extra}=capOf(loop,'sections.'+(j===0?0:count-1));
   const {side,up}=ringInfo[j],flat=[...profiles[j],...extra];
   const vert=(i:number)=>i<n?ring[j][i]:plus(centers[j],plus(times(side,flat[i][0]),times(up,flat[i][1])));
   for(const [a,b,c] of tris){
    if(forward){faces.push([vert(a),vert(b),vert(c)]);uv.push([flat[a],flat[b],flat[c]]);}
    else{faces.push([vert(c),vert(b),vert(a)]);uv.push([flat[c],flat[b],flat[a]]);}
    capFlags.push(true);
   }
  }
 }
 const all=loops.flatMap(l=>l.points),xs=all.map(p=>p[0]),ys=all.map(p=>p[1]),min:V2=[Math.min(...xs),Math.min(...ys)];
 return {faces,uv,cap:capFlags,perimeter,profileMin:min,profileSize:[Math.max(...xs)-min[0],Math.max(...ys)-min[1]],open:!caps,
  stats:{sections:count,match,ringVertices:n,rings,triangles:faces.length},rings:ringInfo};
}
