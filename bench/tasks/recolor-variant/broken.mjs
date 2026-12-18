// Plausible miss: recolor the shared brew finish and re-bake at the shipped camera.
// Alpha and layout match, but the banner's emblem uses the same finish and turns green too.
import {join} from 'node:path';
import {writeFile,mkdir} from 'node:fs/promises';
import {readJSON,writeJSON} from '../../lib.mjs';
import {bake,encode} from './bake.mjs';
export async function solve(dir){
 const recipe=await readJSON(join(dir,'cauldron.json'));recipe.palette.brew='#6fd23c';
 await writeJSON(join(dir,'work/poison.json'),recipe);
 const meta=await readJSON(join(dir,'sprites/cauldron-8dir.json'));
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/cauldron-8dir-poison.png'),await encode(await bake(join(dir,'work/poison.json'),join(dir,'work/bake'))));
 await writeJSON(join(dir,'out/cauldron-8dir-poison.json'),{...meta,image:'cauldron-8dir-poison.png'});
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
