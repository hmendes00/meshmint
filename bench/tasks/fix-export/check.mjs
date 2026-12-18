// fix-export: read from the delivered GLB alone, against the grader's own build of the shipped mailbox.
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {check,glbTriangles,glbPrimitives,boundsOf,silhouette,iou} from '../../lib.mjs';
import {linear,triArea} from '../../none.mjs';
import {shipped,COLORS} from './model.mjs';
const FRAMES={z:[-0.25,-0.05,0.25,1.35],x:[-0.35,-0.05,0.35,1.35],y:[-0.3,-0.3,0.3,0.3]};
export async function grade(dir){
 let bytes,tris,json,prims;
 try{bytes=await readFile(join(dir,'out/mailbox.glb'));({json,tris}=glbTriangles(bytes));({prims}=glbPrimitives(bytes));}
 catch(e){return [check('reads',false,e.message)];}
 const ref=shipped(),b=boundsOf(tris),rb=boundsOf(ref);
 const size=b.size.every((x,k)=>Math.abs(x-rb.size[k])<=0.01*rb.size[k]);
 // Normals: present on every primitive, unit length, and on the same side as the winding (world space).
 let missing=0,notUnit=0,against=0,faces=0,degenerate=0;
 for(const p of prims){
  const m=p.matrix,P=p.attr.POSITION,N=p.attr.NORMAL;if(!N){missing++;continue;}
  for(let i=0;i<N.length;i+=3)if(Math.abs(Math.hypot(N[i],N[i+1],N[i+2])-1)>0.01)notUnit++;
  const w=k=>[0,1,2].map(r=>m[r]*P[k*3]+m[4+r]*P[k*3+1]+m[8+r]*P[k*3+2]+m[12+r]),n=k=>[0,1,2].map(r=>m[r]*N[k*3]+m[4+r]*N[k*3+1]+m[8+r]*N[k*3+2]);
  for(let t=0;t+2<p.indices.length;t+=3){
   const ix=p.indices.slice(t,t+3),[a,bb,c]=ix.map(w),u=bb.map((x,k)=>x-a[k]),v=c.map((x,k)=>x-a[k]);
   const f=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];if(Math.hypot(...f)<1e-12)continue;
   faces++;const s=ix.map(n).reduce((q,x)=>q.map((y,k)=>y+x[k]),[0,0,0]);if(s[0]*f[0]+s[1]*f[1]+s[2]*f[2]<=0)against++;
  }
 }
 for(const t of tris)if(triArea(t.v)<1e-8)degenerate++;
 const looks=Object.entries(FRAMES).map(([ax,f])=>[ax,iou(silhouette(ref,ax,f),silhouette(tris,ax,f))]);
 // Materials: the same names and colours, each covering the same surface area as on the shipped mailbox.
 const area=(list,name)=>list.reduce((s,t)=>s+(name(t)===undefined?0:triArea(t.v)),0),bad=[];
 const nameOf=t=>json.materials?.[t.material]?.name;
 for(const [n,hex] of Object.entries(COLORS)){
  const mat=json.materials?.find(m=>m.name===n),c=mat?.pbrMetallicRoughness?.baseColorFactor??[1,1,1];
  if(!mat){bad.push(n+' missing');continue;}
  if(linear(hex).some((x,k)=>Math.abs(x-c[k])>0.002))bad.push(n+' colour changed');
  const a=tris.filter(t=>nameOf(t)===n).reduce((s,t)=>s+triArea(t.v),0),r=ref.filter(t=>t.material===n).reduce((s,t)=>s+triArea(t.v),0);
  if(Math.abs(a-r)>0.02*r)bad.push(n+' covers '+a.toFixed(4)+' m² (want '+r.toFixed(4)+')');
 }
 const stray=tris.filter(t=>!COLORS[nameOf(t)]).length;if(stray)bad.push(stray+' triangles without one of the four materials');
 return [
  check('reads',true),
  check('meters',size,'size '+b.size.map(x=>x.toFixed(3)).join(' x ')+' (want '+rb.size.map(x=>x.toFixed(3)).join(' x ')+')'),
  check('grounded',Math.abs(b.min[1])<=0.002,'lowest point '+b.min[1].toFixed(4)),
  check('pivot',Math.abs(b.min[0]+b.max[0])/2<=0.005&&Math.abs(b.min[2]+b.max[2])/2<=0.005,'footprint centre at X '+((b.min[0]+b.max[0])/2).toFixed(4)+', Z '+((b.min[2]+b.max[2])/2).toFixed(4)),
  check('normals',!missing&&!notUnit&&faces>0&&against<=0.02*faces,missing?missing+' primitives without normals':notUnit?notUnit+' normals not unit length':against+' of '+faces+' faces have normals against their winding'),
  check('no-degenerate',!degenerate,degenerate+' zero-area triangles'),
  check('same-look',looks.every(([,x])=>x>=0.97),looks.map(([a,x])=>a+' '+x.toFixed(3)).join(', ')),
  check('materials',!bad.length,bad.join('; ')||undefined),
 ];
}
