import {bakeTexels,packBake,interp,interp3,normalBasis,type BakeCodec,type PreparedUnwrap} from './bake.js';
import {compileAsync} from './compile-async.js';
import {RecipeError,type Compiled,type Instance,type Mesh} from './compile.js';
import {dot,cross,times,minus,plus,unit} from './geometry.js';
import {rayTree,projectRay,type RayFace} from './projection-ray.js';
import {prepareUnwrap,prepareUnwrapScene,type ChartKernel,type UnwrapOptions} from './unwrap.js';
import type {Recipe,V3} from './types.js';

export type ProjectionPair={target:string;sources:readonly string[]};
export type ProjectionOptions={pairs:readonly ProjectionPair[];maxDistance:number;maxAngle?:number;maxMissPercent?:number;resolution?:number;padding?:number};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'PROJECTION',path,message,severity:'error'}]);};
const rec=(v:unknown)=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const hasOnly=(v:object,keys:string[])=>Object.keys(v).every(k=>keys.includes(k));
const failNum=(n:unknown,min:number,max:number,path:string)=>typeof n==='number'&&n>=min&&n<=max?n:fail(path,'Choose a number from '+min+' to '+max+'.');
const v3=(a:ArrayLike<number>,i:number):V3=>[a[i*3],a[i*3+1],a[i*3+2]];
function frame(o:Instance){
 const t=o.world([0,0,0]),x=minus(o.world([1,0,0]),t),y=minus(o.world([0,1,0]),t),z=minus(o.world([0,0,1]),t);
 const xc=cross(y,z),yc=cross(z,x),zc=cross(x,y);
 const det=dot(x,xc),sign=det<0?-1:1;
 if(Math.abs(det)<1e-16)return fail('$projection.pairs','A selected mesh transform is too close to singular.');
 return {point:o.world,sign,
  direction:(v:V3):V3=>plus(plus(times(x,v[0]),times(y,v[1])),times(z,v[2])),
  normal:(v:V3):V3=>unit(times(plus(plus(times(xc,v[0]),times(yc,v[1])),times(zc,v[2])),sign))};
}
function faces(o:Instance,m:Mesh):RayFace[]{
 const t=frame(o),p=(i:number)=>t.point(v3(m.positions,i)),n=(i:number)=>t.normal(v3(m.normals,i));
 const positions=Array.from({length:m.positions.length/3},(_,i)=>p(i)),normals=Array.from({length:m.positions.length/3},(_,i)=>n(i));
 return Array.from({length:m.indices.length/3},(_,j)=>{
  const [a,b,c]=m.indices.subarray(j*3,j*3+3);
  return {a:positions[a],b:positions[b],c:positions[c],na:normals[a],nb:normals[b],nc:normals[c]};
 });
}

function projectionOptions(options:ProjectionOptions){
 if(!rec(options)||!hasOnly(options,['pairs','maxDistance','maxAngle','maxMissPercent','resolution','padding']))
  return fail('$projection','Expected {pairs,maxDistance,maxAngle?,maxMissPercent?,resolution?,padding?}.');
 if(!Array.isArray(options.pairs)||!options.pairs.length||options.pairs.length>32)return fail('$projection.pairs','Provide 1–32 target/source groups.');
 const distance=failNum(options.maxDistance,.00001,10,'$projection.maxDistance');
 const angle=failNum(options.maxAngle??70,1,89,'$projection.maxAngle'),cos=Math.cos(angle*Math.PI/180);
 const maxMissPercent=failNum(options.maxMissPercent??0,0,100,'$projection.maxMissPercent');
 const seen=new Set<string>();
 for(const [i,p] of (options.pairs as readonly ProjectionPair[]).entries()){
  if(!rec(p)||!hasOnly(p,['target','sources'])||typeof p.target!=='string'||seen.has(p.target)||
   !Array.isArray(p.sources)||!p.sources.length||p.sources.length>32||new Set(p.sources).size!==p.sources.length||p.sources.some(s=>typeof s!=='string'))
   fail('$projection.pairs.'+i,'Use {target, sources:[...]}; IDs must be unique within each pairing.');
  seen.add(p.target);
 }
 return {distance,angle,cos,maxMissPercent,targets:[...seen]};
}
/** Ray-project higher-detail geometry normals onto named lower-detail target parts. */
export async function projectNormals(high:Recipe,low:Recipe,options:ProjectionOptions,codec:BakeCodec){
 const o=projectionOptions(options),{texels,report,mask}=await projectTexels(await compileAsync(high),u=>prepareUnwrap(low,u),options,o,codec),b=packBake(texels,codec);
 return {...b,mask,report:{...b.report,projection:report}};
}
/**
 * The same projection between compiled static scenes, e.g. two extractions of one sculpt.
 * Returns the baked texels (normal map included) without packing a GLB, so the caller keeps its own materials.
 */
