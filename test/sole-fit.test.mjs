import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitSoleTrack} from '../dist/sole-fit.js';
const keys=[[0,0,0,0],[.5,1,-.03,2],[1,2,.005,0]];
const frames=Array.from({length:9},(_,i)=>({time:i/8,lowestY:-.042}));
const win={start:0,full:.25,release:.75,end:1,target:.004};
const at=(out,time)=>out.find(k=>k[0]===time);
test('floor fitting uses smoothly weighted Y-only corrections in local units',()=>{
 const out=fitSoleTrack(keys,frames,{worldYPerLocalY:2,windows:[win]});
 assert.deepEqual(at(out,0),keys[0]);assert.ok(Math.abs(at(out,1)[2]-.005)<1e-9);
 assert.ok(Math.abs(at(out,.5)[2]+.007)<1e-9);
 assert.deepEqual([1,3].map(i=>at(out,.5)[i]),[1,2]);
 assert.ok(Math.abs(at(out,.125)[2]-(-.0075+.0115))<1e-9);
 assert.equal(out.length,9);
});
test('only-up preserves higher poses and Float32 clip endpoints are accepted',()=>{
 const below={...win,onlyUp:true,target:-1};
 assert.deepEqual(at(fitSoleTrack(keys,frames,{worldYPerLocalY:1,windows:[below]}),.5),keys[1]);
 const rounded=frames.map(f=>f.time===1?{...f,time:.9999999999}:f);
 assert.doesNotThrow(()=>fitSoleTrack(keys,rounded,{worldYPerLocalY:1,windows:[win]}));
});
test('rejects overlapping windows, malformed key order, and singular scaling',()=>{
 assert.throws(()=>fitSoleTrack(keys,frames,{worldYPerLocalY:1,windows:[win,win]}),/non-overlapping/);
 assert.throws(()=>fitSoleTrack([...keys].reverse(),frames,{worldYPerLocalY:1,windows:[win]}),/ordered/);
 assert.throws(()=>fitSoleTrack(keys,frames,{worldYPerLocalY:0,windows:[win]}),/positive/);
});
