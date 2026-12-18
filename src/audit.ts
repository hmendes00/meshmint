import {auditColliderCoverage} from './collider-coverage.js';
import {outcome,type Unchecked} from './outcome.js';
import {rasterize,type RasterScene} from './raster.js';
import type {V3} from './types.js';

/**
 * Audit any GLB (or self-contained .gltf), however it was made: Blender, an artist, a plain script or MeshMint.
 * No recipe needed. Every finding has a stable code, a severity, where it is, the measured value, the limit and a
 * concrete fix. ok is false when any error-level finding is raised (with strict, also any warning).
 * Codes and default thresholds: examples/AUDIT.md.
 */
export type AuditSeverity='error'|'warning'|'info';
export type AuditFinding={code:string;severity:AuditSeverity;path:string;message:string;fix:string;
 where?:Record<string,string|number>;value?:unknown;limit?:unknown};
export type AuditProfileName='mobile'|'desktop';
export type AuditBudget={triangles:number;drawCalls:number;materials:number;textures:number;textureSize:number;joints:number;influences:number;npot:AuditSeverity};
/**
 * Per-asset budgets. Conservative starting points, not engine limits:
 * - mobile: a prop on a mid-range phone in a scene of dozens of props.
 * - desktop: a hero prop or character on a desktop or console.
 */
export const AUDIT_PROFILES:Record<AuditProfileName,AuditBudget>={
 mobile:{triangles:10000,drawCalls:8,materials:4,textures:8,textureSize:1024,joints:64,influences:4,npot:'warning'},
 desktop:{triangles:100000,drawCalls:32,materials:16,textures:32,textureSize:4096,joints:256,influences:8,npot:'info'},
};
export type AuditEngine='godot'|'unity'|'unreal'|'three';
export type AuditOptions={
 /** Budget profile. Default desktop, reported as warnings; an explicit profile or limit reports errors. */
 profile?:AuditProfileName;
 maxTriangles?:number;maxDrawCalls?:number;maxMaterials?:number;maxTextures?:number;maxTextureSize?:number;maxJoints?:number;maxInfluences?:number;
 /** Expected size [x,y,z] in meters; 0 skips an axis. */
 expectSize?:[number,number,number];
 /** Relative tolerance for expectSize. Default 0.1. */
 sizeTolerance?:number;
 /** Sizes outside [min,max] meters (largest dimension) are flagged as a likely unit mistake. Default [0.02, 50]. */
 scaleRange?:[number,number];
 /** Expected height range [min,max] in meters. */
 height?:[number,number];
 /** floor (default): the lowest point should be at y=0. none: the asset is not meant to stand on the floor. */
 ground?:'floor'|'none';
 /** Meters the lowest point may be off y=0. Default max(0.005, 1% of the height). */
 groundTolerance?:number;
 /** footprint (default): the origin should be over the asset's footprint. center: at the footprint center. any: skip. */
 pivot?:'footprint'|'center'|'any';
 /** Fail when the GLB has no collider. */
 expectCollider?:boolean;
 /** Collider coverage tolerance in meters (default 0.005) and parts allowed to stick out. */
 colliderTolerance?:number;colliderAllow?:string[];
 /** Check names, LODs and colliders against this engine's importer. */
 engine?:AuditEngine;
 /** Lower LOD levels as separate files (Unreal's per-level files), in order: LOD1, LOD2, ... */
 lods?:Uint8Array[];
 /** Minimum silhouette overlap (IoU) of each LOD level with LOD0. Default 0.85. */
 lodMinIoU?:number;
 /** Render LOD silhouettes. Default true. */
 silhouettes?:boolean;
 /** Files a .gltf references by relative URI. */
 resources?:Record<string,Uint8Array>;
 /** Warnings count as errors. */
 strict?:boolean;
};
export type AuditStats={generator?:string;triangles:number;vertices:number;drawCalls:number;materials:number;textures:number;nodes:number;meshes:number;
 skins:number;animations:number;bounds:{min:V3;max:V3;size:V3}|null;lodLevels:number;colliders:number};
export type AuditLod={level:number;source:string;triangles:number;iou?:number;worstView?:string;
 /** Largest connected region of LOD0's silhouette (pixels, at the level's compare size) more than 1 px from this level's outline. */
 lostPixels?:number;begin?:number;end?:number|null;coverage?:number};
export type AuditReport=ReturnType<typeof outcome>&{warnings:AuditFinding[];info:AuditFinding[];counts:{errors:number;warnings:number;info:number};
 /** One line for people: what was found, and what was not verified. A clean audit is not proof the asset is right. */
 coverage:string;
 stats:AuditStats;budget:{profile:AuditProfileName;explicit:boolean;limits:AuditBudget};lods?:AuditLod[];
 textures?:{index:number;name:string;width:number;height:number;mimeType:string}[]};

const KEYS=['profile','scaleRange','maxTriangles','maxDrawCalls','maxMaterials','maxTextures','maxTextureSize','maxJoints','maxInfluences','expectSize','sizeTolerance','height','ground',
 'groundTolerance','pivot','expectCollider','colliderTolerance','colliderAllow','engine','lods','lodMinIoU','silhouettes','resources','strict'];
export class AuditInputError extends Error{constructor(public path:string,message:string){super(message);this.name='AuditInputError';}}
const bad=(path:string,message:string):never=>{throw new AuditInputError(path,message);};
const r3=(x:number)=>Math.round(x*1000)/1000;
const r4=(x:number)=>Math.round(x*1e4)/1e4;
const sig=(x:number)=>+x.toPrecision(3);
const v3r=(v:readonly number[])=>[r4(v[0]),r4(v[1]),r4(v[2])] as V3;
const AXES=['X','Y','Z'];

// ------------------------------------------------------------------ reading
type Acc={count:number;n:number;data:Float64Array;ct:number};
export type MNode={index:number;name:string;key:string;path:string;parent:number;world:number[];inScene:boolean;mesh?:number;skin?:number;
 render:boolean;collider:''|'marker'|'godot'|'godot-visible'|'unreal';marker:''|'socket'|'collider';level:number;lodSource:string;extras?:unknown};
export type Draw={node:number;prim:number;mesh:number;material:number;pos:Float64Array;idx:Uint32Array;triangles:number;vertices:number};
export type GlbModel={g:any;findings:AuditFinding[];unchecked:Unchecked[];nodes:MNode[];draws:Draw[];compressed:boolean;
 image:(i:number)=>Uint8Array|undefined;accessor:(i:number)=>Acc|undefined;sceneNodes:number[]};
