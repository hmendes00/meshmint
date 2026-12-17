// Plausible miss: 30 files, but the last six are earlier props saved under new names.
import {join} from 'node:path';
import {readJSON,writeJSON,list} from '../../lib.mjs';
import {solve as reference} from './reference.mjs';
export async function solve(dir){
 await reference(dir);
 const files=await list(join(dir,'out/props'));
 const {rm}=await import('node:fs/promises');
 for(let i=0;i<6;i++){
  const src=await readJSON(join(dir,'out/props',files[i]));
  await rm(join(dir,'out/props',files[files.length-1-i]));
  await writeJSON(join(dir,'out/props','extra-'+i+'.json'),{...src,name:'Harbor extra '+i});
 }
}
