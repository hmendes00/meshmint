// No-MeshMint variant: the animated arm as a GLB; the solutions edit its materials.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {writeJSON} from '../../lib.mjs';
import {startGlb,readGlb,writeGlb,linear} from '../../none.mjs';
export const start=(dir,from)=>startGlb(join(from,'guide-arm.json'),join(dir,'guide-arm.glb'));
async function recolor(dir,how){
 const g=readGlb(await readFile(join(dir,'guide-arm.glb'))),{json}=g,copper=[...linear('#b87333'),1];
 const pad=json.meshes[json.nodes.find(n=>n.name==='pad').mesh];
 if(how==='pad'){
  // The pad shares the brass material with the call button: give the pad its own copper material.
  const i=json.materials.push({...structuredClone(json.materials[pad.primitives[0].material]),name:'copper'})-1;
  json.materials[i].pbrMetallicRoughness.baseColorFactor=copper;
  for(const p of pad.primitives)p.material=i;
 }
 if(how==='shared')json.materials[pad.primitives[0].material].pbrMetallicRoughness.baseColorFactor=copper;
 await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/guide-arm.glb'),writeGlb(g));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
export const reference=dir=>recolor(dir,'pad');
// Plausible miss: recolor the shared brass material, which turns the call button copper too.
export const broken=dir=>recolor(dir,'shared');
export const unchanged=dir=>recolor(dir);
