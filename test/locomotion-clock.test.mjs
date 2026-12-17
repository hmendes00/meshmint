import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jumpPoseClock,soleCurve} from '../dist/index.js';
test('apex and contact stay continuous with unequal ascent and descent durations',()=>{
 const at=jumpPoseClock({takeoff:.2,apex:.53,contact:.9,settle:1.2});
 assert.equal(at('rise',1),at('fall',0));assert.equal(at('fall',1),at('land',0));
 assert.equal(at('fall',.5),.7150000000000001);
 assert.equal(at('land',2),1.2);assert.equal(at('rise',-.4),.2);
 assert.throws(()=>at('walk',.1),/rise/);
 assert.throws(()=>jumpPoseClock({takeoff:0,apex:.9,contact:.8,settle:1.2}),/ordered/);
});
test('sole correction clamps, interpolates and protects prepared data from mutation',()=>{
 const samples=[{time:0,lowestY:-.01},{time:.5,lowestY:.68},{time:1,lowestY:0}];
 const sole=soleCurve(samples);
 assert.equal(sole(2),0);assert.ok(Math.abs(sole(.75)-.34)<1e-12);assert.equal(sole(-1),-.01);
 samples[1].lowestY=9;assert.equal(sole(.5),.68);
 assert.throws(()=>soleCurve([samples[1],samples[0]]),/sorted/);
});
