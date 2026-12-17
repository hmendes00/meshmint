import {join} from 'node:path';
import {readJSON,writeJSON} from '../../lib.mjs';
export async function solve(dir,at=[0,0.6,-0.24]){
 const r=await readJSON(join(dir,'cabinet.json'));
 const walk=ps=>ps.forEach(p=>{if(p.id==='back-panel')p.at=at;if(p.parts)walk(p.parts);});walk(r.parts);
 await writeJSON(join(dir,'out/cabinet.json'),r);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