const COMPONENT:Record<number,number>={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
const LANES:Record<string,number>={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16};
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const matmul=(a:readonly number[],b:readonly number[])=>identity.map((_,i)=>{const r=i%4,c=i-r;return a[r]*b[c]+a[r+4]*b[c+1]+a[r+8]*b[c+2]+a[r+12]*b[c+3];});
function localMatrix(n:any):number[]|undefined{
 if(n.matrix!==undefined)return Array.isArray(n.matrix)&&n.matrix.length===16&&n.matrix.every(Number.isFinite)?n.matrix:undefined;
 const t=n.translation??[0,0,0],s=n.scale??[1,1,1],q=n.rotation??[0,0,0,1];
 if(!Array.isArray(t)||!Array.isArray(s)||!Array.isArray(q)||t.length!==3||s.length!==3||q.length!==4||![...t,...s,...q].every(Number.isFinite))return undefined;
 const l=Math.hypot(...q)||1,[x,y,z,w]=q.map((v:number)=>v/l),[a,b,c]=s;
 return [(1-2*(y*y+z*z))*a,2*(x*y+w*z)*a,2*(x*z-w*y)*a,0,2*(x*y-w*z)*b,(1-2*(x*x+z*z))*b,2*(y*z+w*x)*b,0,
  2*(x*z+w*y)*c,2*(y*z-w*x)*c,(1-2*(x*x+y*y))*c,0,t[0],t[1],t[2],1];
}
const GODOT_HIDDEN=/[-$_](colonly|convcolonly)\d*$/i,GODOT_VISIBLE=/[-$_](col|convcol)\d*$/i,UNREAL=/^(UBX|UCX|USP|UCP)_/;
/** Godot's own rule (ResourceImporterScene _teststr, after it replaces . : @ / " % with _): trailing digits, spaces and _ dropped; then $hint anywhere, or -hint / _hint at the end, any case. */
function godotCollisionHint(name:string){
 const w=name.replace(/[.:@/"%]/g,'_').replace(/[\d\s_]+$/,'').toLowerCase();
 return ['convcolonly','colonly','convcol','col'].find(h=>w.includes('$'+h)||w.endsWith('-'+h)||w.endsWith('_'+h))??'';
}
/** Names that look like a collision mesh to a person (col, colonly, collision, collider, col-only) but not to Godot. Dots are left alone: Godot rewrites them. */
const GODOT_NEAR=/(colonly|col[-_ ]only|collision|collider|(^|[-_ $])(conv)?col($|[-_ \d]))/i,GODOT_NEAR_TAIL=/[-_ $]*((conv)?col(lision|lider)?([-_ ]?only)?)([-_ ].*)?$/i;
/** Unreal collision prefixes with the wrong separator or case. */
const UNREAL_NEAR=/^(ubx|ucx|usp|ucp)([-_. ]|[A-Z0-9])/i;
const LOD_SUFFIX=/(?:^|[_\-. ])LOD_?(\d+)$/i,LOD_PREFIX=/^LOD_?(\d+)[_\-. ]/i;
function component(dv:DataView,p:number,ct:number,normalized:boolean){
 const x=ct===5126?dv.getFloat32(p,true):ct===5125?dv.getUint32(p,true):ct===5123?dv.getUint16(p,true):ct===5121?dv.getUint8(p):ct===5122?dv.getInt16(p,true):dv.getInt8(p);
 if(!normalized||ct===5126)return x;
 return ct===5121?x/255:ct===5123?x/65535:ct===5120?Math.max(x/127,-1):ct===5122?Math.max(x/32767,-1):x/4294967295;
}
function base64(s:string){
 const t='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',clean=s.replace(/[^A-Za-z0-9+/]/g,''),out=new Uint8Array(Math.floor(clean.length*3/4));
 let bits=0,acc=0,j=0;
 for(const ch of clean){acc=acc<<6|t.indexOf(ch);bits+=6;if(bits>=8){bits-=8;if(j<out.length)out[j++]=acc>>bits&255;}}
 return out.subarray(0,j);
}

/** NORMALS_FLIPPED: the share of a mesh's area facing the wrong way before it is reported. */
const NORMALS_FLIPPED_SHARE=0.1;
/**
 * Area of a triangle list, the area whose stored normals (summed over the three corners) point against the winding,
 * and, when the surface is closed (every edge, with corners welded, shared by an even number of triangles), its signed volume.
 */
function facing(D:Float64Array,idx:Uint32Array,N:Float64Array|undefined,diag:number){
 let area=0,against=0,volume=0;
 const q=Math.max(diag*1e-5,1e-9),key=(i:number)=>Math.round(D[3*i]/q)+','+Math.round(D[3*i+1]/q)+','+Math.round(D[3*i+2]/q);
 let top=0;for(const i of idx)if(i>top)top=i;
 const weld=new Map<string,number>(),id=new Uint32Array(top+1);
 for(const i of new Set(idx)){const k=key(i);let w=weld.get(k);if(w===undefined){w=weld.size;weld.set(k,w);}id[i]=w;}
 const edges=new Map<number,number>(),W=weld.size+1;
 for(let t=0;t<idx.length;t+=3){
  const a=idx[t],b=idx[t+1],c=idx[t+2];
  const ux=D[3*b]-D[3*a],uy=D[3*b+1]-D[3*a+1],uz=D[3*b+2]-D[3*a+2],vx=D[3*c]-D[3*a],vy=D[3*c+1]-D[3*a+1],vz=D[3*c+2]-D[3*a+2];
  const cx=uy*vz-uz*vy,cy=uz*vx-ux*vz,cz=ux*vy-uy*vx,A=Math.hypot(cx,cy,cz)/2;
  if(!(A>0))continue;
  area+=A;
  if(N){const nx=N[3*a]+N[3*b]+N[3*c],ny=N[3*a+1]+N[3*b+1]+N[3*c+1],nz=N[3*a+2]+N[3*b+2]+N[3*c+2];if(nx*cx+ny*cy+nz*cz<0)against+=A;}
  volume+=(D[3*a]*(D[3*b+1]*D[3*c+2]-D[3*b+2]*D[3*c+1])+D[3*a+1]*(D[3*b+2]*D[3*c]-D[3*b]*D[3*c+2])+D[3*a+2]*(D[3*b]*D[3*c+1]-D[3*b+1]*D[3*c]))/6;
  for(const [x,y] of [[id[a],id[b]],[id[b],id[c]],[id[c],id[a]]]){if(x===y)continue;const e=Math.min(x,y)*W+Math.max(x,y);edges.set(e,(edges.get(e)??0)+1);}
 }
 let closed=edges.size>0;for(const n of edges.values())if(n%2){closed=false;break;}
 return {area,against,...(closed?{volume}:{})};
}

/** Parse and validate a GLB or .gltf into world-space draws. Never throws on bad content: problems become findings. */
export function readGlbModel(bytes:Uint8Array,resources:Record<string,Uint8Array>={}):GlbModel|AuditFinding{
 const findings:AuditFinding[]=[],unchecked:Unchecked[]=[];
 const add=(code:string,severity:AuditSeverity,path:string,message:string,fix:string,extra:Partial<AuditFinding>={})=>{findings.push({code,severity,path,message,fix,...extra});};
 const invalid=(message:string,fix='Re-export the file from its source tool; the file is damaged or not glTF 2.0.'):AuditFinding=>({code:'GLB_INVALID',severity:'error',path:'$file',message,fix});
 let g:any,bin:Uint8Array|undefined;
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length>=12&&view.getUint32(0,true)===0x46546c67){
  if(view.getUint32(4,true)!==2)return invalid('GLB container version '+view.getUint32(4,true)+'; only glTF 2.0 is read.','Re-export as glTF 2.0 binary (.glb).');
  const total=view.getUint32(8,true);
  if(total!==bytes.length)add('GLB_LENGTH','warning','$file','The GLB header says '+total+' bytes; the file has '+bytes.length+'. Some loaders reject it.','Re-export the file; it was truncated or padded after export.',{value:bytes.length,limit:total});
  if(bytes.length<20||view.getUint32(16,true)!==0x4e4f534a)return invalid('The first GLB chunk is not JSON.');
  const jl=view.getUint32(12,true),je=20+jl;
  if(je>bytes.length)return invalid('The JSON chunk runs past the end of the file.');
  try{g=JSON.parse(new TextDecoder().decode(bytes.subarray(20,je)));}catch{return invalid('The JSON chunk is not valid JSON.');}
  if(je+8<=bytes.length&&view.getUint32(je+4,true)===0x004e4942){
   const bl=view.getUint32(je,true);
   if(je+8+bl>bytes.length)return invalid('The BIN chunk runs past the end of the file.');
   bin=bytes.subarray(je+8,je+8+bl);
  }
 }else{
  try{g=JSON.parse(new TextDecoder().decode(bytes));}catch{return invalid('Not a GLB (no glTF magic) and not glTF JSON.','Give a .glb or a .gltf file.');}
 }
 if(g===null||typeof g!=='object'||Array.isArray(g))return invalid('The glTF JSON is not an object.');
 if(typeof g.asset?.version!=='string'||!g.asset.version.startsWith('2.'))add('GLTF_VERSION','error','$asset.version','asset.version is '+JSON.stringify(g.asset?.version)+'; glTF 2.0 loaders require "2.0".','Re-export as glTF 2.0.');
 const arr=(k:string):any[]=>Array.isArray(g[k])?g[k]:[];
 // Buffers.
 const buffers:(Uint8Array|undefined)[]=arr('buffers').map((b:any,i:number)=>{
  if(b?.uri===undefined)return i===0?bin:undefined;
  if(typeof b.uri==='string'&&b.uri.startsWith('data:'))return base64(b.uri.slice(b.uri.indexOf(',')+1));
  const r=resources[b.uri];if(r)return r;
  unchecked.push({area:'buffer-'+i,reason:'Buffer '+i+' is an external file ('+b.uri+') that was not supplied, so data in it is not checked.',enable:'Audit the GLB, or keep the .bin next to the .gltf (the CLI reads it).'});
  return undefined;
 });
 buffers.forEach((b,i)=>{const want=arr('buffers')[i]?.byteLength;if(b&&Number.isFinite(want)&&b.length<want)add('BUFFER_SHORT','error','$buffers.'+i,'Buffer '+i+' holds '+b.length+' bytes; byteLength says '+want+'.','Re-export; the binary data is truncated.',{value:b.length,limit:want});});
 const views=arr('bufferViews').map((v:any,i:number)=>{
  const b=buffers[v?.buffer],o=v?.byteOffset??0,l=v?.byteLength;
  if(arr('buffers')[v?.buffer]===undefined){add('MISSING_REFERENCE','error','$bufferViews.'+i,'bufferView '+i+' points at missing buffer '+v?.buffer+'.','Re-export the file.');return undefined;}
  if(!b)return undefined;
  if(!Number.isInteger(l)||o+l>b.length){add('BUFFER_VIEW_OUT_OF_BOUNDS','error','$bufferViews.'+i,'bufferView '+i+' (offset '+o+', length '+l+') runs past buffer '+v.buffer+' ('+b.length+' bytes).','Re-export the file; the binary data does not match its JSON.');return undefined;}
  return {bytes:b.subarray(o,o+l),stride:v.byteStride as number|undefined};
 });
 // Accessor usage, for messages and the unused-data note.
 const use=new Map<number,string>(),used=(i:any,what:string)=>{if(Number.isInteger(i)&&!use.has(i))use.set(i,what);};
 arr('meshes').forEach((m:any,mi:number)=>(m?.primitives??[]).forEach((p:any,pi:number)=>{
  const at='mesh "'+(m.name??mi)+'" primitive '+pi;used(p.indices,at+' indices');
  for(const [k,a] of Object.entries(p.attributes??{}))used(a,at+' '+k);
  (p.targets??[]).forEach((t:any)=>{for(const [k,a] of Object.entries(t??{}))used(a,at+' morph '+k);});
 }));
 arr('skins').forEach((s:any,i:number)=>used(s?.inverseBindMatrices,'skin '+i+' inverseBindMatrices'));
 arr('animations').forEach((a:any,i:number)=>(a?.samplers??[]).forEach((s:any)=>{used(s?.input,'animation "'+(a.name??i)+'" input');used(s?.output,'animation "'+(a.name??i)+'" output');}));
 arr('nodes').forEach((n:any)=>{for(const a of Object.values(n?.extensions?.EXT_mesh_gpu_instancing?.attributes??{}))used(a,'node "'+(n.name??'')+'" instancing');});
 const compressed=arr('meshes').some((m:any)=>(m?.primitives??[]).some((p:any)=>p?.extensions?.KHR_draco_mesh_compression))||arr('bufferViews').some((v:any)=>v?.extensions?.EXT_meshopt_compression);
 if(compressed)unchecked.push({area:'compressed-geometry',reason:'Draco or meshopt compressed geometry is not decoded, so geometry checks (bounds, grounding, degenerate triangles, normals, colliders, silhouettes) are skipped; counts come from accessor sizes.',
  enable:'Audit the uncompressed export, then compress.'});
 const cache=new Map<number,Acc|undefined>();
 const readAcc=(i:number):Acc|undefined=>{
  if(cache.has(i))return cache.get(i);
  const a=arr('accessors')[i],path='$accessors.'+i,what=use.get(i)?' ('+use.get(i)+')':'';
  let out:Acc|undefined;
  const w=COMPONENT[a?.componentType],n=LANES[a?.type];
  if(!a||!w||!n||!Number.isInteger(a.count)||a.count<1){if(a)add('ACCESSOR_INVALID','error',path,'Accessor '+i+what+' has an invalid componentType, type or count.','Re-export the file.');}
  else if(a.count*n>64_000_000)unchecked.push({area:'accessor-'+i,reason:'Accessor '+i+' is too large to read ('+a.count+' elements).'});
  else{
   const data=new Float64Array(a.count*n);let ok=true;
   if(a.bufferView!==undefined){
    const v=views[a.bufferView];
    if(arr('bufferViews')[a.bufferView]===undefined){add('MISSING_REFERENCE','error',path,'Accessor '+i+what+' points at missing bufferView '+a.bufferView+'.','Re-export the file.');ok=false;}
    else if(!v)ok=false;
    else{
     const stride=v.stride??n*w,start=a.byteOffset??0,need=start+(a.count-1)*stride+n*w;
     if(stride<n*w||need>v.bytes.length){add('ACCESSOR_OUT_OF_BOUNDS','error',path,'Accessor '+i+what+' needs '+need+' bytes; its bufferView has '+v.bytes.length+'.','Re-export the file; the accessor reads past its data.',{value:need,limit:v.bytes.length});ok=false;}
     else{
      const dv=new DataView(v.bytes.buffer,v.bytes.byteOffset,v.bytes.byteLength);
      for(let j=0;j<a.count;j++)for(let k=0;k<n;k++)data[j*n+k]=component(dv,start+j*stride+k*w,a.componentType,!!a.normalized);
     }
    }
   }
   const sp=a.sparse;
   if(ok&&sp){
    const iv=views[sp.indices?.bufferView],vv=views[sp.values?.bufferView],ict=sp.indices?.componentType,iw=COMPONENT[ict];
    if(!iv||!vv||!iw||!Number.isInteger(sp.count)){add('ACCESSOR_INVALID','error',path,'Accessor '+i+what+' has an unreadable sparse block.','Re-export the file.');ok=false;}
    else{
     const idv=new DataView(iv.bytes.buffer,iv.bytes.byteOffset+(sp.indices.byteOffset??0)),vdv=new DataView(vv.bytes.buffer,vv.bytes.byteOffset+(sp.values.byteOffset??0));
     for(let j=0;j<sp.count;j++){
      const at=iw===4?idv.getUint32(j*4,true):iw===2?idv.getUint16(j*2,true):idv.getUint8(j);
      if(at>=a.count){add('ACCESSOR_OUT_OF_BOUNDS','error',path,'A sparse index of accessor '+i+' is past its count.','Re-export the file.');ok=false;break;}
      for(let k=0;k<n;k++)data[at*n+k]=component(vdv,(j*n+k)*w,a.componentType,!!a.normalized);
     }
    }
   }
   if(ok){
    let bad=0;for(let j=0;j<data.length;j++)if(!Number.isFinite(data[j]))bad++;
    if(bad)add('ACCESSOR_NOT_FINITE','error',path,'Accessor '+i+what+' holds '+bad+' NaN or infinite values. Engines draw nothing, spikes or black faces.','Find the operation that produced them (a zero-length normal, a division by zero) and re-export.',{value:bad,limit:0});
    else out={count:a.count,n,data,ct:a.componentType};
   }
  }
  cache.set(i,out);return out;
 };
 const imageBytes=(i:number)=>{
  const im=arr('images')[i];if(!im)return undefined;
  if(im.bufferView!==undefined)return views[im.bufferView]?.bytes;
  if(typeof im.uri==='string')return im.uri.startsWith('data:')?base64(im.uri.slice(im.uri.indexOf(',')+1)):resources[im.uri];
  return undefined;
 };
 // Node hierarchy.
 const raw=arr('nodes'),parent=new Int32Array(raw.length).fill(-1);
 let broken=false;
 raw.forEach((n:any,i:number)=>{for(const c of n?.children??[]){
  if(!Number.isInteger(c)||c<0||c>=raw.length){add('MISSING_REFERENCE','error','$nodes.'+i,'Node '+i+' lists missing child '+c+'.','Re-export the file.');broken=true;}
  else if(parent[c]>=0||c===i){add('NODE_HIERARCHY','error','$nodes.'+c,'Node '+c+' has more than one parent.','Re-export; a node must have one parent.');broken=true;}
  else parent[c]=i;
 }});
 const scenes=arr('scenes'),sceneIndex=g.scene??0,scene=scenes[sceneIndex];
 if(!scene){return {...invalid(scenes.length?'The default scene '+sceneIndex+' does not exist.':'The file has no scene, so engines import nothing.','Export with a scene that holds the asset\'s root nodes.'),code:'NO_SCENE'};}
 if(scenes.length>1)add('EXTRA_SCENES','info','$scenes',scenes.length+' scenes; engines import scene '+sceneIndex+' only.','Delete the other scenes, or export only the one you ship.',{value:scenes.length});
 const nodes:MNode[]=raw.map((n:any,i:number)=>({index:i,name:typeof n?.name==='string'?n.name:'',key:'',path:'',parent:parent[i],world:identity,inScene:false,
  ...(Number.isInteger(n?.mesh)?{mesh:n.mesh}:{}),...(Number.isInteger(n?.skin)?{skin:n.skin}:{}),render:false,collider:'',marker:'',level:0,lodSource:'',extras:n?.extras}));
 const sceneNodes:number[]=[];
 const visit=(id:number,parentWorld:number[],parentPath:string,level:number,src:string,depth:number,par:number)=>{
  const n=raw[id],m=nodes[id];
  if(!n||m.inScene||depth>256){if(n&&!broken){add('NODE_HIERARCHY','error','$nodes.'+id,'Node '+id+' appears twice in the active scene (a cycle or a shared child).','Re-export the file.');broken=true;}return;}
  m.inScene=true;sceneNodes.push(id);m.parent=par;
  const l=localMatrix(n);
  if(!l)add('NODE_TRANSFORM','error','$nodes.'+(m.name||id),'Node "'+(m.name||id)+'" has a non-finite or malformed transform.','Reset the node\'s transform and re-export.',{where:{node:m.name||id}});
  m.world=matmul(parentWorld,l??identity);
  m.path=(parentPath?parentPath+'/':'')+(m.name||'#'+id);
  const meta=n.extras?.meshmint,ids=n.extensions?.MSFT_lod?.ids,msft=Array.isArray(ids)&&!src;
  if(msft){level=0;src='MSFT_lod';}
  else if(meta?.kind==='lod'&&Number.isInteger(meta.level)&&!src){level=meta.level;src='meshmint';}
  else if(!src){const s=m.name.match(LOD_SUFFIX)??m.name.match(LOD_PREFIX);if(s){level=+s[1];src='name';}}
  m.level=level;m.lodSource=src;
  if(meta?.kind==='collider'||meta?.kind==='socket')m.marker=meta.kind;
  if(m.mesh!==undefined){
   if(!arr('meshes')[m.mesh]){add('MISSING_REFERENCE','error','$nodes.'+(m.name||id),'Node "'+(m.name||id)+'" uses missing mesh '+m.mesh+'.','Re-export the file.');delete m.mesh;}
   else{
    m.collider=GODOT_HIDDEN.test(m.name)?'godot':GODOT_VISIBLE.test(m.name)?'godot-visible':UNREAL.test(m.name)?'unreal':'';
    m.render=m.collider===''||m.collider==='godot-visible';
   }
  }
  if(meta?.kind==='collider'&&!m.collider)m.collider='marker';
  for(const c of n.children??[])if(Number.isInteger(c)&&raw[c])visit(c,m.world,m.path,level,src,depth+1,id);
  // MSFT_lod: the listed nodes are lower levels of this node, in the same place in the hierarchy.
  if(msft)ids.forEach((k:number,j:number)=>{if(Number.isInteger(k)&&raw[k])visit(k,parentWorld,parentPath,j+1,'MSFT_lod',depth+1,par);});
 };
 for(const r of Array.isArray(scene.nodes)?scene.nodes:[]){
  if(!Number.isInteger(r)||!raw[r]){add('MISSING_REFERENCE','error','$scenes.'+sceneIndex,'The scene lists missing node '+r+'.','Re-export the file.');continue;}
  if(parent[r]>=0)add('NODE_HIERARCHY','error','$scenes.'+sceneIndex,'Scene root '+r+' is also another node\'s child.','Re-export the file.');
  visit(r,identity,'',0,'',0,-1);
 }
 // Stable keys: the name when it is unique in the scene, else the path.
 const counts=new Map<string,number>();for(const id of sceneNodes){const k=nodes[id].name;counts.set(k,(counts.get(k)??0)+1);}
 for(const id of sceneNodes){const m=nodes[id];m.key=m.name&&counts.get(m.name)===1?m.name:m.path+(m.name?'':'');}
 // Geometry, per mesh primitive in local space (validated once), then per node in world space.
 type Local={pos:Float64Array;idx:Uint32Array;count:number;material:number};
 const locals=new Map<string,Local|null>();
 const degenerate=new Map<number,{tris:number;bad:number}>(),noNormals=new Set<number>(),badNormals=new Map<number,number>(),flipped=new Map<number,{area:number;against:number;inward:number;closedArea:number;double:boolean}>();
 const meshName=(mi:number)=>arr('meshes')[mi]?.name??'mesh '+mi;
 const localPrim=(mi:number,pi:number):Local|null=>{
  const key=mi+':'+pi;if(locals.has(key))return locals.get(key)!;
  let res:Local|null=null;
  const p=arr('meshes')[mi].primitives[pi],path='$meshes.'+meshName(mi)+'.primitives.'+pi,where={mesh:meshName(mi),primitive:pi};
  const mode=p?.mode??4;
  if(!p?.attributes||p.attributes.POSITION===undefined)add('PRIMITIVE_NO_POSITION','error',path,'Primitive '+pi+' of mesh "'+meshName(mi)+'" has no POSITION.','Re-export; the mesh has no vertices.',{where});
  else if(![4,5,6].includes(mode)){if(mode<0||mode>6)add('PRIMITIVE_MODE','error',path,'Unknown primitive mode '+mode+'.','Re-export with triangles.',{where});}
  else if(p.material!==undefined&&!arr('materials')[p.material])add('MISSING_REFERENCE','error',path,'Primitive uses missing material '+p.material+'.','Re-export the file.',{where});
  else if(!(p.extensions?.KHR_draco_mesh_compression)&&!compressed){
   const P=readAcc(p.attributes.POSITION);
   const pa=arr('accessors')[p.attributes.POSITION];
   if(P&&P.n===3){
    for(const [k,a] of Object.entries(p.attributes))if(k!=='POSITION'&&arr('accessors')[a as number]&&arr('accessors')[a as number].count!==P.count)
     add('ATTRIBUTE_COUNT_MISMATCH','error',path,'Attribute '+k+' has '+arr('accessors')[a as number].count+' elements; POSITION has '+P.count+'.','Re-export; every attribute of a primitive needs one value per vertex.',{where});
    if(!Array.isArray(pa.min)||!Array.isArray(pa.max))add('ACCESSOR_MINMAX','warning',path,'POSITION has no min/max. glTF requires them; some engines use them for culling bounds.','Re-export with a glTF exporter that writes accessor bounds.',{where});
    else{
     const lo=[0,1,2].map(k=>{let m=Infinity;for(let j=0;j<P.count;j++)m=Math.min(m,P.data[3*j+k]);return m;}),hi=[0,1,2].map(k=>{let m=-Infinity;for(let j=0;j<P.count;j++)m=Math.max(m,P.data[3*j+k]);return m;});
     const off=Math.max(...[0,1,2].map(k=>Math.max(Math.abs(lo[k]-pa.min[k]),Math.abs(hi[k]-pa.max[k]))));
     if(off>1e-4*Math.max(1,...hi.map((h,k)=>h-lo[k])))add('ACCESSOR_MINMAX','warning',path,'POSITION min/max differ from the vertices by '+r4(off)+' m. Engines that trust them cull or bound the mesh wrongly.','Recompute accessor min/max (re-export after editing vertices).',{where,value:r4(off)});
    }
    let idx:Uint32Array|undefined;
    if(p.indices!==undefined){
     const ia=arr('accessors')[p.indices],I=readAcc(p.indices);
     if(ia&&![5121,5123,5125].includes(ia.componentType)||ia&&ia.type!=='SCALAR')add('ACCESSOR_INVALID','error',path,'Indices must be unsigned byte, short or int scalars.','Re-export the file.',{where});
     else if(I){
      let over=0;for(const x of I.data)if(x>=P.count)over++;
      if(over)add('INDEX_OUT_OF_RANGE','error',path,over+' indices point past the '+P.count+' vertices.','Re-export; the index buffer does not match the vertices.',{where,value:over,limit:0});
      else idx=Uint32Array.from(I.data);
     }
    }else idx=Uint32Array.from({length:P.count},(_,i)=>i);
    if(idx){
     if(mode===4&&idx.length%3)add('INDICES_NOT_TRIANGLES','warning',path,idx.length+' indices is not a multiple of 3; the last '+idx.length%3+' are dropped.','Re-export with whole triangles.',{where});
     if(mode!==4){const list:number[]=[];for(let i=0;i+2<idx.length;i++)if(mode===5)list.push(idx[i],idx[i+1+i%2],idx[i+2-i%2]);else list.push(idx[i+1],idx[i+2],idx[0]);idx=Uint32Array.from(list);}
     idx=idx.subarray(0,idx.length-idx.length%3);
     // Degenerate: repeated corners, or an area below one millionth of the mesh size squared.
     let diag=0;{const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(let j=0;j<P.count;j++)for(let k=0;k<3;k++){const x=P.data[3*j+k];if(x<lo[k])lo[k]=x;if(x>hi[k])hi[k]=x;}diag=Math.hypot(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2]);}
     const eps=(diag*1e-6)**2;let dbad=0;const D=P.data;
     for(let t=0;t<idx.length;t+=3){
      const a=idx[t]*3,b=idx[t+1]*3,c=idx[t+2]*3;
      if(a===b||b===c||a===c){dbad++;continue;}
      const ux=D[b]-D[a],uy=D[b+1]-D[a+1],uz=D[b+2]-D[a+2],vx=D[c]-D[a],vy=D[c+1]-D[a+1],vz=D[c+2]-D[a+2];
      const cx=uy*vz-uz*vy,cy=uz*vx-ux*vz,cz=ux*vy-uy*vx;
      if(cx*cx+cy*cy+cz*cz<=eps)dbad++;
     }
     const d=degenerate.get(mi)??{tris:0,bad:0};d.tris+=idx.length/3;d.bad+=dbad;degenerate.set(mi,d);
     const mat=arr('materials')[p.material];
     if(idx.length&&p.attributes.NORMAL===undefined&&!mat?.extensions?.KHR_materials_unlit)noNormals.add(mi);
     const N=p.attributes.NORMAL===undefined?undefined:readAcc(p.attributes.NORMAL);
     if(N&&N.n===3){let off=0;for(let j=0;j<N.count;j++){const l=Math.hypot(N.data[3*j],N.data[3*j+1],N.data[3*j+2]);if(Math.abs(l-1)>.01)off++;}if(off)badNormals.set(mi,(badNormals.get(mi)??0)+off);}
     // Facing: stored normals against the winding, or a closed surface wound inside out (seen from outside, its faces are back faces).
     if(mode===4&&idx.length){
      const f=facing(D,idx,N&&N.n===3&&N.count===P.count?N.data:undefined,diag);
      const c=flipped.get(mi)??{area:0,against:0,inward:0,closedArea:0,double:false};
      c.area+=f.area;c.against+=f.against;c.double||=!!mat?.doubleSided;if(f.volume!==undefined){c.closedArea+=f.area;if(f.volume<0)c.inward+=f.area;}
      flipped.set(mi,c);
     }
     res={pos:P.data,idx,count:P.count,material:p.material??-1};
    }
   }else if(P)add('ACCESSOR_INVALID','error',path,'POSITION must be VEC3.','Re-export the file.',{where});
  }
  locals.set(key,res);return res;
 };
 const draws:Draw[]=[];
 const skinCache=new Map<number,number[][]|null>();
 const jointMatrices=(si:number)=>{
  // glTF skinning: joint world times inverse bind matrix; the mesh node's own transform is ignored.
  const s=arr('skins')[si];if(!s||!Array.isArray(s.joints))return null;
  const ibm=s.inverseBindMatrices===undefined?undefined:readAcc(s.inverseBindMatrices);
  return s.joints.map((j:number,k:number)=>matmul(nodes[j]?.inScene?nodes[j].world:identity,ibm&&ibm.n===16?[...ibm.data.subarray(16*k,16*k+16)]:identity));
 };
 for(const id of sceneNodes){
  const m=nodes[id];if(m.mesh===undefined)continue;
  const n=raw[id],at=n.extensions?.EXT_mesh_gpu_instancing?.attributes;
  let frames=[m.world];
  if(at){
   const T=at.TRANSLATION===undefined?undefined:readAcc(at.TRANSLATION),R=at.ROTATION===undefined?undefined:readAcc(at.ROTATION),S=at.SCALE===undefined?undefined:readAcc(at.SCALE);
   const count=T?.count??R?.count??S?.count??0;
   frames=Array.from({length:count},(_,j)=>matmul(m.world,localMatrix({translation:T&&[...T.data.subarray(3*j,3*j+3)],rotation:R&&[...R.data.subarray(4*j,4*j+4)],scale:S&&[...S.data.subarray(3*j,3*j+3)]})??identity));
  }
  const prims=arr('meshes')[m.mesh].primitives??[];
  if(m.skin!==undefined&&!arr('skins')[m.skin])add('MISSING_REFERENCE','error','$nodes.'+m.key,'Node "'+m.key+'" uses missing skin '+m.skin+'.','Re-export the file.',{where:{node:m.key}});
  const jm=m.skin!==undefined&&arr('skins')[m.skin]?(skinCache.get(m.skin)??(()=>{const j=jointMatrices(m.skin!);skinCache.set(m.skin!,j);return j;})()):null;
  prims.forEach((p:any,pi:number)=>{
   const L=localPrim(m.mesh!,pi);if(!L)return;
   let J:Acc|undefined,W:Acc|undefined;
   if(jm){J=p.attributes.JOINTS_0===undefined?undefined:readAcc(p.attributes.JOINTS_0);W=p.attributes.WEIGHTS_0===undefined?undefined:readAcc(p.attributes.WEIGHTS_0);}
   const pos=new Float64Array(L.count*3*frames.length);
   frames.forEach((f,fi)=>{
    for(let i=0;i<L.count;i++){
     let mm=f;
     if(jm&&J&&W&&J.n===4&&W.n===4){
      const acc=[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];let sum=0;
      for(let k=0;k<4;k++){const w=W.data[i*4+k],j=jm[J.data[i*4+k]];if(!w||!j)continue;sum+=w;for(let e=0;e<16;e++)acc[e]+=w*j[e];}
      if(sum>0){for(let e=0;e<16;e++)acc[e]/=sum;mm=acc;}
     }
     const x=L.pos[3*i],y=L.pos[3*i+1],z=L.pos[3*i+2],o=(fi*L.count+i)*3;
     pos[o]=mm[0]*x+mm[4]*y+mm[8]*z+mm[12];pos[o+1]=mm[1]*x+mm[5]*y+mm[9]*z+mm[13];pos[o+2]=mm[2]*x+mm[6]*y+mm[10]*z+mm[14];
    }
   });
   const idx=new Uint32Array(L.idx.length*frames.length);
   frames.forEach((_,fi)=>{for(let t=0;t<L.idx.length;t++)idx[fi*L.idx.length+t]=L.idx[t]+fi*L.count;});
   draws.push({node:id,prim:pi,mesh:m.mesh!,material:L.material,pos,idx,triangles:idx.length/3,vertices:L.count*frames.length});
  });
 }
 for(const [mi,d] of degenerate)if(d.bad){
  const share=d.bad/Math.max(1,d.tris);
  add('DEGENERATE_TRIANGLES',share>.01?'warning':'info','$meshes.'+meshName(mi),d.bad+' of '+d.tris+' triangles of mesh "'+meshName(mi)+'" have zero area ('+r3(share*100)+'%). They waste draw time and break normals, lightmap UVs and physics cooking.',
   'Merge by distance / remove degenerate faces in your modeling tool and re-export.',{where:{mesh:meshName(mi)},value:d.bad,limit:0});
 }
 // Collision-only meshes are never drawn, so their normals do not matter.
 const hiddenOnly=(mi:number)=>{const users=sceneNodes.filter(id=>nodes[id].mesh===mi);return users.length>0&&users.every(id=>nodes[id].collider!==''&&!nodes[id].render);};
 for(const [mi,c] of flipped){
  if(hiddenOnly(mi)||!c.area)continue;
  const against=c.against/c.area,inward=c.inward/c.area;
  if(against>=NORMALS_FLIPPED_SHARE)add('NORMALS_FLIPPED','warning','$meshes.'+meshName(mi),Math.round(against*100)+'% of the surface of mesh "'+meshName(mi)+'" (by area) has normals pointing against its triangle winding, into the surface. Those faces are lit from behind: dark or black in the light, bright in shadow.',
   'Recalculate normals outside (Blender: Mesh > Normals > Recalculate Outside) or negate the stored normals, and re-export.',{where:{mesh:meshName(mi)},value:r3(against),limit:NORMALS_FLIPPED_SHARE});
  else if(!c.double&&inward>=NORMALS_FLIPPED_SHARE)add('NORMALS_FLIPPED','warning','$meshes.'+meshName(mi),'Mesh "'+meshName(mi)+'" is a closed surface wound inside out ('+Math.round(inward*100)+'% of its area): its triangles face inward, so engines cull the outside and draw the inside.',
   'Flip the faces (Blender: Mesh > Normals > Recalculate Outside, or Flip) and re-export.',{where:{mesh:meshName(mi)},value:r3(inward),limit:NORMALS_FLIPPED_SHARE});
 }
 for(const mi of noNormals)if(!hiddenOnly(mi))add('NORMALS_MISSING','warning','$meshes.'+meshName(mi),'Mesh "'+meshName(mi)+'" has no NORMAL attribute. Engines then compute flat normals, so smooth surfaces look faceted and shading differs between engines.',
  'Export with normals (Blender: Geometry > Normals).',{where:{mesh:meshName(mi)}});
 for(const [mi,c] of badNormals)add('NORMALS_INVALID','warning','$meshes.'+meshName(mi),c+' normals of mesh "'+meshName(mi)+'" are not unit length. Lighting on those vertices is too dark, too bright or black.',
  'Recalculate normals and re-export.',{where:{mesh:meshName(mi)},value:c,limit:0});
 // Validate every accessor once (bounds and NaN), including ones not drawn.
 arr('accessors').forEach((_:any,i:number)=>readAcc(i));
 return {g,findings,unchecked,nodes,draws,compressed,image:imageBytes,accessor:readAcc,sceneNodes};
}

// ------------------------------------------------------------------ helpers
export type Box={min:V3;max:V3};
export function boundsOf(draws:readonly Draw[]):Box|null{
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(const d of draws)for(const t of d.idx){const o=t*3;for(let k=0;k<3;k++){const x=d.pos[o+k];if(x<lo[k])lo[k]=x;if(x>hi[k])hi[k]=x;}}
 return lo[0]<=hi[0]?{min:lo as unknown as V3,max:hi as unknown as V3}:null;
}
/** Image size from PNG, JPEG, WebP or KTX2 headers. */
export function imageSize(b:Uint8Array):{width:number;height:number;mimeType:string}|undefined{
 const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(b.length>=24&&b[0]===0x89&&b[1]===0x50&&b[2]===0x4e&&b[3]===0x47)return {width:v.getUint32(16),height:v.getUint32(20),mimeType:'image/png'};
 if(b.length>4&&b[0]===0xff&&b[1]===0xd8){
  for(let i=2;i+9<b.length;){
   if(b[i]!==0xff){i++;continue;}
   const m=b[i+1];
   if(m>=0xc0&&m<=0xcf&&m!==0xc4&&m!==0xc8&&m!==0xcc)return {width:v.getUint16(i+7),height:v.getUint16(i+5),mimeType:'image/jpeg'};
   if(m===0xd8||m===0x01||(m>=0xd0&&m<=0xd7)){i+=2;continue;}
   i+=2+v.getUint16(i+2);
  }
  return undefined;
 }
 if(b.length>=30&&String.fromCharCode(...b.subarray(0,4))==='RIFF'&&String.fromCharCode(...b.subarray(8,12))==='WEBP'){
  const kind=String.fromCharCode(...b.subarray(12,16));
  if(kind==='VP8 ')return {width:v.getUint16(26,true)&0x3fff,height:v.getUint16(28,true)&0x3fff,mimeType:'image/webp'};
  if(kind==='VP8L'){const x=v.getUint32(21,true);return {width:(x&0x3fff)+1,height:(x>>14&0x3fff)+1,mimeType:'image/webp'};}
  if(kind==='VP8X')return {width:1+(b[24]|b[25]<<8|b[26]<<16),height:1+(b[27]|b[28]<<8|b[29]<<16),mimeType:'image/webp'};
 }
 if(b.length>=28&&b[0]===0xab&&b[1]===0x4b&&b[2]===0x54&&b[3]===0x58&&b[4]===0x20&&b[5]===0x32)return {width:v.getUint32(20,true),height:v.getUint32(24,true),mimeType:'image/ktx2'};
 return undefined;
}
/** Every texture index a material references, in any slot, extensions included. */
export function materialTextures(m:any):{slot:string;texture:number}[]{
 const out:{slot:string;texture:number}[]=[];
 const walk=(o:any,at:string)=>{if(!o||typeof o!=='object')return;for(const [k,v] of Object.entries(o)){
  if(/texture$/i.test(k)&&v&&typeof v==='object'&&Number.isInteger((v as any).index))out.push({slot:at+k,texture:(v as any).index});
  else if(v&&typeof v==='object')walk(v,at+k+'.');
 }};
 walk(m,'');return out;
}

// ------------------------------------------------------------------ silhouettes
export type SilhouetteView={id:string;yaw:number;elevation:number};
const SIL_MAT={base:[1,1,1,1],emissive:[0,0,0],normalScale:1,mode:0,cutoff:.5,double:true,unlit:true};
/** Alpha masks of draws seen from each view with one shared orthographic camera fitted to box. */
export function silhouettes(draws:readonly Draw[],box:Box,views:readonly SilhouetteView[],size=96):Uint8Array[]{
 const center=v3r([0,1,2].map(k=>(box.min[k]+box.max[k])/2)),radius=Math.max(1e-4,Math.hypot(...[0,1,2].map(k=>box.max[k]-box.min[k]))/2);
 const prims=draws.filter(d=>d.idx.length).map(d=>({pos:d.pos,idx:d.idx,uv:[] as (Float32Array|undefined)[],mat:0,flip:false}));
 const scene={prims,materials:[SIL_MAT],bounds:{min:box.min,max:box.max,size:[0,1,2].map(k=>box.max[k]-box.min[k])},triangles:0,warnings:[],textures:{sampled:0,skipped:0}} as unknown as RasterScene;
 return views.map(v=>{
  const out=new Uint8Array(size*size);
  if(!prims.length)return out;
  const y=v.yaw*Math.PI/180,e=v.elevation*Math.PI/180,dir:V3=[Math.sin(y)*Math.cos(e),Math.sin(e),Math.cos(y)*Math.cos(e)];
  const position:V3=[center[0]+dir[0]*radius*4,center[1]+dir[1]*radius*4,center[2]+dir[2]*radius*4];
  const px=rasterize(scene,{position,target:center,orthoHeight:radius*2.1},{width:size,height:size,supersample:1});
  for(let i=0;i<out.length;i++)out[i]=px.rgba[4*i+3]>=128?1:0;
  return out;
 });
}
export function iou(a:Uint8Array,b:Uint8Array){let i=0,u=0;for(let k=0;k<a.length;k++){if(a[k]&&b[k])i++;if(a[k]||b[k])u++;}return u?i/u:1;}
/**
 * Pixels of ref that are more than one pixel away from any pixel of mask (so not an outline that moved by a pixel
 * when decimated), grouped into 4-connected regions. Returns the regions, largest first, and ref's pixel count.
 */
export function lostRegions(ref:Uint8Array,mask:Uint8Array,size:number){
 const near=new Uint8Array(mask.length);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(mask[y*size+x])for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const yy=y+dy,xx=x+dx;if(yy>=0&&yy<size&&xx>=0&&xx<size)near[yy*size+xx]=1;}
 const lost=new Uint8Array(ref.length);let area=0;
 for(let k=0;k<ref.length;k++){if(ref[k])area++;if(ref[k]&&!near[k])lost[k]=1;}
 const regions:{pixels:number;cells:number[]}[]=[],stack:number[]=[];
 for(let k=0;k<lost.length;k++)if(lost[k]){
  const cells:number[]=[];lost[k]=0;stack.push(k);
  while(stack.length){const c=stack.pop()!;cells.push(c);const x=c%size,y=(c-x)/size;
   for(const [nx,ny] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]])if(nx>=0&&ny>=0&&nx<size&&ny<size&&lost[ny*size+nx]){lost[ny*size+nx]=0;stack.push(ny*size+nx);}}
  regions.push({pixels:cells.length,cells});
 }
 return {regions:regions.sort((a,b)=>b.pixels-a.pixels),area};
}
/**
 * LOD_PART_LOST: a part counts as lost when at least LOD_PART_SHARE of its own outline (and LOD_PART_MIN_PX pixels) is gone, when one
 * lost region is over LOD_REGION_SHARE of the whole outline, or when it has no namesake in the level. A warning when what went is at
 * least LOD_PART_WARN_SHARE of LOD0's outline from one side, else info.
 */
