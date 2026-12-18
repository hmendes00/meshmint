// Shared by make-start.mjs, reference.mjs and broken.mjs: bake the shipped camera with the SDK's browser capture.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {SDK,spriteCamera} from '../../lib.mjs';
export const SPEC={frameSize:[128,128],pixelsPerMeter:60,pivot:[64,108],elevation:30};
export const rectOf=k=>[(k%4)*128,Math.floor(k/4)*128,128,128];
export const cli=(...args)=>{const r=spawnSync(process.execPath,[join(SDK,'cli.mjs'),...args],{encoding:'utf8'});if(r.status)throw Error(r.stderr||r.stdout);return r.stdout;};
const camera=k=>spriteCamera('dir-'+k,{width:128,height:128,yaw:k*45,elevation:SPEC.elevation,ppm:SPEC.pixelsPerMeter,pivot:SPEC.pivot});
/** Capture all eight directions of a recipe into one 512x256 RGBA sheet; with `masks`, also returns per-direction part masks. */
export async function bake(recipe,work,masks){
 await mkdir(work,{recursive:true});
 cli(recipe,join(work,'model'));
 const {decodePng}=await import(SDK+'/atlas/png.mjs'),rgba=new Uint8Array(512*256*4),maskOut=[];
 for(const [n,ks] of [[0,[0,1,2,3]],[1,[4,5,6,7]]]){
  await writeFile(join(work,'shots-'+n+'.json'),JSON.stringify({width:128,height:128,stage:'transparent',lighting:'flat',shadows:false,
   ...(masks?{masks}:{}),views:ks.map(camera)}));
  cli('capture',join(work,'model/model.glb'),join(work,'shots-'+n+'.json'),join(work,'shots-'+n));
  for(const k of ks){
   const p=decodePng(await readFile(join(work,'shots-'+n,'dir-'+k+'.png'))),[x0,y0]=rectOf(k);
   for(let y=0;y<128;y++)rgba.set(p.rgba.subarray(y*512,(y+1)*512),((y0+y)*512+x0)*4);
   if(masks)maskOut[k]=Object.fromEntries(await Promise.all(masks.map(async m=>[m.id,decodePng(await readFile(join(work,'shots-'+n,'dir-'+k+'-mask-'+m.id+'.png')))])));
  }
 }
 return {width:512,height:256,rgba,masks:maskOut};
}
export const encode=async img=>(await import(SDK+'/atlas/png.mjs')).encodePng(img);
