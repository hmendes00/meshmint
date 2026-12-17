import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSpriteTimeline} from '../sprites/timeline.mjs';
const frame=time=>({time,rect:[0,0,80,64]});
const e=(name,time)=>({name,time,frame:0});
const clip=(id,duration,loop,events)=>({image:id+'.png',sheetSize:[80,64],duration,loop,events,
 frames:[frame(0),frame(.25),...(!loop?[frame(duration)]:[])]});
const manifest={format:'meshmint.sprite.v1',frameSize:[80,64],pivot:[41,55],clips:{
 idle:clip('idle',1,true,[e('seam',0),e('breath',.25),e('settle',.75)]),
 signal:clip('signal',1.36,false,[e('windup',0),e('bell',.47),e('finish',1.36)]),
 }};
const names=cue=>cue.cues.map(c=>[c.clip,c.name,c.at]);
test('timestamps fire independently of displayed sprite index, including a skipped cue and repeated time',()=>{
 const time=createSpriteTimeline(manifest,'idle',{at:12});
 assert.deepEqual(names(time.play('signal',12)),[['signal','windup',12]]);
 assert.deepEqual(names(time.advance(12.469999)),[]);
 const shot=time.advance(12.65);
 assert.deepEqual(names(shot),[['signal','bell',12.47]]);
 assert.equal(shot.cues[0].time,.47);assert.equal(shot.frame.time,.25);
 assert.deepEqual(names(time.advance(12.65)),[]);
 assert.deepEqual(names(time.advance(13.359999)),[]);
 const last=time.advance(13.36);
 assert.deepEqual(names(last),[['signal','finish',13.36]]);assert.deepEqual(last.completed,{clip:'signal',at:13.36});
 assert.equal(last.finished,true);assert.equal(last.frame.time,1.36);
 const after=time.advance(100);
 assert.equal(after.completed,null);assert.equal(after.elapsed,1.36);assert.deepEqual(after.cues,[]);
});
test('same absolute clock advances over multiple loops and fires seam once per cycle',()=>{
 const time=createSpriteTimeline(manifest,'idle');
 const namesOf=x=>x.cues.map(c=>[c.name,c.at]);
 assert.deepEqual(namesOf(time.advance(0)),[['seam',0]]);
 assert.deepEqual(namesOf(time.advance(.75)),[['breath',.25],['settle',.75]]);
 const result=time.advance(2.25);
 assert.deepEqual(namesOf(result),[['seam',1],['breath',1.25],['settle',1.75],['seam',2],['breath',2.25]]);
 assert.equal(result.elapsed,.25);assert.equal(result.frame.time,.25);
 assert.deepEqual(time.advance(2.25).cues,[]);
});
test('one-shot completion hands off once and carries excess elapsed time to the loop',()=>{
 const time=createSpriteTimeline(manifest,'idle');
 time.play('signal',3,{then:'idle'});
 const result=time.advance(4.70);
 assert.deepEqual(names(result),[['signal','bell',3.47],['signal','finish',4.36],['idle','seam',4.36],['idle','breath',4.61]]);
 assert.deepEqual(result.completed,{clip:'signal',at:4.36});
 assert.equal(result.elapsed,.34);assert.equal(result.clip,'idle');assert.equal(result.finished,false);
 assert.equal(time.advance(4.70).completed,null);
 assert.deepEqual(time.advance(4.70).cues,[]);
});
test('cap retains chronological newest cues, even for a very large number of missed cycles',()=>{
 const time=createSpriteTimeline(manifest,'idle',{maxCues:3});
 const jump=time.advance(1_000_000.25);
 assert.equal(jump.dropped,2_999_999);
 assert.deepEqual(names(jump),[['idle','settle',999999.75],['idle','seam',1_000_000],['idle','breath',1_000_000.25]]);
 assert.equal(jump.elapsed,.25);assert.deepEqual(time.advance(1_000_000.25).cues,[]);
});
test('completion is kept even when the global cue cap crosses a handoff',()=>{
 const time=createSpriteTimeline(manifest,'idle',{maxCues:1});
 time.play('signal',0,{then:'idle'});
 const result=time.advance(2.62);
 assert.deepEqual(result.completed,{clip:'signal',at:1.36});
 assert.equal(result.dropped,6);assert.deepEqual(names(result),[['idle','breath',2.61]]);
});
test('explicit play restarts from zero, cancels old cues and rejects time rewind without changing state',()=>{
 const time=createSpriteTimeline(manifest,'signal');
 assert.deepEqual(names(time.advance(.1)),[['signal','windup',0]]);
 assert.deepEqual(names(time.play('idle',.8)),[['idle','seam',.8]]);
 assert.throws(()=>time.advance(.75),/backward/);
 assert.throws(()=>time.play('missing',1),/unknown clip/);
 assert.throws(()=>time.play('idle',1,{then:'idle'}),/handoff/);
 assert.throws(()=>time.play('signal',1,{then:'signal'}),/handoff/);
 assert.deepEqual(names(time.advance(1.05)),[['idle','breath',1.05]]);
 assert.deepEqual(names(time.play('signal',1.05)),[['signal','windup',1.05]]);
 assert.deepEqual(names(time.advance(1.52)),[['signal','bell',1.52]]);
});
test('invalid cue tables and clocks are rejected before playback',()=>{
 const withEvents=events=>({...manifest,clips:{...manifest.clips,idle:{...manifest.clips.idle,events}}});
 for(const [events,reason] of [
  [[e('seam',1)],/loop seam/],[[e('dup',.2),e('dup',.2)],/duplicate/],
  [[e('a',Infinity)],/finite/],[[e('contains spaces',.2)],/invalid cue/],[{not:'list'},/64 cues/],
 ])assert.throws(()=>createSpriteTimeline(withEvents(events),'idle'),reason);
 const time=createSpriteTimeline(manifest,'idle');
 for(const value of [undefined,NaN,Infinity,-1,1e10,'0'])assert.throws(()=>time.advance(value),/clock time/);
 assert.throws(()=>createSpriteTimeline(manifest,'idle',{maxCues:257}),/maxCues/);
});
test('loop cursor matches straightforward occurrence enumeration across interval boundaries',()=>{
 const m=structuredClone(manifest);
 m.clips.idle.duration=.73;
 m.clips.idle.events=[e('one',0),e('two',.19),e('another-two',.19),e('three',.72)];
 const reference=[];
 for(let i=0;i<45;i++)for(const c of m.clips.idle.events)reference.push([c.name,+(i*.73+c.time).toFixed(8)]);
 const t=createSpriteTimeline(m,'idle',{maxCues:4});
 for(const [i,at] of [0,.19,.51,.73,.73,.92,1.46,6.57,7,8.04,11.7,28].entries()){
  const seq=[0,.19,.51,.73,.73,.92,1.46,6.57,7,8.04,11.7,28];
  const expected=reference.filter(([,j])=>j>(seq[i-1]??-1)&&j<=at);
  const step=t.advance(at);
  assert.deepEqual(step.cues.map(c=>[c.name,c.at]),expected.slice(-4));
  assert.equal(step.dropped,Math.max(0,expected.length-4));
 }
});
