import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {decodePng,encodePng} from '../atlas/png.mjs';
test('room runtime writes common trim bounds, correct origins, and premults only opacity coverage',async()=>{
 const d=await mkdtemp(join(tmpdir(),'mm-runtime-frames-'));
 const image=async(name,width,height,x,y,a)=>{
  const rgba=new Uint8Array(width*height*4);rgba.set([201,95,63,a],(y*width+x)*4);
  await writeFile(join(d,name),encodePng({width,height,rgba}));
 };
 try{
  await image('start.png',8,8,2,3,128);await image('second.png',8,8,5,1,255);await image('wrong.png',4,4,1,1,255);
  const r={width:12,height:12,background:'#6f6a44',cameras:[{id:'front',at:[0,0]}],cameraLimits:{min:[0,0],max:[10,0]},
   layers:[{id:'actor',role:'actor',image:'start.png',origin:[1,2],opacity:.5,runtime:{fps:5,images:['start.png','second.png']}}]};
  async function run(q,out){
   await writeFile(join(d,'room.json'),JSON.stringify(q));return spawnSync(process.execPath,['cli.mjs','room-runtime',join(d,'room.json'),join(d,out),'--strict'],{encoding:'utf8'});
  }
  let result=await run(r,'out');assert.equal(result.status,0,result.stderr);
  const m=JSON.parse(await readFile(join(d,'out/runtime/room-runtime.json'))),l=m.layers[0];
  assert.deepEqual(l.origin,[3,3]);assert.equal(l.width,4);assert.equal(l.height,3);
  assert.deepEqual(l.frames,['actor-0.png','actor-1.png']);assert.equal(l.fps,5);
  const img=decodePng(await readFile(join(d,'out/runtime/actor-0.png')));
  assert.deepEqual([...img.rgba.slice(8*4,8*4+4)],[201,95,63,64]);
  r.layers[0].runtime.images[1]='wrong.png';
  result=await run(r,'dimension');assert.equal(result.status,1);assert.match(result.stderr,/must match the first layer dimensions/);
  r.layers[0].runtime.images[0]='second.png';
  result=await run(r,'phase');assert.equal(result.status,1);assert.match(result.stderr,/static reference is frame zero/);
 }finally{await rm(d,{recursive:true,force:true});}
});
