import {RecipeError} from './compile.js';
import {coralGrowth,type CoralGrowthOptions} from './coral-growth.js';
import {buildPlacedSculptAsync,type HeroSculptPlan,type SculptBrush} from './hero-sculpt.js';
import {inspectStaticGeometry} from './mesh-clearance.js';
import type {GameFormPlan} from './game-form.js';
import type {V3} from './types.js';
import type {OutcomeWarning} from './outcome.js';

export type CoralFusionSettings={
 /** Build these foundation shapes from scratch in local coral coordinates. */
 foundation?:readonly {id:string;at:V3;radii:V3;blend?:number}[];
 /** Explicitly replace this exact set of existing top-level box IDs. */
 replaceParts?:readonly string[];
 /** Recenter X/Z and put the bottom at Y=0, matching recipe ground. */
 ground?:boolean;
 /** Optional order override for the bounded grid attempts. */
 levels?:readonly number[];
 maxTriangles?:number;
 maxFieldEvaluations?:number;
 maxError?:number;
 /** Coarse geometric relief on the implicit surface. */
 relief?:HeroSculptPlan['relief'];
 /** Override the generated brush blend distance in local meters. */
 joinBlend?:number;
};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'CORAL_FUSION',path,message,severity:'error'}]);};
const object=(v:unknown,path:string):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:fail(path,'Expected an object.');
function keys(v:Record<string,unknown>,allowed:string[],path:string){
 for(const k of Object.keys(v))if(!allowed.includes(k))fail(path+'.'+k,'Unsupported field for a standalone fused coral.');
}
function real(v:unknown,min:number,max:number,path:string){
 return typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:fail(path,'Expected a number from '+min+' through '+max+'.');
}
function int(v:unknown,min:number,max:number,path:string){
 const n=real(v,min,max,path);return Number.isInteger(n)?n:fail(path,'Expected a whole number.');
}
function list(v:unknown,min:number,max:number,path:string):unknown[]{
 return Array.isArray(v)&&v.length>=min&&v.length<=max?v:fail(path,'Expected '+min+'–'+max+' entries.');
}
const vec=(v:unknown,a:number,b:number,path:string):V3=>list(v,3,3,path).map((s,i)=>real(s,a,b,path+'.'+i)) as unknown as V3;
const stableId=(v:unknown,path:string):string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(v)?v:fail(path,'Expected a stable part ID.');
function bool(v:unknown,path:string){return typeof v==='boolean'?v:fail(path,'Expected a boolean.');}