const LOD_PART_MIN_PX=6,LOD_PART_SHARE=0.5,LOD_REGION_SHARE=0.05,LOD_PART_WARN_SHARE=0.02;
/** LOD0's parts for LOD_PART_LOST: drawn nodes, or materials when LOD0 is a single node. */
function lodParts(draws:readonly Draw[],nodes:readonly MNode[],materials:any[]){
 const by=(key:(d:Draw)=>string)=>{const m=new Map<string,Draw[]>();for(const d of draws){const k=key(d);m.set(k,[...(m.get(k)??[]),d]);}return [...m].map(([name,draws])=>({name,draws}));};
 const n=by(d=>nodes[d.node].key||nodes[d.node].path||'#'+d.node);
 return n.length>1?n:by(d=>'material '+(typeof materials[d.material]?.name==='string'?materials[d.material].name:d.material));
}
const LOD_VIEWS:SilhouetteView[]=[0,45,90,135,180,225,270,315].map(yaw=>({id:'yaw '+yaw,yaw,elevation:15}));

// ------------------------------------------------------------------ coverage
/** What no GLB audit judges; listed in every report's unchecked. */
export const GLB_NOT_JUDGED:Unchecked[]=[
 {area:'visual-quality',reason:'How the asset looks is not judged: shape, proportions and style, texture content (seams, colour space, baked lighting), UV layout, and whether it is the asset that was asked for.',enable:'Render it (meshmint preview) and compare it with the request.'},
 {area:'task-requirements',reason:'Only expectations passed as options are checked. Requirements of the task that are not options (part names, materials and colours, exact placement, collider shapes, what must stay unchanged) are not.',enable:'Check each requirement of the task yourself; after editing an approved file, also run audit-diff.'},
];
/** The one-line summary every audit report carries (and the CLI prints last on stderr). */
export function coverageLine(c:{errors:number;warnings:number},unchecked:readonly Unchecked[]){
 const areas=[...new Set(unchecked.map(u=>u.area.replace(/^(before|after):/,'')))];
 const head=c.errors?c.errors+' error'+(c.errors>1?'s':'')+(c.warnings?' and '+c.warnings+' warning'+(c.warnings>1?'s':''):'')+' in the checks run.':
  c.warnings?'No errors; '+c.warnings+' warning'+(c.warnings>1?'s':'')+' to fix or explain.':'No problems found in the checks run.';
 return head+' Not verified: '+(areas.join(', ')||'nothing listed')+' (see unchecked).'+(c.errors?'':' A clean audit is not proof the asset is right: also check the task\'s own requirements.');
}

