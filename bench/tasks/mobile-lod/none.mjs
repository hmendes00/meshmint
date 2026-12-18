// No-MeshMint variant: the lantern as a GLB. The reference rebuilds each round part as a
// six-sided surface of revolution from its own vertices and keeps every other rib.
import {join} from 'node:path';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {writeJSON,glbTriangles} from '../../lib.mjs';
import {startGlb,glbFrom,lathe,profileOf} from '../../none.mjs';
export const start=(dir,from)=>startGlb(join(from,'lantern.json'),join(dir,'lantern.glb'));
const ROUND=['pedestal','lower-trim','amber-core','light-cap','roof','finial'];
export async function reference(dir,sides=6){
 const {json,tris}=glbTriangles(await readFile(join(dir,'lantern.glb'))),of=n=>tris.filter(t=>t.node===n);
 const parts=[...ROUND.map(n=>({name:n,material:of(n)[0].material,tris:lathe(profileOf(of(n)),sides)})),
  ...['rib-0','rib-2','rib-4','rib-6'].map(n=>({name:n,material:of(n)[0].material,tris:of(n).map(t=>t.v)}))];
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/lantern-lod.glb'),glbFrom(parts,json.materials,'lantern-lod'));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
// Plausible miss: four sides halve the triangles, but round parts turn square on the diagonals.
export const broken=dir=>reference(dir,4);
export async function unchanged(dir){
 await mkdir(join(dir,'out'),{recursive:true});await copyFile(join(dir,'lantern.glb'),join(dir,'out/lantern-lod.glb'));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
