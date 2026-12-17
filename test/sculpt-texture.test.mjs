import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {validateBytes} from 'gltf-validator';
import {textureHeroSculpt,projectNormals} from '../dist/index.js';
import {builtinBakeCodec} from '../bake/command.mjs';
import {decodePng} from '../atlas/png.mjs';

const run=promisify(execFile);
const starter=JSON.parse(await readFile(new URL('../examples/starter-sculpt.json',import.meta.url),'utf8'));
const request=JSON.parse(await readFile(new URL('../examples/starter-sculpt-texture.json',import.meta.url),'utf8'));
const glbJson=b=>JSON.parse(new TextDecoder().decode(b.subarray(20,20+new DataView(b.buffer,b.byteOffset).getUint32(12,true))));
const cli=async(...args)=>{
 try{const r=await run(process.execPath,['cli.mjs',...args]);return {code:0,...r};}
 catch(e){return {code:e.code,stdout:e.stdout,stderr:e.stderr};}
};

test('starter sculpt bakes to a validated low GLB with UVs, tangents and a non-flat normal map',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'meshmint-sculpt-texture-')),out=join(dir,'out');
 try{
  const r=await cli('sculpt-texture','examples/starter-sculpt.json','examples/starter-sculpt-texture.json',out);
  assert.equal(r.code,0,r.stderr);
  const report=JSON.parse(r.stdout);
  assert.equal(report.ok,true);assert.deepEqual(report.warnings,[]);
  assert.ok(['uv-charts','texel-coverage','projection-coverage','normal-detail','topology'].every(c=>report.checked.includes(c)));
  assert.equal(report.low.level,20);assert.equal(report.high.level,72);
  assert.ok(report.high.triangles>4*report.low.triangles,JSON.stringify([report.high.triangles,report.low.triangles]));
  assert.deepEqual(report.low.topology,{components:1,boundaryEdges:0,nonManifoldEdges:0,degenerateTriangles:0});
  assert.equal(Object.values(report.low.materials).reduce((a,b)=>a+b),report.low.triangles);
  assert.ok(report.low.brushes.every(b=>b.status==='visible'));
  assert.ok(report.uv.charts>0&&report.uv.occupiedUV>.2&&report.uv.occupiedUV<=1);
  assert.equal(report.projection.missPercent,0);assert.equal(report.projection.metProjectionBudget,true);
  assert.equal(report.projection.maxDistanceSource,'low-grid-spacing');
  assert.equal(report.normalMap.unbakedTriangles,0);
  const saved=JSON.parse(await readFile(join(out,'report.json'),'utf8'));
  const {output:_,...printed}=report;assert.deepEqual(saved,printed);
  for(const f of ['hit-mask.png','preview.png'])assert.ok((await stat(join(out,f))).size>1000);

  const glb=new Uint8Array(await readFile(join(out,'model.glb')));
  const v=await validateBytes(glb,{uri:'model.glb'});
  assert.equal(v.issues.numErrors,0,JSON.stringify(v.issues.messages));
  assert.equal(v.issues.numWarnings,0,JSON.stringify(v.issues.messages));
  const json=glbJson(glb);
  assert.equal(json.meshes.length,1);
  // One primitive per palette slot (stone and the ochre brow finish), each with the shared normal map.
  assert.equal(json.meshes[0].primitives.length,2);
  for(const p of json.meshes[0].primitives){
   assert.ok(['POSITION','NORMAL','TEXCOORD_0','TANGENT'].every(k=>k in p.attributes),JSON.stringify(p.attributes));
   assert.equal(json.materials[p.material].normalTexture.index,0);
  }
  assert.deepEqual(json.materials.map(m=>m.name).sort(),['ochre','stone']);
  assert.equal(json.images.length,1);

  const map=decodePng(await readFile(join(out,'normal.png')));
  assert.equal(map.width,1024);
  let tilted=0;
  for(let i=0;i<map.rgba.length;i+=4)
   if(Math.abs(map.rgba[i]-128)>2||Math.abs(map.rgba[i+1]-128)>2||Math.abs(map.rgba[i+2]-255)>2)tilted++;
  const share=tilted/(map.width*map.height);
  assert.ok(share>.02,'only '+(100*share).toFixed(2)+'% of texels carry detail');
  assert.ok(report.normalMap.tiltedPercent>2&&report.normalMap.maxTiltDegrees>10);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('a high level equal to an undecimated low level is an error, not a flat map',async()=>{
 await assert.rejects(textureHeroSculpt(starter,{high:{level:34}},builtinBakeCodec),
  e=>e.diagnostics?.[0]?.code==='SCULPT_TEXTURE'&&e.diagnostics[0].path==='$texture.high.level'&&/identical/.test(e.message));
 await assert.rejects(textureHeroSculpt(starter,{low:{level:24},high:{level:20}},builtinBakeCodec),/coarser than the low level 24/);
 const dir=await mkdtemp(join(tmpdir(),'meshmint-sculpt-texture-'));
 try{
  await writeFile(join(dir,'same.json'),JSON.stringify({low:{level:20},high:{level:20}}));
  const r=await cli('sculpt-texture','examples/starter-sculpt.json',join(dir,'same.json'),join(dir,'out'));
  assert.notEqual(r.code,0);assert.match(r.stderr,/SCULPT_TEXTURE/);
  await assert.rejects(stat(join(dir,'out')));
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('the same level is allowed when the low mesh is decimated from it',async()=>{
 const plan={...starter,maxTriangles:3000,decimate:{maxError:.01}};
 const {report}=await textureHeroSculpt(plan,{high:{level:34},resolution:1024},builtinBakeCodec);
 assert.equal(report.low.decimated,true);assert.equal(report.low.level,34);
 assert.ok(report.low.triangles<=3000&&report.high.triangles>report.low.triangles);
 assert.ok(report.normalMap.tiltedPercent>0);
 // The default search distance is the level-34 grid spacing plus the decimation error.
 assert.equal(report.projection.maxDistance,.06735);
 assert.equal(report.projection.missPercent,0);
});

test('a too-small maxDistance warns with PROJECTION_MISS; --strict makes it an error',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'meshmint-sculpt-texture-'));
 try{
  const tight=join(dir,'tight.json');
  await writeFile(tight,JSON.stringify({low:{level:20},high:{level:56},maxDistance:.003}));
  const loose=await cli('sculpt-texture','examples/starter-sculpt.json',tight,join(dir,'loose'));
  assert.equal(loose.code,0,loose.stderr);
  const a=JSON.parse(loose.stdout);
  assert.equal(a.ok,true);
  assert.deepEqual(a.warnings.map(w=>w.code),['PROJECTION_MISS']);
  assert.ok(a.projection.missPercent>a.projection.maxMissPercent&&a.projection.metProjectionBudget===false);
  assert.match(loose.stderr,/"code":"PROJECTION_MISS".*"severity":"warning"/);
  const strict=await cli('sculpt-texture','examples/starter-sculpt.json',tight,join(dir,'strict'),'--strict');
  assert.equal(strict.code,1);
  const b=JSON.parse(strict.stdout);
  assert.equal(b.ok,false);assert.deepEqual(b.warnings,[]);
  assert.deepEqual(b.diagnostics.map(d=>[d.code,d.severity]),[['PROJECTION_MISS','error']]);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('tint mode keeps COLOR_0; brushes only the high level resolves are reported as normal-map detail',async()=>{
 const plan={...starter,finishMode:'tint',brushes:[...starter.brushes,
  {id:'wart',shape:'ellipsoid',at:[.3,-.25,.24],radii:[.016,.016,.016],blend:.01},
  {id:'buried',shape:'ellipsoid',at:[0,0,0],radii:[.1,.1,.1]}]};
 const {glb,report}=await textureHeroSculpt(plan,{low:{level:20},high:{level:72}},builtinBakeCodec);
 assert.deepEqual(report.normalOnlyBrushes,['wart']);
 assert.equal(report.low.brushes.find(b=>b.id==='wart').status,'no-effect');
 // Only a brush the fine level cannot see either is a warning.
 assert.deepEqual(report.warnings.map(w=>[w.code,w.path]),[['SCULPT_NO_EFFECT','$.brushes.5']]);
 const json=glbJson(glb),p=json.meshes[0].primitives;
 assert.equal(p.length,1);assert.ok('COLOR_0' in p[0].attributes&&'TANGENT' in p[0].attributes);
 const v=await validateBytes(glb,{uri:'tint.glb'});
 assert.equal(v.issues.numErrors,0,JSON.stringify(v.issues.messages));
});

test('requests are validated field by field',async()=>{
 await assert.rejects(textureHeroSculpt(starter,{high:{level:72},spread:1},builtinBakeCodec),e=>e.diagnostics[0].path==='$texture.spread');
 await assert.rejects(textureHeroSculpt(starter,{low:{level:20}},builtinBakeCodec),e=>e.diagnostics[0].path==='$texture.high');
 await assert.rejects(textureHeroSculpt(starter,{high:{level:72.5}},builtinBakeCodec),e=>e.diagnostics[0].path==='$texture.high.level');
 await assert.rejects(textureHeroSculpt(starter,{high:{level:90}},builtinBakeCodec),/at most 50000/);
});

test('recipe-based projection still bakes through the shared texel pass',async()=>{
 const R=(sides,rings)=>({name:'rock',palette:{stone:'#808890'},parts:[{id:'rock',material:'stone',shape:'sphere',radius:.5,sides,rings}]});
 const r=await projectNormals(R(48,24),R(10,6),{pairs:[{target:'rock',sources:['rock']}],maxDistance:.1,resolution:256,maxMissPercent:5},builtinBakeCodec);
 assert.equal(r.report.ok,true);
 assert.deepEqual(Object.keys(r.pngs),['base','normal','orm','emissive']);
 assert.equal(r.report.projection.pairs[0].misses,0);
 assert.ok(r.report.projection.pairs[0].hits>0&&r.report.projection.metProjectionBudget);
 const v=await validateBytes(r.glb,{uri:'project.glb'});
 assert.equal(v.issues.numErrors,0,JSON.stringify(v.issues.messages));
});
