import {join} from 'node:path';
import {writeFile,mkdir} from 'node:fs/promises';
import {readJSON,writeJSON,sdk} from '../../lib.mjs';
export async function solve(dir,level={ratio:0.65,maxError:0.01,sides:6,drop:['rib-1','rib-3','rib-5','rib-7','front-mask']}){
 const {buildLODs}=await sdk();
 const x=await buildLODs(await readJSON(join(dir,'lantern.json')),{levels:[level]});
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/lantern-lod.glb'),x.levels[0].glb);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
