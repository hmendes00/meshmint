import {join} from 'node:path';
import {readJSON,writeJSON} from '../../lib.mjs';
export async function solve(dir){
 await writeJSON(join(dir,'out/guide-arm.json'),await readJSON(join(dir,'guide-arm.json')));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
