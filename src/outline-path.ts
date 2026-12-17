import type {V2} from './types.js';

export const outlineVertexLimit=512;

/** Flatten one closed absolute M/L/Q/C/Z outline in local XY.
 * Each command requires its own letter. Holes use separate closed strings. */
export function outlinePath(source:string,tolerance=.002):V2[]{
 return flattenPath(source,tolerance).points;
}
/** Provenance follows each resulting edge; merged collinear segments retain every contributing command. */
export function traceOutlinePath(source:string,tolerance=.002){return flattenPath(source,tolerance,true);}
type Command={number:number;letter:string;start:number;end:number};
function flattenPath(source:string,tolerance:number,traced=false){
 if(typeof source!=='string'||source.length>8192)throw Error('Use a path string under 8,192 characters.');
 if(!Number.isFinite(tolerance)||tolerance<.00001||tolerance>100)throw Error('Use curve tolerance from 0.00001 to 100 local units.');
 const cursor=/[\s,]*([MLQCZ]|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/y;
 let at=0,last:V2=[0,0],count=0,closed=false;
 const points:V2[]=[],commands:Command[]=[],incoming:number[][]=[];
 let command=0,closing:number[]=[];
 const merge=(...v:number[][])=>[...new Set(v.flat())];
 const remember=(start:number,letter:string)=>{if(traced)commands.push({number:command,letter,start,end:at});};
 const bad=(why:string):never=>{throw Error(why+' (at character '+(at+1)+').');};
 const token=()=>{
  cursor.lastIndex=at;const m=cursor.exec(source);
  if(!m)return bad('Expected absolute M, L, Q, C, Z or a coordinate');
  at=cursor.lastIndex;return m[1];
 };
 const numeric=()=>{
  const n=Number(token());if(!Number.isFinite(n)||Math.abs(n)>10000)return bad('Expected a finite coordinate from -10000 to 10000');
  return n;
 };
 const pair=():V2=>[numeric(),numeric()];
 const near=(a:V2,b:V2)=>Math.hypot(a[0]-b[0],a[1]-b[1])<1e-10;
 const redundant=(a:V2,b:V2,c:V2)=>{
  const ax=b[0]-a[0],ay=b[1]-a[1],bx=c[0]-b[0],by=c[1]-b[1],p=ax*by,q=ay*bx,area=Math.abs(p-q);
  // Remove only forward points; a doubled-back or crossing contour is invalid.
  if(ax*bx+ay*by<=0)return false;
  return area<=8*Number.EPSILON*(Math.abs(p)+Math.abs(q))||
   (area<1e-10&&area/Math.hypot(c[0]-a[0],c[1]-a[1])<=Math.min(1e-8,tolerance*.001));
 };
 const append=(point:V2)=>{
  const last=points.at(-1);
  if(last&&near(point,last))return;
  let tags=traced?[command]:[];
  while(points.length>=2&&redundant(points.at(-2)!,points.at(-1)!,point)){
   points.pop();if(traced)tags=merge(incoming.pop()!,tags);
  }
  if(points.length>outlineVertexLimit)return bad(`Path exceeds ${outlineVertexLimit} sampled vertices; raise curveTolerance or split the contour`);
  points.push(point);if(traced)incoming.push(tags);
 };
 const midpoint=(a:V2,b:V2):V2=>[(a[0]+b[0])*.5,(a[1]+b[1])*.5];
 const distance=(p:V2,a:V2,b:V2)=>{
  const dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;
  const u=den?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/den)):0;
  return Math.hypot(p[0]-a[0]-u*dx,p[1]-a[1]-u*dy);
 };
 const bend=(a:V2,b:V2,c:V2,d:V2|undefined,depth=0)=>{
  const end=d??c;
  if(distance(b,a,end)<=tolerance&&(!d||distance(c,a,end)<=tolerance)){append(end);return;}
  if(depth===15)return bad('Cannot flatten within tolerance; raise curveTolerance');
  const u=midpoint(a,b),v=midpoint(b,c);
  if(d){const w=midpoint(c,d),uv=midpoint(u,v),vw=midpoint(v,w),m=midpoint(uv,vw);bend(a,u,uv,m,depth+1);bend(m,vw,w,d,depth+1);}
  else {const m=midpoint(u,v);bend(a,u,m,undefined,depth+1);bend(m,v,c,undefined,depth+1);}
 };
 while(at<source.length){
  if(/^\s*$/.test(source.slice(at)))break;
  const start=traced?at+(source.slice(at).match(/^[\s,]*/)?.[0].length??0):at,cmd=token();command=count+1;
  if(closed)return bad('Use one contour per string; list holes separately');
  if(count++===0){if(cmd!=='M')return bad('Start the outline with M');last=pair();append(last);remember(start,cmd);continue;}
  if(cmd==='Z'){closed=true;closing=traced?[command]:[];remember(start,cmd);continue;}
  if(cmd==='L'){last=pair();append(last);remember(start,cmd);continue;}
  if(cmd==='Q'||cmd==='C'){
   const b=pair(),c=pair(),d=cmd==='C'?pair():undefined;
   bend(last,b,c,d);last=d??c;remember(start,cmd);continue;
  }
  return bad('Write one explicit L, Q, or C per segment, then close with Z');
 }
 if(!closed)return bad('Close the outline with Z');
 if(points.length>1&&near(points.at(-1)!,points[0])){points.pop();if(traced)closing=incoming.pop()!;}
 // Recheck the seam after dropping a repeated closing point.
 while(points.length>3){
  if(redundant(points.at(-2)!,points.at(-1)!,points[0])){points.pop();if(traced)closing=merge(incoming.pop()!,closing);}
  else if(redundant(points.at(-1)!,points[0],points[1])){points.shift();if(traced){incoming.shift();closing=merge(closing,incoming[0]);}}
  else break;
 }
 if(points.length<3||points.length>outlineVertexLimit)return bad(`Expected 3–${outlineVertexLimit} sampled vertices; change the outline or raise curveTolerance`);
 return {points,commands,edgeCommands:traced?[...incoming.slice(1),closing]:[]};
}
