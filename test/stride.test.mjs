import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStride,reviewStrideContact} from '../dist/index.js';
const opts={duration:.8,reach:.29,stance:.14,scale:.43,ankleY:.068,swingLift:.26};
test('distance-coupled stance cancels model travel and both feet leave the floor between steps',()=>{
 const s=createStride(opts),t=.008,f=s.sample(t,'left');
 const d=.09,n=s.advance(t,d),q=s.sample(n,'left');
 assert.ok(f.contact&&q.contact);
 assert.ok(Math.abs(f.x*opts.scale-d-q.x*opts.scale)<1e-9);
 assert.equal(s.contacts(.19).length,0);assert.ok(s.sample(.19,'left').y>opts.ankleY);
 assert.equal(s.advance(.6,s.distancePerCycle).toFixed(6),'0.600000');
 assert.deepEqual(s.sample(0,'left'),s.sample(.8,'left'));
});
test('contact audit reports true drift, ignores in-air samples and refuses missing contacts',()=>{
 const v=(time,x,y)=>({time,groundY:1,left:x===undefined?undefined:{x,y}});
 const rows=[v(0,2,1),v(.1,2.002,1.001),v(.2,2.001,1),v(.3),v(.4,1,1),v(.5,1.1,1.05),v(.6,1.12,1)];
 const r=reviewStrideContact(rows,{vertical:.02,drift:.01});
 assert.equal(r.count,2);assert.equal(r.contacts[0].ok,true);assert.equal(r.contacts[1].ok,false);
 assert.ok(Math.abs(r.maxHorizontal-.12)<1e-8);
 const no=reviewStrideContact(rows.map(({time,groundY})=>({time,groundY})),{vertical:.02,drift:.01});assert.equal(no.ok,false);
});
