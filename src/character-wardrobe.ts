import {buildAsync} from './index.js';
import {reviseCharacter} from './character-revision.js';
import {styleCharacterMaterials} from './character-art.js';
import {checkRevision,type RevisionBudget} from './revision-contract.js';
import type {Recipe} from './types.js';
export type WardrobePlan={variants:readonly {
 id:string;
 edits?:Parameters<typeof reviseCharacter>[1];
 style?:Parameters<typeof styleCharacterMaterials>[1];
}[];budget?:RevisionBudget;maxTotalBytes?:number};

/** Build each outfit from the same immutable base. The report includes every variant when a budget fails. */
export async function buildCharacterWardrobe(base:Recipe,plan:WardrobePlan){
 if(!plan||!Array.isArray(plan.variants)||plan.variants.length<1||plan.variants.length>12)throw Error('Wardrobe requires 1–12 variant objects.');
 if(plan.maxTotalBytes!==undefined&&(!Number.isSafeInteger(plan.maxTotalBytes)||plan.maxTotalBytes<1))throw Error('maxTotalBytes must be a positive integer.');
 const seen=new Set<string>();
 for(const item of plan.variants){
  if(!item||typeof item.id!=='string'||!/^[a-z][a-z0-9_-]{0,31}$/.test(item.id)||['base','manifest'].includes(item.id)||seen.has(item.id))
   throw Error('Each wardrobe variant needs a unique lowercase ID; base and manifest are reserved.');
  seen.add(item.id);
  if(item.edits!==undefined&&!Array.isArray(item.edits)||item.style!==undefined&&!Array.isArray(item.style))throw Error('Wardrobe edits/style must be arrays: '+item.id);
  if(!(item.edits?.length||item.style?.length))throw Error('Wardrobe variant has no edits or style: '+item.id);
 }
 const reference=await buildAsync(base,{strict:true});
 const assets=[];
 for(const variant of plan.variants as WardrobePlan['variants']){
  let recipe=base;
  try{
   if(variant.edits?.length)recipe=(await reviseCharacter(recipe,variant.edits)).recipe;
   if(variant.style?.length)recipe=styleCharacterMaterials(recipe,variant.style);
   const built=await buildAsync(recipe,{strict:true});
   const contract=checkRevision(reference.glb,built.glb,{exactMotion:true,budget:plan.budget});
   assets.push({id:variant.id,recipe,glb:built.glb,contract});
  }catch(error){throw Error('Wardrobe variant '+variant.id+': '+(error instanceof Error?error.message:String(error)),{cause:error});}
 }
 const totalBytes=assets.reduce((sum,a)=>sum+a.glb.byteLength,0);
 const issues=assets.flatMap(a=>a.contract.issues.map(i=>({...i,variant:a.id})));
 if(plan.maxTotalBytes!==undefined&&totalBytes>plan.maxTotalBytes)issues.push({code:'WARDROBE_BYTES',id:'maxTotalBytes',detail:totalBytes+' exceeds '+plan.maxTotalBytes,variant:'*'});
 const report={pass:issues.length===0,totalBytes,base:assets[0].contract.before,variants:assets.map(a=>({id:a.id,...a.contract.after.metrics})),issues};
 return {assets,report};
}
