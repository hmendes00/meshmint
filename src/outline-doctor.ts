import {cleanExtrudeLoop,GeometryError,outlineEdgesIntersect,outlineEpsilon,outlineTurn,triangles} from './geometry.js';
import {outlineVertexLimit,traceOutlinePath} from './outline-path.js';
import type {Shape,V2} from './types.js';
import {outcome,type Unchecked} from './outcome.js';

const maxIssues=64;
type Ring={field:string;points:readonly V2[];pointIds:number[];edges:{from:number;to:number;commandNumbers:number[]}[];commands:ReturnType<typeof traceOutlinePath>['commands']};
type Issue={kind:string;message:string;edges?:{field:string;edge:number}[]};
const arr=(x:unknown):x is unknown[]=>Array.isArray(x);
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!arr(x);
const esc=(s:string)=>s.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'})[c]!);
const num=(x:number)=>Number(x.toFixed(5));
function ring(raw:unknown,field:string,tolerance:number):Ring{
 const trace=typeof raw==='string'?traceOutlinePath(raw,tolerance):undefined;
 const points=trace?.points??raw;
 if(!arr(points)||points.length<3||points.length>outlineVertexLimit||points.some(a=>!arr(a)||a.length!==2||a.some(x=>typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>10000)))
  throw Error(field+': provide 3–512 finite XY points within ±10,000, or an absolute M/L/Q/C/Z path.');
 const original=points as unknown as V2[],clean=cleanExtrudeLoop(original);
 const edges=clean.source.map((from,i)=>{
  const to=clean.source[(i+1)%clean.source.length],tags:number[]=[];
  if(trace)for(let j=from;j!==to;j=(j+1)%original.length)tags.push(...trace.edgeCommands[j]);
  return {from,to,commandNumbers:[...new Set(tags)]};
 });
 return {field,points:clean.points,pointIds:clean.source,edges,commands:trace?.commands??[]};
}
export function outlineDoctor(recipe:unknown,selector:string){
 if(!obj(recipe)||!arr(recipe.parts)||typeof selector!=='string'||!selector||selector.length>512)throw Error('Provide a recipe and a part ID or exact group/part path.');
 const found:{node:Record<string,unknown>;path:string}[]=[];
 const scene:{node:unknown;prefix:string}[]=recipe.parts.map(node=>({node,prefix:''}));
 let visited=0;
 while(scene.length){
  if(++visited>100000)throw Error('Too many part nodes.');
  const {node,prefix}=scene.pop()!;
  if(!obj(node)||typeof node.id!=='string')continue;
  const path=prefix+node.id;
  if(path===selector||(!selector.includes('/')&&node.id===selector))found.push({node,path});
  if(arr(node.parts))for(const child of node.parts)scene.push({node:child,prefix:path+'/'});
 }
 if(found.length!==1)throw Error(found.length?'Ambiguous part selector; use a full group/part path.':'No part matches '+selector+'.');
 const {node,path}=found[0];
 if(node.shape!=='extrude')throw Error(path+' is not an extrusion.');
 const tolerance=node.curveTolerance??.002;
 if(typeof tolerance!=='number'||!Number.isFinite(tolerance)||tolerance<.00001||tolerance>100)throw Error('Use curve tolerance from 0.00001 to 100 local units.');
 const holes=node.holes??[];
 if(!arr(holes)||holes.length>16)throw Error('Use at most 16 holes.');
 const holeRings=holes.map((h,i)=>ring(h,'holes.'+i,tolerance));
 if(holeRings.reduce((n,r)=>n+r.points.length,0)>1024)throw Error('Use at most 1,024 sampled hole vertices.');
 const rings=[ring(node.outline,'outline',tolerance),...holeRings];
 let issueCount=0;const issues:Issue[]=[];
 const add=(issue:Issue)=>{issueCount++;if(issues.length<maxIssues)issues.push(issue);};
 const hit=(a:Ring,i:number,b:Ring,j:number)=>outlineEdgesIntersect(a.points[i],a.points[(i+1)%a.points.length],b.points[j],b.points[(j+1)%b.points.length]);
 const edge=(r:Ring,edge:number)=>({field:r.field,edge});
 for(const [ri,r] of rings.entries()){
  const p=r.points,n=p.length;
  for(let i=0;i<n;i++){
   const prior=(i+n-1)%n,next=(i+1)%n;
   if(Math.hypot(p[i][0]-p[next][0],p[i][1]-p[next][1])<outlineEpsilon)
    add({kind:'repeat',message:'Remove the repeated vertex.',edges:[edge(r,i)]});
   if(Math.abs(outlineTurn(p[prior],p[i],p[next]))<outlineEpsilon)
    add({kind:'collinear',message:'Remove the middle vertex or untangle the doubled-back contour.',edges:[edge(r,prior),edge(r,i)]});
   for(let j=i+2;j<n;j++)if(!(i===0&&j===n-1)&&hit(r,i,r,j))
    add({kind:'crossing',message:'These edges cross or touch. Reshape either source segment to leave a gap.',edges:[edge(r,i),edge(r,j)]});
   for(let k=ri+1;k<rings.length;k++)for(let j=0;j<rings[k].points.length;j++)if(hit(r,i,rings[k],j))
    add({kind:'contour-contact',message:'Contours must not cross or touch.',edges:[edge(r,i),edge(rings[k],j)]});
  }
 }
 // The compiler's actual triangulation also catches nesting, containment, and degenerate caps.
 let rejected=false;
 try{triangles({shape:'extrude',outline:rings[0].points,holes:rings.slice(1).map(r=>r.points),depth:1} as Shape);}
 catch(e){rejected=true;if(!issueCount)add({kind:'geometry',message:(e instanceof GeometryError?e.field+': ':'')+(e instanceof Error?e.message:'Invalid contour.')});}
 // With issues already listed, a triangulation failure is usually the same problem; say it may not be.
 const unchecked:Unchecked[]=[{area:'mesh-and-recipe',reason:'Only the local XY contour and holes were checked, not the full mesh or recipe.',enable:'inspect'},
  ...(rejected&&issueCount&&!issues.some(v=>v.kind==='geometry')?[{area:'triangulation-cause',reason:'The compiler also rejected this contour. Fix the listed issues and rerun: the rejection may have another cause.'}]:[])];
 const report={...outcome({ok:issueCount===0,checked:['repeated-vertices','collinear-vertices','self-crossing','contour-contact','triangulation'],unchecked}),
  part:path,tolerance,scope:'local XY contour and holes, not full mesh or recipe validation',issueCount,truncated:issueCount>issues.length,issues,rings};
 const pts=rings.flatMap(r=>r.points),xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
 const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
 const s=460/Math.max(maxX-minX,maxY-minY,1e-8);
 const x=(a:V2)=>num(100+(a[0]-minX)*s+(460-(maxX-minX)*s)/2);
 const y=(a:V2)=>num(102+(maxY-a[1])*s+(460-(maxY-minY)*s)/2);
 const flagged=new Map<string,{r:Ring;i:number}>();
 for(const v of issues)for(const e of v.edges??[])flagged.set(e.field+':'+e.edge,{r:rings.find(r=>r.field===e.field)!,i:e.edge});
 const highlighted=[...flagged.values()].map(({r,i},row)=>{
  const a=r.points[i],b=r.points[(i+1)%r.points.length],ed=r.edges[i], label=r.field+' e'+i+' '+(ed.commandNumbers.length?ed.commandNumbers.map(n=>r.commands[n-1].letter+n).join('/'):'v'+ed.from+'→v'+ed.to);
  const listed=row<18;
  const tag=listed?String(row+1):'';
  return '<line x1="'+x(a)+'" y1="'+y(a)+'" x2="'+x(b)+'" y2="'+y(b)+'" stroke="#c0372a" stroke-width="4"><title>'+esc(label)+'</title></line>'
    +(listed?'<circle cx="'+num((x(a)+x(b))/2)+'" cy="'+num((y(a)+y(b))/2)+'" r="9" fill="#c0372a"/><text x="'+num((x(a)+x(b))/2)+'" y="'+num((y(a)+y(b))/2+3.5)+'" fill="white" text-anchor="middle" font-size="9">'+tag+'</text>':'');
 });
 const key=[...flagged.values()].slice(0,18).map(({r,i},j)=>{
  const ed=r.edges[i], str=ed.commandNumbers.length?ed.commandNumbers.map(n=>r.commands[n-1].letter+n).join(', '):'v'+ed.from+' → v'+ed.to;
  return '<text x="598" y="'+(113+j*22)+'">'+esc((j+1)+'. '+r.field+' e'+i+' · '+str.slice(0,46))+'</text>';
 }).join('');
 const label=report.ok?'Contour passed':' '+issueCount+' conflict'+(issueCount===1?'':'s')+(report.truncated?' (first 64 shown)':'')+(flagged.size>18?' · legend lists 18 of '+flagged.size+' edges':'');
 return {report,svg:'<svg xmlns="http://www.w3.org/2000/svg" width="940" height="620" viewBox="0 0 940 620"><rect width="940" height="620" fill="#f4eddf"/><g font-family="monospace" font-size="12" fill="#2f2b21"><text x="24" y="38" font-size="24">Outline doctor</text><text x="25" y="66">'+esc(path.slice(0,110)+' • '+label)+'</text><rect x="24" y="86" width="550" height="493" fill="#fcf8ef" rx="8"/>'+rings.map(r=>'<polygon points="'+r.points.map(p=>x(p)+','+y(p)).join(' ')+'" fill="none" stroke="#655a47" stroke-width="1.6"/>').join('')+highlighted.join('')+key+'<text x="25" y="602">Local XY, +Y up · highlighted segments are the compiler-flattened edges</text></g></svg>\n'};
}
