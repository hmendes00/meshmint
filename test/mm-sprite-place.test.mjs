import test from 'node:test';
import assert from 'node:assert/strict';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {decodePng,encodePng} from '../atlas/png.mjs';
const run=promisify(execFile);
test('sprite-place reconstructs trimmed cells, mirrors about a fractional pivot, and box filters alpha',async()=>{
 const d=await mkdtemp(join(tmpdir(),'mm-place-'));
 try{
  const bitmap={width:10,height:10,rgba:new Uint8Array(10*10*4)};
  bitmap.rgba.set([255,0,0,255,0,255,0,128],(4*10+4)*4);
  const clip={duration:1,loop:true,image:'stand.png',sheetSize:[10,10],frames:[{time:0,rect:[2,2,6,6],offset:[28,46],alphaBounds:[30,48,2,1]}]};
  await writeFile(join(d,'stand.png'),encodePng(bitmap));
  await writeFile(join(d,'sprite-sheet.json'),JSON.stringify({format:'meshmint.sprite.v1',packing:'alpha-trim-v1',frameSize:[64,64],pivot:[32,50],padding:2,clips:{stand:clip}}));
  let k=0;
  async function place(placements){
   const cfg=join(d,'setting.json'),out=join(d,'result'+k++);
   await writeFile(cfg,JSON.stringify({width:32,height:32,placements})); 
   const {stdout}=await run(process.execPath,['cli.mjs','sprite-place',d,cfg,out]);
   const {rgba}=decodePng(await readFile(join(out,'placed.png')));
   return {report:JSON.parse(stdout),pixel:(x,y)=>[...rgba.slice((y*32+x)*4,(y*32+x+1)*4)]};
  }
  const ref={id:'first',clip:'stand',at:[16,16],frame:0};
  const base=await place([ref]);
  assert.deepEqual(base.report.placements[0].pixelBounds,[14,14,2,1]);
  assert.deepEqual(base.pixel(14,14),[255,0,0,255]);
  assert.deepEqual(base.pixel(15,14),[0,255,0,128]);
  const mirror=await place([{...ref,flipX:true,at:[16.5,16]}]);
  assert.deepEqual(mirror.report.placements[0].pivot,[16.5,16]);
  assert.deepEqual(mirror.pixel(18,14),[255,0,0,128]);
  const small=await place([{...ref,scale:.5}]);
  assert.deepEqual(small.pixel(15,15),[170,85,0,96]);
  const overlap=await place([ref,{...ref,id:'front',at:[15,16]}]);
  assert.deepEqual(overlap.pixel(14,14),[127,128,0,255]);
  await assert.rejects(place([{...ref,at:[1,16]}]),e=>{
   assert.equal(JSON.parse(e.stderr).diagnostics[0].path,'$place.placements.0.at');
   assert.match(e.stderr,/loses 1 visible/);return true;
  });
  const crop=await place([{...ref,at:[1,16],allowCrop:true}]);
  assert.equal(crop.report.placements[0].croppedPixels,1);
  assert.deepEqual(crop.pixel(0,14),[0,255,0,128]);
 }finally{await rm(d,{recursive:true,force:true});}
});