export async function projectSceneNormals(high:Compiled,low:Compiled,options:ProjectionOptions,codec:BakeCodec,unwrap:Pick<UnwrapOptions,'hardEdges'|'maxStretch'>={},kernel:ChartKernel={}){
 const o=projectionOptions(options);
 return projectTexels(high,u=>prepareUnwrapScene(low,{...u,...unwrap},kernel),options,o,codec);
}
async function projectTexels(source:Compiled,lowUnwrap:(u:UnwrapOptions)=>Promise<PreparedUnwrap>,options:ProjectionOptions,{distance,angle,cos,maxMissPercent,targets}:ReturnType<typeof projectionOptions>,codec:BakeCodec){
 if(source.skins.length||source.clips.length)return fail('$projection','Projection supports static sources only.');
 const prepared=await lowUnwrap({parts:targets,resolution:options.resolution,padding:options.padding});
 if(prepared.scene.clips.length)return fail('$projection','Projection supports static targets only.');
 const trees=new Map<string,ReturnType<typeof rayTree>>(),size=prepared.report.resolution;
 const image={width:size,height:size,rgba:new Uint8Array(size*size*4)};
 for(let i=3;i<image.rgba.length;i+=4)image.rgba[i]=255;
 const entries=new Map<number,{pair:ProjectionPair;tree:ReturnType<typeof rayTree>;t:ReturnType<typeof frame>;
  hits:number;misses:number;sourceTriangles:number;targetTriangles:number;maxAbsDistance:number;absTotal:number;negative:number;positive:number}>();
 for(const [index,p] of (options.pairs as readonly ProjectionPair[]).entries()){
  const lowInst=prepared.scene.instances.find(m=>m.id===p.target)!;
  if(prepared.scene.instances.filter(m=>m.mesh===lowInst.mesh).length!==1)
   return fail('$projection.pairs.'+index+'.target','A target cannot share geometry across instances: make the bake targets separate source shapes.');
  const list=p.sources.map(id=>source.instances.find(x=>x.id===id)??fail('$projection.pairs.'+index+'.sources','Source part not found: '+id+'.'));
  const n=list.reduce((s,i)=>s+source.meshes[i.mesh].indices.length/3,0);
  if(n>50000)return fail('$projection.pairs.'+index+'.sources','Limit a projection group to 50,000 source triangles.');
  const key=JSON.stringify([...p.sources].sort());let tree=trees.get(key);
  if(!tree){tree=rayTree(list.flatMap(o=>faces(o,source.meshes[o.mesh])));trees.set(key,tree);}
  entries.set(lowInst.mesh,{pair:p,tree,t:frame(lowInst),hits:0,misses:0,sourceTriangles:n,targetTriangles:prepared.scene.meshes[lowInst.mesh].indices.length/3,maxAbsDistance:0,absTotal:0,negative:0,positive:0});
 }
 const texels=bakeTexels(prepared,codec,({pixel,meshId,mesh,indices,weights,tangents})=>{
  const st=entries.get(meshId)!,n=st.t.normal(interp3(mesh.normals,indices,weights,3));
  const p=st.t.point(interp3(mesh.positions,indices,weights,3)),h=projectRay(st.tree,p,n,distance,cos);
  if(!h){st.misses++;image.rgba.set([241,72,83,255],pixel*4);return;}
  st.hits++;image.rgba.set([70,176,134,255],pixel*4);
  const abs=Math.abs(h.distance);st.absTotal+=abs;st.maxAbsDistance=Math.max(st.maxAbsDistance,abs);
  if(h.distance>1e-7)st.positive++;
  if(h.distance < -1e-7)st.negative++;
  const basis=normalBasis(n,st.t.direction(interp3(tangents,indices,weights,4)),st.t.sign*interp(tangents,indices,weights,3,4));
  return [dot(h.normal,basis[0]),dot(h.normal,basis[1]),dot(h.normal,n)];
 });
 const pairs=[...entries.values()].map(({pair,hits,misses,maxAbsDistance,absTotal,sourceTriangles,targetTriangles,positive,negative})=>({...pair,hits,misses,sourceTriangles,targetTriangles,
   missPercent:hits+misses?100*misses/(hits+misses):100,maxAbsDistance,meanAbsDistance:hits?absTotal/hits:null,positive,negative}));
 const metProjectionBudget=pairs.every(p=>p.hits>0&&p.missPercent<=maxMissPercent)&&!texels.skippedTriangles;
 return {prepared,texels,maskPixels:image,mask:codec.encode(image),report:{maxDistance:distance,maxAngle:angle,maxMissPercent,metProjectionBudget,pairs}};
}
