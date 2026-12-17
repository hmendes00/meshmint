import {batchScene,type BatchOptions} from './batch.js';
import {compileAsync} from './compile-async.js';
import type {AtlasCodec} from './mapped-atlas.js';
import {RecipeError} from './compile.js';
import {makeGLB} from './glb.js';
import {followGrips,type MovingGripOptions} from './moving-grip.js';
import type {Diagnostic,Recipe} from './types.js';

export type ShipPlan={grips?:readonly MovingGripOptions[];batch?:BatchOptions};
export type ShipDiagnostic=Diagnostic&{hint?:string};
export type ShipStage='input'|'preflight'|'grip'|'export'|'pack';
export class ShipError extends RecipeError{
 constructor(readonly stage:ShipStage,override diagnostics:ShipDiagnostic[]){super(diagnostics);this.name='ShipError';}
}
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const color=(x:unknown)=>typeof x==='string'&&/^#[a-f0-9]{6}$/i.test(x);
const rootKeys=['name','palette','parts','ground','budget','components','images','clips','rigs','lights'];
const budgets=['triangles','materials','textures','primitives','bytes','maxSize'];
const batchKeys=['scope','exclude','maxVertices','maxBytes','maxPrimitives','maxTriangles','palette','skinned','rigidSkin','skinPalette','textureAtlas'];
const gripKeys=['clip','name','chains','sampleRate','maxMeters','maxDegrees'];
const matKeys=['color','roughness','metallic','texture','uvTile','normal','normalScale','orm','occlusionStrength','emissive','emissiveMap','alphaMode','alphaCutoff','opacity','doubleSided'];
const aliases:Record<string,string>={
 '$.materials':'palette','$.meshes':'parts','$.animations':'clips',
 '$.budget.glbBytes':'bytes','$.budget.maxBytes':'bytes','$.budget.drawCalls':'primitives','$.budget.maxPrimitives':'primitives',
};
const isMissing=(o:Record<string,unknown>,k:string)=>!Object.hasOwn(o,k);
const positiveInt=(n:unknown)=>Number.isSafeInteger(n)&&(n as number)>0;
const finite=(x:unknown)=>typeof x==='number'&&Number.isFinite(x);
const one=(code:string,path:string,message:string,hint?:string):ShipDiagnostic=>({code,path,message,severity:'error',...(hint?{hint}:{})});
/** Cheap independent checks. Doesn't mutate recipes or certify geometry. */
export function preflightShip(input:unknown,plan:unknown={}):{ok:boolean;diagnostics:ShipDiagnostic[]}{
 const diagnostics:ShipDiagnostic[]=[];
 const add=(code:string,path:string,message:string,hint?:string)=>{
  if(diagnostics.length<32)diagnostics.push(one(code,path,message,hint));
 };
 const unknown=(o:Record<string,unknown>,keys:string[],p:string)=>{
  for(const k of Object.keys(o))if(!keys.includes(k)){
   const path=p+'.'+k,to=Object.hasOwn(aliases,path)?aliases[path]:undefined;
   add('UNKNOWN_KEY',path,'Unknown field '+k+'.',to?'Rename this field to '+to+'.':'Allowed: '+keys.join(', ')+'.');
  }
 };
 if(!obj(plan))add('PLAN','$plan','Provide an object such as {}.');
 else{
  unknown(plan,['grips','batch'],'$plan');
  if(plan.batch!==undefined){
   if(!obj(plan.batch))add('BATCH','$plan.batch','Use an options object.');
   else{
    unknown(plan.batch,batchKeys,'$plan.batch');
    const b=plan.batch;
    for(const k of ['palette','skinned','rigidSkin','skinPalette','textureAtlas'])if(b[k]!==undefined&&typeof b[k]!=='boolean')add('BOOLEAN','$plan.batch.'+k,'Use true or false.');
    if(b.rigidSkin===true&&(b.scope==='root'||b.skinned===true||b.skinPalette===true))
     add('BATCH','$plan.batch.rigidSkin','Use scene scope without existing-skin batching options.');
    if(b.skinPalette===true&&b.skinned!==true)add('BATCH','$plan.batch.skinPalette','Skin palettes require skinned batching.','Also set skinned:true.');
    if(b.scope!==undefined&&!['scene','root'].includes(b.scope as string))add('BATCH','$plan.batch.scope','Choose scene or root.');
    for(const k of ['maxBytes','maxPrimitives','maxTriangles','maxVertices'])if(b[k]!==undefined&&(!positiveInt(b[k])||(k==='maxVertices'&&((b[k] as number)<3||(b[k] as number)>65535))))
     add('BATCH','$plan.batch.'+k,'Use '+(k==='maxVertices'?'a whole number from 3 to 65535.':'a positive whole number.'));
    if(b.exclude!==undefined&&(!Array.isArray(b.exclude)||b.exclude.some(x=>typeof x!=='string')||new Set(b.exclude).size!==b.exclude.length))
     add('BATCH','$plan.batch.exclude','List distinct authored node IDs.');
   }
  }
  if(plan.grips!==undefined){
   if(!Array.isArray(plan.grips)||!plan.grips.length||plan.grips.length>8)add('GRIP','$plan.grips','Provide 1–8 grip passes.');
   else for(const [i,g] of plan.grips.entries()){
    const p='$plan.grips.'+i;
    if(!obj(g)){add('GRIP',p,'Use a grip settings object.');continue;}
    unknown(g,gripKeys,p);
    if(typeof g.clip!=='string'||!g.clip.trim())add('GRIP',p+'.clip','Name an authored source clip.');
    if(typeof g.name!=='string'&&g.name!==undefined)add('GRIP',p+'.name','Use a nonempty output clip name.');
    if(!Array.isArray(g.chains)||!g.chains.length||g.chains.length>8)add('GRIP',p+'.chains','Provide 1–8 arm chains.');
   }
  }
 }
 if(!obj(input))add('RECIPE','$','Provide a recipe object.');
 else{
  unknown(input,rootKeys,'$');
  if(typeof input.name!=='string'||!input.name.trim())add('NAME','$.name','Name the asset.');
  if(!obj(input.palette)){
   if(!Object.hasOwn(input,'materials'))add('PALETTE','$.palette','Define the named palette before using material IDs.');
  }else{
   const maps=obj(input.images)?input.images:{};
   for(const [id,mat] of Object.entries(input.palette)){
    const p='$.palette.'+id;
    if(typeof mat==='string'){if(!color(mat))add('COLOR',p,'Use a six-digit hex color.','Example: "#4c8581".');continue;}
    if(!obj(mat)){add('MATERIAL',p,'Use hex color or a PBR material object.');continue;}
    unknown(mat,matKeys,p);
    if(!color(mat.color))add('COLOR',p+'.color','Use a six-digit sRGB hex color.');
    if(mat.emissive!==undefined&&!color(mat.emissive))add('EMISSIVE',p+'.emissive','Emissive is a hex color, not strength or RGB array.','For example emissive:"#1e6b5e"; use emissiveMap for an image key.');
    for(const k of ['baseColor','emissiveIntensity'])if(Object.hasOwn(mat,k)&&isMissing(mat,k==='baseColor'?'color':'emissive'))
     add('MATERIAL',p+'.'+k,k==='baseColor'?'The recipe key is color.':'Use a brighter or darker emissive hex color.');
    for(const k of ['roughness','metallic','opacity','occlusionStrength'])if(mat[k]!==undefined&&(!finite(mat[k])||(mat[k] as number)<0||(mat[k] as number)>1))
     add('MATERIAL',p+'.'+k,'Use a factor from 0 to 1.');
    for(const k of ['texture','normal','orm','emissiveMap'])if(mat[k]!==undefined&&(typeof mat[k]!=='string'||!Object.hasOwn(maps,mat[k])))
     add('IMAGE',p+'.'+k,'Name an image defined under $.images.');
   }
  }
  if(input.lights!==undefined){
   const ids=new Set<string>();
   if(!Array.isArray(input.lights)||input.lights.length>16)add('LIGHT','$.lights','Use up to 16 point light objects.');
   else for(const [i,l] of input.lights.entries()){
    const p='$.lights.'+i;
    if(!obj(l)){add('LIGHT',p,'Use a point light object.');continue;}
    unknown(l,['id','at','color','intensity','range'],p);
    if(typeof l.id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,59}$/.test(l.id)||ids.has(l.id))
     add('LIGHT_ID',p+'.id','Use a unique short name.');
    else ids.add(l.id);
    if(!Array.isArray(l.at)||l.at.length!==3||l.at.some(v=>!finite(v)||Math.abs(v as number)>10000))add('LIGHT',p+'.at','Use finite [x,y,z] meters.');
    if(!color(l.color))add('COLOR',p+'.color','Use a six-digit sRGB hex color.');
    if(!finite(l.intensity)||(l.intensity as number)<0||(l.intensity as number)>10000)add('LIGHT',p+'.intensity','Use 0–10000 candela.');
    if(!finite(l.range)||(l.range as number)<.001||(l.range as number)>10000)add('LIGHT',p+'.range','Use a positive range up to 10000 meters.');
   }
  }
  if(input.budget!==undefined){
   if(!obj(input.budget))add('BUDGET','$.budget','Use a budget object.');
   else{
    unknown(input.budget,budgets,'$.budget');
    for(const k of budgets.slice(0,-1))if(input.budget[k]!==undefined&&!positiveInt(input.budget[k]))add('BUDGET','$.budget.'+k,'Use a positive whole number.');
   }
  }
  const palette=obj(input.palette)?input.palette:undefined;
  const traverse=(entries:unknown,p:string,depth=0,operands=false)=>{
   if(!Array.isArray(entries)||depth>16||diagnostics.length>=32)return;
   for(const [i,f] of entries.entries()){
    if(diagnostics.length>=32)break;
    const path=p+'.'+i;
    if(!obj(f)){add('PART',path,'Use a node object.');continue;}
    if(!operands&&typeof f.shape==='string'&&palette&&(typeof f.material!=='string'||!Object.hasOwn(palette,f.material)))
     add('MATERIAL',path+'.material','Use a material key present in $.palette.');
    if(f.shape==='box'&&Array.isArray(f.size)&&f.size.length===3&&f.size.every(v=>finite(v)&&v>0)&&finite(f.bevel)&&f.bevel!==undefined){
     const max=Math.min(...f.size)/2;
     if(Number(f.bevel)<0||Number(f.bevel)>=max)
      add('BEVEL',path+'.bevel','Box bevel must be smaller than half the shortest side.','Use '+Number((max*.8).toPrecision(6))+' meters or less.');
    }
    if(f.parts!==undefined)traverse(f.parts,path+'.parts',depth+1);
    if(f.operands!==undefined)traverse(f.operands,path+'.operands',depth+1,true);
   }
  };
  if(!Array.isArray(input.parts)||!input.parts.length)add('PARTS','$.parts','Provide at least one node.');
  traverse(input.parts,'$.parts');
  if(obj(input.components))for(const [k,v] of Object.entries(input.components))traverse(v,'$.components.'+k);
  if(obj(plan)&&Array.isArray(plan.grips)&&Array.isArray(input.clips)){
   const names=new Set(input.clips.filter(obj).map(x=>x.name));
   for(const [i,g] of plan.grips.entries())if(obj(g)&&typeof g.clip==='string'){
    if(!names.has(g.clip))add('GRIP','$plan.grips.'+i+'.clip','No source clip named '+g.clip+'.');
    if(typeof g.name==='string')names.add(g.name);
   }
  }
 }
 return {ok:diagnostics.length===0,diagnostics};
}
function stageError(stage:ShipStage,e:unknown):never{
 if(e instanceof ShipError)throw e;
 if(e instanceof RecipeError)throw new ShipError(stage,e.diagnostics.map(d=>({...d,
  ...(!d.message.includes('outside the two-bone')?{}:{hint:'Adjust the prop or shoulder at the reported time, or shorten the lock window. Do not stretch the arm.'}),
 })));
 throw new ShipError(stage,[one('BUILD','$',e instanceof Error?e.message:String(e))]);
}
/** Deterministic one-pass authoring pipeline; no filesystem operations or partial artifacts. */
export async function shipBuild(source:Recipe,plan:ShipPlan={},codec?:AtlasCodec){
 const checks=preflightShip(source,plan);
 if(!checks.ok)throw new ShipError('preflight',checks.diagnostics);
 let recipe=source;
 const grips=[];
 for(const g of plan.grips??[]){
  try{const result=await followGrips(recipe,g);recipe=result.recipe;grips.push(result.report);}
  catch(e){stageError('grip',e);}
 }
 try{
  const s=await compileAsync(recipe);
  const assembled=plan.batch?batchScene(s,plan.batch,codec):undefined;
  const glb=assembled?.glb??makeGLB(s),limit=recipe.budget??{};
  const result=assembled?.report.after??{triangles:s.report.triangles,primitives:s.report.primitives,bytes:glb.length,textures:s.report.textures,materials:s.report.materials};
  const diagnostics:ShipDiagnostic[]=[];
  for(const k of ['triangles','primitives','bytes','materials','textures'] as const){
   if(limit[k]!==undefined&&result[k]>limit[k]!)diagnostics.push(one('BUDGET_'+k.toUpperCase(),'$.budget.'+k,'Final asset uses '+result[k]+'; limit is '+limit[k]+'.'));
  }
  if(limit.maxSize)for(const [i,k] of ['x','y','z'].entries()){
   const v=s.report.bounds.size[i];if(v>limit.maxSize[i]+1e-7)diagnostics.push(one('BUDGET_SIZE','$.budget.maxSize.'+i,'Final '+k+' extent '+v.toFixed(4)+' m exceeds '+limit.maxSize[i]+' m.'));
  }
  if(diagnostics.length)throw new ShipError('export',diagnostics);
  return {glb,recipe,report:{name:s.report.name,final:result,grips,...(assembled?{batch:assembled.report}:{}),animations:s.report.animations.map(c=>c.name)}};
 }catch(e){return stageError('export',e);}
}
