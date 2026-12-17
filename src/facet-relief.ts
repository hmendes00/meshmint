import {RecipeError} from './compile.js';
import {polygon} from './geometry.js';
import type {Part,V2,V3,MeshFace,FaceSurface} from './types.js';

export type ReliefRing = readonly [inset:number,z:number,material?:string];
export type FacetRelief = {
 id:string; outline:readonly V2[]; peak:V3|number; root:number; rim?:number;
 rings?:readonly ReliefRing[]; material:string; sides?:string;
 /** Sparse overrides: edge index i joins input vertices i and (i+1)%n, in either winding. */
 facets?:Readonly<Record<number,string>>;
};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'FACET_RELIEF',path:'$relief'+path,message,severity:'error'}]);};
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=10000;
const label=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,39}$/.test(v);
const area=(a:V2,b:V2,c:V2)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function interiorPivot(p:readonly V2[]):V2|undefined{
 const xs=p.map(v=>v[0]),ys=p.map(v=>v[1]);
 const xl=Math.min(...xs),xr=Math.max(...xs),yl=Math.min(...ys),yr=Math.max(...ys);
 let k:V2[]=[[xl,yl],[xr,yl],[xr,yr],[xl,yr]];
 // Visibility kernel = intersection of the inward half planes, with a small
 // strict inset so the generated center never grazes a reflex corner.
 for(let i=0;i<p.length&&k.length>=3;i++){
  const u=p[i],v=p[(i+1)%p.length],dist=(q:V2)=>area(u,v,q)-2e-9,inside:V2[]=[];
  for(let j=0;j<k.length;j++){
   const a=k[j],b=k[(j+1)%k.length],h=dist(a),l=dist(b);
   if(h>=0)inside.push(a);
   if((h>=0)!==(l>=0)){const t=h/(h-l);inside.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}
  }
  k=inside;
 }
 if(k.length<3)return undefined;
 return [k.reduce((s,v)=>s+v[0],0)/k.length,k.reduce((s,v)=>s+v[1],0)/k.length];
}

/** A closed, flat-shaded rock or carved relief. Its XY outline stays exact as depth changes.
 * Rings contract toward one visible interior peak; triangulation and hard normals come from the mesh. */
export function facetRelief(input:FacetRelief):Extract<Part,{shape:'mesh'}>{
 if(!input||typeof input!=='object'||Array.isArray(input)||
  Object.keys(input).some(k=>!['id','outline','peak','root','rim','rings','material','sides','facets'].includes(k)))
  return fail('','Use {id,outline,peak,root,rim?,rings?,material,sides?,facets?}.');
 const {id,outline,peak,root,rim=0,rings=[],material,sides=material,facets={}}=input;
 for(const [k,v] of Object.entries({id,material,sides}))if(!label(v))fail('.'+k,'Use a short stable ID.');
 if(!Array.isArray(outline)||outline.length<3||outline.length>64)return fail('.outline','Use 3–64 XY points.');
 outline.forEach((p,i)=>{if(!Array.isArray(p)||p.length!==2||!finite(p[0])||!finite(p[1]))fail('.outline.'+i,'Use two finite XY coordinates within ±10000.');});
 const explicit=Array.isArray(peak);
 if(explicit?(peak.length!==3||!finite(peak[0])||!finite(peak[1])||!finite(peak[2])):!finite(peak))
   return fail('.peak','Use [x,y,z] or just a finite Z to place the peak automatically.');
 const zPeak:number=typeof peak==='number'?peak:peak[2];
 if(!finite(root)||!finite(rim)||rim-root<.00001||zPeak-rim<.00001)return fail('.root','Keep the back (root) below the rim and the peak in front.');
 if(!Array.isArray(rings)||rings.length>8)return fail('.rings','Use up to eight [inset fraction,z,optional material] rows.');
 let last=0;
 rings.forEach((r,i)=>{
  if(!Array.isArray(r)||r.length<2||r.length>3||!finite(r[0])||!finite(r[1])||
     r[0]-last<.00001||1-r[0]<.00001||r[1]-root<.00001||r[1]>zPeak||(r[2]!==undefined&&!label(r[2])))
   fail('.rings.'+i,'Increase inset fractions from 0 to 1, and keep depth above root and at or behind peak.');
  last=r[0];
 });
 const n=outline.length;
 if(!facets||typeof facets!=='object'||Array.isArray(facets))return fail('.facets','Use edge-indexed material overrides.');
 for(const [key,v] of Object.entries(facets))if(!/^(0|[1-9][0-9]*)$/.test(key)||+key>=n||!label(v))
  fail('.facets.'+key,'Choose an existing outline edge and a palette ID.');
 let simple;
 try{simple=polygon(outline);}catch(err){return fail('.outline',err instanceof Error?err.message:'Use a simple outline.');}
 const {p,ears}=simple, forward=p[0]===outline[0];
 const center=typeof peak==='number'?interiorPivot(p):[peak[0],peak[1]] as V2;
 if(!center)return fail('.peak','This silhouette has no visible center. Split it into two masses.');
 for(let i=0;i<n;i++)if(area(p[i],p[(i+1)%n],center)<=1e-9)
  fail('.peak','Peak must see every edge without crossing the silhouette. Move it or split into two masses.');
 const vertices:V3[]=p.map(([x,y])=>[x,y,root]);
 const rows:readonly ReliefRing[]=[[0,rim],...rings];
 for(const [f,z] of rows)for(const [x,y] of p)vertices.push([x+(center[0]-x)*f,y+(center[1]-y)*f,z]);
 const apex=vertices.push([center[0],center[1],zPeak])-1, faces:MeshFace[]=[],surfaces:Record<string,FaceSurface>={};
 function add(id:string,vertices:number[],value:string){
  faces.push({id,vertices});if(value!==material)surfaces[id]=value;
 }
 for(const [i,[a,b,c]] of ears.entries())add('back-'+i,[c,b,a],sides);
 for(let i=0;i<n;i++){
  const j=(i+1)%n,e=forward?i:(n-2-i+n)%n;
  add('side-'+e+'-a',[i,j,n+j],sides);add('side-'+e+'-b',[i,n+j,n+i],sides);
  for(let k=1;k<rows.length;k++){
   const a=k*n+i,b=k*n+j,c=(k+1)*n+i,d=(k+1)*n+j,m=rows[k][2]??facets[e]??material;
   add('band-'+k+'-'+e+'-a',[a,b,d],m);add('band-'+k+'-'+e+'-b',[a,d,c],m);
  }
  add('peak-'+e,[(rows.length)*n+i,(rows.length)*n+j,apex],facets[e]??material);
 }
 return {id,shape:'mesh',vertices,faces,material,surfaces};
}
