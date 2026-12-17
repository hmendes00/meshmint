import test from 'node:test';
import assert from 'node:assert/strict';
import {auditRoomLimits} from '../stage/room-limits.mjs';
function layer(w,h,overrides={}){
 const rgba=new Uint8Array(w*h*4).fill(255);
 return {id:'mist',origin:[0,0],factor:1,opacity:1,requireCoverage:true,
  bitmap:{width:w,height:h,rgba},...overrides};
}
const camera=(x,y=0)=>({id:'porch',at:[x,y]});
test('continuous coverage finds a transparency hole missed by both sampled endpoints',()=>{
 const a=layer(34,5);
 a.bitmap.rgba[(34*2+16)*4+3]=127;
 const cameras=[camera(0),{id:'exit',at:[25,0]}];
 assert.deepEqual(auditRoomLimits(9,5,cameras,[a],undefined),{report:null,issues:[]});
 const result=auditRoomLimits(9,5,cameras,[a],{min:[0,0],max:[25,0]});
 assert.deepEqual(result.report.layers[0].checks[0],{
  sourceRect:[0,0,34,5],edgePx:{left:0,top:0,right:0,bottom:0},missingBoundsPixels:0,alphaPixels:1,firstAlpha:{source:[16,2],alpha:127},alphaBounds:[16,2,1,1],alphaRuns:[[16,2,1]],alphaRunCount:1
 });
 assert.equal(result.issues[0].code,'ROOM_TRAVEL_ALPHA');
});
test('reports exact source extension for negative rounding, positive overscan and nonzero origins',()=>{
 const a=layer(14,8,{origin:[2,-1],factor:.4});
 const result=auditRoomLimits(10,6,[camera(0,0)],[a],{min:[-7,-5],max:[19,11]});
 assert.deepEqual(result.report.layers[0].checks[0],{
  sourceRect:[-5,-1,21,12],edgePx:{left:5,top:1,right:2,bottom:3},
  missingBoundsPixels:140,alphaPixels:0,firstAlpha:undefined,paddingRepair:{size:[21,12],origin:[-3,-2]}
 });
 assert.equal(result.issues.length,1);
 assert.equal(result.issues[0].code,'ROOM_TRAVEL_COVERAGE');
 assert.match(result.issues[0].message,/left 5 px, top 1 px, right 2 px, bottom 3 px/);
});
test('cover opts an overlay into a focused protected rectangle without requiring opacity outside it',()=>{
 const a=layer(12,8,{requireCoverage:false,screen:{cover:[2,2,4,2]}});
 a.bitmap.rgba.fill(0);
 for(let y=2;y<4;y++)for(let x=2;x<6;x++)a.bitmap.rgba[(y*12+x)*4+3]=255;
 const checked=auditRoomLimits(8,6,[camera(0)],[a],undefined);
 assert.equal(checked.report.mode,'named-views');
 assert.equal(checked.report.layers[0].checks[0].camera,'porch');
 assert.equal(checked.issues.length,0);
 a.opacity=.99;
 const failed=auditRoomLimits(8,6,[camera(0)],[a],undefined);
 assert.equal(failed.issues[0].alphaPixels,8);
 assert.deepEqual(failed.issues[0].firstAlpha,{source:[2,2],alpha:252});
});
test('outside camera poses and invalid bound definitions remain distinct',()=>{
 const a=layer(20,20,{requireCoverage:false});
 assert.equal(auditRoomLimits(8,8,[camera(-2)],[a],{min:[0,0],max:[8,0]}).issues[0].code,'ROOM_CAMERA_RANGE');
 assert.throws(()=>auditRoomLimits(8,8,[camera(0)],[a],{min:[4,0],max:[2,0]}),/maximum/);
 assert.throws(()=>auditRoomLimits(8,8,[camera(0)],[a],{min:[NaN,0],max:[8,0]}),/finite camera/);
 a.screen={cover:[0,0,9,8]};
 assert.throws(()=>auditRoomLimits(8,8,[camera(0)],[a],undefined),/within the frame/);
});

test('reported padding and origin repair the edge gap without moving existing artwork',()=>{
 const a=layer(14,8,{origin:[2,-1],factor:.4});
 const limits={min:[-7,-5],max:[19,11]},cameras=[camera(0,0)];
 const row=auditRoomLimits(10,6,cameras,[a],limits).report.layers[0].checks[0];
 const pad=row.paddingRepair;
 const fixed=layer(...pad.size,{origin:pad.origin,factor:a.factor});
 assert.equal(auditRoomLimits(10,6,cameras,[fixed],limits).issues.length,0);
 const at=[5,4];
 const before=at.map((x,i)=>Math.round(x*a.factor)-a.origin[i]);
 const after=at.map((x,i)=>Math.round(x*fixed.factor)-fixed.origin[i]);
 assert.deepEqual(after,before.map((x,i)=>x+[row.edgePx.left,row.edgePx.top][i]));
});

test('travel report identifies separated alpha defects and their patch extent',()=>{
 const a=layer(96,12);
 for(const [x,y] of [[4,1],[5,1],[80,1],[40,9]])a.bitmap.rgba[(96*y+x)*4+3]=0;
 const result=auditRoomLimits(16,12,[camera(0)],[a],{min:[0,0],max:[80,0]});
 const row=result.issues[0];
 assert.deepEqual(row.alphaBounds,[4,1,77,9]);assert.equal(row.alphaPixels,4);
 assert.deepEqual(row.alphaRuns,[[4,1,2],[80,1,1],[40,9,1]]);
 assert.equal(row.alphaRunCount,3);
});
