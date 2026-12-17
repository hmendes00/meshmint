// Plausible miss: recolor the shared brass finish, which turns the call button copper too.
import {join} from 'node:path';
import {readJSON,writeJSON} from '../../lib.mjs';
export async function solve(dir){
 const r=await readJSON(join(dir,'guide-arm.json'));
 r.palette.brass='#b87333';
 await writeJSON(join(dir,'out/guide-arm.json'),r);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
