import {join} from 'node:path';
import {writeFile,mkdir} from 'node:fs/promises';
import {readJSON,writeJSON,sdk} from '../../lib.mjs';
export async function solve(dir){
 const {buildAsync}=await sdk();
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/lantern-lod.glb'),(await buildAsync(await readJSON(join(dir,'lantern.json')))).glb);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