// ------------------------------------------------------------------ skin islands
/**
 * Patches of at least 3 (welded) vertices bound 100% to one joint, connected to the rest of the mesh only through vertices
 * with no weight on that joint, whose centre is more than twice as far from that joint as from a joint the surrounding
 * vertices follow. Conservative: a joint's own region (a hip around the hip joint) is never a patch like this.
 */
export function skinIslands(d:Draw,J:Float64Array,W:Float64Array,joints:(MNode|undefined)[],nodes:readonly MNode[]){
 const n=d.vertices,P=d.pos;
 const box=boundsOf([d]);if(!box)return [];
 const q=Math.max(Math.hypot(...[0,1,2].map(k=>box.max[k]-box.min[k]))*1e-5,1e-9),weld=new Map<string,number>(),id=new Int32Array(n);
 for(let i=0;i<n;i++){const k=Math.round(P[3*i]/q)+','+Math.round(P[3*i+1]/q)+','+Math.round(P[3*i+2]/q);let w=weld.get(k);if(w===undefined){w=weld.size;weld.set(k,w);}id[i]=w;}
 const V=weld.size,adj:Set<number>[]=Array.from({length:V},()=>new Set<number>());
 for(let t=0;t+2<d.idx.length;t+=3)for(const [a,b] of [[0,1],[1,2],[2,0]]){const x=id[d.idx[t+a]],y=id[d.idx[t+b]];if(x!==y){adj[x].add(y);adj[y].add(x);}}
 // Per welded vertex: joint weights (summed over its split copies, the first copy wins) and position.
 const wts:Map<number,number>[]=Array.from({length:V},()=>new Map()),pos=new Float64Array(V*3),done=new Uint8Array(V);
 for(let i=0;i<n;i++){const v=id[i];if(done[v])continue;done[v]=1;pos.set(P.subarray(3*i,3*i+3),3*v);
  let sum=0;for(let k=0;k<4;k++)sum+=Math.max(0,W[4*i+k]);if(sum<=0)continue;
  for(let k=0;k<4;k++){const w=W[4*i+k]/sum;if(w>0.01)wts[v].set(J[4*i+k],(wts[v].get(J[4*i+k])??0)+w);}}
 const jointPos=(j:number)=>{const m=joints[j]?.world;return m?[m[12],m[13],m[14]]:undefined;};
 const inSkin=new Set(joints.map(x=>x?.index)),isRoot=(j:number)=>{let p=joints[j]?.parent??-1;for(let g=0;p>=0&&g<256;g++){if(inSkin.has(p))return false;p=nodes[p]?.parent??-1;}return !!joints[j];};
 const full=(v:number)=>{for(const [j,w] of wts[v])if(w>=0.99)return j;return -1;};
 const seen=new Uint8Array(V),out:{joint:string;root:boolean;vertices:number;at:number[];far:number;near:number;neighbours:string[]}[]=[];
 for(let v=0;v<V;v++){
  const j=full(v);if(j<0||seen[v])continue;
  // The connected patch of vertices that carry j at all.
  const patch:number[]=[],stack=[v];seen[v]=1;let pure=true;const around=new Map<number,number>();
  while(stack.length){const x=stack.pop()!;patch.push(x);if(full(x)!==j)pure=false;
   for(const y of adj[x]){if(wts[y].has(j)){if(!seen[y]){seen[y]=1;stack.push(y);}}else for(const [k,w] of wts[y])around.set(k,(around.get(k)??0)+w);}}
  if(!pure||patch.length<3||!around.size)continue;
  const c=[0,1,2].map(k=>patch.reduce((s,x)=>s+pos[3*x+k],0)/patch.length),jp=jointPos(j);if(!jp)continue;
  const dist=(p:number[])=>Math.hypot(p[0]-c[0],p[1]-c[1],p[2]-c[2]),far=dist(jp);
  const others=[...around.keys()].map(k=>({k,p:jointPos(k)})).filter(x=>x.p).map(x=>({k:x.k,d:dist(x.p!)}));
  if(!others.length)continue;const near=Math.min(...others.map(x=>x.d));
  if(far>2*near&&far-near>q*1e3)out.push({joint:joints[j]?.name||'#'+j,root:isRoot(j),vertices:patch.length,at:c,far,near,
   neighbours:[...around].sort((a,b)=>b[1]-a[1]).map(([k])=>joints[k]?.name||'#'+k)});
 }
 return out;
}

