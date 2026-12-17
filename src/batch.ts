import {compileAsync} from './compile-async.js';
import {RecipeError,type Compiled,type Mesh,type Node} from './compile.js';
import {cross,dot,minus,plus,rotate,mul,times,unit,zero} from './geometry.js';
import {makeGLB} from './glb.js';
import {bindRigidSpaces} from './rigid-skin.js';
import {flatPalette} from './flat-palette.js';
import {mappedAtlas,type AtlasCodec} from './mapped-atlas.js';
import type {Recipe,V3} from './types.js';
import {outcome} from './outcome.js';

export type BatchOptions = {
 /** Scene is for single assets. Root preserves separate root-level assemblies. */
 scope?:'scene'|'root';
 /** Merge flat opaque PBR swatches before motion-space batching. */
 palette?:boolean;
 /** Fuse draw submissions only when weights use the exact same skin. */
 skinned?:boolean;
 /** Bake eligible rigid motion spaces into one-weight skin draws. */
 rigidSkin?:boolean;
 /** Also atlas untextured opaque skinned surfaces; requires skinned:true and implies palette. */
 skinPalette?:boolean;
 /** Share compatible opaque PNG material sets. TS callers provide a PNG codec. */
 textureAtlas?:boolean;
 /** Optional engine draw budget for the result, not the editable source. */
 maxPrimitives?:number;
 /** Final triangle cap; never exceeds a provided recipe triangle budget. */
 maxTriangles?:number;
 /** Preserve original rendering nodes in these subtrees. */
 exclude?:readonly string[];
 /** Limit the size of one batch. Split rather than exceed this vertex count. */
 maxVertices?:number;
 /** Export byte cap. Defaults to the recipe byte budget. */
 maxBytes?:number;
};
type RecordPart={node:number;original:Mesh;indices:number[];material:number;vertices:number;path:number[]};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'BATCH',path,message,severity:'error'}]);};
const p3=(a:ArrayLike<number>,i:number,stride=3):V3=>[a[i*stride],a[i*stride+1],a[i*stride+2]];
const local=(n:Node,p:V3)=>plus(n.translation,rotate(mul(p,n.scale),n.rotation));
const alphaBlend=(s:Compiled,m:number)=>s.materials[m].alphaMode==='BLEND';
function bins(m:Mesh){
 const out=new Map<number,number[]>();
 for(let i=0;i<m.indices.length/3;i++){
  const material=m.triangleMaterials?.[i]??m.material;
  let list=out.get(material);if(!list){list=[];out.set(material,list);}
  list.push(m.indices[3*i],m.indices[3*i+1],m.indices[3*i+2]);
 }
 return out;
}
function metrics(nodes:readonly Node[],meshes:readonly Mesh[]){
 let primitives=0,triangles=0,renderNodes=0,expandedVertices=0;
 for(const n of nodes)if(n.mesh!==undefined){
  const m=meshes[n.mesh];
  primitives+=m.triangleMaterials?new Set(m.triangleMaterials).size:1;
  triangles+=m.indices.length/3;renderNodes++;expandedVertices+=m.positions.length/3;
 }
 return {primitives,triangles,renderNodes,expandedVertices,meshBuffers:meshes.length};
}
// Open sheets batch only with open sheets, so the merged mesh can keep its surface flag.
const attrKey=(m:Mesh)=>[!!m.uvs,!!m.uvs2,!!m.tangents,!!m.compactUV,!!m.compactWeights].join(',')+(m.surface?',open':'');
function combine(name:string,group:RecordPart[],nodes:Node[]):Mesh{
 const m=group[0].original,material=group[0].material,positions:number[]=[],normals:number[]=[],uv:number[]=[],uv2:number[]=[],tangents:number[]=[],indices:number[]=[],joints:number[]=[],weights:number[]=[];
 const skinned=!!m.jointWeights;
 for(const o of group){
  const transform=(v:V3)=>o.path.reduce((p,i)=>local(nodes[i],p),v);
  const origin=transform(zero),x=minus(transform([1,0,0]),origin),y=minus(transform([0,1,0]),origin),z=minus(transform([0,0,1]),origin);
  const cx=cross(y,z),cy=cross(z,x),cz=cross(x,y),det=dot(x,cx);
  if(!Number.isFinite(det)||Math.abs(det)<=1e-24)throw Error('A batch part has a singular transform.');
  const sign=det<0?-1:1,direction=(v:V3)=>plus(plus(times(x,v[0]),times(y,v[1])),times(z,v[2]));
  const normal=(v:V3)=>unit(times(plus(plus(times(cx,v[0]),times(cy,v[1])),times(cz,v[2])),sign));
  const src=o.original,lookup=new Map<number,number>();
  const idx=(i:number)=>{
   const old=lookup.get(i);if(old!==undefined)return old;
   const next=positions.length/3,p=skinned?p3(src.positions,i):transform(p3(src.positions,i)),n=skinned?p3(src.normals,i):normal(p3(src.normals,i));
   if([...p,...n].some(x=>!Number.isFinite(x)))throw Error('Batching produces non-finite geometry.');
   positions.push(...p);normals.push(...n);
   if(src.uvs)uv.push(src.uvs[i*2],src.uvs[i*2+1]);
   if(src.uvs2)uv2.push(src.uvs2[i*2],src.uvs2[i*2+1]);
   if(skinned){joints.push(...src.jointIndices!.subarray(i*4,i*4+4));weights.push(...src.jointWeights!.subarray(i*4,i*4+4));}
   if(src.tangents&&skinned)tangents.push(...src.tangents.subarray(i*4,i*4+4));
   else if(src.tangents){
    const t=direction(p3(src.tangents,i,4)),dp=minus(t,times(n,dot(n,t))),v=Math.hypot(...dp)>1e-16?unit(dp):unit(cross(Math.abs(n[1])<.9?[0,1,0]:[1,0,0],n));
    tangents.push(...v,src.tangents[i*4+3]*sign);
   }
   lookup.set(i,next);return next;
  };
  for(let j=0;j<o.indices.length;j+=3){
   const a=idx(o.indices[j]),b=idx(o.indices[j+1]),c=idx(o.indices[j+2]);
   indices.push(a,...(sign>0?[b,c]:[c,b]));
  }
 }
 return {name,material,positions:Float32Array.from(positions),normals:Float32Array.from(normals),
  indices:positions.length/3>65535?Uint32Array.from(indices):Uint16Array.from(indices),
  ...(skinned?{jointIndices:Uint8Array.from(joints),jointWeights:Float32Array.from(weights)}:{}),
  ...(m.compactWeights?{compactWeights:true}:{}),...(m.uvs?{uvs:Float32Array.from(uv)}:{}),...(m.compactUV?{compactUV:true}:{}),...(m.uvs2?{uvs2:Float32Array.from(uv2)}:{}),...(m.tangents?{tangents:Float32Array.from(tangents)}:{}),...(m.surface?{surface:m.surface}:{})};
}
/** Collapse same-material rigid primitives in each motion space. Metadata and animation targets stay put. */
export function batchScene(original:Compiled,options:BatchOptions={},codec?:AtlasCodec){
 if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!['scope','exclude','maxVertices','maxBytes','maxPrimitives','maxTriangles','palette','skinned','rigidSkin','skinPalette','textureAtlas'].includes(k)))
  return fail('$batch','Use {scope?,exclude?,maxVertices?,maxBytes?,maxPrimitives?,maxTriangles?,palette?,skinned?,rigidSkin?,skinPalette?,textureAtlas?}.');
 const {scope='scene',exclude=[],maxVertices=65535,maxBytes=original.recipe.budget?.bytes,maxPrimitives,maxTriangles,palette=false,skinned=false,skinPalette=false,textureAtlas=false,rigidSkin=false}=options;
 if(typeof rigidSkin!=='boolean'||(rigidSkin&&(scope!=='scene'||skinned||skinPalette)))
  return fail('$batch.rigidSkin','Use true with scene scope and no existing-skin batching options.');
 const emitSkinned=skinned||rigidSkin;
 if(typeof textureAtlas!=='boolean')return fail('$batch.textureAtlas','Use true to share compatible opaque PNGs.');
 if(textureAtlas&&(typeof codec?.encode!=='function'||typeof codec?.decode!=='function'))return fail('$batch.textureAtlas','Pass a PNG codec with decode and encode callbacks, or use the CLI.');
 if(typeof skinPalette!=='boolean'||(skinPalette&&!skinned))return fail('$batch.skinPalette','Set skinned:true when opting into skinPalette:true.');
 if(typeof skinned!=='boolean')return fail('$batch.skinned','Use true to opt into same-skeleton draw consolidation.');
 if(maxPrimitives!==undefined&&(!Number.isSafeInteger(maxPrimitives)||maxPrimitives<1))return fail('$batch.maxPrimitives','Use a positive whole number.');
 if(maxTriangles!==undefined&&(!Number.isSafeInteger(maxTriangles)||maxTriangles<1))return fail('$batch.maxTriangles','Use a positive whole number.');
 const triangleCap=Math.min(maxTriangles??Infinity,original.recipe.budget?.triangles??Infinity);
 if(typeof palette!=='boolean')return fail('$batch.palette','Use true to opt into flat PBR palette batching.');
 if(maxBytes!==undefined&&(!Number.isSafeInteger(maxBytes)||maxBytes<=0))return fail('$batch.maxBytes','Use a positive whole number of bytes.');
 if(scope!=='scene'&&scope!=='root')return fail('$batch.scope','Choose scene or root.');
 if(!Number.isInteger(maxVertices)||maxVertices<3||maxVertices>65535)return fail('$batch.maxVertices','Use a whole number from 3 to 65,535.');
 if(!Array.isArray(exclude)||exclude.length>1024||new Set(exclude).size!==exclude.length||
  exclude.some(x=>typeof x!=='string'||!original.nodes.some(n=>n.name===x)))
  return fail('$batch.exclude','List distinct existing node IDs to preserve as separate objects.');
 const blocked=new Set(exclude),animated=new Set(original.clips.flatMap(c=>c.channels.map(q=>q.node))),parents=new Map<number,number>();
 original.nodes.forEach((n,i)=>n.children.forEach(c=>parents.set(c,i)));
 function ancestryOf(i:number){const ancestry=[i];for(let j=parents.get(i);j!==undefined;j=parents.get(j))ancestry.push(j);return ancestry;}
 const isExcluded=(i:number)=>ancestryOf(i).some(j=>blocked.has(original.nodes[j].name));
 const atlas=palette||skinPalette?flatPalette(original,i=>!isExcluded(i),skinPalette):undefined;
 const mapped=textureAtlas?mappedAtlas(atlas?.scene??original,i=>!isExcluded(i)&&(skinned||original.nodes[i].skin===undefined),codec!):undefined;
 const base=mapped?.scene??atlas?.scene??original;
 const converted=rigidSkin?bindRigidSpaces(base,i=>!isExcluded(i)):undefined;
 const s=converted?.scene??base;
 const textureCap=original.recipe.budget?.textures;
 if(textureCap!==undefined&&(atlas?.report.atlasMeshes||mapped?.report.atlasMeshes)&&s.images.length>textureCap)
  return fail(mapped?.report.atlasMeshes?'$batch.textureAtlas':'$batch.palette','Batch needs '+s.images.length+' textures; recipe cap is '+textureCap+'. Disable atlasing or raise the cap.');
 const groups=new Map<string,{owner:number,skin?:number,records:RecordPart[]}>();
 const nodes=s.nodes.map(n=>({...n,children:[...n.children]})),roots=[...s.roots],meshes=[...s.meshes];
 const stats={skinned:0,transparent:0,excluded:0,singleton:0,tooLarge:0};
 // A preserved translucent mesh keeps its own sort allocation and original attribute table.
 for(const [i,n] of s.nodes.entries()){
  if(n.mesh===undefined)continue;
  const m=s.meshes[n.mesh];
  const ancestry=ancestryOf(i);
  const bound=n.skin!==undefined||m.jointWeights!==undefined;
  if(bound&&(!emitSkinned||n.skin===undefined||!m.jointWeights||!m.jointIndices)){stats.skinned++;continue;}
  if(ancestry.some(j=>blocked.has(s.nodes[j].name))){stats.excluded++;continue;}
  const slots=bins(m);if([...slots.keys()].some(k=>alphaBlend(s,k))){stats.transparent++;continue;}
  // The mesh compiler has already baked skinned mesh transforms into rig bind-space.
  // Keep the exact same skin and inverse binds; applying the source hierarchy again is incorrect.
  const anim=ancestry.find(j=>animated.has(j)),root=scope==='root'?ancestry.at(-1)!:-1;
  if(bound&&anim!==undefined){stats.skinned++;continue;}
  const owner=bound?-1:anim??root;
  const path=bound?[]:owner===-1?ancestry:ancestry.slice(0,ancestry.indexOf(owner));
  if([...slots.values()].some(ii=>new Set(ii).size>maxVertices)){stats.tooLarge++;continue;}
  // Record without moving geometry until we know each material bin has a real reduction.
  for(const [material,indices] of slots){
   const key=(bound?'skinned:'+n.skin+':'+root:'rigid:'+owner)+':'+material+':'+attrKey(m),g=groups.get(key)??{owner,skin:bound?n.skin:undefined,records:[]};
   g.records.push({node:i,original:m,indices,material,vertices:new Set(indices).size,path});groups.set(key,g);
  }
 }
 const moved=new Map<number,Set<number>>(),names=new Set(nodes.flatMap(n=>n.exportName?[n.name,n.exportName]:[n.name]));
 let mergedPrimitives=0,batchCount=0,skinnedBatches=0;
 const emit=(owner:number,records:RecordPart[],skin?:number)=>{
  if(records.length<=1){stats.singleton+=records.length;return;}
  let name;do{name='meshmint-batch-'+batchCount++;}while(names.has(name));
  names.add(name);
  const mesh=combine(name,records,s.nodes);
  const idx=nodes.push({name,translation:zero,rotation:[0,0,0,1],scale:[1,1,1],children:[],mesh:meshes.push(mesh)-1,
   ...(skin!==undefined?{skin}:{}),extras:{meshmint:{kind:skin!==undefined?'skinned-render-batch':'render-batch',sourceNodes:records.flatMap(r=>(s.nodes[r.node].extras as {meshmint?:{kind?:string;sourceNodes?:string[]}}|undefined)?.meshmint?.kind==='rigid-bind'?(s.nodes[r.node].extras as {meshmint:{sourceNodes:string[]}}).meshmint.sourceNodes:[s.nodes[r.node].name])}}})-1;
  if(skin!==undefined)skinnedBatches++;
  if(owner===-1)roots.push(idx);else nodes[owner].children.push(idx);
  for(const r of records){const m=moved.get(r.node)??new Set();m.add(r.material);moved.set(r.node,m);}
  mergedPrimitives+=records.length;
 };
 for(const {owner,skin,records} of groups.values()){
  let group:RecordPart[]=[],size=0;
  for(const p of records){
   if(size+p.vertices>maxVertices){emit(owner,group,skin);group=[];size=0;}
   group.push(p);size+=p.vertices;
  }
  emit(owner,group,skin);
 }
 for(const [i,r] of moved){
  const node=nodes[i],m=s.meshes[node.mesh!],slots=[...bins(m)].filter(([k])=>!r.has(k));
  if(!slots.length){delete node.mesh;delete node.skin;continue;}
  const segment=slots.flatMap(([,v])=>v),triM=slots.flatMap(([k,v])=>Array<number>(v.length/3).fill(k));
  const {topology:_top,...copy}=m;
  node.mesh=meshes.push({...copy,indices:m.indices instanceof Uint32Array?Uint32Array.from(segment):Uint16Array.from(segment),
   material:slots[0][0],triangleMaterials:slots.length>1?Uint16Array.from(triM):undefined})-1;
 }
 const used=[...new Set(nodes.flatMap(n=>n.mesh===undefined?[]:[n.mesh]))].sort((a,b)=>a-b),remap=new Map(used.map((n,i)=>[n,i]));
 for(const n of nodes)if(n.mesh!==undefined)n.mesh=remap.get(n.mesh)!;
 const kept=used.map(i=>meshes[i]);
 // Rigid bind shims are appended as roots and never targeted. Remove only
 // merged-away shims; authored node indices (including joints) stay unchanged.
 const tempEnd=s.nodes.length,sourceEnd=base.nodes.length;
 const dead=(i:number)=>rigidSkin&&i>=sourceEnd&&i<tempEnd&&nodes[i].mesh===undefined;
 const finalNodes=nodes.filter((_,i)=>!dead(i));
 const finalIDs=new Map<number,number>();let nextID=0;
 for(let i=0;i<nodes.length;i++)if(!dead(i))finalIDs.set(i,nextID++);
 const out={...s,nodes:finalNodes,meshes:kept,roots:roots.filter(i=>!dead(i)).map(i=>finalIDs.get(i)!)};

 const source=makeGLB(original),glb=makeGLB(out);
 const before={...metrics(original.nodes,original.meshes),bytes:source.length,materials:original.materials.length,textures:original.images.length},after={...metrics(nodes,kept),bytes:glb.length,materials:s.materials.length,textures:s.images.length};
 if(maxPrimitives!==undefined&&after.primitives>maxPrimitives)return fail('$batch.maxPrimitives','Batched GLB uses '+after.primitives+' primitives; cap is '+maxPrimitives+'. Reuse material and skin or reduce draw groups.');
 if(after.triangles>triangleCap)return fail('$batch.maxTriangles','Batched GLB uses '+after.triangles+' triangles; cap is '+triangleCap+'. Batching changes draw count, not geometry. Reduce mesh segments or build a lower-detail recipe.');
 if(maxBytes!==undefined&&after.bytes>maxBytes)return fail('$batch.maxBytes','Batched GLB uses '+after.bytes+' bytes; cap is '+maxBytes+'. Keep instanced exports or batch smaller assets.');
 if(before.triangles!==after.triangles)throw Error('Internal batch changed triangle count.');
 const warnings=[
  ...(after.bytes>before.bytes*1.5?[{code:'BATCH_BYTES_GROWTH',path:'$batch',message:`Batching grew the GLB from ${before.bytes} to ${after.bytes} bytes by duplicating shared meshes. For repeated props prefer the unbatched export (shared meshes) or GPU instancing; batch only where draw calls matter more than size.`}]:[]),
  ...Object.entries(mapped?.report.skipped??{}).map(([material,reason])=>({code:'ATLAS_MATERIAL_SKIPPED',path:'$batch.textureAtlas',message:material+': '+reason})),
  ...(mergedPrimitives===0?[{code:'BATCH_NO_MERGE',path:'$batch',message:'No primitives were merged; the output draws the same as the input.'}]:[])];
 return {glb,report:{...outcome({ok:true,checked:['triangle-count-preserved','budgets'],warnings}),scope,maxVertices,mergedPrimitives,batchNodes:nodes.length-s.nodes.length,preserved:stats,before,after,
  ...(emitSkinned?{skinnedBatches}:{}),...(converted?{rigidSkin:converted.report}:{}),...(atlas?{palette:atlas.report}:{}),...(mapped?{textureAtlas:mapped.report}:{}),animationClips:s.clips.map(c=>c.name),sockets:s.report.sockets.length,colliders:s.report.colliders.length}};
}

export async function batchMeshes(recipe:Recipe,options:BatchOptions={},codec?:AtlasCodec){
 return batchScene(await compileAsync(recipe),options,codec);
}
