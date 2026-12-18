// Regenerates start/sprites/ from start/cauldron.json. Needs MESHMINT_CHROME. Run from the repo root:
// node bench/tasks/recolor-variant/make-start.mjs
import {join} from 'node:path';
import {writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {writeJSON} from '../../lib.mjs';
import {SPEC,rectOf,bake,encode} from './bake.mjs';
const start=new URL('./start/',import.meta.url).pathname,work=await mkdtemp(join(tmpdir(),'recolor-start-'));
try{
 await writeFile(join(start,'sprites/cauldron-8dir.png'),await encode(await bake(join(start,'cauldron.json'),work)));
 await writeJSON(join(start,'sprites/cauldron-8dir.json'),{image:'cauldron-8dir.png',source:'../cauldron.json',
  frameSize:SPEC.frameSize,pixelsPerMeter:SPEC.pixelsPerMeter,pivot:SPEC.pivot,
  camera:{projection:'orthographic',elevation:SPEC.elevation,lighting:'unlit base color',note:'direction k is seen from k*45 degrees around the asset, from its front (+Z) toward +X; pivot is the ground point at the origin'},
  frames:[...Array(8)].map((_,k)=>({direction:k,rect:rectOf(k)}))});
}finally{await rm(work,{recursive:true,force:true});}
