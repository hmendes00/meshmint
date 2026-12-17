import {test} from 'node:test';
import assert from 'node:assert/strict';
import validator from 'gltf-validator';
import {build,directGaze} from '../dist/index.js';
import {compile} from '../dist/compile.js';
import {framesAt} from '../dist/ik.js';
import {qDistance} from '../dist/quaternion.js';
import {rotate} from '../dist/geometry.js';
const r={name:'Gaze fixture',palette:{cloth:'#395b73'},
 parts:[{id:'face',shape:'box',material:'cloth',size:[.4,.4,.3],at:[0,1,0],skin:{rig:'work',joint:'head'}},
  {id:'handle',parts:[{id:'left',socket:'grip',at:[.45,.92,1]},{id:'right',socket:'grip',at:[.65,.92,1]}]}],
 rigs:{work:{joints:[{id:'root',rotate:[0,-10,0]},{id:'head',parent:'root',at:[0,1,0]}]}},
 clips:[
  {name:'Idle',duration:1,loop:true,tracks:[{node:'handle',move:[[0,0,0,0],[1,0,0,0]]}]},
  {name:'Study',duration:2,loop:true,tracks:[
    {node:'handle',move:[[0,0,0,0],[1,.12,0,0],[2,0,0,0]]},
    {node:'work/head',move:[[0,0,0,0],[1,0,.08,0],[2,0,0,0]],turn:[[0,0,0,0],[1,0,3,0],[2,0,0,0]]},
  ]},
 ],
};
const plan={clip:'Study',node:'work/head',maxDegrees:24,windows:[{from:.3,to:1.6,target:['left','right']}]};
test('bounded gaze preserves point motion, other tracks and loop, and turns toward an animated midpoint',async()=>{
 const untouched=structuredClone(r),a=await directGaze(r,plan);
 assert.deepEqual(r,untouched);
 assert.deepEqual(a.recipe.clips[0],r.clips[0]);
 assert.ok(a.report.maxAppliedDeg>12&&a.report.maxAppliedDeg<=24+1e-6);
 const orig=compile(r),baked=compile(a.recipe),i=orig.nodes.findIndex(n=>n.name==='work/head');
 const before=orig.clips[1],after=baked.clips[1];
 for(const t of [0,.2,.4,1,1.3,1.8,2]){
  const aa=framesAt(orig,before,t).frames[i],bb=framesAt(baked,after,t).frames[i];
  assert.deepEqual(aa.p,bb.p);
  if(t===1)assert.ok(rotate([0,0,1],bb.q)[0]>rotate([0,0,1],aa.q)[0]+.15);
  if(t===0||t===2)assert.ok(qDistance(aa.q,bb.q)<1e-6);
 }
 const gl=await validator.validateBytes(build(a.recipe).glb);
 assert.equal(gl.issues.numErrors+gl.issues.numWarnings,0);
});
test('gaze rejects overlapping windows, zero axes, invalid camera settings, and singular coincident targets',async()=>{
 await assert.rejects(directGaze(r,{...plan,windows:[...plan.windows,...plan.windows]}),/without overlap/);
 await assert.rejects(directGaze(r,{...plan,forward:[0,0,0]}),/nonzero/);
 await assert.rejects(directGaze(r,{...plan,cameraWeight:.5}),/world-space camera/);
 await assert.rejects(directGaze(r,{...plan,windows:[{from:0,to:1.5,target:'work/head'}]}),/cannot follow/);
});
