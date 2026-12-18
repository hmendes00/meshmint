import {buildAsync} from './index.js';
import {RecipeError} from './compile.js';
import {checkRevision,revisionProfiles,type RevisionProfile} from './revision-contract.js';
import {auditMeshClearance,inspectStaticGeometry,regionTriangles} from './mesh-clearance.js';
import {renderPreview,cameraBasis,previewViews,drawLabel,type PreviewView,type PreviewCamera} from './raster.js';
import {outcome,type OutcomeWarning,type Unchecked} from './outcome.js';
import {resolveKnobs,knobBase,writeKnobs,clean,type Knobs,type ResolvedKnob,type KnobFail} from './knobs.js';
import type {AtlasPixels} from './atlas.js';
import type {BakeCodec} from './bake.js';
import type {Recipe,Report,V3,Bounds,Diagnostic} from './types.js';

/**
 * Constraint-aware revision: search named knobs for the best value that keeps
 * what must stay (sockets, floor, bounds, regions, a revision profile) and meets
 * what is required (clearance, budgets, kit connectors). Every candidate is a
 * real build checked by the same code as the standalone checks.
 */
export type ReviseChange={
 knob:string;
 /** "+" raises the knob, "-" lowers it. With until "limit" (default) it goes as far as every check allows. */
 toward?:'+'|'-';
 /** "pass": move from the current value only as far as needed for every check to pass. */
 until?:'limit'|'pass';
 /** Instead of toward: get as close to this value as every check allows. */
 target?:number;
 /** Narrow the search inside the knob's range. */
 min?:number;max?:number;
};
export type ReviseZone={id:string;min:V3;max:V3;/** Also require that no collider box overlaps the zone. */ colliders?:boolean};
export type ReviseKit={
 markers?:readonly {id:string;at:V3;tolerance?:number;identityBasis?:boolean}[];
 triangles?:readonly [number,number];width?:readonly [number,number];height?:readonly [number,number];depth?:readonly [number,number];
 floor?:readonly [number,number];centerX?:readonly [number,number];
 maxDegenerate?:number;zones?:readonly {id:string;min:V3;max:V3}[];
 /** Compared with the base: same triangle count, and world bounds within this many meters. */
 keepTriangleCount?:boolean;boundsTolerance?:number;
};
export type ReviseKeep={
 /** A revision-check profile against the base GLB (art-only, materials-only, animation-only). */
 profile?:RevisionProfile;
 /** World boxes whose touching triangles must stay exactly the same. */
 regions?:readonly {id:string;min:V3;max:V3}[];
 /** Part ids or globs ("wall-*") whose bounds and triangle counts must not change. */
 parts?:readonly string[];
 /** true for every socket, or socket ids/globs: position and axes must not change. */
 sockets?:boolean|readonly string[];
 /** The ground contact (bounds min y) must not move. */
 floor?:boolean;
 /** Bounds that must not move: "x" (min and max), "min.y", "max.z", "size.x", ... */
 bounds?:readonly string[];
 /** Meters; default 0.001. */
 tolerance?:number;
};
export type ReviseBudget=Partial<Record<'triangles'|'draws'|'primitives'|'materials'|'bytes'|'textures',number>>;
export type ReviseRequire={clearance?:readonly ReviseZone[];budget?:ReviseBudget;kit?:ReviseKit};
export type ReviseSearch={samples?:number;maxCandidates?:number;rounds?:number;alternatives?:number};
export type ReviseRequest={
 recipe:Recipe;
 /** The shipped GLB to compare keep.profile, keep.regions and kit keepTriangleCount/boundsTolerance with; default: the recipe's build. */
 base?:Uint8Array;
 /** Ad-hoc knobs for recipes that declare none (or more than they declare). */
 knobs?:Knobs;
 change:readonly ReviseChange[];
 keep?:ReviseKeep;
 require?:ReviseRequire;
 search?:ReviseSearch;
 preview?:boolean|{views?:readonly PreviewView[];size?:number};
};
export type ReviseCheck={id:string;ok:boolean;message?:string};

type Dict=Record<string,unknown>;
type Cand={key:string;values:Record<string,number>;ok:boolean;checks:ReviseCheck[];order:number;report?:Report};
type Dim={name:string;knob:ResolvedKnob;lo:number;hi:number;step:number;stepSource:'knob'|'default';i0:number;i1:number;
 goal:'max'|'min'|'target';target?:number;side:0|1|-1;prefer:1|-1;base:number;change:ReviseChange;path:string};
type Limit={reason:'requirement'|'range'|'bound'|'target'|'unchanged';at?:number;cand?:Cand};
type Found={found:false}|{found:true;value:number;cand:Cand;limit:Limit};

