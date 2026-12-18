import {compileAsync} from './compile-async.js';
import {RecipeError,type Mesh,type Compiled} from './compile.js';
import {bounds,type Triangle} from './geometry.js';
import {makeGLB} from './glb.js';
import {render,type View} from './preview.js';
import {sampleSurfaceDistance} from './surface-distance.js';
import type {Recipe,V3} from './types.js';
import {outcome,type OutcomeWarning,type Unchecked} from './outcome.js';
import {applyLODEdits,type LODEdits} from './lod-edits.js';
import {checkEngine,combineLODs,defaultLODDistances,exportForEngine,screenHeight,type Engine} from './engine.js';

/**
 * ratio is measured against the base asset. drop/sides/bevel edit the recipe first; collapse then covers what remains.
 * distance (meters from the asset's bounds center) is where an engine preset switches to this level.
 */
export type LODLevel={ratio:number;maxError:number;distance?:number}&LODEdits;
/** engine also names every level for that engine and, except for unreal, adds one multi-LOD scene as `combined`. */
export type LODOptions={levels:readonly LODLevel[];parts?:readonly string[];strict?:boolean;engine?:Engine};
type Simplifier={ready:Promise<unknown>;supported:boolean;simplifyWithAttributes(
 indices:Uint32Array,positions:Float32Array,pstride:number,attributes:Float32Array,astride:number,weights:number[],lock:Uint8Array,
 target:number,maxError:number,flags:string[]):[Uint32Array,number]};
