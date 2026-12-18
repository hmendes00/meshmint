// Bakes the eight directions with the SDK's browser capture at fixed orthographic cameras.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {SDK,writeJSON,spriteCamera} from '../../lib.mjs';
const run=(...args)=>{const r=spawnSync(process.execPath,[join(SDK,'cli.mjs'),...args],{encoding:'utf8'});if(r.status)throw Error(r.stderr||r.stdout);return r.stdout;};
export const camera=(k,turn=1)=>spriteCamera('dir-'+k,{width:128,height:128,yaw:turn*k*45,elevation:30,ppm:40,pivot:[64,104]});
export async function solve(dir,turn=1){
 const out=join(dir,'work');await mkdir(out,{recursive:true});
 run(join(dir,'cart.json'),join(out,'model'));
 const shots=[];
 for(const [n,ks] of [[0,[0,1,2,3]],[1,[4,5,6,7]]]){
  await writeFile(join(out,'shots-'+n+'.json'),JSON.stringify({width:128,height:128,stage:'transparent',lighting:'flat',shadows:false,views:ks.map(k=>camera(k,turn))}));
  run('capture',join(out,'model/model.glb'),join(out,'shots-'+n+'.json'),join(out,'shots-'+n));
  for(const k of ks)shots.push(join(out,'shots-'+n,'dir-'+k+'.png'));
 }
 const {decodePng,encodePng}=await import(SDK+'/atlas/png.mjs');
 const rgba=new Uint8Array(1024*128*4);
 for(const [k,f] of shots.entries()){const p=decodePng(await readFile(f));for(let y=0;y<128;y++)rgba.set(p.rgba.subarray(y*512,(y+1)*512),(y*1024+k*128)*4);}
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/cart-8dir.png'),encodePng({width:1024,height:128,rgba}));
 await writeJSON(join(dir,'out/cart-8dir.json'),{image:'cart-8dir.png',frameSize:[128,128],pixelsPerMeter:40,pivot:[64,104],
  frames:[...Array(8)].map((_,k)=>({direction:k,rect:[k*128,0,128,128]}))});
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
