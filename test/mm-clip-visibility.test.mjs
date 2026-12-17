import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {build} from '../dist/index.js';
import {spritePlan,spriteAssetMetadata} from '../sprites/command.mjs';

const box=(id,x,y,material='ink')=>({id,at:[x,y,0],shape:'box',size:[.3,.4,.15],material});
const fixture={name:'Clip visibility fixture',palette:{ink:'#48414a',red:'#e92c32'},parts:[
 box('body',0,.5),{id:'items/held',parts:[box('knife',.75,.63,'red')]},
 ],clips:[{name:'Idle',loop:true,duration:.25,tracks:[{node:'body',move:[[0,0,0,0],[.25,0,0,0]]}]}]};
const glb=Buffer.from(build(fixture,{strict:true}).glb);
const opts={width:96,height:64,orthoHeight:2,target:[0,.65,0],fps:4,clips:[
 {clip:'Idle',id:'put-away',hide:['items/held']},{clip:'Idle',id:'held'}]};
test('clip hiding resolves original group IDs before capture and rejects typos and duplicates',()=>{
 const meta=spriteAssetMetadata(glb);
 const c=spritePlan(opts,meta).clips;
 assert.deepEqual(c[0].hiddenNodes,[1]);
 assert.equal(c[1].hiddenNodes,undefined);
 for(const [hide,path] of [[['wrong'],'0'],[['knife','knife'],'1']]){
  assert.throws(()=>spritePlan({...opts,clips:[{clip:'Idle',hide}]},meta),e=>e.diagnostics[0].path==='$sprites.clips.0.hide.'+path);
 }
 meta.nodeNames.get('knife').push(1);
 assert.throws(()=>spritePlan({...opts,clips:[{clip:'Idle',hide:['knife']}]},meta),e=>/Ambiguous node/.test(e.message));
});
test('sprite CLI hides a named group across loop samples and applies the same mask in the overflow probe',{skip:!process.env.MESHMINT_CHROME},async()=>{
 const root=await mkdtemp(join(tmpdir(),'mm-clip-visibility-'));
 try {
  const asset=join(root,'source.glb'),plan=join(root,'plan.json'),out=join(root,'sheets');
  const run=dest=>execFileSync(process.execPath,['cli.mjs','sprites',asset,plan,dest],{encoding:'utf8',timeout:120000,stdio:['pipe','pipe','pipe']});
  await writeFile(asset,glb);
  await writeFile(plan,JSON.stringify(opts));
  run(out);
  const {clips}=JSON.parse(await readFile(join(out,'sprite-sheet.json'),'utf8'));
  assert.deepEqual(clips['put-away'].hide,['items/held']);
  assert.equal(clips['put-away'].seam.changedPixels,0);
  assert.equal(clips.held.seam.changedPixels,0);
  assert.ok(clips.held.frames[0].alphaBounds[2]>clips['put-away'].frames[0].alphaBounds[2]+15);
  assert.deepEqual(await readFile(asset),glb);
  // Multiple views share a renderer: mask removal must restore original
  // visibility rather than silently hiding a part in later shots.
  const side=join(root,'same-renderer.json'),shots=join(root,'views');
  const view={direction:[0,0,1],target:opts.target,orthoHeight:opts.orthoHeight};
  await writeFile(side,JSON.stringify({width:opts.width,height:opts.height,stage:'transparent',lighting:'flat',views:[
   {id:'hidden',...view,pose:{clip:'Idle',time:0,hiddenNodes:[1]}},
   {id:'restored',...view,pose:{clip:'Idle',time:0}},
  ]}));
  execFileSync(process.execPath,['cli.mjs','capture',asset,side,shots,'--strict'],{stdio:'pipe',timeout:120000});
  const capture=JSON.parse(await readFile(join(shots,'capture-report.json'),'utf8'));
  assert.ok(capture.views[1].foreground>capture.views[0].foreground);

  // Hiding the main body and moving the item past the edge makes an empty
  // frame. The wider probe must not resurrect the hidden in-frame body.
  fixture.parts[1].parts[0].at[0]=1.9;
  await writeFile(asset,Buffer.from(build(fixture,{strict:true}).glb));
  await writeFile(plan,JSON.stringify({...opts,clips:[{clip:'Idle',hide:['body']}]}));
  assert.throws(()=>run(join(root,'overflow')),e=>{
   const err=JSON.parse(e.stderr).diagnostics[0];
   assert.equal(err.code,'EMPTY_FRAME');
   assert.equal(err.frame.probe.status,'measured');
   assert.ok(err.frame.overflowPx.right>8);
   assert.ok(err.frame.clearancePx.left>90);
   return true;
  });
 }finally{await rm(root,{recursive:true,force:true});}
});
