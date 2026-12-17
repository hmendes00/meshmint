import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AnimationMixer, LoopOnce, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import {build} from '../dist/index.js';
import {compile} from '../dist/compile.js';
import {posed} from '../dist/animation.js';

const block=(at=[2,0,0])=>({id:'cuff',at,shape:'box',size:[.2,.2,.2],material:'ink'});
const recipe=(parts,clips=[])=>({name:'Pivot probe',palette:{ink:'#442233'},parts,clips});
const near=(actual,expected)=>assert.ok(actual.every((n,i)=>Math.abs(n-expected[i])<1e-6),[actual,expected]);
const world=(compiled,id)=>compiled.instances.find(n=>n.id===id).world([0,0,0]);

test('animated group pivot preserves authored child position and its public GLB animation target',async()=>{
 const clip={name:'swing',duration:1,tracks:[{node:'hand',turn:[[0,0,0,0],[1,0,0,90]],stretch:[[0,1,1,1],[1,2,1,1]],move:[[0,0,0,0],[1,0,1,0]]}]};
 const r=recipe([{id:'hand',at:[3,0,0],pivot:[1,0,0],parts:[block()]}],[clip]);
 const s=compile(r);
 near(world(s,'cuff'),[5,0,0]);
 near(world(posed(s,s.clips[0],1),'cuff'),[4,3,0]);
 const a=build(r,{strict:true});
 const v=await validator.validateBytes(a.glb);
 assert.equal(v.issues.numErrors+v.issues.numWarnings,0,JSON.stringify(v.issues));
 const {scene,animations}=await new GLTFLoader().parseAsync(a.glb.buffer,'');
 const mixer=new AnimationMixer(scene);
 const action=mixer.clipAction(animations[0]).setLoop(LoopOnce,1);
 action.clampWhenFinished=true;
 action.play();
 mixer.setTime(1);
 near(scene.getObjectByName('cuff').getWorldPosition(new Vector3()).toArray(),[4,3,0]);
 near(scene.getObjectByName('hand').getWorldPosition(new Vector3()).toArray(),[4,1,0]);
});

test('group pivots reflect with mirror branches without changing sibling offsets',()=>{
 const r=recipe([{id:'outer',pivot:[2,0,0],mirror:{axis:'x'},parts:[{id:'arm',rotate:[0,0,90],pivot:[1,0,0],parts:[block()]}]}]);
 const s=compile(r);
 near(world(s,'cuff'),[1,1,0]);
 near(world(s,'cuff~outer-x'),[-1,1,0]);
 assert.throws(()=>build(recipe([{id:'broken',pivot:[1,2],parts:[block()]}])),e=>e.diagnostics?.[0]?.path==='$.parts.0.pivot');
 const plain=recipe([{id:'plain',parts:[block()]}]);
 const zero=recipe([{id:'plain',pivot:[0,0,0],parts:[block()]}]);
 assert.deepEqual(build(plain).glb,build(zero).glb);
});
