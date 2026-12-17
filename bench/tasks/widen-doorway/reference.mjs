import {join} from 'node:path';
import {readJSON,writeJSON} from '../../lib.mjs';
const set=(r,id,f)=>{const walk=ps=>ps.forEach(p=>{if(p.id===id)f(p);if(p.parts)walk(p.parts);});walk(r.parts);};
export async function solve(dir){
 const r=await readJSON(join(dir,'wall.json'));
 for(const [id,x] of [['pillar-left',-0.96],['pillar-right',0.96],['col-left',-0.96],['col-right',0.96]])set(r,id,p=>{p.at=[x,1.3,0];if(p.size)p.size=[0.48,2.6,0.24];else p.collider.box=[0.48,2.6,0.24];});
 set(r,'lintel',p=>p.size=[1.44,0.5,0.24]);set(r,'col-lintel',p=>p.collider.box=[1.44,0.5,0.24]);
 set(r,'jamb-left',p=>p.at=[-0.69,1.05,0]);set(r,'jamb-right',p=>p.at=[0.69,1.05,0]);set(r,'head',p=>p.size=[1.44,0.06,0.3]);
 await writeJSON(join(dir,'out/wall.json'),r);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
