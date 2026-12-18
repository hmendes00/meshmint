// Recolor in the shipped pixels: the browser capture's part masks, at the shipped camera,
// say which pixels show the brew; only those take the poison color. Alpha is never touched.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {readJSON,writeJSON,readPng} from '../../lib.mjs';
import {bake,encode} from './bake.mjs';
export async function solve(dir){
 const meta=await readJSON(join(dir,'sprites/cauldron-8dir.json')),img=readPng(await readFile(join(dir,'sprites',meta.image)));
 const {masks}=await bake(join(dir,'cauldron.json'),join(dir,'work'),[{id:'brew',nodes:['brew','bubble-a','bubble-b','bubble-c']}]);
 const poison=[0x6f,0xd2,0x3c];
 for(const f of meta.frames){
  const m=masks[f.direction].brew,[x0,y0,w,h]=f.rect;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const a=m.rgba[(y*m.width+x)*4+3]/255,i=((y0+y)*img.width+x0+x)*4;
   if(a>0)for(let c=0;c<3;c++)img.rgba[i+c]=Math.round(img.rgba[i+c]*(1-a)+poison[c]*a);
  }
 }
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/cauldron-8dir-poison.png'),await encode(img));
 await writeJSON(join(dir,'out/cauldron-8dir-poison.json'),{...meta,image:'cauldron-8dir-poison.png'});
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