let loading:Promise<Simplifier>|undefined;
const load=()=>loading??=(async()=>{
 const url=new URL('./vendor/meshopt_simplifier.mjs',import.meta.url).href;
 const {MeshoptSimplifier:s}=await import(url) as {MeshoptSimplifier:Simplifier};
 if(!s.supported)return fail('$lod','WebAssembly unavailable; cannot simplify meshes.');
 await s.ready;return s;
})();
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'LOD',path,message,severity:'error'}]);};
const p3=(m:Mesh,i:number):V3=>[m.positions[i*3],m.positions[i*3+1],m.positions[i*3+2]];
const points=(m:Mesh)=>Array.from({length:m.positions.length/3},(_,i)=>p3(m,i));
const tris=(p:V3[],ix:ArrayLike<number>):Triangle[]=>Array.from({length:ix.length/3},(_,i)=>[p[ix[i*3]],p[ix[i*3+1]],p[ix[i*3+2]]]);
function edgeSignature(indices:ArrayLike<number>){
 const edges=new Map<string,number>();
 for(let i=0;i<indices.length;i+=3)for(let j=0;j<3;j++){
  const a=indices[i+j],b=indices[i+(j+1)%3],k=a<b?a+':'+b:b+':'+a;
  edges.set(k,(edges.get(k)??0)+1);
 }
 return [...edges].filter(([,n])=>n!==2).map(([k,n])=>k+':'+n).sort().join(',');
}
function bins(m:Mesh){
 const groups=new Map<number,number[]>();
 for(let i=0;i<m.indices.length/3;i++){
  const mat=m.triangleMaterials?.[i]??m.material,list=groups.get(mat)??[];
  if(!groups.has(mat))groups.set(mat,list);
  list.push(m.indices[i*3],m.indices[i*3+1],m.indices[i*3+2]);
 }
 return groups;
}
function reduce(simplifier:Simplifier,m:Mesh,l:LODLevel,path:string,strict:boolean){
 const pos=points(m),groups=bins(m),lock=new Uint8Array(pos.length),atPosition=new Map<string,number>(),owner=new Map<number,number>();
 const stride=m.uvs?5:3,attributes=new Float32Array(pos.length*stride);
 const weights=m.uvs?[.1,.1,.1,.2,.2]:[.1,.1,.1];
 for(let i=0;i<pos.length;i++){
  const key=pos[i].map(x=>Math.round(x*1e8)).join(','),other=atPosition.get(key);
  if(other===undefined)atPosition.set(key,i);else lock[other]=lock[i]=1;
  attributes.set(m.normals.subarray(i*3,i*3+3),i*stride);
  if(m.uvs)attributes.set(m.uvs.subarray(i*2,i*2+2),i*stride+3);
 }
 for(const [mat,ix] of groups)for(const i of ix){
  if(owner.has(i)&&owner.get(i)!==mat)lock[i]=1;
  else owner.set(i,mat);
 }
 // Keep each axis-extremal position represented without locking entire flat planes.
 for(let d=0;d<3;d++){
  let min=0,max=0;for(let i=1;i<pos.length;i++){if(pos[i][d]<pos[min][d])min=i;if(pos[i][d]>pos[max][d])max=i;}
  lock[min]=lock[max]=1;
 }
 const out:number[]=[],materials:number[]=[];
 const metrics=[];let targetTriangles=0,sampledMaxError=0,samples=0,metTarget=true;
 for(const [material,indices] of groups){
  const total=indices.length/3,target=Math.max(1,Math.ceil(l.ratio*total));targetTriangles+=target;
  const a=Uint32Array.from(indices);
  let b:Uint32Array=a,error=0;
  if(target<total){
   [b,error]=simplifier.simplifyWithAttributes(a,m.positions,3,attributes,stride,weights,lock,3*target,l.maxError,['LockBorder','ErrorAbsolute']);
  }
  let quality={sampledMaxError:0,samples:0};
  if(b.length!==a.length){
   if(!b.length||edgeSignature(a)!==edgeSignature(b))return fail(path,'Simplification changed a protected material or UV boundary. Raise the ratio or exclude this part.');
   const used=new Set(b);
   for(const i of a)if(lock[i]&&!used.has(i))return fail(path,'Simplification removed a protected seam or extremum vertex. Raise the ratio or exclude this part.');
   quality=sampleSurfaceDistance(tris(pos,a),tris(pos,b));
   if(quality.sampledMaxError>l.maxError+1e-9)return fail(path,'Sampled surface deviation '+quality.sampledMaxError.toFixed(6)+' m exceeds '+l.maxError+' m. Raise the ratio or relax the error limit.');
  }
  if(b.length/3>target){
   metTarget=false;
   if(strict)fail(path,'Only '+b.length/3+' of '+total+' triangles fit the error and seam limits (wanted '+target+'). Raise the ratio, relax maxError, or exclude the part.');
  }
  for(const i of b)out.push(i);
  for(let i=0;i<b.length/3;i++)materials.push(material);
  metrics.push({material,before:total,target,after:b.length/3,kernelError:error});
  sampledMaxError=Math.max(sampledMaxError,quality.sampledMaxError);samples+=quality.samples;
 }
 const metric={before:m.indices.length/3,target:targetTriangles,after:out.length/3,sampledMaxError,samples,metTarget,surfaces:metrics};
 if(out.length===m.indices.length)return {mesh:m,metric};
 const used=new Map<number,number>();
 for(let i=0;i<out.length;i++){
  const id=out[i];if(!used.has(id))used.set(id,used.size);out[i]=used.get(id)!;
 }
 const compact=(a:Float32Array,n:number)=>{
  const b=new Float32Array(used.size*n);
  for(const [src,dst] of used)b.set(a.subarray(src*n,src*n+n),dst*n);
  return b;
 };
 const {topology:_topology,...rest}=m;
 const mesh:Mesh={...rest,indices:used.size>65535?Uint32Array.from(out):Uint16Array.from(out),positions:compact(m.positions,3),
  normals:compact(m.normals,3),...(m.uvs?{uvs:compact(m.uvs,2)}:{}),...(m.tangents?{tangents:compact(m.tangents,4)}:{}),
  ...(m.triangleMaterials?{triangleMaterials:Uint16Array.from(materials)}:{})};
 return {mesh,metric};
}
function variant(s:Compiled,meshes:Mesh[],i:number):Compiled{
 const local=meshes.map(points);
 const parts=s.instances.map(inst=>{
  const m=meshes[inst.mesh];return {id:inst.id,triangles:m.indices.length/3,bounds:bounds(local[inst.mesh].map(inst.world)),
   ...(m.topology?{topology:m.topology}:{})};
 });
 const r=s.report;
 return {...s,meshes,report:{...r,name:r.name+' / LOD '+i,parts,
  bounds:bounds(parts.flatMap(p=>[p.bounds.min,p.bounds.max])),
  triangles:parts.reduce((n,p)=>n+p.triangles,0),vertices:meshes.reduce((n,m)=>n+m.positions.length/3,0),
  uniqueTriangles:meshes.reduce((n,m)=>n+m.indices.length/3,0)}};
}
const op=(x:unknown)=>x!==null&&typeof x==='object'&&!Array.isArray(x);

