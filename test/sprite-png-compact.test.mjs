import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodePng,encodePng,encodePngCompact} from '../atlas/png.mjs';

function stress(width,height){
 const rgba=new Uint8Array(width*height*4);
 let seed=317813;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  rgba.set([(x*23+seed%39)&255,(y+seed%17)&255,((x+y)^seed)&255,
   x%19===0?0:x%4===0?255:(seed>>>16)&255],(y*width+x)*4);
 }
 return {width,height,rgba};
}
test('compact PNG preserves partial alpha and hidden RGB, and never exceeds fixed Paeth',()=>{
 for(const raster of [stress(129,71),stress(17,19),{width:2,height:2,rgba:new Uint8Array(16)}]){
  const fixed=encodePng(raster),compact=encodePngCompact(raster);
  assert.ok(compact.length<=fixed.length);
  assert.deepEqual(decodePng(compact),raster);
  assert.deepEqual(encodePngCompact(raster),compact);
 }
});
test('highly structured atlas can use a smaller lossless PNG representation',()=>{
 const width=220,height=160,rgba=new Uint8Array(width*height*4);
 for(let x=2;x<width-2;x++)for(let y=2;y<height-2;y++){
  const n=((x%24)+y%17)*3;
  rgba.set([n,n+9,30+y%17,x%3===0?137:255],(y*width+x)*4);
 }
 const raster={width,height,rgba},original=encodePng(raster),compact=encodePngCompact(raster);
 assert.ok(compact.length<original.length);
 assert.deepEqual(decodePng(compact),raster);
});
