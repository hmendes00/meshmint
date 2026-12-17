import {test} from 'node:test';
import assert from 'node:assert/strict';
import {paintFrame} from '../dist/index.js';
const w=20,h=15;
const mask=(test,rgb=0)=>{
 const rgba=Uint8Array.from({length:4*w*h},(_,i)=>i%4===3?test((i>>2)%w,(i>>2)/w|0):rgb);
 return {width:w,height:h,rgba};
};
const block=mask((x,y)=>x>=4&&x<10&&y>2&&y<12?255:0);
const receiver=mask((x,y)=>y<9&&x<16?255:0);
const half=mask((x,y)=>receiver.rgba[(y*w+x)*4+3]?128:0,233);
const draw=(ops,rasters)=>paintFrame({width:w,height:h,background:'#ffffff',ops},new Map(Object.entries(rasters)));
const op={occluder:'stone',receiver:'wall',offset:[3,0],blur:0,opacity:1};
const at=(b,x,y)=>b.rgba[(y*w+x)*4];
test('outside contact follows source silhouette, direction and only the receiving mask',()=>{
 const a=draw([op],{stone:block,wall:receiver});
 assert.equal(at(a,6,6),255);assert.equal(at(a,8,6),255);
 assert.equal(at(a,11,6),0);assert.equal(at(a,13,6),255);
 assert.equal(at(a,11,10),255);
 const horizontal=draw([{...op,offset:[-3,0]}],{stone:block,wall:receiver});
 assert.equal(at(horizontal,11,6),255);assert.equal(at(horizontal,3,6),0);
 const rgbChanged={...block,rgba:block.rgba.map((v,i)=>i%4===3?v:119)};
 assert.deepEqual(draw([op],{stone:rgbChanged,wall:receiver}),a);
 assert.equal(at(draw([op],{stone:block,wall:half}),11,6),187);
});
test('inside rim does not grow alpha footprint or darken the center',()=>{
 const a=draw([{...op,receiver:'stone',offset:[2,0],edge:'inside'}],{stone:block});
 assert.equal(at(a,3,6),255);assert.equal(at(a,4,6),0);assert.equal(at(a,9,6),255);
});
test('subpixel offset and blur produce localized intermediate coverage',()=>{
 const a=draw([{...op,offset:[2.5,0]}],{stone:block,wall:receiver});
 assert.equal(at(a,11,6),0);
 assert.equal(at(a,12,6),188);
 const soft=draw([{...op,blur:3}],{stone:block,wall:receiver});
 assert.ok(at(soft,13,6)<255&&at(soft,13,6)>0);
 assert.equal(at(soft,17,6),255);
 assert.deepEqual(soft,draw([{...op,blur:3}],{stone:block,wall:receiver}));
});
test('contact input diagnostics remain actionable and strict',()=>{
 const layers={stone:block,wall:receiver};
 const check=(ops,path)=>assert.throws(()=>draw(ops,layers),e=>e.diagnostics[0].path===path);
 check([{...op,receiver:'none'}],'$paint.ops.0.receiver');
 check([{...op,offset:[97,0]}],'$paint.ops.0.offset.0');
 check([{...op,blur:2.5}],'$paint.ops.0.blur');
 check(Array(13).fill(op),'$paint.ops.12.occluder');
});
test('elliptical washes can clip to a registered mask without drawing it',()=>{
 const op={center:[10.5,8.5],radius:[10,8],color:'#000000',opacity:1,clip:'rim'};
 const b=draw([op],{rim:block});
 assert.ok(at(b,9,8)<86);
 assert.equal(at(b,10,8),255);
 assert.throws(()=>draw([{...op,clip:'missing'}],{rim:block}),e=>e.diagnostics[0].path==='$paint.ops.0.clip');
});
