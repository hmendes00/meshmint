import assert from 'node:assert/strict';
import {test} from 'node:test';
import {reviewScreenSeparation} from '../dist/screen-separation.js';
const square=(x,y=0,z=0)=>[[x,y,z],[x+1,y,z],[x+1,y+1,z],[x,y+1,z],[x+.5,y+.5,z]];
const frame=(time,x,y=0,z=0)=>({time,points:{a:square(0),b:square(x,y,z)}});
const camera={direction:[0,0,1],heightPx:240,orthoHeight:12};
const pair={id:'feet',a:'a',b:'b',minGapPx:3};
const review=(fs,p=pair,c=camera)=>reviewScreenSeparation(fs,c,[p]);

test('actual projected shapes use the gameplay viewport and euclidean clearance',()=>{
 const {checks:[r],ok}=review([frame(0,2.5),frame(.5,1.3,1.4)]);
 assert.equal(ok,true);
 assert.equal(r.samples,2);
 assert.ok(Math.abs(r.minGap.px-10)<1e-12);
 assert.equal(r.minGap.time,.5);
 assert.equal(r.worstOverlap.fraction,0);
 assert.equal(review([frame(0,1.1)]).ok,false);
});
test('overlap normalizes by smaller hull; same screen but distant in depth still overlaps',()=>{
 const {checks:[r],ok}=review([frame(0,1.5),frame(.2,.4,0,-20),frame(.8,.3)],{...pair,window:[.1,.4],minGapPx:0,maxOverlap:.55});
 assert.equal(ok,false);
 assert.equal(r.samples,1);
 assert.ok(Math.abs(r.worstOverlap.fraction-.6)<1e-12);
 assert.equal(r.minGap.px,0);
 assert.equal(r.worstOverlap.time,.2);
});
test('touching not overlap, equal-center smaller silhouette fully overlaps',()=>{
 assert.equal(review([frame(0,1)],{...pair,minGapPx:0}).ok,true);
 const f={time:0,points:{a:square(0),b:square(.5,.5).map(([x,y,z])=>[x*.3,y*.3,z])}};
 assert.equal(review([f]).checks[0].worstOverlap.fraction,1);
});
test('missing, malformed, out-of-window, and degenerate input fail clearly',()=>{
 assert.throws(()=>review([frame(0,2),frame(0,3)]),/strictly increasing/);
 assert.throws(()=>review([frame(0,2)],{...pair,window:[.5,.6]}),/No frames/);
 assert.throws(()=>review([frame(0,2)],{...pair,b:'constructor'}),/Missing/);
 assert.throws(()=>review([frame(0,2)],pair,{...camera,direction:[0,1,0]}),/parallel/);
 assert.throws(()=>review([{time:0,points:{a:[[0,0,0],[1,0,0]],b:square(2)}}]),/degenerate/);
});
test('accepts streams so one long review need not retain earlier vertex samples',()=>{
 function* frames(){yield frame(0,2);yield frame(.1,2.1);}
 assert.equal(review(frames()).checks[0].samples,2);
 assert.throws(()=>review([]),/one frame/);
});
