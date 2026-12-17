import test from 'node:test';
import assert from 'node:assert/strict';
import {solvePlanarReach,rotatePlanar,nearestPlanarAngle} from '../dist/planar-reach.js';
const add=(a,b)=>a.map((x,i)=>x+b[i]);
const diff=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
test('fixed chain reaches arbitrary rest axes and either elbow side',()=>{
 const s=[.2,-.1],a=[.03,-.17],b=[.022,-.135],t=[.409,-.21];
 for(const side of [-1,1]){
  const q=solvePlanarReach(s,a,b,t,{side});
  const elbow=add(s,rotatePlanar(a,q.rootAngle)),hand=add(elbow,rotatePlanar(b,q.rootAngle+q.midAngle));
  assert.ok(diff(elbow,q.mid)<1e-12&&diff(hand,t)<1e-12);
  assert.ok(side*((t[0]-s[0])*(elbow[1]-s[1])-(t[1]-s[1])*(elbow[0]-s[0]))>0);
 }
});
test('explicit projection preserves joint margin and reports impossible target deviation',()=>{
 assert.throws(()=>solvePlanarReach([0,0],[0,-1],[0,-1],[3,0],{side:-1}),/outside/);
 const r=solvePlanarReach([0,0],[0,-1],[0,-1],[3,0],{side:1,outside:'project',margin:.1});
 assert.deepEqual(r.tip,[1.9,0]);
 assert.ok(Math.abs(r.projectedBy-1.1)<1e-12);
 assert.ok(r.mid[1]>.2);
});
test('angle unwrap crosses ±pi continuously, not a full spin',()=>{
 assert.ok(Math.abs(nearestPlanarAngle(-3.1,3.1)-3.1)<.1);
});
