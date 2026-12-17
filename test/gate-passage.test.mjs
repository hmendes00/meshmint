import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gateHeadroom,gateCanDescend,sweepGate} from '../dist/index.js';
const gate={x0:4,x1:4.8,bottom:1.5},actor={x:2,feet:1.5,height:.5,radius:.2};
test('closed gate sweeps without tunneling, open gate admits same movement',()=>{
 assert.deepEqual(sweepGate(gate,actor,20),{x:3.8,blocked:true,clearance:-.5});
 assert.equal(sweepGate(gate,{...actor,x:10},-4).x,5);
 assert.equal(sweepGate({...gate,bottom:2},actor,20).x,20);
 assert.equal(gateHeadroom({...gate,bottom:2.25},actor),.25);
});
test('descending gate waits when the actor is underneath but may resume when clear',()=>{
 assert.equal(gateCanDescend({...gate,bottom:2.3},{...actor,x:4.4},1.99),false);
 assert.equal(gateCanDescend({...gate,bottom:2.3},{...actor,x:4.4},2),true);
 assert.equal(gateCanDescend({...gate,bottom:2.3},actor,1.51),true);
 assert.throws(()=>sweepGate(gate,actor,NaN),/finite/);
});
