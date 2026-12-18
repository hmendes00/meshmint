// A browser-free solution: the SDK's CPU renderer at the same fixed cameras (library API only;
// the preview CLI auto-frames). bench.test.mjs grades it so the grader is covered without Chromium.
import {join} from 'node:path';
import {writeFile,mkdir} from 'node:fs/promises';
import {SDK,readJSON,writeJSON,sdk} from '../../lib.mjs';
import {camera} from './reference.mjs';
export async function solve(dir){
 const {buildAsync,renderPreview}=await sdk(),{builtinBakeCodec}=await import(SDK+'/bake/command.mjs'),{encodePng}=await import(SDK+'/atlas/png.mjs');
 const glb=(await buildAsync(await readJSON(join(dir,'cart.json')))).glb;
 const cameras=[...Array(8)].map((_,k)=>camera(k));
 const {views}=renderPreview(glb,{cameras,size:128,background:'transparent'},builtinBakeCodec);
 const rgba=new Uint8Array(1024*128*4);
 for(const [k,v] of views.entries())for(let y=0;y<128;y++)rgba.set(v.pixels.rgba.subarray(y*512,(y+1)*512),(y*1024+k*128)*4);
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/cart-8dir.png'),encodePng({width:1024,height:128,rgba}));
 await writeJSON(join(dir,'out/cart-8dir.json'),{image:'cart-8dir.png',frameSize:[128,128],pixelsPerMeter:40,pivot:[64,104],
  frames:[...Array(8)].map((_,k)=>({direction:k,rect:[k*128,0,128,128]}))});
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
