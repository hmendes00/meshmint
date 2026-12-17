import {compileAsync} from './compile-async.js';
import {RecipeError,type Mesh} from './compile.js';
import type {Triangle} from './geometry.js';
import type {JointWeight,Recipe,V3} from './types.js';
import {makeNearest} from './weight-nearest.js';
import {outcome,type OutcomeWarning} from './outcome.js';

export type WeightTransferPair={target:string;sources:readonly string[]};
export type WeightTransferOptions={rig:string;pairs:readonly WeightTransferPair[];maxDistance:number;carryClips?:boolean;maxDroppedWeight?:number};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'WEIGHT_TRANSFER',path,message,severity:'error'}]);};
const obj=(v:unknown)=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const allowed=(v:object,keys:string[])=>Object.keys(v).every(k=>keys.includes(k));
const id=(v:unknown)=>typeof v==='string'&&v.length>0;
const localPoint=(m:Mesh,i:number):V3=>[m.positions[i*3],m.positions[i*3+1],m.positions[i*3+2]];

/** Copy one source rig and barycentrically transfer its bind weights onto named replacement meshes. */
export async function transferWeights(input:Recipe,target:Recipe,settings:WeightTransferOptions){
 if(!obj(settings)||!allowed(settings,['rig','pairs','maxDistance','carryClips','maxDroppedWeight']))return fail('$weights','Expected {rig,pairs,maxDistance,carryClips?,maxDroppedWeight?}.');
 const {rig,pairs,maxDistance,carryClips=true,maxDroppedWeight=.15}=settings;
 if(!id(rig))return fail('$weights.rig','Specify a source rig name.');
 if(typeof maxDistance!=='number'||!Number.isFinite(maxDistance)||maxDistance<.000001||maxDistance>10)return fail('$weights.maxDistance','Use a distance from 0.000001 to 10 meters.');
 if(typeof carryClips!=='boolean')return fail('$weights.carryClips','Use true or false.');
 if(typeof maxDroppedWeight!=='number'||!Number.isFinite(maxDroppedWeight)||maxDroppedWeight<0||maxDroppedWeight>1)return fail('$weights.maxDroppedWeight','Use a fraction from 0 to 1.');
 if(!Array.isArray(pairs)||!pairs.length||pairs.length>32)return fail('$weights.pairs','Use 1–32 target mappings.');
 if(input.ground||target.ground)return fail('$weights','Use a shared ungrounded bind frame. Turn ground off in both recipes and align their meshes explicitly.');
 if(target.rigs!==undefined||target.clips!==undefined)return fail('$weights','The target must be an unrigged rest mesh recipe without clips.');
 const src=await compileAsync(input),dst=await compileAsync(target);
 const rigIndex=src.skins.findIndex(s=>s.name===rig);
 if(rigIndex<0||!input.rigs?.[rig])return fail('$weights.rig','The source has no bound rig named '+rig+'.');
 const jointNames=input.rigs[rig].joints.map(j=>j.id);
 const tables=new Map<string,JointWeight[][]>(),metrics=[],warnings:OutcomeWarning[]=[];
 for(const [i,pair] of (pairs as readonly WeightTransferPair[]).entries()){
  const path='$weights.pairs.'+i;
  if(!obj(pair)||!allowed(pair,['target','sources'])||!id(pair.target)||!Array.isArray(pair.sources)||!pair.sources.length||
   pair.sources.length>32||new Set(pair.sources).size!==pair.sources.length||pair.sources.some(x=>!id(x)))return fail(path,'Use {target, sources:[...]}, with distinct source part IDs.');
  if(tables.has(pair.target))return fail(path+'.target','Target part is assigned twice.');
  const geometry=target.parts.find(p=>p.id===pair.target),inst=dst.instances.find(p=>p.id===pair.target);
  if(!geometry||!('shape' in geometry)||geometry.shape!=='mesh'||geometry.faceOps?.length||!inst)return fail(path+'.target','Use a root authored mesh without face operations.');
  const refs:{m:Mesh;ids:readonly [number,number,number];xyz:Triangle;index:number}[]=[];
  for(const name of pair.sources as readonly string[]){
   const instance=src.instances.find(p=>p.id===name);
   if(!instance||!src.skins[rigIndex].parts.includes(name))return fail(path+'.sources','Source is not a mesh bound to rig '+rig+': '+name+'.');
   const mesh=src.meshes[instance.mesh];
   for(let j=0;j<mesh.indices.length;j+=3){
    if(refs.length>=50000)return fail(path+'.sources','Limit this target mapping to 50,000 source triangles.');
    const a=mesh.indices[j],b=mesh.indices[j+1],c=mesh.indices[j+2];
    refs.push({m:mesh,ids:[a,b,c],xyz:[localPoint(mesh,a),localPoint(mesh,b),localPoint(mesh,c)],index:refs.length});
   }
  }
  const nearest=makeNearest(refs.map(({xyz,index})=>({xyz,index})));
  let max=0,total=0,dropped=0,maxInfluences=0,four=0,trimmed=0;
  const rows:JointWeight[][]=geometry.vertices.map((v,k)=>{
   const hit=nearest(inst.world(v)),dist=Math.sqrt(hit.distance2);max=Math.max(max,dist);total+=dist;
   if(dist>maxDistance+1e-8)return fail(path+'.target','Vertex '+k+' is '+dist.toFixed(6)+' m from the weighted source; limit is '+maxDistance+'. Align the rest poses or map the closest limb explicitly.');
   const face=refs[hit.index],map=new Map<number,number>();
   for(const [q,j] of face.ids.entries())for(let w=0;w<4;w++){
    const joint=face.m.jointIndices![j*4+w],weight=face.m.jointWeights![j*4+w]*hit.blend[q];
    if(weight>1e-10)map.set(joint,(map.get(joint)??0)+weight);
   }
   const sorted=[...map].sort((a,b)=>b[1]-a[1]||a[0]-b[0]),kept=sorted.slice(0,4),sum=kept.reduce((n,w)=>n+w[1],0);
   const discard=sorted.slice(4).reduce((n,w)=>n+w[1],0);dropped=Math.max(dropped,discard);if(discard>0)trimmed++;
   if(discard>maxDroppedWeight+1e-8)return fail(path+'.target','Vertex '+k+' would discard '+discard.toFixed(4)+' weight above '+maxDroppedWeight+'. Narrow the source grouping.');
   if(sum<=0)return fail(path+'.sources','No nonzero source influences near target vertex '+k+'.');
   maxInfluences=Math.max(maxInfluences,kept.length);if(kept.length===4)four++;
   return kept.map(([joint,weight])=>[jointNames[joint],weight/sum] as const);
  });
  tables.set(pair.target,rows);
  metrics.push({target:pair.target,sources:pair.sources,sourceTriangles:refs.length,vertices:rows.length,maxDistance:max,meanDistance:total/rows.length,
    maxDroppedWeight:dropped,maxInfluences,fourInfluenceVertices:four,trimmedVertices:trimmed});
  if(trimmed)warnings.push({code:'WEIGHT_TRANSFER_INFLUENCES_TRIMMED',path:path+'.target',message:`${trimmed} of ${rows.length} vertices of ${pair.target} had more than four influences; the smallest were dropped (at most ${dropped.toFixed(4)} weight) and the rest renormalized.`});
 }
 const clips=carryClips?input.clips?.filter(c=>c.tracks.every(t=>t.node.startsWith(rig+'/'))):undefined;
 if(carryClips)for(const c of input.clips??[]){
  const other=c.tracks.find(t=>!t.node.startsWith(rig+'/'));
  if(other)warnings.push({code:'WEIGHT_TRANSFER_CLIP_DROPPED',path:'$source.clips',message:`Clip ${c.name} also animates ${other.node}, which is not a joint of rig ${rig}; the whole clip was not carried. Split rig tracks into their own clip to keep them.`});
 }
 for(const [i,p] of target.parts.entries())if('shape' in p&&!tables.has(p.id))
  warnings.push({code:'WEIGHT_TRANSFER_UNBOUND_PART',path:'$target.parts.'+i,message:`${p.id} has no weight mapping and will stay still while rig ${rig} moves. Add it to pairs if it should follow.`});
 const recipe:Recipe={...target,rigs:{[rig]:input.rigs[rig]},...(clips?.length?{clips}:{}),
  parts:target.parts.map(p=>tables.has(p.id)?{...p,skin:{rig,weights:tables.get(p.id)!}}:p)};
 await compileAsync(recipe); // Validate generated weights and rig references before returning.
 return {recipe,report:{rig,parts:metrics,clips:clips?.map(c=>c.name)??[],...outcome({ok:true,checked:['vertex-distance','dropped-weight','influences'],
  unchecked:[{area:'deformation',reason:'Weights were copied, not tested in motion; a pose can still pinch or tear.',enable:'motion-review'}],warnings})}};
}