/** Use a saved form's exact branch tree as the input to a connected, reduced sculpt export. */
export async function fuseCoralForm(plan:GameFormPlan,settings:CoralFusionSettings={}){
 const raw=object(plan,'$form'),s=object(settings,'$fusion');
 keys(raw,['name','palette','forms','parts','budget','ground'],'$form');
 keys(s,['foundation','replaceParts','ground','levels','maxTriangles','maxFieldEvaluations','maxError','joinBlend','relief'],'$fusion');
 const f=object(list(raw.forms,1,1,'$form.forms')[0],'$form.forms.0');
 keys(f,['kind','options','at','rotate','scale'],'$form.forms.0');
 if(f.kind!=='coral-growth')fail('$form.forms.0.kind','Expected a single coral-growth form.');
 const options=object(f.options,'$form.forms.0.options') as unknown as CoralGrowthOptions;
 const material=options.material, palette=object(raw.palette,'$form.palette');
 if(typeof material!=='string'||!Object.hasOwn(palette,material))fail('$form.palette','Missing the coral form material.');
 const at=f.at===undefined?undefined:vec(f.at,-10000,10000,'$form.forms.0.at');
 const rotate=f.rotate===undefined?undefined:vec(f.rotate,-3600,3600,'$form.forms.0.rotate');
 const scale=f.scale===undefined?undefined:vec(f.scale,.001,100,'$form.forms.0.scale');
 const originalGround=raw.ground===undefined?false:bool(raw.ground,'$form.ground');
 const ground=s.ground===undefined?originalGround:bool(s.ground,'$fusion.ground');
 const graph=(()=>{try{return coralGrowth(options)}catch(e){return fail('$form.forms.0.options',e instanceof Error?e.message:String(e))}})();

 const originals=(raw.parts===undefined?[]:list(raw.parts,0,64,'$form.parts')).map((v,i)=>{
  const path='$form.parts.'+i,o=object(v,path);
  if(o.shape!=='box')fail(path,'Only explicitly replaced top-level boxes are supported; fuse the coral as a separate prop.');
  return stableId(o.id,path+'.id');
 });
 if(new Set(originals).size!==originals.length||originals.includes(options.id))fail('$form.parts','Top-level box and coral IDs must be unique.');
 const replacedIds=(s.replaceParts===undefined?[]:list(s.replaceParts,0,64,'$fusion.replaceParts')).map((v,i)=>stableId(v,'$fusion.replaceParts.'+i));
 if(new Set(replacedIds).size!==replacedIds.length||originals.length!==replacedIds.length||originals.some(x=>!replacedIds.includes(x)))
  fail('$fusion.replaceParts','List exactly the source box IDs to replace (or use a standalone coral without other parts).');

 const foundation=(s.foundation===undefined?[]:list(s.foundation,1,12,'$fusion.foundation')).map((value,i):SculptBrush=>{
  const path='$fusion.foundation.'+i,b=object(value,path);
  keys(b,['id','at','radii','blend'],path);
  return {id:stableId(b.id,path+'.id'),shape:'ellipsoid',at:vec(b.at,-100,100,path+'.at'),
   radii:vec(b.radii,.001,100,path+'.radii'),blend:b.blend===undefined ? .028 : real(b.blend,0,.3,path+'.blend')};
 });
 if(originals.length&&!foundation.length)fail('$fusion.foundation','An explicit replacement foundation is required when replacing source boxes.');
 const blend=s.joinBlend===undefined?undefined:real(s.joinBlend,0,.3,'$fusion.joinBlend');
 const branches=graph.brushes.map(b=>({...b,...(blend===undefined?{}:{blend})}));
 const brushes=[...foundation,...branches];
 if(brushes.length>64)fail('$fusion.foundation','Foundation and authored growth together exceed 64 brushes.');
 if(new Set(brushes.map(b=>b.id)).size!==brushes.length)fail('$fusion.foundation','Foundation and branch IDs must be unique.');

 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 let work=0,k=0,aspect=1;
 for(const b of brushes){
  k=Math.max(k,b.blend??0);
  if(b.shape==='ellipsoid'){
   work++;aspect=Math.max(aspect,Math.max(...b.radii)/Math.min(...b.radii));
   for(let i=0;i<3;i++){min[i]=Math.min(min[i],b.at[i]-b.radii[i]);max[i]=Math.max(max[i],b.at[i]+b.radii[i]);}
  }else if(b.shape==='stroke'){
   work+=b.points.length-1;
   for(const p of b.points)for(let i=0;i<3;i++){min[i]=Math.min(min[i],p[i]-p[3]);max[i]=Math.max(max[i],p[i]+p[3]);}
  }
 }
 // More than one smooth union can inflate the field past individual shapes.
 // Pad by the maximum blend, accounting for non-unit ellipsoid field slope.
 const relief=s.relief===undefined?undefined:object(s.relief,'$fusion.relief') as unknown as NonNullable<HeroSculptPlan['relief']>;
 const amplitude=relief===undefined?0:real(relief.amplitude,0,2,'$fusion.relief.amplitude');
 const padding=Math.max(.012,.03*Math.max(...max.map((v,i)=>v-min[i])))+(k+amplitude)*aspect;
 const low=min.map(v=>v-padding) as unknown as V3,high=max.map(v=>v+padding) as unknown as V3;
 const dims=high.map((v,i)=>v-low[i]), longest=Math.max(...dims);
 const maxFieldEvaluations=s.maxFieldEvaluations===undefined?30_000_000:int(s.maxFieldEvaluations,1000,240_000_000,'$fusion.maxFieldEvaluations');
 const cost=(q:number)=>dims.reduce((prod,x)=>prod*(Math.max(3,Math.ceil(q*x/longest))+1),work);
 const defaults=[64,52,44,36,28],levels=s.levels===undefined?defaults.filter(q=>cost(q)<=maxFieldEvaluations):
   list(s.levels,1,5,'$fusion.levels').map((v,i)=>int(v,12,96,'$fusion.levels.'+i));
 if(!levels.length)fail('$fusion.levels','No default level fits the field budget. Simplify the form or provide a lower level.');
 const budget=raw.budget===undefined?{}:object(raw.budget,'$form.budget');
 keys(budget,['triangles','primitives','textures','materials','bytes','maxSize'],'$form.budget');
 for(const key of ['triangles','primitives','textures','materials','bytes'])if(budget[key]!==undefined)int(budget[key],1,1e9,'$form.budget.'+key);
 const cap=budget.triangles===undefined?undefined:int(budget.triangles,4,1e9,'$form.budget.triangles');
 const requested=s.maxTriangles===undefined?(cap??2800):int(s.maxTriangles,4,50000,'$fusion.maxTriangles');
 if(cap!==undefined&&requested>cap)fail('$fusion.maxTriangles','Cannot exceed the source form triangle budget ('+cap+').');
 if(requested>50_000)fail('$fusion.maxTriangles','Use a fusion triangle cap of 50,000 or fewer.');
 const maxSize=budget.maxSize===undefined?undefined:vec(budget.maxSize,.0001,100000,'$form.budget.maxSize');
 const maxError=s.maxError===undefined ? .014 : real(s.maxError,.00001,.1,'$fusion.maxError');
 const result=await buildPlacedSculptAsync({id:options.id,name:raw.name as string,material,palette:{[material]:palette[material] as GameFormPlan['palette'][string]},
  bounds:{min:low,max:high},brushes,levels,maxTriangles:requested,maxFieldEvaluations,decimate:{maxError},...(relief?{relief}:{})},
  {at,rotate,scale,ground});
 const actual=inspectStaticGeometry(result.glb);
 if(result.report.topology.components!==1)fail('$fusion.foundation','Fused coral still has '+result.report.topology.components+' disconnected components; join the roots with a larger foundation or revise separated branches.');
 if(actual.degenerateTriangles||actual.triangles!==result.report.triangles)
  fail('$fusion.model','Export did not retain exact topology counts.');
 if(maxSize&&actual.bounds.size.some((v,i)=>v>maxSize[i]+1e-7))fail('$form.budget.maxSize','Fused dimensions '+actual.bounds.size.join(', ')+' exceed the source budget.');
 if(typeof budget.bytes==='number'&&result.glb.length>budget.bytes)
  fail('$form.budget.bytes','Fused GLB uses '+result.glb.length+' bytes; limit is '+budget.bytes+'.');
 for(const [key,used] of [['primitives',result.report.primitives],['materials',1],['textures',0]] as const)
  if(typeof budget[key]==='number'&&used>(budget[key] as number))fail('$form.budget.'+key,'Fused coral uses '+used+' '+key+'; limit is '+budget[key]+'.');
 const warnings:OutcomeWarning[]=[...result.report.warnings];
 const skipped=s.levels===undefined?defaults.filter(q=>!levels.includes(q)):[];
 if(skipped.length)warnings.push({code:'CORAL_LEVEL_SKIPPED',path:'$fusion.maxFieldEvaluations',message:`Default levels ${skipped.join(', ')} exceed ${maxFieldEvaluations} field evaluations and were not tried; the finest level tried was ${levels[0]}. Raise maxFieldEvaluations or shrink the form for more detail.`});
 if(result.report.level!==levels[0]){
  const why=result.report.tries.filter(t=>t.level!==result.report.level).map(t=>t.level+(t.skipped?' ('+t.skipped+')':t.retainedTopology===false?' (lost topology)':' ('+t.triangles+' triangles)')).join(', ');
  warnings.push({code:'CORAL_LEVEL_FALLBACK',path:'$fusion.levels',message:`Built at level ${result.report.level}, not ${levels[0]}: finer levels failed (${why}). Raise maxTriangles or maxError for more detail.`});
 }
 return {...result,report:{...result.report,warnings,checked:[...result.report.checked,'connected-components','size-budget','byte-budget','primitive-material-texture-budget'],
  bounds:actual.bounds,bytes:result.glb.length,
  fusion:{sourceBranches:graph.report.branches.map(b=>b.id),foundation:foundation.map(b=>b.id),replacedParts:replacedIds,
   fieldEvaluations:levels.map(level=>({level,count:cost(level)})),localBounds:{min:low,max:high},maxTriangles:requested}}};
}
