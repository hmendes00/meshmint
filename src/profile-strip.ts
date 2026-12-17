import {RecipeError} from './compile.js';
import type {Part,V3,MeshFace,FaceSurface} from './types.js';

type AuthoredMesh=Extract<Part,{shape:'mesh'}>;
export type ProfileRow=readonly [position:number,radialExpansion:number,axialOffset:number,material?:string];
export type StripProfile={sides:number;start:number;axis:'x'|'y'|'z';prefix:string;inherit?:'first'|'all';rows:readonly ProfileRow[]};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'DETAIL_PROFILE',path,message,severity:'error'}]);};
const prefix=(x:unknown)=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(x);
function ordered(actual:readonly number[],expected:readonly number[]){
 return actual.length===3&&actual.some((_,shift)=>actual.every((n,i)=>n===expected[(i+shift)%3]));
}
/** Insert shaped cross-sections in a contiguous, ring-authored strip on the same mesh and material slots. */
export function profileStrip(part:Part,options:StripProfile):AuthoredMesh{
 if(part.shape!=='mesh')return fail('$profile.on','Choose an authored mesh with paired ring rows.');
 if(part.faceOps?.length)return fail('$profile.on','Apply the profile before adding face operations.');
 if(part.skin&&'weights' in part.skin)return fail('$profile.on','Explicit vertex weights need a separate transfer after profiling.');
 if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!['sides','start','axis','prefix','rows','inherit'].includes(k)))
  return fail('$profile','Use {sides,start,axis,prefix,rows}.');
 const {sides:n,start,axis,prefix:tag,rows,inherit='first'}=options;
 if(inherit!=='first'&&inherit!=='all')fail('$profile.inherit','Use first or all for inherited explicit face finishes.');
 if(!Number.isInteger(n)||n<3||n>64||!Number.isInteger(start)||start<0||(start+2)*n>part.vertices.length)
  return fail('$profile.start','Choose the first of two complete ordered rings and their common side count.');
 if(!['x','y','z'].includes(axis)||!prefix(tag))return fail('$profile','Use a local axis x/y/z and a short unique face prefix.');
 if(!Array.isArray(rows)||!rows.length||rows.length>16)return fail('$profile.rows','Provide 1–16 profile rows.');
 let previous=0;
 rows.forEach((r,i)=>{
  if(!Array.isArray(r)||r.length<3||r.length>4||r.slice(0,3).some(x=>typeof x!=='number'||!Number.isFinite(x))||
   r[0]<=previous||r[0]>=1||r[1]<=-.95||r[1]>8||Math.abs(r[2])>100||
   (r[3]!==undefined&&(typeof r[3]!=='string'||!r[3].trim())))
   fail('$profile.rows.'+i,'Use [increasing fraction between 0 and 1, radial scale delta, local axial offset, optional material].');
  previous=r[0];
 });
 const a=Array.from({length:n},(_,i)=>start*n+i),b=a.map(i=>i+n);
 const template=a.flatMap((_,i)=>{const j=(i+1)%n;return [[a[i],a[j],b[j]],[a[i],b[j],b[i]]];});
 const first=part.faces.findIndex(f=>ordered(f.vertices,template[0])),old=part.faces.slice(first,first+2*n);
 if(first<0||old.length!==2*n||!old.every((f,i)=>ordered(f.vertices,template[i])))
  return fail('$profile.start','Expected standard, consistently wound contiguous ring-strip triangles.');
 const d=axis==='x'?0:axis==='y'?1:2,vertices:V3[]=[...part.vertices],surfaces:Record<string,FaceSurface>={...part.surfaces};
 const inserted=rows.map(([t,radial,axial])=>{
  const points=a.map((k,i)=>part.vertices[k].map((v,j)=>v+(part.vertices[b[i]][j]-v)*t));
  const mean=[0,1,2].map(j=>points.reduce((s,p)=>s+p[j],0)/n);
  return points.map(p=>vertices.push(p.map((v,j)=>j===d?v+axial:v+(v-mean[j])*radial) as unknown as V3)-1);
 });
 const faceNames=new Set(part.faces.map(f=>f.id)),fresh:MeshFace[]=[],layers=[a,...inserted,b];
 for(let r=0;r<layers.length-1;r++){
  const [p,q]=layers.slice(r,r+2);
  for(let i=0;i<n;i++){
   const j=(i+1)%n;
   for(const [k,indices] of [[0,[p[i],p[j],q[j]]],[1,[p[i],q[j],q[i]]]] as const){
    const orig=old[i*2+k],id=r===0?orig.id:tag+'-'+r+'-'+i+'-'+k;
    if(r>0&&faceNames.has(id))fail('$profile.prefix','A generated profile face already exists: '+id+'.');
    const mat=rows[r]?.[3]??(r===0||inherit==='all'?part.surfaces?.[orig.id]:undefined);
    if(mat)surfaces[id]=mat;
    fresh.push({id,vertices:indices});
   }
  }
 }
 return {...part,vertices,faces:[...part.faces.slice(0,first),...fresh,...part.faces.slice(first+2*n)],surfaces};
}
