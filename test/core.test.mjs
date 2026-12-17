import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import validator from 'gltf-validator';
import {build,RecipeError} from '../dist/index.js';
import {recipes} from '../examples/recipes.mjs';
const shape={shape:'box',size:[2,4,6],material:'paint',id:'box'};
const R=(parts=[shape])=>({name:'Fixture',palette:{paint:'#4488aa'},parts});
function gltf(glb){const d=new DataView(glb.buffer,glb.byteOffset);assert.equal(d.getUint32(0,true),0x46546c67);assert.equal(d.getUint32(8,true),glb.length);return JSON.parse(new TextDecoder().decode(glb.slice(20,20+d.getUint32(12,true))))}
const close=(a,b)=>a.every((n,i)=>Math.abs(n-b[i])<1e-7);
test('nested rotation and grounding preserve the pivot hierarchy',()=>{
 const a=build({...R([{id:'hinge',at:[4,1,8],rotate:[0,90,0],parts:[{...shape,at:[0,1,0]}]}]),ground:true});
 assert.ok(close(a.report.bounds.min,[-3,0,-1]));
 assert.ok(close(a.report.bounds.size,[6,4,2]));
 assert.deepEqual(gltf(a.glb).nodes[0].children,[1]);
});
test('repetition reuses a GLB mesh; budget counts expanded triangles',()=>{
 const a=build(R([shape,{...shape,id:'another',at:[3,0,0]}]));const g=gltf(a.glb);
 assert.equal(g.meshes.length,1);assert.equal(a.report.meshInstances,2);assert.equal(a.report.triangles,24);
 assert.equal(a.report.uniqueTriangles,12);assert.equal(a.report.vertices,24);
 assert.equal(g.nodes[0].mesh,g.nodes[1].mesh);
});
test('structure & malformed recipes produce fixable paths',()=>{
 for(const [recipe,path] of [
  [R([{...shape,mat:'paint'}]),'$.parts.0.mat'],
  [R([{...shape,material:'bogus'}]),'$.parts.0.material'],
  [R([{...shape,size:[2,0,2]}]),'$.parts.0.size.1'],
  [R([shape,shape]),'$.parts.1.id'],
  [R([{id:'bad',material:'paint',shape:'extrude',outline:[[0,0],[1,1],[0,1],[1,0]],depth:.1}]),'$.parts.0.outline']
 ])assert.throws(()=>build(recipe),e=>e instanceof RecipeError&&e.diagnostics[0].path===path);
});
test('budget diagnostics warn by default; strict builds reject overages',()=>{
 const x={...R(),budget:{triangles:11,bytes:100,maxSize:[1,4,6]}};
 assert.deepEqual(build(x).report.diagnostics.map(d=>d.code),['BUDGET_TRIANGLES','BUDGET_BYTES','BUDGET_SIZE']);
 assert.throws(()=>build(x,{strict:true}),RecipeError)
});
test('GLB, reports and previews are deterministic',()=>{
 const a=build(recipes.lantern),b=build(recipes.lantern);
 assert.deepEqual(a.glb,b.glb);assert.deepEqual(a.report,b.report);
 assert.equal(a.preview('iso'),b.preview('iso'));
 assert.notEqual(a.preview('iso'),a.preview('front'));
 assert.notEqual(a.preview('side'),a.preview('top'));
});
test('Khronos validator passes shipped examples and all primitive types',async()=>{
 const parts=[
  shape,{id:'cone',shape:'cylinder',material:'paint',radius:.5,topRadius:0,height:.6,sides:7},
  {id:'sphere',shape:'sphere',material:'paint',radius:.55,sides:9,rings:5},
  {id:'profile',shape:'lathe',material:'paint',profile:[[0,0],[1,0],[1,1],[0,1]],sides:8},
  {id:'l',shape:'extrude',material:'paint',outline:[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2]],depth:.25}
 ];
 for(const [n,recipe] of [...Object.entries(recipes),['primitives',R(parts)]]){
  const v=await validator.validateBytes(build(recipe).glb,{uri:n+'.glb'});
  assert.equal(v.issues.numErrors,0,JSON.stringify(v.issues));
  assert.equal(v.issues.numWarnings,0,JSON.stringify(v.issues));
 }
});
test('CLI builds machine-readable outputs; strict failure does not write artifacts',async()=>{
 const p=await mkdtemp(join(tmpdir(),'meshmint-test-')),run=promisify(execFile);
 try{
  const file=join(p,'test.json'),out=join(p,'out');
  await writeFile(file,JSON.stringify(recipes.portal));
  const result=await run(process.execPath,['cli.mjs',file,out,'--strict']);
  assert.equal(JSON.parse(result.stdout).ok,true);
  assert.ok((await readFile(join(out,'model.glb'))).length>100);
  assert.equal(JSON.parse(await readFile(join(out,'report.json'),'utf8')).triangles,260);
  await writeFile(file,JSON.stringify({...recipes.portal,budget:{triangles:10}}));
  const failOut=join(p,'failed');
  await assert.rejects(run(process.execPath,['cli.mjs',file,failOut,'--strict']),e=>JSON.parse(e.stderr).diagnostics[0].code==='BUDGET_TRIANGLES');
  await assert.rejects(readFile(join(failOut,'model.glb')),e=>e.code==='ENOENT');
 }finally{await rm(p,{recursive:true,force:true})}
});
