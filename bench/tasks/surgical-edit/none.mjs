// surgical-edit: the solutions edit the GLB JSON in place: a node translation and one material.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {writeJSON} from '../../lib.mjs';
import {readGlb,writeGlb,linear} from '../../none.mjs';
import {pantry,BRASS} from './model.mjs';
export const start=dir=>writeFile(join(dir,'pantry.glb'),pantry());
async function edit(dir,recolor){
 const g=readGlb(await readFile(join(dir,'pantry.glb'))),node=n=>g.json.nodes.find(x=>x.name===n);
 if(recolor){node('Shelf_2').translation[1]+=0.1;recolor(g.json,node('DoorHandle'));}
 await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/pantry.glb'),writeGlb(g));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
// The handle's mesh and material are shared (drawer handle, hinges): give the door handle its own copies.
export const reference=dir=>edit(dir,(json,h)=>{
 const mat=json.materials.push({...structuredClone(json.materials[json.meshes[h.mesh].primitives[0].material]),name:'Brass'})-1;
 const mesh=structuredClone(json.meshes[h.mesh]);mesh.name='DoorHandle';mesh.primitives.forEach(p=>p.material=mat);h.mesh=json.meshes.push(mesh)-1;
 json.materials[mat].pbrMetallicRoughness.baseColorFactor=[...linear(BRASS),1];
});
// Plausible miss: the handle's material is recoloured in place, so the hinges and the drawer handle turn brass too.
export const broken=dir=>edit(dir,(json,h)=>{json.materials[json.meshes[h.mesh].primitives[0].material].pbrMetallicRoughness.baseColorFactor=[...linear(BRASS),1];});
export const unchanged=dir=>edit(dir);
