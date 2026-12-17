import test from 'node:test';
import assert from 'node:assert/strict';
import {finishLayer} from '../stage/room-finish.mjs';
const img=(width,height,arr)=>({width,height,rgba:Uint8Array.from(arr)});
test('finish identity, ordered linear grades and alpha control',()=>{
 const a=img(3,1,[128,140,111,195,200,100,20,240,0,200,20,0]), raw=a.rgba.slice();
 const m=img(3,1,[0,0,0,255,255,255,255,0,9,2,1,255]);
 assert.equal(finishLayer(a,[{gain:1,softness:0}],()=>m),a);
 const b=finishLayer(a,[{gain:0,tint:'#ffffff',tintStrength:1,mask:'ink'},{gain:.25,mask:'ink'}],()=>m);
 assert.deepEqual([...b.rgba],[137,137,137,195,200,100,20,240,0,200,20,0]);
 assert.deepEqual(a.rgba,raw);
 const c=finishLayer(a,[{gain:0,mask:'ink'}],()=>img(3,1,[9,2,1,128,0,0,0,0,0,0,0,0]));
 assert.ok(c.rgba[0]>64&&c.rgba[0]<128,'mask alpha blends straight linear light, not raw RGB');
});
test('softness respects mask in both sampling and writing, plus source alpha',()=>{
 const a=img(4,1,[255,0,0,0,32,48,64,128,32,48,64,255,255,255,255,255]);
 const m=img(4,1,[3,0,0,255,0,0,0,255,0,0,0,255,0,0,0,0]);
 assert.deepEqual(finishLayer(a,[{softness:1,mask:'ink'}],()=>m).rgba,a.rgba);
 const b=finishLayer(a,[{softness:1}],()=>m);
 assert.ok(b.rgba[8]>32);
 assert.deepEqual([...b.rgba].filter((_,i)=>i%4===3),[0,128,255,255]);
});
test('invalid fields identify the exact step before doing effects',()=>{
 const a=img(1,1,[255,0,0,128]);
 const check=(steps,suffix)=>assert.throws(()=>finishLayer(a,steps,()=>img(2,1,[0,0,0,0,0,0,0,0]),'$room.layers.0.finish'),
  e=>e.diagnostics[0].path.endsWith(suffix));
 check([{gain:null}],'.0.gain');check([{tint:'#abc'}],'.0.tint');check([{tintStrength:.3}],'.0.tintStrength');
 check([{mask:'paint'}],'.0.mask');check([{glow:true}],'.0.glow');check([0,0,0,0,0],'.finish');
});
