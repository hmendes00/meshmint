import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {VERSION,buildAsync,define} from '../dist/index.js';
import {buildHeroSculpt} from '../dist/hero-sculpt.js';

const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const generator=glb=>{
 const size=new DataView(glb.buffer,glb.byteOffset,glb.byteLength).getUint32(12,true);
 return JSON.parse(new TextDecoder().decode(glb.subarray(20,20+size))).asset.generator;
};

test('VERSION matches package.json',()=>assert.equal(VERSION,pkg.version));

test('exported GLBs name the current SDK version as generator',async()=>{
 const {glb}=await buildAsync(define({name:'Box',palette:{s:'#888888'},parts:[{id:'b',shape:'box',size:[1,1,1],material:'s'}]}));
 assert.equal(generator(glb),'MeshMint '+pkg.version);
 const sculpt=buildHeroSculpt({name:'Ball',bounds:{min:[-1,-1,-1],max:[1,1,1]},material:'s',palette:{s:'#888888'},levels:[16],
  brushes:[{id:'ball',shape:'ellipsoid',at:[0,0,0],radii:[.5,.5,.5]}]});
 assert.equal(generator(sculpt.glb),'MeshMint '+pkg.version);
});
