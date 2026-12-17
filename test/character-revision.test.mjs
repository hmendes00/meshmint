import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviseCharacter} from '../dist/character-revision.js';
import {compile} from '../dist/compile.js';
import {buildAsync} from '../dist/index.js';
import {checkRevision} from '../dist/revision-contract.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {AnimationMixer, Vector3} from 'three';
import validator from 'gltf-validator';

const scout={
 name:'Fen scout',palette:{body:'#846851',hood:'#44413d',ink:'#222222'},
 rigs:{scout:{joints:[{id:'pelvis'},{id:'hand',parent:'pelvis',at:[.35,.6,0],sockets:[{id:'grip',socket:'item',at:[0,.1,0]}]}]}},
 parts:[
  {id:'body',shape:'mesh',vertices:[[-.2,0,0],[.2,0,0],[0,.8,0],[0,.2,.2]],faces:[{id:'panel',vertices:[2,1,0]},{id:'side',vertices:[3,0,1]},{id:'rear',vertices:[3,1,2]},{id:'left',vertices:[3,2,0]}],material:'body',skin:{rig:'scout',weights:[[['pelvis',1]],[['pelvis',1]],[['pelvis',.7],['hand',.3]],[['pelvis',1]]]}},
  {id:'hood',shape:'sphere',radius:.2,at:[0,.8,0],material:'hood',skin:{rig:'scout',joint:'pelvis'}}
 ],
 clips:[{name:'wave',duration:.6,tracks:[{node:'scout/hand',turn:[[0,0,0,0],[.6,0,0,55]]}]}]
};
test('asymmetric indexed reshape and weighted outfit replacement preserve exported rig and markers',async()=>{
 const original=JSON.stringify(scout);
 const {recipe,report}=await reviseCharacter(scout,[
  {part:'body',vertexOffsets:{0:[-.09,0,0]}},
  {part:'hood',shape:{shape:'lathe',profile:[[0,0],[.11,.03],[.21,.15],[.06,.28],[0,.32]],sides:14},material:'ink'}
 ]);
 assert.equal(JSON.stringify(scout),original);
 assert.deepEqual(report.edits,['body','hood']);
 assert.deepEqual(report.before.sockets,report.after.sockets);
 const a=compile(scout),b=compile(recipe);
 assert.notDeepEqual(a.meshes[0].positions,b.meshes[0].positions);
 assert.deepEqual(a.meshes[0].jointWeights,b.meshes[0].jointWeights);
 assert.deepEqual(a.meshes[0].jointIndices,b.meshes[0].jointIndices);
 const x=await buildAsync(scout,{strict:true}),y=await buildAsync(recipe,{strict:true});
 assert.deepEqual(checkRevision(x.glb,y.glb).issues,[]);
 const {issues}=await validator.validateBytes(y.glb);
 assert.equal(issues.numErrors+issues.numWarnings,0,JSON.stringify(issues));
 const {grip:beforeGrip}=await sampledGrip(x.glb), {grip:afterGrip}=await sampledGrip(y.glb);
 assert.notDeepEqual(beforeGrip[0],beforeGrip[3]);
 assert.deepEqual(beforeGrip,afterGrip);

});

test('an indexed-weight mesh cannot be silently rebound to new topology',async()=>{
 await assert.rejects(reviseCharacter(scout,[{part:'body',shape:{shape:'box',size:[1,1,1]}}]),/indexed weights/);
 await assert.rejects(reviseCharacter(scout,[{part:'body',vertexOffsets:{4:[0,1,0]}}]),/Invalid vertex offset 4 for body/);
});

test('contract catches auto-ground anchor shift and changing absolute stretch keys',async()=>{
 await assert.rejects(reviseCharacter({...scout,ground:true},[{part:'body',vertexOffsets:{0:[-.09,0,0]}}]),/moved a socket/);
 const cloth={name:'Cloth',palette:{x:'#333333'},parts:[{id:'cloth',shape:'box',size:[1,1,1],material:'x'}],
 clips:[{name:'billow',duration:1,tracks:[{node:'cloth',stretch:[[0,1,1,1],[1,1,2,1]]}]}]};
 await assert.rejects(reviseCharacter(cloth,[{part:'cloth',scaleBy:[1,1.5,1]}]),/changed compiled animation keys/);
 await reviseCharacter(cloth,[{part:'cloth',shape:{shape:'box',size:[1,1.5,1]}}]);
});

test('strict edit validation names bad material, unknown part, duplicate and conflicting edits',async()=>{
 await assert.rejects(reviseCharacter(scout,[{part:'hood',material:'missing'}]),/Unknown material missing for hood/);
 await assert.rejects(reviseCharacter(scout,[{part:'grip',scaleBy:[1,1,1]}]),/not found/);
 await assert.rejects(reviseCharacter(scout,[{part:'hood',material:'ink'},{part:'hood',scaleBy:[1,1,1]}]),/Duplicate edit/);
 await assert.rejects(reviseCharacter(scout,[{part:'hood',shape:{shape:'sphere',radius:.25},vertexOffsets:{}}]),/either shape or vertexOffsets/);
});

async function sampledGrip(glb){
 const item=await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'');
 const mixer=new AnimationMixer(item.scene);
 mixer.clipAction(item.animations[0]).play();
 let node;item.scene.traverse(obj=>{if(obj.userData.meshmint?.kind==='socket'&&obj.userData.meshmint.tag==='item')node=obj;});
 assert.ok(node);
 return {grip:[0,.12,.3,.58].map(t=>{
  mixer.setTime(t);
  item.scene.updateMatrixWorld(true);
  return node.getWorldPosition(new Vector3()).toArray();
 })};
}

test('raw replacement cannot override an existing binding or other part fields',async()=>{
 await assert.rejects(reviseCharacter(scout,[{part:'hood',shape:{shape:'sphere',radius:.23,skin:{rig:'scout',joint:'hand'}}}]),/only shape fields/);
});
