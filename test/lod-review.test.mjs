import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {encodePng} from '../atlas/png.mjs';
import {build} from '../dist/index.js';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
const make=(plug=false,drop=false)=>{
 const width=64,height=64,rgba=new Uint8Array(width*height*4);
 for(let y=4;y<60;y++)for(let x=4;x<60;x++){
  if(x>=31&&x<=32&&y>=23&&y<=24&&!plug)continue;
  if(drop&&x>=10&&x<=11&&y>=10&&y<=11)continue;
  rgba[(y*width+x)*4+3]=255;
 }
 return encodePng({width,height,rgba});
};
async function fixture(t,mode={}){
 const dir=await mkdtemp(join(tmpdir(),'lod-review-'));t.after(()=>rm(dir,{force:true,recursive:true}));
 const cap=join(dir,'cap');await mkdir(cap);
 const report={width:64,height:64,views:[{id:'front'}]};
 await writeFile(join(cap,'capture-report.json'),JSON.stringify(report));
 await writeFile(join(cap,'front-base.png'),make());
 await writeFile(join(cap,'front-revision.png'),make(mode.plug??false,mode.drop??false));
 const glb=build({name:'test prop',palette:{iron:'#474747'},parts:[
  {id:'box-a',shape:'box',size:[1,1,1],material:'iron'},
  {id:'box-b',shape:'box',size:[1,1,1],at:[1,0,0],material:'iron'}]}).glb;
 await writeFile(join(dir,'candidate.glb'),glb);
 const plan={capture:'cap',candidate:'candidate.glb',maxTriangles:24,minIoU:.99,
  views:[{id:'front',openings:[{id:'eyelet',rect:[31,23,2,2]}],landmarks:[{id:'pin',rect:[10,10,2,2]}]}]};
 return {dir,plan,run:async (name,expected=0)=>{
  await writeFile(join(dir,'plan.json'),JSON.stringify(plan));
  try{
   const out=execFileSync(process.execPath,[cli,'lod-review','plan.json',name,'--strict'],{cwd:dir,encoding:'utf8',stdio:['pipe','pipe','pipe']});
   assert.equal(expected,0,'Unexpected passing exit');
   return JSON.parse(out);
  }catch(e){
   assert.equal(e.status,expected,e.stderr??e.message);
   return JSON.parse(e.stdout||e.stderr);
  }
 }};
}
test('LOD review detects filled negative space even when global alpha nearly perfectly matches',async t=>{
 const f=await fixture(t,{plug:true}),report=await f.run('bad',1);
 assert.equal(report.pass,false);
 assert.equal(report.geometry.triangles,24);
 assert.equal(report.geometry.boundToCapture,false);
 assert.match(report.geometry.candidateSha256,/^[a-f0-9]{64}$/);
 assert.ok(report.views[0].iou>.998);
 assert.deepEqual(report.issues.map(e=>e.code),['LOD_OPENING_FILLED']);
 assert.deepEqual(report.issues[0].bounds,[31,23,2,2]);
 await stat(join(f.dir,'bad',report.issues[0].evidence));
});
test('LOD review checks landmarks and actual triangle caps independently',async t=>{
 const f=await fixture(t,{drop:true});
 f.plan.maxTriangles=23;
 const bad=await f.run('bad',1);
 assert.deepEqual(bad.issues.map(e=>e.code),['LOD_TRIANGLE_BUDGET','LOD_LANDMARK_LOST']);
 assert.equal(bad.views[0].regions[0].retainedFraction,1);
 assert.equal(bad.views[0].regions[1].retainedFraction,0);
});
test('LOD review fails closed for missing details, unwitnessed openings and missing views',async t=>{
 const f=await fixture(t),good=await f.run('good');
 assert.ok(good.pass);
 assert.equal(good.views[0].iou,1);
 f.plan.views[0].openings[0].rect=[0,0,2,2];
 const bad=await f.run('background',1);
 assert.equal(bad.issues[0].code,'LOD_REGION_BAD_BASELINE');
 f.plan.views.push({id:'missing',landmarks:[{id:'pin',rect:[10,10,2,2]}]});
 const missing=await f.run('missing',1);
 assert.equal(missing.diagnostics[0].code,'LOD_REVIEW');
 await assert.rejects(stat(join(f.dir,'missing')),{code:'ENOENT'});
 await readFile(join(f.dir,'good','lod-review.json'));
});
