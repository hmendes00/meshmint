import {test} from 'node:test';
import assert from 'node:assert/strict';
import validator from 'gltf-validator';
import {build,followGrips} from '../dist/index.js';
import {compile} from '../dist/compile.js';
import {framesAt} from '../dist/ik.js';
import {qDistance} from '../dist/quaternion.js';
const scene={name:'Two hands against a moving object',palette:{mat:'#61747b'},
 parts:[{id:'sleeve',shape:'box',material:'mat',size:[.6,.6,.5],skin:{rig:'r',axis:'y',blend:[[-1,'shoulder_l'],[1,'elbow_l']]}},
 {id:'crate',at:[0,1.2,.46],parts:[{id:'socket-l',socket:'grip',at:[-.28,0,0]},{id:'socket-r',socket:'grip',at:[.28,0,0]}]}],
 rigs:{r:{joints:[{id:'root'},
  {id:'shoulder_l',parent:'root',at:[-.29,1.36,-.03]},{id:'elbow_l',parent:'shoulder_l',at:[-.14,-.22,.20]},{id:'hand_l',parent:'elbow_l',at:[.15,.06,.31]},
  {id:'shoulder_r',parent:'root',at:[.29,1.36,-.03]},{id:'elbow_r',parent:'shoulder_r',at:[.14,-.22,.20]},{id:'hand_r',parent:'elbow_r',at:[-.15,.06,.31]},
 ]}},clips:[
  {name:'Idle',duration:2,loop:true,tracks:[{node:'crate',turn:[[0,0,0,0],[2,0,0,0]]}]},
  {name:'Carry',duration:2,loop:true,tracks:[
   {node:'crate',move:[[0,0,0,0],[.61,0,-.10,.16],[1.25,.07,-.22,.09],[2,0,0,0]],turn:[[0,0,0,0],[1.03,-9,14,2],[2,0,0,0]]},
   {node:'r/root',move:[[0,0,0,0],[.6,0,-.08,.07],[1.25,.04,-.16,.05],[2,0,0,0]]},
  ]},
 ]};
const arms=['l','r'].map((s,i)=>({root:'r/shoulder_'+s,mid:'r/elbow_'+s,tip:'r/hand_'+s,target:'socket-'+s,
 pole:[i?.89:-.89,.91,.12],orient:'target'}));
const opts={clip:'Carry',chains:arms,sampleRate:72,maxMeters:.003,maxDegrees:1};
test('moving targets keep both hands within sub-frame tolerance and use socket orientations',async()=>{
 const copy=structuredClone(scene),a=await followGrips(scene,opts);
 assert.deepEqual(scene,copy);assert.deepEqual(a.recipe.clips[0],scene.clips[0]);
 assert.equal(a.recipe.clips.length,2);
 for(const c of a.report.chains){assert.ok(c.lockedSamples>400);assert.ok(c.peakMeters<.003);assert.ok(c.peakDegrees<1);}
 const compiled=compile(a.recipe),clip=compiled.clips[1],f=framesAt(compiled,clip,.77).frames;
 const i=compiled.nodes.findIndex(n=>n.name==='r/hand_l'),g=compiled.nodes.findIndex(n=>n.name==='socket-l');
 assert.ok(qDistance(f[i].q,f[g].q)<.02);
 const v=await validator.validateBytes(build(a.recipe).glb);assert.equal(v.issues.numErrors+v.issues.numWarnings,0,JSON.stringify(v.issues));
});
test('an interior window releases back to base motion and closed contact is separately audited',async()=>{
 const chains=arms.map(x=>({...x,orient:'free',window:{from:.15,to:1.37,fadeIn:.18,fadeOut:.2}}));
 const a=await followGrips(scene,{...opts,name:'LimitedGrip',chains});
 const s=compile(a.recipe),i=s.nodes.findIndex(n=>n.name==='r/hand_l'),j=s.nodes.findIndex(n=>n.name==='r/elbow_l');
 const orig=s.clips.find(c=>c.name==='Carry'),baked=s.clips.find(c=>c.name==='LimitedGrip');
 for(const t of [0,1.58,2]){
  const f=framesAt(s,orig,t).frames,g=framesAt(s,baked,t).frames;
  assert.ok(qDistance(f[j].q,g[j].q)<1e-5);assert.ok(Math.hypot(...f[i].p.map((x,k)=>x-g[i].p[k]))<1e-5);
 }
 assert.ok(a.report.chains[0].lockedSamples>100);
});
test('moving IK flags out-of-reach moments, self-targets, and zero-fade release',async()=>{
 const x=structuredClone(scene);x.clips[1].tracks[0].move[1]=[.61,0,0,3];
 await assert.rejects(followGrips(x,opts),e=>/At .*s:.*outside/.test(e.message));
 await assert.rejects(followGrips(scene,{...opts,chains:[{...arms[0],target:'r/hand_l'}]}),/cannot depend/);
 await assert.rejects(followGrips(scene,{...opts,chains:[{...arms[0],window:{from:.5,to:1,fadeIn:0}}]}),/nonzero fade/);
});
