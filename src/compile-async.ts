import {compile} from './compile.js';
import {initSolidKernel} from './solid.js';
import type {Recipe} from './types.js';

export async function compileAsync(recipe:Recipe){
 const nodes:unknown[]=[recipe?.parts,recipe?.components],seen=new Set<object>();
 while(nodes.length){
  const a=nodes.pop();
  if(a&&typeof a==='object'&&!seen.has(a)){
   if(('shape' in a&&a.shape==='solid')||'fracture' in a)return compile(recipe,await initSolidKernel());
   seen.add(a);for(const value of Object.values(a))nodes.push(value);
  }
 }
 return compile(recipe);
}
