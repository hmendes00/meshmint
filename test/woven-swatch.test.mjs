import test from 'node:test';
import assert from 'node:assert/strict';
import {wovenSwatch} from '../dist/woven-swatch.js';
test('woven maps are deterministic, opaque, and trim only affects authored edge zones',()=>{
 const args={size:32,threads:8,seed:19},a=wovenSwatch(args),b=wovenSwatch({...args,trim:{color:'#f8b67a',lower:.2,side:.1}});
 assert.deepEqual(wovenSwatch(args),a);
 assert.notDeepEqual(wovenSwatch({...args,seed:20}),a);
 assert.ok(b.rgba.some((v,i)=>v!==a.rgba[i]));
 for(let y=0;y<24;y++)for(let x=4;x<28;x++){
  const i=(y*32+x)*4;assert.deepEqual(b.rgba.subarray(i,i+4),a.rgba.subarray(i,i+4));
 }
 assert.ok(b.rgba.every((v,i)=>i%4!==3||v===255));
 assert.ok(b.orm.every((v,i)=>i%4!==2||v===255));
});
test('woven maps reject errors before allocation and allow neutral roughness',()=>{
 assert.throws(()=>wovenSwatch({size:2**20}),/invalid/i);
 assert.throws(()=>wovenSwatch({trim:{color:'red'}}),/trim/i);
 assert.ok(wovenSwatch({contrast:0}).rgba.every(v=>v===255));
});
