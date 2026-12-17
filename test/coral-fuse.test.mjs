import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {access,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fuseCoralForm,inspectStaticGeometry,snapshotRevision} from '../dist/index.js';
import validator from 'gltf-validator';

const author={name:'Reef by the creek',palette:{clay:'#ad8e79'},budget:{triangles:1100,primitives:1,materials:1,bytes:50000},
 parts:[{id:'pedestal',shape:'box',size:[.75,.2,.69],at:[0,.1,0],material:'clay'}],
 forms:[{kind:'coral-growth',at:[.12,.23,-.19],scale:[.78,1,.64],rotate:[0,28,0],options:{
  id:'creek',material:'clay',profile:'stout',segments:5,
  roots:[
   {id:'west',at:[-.19,.18,.04],aim:[-.24,1,.11],length:1.08,radius:.15,bend:-.16,
    forks:[{id:'knee',at:.45,length:.58,radius:.86,spread:57,azimuth:150}]},
   {id:'east',at:[.23,.18,-.07],aim:[.22,1,-.11],length:.89,radius:.16,
    forks:[{id:'brow',at:.57,length:.49,radius:.82,spread:43,azimuth:-22}]}
  ]}}]};
const settings={replaceParts:['pedestal'],ground:true,
 foundation:[{id:'footing',at:[0,.135,0],radii:[.47,.16,.33],blend:.03}],
 levels:[30,24,18],maxError:.025,maxTriangles:1100};

test('fused saved coral becomes one closed indexed GLB, preserves transform and meets the original cap',async()=>{
 const original=structuredClone(author),result=await fuseCoralForm(author,settings);
 assert.deepEqual(author,original);
 assert.deepEqual(result.glb,(await fuseCoralForm(author,settings)).glb);
 assert.deepEqual(result.report.topology,{components:1,boundaryEdges:0,nonManifoldEdges:0,degenerateTriangles:0});
 assert.deepEqual(result.report.fusion.sourceBranches,['creek-west','creek-west-knee','creek-east','creek-east-brow']);
 assert.deepEqual(result.report.fusion.replacedParts,['pedestal']);
 assert.ok(result.report.triangles>0&&result.report.triangles<=1100);
 const world=inspectStaticGeometry(result.glb),metrics=snapshotRevision(result.glb).metrics;
 assert.deepEqual(world.bounds,result.report.bounds);assert.equal(metrics.draws,1);
 assert.equal(world.degenerateTriangles,0);assert.equal(world.triangles,result.report.triangles);
 assert.equal(metrics.textures,0);
 assert.ok(Math.abs(world.bounds.min[1])<1e-7);
 assert.ok(Math.abs(world.bounds.min[0]+world.bounds.max[0])<1e-7);
 assert.ok(Math.abs(world.bounds.min[2]+world.bounds.max[2])<1e-7);
 const placed=inspectStaticGeometry((await fuseCoralForm(author,{...settings,ground:false})).glb);
 assert.ok(Math.abs(placed.bounds.min[1]-world.bounds.min[1])>.1);
 for(const [i,size] of placed.bounds.size.entries())assert.ok(Math.abs(size-world.bounds.size[i])<1e-7);
 const v=await validator.validateBytes(result.glb);
 assert.equal(v.issues.numErrors,0);assert.equal(v.issues.numWarnings,0);
});

test('optional coarse relief changes geometry while preserving a closed bounded output',async()=>{
 const rough={...settings,relief:{amplitude:.014,wavelength:.162,seed:9}};
 const [plain,relieved,again]=await Promise.all([fuseCoralForm(author,settings),fuseCoralForm(author,rough),fuseCoralForm(author,rough)]);
 assert.notDeepEqual(plain.glb,relieved.glb);
 assert.deepEqual(relieved.glb,again.glb);
 assert.deepEqual(relieved.report.topology,{components:1,boundaryEdges:0,nonManifoldEdges:0,degenerateTriangles:0});
 assert.ok(relieved.report.triangles<=1100);
 assert.ok(relieved.report.fusion.localBounds.min[0]<plain.report.fusion.localBounds.min[0]);
});

test('fusion requires explicit replacement, original triangle limits and unique brush IDs',async()=>{
 await assert.rejects(fuseCoralForm(author,{...settings,replaceParts:[]}),/exactly the source box IDs/);
 const {foundation,...missing}=settings;
 await assert.rejects(fuseCoralForm(author,missing),/explicit replacement foundation/);
 await assert.rejects(fuseCoralForm(author,{...settings,maxTriangles:1101}),/source form triangle budget/);
 await assert.rejects(fuseCoralForm(author,{...settings,foundation:[{...foundation[0],id:'creek-west'}]}),/IDs must be unique/);
 await assert.rejects(fuseCoralForm({...author,parts:[{id:'pedestal',shape:'cylinder'}]},settings),/top-level boxes/);
});

test('fusion cannot claim a connected mesh when roots are detached',async()=>{
 const detached=structuredClone(author);
 delete detached.parts;
 detached.forms[0].options.roots[1].at[0]+=2;
 await assert.rejects(fuseCoralForm(detached,{...settings,replaceParts:[]}),/disconnected components/);
});

test('coral-fuse CLI is reproducible and fails closed before output',async()=>{
 const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
 const tmp=await mkdtemp(join(tmpdir(),'coral-fuse-')),input=join(tmp,'plan.json'),fusion=join(tmp,'fuse.json'),out=join(tmp,'result');
 try{
  await writeFile(input,JSON.stringify(author));
  await writeFile(fusion,JSON.stringify({...settings,replaceParts:['typo']}));
  const invalid=spawnSync(process.execPath,[cli,'coral-fuse',input,fusion,out],{encoding:'utf8'});
  assert.equal(invalid.status,1);assert.match(invalid.stderr,/CORAL_FUSION/);await assert.rejects(access(out),{code:'ENOENT'});
  await writeFile(fusion,JSON.stringify(settings));
  const valid=spawnSync(process.execPath,[cli,'coral-fuse',input,fusion,out],{encoding:'utf8'});
  assert.equal(valid.status,0,valid.stderr);
  assert.equal(JSON.parse(valid.stdout).topology.components,1);
  assert.deepEqual(JSON.parse(await readFile(join(out,'plan.json'),'utf8')),author);
  assert.deepEqual(JSON.parse(await readFile(join(out,'fusion.json'),'utf8')),settings);
  assert.equal((await readFile(join(out,'iso.svg'),'utf8')).startsWith('<svg'),true);
  assert.deepEqual(new Uint8Array(await readFile(join(out,'model.glb'))),(await fuseCoralForm(author,settings)).glb);
 }finally{await rm(tmp,{recursive:true,force:true});}
});

test('coral fusion reports skipped default levels and a coarser fallback instead of hiding them',async()=>{
 const skipped=await fuseCoralForm(structuredClone(author),{...settings,levels:undefined,maxFieldEvaluations:2_000_000});
 assert.deepEqual(skipped.report.warnings.map(w=>w.code),['CORAL_LEVEL_SKIPPED']);
 assert.equal(skipped.report.level,52);
 const coarse=await fuseCoralForm(structuredClone(author),{...settings,levels:[30,18],maxError:.004});
 assert.equal(coarse.report.level,18);
 assert.deepEqual(coarse.report.warnings.map(w=>w.code),['SCULPT_LEVEL_FALLBACK']);
 assert.match(coarse.report.warnings[0].message,/not 30/);
 assert.ok(coarse.report.checked.includes('byte-budget'));
 const clean=await fuseCoralForm(structuredClone(author),settings);
 assert.deepEqual(clean.report.warnings,[]);
});