const fail:KnobFail=(code,path,message)=>{throw new RecipeError([{code,path,message,severity:'error'}]);};
const isDict=(x:unknown):x is Dict=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const finite=(x:unknown,limit=1e6):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=limit;
const fmt=(v:number)=>String(+v.toFixed(6));
const r6=(v:number)=>+v.toFixed(6)+0;
const roundBounds=(b:Bounds)=>({min:b.min.map(r6),max:b.max.map(r6),size:b.size.map(r6)});
const glob=(g:string)=>new RegExp('^'+g.split('*').map(x=>x.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('.*')+'$');
const maxDelta=(a:readonly number[],b:readonly number[])=>a.reduce((m,x,i)=>Math.max(m,Math.abs(x-b[i])),0);
class CandidateLimit extends Error{}

function obj(x:unknown,p:string):Dict{return isDict(x)?x:fail('REVISE_INPUT',p,'Expected an object.');}
function allow(x:Dict,keys:readonly string[],p:string){for(const k of Object.keys(x))if(!keys.includes(k))fail('UNKNOWN_KEY',p+'.'+k,'Unknown key. Allowed: '+keys.join(', ')+'.');}
function vec(x:unknown,p:string):V3{
 if(!Array.isArray(x)||x.length!==3||!x.every(v=>finite(v)))return fail('REVISE_INPUT',p,'Expected [x,y,z] in meters.');
 return [x[0],x[1],x[2]];
}
function box(x:unknown,p:string,seen:Set<string>,extra:readonly string[]=[]){
 const z=obj(x,p);allow(z,['id','min','max',...extra],p);
 if(typeof z.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(z.id))fail('REVISE_INPUT',p+'.id','Use a portable id.');
 if(seen.has(z.id as string))fail('REVISE_INPUT',p+'.id','Duplicate id '+z.id+'.');seen.add(z.id as string);
 const min=vec(z.min,p+'.min'),max=vec(z.max,p+'.max');
 if(min.some((v,k)=>v>=max[k]))fail('REVISE_INPUT',p,'Use min strictly below max on every axis.');
 return {id:z.id as string,min,max,z};
}
function band(x:unknown,p:string):[number,number]{
 if(!Array.isArray(x)||x.length!==2||!x.every(v=>finite(v))||x[0]>x[1])return fail('REVISE_INPUT',p,'Expected an ordered [min,max].');
 return [x[0],x[1]];
}
function int(x:unknown,p:string,lo:number,hi:number,def:number){
 if(x===undefined)return def;
 if(!Number.isInteger(x)||(x as number)<lo||(x as number)>hi)return fail('REVISE_INPUT',p,`Use a whole number from ${lo} to ${hi}.`);
 return x as number;
}

/** Write knob values into a copy of the recipe; knobs defaults to the recipe's own. Returns the recipe and each field written. */
export function applyKnobs(recipe:Recipe,values:Readonly<Record<string,number>>,knobs?:Knobs){
 return writeKnobs(recipe,knobSet(recipe,knobs),values,'$values',fail);
}
function knobSet(recipe:Recipe,extra?:Knobs):ResolvedKnob[]{
 const own=recipe.knobs===undefined?[]:resolveKnobs(recipe.knobs,recipe,'$.knobs',fail);
 const more=extra===undefined?[]:resolveKnobs(extra,recipe,'$revise.knobs',fail);
 for(const k of more){
  if(own.some(o=>o.name===k.name))fail('KNOB_NAME',k.path,`The recipe already declares knob ${k.name}. Use it, or pick another name.`);
  for(const b of k.bind){const o=own.find(o=>o.bind.some(x=>x.at===b.at));if(o)fail('KNOB_CONFLICT',k.path,`${b.at} is already written by the recipe's knob ${o.name}.`);}
 }
 return [...own,...more];
}

/** Search the request's knobs for the best passing revision. See examples/REVISE.md. */
export async function reviseAsset(request:ReviseRequest,codec?:Partial<BakeCodec>){
 const q=obj(request,'$revise');
 allow(q,['recipe','base','knobs','change','keep','require','search','preview'],'$revise');
 const recipe=obj(q.recipe,'$revise.recipe') as unknown as Recipe;
 if(q.base!==undefined&&!(q.base instanceof Uint8Array))fail('REVISE_INPUT','$revise.base','Pass the base GLB bytes.');
 const knobs=knobSet(recipe,q.knobs as Knobs|undefined);
 if(!knobs.length)fail('KNOB','$revise.knobs','Neither the recipe nor the request declares knobs. Declare knobs (see examples/REVISE.md) so the search knows what it may change.');
 const warnings:OutcomeWarning[]=[];
 const warn=(code:string,path:string,message:string)=>warnings.push({code,path,message});

 // ---------------------------------------------------------------- change
 if(!Array.isArray(q.change)||q.change.length<1||q.change.length>4)fail('REVISE_CHANGE','$revise.change','Give 1–4 knob changes, most important first.');
 const dims:Dim[]=(q.change as unknown[]).map((raw,i)=>{
  const p='$revise.change.'+i,c=obj(raw,p);allow(c,['knob','toward','until','target','min','max'],p);
  const k=knobs.find(x=>x.name===c.knob)??fail('KNOB_UNKNOWN',p+'.knob',`No knob ${JSON.stringify(c.knob)}. Knobs: ${knobs.map(x=>x.name).join(', ')}.`);
  if((q.change as Dict[]).findIndex(x=>isDict(x)&&x.knob===c.knob)!==i)fail('REVISE_CHANGE',p+'.knob','Change each knob once.');
  if((c.toward===undefined)===(c.target===undefined))fail('REVISE_CHANGE',p,'Give either toward ("+" or "-") or target.');
  if(c.toward!==undefined&&c.toward!=='+'&&c.toward!=='-')fail('REVISE_CHANGE',p+'.toward','Use "+" or "-".');
  if(c.until!==undefined&&(c.until!=='limit'&&c.until!=='pass'||c.toward===undefined))fail('REVISE_CHANGE',p+'.until','Use "limit" or "pass", together with toward.');
  const [lo,hi]=k.range,inRange=(v:unknown,at:string)=>{
   if(!finite(v))return fail('REVISE_CHANGE',at,'Expected a number.');
   if(v<lo||v>hi)fail('KNOB_RANGE',at,`${k.name} ${v} is outside its range ${lo}–${hi}.`);
   return v;
  };
  const target=c.target===undefined?undefined:inRange(c.target,p+'.target');
  const min=c.min===undefined?lo:inRange(c.min,p+'.min'),max=c.max===undefined?hi:inRange(c.max,p+'.max');
  if(min>=max)fail('REVISE_CHANGE',p,'Use min below max.');
  if(target!==undefined&&(target<min||target>max))fail('KNOB_RANGE',p+'.target','Keep target between min and max.');
  const base=knobBase(k);
  for(const m of base.mismatches)warn('KNOB_BASE_MISMATCH',k.path,`${k.name} reads ${fmt(base.value)} from its first binding, which writes ${fmt(m.expected)} at ${m.at}; the recipe holds ${fmt(m.holds)}. Every candidate rewrites it.`);
  if(base.value<lo||base.value>hi)warn('KNOB_BASE_OUTSIDE_RANGE',k.path,`${k.name} is ${fmt(base.value)} now, outside its range ${lo}–${hi}.`);
  const stepSource=k.step!==undefined?'knob' as const:'default' as const;
  const step=k.step??10**Math.floor(Math.log10((hi-lo)/100));
  const gi=(v:number)=>(v-lo)/step;
  let i0=Math.ceil(gi(min)-1e-6),i1=Math.floor(gi(max)+1e-6);
  const until=c.until??'limit',side:0|1|-1=c.toward!==undefined&&until==='pass'?(c.toward==='+'?1:-1):0;
  const start=Math.min(max,Math.max(min,base.value));
  if(side===1)i0=Math.max(i0,Math.ceil(gi(start)-1e-6));
  if(side===-1)i1=Math.min(i1,Math.floor(gi(start)+1e-6));
  if(i0>i1)i0=i1=side===1?i1:i0;
  const goal=side?'target' as const:c.target!==undefined?'target' as const:c.toward==='+'?'max' as const:'min' as const;
  return {name:k.name,knob:k,lo,hi,step,stepSource,i0,i1,goal,...(goal==='target'?{target:side?start:target}:{}),side,prefer:c.toward==='-'?-1:1,base:start,change:c as ReviseChange,path:p};
 });

 // ---------------------------------------------------------------- keep and require
 const keep=q.keep===undefined?{}:obj(q.keep,'$revise.keep');
 allow(keep,['profile','regions','parts','sockets','floor','bounds','tolerance'],'$revise.keep');
 if(keep.profile!==undefined&&!Object.hasOwn(revisionProfiles,keep.profile as string))fail('REVISE_KEEP','$revise.keep.profile','Use '+Object.keys(revisionProfiles).join(', ')+'.');
 const tol=keep.tolerance===undefined?.001:finite(keep.tolerance)&&keep.tolerance>=0?keep.tolerance:fail('REVISE_KEEP','$revise.keep.tolerance','Use a nonnegative number of meters.');
 const regionIds=new Set<string>();
 const regions=keep.regions===undefined?[]:Array.isArray(keep.regions)&&keep.regions.length<=16?keep.regions.map((z,i)=>box(z,'$revise.keep.regions.'+i,regionIds)):fail('REVISE_KEEP','$revise.keep.regions','Give at most 16 regions {id,min,max}.');
 const strings=(x:unknown,p:string)=>Array.isArray(x)&&x.length<=64&&x.every(s=>typeof s==='string'&&s.length>0&&s.length<=100)?x as string[]:fail('REVISE_KEEP',p,'Give up to 64 ids or globs.');
 const keptPartGlobs=keep.parts===undefined?[]:strings(keep.parts,'$revise.keep.parts');
 const socketSpec=keep.sockets===undefined||keep.sockets===false?undefined:keep.sockets===true?['*']:strings(keep.sockets,'$revise.keep.sockets');
 if(keep.floor!==undefined&&typeof keep.floor!=='boolean')fail('REVISE_KEEP','$revise.keep.floor','Use true or false.');
 const boundSpecs=(keep.bounds===undefined?[]:strings(keep.bounds,'$revise.keep.bounds')).flatMap((s,i)=>{
  const m=/^(?:(min|max|size)\.)?([xyz])$/.exec(s);
  if(!m)return fail('REVISE_KEEP','$revise.keep.bounds.'+i,'Use x, y, z, or min./max./size. followed by an axis, such as "min.y".');
  const axis='xyz'.indexOf(m[2]);
  return (m[1]?[m[1]]:['min','max']).map(kind=>({kind:kind as 'min'|'max'|'size',axis,name:kind+'.'+m[2]}));
 });
 const need=q.require===undefined?{}:obj(q.require,'$revise.require');
 allow(need,['clearance','budget','kit'],'$revise.require');
 const zoneIds=new Set<string>();
 const zones=need.clearance===undefined?[]:Array.isArray(need.clearance)&&need.clearance.length>=1&&need.clearance.length<=64
  ?need.clearance.map((z,i)=>{const b=box(z,'$revise.require.clearance.'+i,zoneIds,['colliders']);
   if(b.z.colliders!==undefined&&typeof b.z.colliders!=='boolean')fail('REVISE_REQUIRE','$revise.require.clearance.'+i+'.colliders','Use true or false.');
   return {id:b.id,min:b.min,max:b.max,colliders:b.z.colliders===true};})
  :fail('REVISE_REQUIRE','$revise.require.clearance','Give 1–64 zones {id,min,max,colliders?}.');
 const budget=need.budget===undefined?{}:obj(need.budget,'$revise.require.budget');
 const budgetKeys=['triangles','draws','primitives','materials','bytes','textures'];
 allow(budget,budgetKeys,'$revise.require.budget');
 for(const [k,v] of Object.entries(budget))if(!Number.isSafeInteger(v)||(v as number)<0)fail('REVISE_REQUIRE','$revise.require.budget.'+k,'Use a nonnegative whole number.');
 const kit=need.kit===undefined?undefined:obj(need.kit,'$revise.require.kit');
 const kitLimits:[string,[number,number]][]=[];
 let kitMarkers:{id:string;at:V3;tolerance:number;identityBasis:boolean}[]=[],kitZones:{id:string;min:V3;max:V3}[]=[];
 if(kit){
  const p='$revise.require.kit';
  if(kit.openingFit!==undefined)fail('REVISE_REQUIRE',p+'.openingFit','openingFit reshapes exported GLBs; reviseAsset changes the recipe. Remove openingFit and keep the rest of the kit profile.');
  allow(kit,['markers','triangles','width','height','depth','floor','centerX','maxDegenerate','zones','keepTriangleCount','boundsTolerance'],p);
  for(const k of ['triangles','width','height','depth','floor','centerX'])if(kit[k]!==undefined)kitLimits.push([k,band(kit[k],p+'.'+k)]);
  if(kit.maxDegenerate!==undefined&&(!Number.isSafeInteger(kit.maxDegenerate)||(kit.maxDegenerate as number)<0))fail('REVISE_REQUIRE',p+'.maxDegenerate','Use a nonnegative whole number.');
  if(kit.keepTriangleCount!==undefined&&typeof kit.keepTriangleCount!=='boolean')fail('REVISE_REQUIRE',p+'.keepTriangleCount','Use true or false.');
  if(kit.boundsTolerance!==undefined&&(!finite(kit.boundsTolerance)||kit.boundsTolerance<0))fail('REVISE_REQUIRE',p+'.boundsTolerance','Use a nonnegative number of meters.');
  const ids=new Set<string>();
  kitMarkers=kit.markers===undefined?[]:Array.isArray(kit.markers)&&kit.markers.length<=64?kit.markers.map((m,i)=>{
   const at=p+'.markers.'+i,x=obj(m,at);allow(x,['id','at','tolerance','identityBasis'],at);
   if(typeof x.id!=='string'||!x.id||ids.has(x.id))fail('REVISE_REQUIRE',at+'.id','Use a unique marker id.');ids.add(x.id as string);
   if(x.tolerance!==undefined&&(!finite(x.tolerance)||x.tolerance<0))fail('REVISE_REQUIRE',at+'.tolerance','Use a nonnegative tolerance.');
   if(x.identityBasis!==undefined&&typeof x.identityBasis!=='boolean')fail('REVISE_REQUIRE',at+'.identityBasis','Use true or false.');
   return {id:x.id as string,at:vec(x.at,at+'.at'),tolerance:(x.tolerance as number|undefined)??.001,identityBasis:x.identityBasis===true};
  }):fail('REVISE_REQUIRE',p+'.markers','Give at most 64 markers.');
  const kz=new Set<string>();
  kitZones=kit.zones===undefined?[]:Array.isArray(kit.zones)&&kit.zones.length<=64?kit.zones.map((z,i)=>{const b=box(z,p+'.zones.'+i,kz);return {id:b.id,min:b.min,max:b.max};}):fail('REVISE_REQUIRE',p+'.zones','Give at most 64 zones.');
 }
 const search=q.search===undefined?{}:obj(q.search,'$revise.search');
 allow(search,['samples','maxCandidates','rounds','alternatives'],'$revise.search');
 const samples=int(search.samples,'$revise.search.samples',3,17,5),maxCandidates=int(search.maxCandidates,'$revise.search.maxCandidates',2,1000,96);
 const rounds=int(search.rounds,'$revise.search.rounds',1,8,4),alternativesWanted=int(search.alternatives,'$revise.search.alternatives',0,10,3);
 let previewOptions:{views:PreviewView[];size:number}|undefined;
 if(q.preview!==undefined&&q.preview!==false){
  const p=q.preview===true?{}:obj(q.preview,'$revise.preview');allow(p,['views','size'],'$revise.preview');
  const views=p.views===undefined?['front','iso'] as PreviewView[]:Array.isArray(p.views)&&p.views.length>=1&&p.views.length<=6&&p.views.every(v=>previewViews.includes(v))&&new Set(p.views).size===p.views.length
   ?p.views as PreviewView[]:fail('REVISE_INPUT','$revise.preview.views','List distinct views from '+previewViews.join(', ')+'.');
  previewOptions={views,size:int(p.size,'$revise.preview.size',32,1024,256)};
 }

 // ---------------------------------------------------------------- base
 const baseAsset=await buildAsync(recipe,{strict:false});
 const baseGlb=q.base as Uint8Array|undefined??baseAsset.glb,baseReport=baseAsset.report;
 if(q.base!==undefined&&(baseGlb.length!==baseAsset.glb.length||baseGlb.some((b,i)=>b!==baseAsset.glb[i])))
  warn('REVISE_BASE_DIFFERS','$revise.base','The base GLB is not the build of this recipe. keep.profile, keep.regions and the kit baseline compare with the base GLB; parts, sockets, floor and bounds compare with the recipe build.');
 const baseRegions=regions.length?regionTriangles(baseGlb,regions):[];
 baseRegions.forEach((r,i)=>{if(!r.count)fail('REVISE_KEEP','$revise.keep.regions.'+i,`Kept region ${r.id} touches no triangle of the base. Check its coordinates.`);});
 const keptParts=keptPartGlobs.flatMap((g,i)=>{
  const re=glob(g),hits=baseReport.parts.filter(p=>re.test(p.id));
  if(!hits.length)fail('REVISE_KEEP','$revise.keep.parts.'+i,`No part matches ${JSON.stringify(g)}. Parts: ${baseReport.parts.map(p=>p.id).slice(0,40).join(', ')}.`);
  return hits;
 });
 const keptSockets=socketSpec===undefined?[]:socketSpec.flatMap((g,i)=>{
  const re=glob(g),hits=baseReport.sockets.filter(s=>re.test(s.id));
  if(!hits.length&&keep.sockets!==true)fail('REVISE_KEEP','$revise.keep.sockets.'+i,`No socket matches ${JSON.stringify(g)}.`);
  return hits;
 });
 if(keep.sockets===true&&!keptSockets.length)warn('REVISE_NOTHING_TO_KEEP','$revise.keep.sockets','The base has no sockets, so keep.sockets checks nothing.');
 const baseGeometry=kit&&(kit.keepTriangleCount||kit.boundsTolerance!==undefined)?inspectStaticGeometry(baseGlb):undefined;

 // ---------------------------------------------------------------- checks
 const budgetEntries=budgetKeys.filter(k=>budget[k]!==undefined).map(k=>[k,budget[k] as number] as const);
 function checks(glb:Uint8Array,r:Report):ReviseCheck[]{
  const out:ReviseCheck[]=[],add=(id:string,ok:boolean,message?:string)=>out.push(ok?{id,ok}:{id,ok,message});
  // The recipe's own budget block counts as a requirement too.
  const own=recipe.budget??{};
  for(const k of ['triangles','primitives','materials','textures','bytes'] as const)if(own[k]!==undefined)
   add('recipe-budget.'+k,r[k]<=own[k]!,`exceeds the recipe's ${k} budget ${own[k]} (${r[k]})`);
  if(own.maxSize)for(let i=0;i<3;i++)
   add('recipe-budget.maxSize.'+'xyz'[i],r.bounds.size[i]<=own.maxSize[i]+1e-7,`exceeds the recipe's maxSize ${'xyz'[i]} ${own.maxSize[i]} m (${fmt(r.bounds.size[i])})`);
  for(const [k,limit] of budgetEntries){
   const actual=k==='draws'||k==='primitives'?r.primitives:r[k as 'triangles'|'materials'|'bytes'|'textures'];
   add('budget.'+k,actual<=limit,`exceeds ${k} budget ${limit} (${actual})`);
  }
  if(zones.length){
   const audit=auditMeshClearance(glb,{zones:zones.map(({id,min,max})=>({id,min,max}))});
   for(const z of audit.zones)add('clearance.'+z.id,!z.hitTriangles&&!z.enclosed,z.hitTriangles
    ?`puts ${z.hitTriangles} triangle${z.hitTriangles>1?'s':''} into clearance zone ${z.id} (first: ${z.firstHit?.node})`
    :`buries clearance zone ${z.id} inside solid art`);
   for(const z of zones)if(z.colliders){
    const hits=r.colliders.filter(c=>c.bounds.min.every((v,k)=>v<z.max[k])&&c.bounds.max.every((v,k)=>v>z.min[k])).map(c=>c.id);
    add('clearance.'+z.id+'.colliders',!hits.length,`puts collider${hits.length>1?'s':''} ${hits.join(', ')} into clearance zone ${z.id}`);
   }
  }
  if(kit){
   const g=inspectStaticGeometry(glb),b=g.bounds;
   const metric:Record<string,number>={triangles:g.triangles,width:b.size[0],height:b.size[1],depth:b.size[2],floor:b.min[1],centerX:(b.min[0]+b.max[0])/2};
   for(const [k,[lo,hi]] of kitLimits)add('kit.'+k,metric[k]>=lo&&metric[k]<=hi,`makes kit ${k} ${fmt(metric[k])}, outside ${lo}–${hi}`);
   const maxDeg=(kit.maxDegenerate as number|undefined)??0;
   add('kit.degenerate',g.degenerateTriangles<=maxDeg,`leaves ${g.degenerateTriangles} zero-area triangles (kit allows ${maxDeg})`);
   for(const m of kitMarkers){
    const f=g.frames.filter(n=>n.name===m.id);
    if(f.length!==1){add('kit.marker.'+m.id,false,`has ${f.length} nodes named ${m.id}; the kit expects exactly one`);continue;}
    const at=f[0].world.slice(12,15),moved=maxDelta(m.at,at);
    const basis=[1,0,0,0,0,1,0,0,0,0,1,0];
    if(moved>m.tolerance)add('kit.marker.'+m.id,false,`moves kit connector ${m.id} to [${at.map(fmt).join(', ')}] (expected [${m.at.join(', ')}])`);
    else if(m.identityBasis&&maxDelta(basis,f[0].world.slice(0,12))>1e-5)add('kit.marker.'+m.id,false,`turns kit connector ${m.id} away from the identity basis`);
    else add('kit.marker.'+m.id,true);
   }
   if(kitZones.length){
    const audit=auditMeshClearance(glb,{zones:kitZones});
    for(const z of audit.zones)add('kit.zone.'+z.id,!z.hitTriangles&&!z.enclosed,z.hitTriangles?`puts ${z.hitTriangles} triangle${z.hitTriangles>1?'s':''} into kit zone ${z.id} (first: ${z.firstHit?.node})`:`buries kit zone ${z.id} inside solid art`);
   }
   if(baseGeometry&&kit.keepTriangleCount)add('kit.triangle-count',g.triangles===baseGeometry.triangles,`changes the triangle count from ${baseGeometry.triangles} to ${g.triangles}`);
   if(baseGeometry&&kit.boundsTolerance!==undefined){
    const d=Math.max(maxDelta(baseGeometry.bounds.min,b.min),maxDelta(baseGeometry.bounds.max,b.max));
    add('kit.footprint',d<=(kit.boundsTolerance as number),`moves the world bounds ${fmt(d)} m (kit allows ${kit.boundsTolerance})`);
   }
  }
  if(keep.profile){
   const c=checkRevision(baseGlb,glb,{profile:keep.profile as RevisionProfile});
   add('keep.profile',c.ok,`breaks the ${keep.profile} contract: `+c.issues.slice(0,3).map(i=>`${i.code} ${i.id} (${i.detail})`).join('; ')+(c.issues.length>3?` and ${c.issues.length-3} more`:''));
  }
  if(regions.length){
   const now=regionTriangles(glb,regions);
   now.forEach((x,i)=>{
    const a=baseRegions[i].triangles,b=x.triangles;let removed=0,added=0;
    for(const [k,n] of a)removed+=Math.max(0,n-(b.get(k)??0));
    for(const [k,n] of b)added+=Math.max(0,n-(a.get(k)??0));
    add('keep.region.'+x.id,!removed&&!added,`changes kept region ${x.id}: ${removed} triangles removed, ${added} added`);
   });
  }
  for(const p of keptParts){
   const n=r.parts.find(x=>x.id===p.id);
   if(!n){add('keep.part.'+p.id,false,`removes kept part ${p.id}`);continue;}
   const d=Math.max(maxDelta(p.bounds.min,n.bounds.min),maxDelta(p.bounds.max,n.bounds.max));
   add('keep.part.'+p.id,d<=tol&&n.triangles===p.triangles,d>tol?`moves kept part ${p.id} (bounds change ${fmt(d*1000)} mm)`:`changes the triangle count of kept part ${p.id} from ${p.triangles} to ${n.triangles}`);
  }
  for(const s of keptSockets){
   const n=r.sockets.find(x=>x.id===s.id);
   if(!n){add('keep.socket.'+s.id,false,`removes socket ${s.id}`);continue;}
   const d=Math.hypot(...s.position.map((v,k)=>v-n.position[k]));
   const turned=Math.max(maxDelta(s.right,n.right),maxDelta(s.up,n.up),maxDelta(s.front,n.front));
   add('keep.socket.'+s.id,d<=tol&&turned<=1e-4,d>tol?`moves socket ${s.id} by ${fmt(d*1000)} mm`:`turns socket ${s.id}`);
  }
  if(keep.floor===true){
   const was=baseReport.bounds.min[1],now=r.bounds.min[1];
   add('keep.floor',Math.abs(now-was)<=tol,`moves the floor (bounds min y) from ${fmt(was)} to ${fmt(now)}`);
  }
  for(const s of boundSpecs){
   const was=baseReport.bounds[s.kind][s.axis],now=r.bounds[s.kind][s.axis];
   add('keep.bounds.'+s.name,Math.abs(now-was)<=tol,`moves bounds ${s.name} from ${fmt(was)} to ${fmt(now)}`);
  }
  return out;
 }

 // ---------------------------------------------------------------- candidates
 const order=dims.map(d=>d.name),cache=new Map<string,Cand>(),stats={built:0,failedBuilds:0,cacheHits:0};
 let limitHit=false;
 async function evaluate(values:Record<string,number>):Promise<Cand>{
  const key=order.map(k=>fmt(values[k])).join('|'),hit=cache.get(key);
  if(hit){stats.cacheHits++;return hit;}
  if(cache.size>=maxCandidates){limitHit=true;throw new CandidateLimit();}
  const {recipe:next}=writeKnobs(recipe,knobs,values,'$values',fail);
  let cand:Cand;
  try{
   const a=await buildAsync(next as Recipe,{strict:false});
   const list=[{id:'build',ok:true},...checks(a.glb,a.report)];
   cand={key,values:{...values},ok:list.every(c=>c.ok),checks:list,order:cache.size,report:a.report};
  }catch(e){
   const d:Diagnostic|undefined=(e as {diagnostics?:Diagnostic[]}).diagnostics?.[0];
   stats.failedBuilds++;
   cand={key,values:{...values},ok:false,checks:[{id:'build',ok:false,message:'does not build: '+(d?`${d.path} ${d.message} (${d.code})`:e instanceof Error?e.message:String(e))}],order:cache.size};
  }
  stats.built++;cache.set(key,cand);return cand;
 }
 const val=(d:Dim,i:number)=>clean(d.lo+i*d.step);
 const gi=(d:Dim,v:number)=>(v-d.lo)/d.step;
 /** Grid indices strictly between two values. */
 function inside(d:Dim,a:number,b:number){
  const lo=Math.min(a,b),hi=Math.max(a,b),x=gi(d,lo),y=gi(d,hi),rx=Math.round(x),ry=Math.round(y);
  return [Math.abs(x-rx)<1e-6?rx+1:Math.ceil(x),Math.abs(y-ry)<1e-6?ry-1:Math.floor(y)];
 }
 async function bisect(d:Dim,ctx:Record<string,number>,pass:number,failing:number){
  let p=pass,f=failing,pc=await evaluate({...ctx,[d.name]:p}),fc=await evaluate({...ctx,[d.name]:f});
  for(;;){
   const [first,last]=inside(d,p,f);if(first>last)break;
   const m=Math.floor((first+last)/2),v=val(d,m);if(v===p||v===f)break;
   const c=await evaluate({...ctx,[d.name]:v});
   if(c.ok){p=v;pc=c;}else{f=v;fc=c;}
  }
  return {p,pc,f,fc};
 }
 async function search1D(d:Dim,ctx:Record<string,number>):Promise<Found>{
  const n=Math.min(samples,d.i1-d.i0+1),points=new Set<number>();
  for(let s=0;s<n;s++)points.add(val(d,n===1?d.i0:Math.round(d.i0+(d.i1-d.i0)*s/(n-1))));
  const lo=val(d,d.i0),hi=val(d,d.i1);
  if(d.target!==undefined)points.add(d.target);
  const now=ctx[d.name];if(now>=Math.min(lo,d.target??lo)-1e-9&&now<=Math.max(hi,d.target??hi)+1e-9)points.add(now);
  const sorted=[...points].sort((a,b)=>a-b),status=new Map<number,Cand>();
  for(const v of sorted)status.set(v,await evaluate({...ctx,[d.name]:v}));
  const ok=(v:number)=>status.get(v)!.ok,passing=sorted.filter(ok);
  if(!passing.length)return {found:false};
  if(d.goal==='max'||d.goal==='min'){
   const up=d.goal==='max',p=up?passing.at(-1)!:passing[0];
   const f=up?sorted.find(v=>v>p):[...sorted].reverse().find(v=>v<p);
   if(f===undefined){
    const end=up?d.hi:d.lo;
    return {found:true,value:p,cand:status.get(p)!,limit:{reason:Math.abs(p-end)<d.step/2?'range':'bound'}};
   }
   const r=await bisect(d,ctx,p,f);
   return {found:true,value:r.p,cand:r.pc,limit:{reason:'requirement',at:r.f,cand:r.fc}};
  }
  const t=d.target!;
  if(ok(t))return {found:true,value:t,cand:status.get(t)!,limit:{reason:d.side?'unchanged':'target'}};
  const options:{value:number;cand:Cand;at:number;fc:Cand}[]=[];
  if(d.side!==1){
   const below=passing.filter(v=>v<t);
   if(below.length){const p=below.at(-1)!,f=sorted.find(v=>v>p)!;const r=await bisect(d,ctx,p,f);options.push({value:r.p,cand:r.pc,at:r.f,fc:r.fc});}
  }
  if(d.side!==-1){
   const above=passing.filter(v=>v>t);
   if(above.length){const p=above[0],f=[...sorted].reverse().find(v=>v<p)!;const r=await bisect(d,ctx,p,f);options.push({value:r.p,cand:r.pc,at:r.f,fc:r.fc});}
  }
  if(!options.length)return {found:false};
  options.sort((a,b)=>Math.abs(a.value-t)-Math.abs(b.value-t)||(d.prefer===1?b.value-a.value:a.value-b.value));
  const o=options[0];
  return {found:true,value:o.value,cand:o.cand,limit:{reason:'requirement',at:o.at,cand:o.fc}};
 }
 const score=(c:Cand)=>dims.map(d=>{const v=c.values[d.name],span=d.hi-d.lo;
  return d.goal==='max'?(v-d.lo)/span:d.goal==='min'?(d.hi-v)/span:-Math.abs(v-d.target!)/span;});
 const better=(a:Cand,b:Cand)=>{const x=score(a),y=score(b);for(let i=0;i<x.length;i++)if(Math.abs(x[i]-y[i])>1e-12)return x[i]>y[i]?-1:1;return a.order-b.order;};

 // ---------------------------------------------------------------- search
 const start:Record<string,number>=Object.fromEntries(dims.map(d=>[d.name,clean(d.base)]));
 let x={...start},roundsRun=0,converged=false,seeded=false;
 const last=new Map<string,Found>();
 let baseCand:Cand|undefined;
 try{
  baseCand=await evaluate(x);
  for(let round=0;round<rounds;round++){
   roundsRun++;let changed=false;
   for(const d of dims){
    const r=await search1D(d,x);last.set(d.name,r);
    if(r.found&&r.value!==x[d.name]){x={...x,[d.name]:r.value};changed=true;}
   }
   if(!changed&&[...last.values()].some(r=>r.found)){converged=true;break;}
   if(!changed&&!seeded&&dims.length>1){
    // No single knob reaches a passing build from here: try a coarse joint grid, then descend from its best.
    seeded=true;const per=dims.length===2?samples:3;
    const levels=dims.map(d=>[...new Set(Array.from({length:per},(_,s)=>Math.round(d.i0+(d.i1-d.i0)*s/(per-1))))].map(i=>val(d,i)));
    let combos:Record<string,number>[]=[{}];
    dims.forEach((d,k)=>{combos=combos.flatMap(c=>levels[k].map(v=>({...c,[d.name]:v})));});
    const passing:Cand[]=[];
    for(const c of combos){const e=await evaluate(c);if(e.ok)passing.push(e);}
    if(!passing.length)break;
    x={...passing.sort(better)[0].values};continue;
   }
   if(!changed)break;
  }
 }catch(e){if(!(e instanceof CandidateLimit))throw e;}
 if(limitHit)warn('REVISE_CANDIDATE_LIMIT','$revise.search.maxCandidates',`Stopped after ${maxCandidates} candidates. The result is the best passing build so far; raise search.maxCandidates or narrow min/max.`);
 const all=[...cache.values()],passing=all.filter(c=>c.ok).sort(better);
 const best=passing[0];

 // Explain the best: search each knob once more from it (cached in the usual case) to name what stopped it.
 const limits:Dict[]=[],explanation:string[]=[];
 const others=(d:Dim,c:Cand)=>dims.length>1?' (with '+dims.filter(e=>e!==d).map(e=>e.name+' '+fmt(c.values[e.name])).join(', ')+')':'';
 if(best&&!limitHit){
  try{for(const d of dims){const r=await search1D(d,best.values);last.set(d.name,r);if(r.found&&Math.abs(r.value-best.values[d.name])>1e-9&&!converged)warn('REVISE_NOT_CONVERGED','$revise.search.rounds',`${d.name} could still move from ${fmt(best.values[d.name])} to ${fmt(r.value)}. Raise search.rounds.`);}}
  catch(e){if(!(e instanceof CandidateLimit))throw e;warn('REVISE_CANDIDATE_LIMIT','$revise.search.maxCandidates','The candidate limit cut the final explanation short; some limits are not named.');}
 }else if(best&&!converged)warn('REVISE_NOT_CONVERGED','$revise.search',`The search stopped before every knob settled.`);
 if(best)for(const d of dims){
  const v=best.values[d.name],r=last.get(d.name),goal=d.goal==='target'?(d.side?`${d.change.toward} until pass`:`target ${fmt(d.target!)}`):d.goal;
  const row:Dict={knob:d.name,goal,from:r6(d.base),to:r6(v)};
  if(!r||!r.found||Math.abs(r.value-v)>1e-9){row.reason='not-explained';limits.push(row);explanation.push(`${d.name} ${fmt(d.base)} → ${fmt(v)}.`);continue;}
  const l=r.limit;row.reason=l.reason;
  if(l.reason==='requirement'&&l.cand){
   const failed=l.cand.checks.filter(c=>!c.ok);
   row.blockedAt=r6(l.at!);row.failed=failed.map(c=>({check:c.id,message:c.message}));
   row.message=`${d.name} ${fmt(l.at!)}${others(d,l.cand)} ${failed.map(c=>c.message).join('; ')}`;
   explanation.push(`${d.name} ${fmt(d.base)} → ${fmt(v)}: ${d.goal==='target'&&!d.side?`closest to ${fmt(d.target!)} that passes`:d.goal==='target'?'the smallest move that passes':'as far as every check allows'}; ${row.message}.`);
  }else if(l.reason==='range'||l.reason==='bound'){
   row.message=`${d.name} reached ${fmt(v)}, the ${l.reason==='range'?'end of its range':'requested '+(d.goal==='max'?'max':'min')}, with every check passing`;
   explanation.push(`${d.name} ${fmt(d.base)} → ${fmt(v)}: ${row.message}.`);
  }else if(l.reason==='target'){row.message=`${d.name} reached its target ${fmt(v)}`;explanation.push(row.message+'.');}
  else{row.message=`${d.name} already passes at ${fmt(v)}; nothing to change`;explanation.push(row.message+'.');}
  if(d.goal==='max'&&v<d.base-1e-9||d.goal==='min'&&v>d.base+1e-9)
   warn('REVISE_OPPOSITE_DIRECTION',d.path,`${d.name} moved from ${fmt(d.base)} to ${fmt(v)}, against toward "${d.change.toward}": no value in that direction passes.`);
  limits.push(row);
 }
 if(best&&dims.every(d=>Math.abs(best.values[d.name]-d.base)<1e-9))warn('REVISE_UNCHANGED','$revise.change','The best passing candidate is the current recipe: nothing changed.');

 // ---------------------------------------------------------------- no candidate passed
 const blocking:Dict[]=[];
 if(!best){
  const ids=[...new Set(all.flatMap(c=>c.checks.filter(x=>!x.ok).map(x=>x.id)))];
  if(dims.length===1&&!limitHit){
   // Narrow where each failing check flips, so the explanation names values, not samples.
   const d=dims[0],along=()=>[...cache.values()].sort((a,b)=>a.values[d.name]-b.values[d.name]);
   try{for(const id of ids){
    const s=along().filter(c=>c.checks.some(x=>x.id===id));
    for(let i=1;i<s.length;i++){
     const a=s[i-1].checks.find(x=>x.id===id)!.ok,b=s[i].checks.find(x=>x.id===id)!.ok;
     if(a===b)continue;
     let p=s[i-1].values[d.name],f=s[i].values[d.name];
     for(;;){const [first,last]=inside(d,p,f);if(first>last)break;const m=Math.floor((first+last)/2),v=val(d,m);
      const c=await evaluate({[d.name]:v}),st=c.checks.find(x=>x.id===id)?.ok;if(st===undefined)break;
      if(st===a)p=v;else f=v;}
    }
   }}catch(e){if(!(e instanceof CandidateLimit))throw e;}
   for(const id of ids){
    const s=along().filter(c=>c.checks.some(x=>x.id===id)),runs:{ok:boolean;from:number;to:number}[]=[];
    for(const c of s){const ok=c.checks.find(x=>x.id===id)!.ok,v=c.values[d.name],r=runs.at(-1);if(r&&r.ok===ok)r.to=v;else runs.push({ok,from:v,to:v});}
    const example=s.find(c=>!c.checks.find(x=>x.id===id)!.ok)!;
    const span=(r:{from:number;to:number})=>r.from===r.to?fmt(r.from):fmt(r.from)+'–'+fmt(r.to);
    const fails=runs.filter(r=>!r.ok).map(span),passes=runs.filter(r=>r.ok).map(span);
    blocking.push({check:id,fails:runs.filter(r=>!r.ok).map(r=>[r6(r.from),r6(r.to)]),passes:runs.filter(r=>r.ok).map(r=>[r6(r.from),r6(r.to)]),
     example:`${d.name} ${fmt(example.values[d.name])} ${example.checks.find(x=>x.id===id)!.message}`});
    explanation.push(`${id} fails at ${d.name} ${fails.join(', ')}${passes.length?` and passes at ${passes.join(', ')}`:' (every value built)'}; e.g. ${d.name} ${fmt(example.values[d.name])} ${example.checks.find(x=>x.id===id)!.message}.`);
   }
  }else for(const id of ids){
   const bad=all.filter(c=>c.checks.some(x=>x.id===id&&!x.ok)),example=bad[0];
   blocking.push({check:id,failedCandidates:bad.length,example:dims.map(d=>d.name+' '+fmt(example.values[d.name])).join(', ')+' '+example.checks.find(x=>x.id===id)!.message});
   explanation.push(`${id} failed in ${bad.length} of ${all.length} candidates; e.g. ${blocking.at(-1)!.example}.`);
  }
  explanation.unshift(`No candidate passes every check (${cache.size} built${limitHit?', stopped at the candidate limit':''}).`);
 }

 // ---------------------------------------------------------------- result
 const final=best?await buildAsync(writeKnobs(recipe,knobs,best.values,'$values',fail).recipe as Recipe,{strict:false}):undefined;
 const written=best?writeKnobs(recipe,knobs,best.values,'$values',fail):undefined;
 const diff=final?diffReports(baseReport,final.report):undefined;
 if(final)for(const d of final.report.diagnostics)if(d.severity==='warning'&&!d.code.startsWith('BUDGET_'))warn(d.code,d.path,d.message);
 const checked=best?best.checks.map(c=>c.id):[...new Set([...cache.values()].flatMap(c=>c.checks.map(x=>x.id)))];
 const unchecked:Unchecked[]=[];
 if(!previewOptions)unchecked.push({area:'appearance',reason:'Passing checks can still describe the wrong shape.',enable:'preview: true (CLI --preview), then look at compare.png'});
 unchecked.push({area:'between-samples',reason:`Only grid values were built (${dims.map(d=>d.name+' step '+fmt(d.step)+(d.stepSource==='default'?' (default)':'')).join(', ')}). Bisection assumes each check flips once between neighboring samples.`,enable:'search.samples (up to 17) or a narrower min/max'});
 if(zones.some(z=>!z.colliders))unchecked.push({area:'colliders',reason:'Clearance zones without colliders: true test visible triangles only.',enable:'colliders: true on the zone'});
 if(!keep.profile&&!keptSockets.length&&!keptParts.length&&!regions.length&&keep.floor!==true&&!boundSpecs.length)
  unchecked.push({area:'interface',reason:'Nothing was kept: sockets, colliders, floor and bounds were free to move.',enable:'keep: {sockets: true, floor: true} or keep.profile'});
 if(baseReport.animations.length&&!keep.profile)unchecked.push({area:'animation',reason:'Clips were not compared.',enable:'keep.profile "art-only"'});
 if(!zones.length&&!budgetEntries.length&&!kit)unchecked.push({area:'requirements',reason:'No clearance, budget or kit requirement was given, so only the build and keep checks limited the search.',enable:'require: {budget, clearance, kit}'});

 let preview:{before:{pixels:AtlasPixels;png?:Uint8Array};after:{pixels:AtlasPixels;png?:Uint8Array};compare:{pixels:AtlasPixels;png?:Uint8Array};report:Dict}|undefined;
 if(previewOptions&&final){
  const b=[0,1,2].map(k=>[Math.min(baseReport.bounds.min[k],final.report.bounds.min[k]),Math.max(baseReport.bounds.max[k],final.report.bounds.max[k])]);
  const center=b.map(([a,c])=>(a+c)/2) as unknown as V3,radius=Math.max(1e-3,Math.hypot(...b.map(([a,c])=>c-a))/2);
  const dirs:Record<PreviewView,V3>={front:[0,0,1],back:[0,0,-1],left:[-1,0,0],right:[1,0,0],top:[0,1,0],iso:[1,Math.SQRT2*Math.tan(Math.PI/6),1]};
  let extent=0;
  for(const v of previewOptions.views){
   const {x,y}=cameraBasis(dirs[v],[0,0,0]);
   for(const cx of b[0])for(const cy of b[1])for(const cz of b[2]){const p=[cx-center[0],cy-center[1],cz-center[2]];
    extent=Math.max(extent,Math.abs(p[0]*x[0]+p[1]*x[1]+p[2]*x[2]),Math.abs(p[0]*y[0]+p[1]*y[1]+p[2]*y[2]));}
  }
  const orthoHeight=2*extent/(1-2*.06);
  const cameras:PreviewCamera[]=previewOptions.views.map(v=>{const d=dirs[v],l=Math.hypot(...d);
   return {id:v,position:[0,1,2].map(k=>r6(center[k]+d[k]/l*3*radius)) as unknown as V3,target:center.map(r6) as unknown as V3,orthoHeight:r6(orthoHeight)};});
  const opts={cameras,size:previewOptions.size};
  const before=renderPreview(baseGlb,opts,codec),after=renderPreview(final.glb,opts,codec);
  const compare=sideBySide(before.sheet.pixels,after.sheet.pixels);
  for(const w of [...before.report.warnings,...after.report.warnings])if(w.code!=='PREVIEW_TOUCHES_FRAME')warn(w.code,'$revise.preview',w.message);
  preview={before:before.sheet,after:after.sheet,compare:{pixels:compare,...(codec?.encode?{png:codec.encode(compare)}:{})},
   report:{views:previewOptions.views,size:previewOptions.size,cameras,files:['before.png','after.png','compare.png'],note:'Both sides use the same cameras, so sizes compare directly: before on the left, after on the right.'}};
 }

 return {
  ...outcome({ok:!!best,checked,unchecked,warnings}),
  format:'meshmint.revise.v1',
  knobs:knobs.map(k=>({name:k.name,source:recipe.knobs&&Object.hasOwn(recipe.knobs,k.name)?'recipe':'request',range:k.range,
   step:dims.find(d=>d.name===k.name)?.step??k.step,current:knobBase(k).value,searched:order.includes(k.name),bind:k.bind.map(b=>b.at)})),
  base:{values:start,ok:baseCand?.ok??false,failed:(baseCand?.checks??[]).filter(c=>!c.ok).map(c=>({check:c.id,message:c.message})),triangles:baseReport.triangles,bounds:roundBounds(baseReport.bounds)},
  best:best&&final&&written?{values:best.values,recipe:written.recipe as unknown as Recipe,glb:final.glb,report:final.report,checks:best.checks,fields:written.fields}:undefined,
  alternatives:passing.slice(1,1+alternativesWanted).map(c=>({values:c.values,triangles:c.report!.triangles,bounds:roundBounds(c.report!.bounds)})),
  limits,blocking,diff,explanation,
  search:{strategy:dims.length===1?'scan-then-bisect':'coordinate-descent',knobs:dims.map(d=>({name:d.name,goal:d.goal,step:d.step,stepSource:d.stepSource,searched:[r6(val(d,d.i0)),r6(val(d,d.i1))]})),
   samples,rounds:roundsRun,converged,jointSeed:seeded,candidates:stats.built,failedBuilds:stats.failedBuilds,cacheHits:stats.cacheHits,maxCandidates,passing:passing.length},
  preview,
 };
}

function diffReports(a:Report,b:Report){
 const before=new Map(a.parts.map(p=>[p.id,p])),after=new Map(b.parts.map(p=>[p.id,p]));
 const changed=b.parts.filter(p=>{const o=before.get(p.id);return o&&(o.triangles!==p.triangles||maxDelta(o.bounds.min,p.bounds.min)>1e-7||maxDelta(o.bounds.max,p.bounds.max)>1e-7);})
  .map(p=>({id:p.id,triangles:{before:before.get(p.id)!.triangles,after:p.triangles},bounds:{before:roundBounds(before.get(p.id)!.bounds),after:roundBounds(p.bounds)}}));
 const pick=(r:Report)=>({triangles:r.triangles,primitives:r.primitives,materials:r.materials,bytes:r.bytes});
 return {parts:{changed,added:b.parts.filter(p=>!before.has(p.id)).map(p=>p.id),removed:a.parts.filter(p=>!after.has(p.id)).map(p=>p.id)},
  triangles:{before:a.triangles,after:b.triangles},before:pick(a),after:pick(b),bounds:{before:roundBounds(a.bounds),after:roundBounds(b.bounds)}};
}

function sideBySide(a:AtlasPixels,b:AtlasPixels):AtlasPixels{
 const gap=4,head=18,width=a.width+b.width+3*gap,height=head+Math.max(a.height,b.height)+gap,rgba=new Uint8Array(width*height*4);
 for(let i=0;i<width*height;i++)rgba.set([42,46,54,255],4*i);
 const out={width,height,rgba};
 const put=(img:AtlasPixels,ox:number)=>{for(let y=0;y<img.height;y++)rgba.set(img.rgba.subarray(4*y*img.width,4*(y+1)*img.width),4*((head+y)*width+ox));};
 put(a,gap);put(b,2*gap+a.width);
 drawLabel(out,'before',gap,2,2,a.width);drawLabel(out,'after',2*gap+a.width,2,2,b.width);
 return out;
}

/** The JSON-safe part of a reviseAsset result: no GLB bytes, pixels or full build report. */
export function reviseSummary(result:Awaited<ReturnType<typeof reviseAsset>>){
 const {best,preview,...rest}=result;
 const brief=(r:Report)=>({triangles:r.triangles,primitives:r.primitives,materials:r.materials,bytes:r.bytes,bounds:roundBounds(r.bounds),sockets:r.sockets.map(s=>({id:s.id,position:s.position.map(r6)})),diagnostics:r.diagnostics});
 return {...rest,...(best?{best:{values:best.values,checks:best.checks,fields:best.fields,...brief(best.report)}}:{}),...(preview?{preview:preview.report}:{})};
}