// ------------------------------------------------------------------ audit
/** PIVOT_AT_EDGE: the origin within 5% of the footprint size (at least 5 mm) of an X or Z footprint edge, but inside it. */
const PIVOT_EDGE_SHARE=0.05;
function edgeOf(box:Box,size:number[]){
 const near=[0,2].map(k=>{const m=Math.max(0.005,PIVOT_EDGE_SHARE*size[k]);return size[k]>2*m&&Math.min(Math.abs(box.min[k]),Math.abs(box.max[k]))<=m?m:0;});
 if(!near[0]&&!near[1])return undefined;
 return {corner:!!(near[0]&&near[1]),margin:Math.max(near[0],near[1]),where:near[0]&&near[1]?'corner':'edge'};
}
function checkOptions(o:AuditOptions){
 if(o===null||typeof o!=='object'||Array.isArray(o))bad('$options','Expected an options object.');
 for(const k of Object.keys(o))if(!KEYS.includes(k))bad('$options.'+k,'Unknown option. Use '+KEYS.join(', ')+'.');
 if(o.profile!==undefined&&!(o.profile in AUDIT_PROFILES))bad('$options.profile','Use mobile or desktop.');
 for(const k of ['maxTriangles','maxDrawCalls','maxMaterials','maxTextures','maxTextureSize','maxJoints','maxInfluences'] as const)
  if(o[k]!==undefined&&!(Number.isInteger(o[k])&&o[k]!>=0))bad('$options.'+k,'Use a whole number of at least 0.');
 if(o.expectSize!==undefined&&!(Array.isArray(o.expectSize)&&o.expectSize.length===3&&o.expectSize.every(x=>Number.isFinite(x)&&x>=0)&&o.expectSize.some(x=>x>0)))bad('$options.expectSize','Use [x,y,z] in meters; 0 skips an axis.');
 if(o.scaleRange!==undefined&&!(Array.isArray(o.scaleRange)&&o.scaleRange.length===2&&o.scaleRange.every(x=>Number.isFinite(x)&&x>0)&&o.scaleRange[0]<o.scaleRange[1]))bad('$options.scaleRange','Use [min,max] in meters.');
 if(o.height!==undefined&&!(Array.isArray(o.height)&&o.height.length===2&&o.height.every(x=>Number.isFinite(x)&&x>0)&&o.height[0]<=o.height[1]))bad('$options.height','Use [min,max] in meters.');
 for(const k of ['sizeTolerance','groundTolerance','colliderTolerance','lodMinIoU'] as const)if(o[k]!==undefined&&!(Number.isFinite(o[k])&&o[k]!>=0&&o[k]!<=1))bad('$options.'+k,'Use a number from 0 to 1.');
 if(o.ground!==undefined&&!['floor','none'].includes(o.ground))bad('$options.ground','Use floor or none.');
 if(o.pivot!==undefined&&!['footprint','center','any'].includes(o.pivot))bad('$options.pivot','Use footprint, center or any.');
 if(o.engine!==undefined&&!['godot','unity','unreal','three'].includes(o.engine))bad('$options.engine','Use godot, unity, unreal or three.');
 if(o.lods!==undefined&&!(Array.isArray(o.lods)&&o.lods.length<=8&&o.lods.every(x=>x instanceof Uint8Array)))bad('$options.lods','Use up to 8 GLB byte arrays.');
 if(o.colliderAllow!==undefined&&!(Array.isArray(o.colliderAllow)&&o.colliderAllow.every(x=>typeof x==='string'&&x)))bad('$options.colliderAllow','Use a list of part names.');
}

