import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {stagePanCommand} from '../stage/pan.mjs';
import {encodePng,decodePng} from '../atlas/png.mjs';
const raster=(w,h,fn)=>encodePng({width:w,height:h,rgba:Uint8Array.from(Array.from({length:w*h},(_,i)=>fn(i%w,Math.floor(i/w))).flat())});
test('fixed camera contact and slower-layer pan register exact pixels with bounded transparent clipping',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pan-'));
 try{
  const file=join(dir,'scene.json');
  await writeFile(join(dir,'base.png'),raster(9,4,x=>[10*x,0,0,255]));
  await writeFile(join(dir,'overlay.png'),raster(6,4,x=>x===1?[0,100,0,128]:[211,220,230,0]));
  const plan={width:4,height:3,cameras:[{id:'contact',at:[0,0]},{id:'pan',at:[2,0]}],layers:[
   {id:'base',factor:.5,image:'base.png',requireCoverage:true},{id:'actor',origin:[1,0],image:'overlay.png'}]};
  await writeFile(file,JSON.stringify(plan));
  const a=await stagePanCommand(file,join(dir,'out')),b=await stagePanCommand(file,join(dir,'repeat'));
  assert.deepEqual(a,b);
  const contact=decodePng(await readFile(join(dir,'out','contact.png'))),pan=decodePng(await readFile(join(dir,'out','pan.png')));
  assert.deepEqual([...contact.rgba.slice(0,16)],[0,0,0,255,10,0,0,255,10,50,0,255,30,0,0,255]);
  assert.deepEqual([...pan.rgba.slice(0,16)],[5,50,0,255,20,0,0,255,30,0,0,255,40,0,0,255]);
  assert.deepEqual(a.views[0].layers[1].edgePx,{left:1,right:0,top:0,bottom:0});
  plan.cameras[1].at=[20,0];await writeFile(file,JSON.stringify(plan));
  await assert.rejects(stagePanCommand(file,join(dir,'fail')),e=>e.diagnostics[0].edgePx.right===4&&e.diagnostics[0].camera==='pan');
  await assert.rejects(readFile(join(dir,'fail','contact.png')),e=>e.code==='ENOENT');
  plan.cameras.splice(1);plan.layers[0].image='overlay.png';await writeFile(file,JSON.stringify(plan));
  await assert.rejects(stagePanCommand(file,join(dir,'fail')),e=>e.diagnostics[0].alpha===0&&e.diagnostics[0].outputPx[0]===0);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('rejects symlink escape and work budget before file read',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pan-'));const outer=join(dir,'external.png'),local=join(dir,'local');
 try{
  const {mkdir}=await import('node:fs/promises');await mkdir(local);
  await writeFile(outer,raster(2,2,()=>[0,0,0,255]));await symlink(outer,join(local,'base.png'));
  const path=join(local,'cfg.json'),cfg={width:2,height:2,cameras:[{id:'a',at:[0,0]}],layers:[{id:'base',image:'base.png'}]};
  await writeFile(path,JSON.stringify(cfg));
  await assert.rejects(stagePanCommand(path,join(dir,'o')),/inside the settings directory/);
  cfg.width=4096;cfg.height=4096;await writeFile(path,JSON.stringify(cfg));
  await assert.rejects(stagePanCommand(path,join(dir,'o')),/pixel budget/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
