import {RecipeError} from './compile.js';
import {outcome,type OutcomeWarning,type Unchecked} from './outcome.js';
import type {V3} from './types.js';

/**
 * Collider coverage, read from a GLB: do the collision boxes cover the visible
 * mesh? Works on any GLB with MeshMint collider markers (extras.meshmint.kind
 * "collider") or engine-named collision meshes (Godot -col/-colonly/-convcol/
 * -convcolonly, Unreal UBX_/UCX_/USP_/UCP_). A mesh collider counts as the
 * bounding box of its vertices in its own node frame, which is exact for box
 * meshes and generous for hulls.
 *
 * Warnings (all judgement calls, so a build reports them and never fails):
 * - COLLIDER_PARTIAL: a visible part is partly inside a collider but has
 *   vertices outside every collider by more than the tolerance (one per part).
 * - COLLIDER_UNCOVERED: parts that no collider reaches at all (one warning).
 *   Parts named in options.allow, or in a collider's extras.meshmint.allowOutside
 *   (recipe: collider.allowOutside), may stick out and raise neither.
 * - COLLIDER_BELOW_FLOOR: a collider reaches below the lowest visible vertex.
 * - COLLIDER_OVERSIZED: a collider reaches past the visible bounds by more than
 *   10% of the body's size on that axis.
 * The asset is read in its rest pose. Skinned meshes are not checked (listed in
 * unchecked). In a multi-LOD scene only level 0 is checked.
 */
export type ColliderCoverageOptions={
 /** Overhang in meters that is ignored. Default 0.005. */
 tolerance?:number;
 /** Part ids (node names) allowed to stick out. "name*" matches a prefix; a group id covers its children. */
 allow?:readonly string[];
 /** Fraction of the body's size a collider may reach past the visible bounds on each side. Default 0.1. */
 oversize?:number;
};
export type ColliderBox={id:string;kind:'marker'|'mesh';min:V3;max:V3};
/** outside: the largest distance of a vertex from every collider. uncovered: no vertex is inside any collider. */
export type PartOverhang={id:string;outside:number;side:string;vertices:number;of:number;uncovered?:true;allowed?:true};
export type ColliderCoverageReport=ReturnType<typeof outcome>&{
 colliders:ColliderBox[];floor:number|null;bodyBounds:{min:V3;max:V3}|null;tolerance:number;parts:PartOverhang[];
};
type Mat=number[];
type Node={name?:string;mesh?:number;skin?:number;children?:number[];translation?:number[];rotation?:number[];scale?:number[];matrix?:number[];
 extras?:{meshmint?:{kind?:string;size?:number[];level?:number;allowOutside?:unknown}};
 extensions?:{EXT_mesh_gpu_instancing?:{attributes?:{TRANSLATION?:number;ROTATION?:number;SCALE?:number}}}};
type Doc={scene?:number;scenes?:{nodes?:number[]}[];nodes?:Node[];meshes?:{primitives:{attributes?:{POSITION?:number}}[]}[];
 accessors?:{bufferView?:number;byteOffset?:number;componentType:number;count:number;type:string}[];
 bufferViews?:{byteOffset?:number;byteLength:number;byteStride?:number}[];animations?:unknown[]};

const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'COLLIDER_COVERAGE',path,message,severity:'error'}]);};
const GODOT_COLLISION=/[-$_](col|colonly|convcol|convcolonly)\d*$/i;
const UNREAL_COLLISION=/^(UBX|UCX|USP|UCP)_/;
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const matmul=(a:Mat,b:Mat):Mat=>identity.map((_,i)=>{const r=i%4,c=i-r;return a[r]*b[c]+a[r+4]*b[c+1]+a[r+8]*b[c+2]+a[r+12]*b[c+3];});
function trs(t:number[]=[0,0,0],q:number[]=[0,0,0,1],s:number[]=[1,1,1]):Mat{
 const [x,y,z,w]=q,[a,b,c]=s;
 return [(1-2*(y*y+z*z))*a,2*(x*y+w*z)*a,2*(x*z-w*y)*a,0,2*(x*y-w*z)*b,(1-2*(x*x+z*z))*b,2*(y*z+w*x)*b,0,
  2*(x*z+w*y)*c,2*(y*z-w*x)*c,(1-2*(x*x+y*y))*c,0,t[0],t[1],t[2],1];
}
const apply=(m:Mat,p:readonly number[]):V3=>[p[0]*m[0]+p[1]*m[4]+p[2]*m[8]+m[12],p[0]*m[1]+p[1]*m[5]+p[2]*m[9]+m[13],p[0]*m[2]+p[1]*m[6]+p[2]*m[10]+m[14]];
const v3=(f:(k:number)=>number):V3=>[f(0),f(1),f(2)];
const r4=(v:number)=>Math.round(v*1e4)/1e4;
const r3=(v:number)=>Math.round(v*1e3)/1e3;

