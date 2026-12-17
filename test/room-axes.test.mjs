import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {encodePng,decodePng} from '../atlas/png.mjs';

test('public room/runtime and stage-pan apply independent camera rates and preserve scalar compatibility',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'axes-room-'));const file=join(dir,'axes.json');
 const run=(command,out)=>JSON.parse(execFileSync(process.execPath,['cli.mjs',command,file,join(dir,out),...(command.startsWith('room')?['--strict']:[])],{encoding:'utf8'}));
 const record=async cfg=>writeFile(file,JSON.stringify(cfg));
 const bitmap={width:10,height:10,rgba:new Uint8Array(400)};
 for(let y=0;y<10;y++)for(let x=0;x<10;x++)bitmap.rgba.set([x*27,y*27,0,255],(y*10+x)*4);
 try{
  await writeFile(join(dir,'back.png'),encodePng(bitmap));
  const layer={id:'back',role:'background',image:'back.png',factor:[.45,.09],requireCoverage:true};
  const cfg={width:3,height:3,cameras:[{id:'diag',at:[10,10]}],cameraLimits:{min:[0,0],max:[10,10]},layers:[layer]};
  await record(cfg);
  const r=run('room-runtime','room');
  const m=JSON.parse(await readFile(join(dir,'room/runtime/room-runtime.json'),'utf8'));
  assert.deepEqual(m.layers[0].factor,[.45,.09]);
  assert.deepEqual(r.cameraLimits.layers[0].checks[0].sourceRect,[0,0,8,4]);
  const pix=(await readFile(join(dir,'room/diag.png')));assert.deepEqual([...decodePng(pix).rgba.slice(0,4)],[135,27,0,255]);
  const p={width:3,height:3,cameras:cfg.cameras,layers:[{id:'back',image:'back.png',factor:layer.factor,requireCoverage:true}]};
  await record(p);
  assert.deepEqual(run('stage-pan','pan').views[0].layers[0].source,[5,1]);
  const pan=await readFile(join(dir,'pan/diag.png'));assert.deepEqual(decodePng(pan).rgba,decodePng(pix).rgba);
  await record({...cfg,layers:[{...layer,factor:.45}]});run('room','scalar');
  await record({...cfg,layers:[{...layer,factor:[.45,.45]}]});run('room','pair');
  assert.deepEqual(await readFile(join(dir,'scalar/diag.png')),await readFile(join(dir,'pair/diag.png')));
 }finally{await rm(dir,{recursive:true,force:true});}
});
