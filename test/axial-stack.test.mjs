import {test} from 'node:test';
import assert from 'node:assert/strict';
import {axialStack,shipBuild} from '../dist/index.js';
import {quat,rotate} from '../dist/geometry.js';
import {validateBytes} from 'gltf-validator';
const stages=[
 {id:'bearing',end:.17,radius:.35,endRadius:.3,material:'brass'},
 {id:'shaft',end:.82,radius:.18,material:'iron'},
 {id:'button',end:1,radius:.26,endRadius:.21,material:'brass'},
];
const base={id:'reel',from:[1,2,3],to:[-3,-1,8],stages,sides:20};
const near=(a,b)=>assert.ok(a.every((v,i)=>Math.abs(v-b[i])<1e-10),String(a)+' vs '+String(b));
test('axial stack hits both endpoints and preserves exact intermediate joins even along a reverse or diagonal axis',()=>{
 for(const to of [[-3,-1,8],[1,-9,3],[1,2,-9],[1,2,9],[8,2,3]]){
  const s=axialStack({...base,to});
  let prev=base.from;
  for(const p of s){
   const q=quat(p.rotate),start=rotate([0,-p.height/2,0],q),end=rotate([0,p.height/2,0],q);
   near(start.map((x,i)=>x+p.at[i]),prev);prev=end.map((x,i)=>x+p.at[i]);
  }
  near(prev,to);
  assert.deepEqual(s.map(p=>p.id),['reel-bearing','reel-shaft','reel-button']);
 }
});
test('axial stack produces deterministic editable pieces in a valid palette-batched GLB',async()=>{
 const palette={brass:'#b2834c',iron:'#405963'};
 const recipe={name:'reel',palette,parts:axialStack(base)};
 const a=await shipBuild(recipe,{batch:{palette:true,maxPrimitives:1}}),b=await shipBuild(recipe,{batch:{palette:true,maxPrimitives:1}});
 assert.equal(a.report.final.primitives,1);
 assert.deepEqual(a.glb,b.glb);
 const {issues}=await validateBytes(a.glb);
 assert.equal(issues.numWarnings+issues.numErrors,0);
});
test('axial stack rejects missing endpoints, duplicate names, overlaps and incomplete coverage',()=>{
 for(const [o,p] of [
  [{from:[1,2]},'$axial.from'],[{to:base.from},'$axial.to'],
  [{stages:[stages[0],{...stages[1],id:'bearing'},stages[2]]},'$axial.stages.1.id'],
  [{stages:[stages[0],{...stages[1],end:.16},stages[2]]},'$axial.stages.1.end'],
  [{stages:stages.slice(0,2)},'$axial.stages.1.end']
 ])assert.throws(()=>axialStack({...base,...o}),e=>e.diagnostics[0].path===p);
});