function readGlb(bytes:Uint8Array){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length<28||v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||v.getUint32(16,true)!==0x4e4f534a)return fail('$asset','Expected a GLB 2.0 file.');
 const len=v.getUint32(12,true),end=20+len;
 let g:Doc;try{g=JSON.parse(new TextDecoder().decode(bytes.subarray(20,end)));}catch{return fail('$asset','Malformed GLB JSON.');}
 const bin=end+8<=bytes.length&&v.getUint32(end+4,true)===0x004e4942?end+8:-1;
 const positions=(i:number):V3[]=>{
  const a=g.accessors?.[i],b=g.bufferViews?.[a?.bufferView??-1];
  if(!a||!b||bin<0||a.componentType!==5126||(a.type!=='VEC3'&&a.type!=='VEC4'))return fail('$asset.accessors','Unsupported accessor '+i+'. Use float positions in the embedded buffer.');
  const lanes=a.type==='VEC4'?4:3,stride=b.byteStride??lanes*4,start=bin+(b.byteOffset??0)+(a.byteOffset??0);
  if(start+(a.count-1)*stride+lanes*4>bytes.length)return fail('$asset.accessors','Accessor '+i+' runs past the buffer.');
  return Array.from({length:a.count},(_,j)=>v3(k=>v.getFloat32(start+j*stride+k*4,true)));
 };
 return {g,positions,rows:(i:number,type:string)=>{
  const a=g.accessors?.[i];if(!a||a.type!==type)return fail('$asset.accessors','Unsupported instancing accessor '+i+'.');
  const b=g.bufferViews?.[a.bufferView??-1],lanes=type==='VEC4'?4:3,stride=b?.byteStride??lanes*4,start=bin+(b?.byteOffset??0)+(a.byteOffset??0);
  return Array.from({length:a.count},(_,j)=>Array.from({length:lanes},(_,k)=>v.getFloat32(start+j*stride+k*4,true)));
 }};
}

const allowed=(names:readonly string[],rules:ReadonlySet<string>)=>names.some(n=>[...rules].some(r=>r.endsWith('*')?n.startsWith(r.slice(0,-1)):n===r));
const AXES=['X','Y','Z'];

