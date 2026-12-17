import {test} from 'node:test';
import assert from 'node:assert/strict';
import {access,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
import {reviseSculpt} from '../dist/sculpt-revision.js';
import {buildHeroSculptAsync} from '../dist/hero-sculpt.js';

const plan={
 name:'Scoped face edit',id:'sculpt-test',bounds:{min:[-1,-1,-1],max:[1,1,1]},
 material:'base',palette:{base:'#d1bfa9',eye:'#ac6e61'},levels:[28],maxTriangles:16000,
 brushes:[
  {id:'head',shape:'ellipsoid',at:[0,0,0],radii:[.63,.68,.58]},
  {id:'left-lid',shape:'ellipsoid',at:[-.35,.25,.47],radii:[.16,.11,.15],blend:.06,
   mask:{at:[-.35,.25,.45],radii:[.26,.22,.24]}},
  {id:'buried',shape:'ellipsoid',at:[0,0,0],radii:[.015,.015,.015]},
 ],
 finish:[{id:'paint',material:'eye',at:[0,.3,.57],radii:[.45,.22,.3]}],
};
const step={patches:[{id:'left-lid',set:{radii:[.17,.14,.18]}}],
 protect:[{id:'right-eye',min:[.07,.09,.3],max:[.6,.5,.7]},{id:'heel',min:[-.5,-.75,-.5],max:[.5,-.45,.5]}]};
const expectCode=(code,detail)=>e=>e.diagnostics?.some(d=>d.code===code&&(!detail||d.message.includes(detail)))===true;

test('scoped sculpt revision changes baked geometry and leaves complete named triangle surfaces exact',async()=>{
 const r=await reviseSculpt(plan,step);
 assert.equal(r.report.ok,true);
 assert.equal(r.report.triangles.after,r.report.bake.triangles);
 assert.deepEqual(r.report.editedBrushes,['left-lid']);
 assert.ok(r.report.geometry.added>0&&r.report.geometry.removed>0);
 assert.ok(r.report.protect.every(z=>z.trianglesBefore>0&&z.trianglesAfter===z.trianglesBefore&&z.added===0&&z.removed===0));
 assert.deepEqual(r.plan.brushes.map(b=>b.id),plan.brushes.map(b=>b.id));
 assert.deepEqual(r.plan.brushes[0],plan.brushes[0]);assert.deepEqual(r.plan.brushes[2],plan.brushes[2]);
 assert.deepEqual(r.plan.brushes[1].mask,plan.brushes[1].mask);
 assert.deepEqual(r.plan.brushes[1].radii,step.patches[0].set.radii);
 assert.notDeepEqual(plan.brushes[1].radii,r.plan.brushes[1].radii);
 assert.deepEqual((await buildHeroSculptAsync(JSON.parse(JSON.stringify(r.plan)))).glb,r.glb);
});

test('guard catches even a tiny intrusion whose triangles extend beyond the protected box',async()=>{
 await assert.rejects(reviseSculpt(plan,{...step,protect:[{
  id:'lower-left-lid',min:[-.391,.242,.572],max:[-.365,.259,.635],
 }]}),expectCode('SCULPT_REVISE_PROTECTED','lower-left-lid'));
 await assert.rejects(reviseSculpt(plan,{...step,protect:[{id:'wrong-coordinates',min:[.81,.81,.81],max:[.84,.84,.84]}]}),expectCode('SCULPT_REVISE_EMPTY','wrong-coordinates'));
});

test('buried brush edits fail even when the source values obviously changed',async()=>{
 await assert.rejects(reviseSculpt(plan,{...step,patches:[{id:'buried',set:{radii:[.025,.025,.025]}}]}),expectCode('SCULPT_REVISE_NO_CHANGE','No change'));
});

test('fixed scoping rejects reorder, re-typing, budget editing, duplicate IDs and missing guard',async()=>{
 await assert.rejects(reviseSculpt(plan,{...step,levels:[14]}),expectCode('SCULPT_REVISE_KEY','Not editable here'));
 await assert.rejects(reviseSculpt(plan,{...step,patches:[{id:'left-lid',set:{shape:'stroke'}}]}),expectCode('SCULPT_REVISE_KEY','Not editable here'));
 await assert.rejects(reviseSculpt(plan,{...step,patches:[{id:'left-lid',set:{maxTriangles:100000}}]}),expectCode('SCULPT_REVISE_KEY','Not editable here'));
 await assert.rejects(reviseSculpt(plan,{...step,patches:[...step.patches,...step.patches]}),expectCode('SCULPT_REVISE_ID','Duplicate'));
 await assert.rejects(reviseSculpt(plan,{...step,protect:[]}),expectCode('SCULPT_REVISE_REGION','1–16 protected'));
});

test('tint and material-slot renders both support an exact surface guard',async()=>{
 for(const finishMode of ['slots','tint']){
  const r=await reviseSculpt({...plan,finishMode},step);
  assert.ok(r.report.protect.every(z=>z.trianglesBefore>0&&z.added+z.removed===0));
 }
});


test('public CLI leaves a failed revision path nonexistent and publishes an independently rebakeable success',async()=>{
 const nonce=await mkdtemp(join(tmpdir(),'sculpt-revision-cli-'));
 const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
 try{
  const input=join(nonce,'base.json'),edit=join(nonce,'edit.json'),bad=join(nonce,'bad.json');
  const fail=join(nonce,'not-created'),ok=join(nonce,'created');
  await writeFile(input,JSON.stringify(plan));await writeFile(edit,JSON.stringify(step));
  await writeFile(bad,JSON.stringify({...step,protect:[{id:'locked-lid',min:[-.5,.13,.37],max:[-.22,.44,.72]}]}));
  const rejected=spawnSync(process.execPath,[cli,'sculpt-revise',input,bad,fail],{encoding:'utf8'});
  assert.equal(rejected.status,1,rejected.stderr);
  assert.match(rejected.stderr,/SCULPT_REVISE_PROTECTED/);
  await assert.rejects(access(fail),{code:'ENOENT'});
  const result=JSON.parse(execFileSync(process.execPath,[cli,'sculpt-revise',input,edit,ok],{encoding:'utf8'}));
  assert.equal(result.ok,true);
  const saved=JSON.parse(await readFile(join(ok,'plan.json'),'utf8'));
  assert.deepEqual(Buffer.from((await buildHeroSculptAsync(saved)).glb),await readFile(join(ok,'model.glb')));
 }finally{await rm(nonce,{recursive:true,force:true});}
});

test('stroke radius multiplier matches explicit replacement without changing any centerline points',async()=>{
 const brush={id:'left-lid',shape:'stroke',points:[[-.37,.23,.46,.105],[-.34,.27,.47,.09],[-.25,.24,.42,.07]],blend:.035};
 const input={...plan,brushes:[plan.brushes[0],brush]};
 const one={...step,patches:[{id:brush.id,scaleStrokeRadii:1.25}]};
 const explicit={...step,patches:[{id:brush.id,set:{points:brush.points.map(([x,y,z,r])=>[x,y,z,r*1.25])}}]};
 const r=await reviseSculpt(input,one),byHand=await reviseSculpt(input,explicit);
 assert.deepEqual(r.plan,byHand.plan);assert.deepEqual(r.glb,byHand.glb);
 assert.ok(JSON.stringify(one).length<JSON.stringify(explicit).length);
 await assert.rejects(reviseSculpt(plan,one),expectCode('SCULPT_REVISE_PATCH','Only an existing stroke'));
 await assert.rejects(reviseSculpt(input,{...one,patches:[{id:brush.id,scaleStrokeRadii:1.25,set:{blend:.09}}]}),
  expectCode('SCULPT_REVISE_PATCH','not both'));
 await assert.rejects(reviseSculpt(input,{...one,patches:[{id:brush.id,scaleStrokeRadii:0}]}),
  expectCode('SCULPT_REVISE_PATCH','positive multiplier'));
});

test('protected decimation and post-bake guard work together under an actual polygon cap',async()=>{
 const base={...plan,levels:[48],maxTriangles:8000,decimate:{maxError:.01}};
 await assert.rejects(reviseSculpt(base,step),expectCode('SCULPT_REVISE_PROTECTED'));
 const prepared={...base,decimate:{...base.decimate,protect:step.protect.map(({min,max})=>({min,max}))}};
 const r=await reviseSculpt(prepared,step);
 assert.ok(r.report.triangles.after<=8000);
 assert.ok(r.report.bake.tries[0].lockedVertices>100);
 assert.ok(r.report.protect.every(z=>z.added+z.removed===0));
});
