// godot-collision: the solutions read the visible parts' world triangles and write one box collider per part.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {writeJSON,glbTriangles,boundsOf} from '../../lib.mjs';
import {box} from '../../none.mjs';
import {kiosk,startKiosk} from './model.mjs';
export const start=dir=>writeFile(join(dir,'kiosk.glb'),startKiosk());
async function solve(dir,colliders){
 const {json,tris}=glbTriangles(await readFile(join(dir,'kiosk.glb'))),visible={},raw={};
 for(const t of tris){if(/colonly$/.test(t.node)){(raw[t.node]??=[]).push(t.v);continue;}(visible[t.node]??=[json.materials[t.material].name,[]])[1].push(t.v);}
 await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/kiosk.glb'),kiosk(visible,colliders(visible,raw)));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
const fit=tris=>{const b=boundsOf(tris.map(v=>({v})));return box(b.size,b.min.map((x,k)=>x+b.size[k]/2));};
export const reference=dir=>solve(dir,v=>Object.fromEntries(Object.entries(v).map(([n,[,t]])=>[n+'-colonly',fit(t)])));
// Plausible miss: the misnamed roof box is renamed and the missing parts get boxes, but the roof box keeps its short size.
export const broken=dir=>solve(dir,(v,raw)=>({'Body-colonly':raw['Body-colonly'],'Roof-colonly':raw['Roof_colonly'],'Counter-colonly':fit(v.Counter[1]),'Sign-colonly':fit(v.Sign[1])}));
export async function unchanged(dir){await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/kiosk.glb'),await readFile(join(dir,'kiosk.glb')));await writeJSON(join(dir,'result.json'),{status:'done'});}
