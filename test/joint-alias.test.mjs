import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build,RecipeError} from '../dist/index.js';
const r={name:'Portable joints',palette:{body:'#554423'},parts:[
 {id:'body-mesh',shape:'box',size:[1,1,1],material:'body',skin:{rig:'rig',joint:'arm'}},
 {id:'foot_l',socket:'test'},
],rigs:{rig:{joints:[{id:'root'},{id:'arm',parent:'root',at:[0,.3,0]}]}},clips:[
 {name:'action',duration:1,tracks:[{node:'rig/arm',turn:[[0,0,0,0],[1,0,0,40]]}]},
]};
const parse=b=>{const d=new DataView(b.buffer,b.byteOffset),n=d.getUint32(12,true);
 return {d:JSON.parse(new TextDecoder().decode(b.slice(20,20+n))),bin:b.slice(20+n)};};
test('joint exportName only changes glTF node name; authoring clip targets, bind and storage are unchanged',()=>{
 const a=build(r),copy=structuredClone(r);copy.rigs.rig.joints[1].exportName='hand_r';
 const b=build(copy),pa=parse(a.glb),pb=parse(b.glb),joint=pa.d.nodes.findIndex(n=>n.name==='rig/arm');
 assert.equal(pb.d.nodes[joint].name,'hand_r');
 pb.d.nodes[joint].name='rig/arm';assert.deepEqual(pb.d,pa.d);assert.deepEqual(pb.bin,pa.bin);
 assert.deepEqual(b.report.animations[0].targets,['rig/arm']);
 assert.deepEqual(b.report.rigs,a.report.rigs);
});
test('joint exportName rejects collisions and aliases are not accepted as source clip IDs',()=>{
 const p=structuredClone(r);p.rigs.rig.joints[1].exportName='foot_l';
 assert.throws(()=>build(p),e=>e instanceof RecipeError&&e.diagnostics[0].path.endsWith('exportName'));
 p.rigs.rig.joints[1].exportName='hand_r';p.clips[0].tracks[0].node='hand_r';
 assert.throws(()=>build(p),e=>e instanceof RecipeError);
});
