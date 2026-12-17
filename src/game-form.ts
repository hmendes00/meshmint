import {RecipeError} from './compile.js';
import {ruinArch} from './ruin-arch.js';
import {coralGrowth} from './coral-growth.js';
import type {Group,Recipe,Transform} from './types.js';

type RuinArgs=Parameters<typeof ruinArch>[0];
type CoralArgs=Parameters<typeof coralGrowth>[0];
export type FormEntry=Transform&(
 {kind:'ruin-arch';options:RuinArgs}|{kind:'coral-growth';options:CoralArgs}
);
export type GameFormPlan=Omit<Recipe,'parts'>&{parts?:Recipe['parts'];forms:readonly FormEntry[]};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'GAME_FORM',path,message,severity:'error'}]);};
const rec=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[a-z][a-z0-9_-]{0,47}$/i.test(s);
/** Expand named game-asset forms to ordinary editable recipes. No user code is evaluated. */
export function composeGameForm(plan:GameFormPlan){
 if(!rec(plan)||Object.keys(plan).some(k=>!['name','palette','parts','forms','components','images','clips','lights','rigs','ground','budget'].includes(k))||
  !Array.isArray(plan.forms)||plan.forms.length<1||plan.forms.length>24||plan.parts!==undefined&&!Array.isArray(plan.parts))
  return fail('$forms','Provide a MeshMint recipe plus 1–24 named forms.');
 const {forms,parts=[],...recipe}=plan,used=new Set<string>();
 for(let i=0;i<parts.length;i++){
  const part=parts[i];
  if(!rec(part)||typeof part.id!=='string'||used.has(part.id))return fail('$.parts.'+i,'Use unique named root parts.');
  used.add(part.id);
 }
 const generated:Group[]=[];
 const report=forms.map((entry:FormEntry,i:number)=>{
  const base='$.forms.'+i;
  if(!rec(entry)||Object.keys(entry).some(k=>!['kind','options','at','rotate','scale'].includes(k)))return fail(base,'Expected a kind, options, and optional at/rotate/scale.');
  if(!rec(entry.options)||!id(entry.options.id)||used.has(entry.options.id))return fail(base+'.options.id','Use a unique grouped form ID with letters, digits, dashes or underscores.');
  used.add(entry.options.id);
  let shape:Group['parts'];
  try{
   if(entry.kind==='ruin-arch')shape=ruinArch(entry.options);
   else if(entry.kind==='coral-growth')shape=coralGrowth(entry.options).parts;
   else return fail(base+'.kind','Choose ruin-arch or coral-growth.');
  }catch(e){
   if(e instanceof RecipeError)throw new RecipeError(e.diagnostics.map(d=>({...d,path:base+'.options'+d.path.replace(/^\$/,'')})));
   return fail(base+'.options',e instanceof Error?e.message:String(e));
  }
  const {at,rotate,scale}=entry;
  generated.push({id:entry.options.id,parts:shape,...(at!==undefined?{at}:{}),...(rotate!==undefined?{rotate}:{}),...(scale!==undefined?{scale}:{})});
  return {id:entry.options.id,kind:entry.kind,parts:shape.length};
 });
 const result:Recipe={...recipe,parts:[...parts,...generated]};
 return {recipe:result,report};
}
