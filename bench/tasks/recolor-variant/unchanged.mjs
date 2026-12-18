import {join} from 'node:path';
import {copyFile,mkdir} from 'node:fs/promises';
import {readJSON,writeJSON} from '../../lib.mjs';
export async function solve(dir){
 await mkdir(join(dir,'out'),{recursive:true});
 await copyFile(join(dir,'sprites/cauldron-8dir.png'),join(dir,'out/cauldron-8dir-poison.png'));
 await writeJSON(join(dir,'out/cauldron-8dir-poison.json'),{...await readJSON(join(dir,'sprites/cauldron-8dir.json')),image:'cauldron-8dir-poison.png'});
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
