import {GeometryError,capTriangulation,cross,dot,minus,plus,times,unit,type Triangle} from './geometry.js';
import type {Shape,V2,V3} from './types.js';

export type SweepShape=Extract<Shape,{shape:'sweep'}>;
/** Per-triangle native UVs in meters: walls use (distance around the profile, distance along the path); caps use profile XY. */
export type SweepMesh={faces:Triangle[];uv:(readonly [V2,V2,V2])[];cap:boolean[];perimeter:number;profileMin:V2;profileSize:V2;open:boolean};

const fail=(field:string,message:string,code='SWEEP'):never=>{throw new GeometryError(field,message,code);};
const len=(v:V3)=>Math.hypot(v[0],v[1],v[2]);
/** The profile used when a sweep gives radius instead of an outline. */
export const circleLoop=(r:number,sides:number):V2[]=>Array.from({length:sides},(_,k)=>{const a=2*Math.PI*k/sides;return [r*Math.cos(a),r*Math.sin(a)] as V2;});

/** Deterministic centerline samples. Bezier paths list anchor, control, control, anchor, ... */
export function sweepCenterline(s:Pick<SweepShape,'path'|'curve'|'steps'|'closed'>):V3[]{
 const {path}=s,closed=s.closed===true,curve=s.curve??'catmull-rom',steps=s.steps??(curve==='linear'?1:8);
 for(let i=1;i<path.length;i++)if(len(minus(path[i],path[i-1]))<1e-6)fail('path.'+i,'Remove repeated consecutive path points.');
 if(closed&&len(minus(path[0],path.at(-1)!))<1e-6)fail('path','Do not repeat the first point at the end of a closed path; closed:true joins the ends.');
 const out:V3[]=[];
 if(curve==='bezier'){
  const n=path.length;
  if(closed?n%3!==0||n<6:(n-1)%3!==0||n<4)fail('path',closed?'A closed Bezier path lists anchor, control, control for each segment (a multiple of 3 points, at least 6).':'A Bezier path lists anchor, control, control, anchor, ... (3k+1 points, at least 4).');
  const segments=closed?n/3:(n-1)/3;
  for(let k=0;k<segments;k++){
   const p0=path[3*k],p1=path[3*k+1],p2=path[3*k+2],p3=path[(3*k+3)%n];
   for(let j=0;j<steps;j++){
    const t=j/steps,u=1-t;
    out.push(plus(plus(times(p0,u*u*u),times(p1,3*u*u*t)),plus(times(p2,3*u*t*t),times(p3,t*t*t))));
   }
  }
  if(!closed)out.push(path.at(-1)!);
  return out;
 }
 const n=path.length,segments=closed?n:n-1;
 if(closed&&n<3)fail('path','A closed path needs at least 3 points.');
 const at=(i:number):V3=>{
  if(closed)return path[(i%n+n)%n];
  if(i<0)return minus(times(path[0],2),path[1]);
  if(i>=n)return minus(times(path[n-1],2),path[n-2]);
  return path[i];
 };
 for(let i=0;i<segments;i++){
  const p1=at(i),p2=at(i+1);
  if(curve==='linear'){for(let j=0;j<steps;j++)out.push(plus(p1,times(minus(p2,p1),j/steps)));continue;}
  // Centripetal Catmull-Rom (alpha 0.5): no cusps or self-loops on uneven spacing.
  const p0=at(i-1),p3=at(i+2),k=(a:V3,b:V3)=>Math.max(Math.sqrt(len(minus(b,a))),1e-6);
  const t0=0,t1=t0+k(p0,p1),t2=t1+k(p1,p2),t3=t2+k(p2,p3);
  const lerp=(a:V3,b:V3,ta:number,tb:number,t:number)=>plus(times(a,(tb-t)/(tb-ta)),times(b,(t-ta)/(tb-ta)));
  for(let j=0;j<steps;j++){
   const t=t1+(t2-t1)*j/steps;
   const a1=lerp(p0,p1,t0,t1,t),a2=lerp(p1,p2,t1,t2,t),a3=lerp(p2,p3,t2,t3,t);
   const b1=lerp(a1,a2,t0,t2,t),b2=lerp(a2,a3,t1,t3,t);
   out.push(lerp(b1,b2,t1,t2,t));
  }
 }
 if(!closed)out.push(path[n-1]);
 return out;
}
const rotateAbout=(v:V3,axis:V3,angle:number):V3=>{
 const c=Math.cos(angle),s=Math.sin(angle);
 return plus(plus(times(v,c),times(cross(axis,v),s)),times(axis,dot(axis,v)*(1-c)));
};
/**
 * Rotation-minimizing frames by double reflection (Wang et al. 2008): the frame
 * is carried along the samples with no twist of its own, so it never flips.
 * Returns per-sample tangent t, profile up r and the miter stretch direction and factor.
 */
