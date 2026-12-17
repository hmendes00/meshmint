import {test} from 'node:test';
import assert from 'node:assert/strict';
import {landingImpact} from '../dist/index.js';
const spec={absorb:.06,recover:.24,drop:.20,forward:.08,lean:-30,follow:-40,delay:.045};
test('landing offsets enter and leave smoothly, with a delayed secondary peak',()=>{
 const o=landingImpact(spec),a=o.sample(.06),b=o.sample(.105),z=o.sample(o.duration);
 assert.deepEqual(o.sample(0),z); assert.equal(a.pelvisY,-.2);assert.equal(a.lean,-30);
 assert.ok(b.pelvisY>a.pelvisY&&b.follow<a.follow);assert.equal(b.follow,-40);
 assert.equal(o.sample(.06,.5).pelvisX,.04);assert.equal(o.sample(.06,0).pelvisY,0);
 assert.ok(Math.abs(o.sample(.29999).pelvisY)<1e-8);
});
test('reject impossible follow-through windows and invalid intensity',()=>{
 assert.throws(()=>landingImpact({...spec,delay:.24}),/delay/);assert.throws(()=>landingImpact(spec).sample(0,1.1),/intensity/);
});
