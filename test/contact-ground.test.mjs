import test from 'node:test';
import assert from 'node:assert/strict';
import {solveGroundContact,xyConvexHull} from '../dist/index.js';
const hull=xyConvexHull([[-.12,-.218],[.16,-.209],[.17,-.13],[-.09,-.12],[.01,-.16],[-.12,-.218]]);
const rig={upper:[.013,-.254],marker:[.072,-.211],hull,bend:1};
test('fixed hinge reaches marker X and evaluated sole floor across planted travel',()=>{
 for(let x=-.21;x<=.2;x+=.04){
  const c=solveGroundContact([0,.36],rig,{markerX:x,floorY:0});
  assert.ok(Math.abs(c.markerError)<1e-6);assert.ok(Math.abs(c.floorError)<1e-6);
 }
});
test('unreachable target reports errors instead of stretching or false success',()=>{
 const c=solveGroundContact([0,.36],rig,{markerX:.91,floorY:0});
 assert.ok(Math.abs(c.markerError)>.4&&c.projectedBy>0);
});
test('hull retains axis extremes without retaining internal points',()=>{
 assert.equal(hull.length,4);
 assert.throws(()=>xyConvexHull([[NaN,0]]),/finite/);
});
test('pivoted shoe preserves ground orientation and outsole support while knee moves',async()=>{
 const {solveGroundAnkle}=await import('../dist/index.js');
 for(const x of [-.15,0,.15]){
  for(const ang of [0,.15,-.15]){
   const out=solveGroundAnkle([0,.3],{upper:[.013,-.254],lower:[.025,-.142],marker:[.047,-.069],hull:[[-.1,-.07],[.1,-.07],[.1,0]]},{markerX:x,floorY:0},ang);
   assert.ok(Math.abs(out.rootAngle+out.midAngle+out.ankleAngle-ang)<1e-12);
   assert.ok(Math.abs(out.markerError)<1e-8&&Math.abs(out.floorError)<1e-8);
  }
 }
});
