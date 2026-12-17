import assert from 'node:assert/strict';
import test from 'node:test';
import {applyRoomMaterial} from '../stage/room-material.mjs';
const plate=(w,h,fn=()=>[130,111,94,255])=>{
 const rgba=new Uint8Array(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)rgba.set(fn(x,y),(y*w+x)*4);
 return {width:w,height:h,rgba};
};
const point=(b,x,y)=>Array.from(b.rgba.slice((y*b.width+x)*4,(y*b.width+x)*4+4));
test('named surface profiles return distinct optical treatments; strength zero is identical',()=>{
 const b=plate(48,31);
 const result=['dampWood','dryStraw','inkGlass','blackWater'].map(n=>applyRoomMaterial(b,n));
 assert.equal(new Set(result.map(p=>JSON.stringify(p.rgba))).size,4);
 assert.equal(applyRoomMaterial(b,{preset:'blackWater',strength:0}),b);
 assert.equal(applyRoomMaterial(b,undefined),b);
 assert.ok(point(result[1],20,20)[0]>point(result[0],20,20)[0]);
});
test('mask alpha limits the edit and source alpha, including all invisible pixels, stays byte-identical',()=>{
 const b=plate(3,2,(x,y)=>[180,110,94,y===0?127:0]);
 const m=plate(3,2,(x)=>[230,0,0,x===2?255:x===1?128:0]);
 const options={preset:'blackWater',mask:'local',strength:1};
 const out=applyRoomMaterial(b,options,id=>{assert.equal(id,'local');return m;});
 assert.deepEqual(point(b,0,0),point(out,0,0));
 assert.deepEqual(point(b,2,1),point(out,2,1));
 assert.ok(point(out,2,0)[0]<point(out,1,0)[0]&&point(out,1,0)[0]<point(b,1,0)[0]);
 for(let j=3;j<b.rgba.length;j+=4)assert.equal(out.rgba[j],b.rgba[j]);
});
test('directional material texture avoids abrupt cell seams and overlaps exactly at registered crop origins',()=>{
 const b=plate(90,45);
 const options={preset:'dryStraw',grain:1,seed:45,strength:1};
 const whole=applyRoomMaterial(b,options,undefined,undefined,[-50,83]);
 const small=applyRoomMaterial(plate(40,37),options,undefined,undefined,[-35,86]);
 let maxStep=0,span=0;
 for(let y=0;y<37;y++)for(let x=0;x<40;x++){
  assert.deepEqual(point(whole,x+15,y+3),point(small,x,y));
  if(x)maxStep=Math.max(maxStep,Math.abs(point(small,x,y)[0]-point(small,x-1,y)[0]));
  span=Math.max(span,Math.abs(point(small,x,y)[0]-point(small,0,y)[0]));
 }
 assert.ok(span>=3,`expected texture, got span ${span}`);
 assert.ok(maxStep<=14,`unexpected seam ${maxStep}`);
});
test('diagnostics distinguish omitted overrides from bad values and forbid physics fields',()=>{
 const b=plate(4,4);
 for(const [overrides,path] of [[{strength:null},'.strength'],[{grain:NaN},'.grain'],[{scale:.49},'.scale'],[{seed:2.5},'.seed'],[{tint:null},'.tint'],[{friction:.3},'.friction']]){
  assert.throws(()=>applyRoomMaterial(b,{preset:'dampWood',...overrides}),e=>e.diagnostics[0].path==='$room.material'+path);
 }
 assert.throws(()=>applyRoomMaterial(b,'__proto__'),e=>e.diagnostics[0].code==='ROOM_MATERIAL');
 assert.deepEqual(applyRoomMaterial(b,{preset:'dampWood',grain:0,seed:3}),applyRoomMaterial(b,{preset:'dampWood',grain:0,seed:4}));
});