export function sweepFrames(points:readonly V3[],closed:boolean,up?:V3){
 const n=points.length;
 const seg=(i:number)=>unit(minus(points[(i+1)%n],points[i]));
 const tangents:V3[]=[],bends:{dir:V3;factor:number}[]=[];
 for(let i=0;i<n;i++){
  const tin=i>0?seg(i-1):closed?seg(n-1):undefined,tout=i<n-1?seg(i):closed?seg(n-1):undefined;
  if(!tin||!tout){tangents.push((tin??tout)!);bends.push({dir:[0,0,0],factor:1});continue;}
  const sum=plus(tin,tout);
  if(len(sum)<1e-6)fail('path','The path doubles back on itself.');
  const m=unit(sum),c=dot(tin,m);
  if(c<.2)fail('path','A turn is sharper than about 155 degrees. Add a point to round the corner.');
  const d=minus(tout,tin),bend=minus(d,times(m,dot(d,m)));
  tangents.push(m);bends.push(len(bend)>1e-9?{dir:unit(bend),factor:1/c}:{dir:[0,0,0],factor:1});
 }
 const t0=tangents[0],hint=up&&len(up)>1e-9?unit(up):[0,1,0] as V3;
 let ref:V3=Math.abs(dot(hint,t0))<.999?hint:Math.abs(t0[0])<.9?[1,0,0]:[0,0,1];
 const r:V3[]=[unit(minus(ref,times(t0,dot(ref,t0))))];
 const transport=(ri:V3,pi:V3,pj:V3,ti:V3,tj:V3):V3=>{
  const v1=minus(pj,pi),c1=dot(v1,v1);
  const rl=minus(ri,times(v1,2*dot(v1,ri)/c1)),tl=minus(ti,times(v1,2*dot(v1,ti)/c1));
  const v2=minus(tj,tl),c2=dot(v2,v2);
  const out=c2<1e-18?rl:minus(rl,times(v2,2*dot(v2,rl)/c2));
  return unit(minus(out,times(tj,dot(out,tj))));
 };
 for(let i=1;i<n;i++)r.push(transport(r[i-1],points[i-1],points[i],tangents[i-1],tangents[i]));
 const arc=[0];for(let i=1;i<n;i++)arc.push(arc[i-1]+len(minus(points[i],points[i-1])));
 const total=arc[n-1]+(closed?len(minus(points[0],points[n-1])):0);
 if(closed){
  // Carry the frame once around and spread the leftover angle along the loop so the seam matches.
  const back=transport(r[n-1],points[n-1],points[0],tangents[n-1],t0);
  const angle=Math.atan2(dot(cross(back,r[0]),t0),dot(back,r[0]));
  for(let i=1;i<n;i++)r[i]=rotateAbout(r[i],tangents[i],angle*arc[i]/total);
 }
 return {tangents,r,bends,arc,total};
}
/** Sweep a 2D profile (with optional holes) along a path. */
export function sweepMesh(s:SweepShape):SweepMesh{
 const closed=s.closed===true,caps=!closed&&s.caps!==false;
 const outline=s.profile??circleLoop(s.radius!,s.sides??12);
 const holes=s.holes??(s.innerRadius?[circleLoop(s.innerRadius,s.sides??12)]:[]);
 let cap;try{cap=capTriangulation(outline,holes,'profile');}catch(e){if(e instanceof GeometryError)throw e;throw new GeometryError('profile',e instanceof Error?e.message:'Invalid profile.');}
 const points=sweepCenterline(s),n=points.length;
 if(n<2)fail('path','The path needs at least two distinct samples.');
 const {tangents,r,bends,arc,total}=sweepFrames(points,closed,s.up);
 if(total<1e-6)fail('path','The path has no length.');
 const [twist,taper0,taper1]=[s.twist??0,s.taper?.[0]??1,s.taper?.[1]??1];
 const loops=cap.loops,flat=loops.flat();
 const ring=(i:number,at:number):V3[]=>{
  const f=at/total,angle=twist*Math.PI/180*f,k=taper0+(taper1-taper0)*f,c=Math.cos(angle),sn=Math.sin(angle);
  const t=tangents[i],up=r[i],side=cross(up,t),{dir,factor}=bends[i];
  return flat.map(([x,y])=>{
   const px=(x*c-y*sn)*k,py=(x*sn+y*c)*k;
   let o=plus(times(side,px),times(up,py));
   if(factor!==1)o=plus(o,times(dir,dot(o,dir)*(factor-1)));
   return plus(points[i],o);
  });
 };
 const rings=points.map((_,i)=>ring(i,arc[i]));
 const stations=[...arc];
 if(closed){rings.push(rings[0]);stations.push(total);}
 // Distance around each loop, with the seam vertex repeated at its full perimeter.
 const around=loops.map(l=>{const d=[0];for(let i=1;i<=l.length;i++)d.push(d[i-1]+Math.hypot(l[i%l.length][0]-l[i-1][0],l[i%l.length][1]-l[i-1][1]));return d;});
 const perimeter=around[0].at(-1)!;
 const faces:Triangle[]=[],uv:(readonly [V2,V2,V2])[]=[],capFlags:boolean[]=[];
 let offset=0;
 loops.forEach((l,li)=>{
  for(let i=0;i<rings.length-1;i++)for(let k=0;k<l.length;k++){
   const k1=(k+1)%l.length,a=rings[i][offset+k],b=rings[i][offset+k1],c=rings[i+1][offset+k1],d=rings[i+1][offset+k];
   const ua:V2=[around[li][k],stations[i]],ub:V2=[around[li][k+1],stations[i]],uc:V2=[around[li][k+1],stations[i+1]],ud:V2=[around[li][k],stations[i+1]];
   faces.push([a,b,c],[a,c,d]);uv.push([ua,ub,uc],[ua,uc,ud]);capFlags.push(false,false);
  }
  offset+=l.length;
 });
 if(caps){
  const first=rings[0],last=rings[rings.length-1];
  for(const [a,b,c] of cap.triangles){
   faces.push([last[a],last[b],last[c]],[first[c],first[b],first[a]]);
   uv.push([flat[a],flat[b],flat[c]],[flat[c],flat[b],flat[a]]);capFlags.push(true,true);
  }
 }
 const xs=flat.map(p=>p[0]),ys=flat.map(p=>p[1]),min:V2=[Math.min(...xs),Math.min(...ys)];
 return {faces,uv,cap:capFlags,perimeter,profileMin:min,profileSize:[Math.max(...xs)-min[0],Math.max(...ys)-min[1]],open:!closed&&!caps};
}
/** Triangle count before building, for limits. */
export function sweepTriangleCount(s:SweepShape,samples:number,loopPoints:number,capTriangles:number){
 const closed=s.closed===true,rings=closed?samples:samples-1;
 return 2*rings*loopPoints+(!closed&&s.caps!==false?2*capTriangles:0);
}