/** Audit one GLB. options.lods adds lower levels given as separate files. */
export function auditGlb(glb:Uint8Array,options:AuditOptions={}):AuditReport{
 checkOptions(options);
 const o=options,findings:AuditFinding[]=[],checked:string[]=[],unchecked:Unchecked[]=[];
 const add=(code:string,severity:AuditSeverity,path:string,message:string,fix:string,extra:Partial<AuditFinding>={})=>{findings.push({code,severity,path,message,fix,...extra});};
 const profile=o.profile??'desktop',explicit=o.profile!==undefined;
 const limits:AuditBudget={...AUDIT_PROFILES[profile]};
 const flags:[keyof AuditOptions,keyof AuditBudget][]=[['maxTriangles','triangles'],['maxDrawCalls','drawCalls'],['maxMaterials','materials'],['maxTextures','textures'],['maxTextureSize','textureSize'],['maxJoints','joints'],['maxInfluences','influences']];
 const own=new Set<string>();for(const [f,k] of flags)if(o[f]!==undefined){(limits as any)[k]=o[f];own.add(k);}
 const empty:AuditStats={triangles:0,vertices:0,drawCalls:0,materials:0,textures:0,nodes:0,meshes:0,skins:0,animations:0,bounds:null,lodLevels:0,colliders:0};
 const finish=(stats:AuditStats,extra:Partial<AuditReport>={}):AuditReport=>{
  const order:Record<AuditSeverity,number>={error:0,warning:1,info:2};
  const all=findings.map(f=>o.strict&&f.severity==='warning'?{...f,severity:'error' as const}:f).sort((a,b)=>order[a.severity]-order[b.severity]);
  const warnings=all.filter(f=>f.severity!=='info'),info=all.filter(f=>f.severity==='info');
  const errors=all.filter(f=>f.severity==='error').length;
  unchecked.push(...GLB_NOT_JUDGED);
  if(checked.includes('pivot')||checked.includes('grounding')||checked.includes('skin'))unchecked.push({area:'thresholds',
   reason:'Heuristic checks use tolerances, so smaller problems pass: grounding '+r3(o.groundTolerance??Math.max(0.005,0.01*(stats.bounds?.size[1]??0)))+' m; pivot edge within 5% of the footprint; faces pointing the wrong way only from 10% of a mesh\'s area; skin patches only from 3 vertices bound 100% to a joint more than twice as far as the joints around them.',
   enable:'Pass expectations as options (expectSize, height, maxTriangles, ...) to check exact numbers.'});
  const counts={errors,warnings:warnings.length-errors,info:info.length};
  return {...outcome({ok:errors===0,checked,unchecked,warnings}),warnings,info,counts,coverage:coverageLine(counts,unchecked),
   stats,budget:{profile,explicit:explicit||own.size>0,limits},...extra};
 };
 const model=readGlbModel(glb,o.resources);
 if(!('g' in model)){findings.push(model);checked.push('validity');return finish(empty);}
 const {g}=model;
 findings.push(...model.findings);unchecked.push(...model.unchecked);
 checked.push('validity');
 const arr=(k:string):any[]=>Array.isArray(g[k])?g[k]:[];
 const nodes=model.nodes,inScene=model.sceneNodes.map(i=>nodes[i]);
 const levels=[...new Set(inScene.filter(n=>n.lodSource).map(n=>n.level))].sort((a,b)=>a-b);
 const body=model.draws.filter(d=>nodes[d.node].render&&nodes[d.node].level===(levels.length?levels[0]:0));
 const box=boundsOf(body);
 const nameOf=(i:number)=>nodes[i].key||'#'+i;
 // Unused data.
 {
  const usedMeshes=new Set(inScene.filter(n=>n.mesh!==undefined).map(n=>n.mesh!)),usedMats=new Set<number>(),usedTex=new Set<number>(),usedImg=new Set<number>();
  for(const mi of usedMeshes)for(const p of arr('meshes')[mi]?.primitives??[])if(Number.isInteger(p.material))usedMats.add(p.material);
  for(const mi of usedMats)for(const t of materialTextures(arr('materials')[mi]))usedTex.add(t.texture);
  for(const ti of usedTex){const t=arr('textures')[ti];if(!t){add('MISSING_REFERENCE','error','$textures.'+ti,'A material uses missing texture '+ti+'.','Re-export the file.');continue;}
   for(const s of [t.source,...Object.values(t.extensions??{}).map((e:any)=>e?.source)])if(Number.isInteger(s)){if(!arr('images')[s])add('MISSING_REFERENCE','error','$textures.'+ti,'Texture '+ti+' uses missing image '+s+'.','Re-export the file.');else usedImg.add(s);}}
  const unused:string[]=[];
  const count=(k:string,set:Set<number>,label:string)=>{const n=arr(k).length-arr(k).filter((_:any,i:number)=>set.has(i)).length;if(n>0)unused.push(n+' '+label);};
  count('meshes',usedMeshes,'meshes');count('materials',usedMats,'materials');count('textures',usedTex,'textures');count('images',usedImg,'images');
  const offScene=arr('nodes').length-inScene.length;if(offScene>0)unused.push(offScene+' nodes outside the active scene');
  if(unused.length)add('UNUSED_DATA','info','$file','The file carries data nothing in the active scene uses: '+unused.join(', ')+'. It adds download and import size.',
   'Purge orphan data before export (Blender: File > Clean Up > Purge Unused Data), or export selected objects only.');
 }
 if(!model.compressed&&!body.length&&!findings.some(f=>f.severity==='error'))add('EMPTY_SCENE','error','$scenes','The active scene draws no triangles, so the asset is invisible in any engine.','Export the mesh objects (check that they are in the exported scene and not hidden or excluded).');
 // Stats.
 const triangles=model.compressed?inScene.filter(n=>n.render&&n.mesh!==undefined&&n.level===(levels[0]??0)).reduce((s,n)=>s+(arr('meshes')[n.mesh!].primitives??[]).reduce((t:number,p:any)=>t+Math.floor((arr('accessors')[p.indices]?.count??0)/3),0),0)
  :body.reduce((s,d)=>s+d.triangles,0);
 const drawCalls=model.compressed?inScene.filter(n=>n.render&&n.mesh!==undefined&&n.level===(levels[0]??0)).reduce((s,n)=>s+(arr('meshes')[n.mesh!].primitives??[]).length,0):body.length;
 const mats=new Set<number>();
 for(const n of inScene)if(n.render&&n.mesh!==undefined&&n.level===(levels[0]??0))for(const p of arr('meshes')[n.mesh!].primitives??[])if(Number.isInteger(p.material))mats.add(p.material);
 const texImages=new Map<number,string>();
 for(const mi of mats)for(const t of materialTextures(arr('materials')[mi])){const tx=arr('textures')[t.texture];const src=[tx?.source,...Object.values(tx?.extensions??{}).map((e:any)=>e?.source)].find(Number.isInteger);if(src!==undefined&&!texImages.has(src))texImages.set(src,arr('materials')[mi]?.name??'material '+mi);}
 const colliderNodes=inScene.filter(n=>n.collider);
 const stats:AuditStats={...(typeof g.asset?.generator==='string'?{generator:g.asset.generator}:{}),triangles,vertices:body.reduce((s,d)=>s+d.vertices,0),drawCalls,materials:mats.size,textures:texImages.size,
  nodes:inScene.length,meshes:new Set(inScene.filter(n=>n.mesh!==undefined).map(n=>n.mesh)).size,skins:arr('skins').length,animations:arr('animations').length,
  bounds:box?{min:v3r(box.min),max:v3r(box.max),size:v3r([0,1,2].map(k=>box.max[k]-box.min[k]))}:null,lodLevels:Math.max(levels.length,1)+(o.lods?.length??0),colliders:colliderNodes.length};
 const size=box?[0,1,2].map(k=>box.max[k]-box.min[k]):null;
 // Scale and orientation.
 if(size){
  checked.push('scale');
  const big=Math.max(...size),[minSize,maxSize]=o.scaleRange??[0.02,50];
  if(big>maxSize)add('SCALE_TOO_LARGE','warning','$bounds','The asset is '+size.map(r3).join(' x ')+' m. glTF is in meters; a game asset this large was most likely exported in centimeters (100x too big) or with an extra scale.',
   'Apply scale in the modeling tool and export in meters (Blender: Unit Scale 1.0, Apply Transforms), or scale the root by 0.01. If it really is this large (terrain), pass scaleRange.',{value:r3(big),limit:maxSize});
  else if(big<minSize)add('SCALE_TOO_SMALL','warning','$bounds','The asset is only '+size.map(r4).join(' x ')+' m. It was most likely exported with a 0.01 scale (meters read as centimeters) or in kilometers.',
   'Export in meters with the real size (a crate is about 0.5-1 m), or scale the root by 100. If it really is this small, pass scaleRange.',{value:r4(big),limit:minSize});
  for(const r of model.sceneNodes.filter(i=>nodes[i].parent<0)){
   const s=arr('nodes')[r]?.scale;
   if(Array.isArray(s)&&s.length===3&&s.every((x:number)=>Math.abs(Math.abs(x)-0.01)<1e-6||Math.abs(Math.abs(x)-100)<1e-4))
    add('ROOT_SCALE','info','$nodes.'+nameOf(r),'Root node "'+nameOf(r)+'" is scaled by '+s[0]+', the mark of a centimeter/meter conversion. Engines that ignore or re-apply the root scale get the wrong size.','Apply the scale to the mesh before export.',{where:{node:nameOf(r)},value:s[0]});
  }
  const tol=o.sizeTolerance??0.1;
  const swapped=(want:number[])=>{const a=[...size].sort((x,y)=>x-y),b=[...want].sort((x,y)=>x-y);return want.every(x=>x>0)&&a.every((x,k)=>Math.abs(x-b[k])<=tol*b[k]);};
  if(o.expectSize){
   checked.push('expected-size');
   const miss=o.expectSize.map((w,k)=>w>0&&Math.abs(size[k]-w)>tol*w?k:-1).filter(k=>k>=0);
   if(miss.length){
    const axisSwap=swapped(o.expectSize);
    add(axisSwap?'AXIS_SWAPPED':'SIZE_MISMATCH','error','$bounds',axisSwap?'The size '+size.map(r3).join(' x ')+' m matches '+o.expectSize.join(' x ')+' only with axes swapped: the asset was exported Z-up or rotated 90 degrees.':
     'The asset is '+size.map(r3).join(' x ')+' m; expected '+o.expectSize.join(' x ')+' m (±'+Math.round(tol*100)+'%) on '+miss.map(k=>AXES[k]).join(', ')+'.',
     axisSwap?'Export with +Y up (Blender glTF: +Y Up on), or rotate the root -90 degrees about X and apply.':'Scale the asset on '+miss.map(k=>AXES[k]+' by '+sig(o.expectSize![k]/Math.max(size[k],1e-9))).join(', ')+', or fix the expected size.',
     {value:size.map(r3),limit:o.expectSize});
   }
  }
  if(o.height){
   checked.push('expected-height');
   const [lo,hi]=o.height,h=size[1];
   if(h<lo||h>hi){
    // Lying on its side: too short on Y while X or Z has the expected height.
    const other=h<lo?[0,2].find(k=>size[k]>=lo&&size[k]<=hi):undefined;
    add(other!==undefined?'AXIS_SWAPPED':'HEIGHT_OUT_OF_RANGE','error','$bounds',other!==undefined?'The height (Y) is '+r3(h)+' m but '+AXES[other]+' is '+r3(size[other])+' m, inside the expected '+lo+'-'+hi+' m: the asset lies on its side (exported Z-up?).':
     'The height (Y) is '+r3(h)+' m; expected '+lo+'-'+hi+' m.'+(h>hi*50?' It looks like centimeters.':h<lo/50?' It looks like a 0.01 scale.':''),
     other!==undefined?'Export with +Y up, or rotate the root -90 degrees about X and apply.':'Scale the asset by '+sig((lo+hi)/2/Math.max(h,1e-9))+' (to the middle of the range), or fix the range.',{value:r3(h),limit:o.height});
   }
  }
 }else unchecked.push({area:'scale',reason:'No readable geometry.'});
 // Grounding and pivot.
 if(box&&size&&(o.ground??'floor')==='floor'){
  checked.push('grounding');
  const tol=o.groundTolerance??Math.max(0.005,0.01*size[1]),y=box.min[1];
  if(y>tol)add('FLOATING','warning','$bounds.min.1','The lowest point is '+r3(y)+' m above y=0, so the asset floats above the floor where the engine places it.',
   'Move the mesh down by '+r3(y)+' m (or the origin to the base) and apply. If it should hover (a hanging lamp), audit with ground none.',{value:r3(y),limit:r3(tol)});
  else if(y< -tol)add('SUNK','warning','$bounds.min.1','The lowest point is '+r3(-y)+' m below y=0, so the asset sinks into the floor where the engine places it.',
   'Move the mesh up by '+r3(-y)+' m (or the origin to the base) and apply. If the base is meant to be buried, audit with ground none.',{value:r3(y),limit:r3(-tol)});
 }else if(o.ground==='none')unchecked.push({area:'grounding',reason:'ground none: the asset is not meant to stand on y=0.'});
 if(box&&size&&(o.pivot??'footprint')!=='any'){
  checked.push('pivot');
  const cx=(box.min[0]+box.max[0])/2,cz=(box.min[2]+box.max[2])/2,slack=Math.max(0.01,0.02*Math.max(size[0],size[2]));
  const out=Math.max(box.min[0]-slack,-box.max[0]-slack,box.min[2]-slack,-box.max[2]-slack,0);
  const off=Math.hypot(cx,cz);
  if(out>0)add('PIVOT_OUTSIDE_FOOTPRINT','warning','$origin','The origin is '+r3(off)+' m from the footprint center, outside the asset\'s footprint (x '+r3(box.min[0])+'..'+r3(box.max[0])+', z '+r3(box.min[2])+'..'+r3(box.max[2])+'). Engines place, rotate and snap props by their origin, so it lands offset.',
   'Set the origin to the base center (Blender: Origin to Geometry, then move it to the bottom) and apply, or move the mesh by '+[-cx,0,-cz].map(r3).join(', ')+'.',{value:[r3(cx),r3(cz)],limit:'inside footprint'});
  else if(o.pivot!=='center'&&edgeOf(box,size)){
   // Inside the footprint but on its edge or corner: the usual mark of an exporter that put the origin at a bounding-box corner.
   const e=edgeOf(box,size)!;
   add('PIVOT_AT_EDGE','warning','$origin','The origin is on the '+e.where+' of the footprint (x '+r3(box.min[0])+'..'+r3(box.max[0])+', z '+r3(box.min[2])+'..'+r3(box.max[2])+'; within '+r3(e.margin)+' m of '+(e.corner?'two edges':'an edge')+'), not under the asset. Engines place, rotate and snap props by their origin, so it rotates around that '+(e.corner?'corner':'edge')+' and lands offset.',
    'Set the origin to the base center (move the mesh by '+[-cx,0,-cz].map(r3).join(', ')+') and apply. If the edge pivot is deliberate (a door or lid hinge, a wall-mounted prop), audit with pivot any (--pivot any).',{value:[r3(cx),r3(cz)],limit:'more than '+r3(e.margin)+' m inside every footprint edge'});
  }
  else if(o.pivot==='center'&&off>Math.max(0.01,0.05*Math.max(size[0],size[2])))add('PIVOT_OFF_CENTER','warning','$origin','The origin is '+r3(off)+' m from the footprint center ('+r3(cx)+', '+r3(cz)+').',
   'Move the mesh by '+[-cx,0,-cz].map(r3).join(', ')+' so the origin sits at the base center.',{value:r3(off),limit:r3(Math.max(0.01,0.05*Math.max(size[0],size[2])))});
 }
 // Budgets.
 checked.push('budget:'+profile);
 const over=(code:string,key:keyof AuditBudget,value:number,message:string,fix:string,where?:Record<string,string|number>)=>{
  const limit=limits[key] as number;if(value<=limit)return;
  add(code,explicit||own.has(key)?'error':'warning','$budget.'+key,message.replace('{v}',String(value)).replace('{l}',String(limit))+' ('+(own.has(key)?'your limit':profile+' profile')+').',fix,{value,limit,...(where?{where}:{})});
 };
 over('BUDGET_TRIANGLES','triangles',triangles,'{v} triangles; the limit is {l}','Decimate or build LODs (meshmint lod), or remove hidden faces.');
 over('BUDGET_DRAW_CALLS','drawCalls',drawCalls,'{v} draw calls (mesh primitives); the limit is {l}','Join meshes that share a material and merge materials into an atlas.');
 over('BUDGET_MATERIALS','materials',mats.size,'{v} materials; the limit is {l}','Merge materials that differ only in color into one atlas or vertex colors.');
 over('BUDGET_TEXTURES','textures',texImages.size,'{v} texture images; the limit is {l}','Pack textures into an atlas, or drop unused maps.');
 const textures:NonNullable<AuditReport['textures']>=[];
 for(const [ii,mat] of [...texImages].sort((a,b)=>a[0]-b[0])){
  const bytes=model.image(ii),dim=bytes&&imageSize(bytes),name=arr('images')[ii]?.name??'image '+ii;
  if(!dim){unchecked.push({area:'texture-size:'+name,reason:'Image '+ii+' is external or not PNG, JPEG, WebP or KTX2, so its size is not read.'});continue;}
  textures.push({index:ii,name,...dim});
  over('TEXTURE_TOO_LARGE','textureSize',Math.max(dim.width,dim.height),'Texture "'+name+'" (material "'+mat+'") is '+dim.width+' x '+dim.height+'; the limit is {l}','Resize it to '+limits.textureSize+' px or less.',{image:name,material:mat});
  const pot=(x:number)=>x>0&&(x&(x-1))===0;
  if(!pot(dim.width)||!pot(dim.height))add('TEXTURE_NOT_POWER_OF_TWO',limits.npot,'$images.'+name,'Texture "'+name+'" is '+dim.width+' x '+dim.height+', not a power of two. Mipmaps, GPU compression (ETC/ASTC/BC) and wrapping can fail or be padded.',
   'Resize to the nearest power of two ('+[dim.width,dim.height].map(x=>2**Math.round(Math.log2(x))).join(' x ')+').',{where:{image:name,material:mat},value:[dim.width,dim.height]});
 }
 // Skins.
 const skinned=inScene.filter(n=>n.skin!==undefined&&n.mesh!==undefined);
 if(skinned.length){
  checked.push('skin');
  unchecked.push({area:'skin-deformation',reason:'Weights are read in the rest pose only: how the mesh deforms when clips play (joint collapse, volume loss, a part following the wrong bone) is not checked, except patches bound 100% to a far joint.',enable:'Play the clips (meshmint motion-preview) and look.'});
  arr('skins').forEach((s:any,si:number)=>{
   const joints=Array.isArray(s?.joints)?s.joints.length:0,name=s?.name??'skin '+si;
   over('BUDGET_JOINTS','joints',joints,'Skin "'+name+'" has {v} joints; the limit is {l}','Remove helper and twist bones that do not deform, or split the mesh.',{skin:name});
   for(const j of s?.joints??[])if(!nodes[j]?.inScene)add('SKIN_JOINT_MISSING','error','$skins.'+name,'Joint node '+j+' of skin "'+name+'" is not in the active scene.','Export the armature with the mesh.',{where:{skin:name}});
  });
  let worstInf=0,zero=0,unnorm=0,worstSum=1,range=0;const usedJoints=new Map<number,Set<number>>();
  const seen=new Set<string>();
  for(const n of skinned)(arr('meshes')[n.mesh!].primitives??[]).forEach((p:any,pi:number)=>{
   const key=n.mesh+':'+pi+':'+n.skin;if(seen.has(key))return;seen.add(key);
   const sets=[0,1,2].filter(k=>p.attributes?.['JOINTS_'+k]!==undefined);
   if(!sets.length||sets.some(k=>p.attributes['WEIGHTS_'+k]===undefined)){add('SKIN_ATTRIBUTES_MISSING','error','$meshes.'+(arr('meshes')[n.mesh!].name??n.mesh),'Skinned mesh "'+(arr('meshes')[n.mesh!].name??n.mesh)+'" primitive '+pi+' has no JOINTS_0/WEIGHTS_0, so it cannot follow the skeleton.','Re-export with skinning (Blender: Export Skinning on, and an Armature modifier on the mesh).');return;}
   const J=sets.map(k=>model.accessor(p.attributes['JOINTS_'+k])),W=sets.map(k=>model.accessor(p.attributes['WEIGHTS_'+k]));
   if(J.some(x=>!x||x.n!==4)||W.some(x=>!x||x.n!==4))return;
   const jc=arr('skins')[n.skin!]?.joints?.length??0,u=usedJoints.get(n.skin!)??new Set<number>();usedJoints.set(n.skin!,u);
   for(let i=0;i<J[0]!.count;i++){
    let sum=0,inf=0;
    for(let s=0;s<sets.length;s++)for(let k=0;k<4;k++){const w=W[s]!.data[i*4+k],j=J[s]!.data[i*4+k];if(w>0){sum+=w;inf++;if(j>=jc)range++;else u.add(j);}}
    if(inf>worstInf)worstInf=inf;
    if(sum===0)zero++;else if(Math.abs(sum-1)>0.01){unnorm++;if(Math.abs(sum-1)>Math.abs(worstSum-1))worstSum=sum;}
   }
  });
  if(range)add('SKIN_JOINT_OUT_OF_RANGE','error','$skins',range+' vertex weights point at joint indices past the skin\'s joint list.','Re-export with skinning; the joint indices do not match the skin.',{value:range,limit:0});
  if(zero)add('SKIN_WEIGHTS_ZERO','error','$skins',zero+' skinned vertices have no weight at all. Engines collapse them to the origin or leave them behind when the skeleton moves.','Assign every vertex to at least one bone (Blender: Weight Paint, Normalize All; or parent with automatic weights).',{value:zero,limit:0});
  if(unnorm)add('SKIN_WEIGHTS_NOT_NORMALIZED','error','$skins',unnorm+' skinned vertices have weights that do not sum to 1 (worst '+r3(worstSum)+'). Engines that do not renormalize shrink or stretch those vertices when the skeleton moves.','Normalize all vertex weights (Blender: Weights > Normalize All) and re-export.',{value:unnorm,limit:0});
  over('BUDGET_INFLUENCES','influences',worstInf,'A vertex is weighted to {v} bones; the limit is {l}','Limit total bone influences per vertex (Blender: Weights > Limit Total) to '+limits.influences+'.');
  // Vertices bound 100% to a joint far from them, in a patch surrounded by other joints' vertices: the mark of weights
  // filled in with a default joint (usually the root) instead of the nearest bone. Read in the rest pose, per skinned primitive.
  const islandSeen=new Set<string>();
  for(const n of skinned)(arr('meshes')[n.mesh!].primitives??[]).forEach((p:any,pi:number)=>{
   const key=n.mesh+':'+pi+':'+n.skin;if(islandSeen.has(key))return;islandSeen.add(key);
   const d=model.draws.find(x=>x.node===n.index&&x.prim===pi),J=model.accessor(p.attributes?.JOINTS_0),W=model.accessor(p.attributes?.WEIGHTS_0),s=arr('skins')[n.skin!];
   if(!d||!J||!W||J.n!==4||W.n!==4||J.count!==d.vertices||p.attributes.JOINTS_1!==undefined||!Array.isArray(s?.joints))return;
   for(const f of skinIslands(d,J.data,W.data,s.joints.map((j:number)=>nodes[j]),nodes))
    add(f.root?'SKIN_ROOT_BOUND':'SKIN_WEIGHT_ISLAND','warning','$meshes.'+(arr('meshes')[n.mesh!].name??n.mesh),f.vertices+' vertices of "'+(arr('meshes')[n.mesh!].name??n.mesh)+'" (around '+f.at.map(r3).join(', ')+') are weighted 100% to '+(f.root?'the root joint':'joint')+' "'+f.joint+'", '+r3(f.far)+' m away, while every vertex around them follows '+f.neighbours.slice(0,3).map(j=>'"'+j+'"').join(', ')+' ('+r3(f.near)+' m away). When the skeleton moves, that patch stays with "'+f.joint+'" and tears off.',
     'Give those vertices the weights of their nearest weighted neighbours (or re-run automatic weights), not a default joint.',{where:{mesh:arr('meshes')[n.mesh!].name??String(n.mesh),joint:f.joint},value:f.vertices,limit:0});
  });
  for(const [si,u] of usedJoints){
   const s=arr('skins')[si],idle=(s.joints as number[]).map((j,k)=>u.has(k)?-1:j).filter(j=>j>=0);
   if(idle.length)add('SKIN_UNUSED_JOINTS','info','$skins.'+(s.name??'#'+si),idle.length+' of '+s.joints.length+' joints of skin "'+(s.name??'#'+si)+'" deform no vertex: '+idle.slice(0,8).map(j=>nodes[j]?.name||'#'+j).join(', ')+(idle.length>8?', ...':'')+'. Often fine (roots, IK targets, sockets); each still costs a matrix per frame.',
    'Remove bones that neither deform nor serve as attachment points, if the joint budget is tight.',{value:idle.length});
  }
 }
 // Animations.
 if(arr('animations').length){
  checked.push('animation');
  const names=new Map<string,number>();
  arr('animations').forEach((a:any,ai:number)=>{
   const name=typeof a?.name==='string'&&a.name?a.name:'',label=name||'#'+ai,path='$animations.'+label;
   if(!name)add('ANIMATION_UNNAMED','warning',path,'Animation '+ai+' has no name; engines call it "Animation_'+ai+'" or similar, and code that plays clips by name cannot find it.','Name the action/clip before export.',{where:{animation:ai}});
   else names.set(name,(names.get(name)??0)+1);
   let lo=Infinity,hi=-Infinity;
   (a?.samplers??[]).forEach((s:any,si:number)=>{
    const I=model.accessor(s?.input),O=model.accessor(s?.output);if(!I||!O)return;
    for(let k=0;k<I.count;k++){const t=I.data[k];if(k&&t<=I.data[k-1]){add('ANIMATION_TIMES','error',path,'Sampler '+si+' of "'+label+'" has keyframe times that do not increase (at key '+k+').','Re-export; remove duplicate keys at the same time.',{where:{animation:label,sampler:si}});break;}}
    lo=Math.min(lo,I.data[0]);hi=Math.max(hi,I.data[I.count-1]);
    const ch=(a.channels??[]).find((c:any)=>c?.sampler===si),cubic=s.interpolation==='CUBICSPLINE';
    if(ch&&ch.target?.path!=='weights'&&O.count!==I.count*(cubic?3:1))add('ANIMATION_SAMPLER_MISMATCH','error',path,'Sampler '+si+' of "'+label+'" has '+O.count+' values for '+I.count+' keys.','Re-export the clip.',{where:{animation:label,sampler:si}});
   });
   for(const c of a?.channels??[]){
    if(!a.samplers?.[c?.sampler])add('MISSING_REFERENCE','error',path,'A channel of "'+label+'" uses missing sampler '+c?.sampler+'.','Re-export the clip.');
    if(c?.target?.node!==undefined&&!nodes[c.target.node]?.inScene)add('ANIMATION_TARGET_MISSING','error',path,'A channel of "'+label+'" animates node '+c.target.node+', which is not in the active scene.','Export the animated objects with the clip.',{where:{animation:label}});
   }
   if(Number.isFinite(lo)&&hi-lo<=0)add('ANIMATION_ZERO_LENGTH','warning',path,'Clip "'+label+'" lasts 0 s (every key at '+r3(lo)+' s). Engines play it as a single frame, or skip it.','Bake the full frame range of the action, or remove the clip if it is a pose.',{where:{animation:label},value:0});
  });
  for(const [n,c] of names)if(c>1)add('ANIMATION_DUPLICATE_NAME','warning','$animations.'+n,c+' clips are named "'+n+'"; engines keep one or rename the rest.','Give every clip a unique name.',{where:{animation:n}});
 }
 // Colliders.
 const isGlb=glb.length>=4&&glb[0]===0x67&&glb[1]===0x6c&&glb[2]===0x54&&glb[3]===0x46;
 if(model.compressed)unchecked.push({area:'colliders',reason:'Geometry is compressed.'});
 else if(!isGlb)unchecked.push({area:'colliders',reason:'Collider coverage reads .glb files only.',enable:'Export as .glb to check colliders.'});
 else{
  let cov:ReturnType<typeof auditColliderCoverage>|undefined;
  try{cov=auditColliderCoverage(glb,{...(o.colliderTolerance!==undefined?{tolerance:o.colliderTolerance}:{}),...(o.colliderAllow?{allow:o.colliderAllow}:{})});}
  catch(e){unchecked.push({area:'colliders',reason:'Collider coverage could not read this file: '+(e instanceof Error?e.message:String(e))});}
  if(cov){
   if(!cov.colliders.length){
    if(o.expectCollider)add('COLLIDER_MISSING','error','$colliders','No collider: no extras.meshmint collider marker and no engine-named collision mesh (Godot -col/-colonly/-convcolonly, Unreal UCX_/UBX_).','Add a collision mesh named for your engine (Godot: "<name>-colonly"; Unreal: "UCX_<MeshName>_00"), or a MeshMint collider.');
    else unchecked.push({area:'colliders',reason:'The file has no collider.',enable:'Pass expectCollider (CLI --expect-collider) if it must have one.'});
   }else{
    checked.push('collider-coverage');unchecked.push(...cov.unchecked);
    for(const w of cov.warnings)if(w.code!=='COLLIDER_NONE')add(w.code,'warning',w.path,w.message,w.code==='COLLIDER_UNCOVERED'?'Add or grow a collider over those parts, or allow them (colliderAllow) if they should not block.':
     w.code==='COLLIDER_OVERSIZED'?'Shrink the collider to the visible body.':w.code==='COLLIDER_BELOW_FLOOR'?'Raise the collider\'s bottom to the asset\'s lowest point.':'Grow or move the collider to cover the part, or allow it (colliderAllow) if it may stick out.');
   }
  }
 }
 // LODs.
 const partName=(n:MNode)=>n.name.replace(LOD_SUFFIX,'').replace(LOD_PREFIX,'');
 const chain:{level:number;source:string;draws:Draw[];parts:string[];begin?:number;end?:number|null;coverage?:number}[]=levels.map(L=>{
  const meta=(inScene.find(n=>n.level===L&&n.lodSource==='meshmint')?.extras as any)?.meshmint;
  return {level:L,source:inScene.find(n=>n.level===L&&n.lodSource)?.lodSource??'name',draws:model.draws.filter(d=>nodes[d.node].render&&nodes[d.node].level===L),
   parts:model.draws.filter(d=>nodes[d.node].render&&nodes[d.node].level===L).map(d=>partName(nodes[d.node])),
   ...(meta?{begin:meta.begin,end:meta.end}:{})};
 });
 // MSFT_screencoverage lives on the LOD0 node: one value per level.
 const msft=inScene.map(n=>arr('nodes')[n.index]).find((n:any)=>n?.extensions?.MSFT_lod&&Array.isArray(n?.extras?.MSFT_screencoverage));
 if(msft)msft.extras.MSFT_screencoverage.forEach((c:number,i:number)=>{if(chain[i])chain[i].coverage=c;});
 const extra=(o.lods??[]).map((b,i)=>{const m=readGlbModel(b,o.resources);
  if(!('g' in m)){add('LOD_FILE_INVALID','error','$lods.'+(i+1),'LOD file '+(i+1)+': '+m.message,m.fix);return null;}
  return {level:(chain.length?chain[chain.length-1].level:0)+i+1,source:'file '+(i+1),draws:m.draws.filter(d=>m.nodes[d.node].render),parts:m.draws.filter(d=>m.nodes[d.node].render).map(d=>partName(m.nodes[d.node]))};});
 if(o.lods?.length&&!chain.length)chain.push({level:0,source:'file 0',draws:body,parts:body.map(d=>partName(nodes[d.node]))});
 for(const e of extra)if(e)chain.push(e);
 let lodReport:AuditLod[]|undefined;
 if(chain.length>1){
  checked.push('lod-triangles');
  const views=o.silhouettes===false||model.compressed?undefined:LOD_VIEWS;
  if(views)checked.push('lod-silhouettes','lod-parts');else unchecked.push({area:'lod-silhouettes',reason:model.compressed?'Geometry is compressed.':'silhouettes: false.'});
  if(views)unchecked.push({area:'lod-detail',reason:'LOD outlines are compared at '+chain.slice(1).map((_,i)=>'LOD'+chain[i+1].level+' '+Math.max(24,96>>i)+' px').join(', ')+' from 8 yaws, 15 degrees up. A part counts as lost when at least 6 px and half of its own outline are gone, or when it has no namesake in the level; a smaller part, a part hidden inside the outline from every view, and colour or texture changes between levels are not compared.',
   enable:'Preview each level next to LOD0 at the distance it switches in.'});
  const minIoU=o.lodMinIoU??0.85;
  // Level k is seen at about half the screen size of level k-1, so it is compared at that pixel size: 96 px for LOD1, 48 for LOD2, ...
  const ref=boundsOf(chain[0].draws),px=(i:number)=>Math.max(24,96>>(i-1)),refMasks=new Map<number,Uint8Array[]>();
  const lost=new Map<number,{part?:string;pixels:number;partShare?:number;outline:number;view:string;size:number}>(),partMasks=new Map<number,{name:string;masks:Uint8Array[]}[]>();
  lodReport=chain.map((c,i)=>{
   const tris=c.draws.reduce((s,d)=>s+d.triangles,0),r:AuditLod={level:c.level,source:c.source,triangles:tris};
   if(c.begin!==undefined)r.begin=c.begin;if(c.end!==undefined)r.end=c.end;if(c.coverage!==undefined)r.coverage=c.coverage;
   if(i>0&&views&&ref){
    const size=px(i),masks=silhouettes(c.draws,ref,views,size);
    if(!refMasks.has(size))refMasks.set(size,silhouettes(chain[0].draws,ref,views,size));
    let worst=1,at='';masks.forEach((m,k)=>{const v=iou(refMasks.get(size)![k],m);if(v<worst){worst=v;at=views[k].id;}});
    r.iou=r4(worst);r.worstView=at||views![0].id;
    // A part that is gone: LOD0 pixels more than a pixel from the level's outline (not an edge moved by decimation).
    const refM=refMasks.get(size)!,found=masks.map((m,k)=>lostRegions(refM[k],m,size));
    let big:{pixels:number;share:number;view:number}|undefined;
    found.forEach(({regions,area},k)=>{const top=regions[0];if(top&&area&&(!big||top.pixels>big.pixels))big={pixels:top.pixels,share:top.pixels/area,view:k};});
    r.lostPixels=big?.pixels??0;
    if(big&&big.pixels>=LOD_PART_MIN_PX){
     // Which LOD0 part (node; or material when LOD0 is one node) those pixels belong to, and how much of that part's own outline is gone.
     if(!partMasks.has(size))partMasks.set(size,lodParts(chain[0].draws,nodes,arr('materials')).map(p=>({name:p.name,masks:silhouettes(p.draws,ref,views,size)})));
     let best:{part:string;pixels:number;share:number;view:number}|undefined;
     for(const p of partMasks.get(size)!)p.masks.forEach((pm,k)=>{
      const lostMask=new Uint8Array(pm.length);for(const g of found[k].regions)for(const c of g.cells)lostMask[c]=1;
      let own=0,gone=0;for(let q=0;q<pm.length;q++)if(pm[q]){own++;if(lostMask[q])gone++;}
      if(own&&gone>=LOD_PART_MIN_PX&&gone/own>=LOD_PART_SHARE&&(!best||gone>best.pixels))best={part:p.name,pixels:gone,share:gone/own,view:k};
     });
     if(best)lost.set(i,{part:best.part,pixels:best.pixels,partShare:best.share,outline:best.pixels/found[best.view].area,view:views[best.view].id,size});
     else if(big.share>=LOD_REGION_SHARE)lost.set(i,{pixels:big.pixels,outline:big.share,view:views[big.view].id,size});
    }
   }
   return r;
  });
  // Parts dropped by name: LOD0 parts with no namesake in the level, when the levels name their parts alike. Dropping some
  // copies of a repeated part (rib-1, rib-3 of rib-0..7) thins it and is not counted; a unique part (a handle, a finial) is.
  const stem=(n:string)=>n.replace(/[-_. ]?\d+$/,'');
  const own=[...new Set(chain[0].parts.filter(Boolean))];
  const dropped=new Map<number,{parts:string[];share:number}>();
  for(let i=1;i<chain.length;i++){
   const have=new Set(chain[i].parts),stems=new Set(chain[i].parts.map(stem));
   if(own.length<2||own.filter(n=>have.has(n)).length*2<own.length)continue;
   const gone=own.filter(n=>!have.has(n)&&!stems.has(stem(n)));
   if(!gone.length)continue;
   // How much of LOD0's outline went with them: their pixels more than 1 px from the level's outline, at 96 px, worst view.
   let share=0;
   if(views&&ref){const all=refMasks.get(96)??silhouettes(chain[0].draws,ref,views,96),lm=silhouettes(chain[i].draws,ref,views,96),pm=silhouettes(chain[0].draws.filter((d,k)=>gone.includes(chain[0].parts[k])),ref,views,96);
    share=Math.max(0,...pm.map((m,k)=>{const {regions,area}=lostRegions(all[k],lm[k],96);let g=0;for(const r of regions)for(const c of r.cells)if(m[c])g++;return area?g/area:0;}));}
   dropped.set(i,{parts:gone,share});
  }
  for(let i=1;i<lodReport.length;i++){
   const a=lodReport[i-1],b=lodReport[i];
   if(b.level!==a.level+1)add('LOD_GAP','warning','$lods','LOD'+a.level+' is followed by LOD'+b.level+'; a level is missing.','Rename the levels to run LOD0, LOD1, LOD2 without gaps.',{value:[a.level,b.level]});
   if(b.triangles>=a.triangles)add('LOD_TRIANGLES_NOT_DECREASING','error','$lods.'+b.level,'LOD'+b.level+' has '+b.triangles+' triangles, not fewer than LOD'+a.level+' ('+a.triangles+'). It costs as much or more while looking worse.',
    'Decimate LOD'+b.level+' below LOD'+a.level+' (typically 50% per level), or check that the levels are not swapped.',{where:{level:b.level},value:b.triangles,limit:a.triangles-1});
   if(b.iou!==undefined&&b.iou<minIoU)add('LOD_SILHOUETTE','warning','$lods.'+b.level,'LOD'+b.level+'\'s silhouette overlaps LOD0\'s by only '+b.iou+' (worst view: '+b.worstView+', 15 degrees up, '+px(i)+' px, about its size on screen when it switches in). The outline visibly pops when the level switches.',
    'Keep the outline when decimating (protect border edges, do not drop large parts), or move LOD'+b.level+' further away.',{where:{level:b.level},value:b.iou,limit:minIoU});
   const drop=dropped.get(i),gone=lost.get(i);
   if(drop||gone){
    const share=Math.max(drop?.share??0,gone?.outline??0),parts=[...new Set([...(drop?.parts??[]),...(gone?.part?[gone.part]:[])])],many=parts.length>1;
    add('LOD_PART_LOST',share>=LOD_PART_WARN_SHARE?'warning':'info','$lods.'+b.level,[
     drop?'LOD'+b.level+' has no '+drop.parts.slice(0,8).map(n=>'"'+n+'"').join(', ')+(drop.parts.length>8?', ...':'')+' ('+(drop.parts.length>1?'parts':'a part')+' of LOD0 with no namesake in this level).':'',
     gone?.part?'LOD'+b.level+' lost most of "'+gone.part+'": '+Math.round(gone.partShare!*100)+'% of its outline ('+gone.pixels+' px) is more than 1 px from LOD'+b.level+'\'s outline (view '+gone.view+', 15 degrees up, '+gone.size+' px).':
     gone?'LOD'+b.level+' lost a piece of the outline: '+gone.pixels+' px in one region, more than 1 px from its outline (view '+gone.view+', 15 degrees up, '+gone.size+' px).':'',
     share>=LOD_PART_WARN_SHARE?'That is '+Math.round(share*1000)/10+'% of LOD0\'s outline from that side: players see '+(many?'them':'it')+' vanish when the level switches in, even though the overall silhouette overlap may still pass.':
      'That is '+Math.round(share*1000)/10+'% of LOD0\'s outline, likely unnoticeable at that distance; check that it was meant.'].filter(Boolean).join(' '),
     parts.length?'Keep '+parts.map(n=>'"'+n+'"').join(', ')+' in LOD'+b.level+' (decimate, do not delete); if dropping '+(many?'them':'it')+' at this distance is intended, say so where you report the result.':'Keep the missing piece in LOD'+b.level+' (decimate it, do not delete it), or move LOD'+b.level+' further away.',
     {where:{level:b.level,...(parts.length?{part:parts.join(',')}:{}),...(gone?{view:gone.view}:{})},value:r4(share),limit:LOD_PART_WARN_SHARE});
   }
   if(a.begin!==undefined&&b.begin!==undefined&&!(b.begin>a.begin))add('LOD_RANGES_NOT_INCREASING','error','$lods.'+b.level,'LOD'+b.level+' begins at '+b.begin+' m, not after LOD'+a.level+' ('+a.begin+' m).','Give each level a larger switch distance than the one before.',{value:b.begin,limit:a.begin});
   if(a.end!==undefined&&a.end!==null&&b.begin!==undefined&&Math.abs(a.end-b.begin)>1e-6)add('LOD_RANGES_GAP','warning','$lods.'+b.level,'LOD'+a.level+' ends at '+a.end+' m but LOD'+b.level+' begins at '+b.begin+' m: the asset '+(a.end<b.begin?'disappears':'draws twice')+' in between.','Make each level begin where the previous one ends.',{value:[a.end,b.begin]});
   if(a.coverage!==undefined&&b.coverage!==undefined&&!(b.coverage<a.coverage))add('LOD_RANGES_NOT_INCREASING','error','$lods.'+b.level,'MSFT_screencoverage for LOD'+b.level+' ('+b.coverage+') is not below LOD'+a.level+' ('+a.coverage+').','List screen coverages in decreasing order.',{value:b.coverage,limit:a.coverage});
  }
 }
 // Engine import readiness.
 if(o.engine){
  const e=o.engine;checked.push('engine:'+e);
  const named=inScene.filter(n=>n.name);
  const dup=new Map<string,number>();for(const n of named)dup.set(n.name,(dup.get(n.name)??0)+1);
  const dups=[...dup].filter(([,c])=>c>1).map(([n])=>n);
  if(dups.length)add('ENGINE_DUPLICATE_NAMES','warning','$nodes','Node names used more than once: '+dups.slice(0,10).join(', ')+(dups.length>10?', ...':'')+'. '+(e==='godot'?'Godot renames the copies, so scripts and import settings that use the name hit one of them.':e==='unreal'?'Unreal names imported meshes after nodes; duplicates collide or get suffixes.':'Code that finds parts by name gets the first one only.'),
   'Give every node a unique name.',{value:dups.length});
  const engineColliders=inScene.filter(n=>n.collider==='godot'||n.collider==='godot-visible'||n.collider==='unreal');
  const foreign=engineColliders.filter(n=>e==='godot'?n.collider==='unreal':e==='unreal'?n.collider!=='unreal':true);
  if(foreign.length)add('ENGINE_COLLIDER_UNREAD','warning','$colliders',(e==='godot'||e==='unreal'?'':'')+foreign.length+' collision mesh'+(foreign.length>1?'es':'')+' ('+foreign.slice(0,6).map(n=>n.name).join(', ')+') use'+(foreign.length>1?'':'s')+' another engine\'s naming. '+
   ({godot:'Godot imports them as visible meshes with no collision.',unreal:'Unreal imports them as visible meshes with no collision.',unity:'glTFast imports them as visible meshes; Unity adds no collider from names.',three:'three.js draws them as visible meshes.'} as Record<string,string>)[e],
   e==='godot'?'Rename them "<name>-colonly" (or -convcolonly).':e==='unreal'?'Rename them "UCX_<RenderMeshName>_00".':e==='unity'?'Add colliders in Unity (or MeshMint markers with MeshMintImporter.cs) and delete these meshes, or hide them by name on import.':'Hide them on load (mesh.visible = false) and build physics shapes from them.',{value:foreign.length});
  if(e==='godot'){
   const invalid=named.filter(n=>/[.:@/"%]/.test(n.name));
   if(invalid.length)add('ENGINE_NAME_CHANGED','warning','$nodes','Godot replaces . : @ / " % in node names, so '+invalid.slice(0,8).map(n=>'"'+n.name+'"').join(', ')+' import under other names; scripts and NodePaths that use them break.','Rename them with letters, digits, - and _ only.',{value:invalid.length});
   const SUFFIX=/[-$_](rigid|vehicle|wheel|navmesh|occ|occonly|noimp)\d*$/i;
   for(const n of named)if(SUFFIX.test(n.name))add('ENGINE_GODOT_SUFFIX','warning','$nodes.'+n.key,'Godot reads the end of "'+n.name+'" ('+n.name.match(SUFFIX)![0]+') as an import instruction and will not import it as a plain mesh.','Rename the node unless the instruction is intended.',{where:{node:n.key}});
   for(const n of named)if(n.mesh!==undefined&&n.render&&!godotCollisionHint(n.name)&&GODOT_NEAR.test(n.name))add('ENGINE_HINT_NOT_RECOGNISED','warning','$nodes.'+n.key,'"'+n.name+'" looks like a collision mesh, but Godot reads collision only from a name that ends in -colonly, -convcolonly, -col or -convcol (or _colonly, ...; any case; trailing digits ignored). It imports "'+n.name+'" as a visible mesh with no collision.',
    'Rename it "'+n.name.replace(GODOT_NEAR_TAIL,'')+'-colonly" (hidden collision) or "-convcolonly" (convex); or, if it is meant to be drawn, rename it so it does not look like a collider.',{where:{node:n.key}});
   for(const n of named)if((GODOT_HIDDEN.test(n.name)||GODOT_VISIBLE.test(n.name))&&n.mesh===undefined)add('ENGINE_COLLIDER_EMPTY','warning','$nodes.'+n.key,'"'+n.name+'" has a Godot collision suffix but no mesh, so Godot makes no shape from it.','Put the suffix on the mesh object itself.',{where:{node:n.key}});
   if(arr('extensionsRequired').includes('KHR_draco_mesh_compression'))add('ENGINE_EXTENSION_UNSUPPORTED','error','$extensionsRequired','The file requires KHR_draco_mesh_compression, which Godot 4\'s glTF importer does not decode.','Export without Draco compression for Godot.');
  }
  if(e==='unreal'){
   const renderNames=new Set([...inScene.filter(n=>n.render&&n.mesh!==undefined).flatMap(n=>[n.name,arr('meshes')[n.mesh!]?.name])].filter(Boolean));
   for(const n of named)if(n.mesh!==undefined&&n.collider!=='unreal'&&UNREAL_NEAR.test(n.name)){
    const exact=/^(UBX|UCX|USP|UCP)[-. ]/.test(n.name)||/^(UBX|UCX|USP|UCP)[A-Za-z0-9]/.test(n.name);
    add('ENGINE_HINT_NOT_RECOGNISED','warning','$nodes.'+n.key,'"'+n.name+'" looks like an Unreal collision mesh, but '+(exact?'Unreal reads collision only from the prefixes UCX_, UBX_, USP_ and UCP_ followed by an underscore, so it imports this as a visible mesh.':'the documented prefixes are upper case (UCX_, UBX_, USP_, UCP_); importers that compare them case-sensitively import this as a visible mesh.'),
     'Rename it "'+n.name.slice(0,3).toUpperCase()+'_'+n.name.slice(3).replace(/^[-_. ]/,'')+'" (the rest being the render mesh\'s exact name and _00).',{where:{node:n.key}});
   }
   for(const n of inScene.filter(n=>n.collider==='unreal')){
    const target=n.name.replace(UNREAL,'').replace(/_\d+$/,'');
    if(!renderNames.has(target))add('ENGINE_COLLIDER_NAME','warning','$nodes.'+n.key,'Unreal attaches "'+n.name+'" to a static mesh named "'+target+'", and there is none (render meshes: '+[...renderNames].slice(0,6).join(', ')+'). It imports as a visible mesh or is dropped.',
     'Rename it '+n.name.match(UNREAL)![0]+'<RenderMeshName>_00, with the render mesh\'s exact name.',{where:{node:n.key}});
   }
   if(skinned.length&&inScene.some(n=>n.collider==='unreal'))add('ENGINE_UNREAL_SKINNED','warning','$colliders','UCX_/UBX_ collision applies to static meshes; a skeletal mesh takes its collision from a Physics Asset.','Build a Physics Asset in Unreal and delete the collision meshes.');
  }
  const nameLods=levels.length>1&&chain.some(c=>c.source==='name'||c.source==='MSFT_lod');
  const mmLods=levels.length>1&&chain.some(c=>c.source==='meshmint');
  if(nameLods)add('ENGINE_LOD_UNREAD','warning','$lods',({godot:'Godot does not read _LODn names or MSFT_lod from glTF: it imports every level and draws them all at once (it generates its own mesh LODs).',
   unity:'glTFast does not build a LODGroup from _LODn names or MSFT_lod: every level is imported and drawn at once.',unreal:'Unreal\'s glTF import does not build a LOD chain from _LODn names or MSFT_lod: the levels import as separate geometry.',
   three:'GLTFLoader adds every level to the scene and draws them all at once; it does not read _LODn names or MSFT_lod.'} as Record<string,string>)[e],
   e==='godot'?'Ship LOD0 only and let Godot generate LODs, or set visibility ranges per level (meshmint lod --engine godot writes them in the .import file).':e==='unity'?'Build the LODGroup in an import script (MeshMintImporter.cs does it for MeshMint LOD files), or import LOD0 only.':
   e==='unreal'?'Export one file per level and import them as LODs of one static mesh (meshmint lod --engine unreal writes lod0.glb, lod1.glb, ...).':'Wrap the levels in THREE.LOD after loading (engines/three/meshmint-three.mjs does it for MeshMint LOD files).');
  else if(mmLods)add('ENGINE_LOD_HELPER','info','$lods','The LOD levels carry MeshMint switch distances; '+({godot:'Godot applies them through the .import file and meshmint_import.gd written next to the GLB.',unity:'Unity builds the LODGroup through MeshMintImporter.cs.',unreal:'Unreal needs one file per level; use meshmint lod --engine unreal.',three:'call applyMeshMint (engines/three/meshmint-three.mjs) after loading.'} as Record<string,string>)[e],
   'Ship the helper files with the GLB (see examples/ENGINES.md).');
  if(inScene.some(n=>n.collider==='marker')&&e!=='three')add('ENGINE_COLLIDER_HELPER','info','$colliders','MeshMint collider markers are empty nodes with extras; '+({godot:'Godot makes no collision from them. Build with --engine godot to get -convcolonly meshes.',unity:'Unity needs MeshMintImporter.cs to turn them into BoxColliders.',unreal:'Unreal makes no collision from them. Build with --engine unreal to get UBX_ meshes.'} as Record<string,string>)[e],'See examples/ENGINES.md.');
  unchecked.push({area:'engine-import',reason:'The engine itself was not run; these checks read names and structure only.',enable:'Import into the engine and look (examples/ENGINES.md lists the manual checks).'});
 }else unchecked.push({area:'engine-import',reason:'No engine given.',enable:'Pass engine (CLI --engine godot|unity|unreal|three) to check names, colliders and LODs against that importer.'});
 return finish(stats,{...(lodReport?{lods:lodReport}:{}),...(textures.length?{textures}:{})});
}
