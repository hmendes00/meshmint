import {join} from 'node:path';
import {readJSON,writeJSON} from '../../lib.mjs';
export async function solve(dir){
 const r=await readJSON(join(dir,'guide-arm.json'));
 r.palette.copper='#b87333';
 const walk=ps=>ps.forEach(p=>{if(p.id==='pad')p.material='copper';if(p.parts)walk(p.parts);});walk(r.parts);
 await writeJSON(join(dir,'out/guide-arm.json'),r);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
