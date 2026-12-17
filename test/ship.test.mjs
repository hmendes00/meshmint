import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm,appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {preflightShip,shipBuild,batchMeshes} from '../dist/index.js';
const scene={name:'Ship QA',palette:{paint:{color:'#284b54',emissive:'#122023'}},parts:[
 {id:'cube',shape:'box',size:[1,1,1],material:'paint',bevel:.05},
 {id:'block',shape:'box',size:[1,1,1],at:[2,0,0],material:'paint',bevel:.05},
],budget:{primitives:1,triangles:500,bytes:100000}};
test('preflight reports independent shape, material and budget mistakes with paths without mutating',()=>{
 const r=structuredClone(scene);r.budget.glbBytes=r.budget.bytes;r.parts[0].bevel=.52;r.palette.paint.emissive=[0,1,0];
 const p={batch:{skinPalette:true}},before=structuredClone(r);
 const q=preflightShip(r,p);
 assert.equal(q.ok,false);
 assert.ok(q.diagnostics.some(v=>v.path==='$.budget.glbBytes'&&/bytes/.test(v.hint)));
 assert.ok(q.diagnostics.some(v=>v.path==='$.parts.0.bevel'&&/0.4/.test(v.hint)));
 assert.ok(q.diagnostics.some(v=>v.path==='$.palette.paint.emissive'&&/hex/.test(v.message)));
 assert.ok(q.diagnostics.some(v=>v.path==='$plan.batch.skinPalette'));
 assert.deepEqual(r,before);
});
test('export gate applies the recipe budget to optimized results rather than rejecting the draft',async()=>{
 assert.equal(preflightShip(scene,{}).ok,true);
 await assert.rejects(shipBuild(scene,{}),e=>e.stage==='export'&&e.diagnostics[0].code==='BUDGET_PRIMITIVES');
 const {glb,report}=await shipBuild(scene,{batch:{}});
 assert.equal(report.final.primitives,1);
 assert.deepEqual(glb,(await batchMeshes(scene,{})).glb);
});
test('ship CLI retries idempotently, surfaces missing files together, and never overwrites edited output',async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'meshmint-ship-test-')),cli=new URL('../cli.mjs',import.meta.url).pathname;
 try{
  const a=join(tmp,'source.json'),b=join(tmp,'ship.json'),out=join(tmp,'pack');
  const call=(...op)=>{const r=spawnSync(process.execPath,[cli,...op],{encoding:'utf8',timeout:10000});if(r.error)throw r.error;return {status:r.status,value:JSON.parse(r.stdout||r.stderr)};};
  const missing=call('ship',a,b,out);
  assert.equal(missing.status,1);assert.equal(missing.value.stage,'input');assert.equal(missing.value.diagnostics.length,2);
  await writeFile(a,JSON.stringify(scene));await writeFile(b,JSON.stringify({batch:{}}));
  const noPack=call('ship-check',a,b);
  assert.equal(noPack.status,0);
  assert.equal(call('ship',a,b,out).value.reused,false);
  const before=await readFile(join(out,'model.glb'));
  await writeFile(a,JSON.stringify(scene,null,2)+'\n');
  assert.equal(call('ship',a,b,out).value.reused,true);
  const newAsset=structuredClone(scene);newAsset.parts[0].at=[3,0,0];
  await writeFile(a,JSON.stringify(newAsset));
  const other=call('ship',a,b,out);assert.equal(other.value.stage,'pack');assert.equal(other.value.diagnostics[0].code,'OUTPUT_EXISTS');
  assert.deepEqual(await readFile(join(out,'model.glb')),before);
  await writeFile(a,JSON.stringify(scene));await appendFile(join(out,'model.glb'),'modified');
  assert.equal(call('ship',a,b,out).value.diagnostics[0].code,'OUTPUT_EXISTS');
  assert.ok((await readFile(join(out,'model.glb'))).toString('utf8').endsWith('modified'));
 }finally{await rm(tmp,{recursive:true,force:true});}
});