/** Generate explicit standalone static GLB LODs. Geometry limits are measured in mesh-local meters. */
export async function buildLODs(recipe:Recipe,options:LODOptions){
 if(!op(options)||Object.keys(options).some(k=>!['levels','parts','strict','engine'].includes(k))||
    (options.strict!==undefined&&typeof options.strict!=='boolean'))return fail('$lod','Expected {levels, parts?, strict?, engine?}.');
 const engine=options.engine===undefined?undefined:checkEngine(options.engine,'$lod.engine');
 if(!Array.isArray(options.levels)||options.levels.length<1||options.levels.length>5)return fail('$lod.levels','Specify 1–5 LOD levels.');
 let ratio=1,allowed=0;
 for(const [i,l] of options.levels.entries()){
  if(!op(l)||Object.keys(l).some(k=>!['ratio','maxError','drop','sides','bevel','distance'].includes(k))||(l.drop!==undefined&&(!Array.isArray(l.drop)||l.drop.length>64))||typeof l.ratio!=='number'||!(l.ratio>0&&l.ratio<ratio)||
    typeof l.maxError!=='number'||!(l.maxError>0&&l.maxError<=1000&&l.maxError>=allowed))return fail('$lod.levels.'+i,'Specify a decreasing 0–1 ratio and positive, nondecreasing maxError in local meters.');
  ratio=l.ratio;allowed=l.maxError;
 }
 const given=options.levels.map(l=>l.distance);
 if(given.some(d=>d!==undefined)){
  for(const [i,d] of given.entries())
   if(typeof d!=='number'||!(d>0&&d<=100000)||(i&&!(d>given[i-1]!)))return fail('$lod.levels.'+i+'.distance','Give every level an increasing distance in meters, or give none for defaults.');
 }
 const s=await compileAsync(recipe);
 if(s.skins.length||s.clips.length)return fail('$lod','This pass is static only. Export the animated asset unchanged or supply a separate static recipe.');
 const sids=s.instances.map(x=>x.id);
 if(options.parts!==undefined&&(!Array.isArray(options.parts)||!options.parts.length||new Set(options.parts).size!==options.parts.length||
    options.parts.some(p=>typeof p!=='string'||!sids.includes(p))))return fail('$lod.parts','Provide distinct exported part IDs from the build report.');
 const selected=new Set(options.parts??sids);
 const meshes=new Set(s.instances.filter(x=>selected.has(x.id)).map(x=>x.mesh));
 if(s.instances.some(x=>meshes.has(x.mesh)&&!selected.has(x.id)))return fail('$lod.parts','Select all instances of each shared mesh, or omit parts to select all meshes.');
 if([...meshes].reduce((n,i)=>n+s.meshes[i].indices.length/3,0)>50000)return fail('$lod.parts','Limit one LOD job to 50,000 unique selected triangles.');
 const kernel=await load();
 const build=(state:Compiled)=>{
  const glb=makeGLB(state);state.report.bytes=glb.length;
  return {glb,report:state.report,preview:(view?:View,width?:number)=>render(state,view,width)};
 };
 const base=build(s),strict=options.strict??false,levels=[],warnings:OutcomeWarning[]=[],scenes:Compiled[]=[s];
 if(!engine&&given.some(d=>d!==undefined))warnings.push({code:'LOD_DISTANCE_UNUSED',path:'$lod.levels',message:'distance sets where an engine switches levels; it has no effect without engine.'});
 // Drawn triangles: a shared mesh counts once per instance, as the game pays for it.
 const selectedTriangles=(c:Compiled,keep:Set<number>)=>c.instances.reduce((n,x)=>n+(keep.has(x.mesh)?c.meshes[x.mesh].indices.length/3:0),0);
 const baseTriangles=selectedTriangles(s,meshes);
 let edited=false;
 for(const [index,l] of options.levels.entries()){
  const path='$lod.levels.'+index;
  // Recipe edits first: a removed part or a coarser lathe beats any collapse of the full-detail mesh.
  let c=s,keep=meshes,semantic;
  if(l.drop!==undefined||l.sides!==undefined||l.bevel!==undefined){
   const e=applyLODEdits(recipe,l,path);
   c=await compileAsync(e.recipe);
   const ids=new Set(c.instances.map(x=>x.id));
   keep=new Set(c.instances.filter(x=>selected.has(x.id)).map(x=>x.mesh));
   if(c.instances.some(x=>keep.has(x.mesh)&&!selected.has(x.id)))return fail(path,'Recipe edits left a shared mesh with unselected instances. Select all of its instances.');
   const before=selectedTriangles(s,meshes),after=selectedTriangles(c,keep);
   semantic={dropped:e.dropped,resided:e.resided,unbeveled:e.unbeveled,removedParts:sids.filter(id=>!ids.has(id)),
    triangles:{before,after}};
   if(e.unused.length)warnings.push({code:'LOD_DROP_UNMATCHED',path:path+'.drop',message:'No part ID matched '+e.unused.join(', ')+'.'});
   if(e.dropped.length+e.resided.length+e.unbeveled.length)edited=true;
  }
  // ratio stays relative to the base asset, so collapse only covers what the edits left over.
  const remaining=selectedTriangles(c,keep),ratio=remaining?Math.min(1,l.ratio*baseTriangles/remaining):1;
  const collapse={ratio,maxError:l.maxError};
  const patches=c.meshes.map((m,i)=>keep.has(i)&&ratio<1?reduce(kernel,m,collapse,path+'.meshes['+JSON.stringify(c.instances.find(x=>x.mesh===i)!.id)+']',strict):{mesh:m,metric:undefined});
  const previous=levels.at(-1)?.report??s.report;
  const scene=variant(c,patches.map(q=>q.mesh),index+1);scenes.push(scene);
  const lod=build(scene);
  if(strict&&lod.report.triangles>=previous.triangles)return fail(path,'No additional triangle reduction. Raise maxError, reduce ratio, or use fewer levels.');
  const metrics=patches.flatMap((p,i)=>p.metric?[{parts:c.instances.filter(x=>x.mesh===i).map(x=>x.id),...p.metric}]:[]);
  const reached=selectedTriangles({...c,meshes:patches.map(q=>q.mesh)},keep),wanted=Math.ceil(l.ratio*baseTriangles);
  levels.push({...lod,ratio:l.ratio,maxError:l.maxError,...(semantic?{semantic,collapseRatio:ratio}:{}),metrics});
  // Missing a requested ratio is a result, not an error, unless strict; report it either way.
  if(metrics.some(m=>!m.metTarget))warnings.push({code:'LOD_TARGET_MISSED',path,message:`Selected meshes reduced ${baseTriangles} to ${reached} triangles; ratio ${l.ratio} asked for about ${wanted}. Seams, extremes and maxError ${l.maxError} m allowed no more collapses. Relax maxError, drop parts or lower sides, or exclude parts.`});
  if(lod.report.triangles>=previous.triangles)warnings.push({code:'LOD_NO_REDUCTION',path,message:`Level ${index+1} has ${lod.report.triangles} triangles, no fewer than the previous level (${previous.triangles}).`});
 }
 const unchecked:Unchecked[]=[{area:'silhouette',reason:'Rendered silhouette and openings at gameplay size were not compared.',enable:'lod-review'}];
 if(edited)unchecked.push({area:'recipe-edit-deviation',reason:'Dropped parts and coarser sides change the shape beyond maxError by design; only the collapse step is bounded.',enable:'lod-review'});
 const result={base,levels,...outcome({ok:true,checked:['seams-and-extremes','sampled-surface-error','triangle-targets'],
  unchecked,warnings})};
 return engine?withEngine(result,scenes,engine,given as number[]):result;
}

