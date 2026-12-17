import {test} from 'node:test';
import assert from 'node:assert/strict';
import {paintFrame} from '../dist/index.js';
const w=4,h=4;
const rgba=(pixel)=>({width:w,height:h,rgba:Uint8Array.from({length:w*h*4},(_,i)=>pixel(i>>2)[i%4])});
const img=rgba(i=>i%4===3?[0,0,0,0]:[204,60,31,128]);
const mask=rgba(i=>[0,0,0,i%4<2?255:0]);
const layers=new Map([['rock',img],['zone',mask]]);
const frame=(grade,layerOpts={})=>paintFrame({width:w,height:h,background:'#000000',ops:[{layer:'rock',grade,...layerOpts}]},layers);
const p=(image,x,y)=>image.rgba.slice(4*(y*w+x),4*(y*w+x)+4);
test('neutral grade keeps exact previous pixels, preset grades preserve silhouette and layer alpha',()=>{
 const old=frame(undefined),neutral=frame({});
 assert.deepEqual(neutral,old);
 for(const preset of ['near','middle','far'])assert.deepEqual(p(frame({preset}),3,2),new Uint8Array([0,0,0,255]));
 const fog=frame({color:'#ffffff',haze:0.15,clip:'zone'});
 assert.equal(p(old,2,2)[0],p(fog,2,2)[0]);assert.ok(p(fog,1,2)[2]>p(old,1,2)[2]);
 assert.equal(img.rgba[3],128);
});
test('vertical haze gradient and mask are independent of channel values and coverage',()=>{
 const b=frame({color:'#0000ff',haze:[0,.6],clip:'zone'});
 assert.deepEqual(p(b,1,0),p(frame(undefined),1,0));
 assert.ok(p(b,1,3)[2]>p(b,1,2)[2]+15);
 assert.deepEqual(p(b,2,3),p(frame(undefined),2,3));
});
test('ordered grade regions preserve neutral pixels and support dose-controlled saturation',()=>{
 const a=frame([{saturation:0,clip:'zone'},{color:'#686b7f',haze:.08,clip:'zone'}]);
 assert.ok(Math.abs(p(a,1,1)[0]-p(a,1,1)[2])<8);
 assert.deepEqual(p(a,2,1),p(frame(undefined),2,1));
 assert.deepEqual(a,frame([{saturation:0,clip:'zone'},{color:'#686b7f',haze:.08,clip:'zone'}]));
});
test('grades reject unknown presets, masks and excessive local contrast',()=>{
 const check=(g,path)=>assert.throws(()=>frame(g),e=>e.diagnostics[0].path===path);
 check({preset:'foggy'},'$paint.ops.0.grade.preset');
 check([{haze:[0,.8]}],'$paint.ops.0.grade.0.haze.1');
 check({clip:'no'},'$paint.ops.0.grade.clip');
 check({contrast:3.1},'$paint.ops.0.grade.contrast');
});
