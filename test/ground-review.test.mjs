import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewGrounding} from '../dist/index.js';
const frames=[{time:0,lowestY:1},{time:.2,lowestY:.92},{time:.53,lowestY:1.6},{time:.9,lowestY:1.014},{time:1.2,lowestY:1}];
const windows=[{id:'anticipation',from:0,to:.2,minOffset:-.025,maxOffset:.07},{id:'apex',from:.51,to:.55,minOffset:.25,maxOffset:1.4},{id:'settle',from:.9,to:1.2,minOffset:-.025,maxOffset:.07}];
test('clearance audit reports floor crossings, airborne windows, and weakest time',()=>{
 const r=reviewGrounding(frames,{floor:1,windows});
 assert.equal(r.ok,false);
 assert.equal(r.windows[0].worstAt,.2);assert.ok(Math.abs(r.windows[0].worstOffset-.055)<1e-8);
 assert.equal(r.windows[1].ok,true);assert.equal(r.windows[2].ok,true);
});
test('under-sampled windows never silently pass and bad ordering is rejected',()=>{
 const r=reviewGrounding(frames,{floor:0,windows:[{id:'subframe',from:.3,to:.4,minOffset:0,maxOffset:3}]});
 assert.equal(r.ok,false);assert.equal(r.windows[0].min,null);
 assert.throws(()=>reviewGrounding([frames[1],frames[0]],{floor:0,windows}),/sorted/);
});