type Built={glb:Uint8Array;report:Compiled['report']};
/** Name every level for the engine and, where the engine reads one file, add the multi-LOD scene. */
function withEngine<T extends {base:Built;levels:Built[];checked:string[];unchecked:Unchecked[];warnings:OutcomeWarning[]}>(result:T,scenes:Compiled[],engine:Engine,given:(number|undefined)[]){
 const size=Math.max(...scenes[0].report.bounds.size);
 const begins=[0,...(given[0]===undefined?defaultLODDistances(size,scenes.length-1):given as number[])];
 const named=scenes.map(x=>{const e=exportForEngine(x,engine),glb=makeGLB(e.scene);return {...e,glb};});
 const rename=(b:Built,i:number)=>({...b,glb:named[i].glb,report:{...b.report,bytes:named[i].glb.length}});
 const base=rename(result.base,0),levels=result.levels.map((l,i)=>rename(l,i+1));
 let combined,report;
 if(engine==='unreal'){
  report={...named[0].report('lod0.glb'),lods:begins.map((begin,level)=>({level,node:'lod'+level+'.glb',begin,end:begins[level+1]??null,
   screenRelativeHeight:begins[level+1]===undefined?0:screenHeight(size,begins[level+1])}))};
 }else{
  const {scene,lods}=combineLODs(scenes,begins,size),e=exportForEngine(scene,engine,lods),glb=makeGLB(e.scene);
  combined={glb,files:e.files,report:{...scene.report,bytes:glb.length}};
  report=e.report('model.glb');
 }
 return {...result,base,levels,...(combined?{combined}:{}),engine:report,
  checked:[...result.checked,...report.checked],unchecked:[...result.unchecked,...report.unchecked],warnings:[...result.warnings,...report.warnings]};
}
