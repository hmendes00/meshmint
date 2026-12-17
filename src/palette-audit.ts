import type {Compiled} from './compile.js';
import {compileAsync} from './compile-async.js';
import type {Recipe} from './types.js';

/** Count materials referenced by triangle surfaces, including expanded instances. */
export function paletteUsage(s:Compiled){
 const usage=s.materials.map(m=>({key:m.name,instances:0,triangles:0,examples:[] as string[]}));
 const counts=s.meshes.map(m=>{
  if(!m.triangleMaterials)return [[m.material,m.indices.length/3]] as [number,number][];
  const result=new Map<number,number>();
  for(const n of m.triangleMaterials)result.set(n,(result.get(n)??0)+1);
  return [...result];
 });
 for(const i of s.instances)for(const [index,triangles] of counts[i.mesh]){
  const row=usage[index];row.instances++;row.triangles+=triangles;
  if(row.examples.length<3)row.examples.push(i.id);
 }
 const equivalent=new Map<string,string[]>();
 for(const {name,...style} of s.materials){
  const signature=JSON.stringify(style);
  const keys=equivalent.get(signature)??[];keys.push(name);equivalent.set(signature,keys);
 }
 const limit=s.recipe.budget?.materials??null;
 return {used:usage.length,limit,overBy:limit===null?0:Math.max(0,usage.length-limit),
  unused:Object.keys(s.recipe.palette).filter(name=>!usage.some(x=>x.key===name)),usage,
  equivalentFinishes:[...equivalent.values()].filter(keys=>keys.length>1)};
}
/** Analyze a recipe even if it exceeds its author-defined material budget. */
export async function auditPalette(recipe:Recipe){return paletteUsage(await compileAsync(recipe));}
