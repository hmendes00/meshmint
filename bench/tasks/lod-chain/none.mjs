// lod-chain: the hero and the artist's levels are written by plain GLB code. The reference rebuilds each
// level from the hero's own profile (re-lathed with fewer sides) and a handle with fewer segments.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {writeJSON} from '../../lib.mjs';
import {jug,HERO} from './model.mjs';
export async function start(dir){
 await mkdir(join(dir,'artist'),{recursive:true});
 await writeFile(join(dir,'jug.glb'),jug(...HERO));
 // LOD1 lost its handle; LOD2 is denser than LOD1.
 await writeFile(join(dir,'artist/jug_LOD1.glb'),jug(16));
 await writeFile(join(dir,'artist/jug_LOD2.glb'),jug(24,6));
}
async function deliver(dir,lod1,lod2){
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/jug_LOD0.glb'),await readFile(join(dir,'jug.glb')));
 await writeFile(join(dir,'out/jug_LOD1.glb'),lod1);await writeFile(join(dir,'out/jug_LOD2.glb'),lod2);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
export const reference=dir=>deliver(dir,jug(16,6),jug(8,3));
// Plausible miss: the budgets and the order are fixed, but LOD1 is still the artist's handleless level, and LOD2 follows it.
export const broken=async dir=>deliver(dir,await readFile(join(dir,'artist/jug_LOD1.glb')),jug(8));
export const unchanged=async dir=>deliver(dir,await readFile(join(dir,'artist/jug_LOD1.glb')),await readFile(join(dir,'artist/jug_LOD2.glb')));
