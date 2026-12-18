// Plausible miss: deck, stringers, rails and posts lengthened to the right length, sockets moved,
// but the five supports are only spread out to the new ends, leaving gaps of almost 2 m.
import {join} from 'node:path';
import {readJSON,writeJSON} from '../../lib.mjs';
const find=(parts,id)=>{for(const p of parts){if(p.id===id)return p;const q=p.parts&&find(p.parts,id);if(q)return q;}};
export async function solve(dir,L=8.14){
 const r=await readJSON(join(dir,'bridge.json'));
 for(const id of ['deck','stringer','rail'])find(r.parts,id).size[0]=L;
 Object.assign(find(r.parts,'posts'),{at:[-L/2+0.07,0,0.74],repeat:{count:9,step:[(L-0.14)/8,0,0]}});
 Object.assign(find(r.parts,'supports'),{at:[-L/2+0.15,0,0],repeat:{count:5,step:[(L-0.3)/4,0,0]}});
 find(r.parts,'end-west').at[0]=-L/2;find(r.parts,'end-east').at[0]=L/2;
 await writeJSON(join(dir,'out/bridge.json'),r);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
