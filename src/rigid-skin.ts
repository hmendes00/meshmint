import {RecipeError,type Compiled,type Instance,type Mesh,type Node} from './compile.js';
import {link,type Skin} from './skin.js';
import {cross,dot,minus,plus,times,unit,zero} from './geometry.js';
import type {V3} from './types.js';

const fail=(m:string):never=>{throw new RecipeError([{code:'BATCH',path:'$batch.rigidSkin',message:m,severity:'error'}]);};
const identity=(v:V3)=>v;
const frame=(w:Instance['world'])=>{
 const o=w(zero);return {o,x:minus(w([1,0,0]),o),y:minus(w([0,1,0]),o),z:minus(w([0,0,1]),o)};
};
const read=(data:Float32Array,i:number):V3=>[data[i],data[i+1],data[i+2]];
function bind(m:Mesh,w:Instance['world'],slot:number):Mesh{
 const {x,y,z}=frame(w),cx=cross(y,z),cy=cross(z,x),cz=cross(x,y),det=dot(x,cx);
 if(!Number.isFinite(det)||Math.abs(det)<1e-20)return fail('Cannot bake geometry with a singular rest transform.');
 const sign=det<0?-1:1;
 const p=new Float32Array(m.positions.length),n=new Float32Array(p.length),tangent=m.tangents?new Float32Array(m.tangents.length):undefined;
 const ji=new Uint8Array(p.length/3*4),jw=new Float32Array(ji.length);
 const lin=(a:V3,b:V3,c:V3,v:V3)=>plus(plus(times(a,v[0]),times(b,v[1])),times(c,v[2]));
 for(let i=0;i<p.length;i+=3){
  const j=i/3*4,N=unit(times(lin(cx,cy,cz,read(m.normals,i)),sign));
  p.set(w(read(m.positions,i)),i);n.set(N,i);ji[j]=slot;jw[j]=1;
  if(tangent&&m.tangents){
   const src=lin(x,y,z,read(m.tangents,j)),projected=minus(src,times(N,dot(src,N)));
   const T=Math.hypot(...projected)>1e-16?unit(projected):unit(cross(Math.abs(N[1])<.9?[0,1,0]:[1,0,0],N));
   tangent.set([...T,m.tangents[j+3]*sign],j);
  }
 }
 const indices=m.indices.slice();
 if(sign<0)for(let i=0;i<indices.length;i+=3)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
 const {topology:_t,...rest}=m;
 return {...rest,positions:p,normals:n,indices,jointIndices:ji,jointWeights:jw,compactWeights:true,...(tangent?{tangents:tangent}:{})};
}
/** Convert selected rigid mesh instances into one-weight binds on their existing
 * motion owners. Sources, instance records, animation channels and sockets stay intact. */
export function bindRigidSpaces(s:Compiled,included:(n:number)=>boolean){
 if(s.skins.length)return fail('Opt-in rigid skin batching needs an unskinned source; batch existing skins separately.');
 const nodes=s.nodes.map(n=>({...n,children:[...n.children]})),meshes=[...s.meshes],roots=[...s.roots];
 const parents=new Map<number,number>(),world:Instance['world'][]=[];
 for(const [i,n] of nodes.entries())for(const c of n.children)parents.set(c,i);
 const walk=(i:number,p:Instance['world'])=>{
  const w=link(nodes[i],p);world[i]=w;for(const c of nodes[i].children)walk(c,w);
 };for(const r of roots)walk(r,identity);
 const animated=new Set(s.clips.flatMap(c=>c.channels.map(t=>t.node)));
 const scaled=new Set(s.clips.flatMap(c=>c.channels.filter(t=>t.path==='scale').map(t=>t.node)));
 const picked:{node:number;owner:number;mesh:number}[]=[];
 let root:number|undefined;
 const jointSet=new Set<number>();
 for(const [i,n] of nodes.entries()){
  if(n.mesh===undefined||!included(i))continue;
  const m=meshes[n.mesh],slots=m.triangleMaterials??[m.material];
  for(const material of slots)if(s.materials[material].alphaMode==='BLEND')return fail('Exclude translucent parts; combining authored sort groups would change transparency.');
  const path=[i];for(let p=parents.get(i);p!==undefined;p=parents.get(p))path.push(p);
  const r=path.at(-1)!;
  if(root!==undefined&&root!==r)return fail('Place included parts in one named character root, or exclude other roots.');
  root=r;
  const owner=path.find(x=>animated.has(x))??r;
  for(const j of path.slice(path.indexOf(owner)))jointSet.add(j);
  picked.push({node:i,owner,mesh:n.mesh});
 }
 if(!picked.length||root===undefined)return fail('Choose at least one eligible rigid mesh.');
 const joints=[...jointSet].sort((a,b)=>a-b);
 if(joints.length>64)return fail('The portable profile supports up to 64 joints including transform ancestors.');
 const inverse:number[]=[];
 for(const j of joints){
  const n=nodes[j];
  if(scaled.has(j)||n.scale.some(x=>Math.abs(x-1)>1e-6))
   return fail('Use rotation/translation-only motion owners with unit rest scale: '+n.name+'. Bake or exclude scaled motion first.');
  const {o,x,y,z}=frame(world[j]);
  inverse.push(x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,o),-dot(y,o),-dot(z,o),1);
 }
 const used=new Set(nodes.flatMap(n=>[n.name,n.exportName].filter(Boolean)));
 const slots=new Map(joints.map((j,i)=>[j,i])),parts:string[]=[];
 let verts=0,nb=0;
 for(const q of picked){
  const source=nodes[q.node],m=bind(meshes[q.mesh],world[q.node],slots.get(q.owner)!);
  let name:string;do{name='meshmint-rigid-bind-'+nb++;}while(used.has(name));
  used.add(name);parts.push(source.name);verts+=m.positions.length/3;
  const n:Node={name,translation:zero,rotation:[0,0,0,1],scale:[1,1,1],children:[],mesh:meshes.push(m)-1,skin:0,
   extras:{meshmint:{kind:'rigid-bind',sourceNodes:[source.name]}}};
  roots.push(nodes.push(n)-1);delete source.mesh;
 }
 const skin:Skin={name:'MeshMint rigid spaces',skeleton:root,joints,inverse:Float32Array.from(inverse),parts,vertices:verts,blendedVertices:0,maxInfluences:1};
 return {scene:{...s,nodes,roots,meshes,skins:[skin]},report:{convertedParts:picked.length,owners:new Set(picked.map(p=>p.owner)).size,joints:joints.length,maxInfluences:1}};
}
