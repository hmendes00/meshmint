import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,existsSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildCharacterWardrobe,buildAsync,checkRevision} from '../dist/index.js';
const source='examples/character-warden.json', planPath='examples/character-warden-outfits.json';
const read=p=>JSON.parse(readFileSync(p,'utf8')), base=read(source),plan=read(planPath);
test('each wardrobe variant starts at the base, preserves exported motion, and counts real GLB bytes',async()=>{
 const {assets,report}=await buildCharacterWardrobe(base,plan);
 assert.equal(report.pass,true,JSON.stringify(report.issues));
 assert.equal(assets[0].recipe.parts[0].vertices[1][0],base.parts[0].vertices[1][0]);
 assert.deepEqual(assets[1].recipe.parts[0].vertices[0],base.parts[0].vertices[0]);
 assert.notDeepEqual(assets[0].recipe.parts[0].vertices,assets[1].recipe.parts[0].vertices);
 assert.equal(report.totalBytes,assets.reduce((v,a)=>v+a.glb.byteLength,0));
 assert.ok(checkRevision((await buildAsync(base)).glb,assets[0].glb,{exactMotion:true,require:{markers:1,clips:1}}).pass);
});
test('wardrobe refuses duplicate, reserved or escaping IDs',async()=>{
 for(const id of ['../escape','base','storm'])await assert.rejects(buildCharacterWardrobe(base,{...plan,variants:[plan.variants[0],{...plan.variants[1],id}]}),/unique lowercase/);
});
test('CLI does not create an output directory when aggregate or variant budgets fail',()=>{
 const dir=mkdtempSync(join(tmpdir(),'mm-wardrobe-'));
 try{
  const settings=join(dir,'budget.json'),out=join(dir,'bad');
  writeFileSync(settings,JSON.stringify({...plan,maxTotalBytes:1,budget:{bytes:1}}));
  const r=spawnSync(process.execPath,['cli.mjs','character-wardrobe',source,settings,out],{encoding:'utf8'});
  assert.equal(r.status,1,r.stderr);assert.equal(existsSync(out),false);
  const issues=JSON.parse(r.stdout).issues;
  assert.deepEqual(issues.map(i=>[i.code,i.variant]),[['OVER_BUDGET','storm'],['OVER_BUDGET','winter'],['WARDROBE_BYTES','*']]);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('single CLI revision changes mesh and owned finish without a separate palette script',()=>{
 const dir=mkdtempSync(join(tmpdir(),'mm-character-revise-'));
 try{
  const spec=join(dir,'revision.json'),out=join(dir,'revised');
  writeFileSync(spec,JSON.stringify({edits:plan.variants[0].edits,style:plan.variants[0].style}));
  const r=spawnSync(process.execPath,['cli.mjs','character-revise',source,spec,out],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  const revised=read(join(out,'recipe.json'));
  assert.notDeepEqual(revised.parts[0].vertices,base.parts[0].vertices);
  assert.notEqual(revised.parts[0].material,base.parts[0].material);
  assert.equal(revised.palette.felt,base.palette.felt);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
