import {RecipeError} from './compile.js';
import type {FaceEdit,FacePatch,FaceTopology,FaceSurface,UVOptions,NodeRecipe,Recipe} from './types.js';
const fail=(code:string,path:string,message:string):never=>{throw new RecipeError([{code,path,message,severity:'error'}])};
const rec=(v:unknown,p:string)=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:fail('FACE_PATCH',p,'Expected a patch object.');
const str=(v:unknown,p:string)=>typeof v==='string'&&v.length>0&&v.length<=120?v:fail('FACE_PATCH',p,'Use a nonempty source ID.');
const list=(v:unknown,p:string)=>v===undefined?[]:Array.isArray(v)&&v.length<=64?v:fail('FACE_PATCH',p,'Expected an array of at most 64 operations.');
/** Patch source definitions, not evaluated triangles or individual component instances. */
export function applyFacePatch(recipe:Recipe,patch:FacePatch):Recipe{
 const r=rec(patch,'$patch');
 for(const k of Object.keys(r))if(!['part','component','put','remove','surfaces'].includes(k))fail('FACE_PATCH','$patch.'+k,'Unknown patch property.');
 const part=str(r.part,'$patch.part'),component=r.component===undefined?undefined:str(r.component,'$patch.component');
 const target=component?(recipe.components&&Object.hasOwn(recipe.components,component)?recipe.components[component]:undefined):recipe.parts;
 if(!target)return fail('FACE_PATCH','$patch.component','Component not found: '+component+'.');
 const put=list(r.put,'$patch.put').map((v,i)=>{
   const p='$patch.put.'+i,o=rec(v,p),id=str(o.id,p+'.id');return {id,path:p,edit:o as unknown as FaceEdit};
 }),remove=list(r.remove,'$patch.remove').map((v,i)=>str(v,'$patch.remove.'+i));
 const finish=r.surfaces===undefined?[]:Object.entries(rec(r.surfaces,'$patch.surfaces'));
 if(finish.length>128)fail('FACE_PATCH','$patch.surfaces','Use at most 128 selectors in one patch.');
 if(!put.length&&!remove.length&&!finish.length)fail('FACE_PATCH','$patch','Specify put, remove, or surfaces edits.');
 const all=[...put.map(v=>v.id),...remove];
 if(all.length!==new Set(all).size)fail('FACE_PATCH','$patch','Do not repeat an edit ID or put and remove the same ID.');
 let matches=0;
 const walk=(nodes:readonly NodeRecipe[]):NodeRecipe[]=>nodes.map(n=>{
  if(n.id===part){
   matches++;
   if(!('shape' in n)||(n.shape!=='box'&&n.shape!=='mesh')||(n.shape==='box'&&n.bevel))return fail('FACE_PATCH','$patch.part','Source part must be an un-beveled box or editable mesh.');
   const edits=[...(n.faceOps??[])];
   for(const id of remove){const i=edits.findIndex(e=>e.id===id);if(i<0)return fail('FACE_PATCH','$patch.remove','Edit not found: '+id+'.');edits.splice(i,1)}
   for(const {id,path,edit} of put){
     const i=edits.findIndex(e=>e.id===id);
     if(i<0){if(typeof edit.face!=='string')return fail('FACE_PATCH',path+'.face','New edits need a target face.');edits.push(edit)}
     else edits[i]={...edits[i],...edit};
   }
   const surfaces=new Map(Object.entries(n.surfaces??{}));
   for(const [selector,delta] of finish){
    const path='$patch.surfaces.'+selector;
    if(delta===null){if(!surfaces.delete(selector))return fail('FACE_PATCH',path,'Cannot remove a finish rule that does not exist.');continue}
    const old=surfaces.get(selector),previous=typeof old==='string'?{material:old}:old??{};
    let next:{material?:string;uv?:UVOptions}={...previous};
    if(typeof delta==='string')next.material=str(delta,path);
    else{
     const q=rec(delta,path);for(const k of Object.keys(q))if(k!=='material'&&k!=='uv')fail('FACE_PATCH',path+'.'+k,'Expected material or uv.');
     if(q.material===null)delete next.material;
     else if(q.material!==undefined)next.material=str(q.material,path+'.material');
     if(q.uv===null)delete next.uv;
     else if(q.uv!==undefined)next.uv={...next.uv,...rec(q.uv,path+'.uv')};
    }
    if(next.material===undefined&&next.uv===undefined)surfaces.delete(selector);
    else surfaces.set(selector,next as FaceSurface);
   }
   const {surfaces:_old,...rest}=n;
   return {...rest,faceOps:edits,...(surfaces.size?{surfaces:Object.fromEntries(surfaces)}:{})};
  }
  if('parts' in n&&n.parts.some(x=>contains(x,part)))return {...n,parts:walk(n.parts)};
  return n;
 });
 const contains=(n:NodeRecipe,id:string):boolean=>n.id===id||('parts'in n&&n.parts.some(c=>contains(c,id)));
 const out=walk(target);
 if(matches!==1)return fail('FACE_PATCH','$patch.part',matches?'Part ID is ambiguous in the selected source scope.':'Part not found in the selected source scope: '+part+'. For components, set component to its definition name.');
 return component?{...recipe,components:{...recipe.components,[component]:out}}:{...recipe,parts:out};
}
/** Compare local authored polygon loops; unaffected IDs remain stable across a scoped edit. */
export function diffFaces(before:FaceTopology,after:FaceTopology){
 const a=new Map(before.faces.map(f=>[f.id,f.fingerprint])),b=new Map(after.faces.map(f=>[f.id,f.fingerprint]));
 return {
  unchanged:[...b].filter(([id,f])=>a.get(id)===f).map(([id])=>id),
  changed:[...b].filter(([id,f])=>a.has(id)&&a.get(id)!==f).map(([id])=>id),
  added:[...b.keys()].filter(id=>!a.has(id)),
  removed:[...a.keys()].filter(id=>!b.has(id)),
 };
}

/** Face appearances only; geometry fingerprints stay independent of this diff. */
export function diffFinishes(before:FaceTopology,after:FaceTopology):string[]{
 const a=new Map(before.faces.map(f=>[f.id,JSON.stringify(f.finish)]));
 return after.faces.filter(f=>a.has(f.id)&&a.get(f.id)!==JSON.stringify(f.finish)).map(f=>f.id);
}
