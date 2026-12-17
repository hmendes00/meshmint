import {join} from 'node:path';
import {readJSON,writeJSON} from '../../lib.mjs';
export async function solve(dir){
 await writeJSON(join(dir,'out/cabinet.json'),await readJSON(join(dir,'cabinet.json')));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
