// fix-export: starts from a broken export written by plain GLB code; the solutions rescale, ground and
// recentre the world triangles, drop zero-area ones and write flat normals.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {writeJSON,glbTriangles,boundsOf} from '../../lib.mjs';
import {gltfDoc,triArea} from '../../none.mjs';
import {brokenExport} from './model.mjs';
export const start=dir=>writeFile(join(dir,'mailbox.glb'),brokenExport());
async function solve(dir,normals){
 const {json,tris}=glbTriangles(await readFile(join(dir,'mailbox.glb'))),{min,max}=boundsOf(tris);
 const o=[(min[0]+max[0])/2,min[1],(min[2]+max[2])/2],s=0.01,d=gltfDoc(),groups=new Map();
 d.json.materials=structuredClone(json.materials);
 for(const t of tris){const v=t.v.map(p=>p.map((x,k)=>(x-o[k])*s));if(triArea(v)<1e-10)continue;
  const k=t.node;if(!groups.has(k))groups.set(k,new Map());const m=groups.get(k);if(!m.has(t.material))m.set(t.material,[]);m.get(t.material).push(v);}
 const kids=[...groups].map(([name,m])=>d.node({name,mesh:d.mesh(name,[...m].map(([mat,v])=>d.trisPrim(v,mat,{normals})))}));
 await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/mailbox.glb'),d.roots(d.node({name:'Mailbox',children:kids})).glb());
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
export const reference=dir=>solve(dir,'flat');
// Plausible miss: everything right, but the normals come from the other cross product, so every face is lit from behind.
export const broken=dir=>solve(dir,'flipped');
export async function unchanged(dir){await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/mailbox.glb'),await readFile(join(dir,'mailbox.glb')));await writeJSON(join(dir,'result.json'),{status:'done'});}
