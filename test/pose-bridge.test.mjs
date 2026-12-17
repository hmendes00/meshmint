import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bridgePoses,buildAsync} from '../dist/index.js';
import {compile} from '../dist/compile.js';
import {sample} from '../dist/animation.js';
import {qDistance} from '../dist/quaternion.js';
import {validateBytes} from 'gltf-validator';

const source={name:'Pose Bridge Fixture',palette:{wood:'#8f7255'},parts:[
 {id:'body',shape:'box',material:'wood',size:[.6,1,.4],at:[1,1,0],rotate:[0,0,14],scale:[.8,.9,1]},
 {id:'face',shape:'box',material:'wood',size:[.36,.32,.4],at:[1,1.6,0]},
],clips:[
 {name:'Run',duration:.6,loop:true,tracks:[
  {node:'body',move:[[0,0,0,0],[.3,.4,.21,0],[.6,0,0,0]],turn:[[0,0,0,175],[.3,0,0,178],[.6,0,0,175]]},
 ]},
 {name:'Rise',duration:.4,tracks:[
  {node:'body',turn:[[0,0,0,-175],[.4,0,0,-167]],stretch:[[0,1,1,1],[.4,.9,1.2,1]]},
  {node:'face',move:[[0,0,.1,0],[.4,0,.33,0]]},
 ]},
]};
const plan={id:'RunRise',seconds:.12,from:{clip:'Run',time:.53,rate:1.2},to:{clip:'Rise',time:.06,rate:.75}};
const soft=(q,p)=>Math.hypot(...q.map((n,i)=>n-p[i]));
function channel(clip,scene,node,path,t){
 const i=scene.nodes.findIndex(n=>n.name===node),c=clip.channels.find(c=>c.node===i&&c.path===path);
 return c?sample(c,t):scene.nodes[i][path];
}
test('pose bridges preserve original clips, blend missing channels from rest, and match both sampled endpoints',async()=>{
 const original=structuredClone(source),{recipe,report}=await bridgePoses(source,[plan]),c=compile(recipe),[run,rise,bridge]=c.clips;
 assert.deepEqual(source,original);assert.deepEqual(recipe.clips.slice(0,2),source.clips);
 assert.equal(report.bridges[0].samples,9);
 assert.ok(report.bridges[0].from.end<.6); // outgoing playback crosses its original loop.
 for(const clip of [run,rise])for(const node of ['body','face'])for(const path of ['translation','rotation','scale']){
  const a=clip===run?channel(clip,c,node,path,plan.from.time):channel(clip,c,node,path,report.bridges[0].to.end);
  const b=channel(bridge,c,node,path,clip===run?0:bridge.duration);
  assert.ok((path==='rotation'?qDistance(a,b):soft(a,b))<1e-6,node+' '+path);
 }
 const mid=channel(bridge,c,'body','rotation',.06);
 assert.ok(qDistance(mid,channel(run,c,'body','rotation',.002))<.28,'short path across signed 180° seam');
 const v=await validateBytes((await buildAsync(recipe,{strict:true})).glb);
 assert.equal(v.issues.numErrors+v.issues.numWarnings,0);
 assert.deepEqual(await bridgePoses(source,[plan]),await bridgePoses(source,[plan]));
});
test('pose bridges reject mismatched clip references, duplicate IDs, malformed rates and conflicting output',async()=>{
 const cases=[
  [[{...plan,from:{...plan.from,clip:'Absent'}}],'$bridge.0.from.clip'],
  [[{...plan,to:{...plan.to,time:.5}}],'$bridge.0.to.time'],
  [[{...plan,id:'Run'}],'$bridge.0.id'],
  [[plan,plan],'$bridge.1.id'],
  [[{...plan,sampleRate:15.3}],'$bridge.0.sampleRate'],
  [[{...plan,to:{...plan.to,rate:-1}}],'$bridge.0.to.rate'],
  [[{...plan,to:{...plan.to,magic:true}}],'$bridge.0.to.magic'],
 ];
 for(const [x,p] of cases)await assert.rejects(bridgePoses(source,x),e=>e.diagnostics[0].path===p);
});

test('the final sample uses the exact authored duration even if multiplication and division round upward',async()=>{
 const result=await bridgePoses(source,[{...plan,seconds:.09}]);
 const clip=result.recipe.clips.at(-1);
 assert.equal(clip.tracks[0].move.at(-1)[0],.09);
 assert.equal((await buildAsync(result.recipe,{strict:true})).report.animations.at(-1).name,clip.name);
});