/** Check collider coverage of a GLB. ok is false when any warning is raised; a build reports the same warnings without failing. */
export function auditColliderCoverage(glb:Uint8Array,options:ColliderCoverageOptions={}):ColliderCoverageReport{
 const o=options??{};
 if(o===null||typeof o!=='object'||Array.isArray(o))fail('$options','Expected an object with tolerance, allow or oversize.');
 for(const k of Object.keys(o))if(!['tolerance','allow','oversize'].includes(k))fail('$options.'+k,'Unknown field. Use tolerance, allow or oversize.');
 const tolerance=o.tolerance??0.005,oversize=o.oversize??0.1;
 if(typeof tolerance!=='number'||!(tolerance>=0&&tolerance<=1))fail('$options.tolerance','Use meters from 0 to 1.');
 if(typeof oversize!=='number'||!(oversize>=0&&oversize<=10))fail('$options.oversize','Use a fraction from 0 to 10.');
 if(o.allow!==undefined&&(!Array.isArray(o.allow)||o.allow.some(a=>typeof a!=='string'||!a)))fail('$options.allow','Use a list of part ids.');
 const allow=new Set<string>(o.allow??[]);
 const {g,positions,rows}=readGlb(glb);
 const cache=new Map<number,V3[]>(),pos=(i:number)=>{let p=cache.get(i);if(!p){p=positions(i);cache.set(i,p);}return p;};
 const boxes:{id:string;kind:'marker'|'mesh';world:Mat;center:V3;half:V3}[]=[];
 const visible=new Map<string,{names:Set<string>;points:V3[]}>();
 const skinned:string[]=[];
 const scene=g.scenes?.[g.scene??0];
 if(!scene)return fail('$asset.scenes','No active scene.');
 const seen=new Set<number>();
 const walk=(id:number,parent:Mat,ancestors:string[])=>{
  const n=g.nodes?.[id];if(!n||seen.has(id)||seen.size>16384)return fail('$asset.nodes','Invalid node hierarchy.');
  seen.add(id);
  const meta=n.extras?.meshmint;
  if(meta?.kind==='lod'&&typeof meta.level==='number'&&meta.level>0)return;
  const world=matmul(parent,n.matrix&&n.matrix.length===16?n.matrix:trs(n.translation,n.rotation,n.scale));
  const name=n.name??'node-'+id;
  if(meta?.kind==='collider'&&Array.isArray(meta.size)){
   const size=meta.size as number[];
   boxes.push({id:name,kind:'marker',world,center:[0,0,0],half:[size[0]/2,size[1]/2,size[2]/2]});
   if(Array.isArray(meta.allowOutside))for(const a of meta.allowOutside)if(typeof a==='string')allow.add(a);
  }else if(n.mesh!==undefined&&(GODOT_COLLISION.test(name)||UNREAL_COLLISION.test(name))){
   const pts=(g.meshes?.[n.mesh]?.primitives??[]).flatMap(p=>p.attributes?.POSITION===undefined?[]:pos(p.attributes.POSITION));
   if(pts.length){
    const lo=[0,1,2].map(k=>Math.min(...pts.map(p=>p[k]))),hi=[0,1,2].map(k=>Math.max(...pts.map(p=>p[k])));
    boxes.push({id:name,kind:'mesh',world,center:v3(k=>(lo[k]+hi[k])/2),half:v3(k=>(hi[k]-lo[k])/2)});
   }
  }else if(n.mesh!==undefined){
   if(n.skin!==undefined)skinned.push(name);
   else{
    const at=n.extensions?.EXT_mesh_gpu_instancing?.attributes;
    let frames=[world];
    if(at){
     const t=at.TRANSLATION===undefined?undefined:rows(at.TRANSLATION,'VEC3'),r=at.ROTATION===undefined?undefined:rows(at.ROTATION,'VEC4'),s=at.SCALE===undefined?undefined:rows(at.SCALE,'VEC3');
     const count=(t??r??s)?.length??0;
     frames=Array.from({length:count},(_,j)=>matmul(world,trs(t?.[j],r?.[j],s?.[j])));
    }
    const entry=visible.get(name)??{names:new Set([name,...ancestors]),points:[]};
    for(const p of g.meshes?.[n.mesh]?.primitives??[])if(p.attributes?.POSITION!==undefined)for(const f of frames)for(const q of pos(p.attributes.POSITION))entry.points.push(apply(f,q));
    visible.set(name,entry);
   }
  }
  for(const c of n.children??[])walk(c,world,[...ancestors,name]);
 };
 for(const r of scene.nodes??[])walk(r,identity,[]);

 const warnings:OutcomeWarning[]=[],unchecked:Unchecked[]=[];
 if(skinned.length)unchecked.push({area:'skinned-parts',reason:'Skinned meshes move with their joints, so their rest vertices are not compared with colliders: '+skinned.join(', ')+'.',enable:'Check a posed static export, or give those parts their own colliders.'});
 if(g.animations?.length)unchecked.push({area:'animated-pose',reason:'Coverage is measured in the rest pose; animated parts can move out of a collider.',enable:'Check posed exports (meshmint poses) if colliders must follow the motion.'});
 const geometry=boxes.map(b=>{
  // Each box axis in world space: its unit direction and half extent in meters.
  const axes=[0,1,2].map(k=>{const a:V3=[b.world[4*k],b.world[4*k+1],b.world[4*k+2]],l=Math.hypot(...a)||1;return {u:v3(i=>a[i]/l),h:b.half[k]*l};});
  const c=apply(b.world,b.center);
  const corners:V3[]=[];for(const sx of [-1,1])for(const sy of [-1,1])for(const sz of [-1,1])corners.push(apply(b.world,[b.center[0]+sx*b.half[0],b.center[1]+sy*b.half[1],b.center[2]+sz*b.half[2]]));
  const min=v3(k=>Math.min(...corners.map(p=>p[k]))),max=v3(k=>Math.max(...corners.map(p=>p[k])));
  return {id:b.id,kind:b.kind,c,axes,min,max};
 });
 const all=[...visible.values()].flatMap(e=>e.points);
 const body=all.length?{min:v3(k=>all.reduce((m,p)=>Math.min(m,p[k]),Infinity)),max:v3(k=>all.reduce((m,p)=>Math.max(m,p[k]),-Infinity))}:null;
 const parts:PartOverhang[]=[];
 if(!geometry.length)warnings.push({code:'COLLIDER_NONE',path:'$asset.colliders',message:'The GLB has no collider: no extras.meshmint collider marker and no engine-named collision mesh. Add a collider node ({"id":…,"collider":{"box":[x,y,z]}}) to the recipe.'});
 else for(const [id,e] of visible){
  let worst=0,side='',out=0;
  for(const p of e.points){
   let best=Infinity,bestSide='';
   for(const b of geometry){
    let d=0,s='';
    for(const a of b.axes){
     const t=(p[0]-b.c[0])*a.u[0]+(p[1]-b.c[1])*a.u[1]+(p[2]-b.c[2])*a.u[2],o=Math.abs(t)-a.h;
     if(o>d){d=o;const k=[0,1,2].reduce((m,i)=>Math.abs(a.u[i])>Math.abs(a.u[m])?i:m,0);s=(Math.sign(t*a.u[k])<0?'-':'+')+AXES[k];}
    }
    if(d<best){best=d;bestSide=s;}
   }
   if(best>tolerance)out++;
   if(best>worst){worst=best;side=bestSide;}
  }
  if(worst>tolerance)parts.push({id,outside:r4(worst),side,vertices:out,of:e.points.length,...(out===e.points.length?{uncovered:true as const}:{}),...(allowed([...e.names],allow)?{allowed:true as const}:{})});
 }
 parts.sort((a,b)=>b.outside-a.outside||(a.id<b.id?-1:1));
 // A part that straddles a collider's face is most likely a sizing miss: one warning each. Parts that no collider
 // touches at all are often separate on purpose (a floor slab, a door frame around a door's collider): one warning lists them.
 const flagged=parts.filter(p=>!p.allowed&&!p.uncovered),apart=parts.filter(p=>!p.allowed&&p.uncovered);
 for(const p of flagged.slice(0,12))warnings.push({code:'COLLIDER_PARTIAL',path:'$part.'+p.id,
  message:`Part ${p.id} sticks out of every collider by up to ${r3(p.outside)} m (${p.side}; ${p.vertices} of ${p.of} vertices). Grow or move the collider to cover it, or, if it may stick out (a thin accessory), list it in the collider's allowOutside.`});
 if(apart.length)warnings.push({code:'COLLIDER_UNCOVERED',path:'$part',message:`${apart.length} part${apart.length>1?'s are':' is'} outside every collider: ${apart.slice(0,24).map(p=>p.id+' ('+r3(p.outside)+' m '+p.side+')').join(', ')}${apart.length>24?', …':''}. `+
  'Add or grow a collider if they should block, or list them in a collider\'s allowOutside if they are meant to have none.'});
 if(flagged.length>12)warnings.push({code:'COLLIDER_PARTIAL',path:'$part',message:`${flagged.length-12} more parts stick out of every collider: ${flagged.slice(12).map(p=>p.id+' '+r3(p.outside)+' m').join(', ')}.`});
 if(body)for(const b of geometry){
  if(b.min[1]<body.min[1]-tolerance)warnings.push({code:'COLLIDER_BELOW_FLOOR',path:'$collider.'+b.id,
   message:`Collider ${b.id} reaches ${r3(body.min[1]-b.min[1])} m below the asset's lowest point (y ${r3(body.min[1])}); it will sink into the floor or push the asset up. Raise its bottom to y ${r3(body.min[1])}.`});
  const over:string[]=[];
  for(let k=0;k<3;k++){
   const size=body.max[k]-body.min[k],limit=Math.max(tolerance,size*oversize);
   if(body.min[k]-b.min[k]>limit)over.push('-'+AXES[k]+' by '+r3(body.min[k]-b.min[k])+' m');
   if(b.max[k]-body.max[k]>limit)over.push('+'+AXES[k]+' by '+r3(b.max[k]-body.max[k])+' m');
  }
  if(over.length)warnings.push({code:'COLLIDER_OVERSIZED',path:'$collider.'+b.id,
   message:`Collider ${b.id} reaches past the visible asset on ${over.join(', ')} (more than ${Math.round(oversize*100)}% of the body's size on that axis). Shrink it to the body unless the extra space is intended.`});
 }
 const round3=(v:V3)=>v3(k=>r4(v[k]));
 return {...outcome({ok:warnings.length===0,checked:geometry.length?['collider-coverage','collider-floor','collider-size']:[],unchecked,warnings}),
  colliders:geometry.map(b=>({id:b.id,kind:b.kind,min:round3(b.min),max:round3(b.max)})),floor:body?r4(body.min[1]):null,
  bodyBounds:body?{min:round3(body.min),max:round3(body.max)}:null,tolerance,parts};
}
