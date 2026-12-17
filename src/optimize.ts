import {buildAsync} from './index.js';
import {batchMeshes} from './batch.js';
import {snapshotRevision} from './revision-contract.js';
import {outcome,type Outcome} from './outcome.js';
import type {Recipe} from './types.js';

export type ExportStrategy='shared'|'instanced'|'batched';
export type StrategyCost={strategy:ExportStrategy;bytes:number;draws:number;triangles:number}|{strategy:ExportStrategy;unavailable:string};
type Measured=Extract<StrategyCost,{bytes:number}>;

/**
 * Build the same recipe three ways and compare what each costs:
 * shared (default export: repeated parts reuse one mesh buffer, one draw each),
 * instanced (EXT_mesh_gpu_instancing: one draw per repeated mesh) and
 * batched (merged geometry: fewest draws, duplicated bytes).
 * The recommendation keeps bytes within 1.5× the smallest option, then
 * minimizes draws. It is given with and without engine instancing support.
 */
export async function planExport(recipe:Recipe):Promise<Outcome&{strategies:StrategyCost[];recommended:ExportStrategy;recommendedWithoutInstancing:ExportStrategy;reason:string}>{
 const measure=(strategy:ExportStrategy,glb:Uint8Array):Measured=>{const m=snapshotRevision(glb).metrics;return {strategy,bytes:glb.length,draws:m.draws,triangles:m.triangles};};
 const strategies:StrategyCost[]=[measure('shared',(await buildAsync(recipe)).glb),measure('instanced',(await buildAsync(recipe,{instancing:'auto'})).glb)];
 try{strategies.push(measure('batched',(await batchMeshes(recipe)).glb));}
 catch(e){strategies.push({strategy:'batched',unavailable:e instanceof Error?e.message:String(e)});}
 const pick=(allowInstancing:boolean)=>{
  const options=strategies.filter((s):s is Measured=>'bytes' in s&&(allowInstancing||s.strategy!=='instanced'));
  const smallest=Math.min(...options.map(s=>s.bytes));
  return options.filter(s=>s.bytes<=smallest*1.5).sort((a,b)=>a.draws-b.draws||a.bytes-b.bytes)[0];
 };
 const best=pick(true),fallback=pick(false),shared=strategies[0] as Measured;
 const reason=`${best.strategy}: ${best.draws} draws and ${best.bytes} bytes, against ${shared.draws} draws and ${shared.bytes} bytes for the shared export. Options over 1.5× the smallest file were not chosen.`;
 const warnings=strategies.flatMap(s=>'unavailable' in s?[{code:'EXPORT_STRATEGY_UNAVAILABLE',path:'$export.'+s.strategy,message:s.unavailable}]:[]);
 return {...outcome({ok:true,checked:['bytes','draws','triangles'],
  unchecked:[{area:'engine-support',reason:'Whether the target engine loads EXT_mesh_gpu_instancing; see recommendedWithoutInstancing.'},
   {area:'culling',reason:'Batched geometry is culled as one object; per-object culling cost was not modeled.'}],warnings}),
  strategies,recommended:best.strategy,recommendedWithoutInstancing:fallback.strategy,reason};
}
