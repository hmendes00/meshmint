import {join} from 'node:path';
import {readJSON,writeJSON} from '../../lib.mjs';
export async function solve(dir){
 await writeJSON(join(dir,'out/bridge.json'),await readJSON(join(dir,'bridge.json')));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
