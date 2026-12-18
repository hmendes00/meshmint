import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {build,buildAsync,reviseAsset,reviseSummary,applyKnobs,inspectStaticGeometry} from '../dist/index.js';
import {builtinBakeCodec} from '../bake/command.mjs';
import {decodePng} from '../atlas/png.mjs';
import {kitContract} from '../kit-contract/command.mjs';
import {prepare,gradeTask} from '../bench/run.mjs';
import {readJSON,writeJSON} from '../bench/lib.mjs';

const here=p=>fileURLToPath(new URL(p,import.meta.url));
const door=JSON.parse(await readFile(here('../examples/kit-door.json'),'utf8'));
const doorRequest=JSON.parse(await readFile(here('../examples/kit-door-revise.json'),'utf8'));
const codes=(fn,code,path)=>assert.throws(fn,e=>{
 const d=e.diagnostics?.[0];assert.ok(d,e.message);assert.equal(d.code,code,d.message);if(path)assert.equal(d.path,path,d.message);return true;});
const rejects=async (p,code,path)=>{
 try{await p;}catch(e){const d=e.diagnostics?.[0];assert.ok(d,e.message);assert.equal(d.code,code,d.message);if(path)assert.equal(d.path,path,d.message);return d;}
 assert.fail('expected '+code);
};

test('done when: widen the kit doorway as much as the budget allows without moving the floor or sockets, in one call',async()=>{
 const r=await reviseAsset({recipe:door,...doorRequest},builtinBakeCodec);
 assert.equal(r.ok,true,r.explanation.join('\n'));
 assert.deepEqual(r.best.values,{opening:1.59});
 // The limit names the knob value, the check and the measured number.
 assert.equal(r.limits.length,1);
 assert.equal(r.limits[0].reason,'requirement');assert.equal(r.limits[0].blockedAt,1.6);
 assert.equal(r.limits[0].message,"opening 1.6 exceeds the recipe's triangles budget 340 (404)");
 assert.deepEqual(r.limits[0].failed.map(f=>f.check),['recipe-budget.triangles']);
 // The base failed the kit's playable zone; the revision clears it and keeps every connector.
 assert.equal(r.base.ok,false);assert.deepEqual(r.base.failed.map(f=>f.check),['kit.zone.opening']);
 for(const id of ['keep.floor','keep.socket.mate-west','keep.socket.mate-east','kit.marker.mate-west','kit.marker.mate-east','kit.zone.opening','keep.bounds.min.x','keep.bounds.max.x'])
  assert.ok(r.checked.includes(id)&&r.best.checks.find(c=>c.id===id).ok,id);
 assert.deepEqual(r.best.report.sockets,(await buildAsync(door)).report.sockets);
 assert.equal(r.best.report.triangles,340);assert.equal(r.diff.triangles.before,212);
 assert.ok(r.diff.parts.changed.some(p=>p.id==='lintel'&&p.bounds.after.size[0]===1.59));
 assert.deepEqual(r.diff.parts.added.length,8-4);
 assert.ok(r.search.candidates<=16,JSON.stringify(r.search));
 // The new recipe keeps its knobs, now reading back the new value.
 assert.deepEqual(r.best.recipe.knobs,door.knobs);
 assert.equal(r.best.recipe.parts[2].size[0],1.59);
 // The existing kit checker accepts the revised member against the kit-release profile.
 const root=await mkdtemp(join(tmpdir(),'revise-kit-'));
 try{
  await writeFile(join(root,'door.glb'),r.best.glb);
  await writeFile(join(root,'kit.json'),JSON.stringify({profile:{...doorRequest.require.kit,triangles:[100,340]},assets:[{id:'door',file:'door.glb'}]}));
  const kit=await kitContract(join(root,'kit.json'));
  assert.equal(kit.ok,true,JSON.stringify(kit.assets[0].issues));
 }finally{await rm(root,{recursive:true,force:true});}
 // Before and after, rendered with shared cameras on the CPU.
 const png=decodePng(Buffer.from(r.preview.compare.png));
 assert.equal(png.width,r.preview.compare.pixels.width);
 assert.deepEqual(r.preview.report.files,['before.png','after.png','compare.png']);
 assert.equal(r.unchecked.some(u=>u.area==='appearance'),false);
});

test('bench widen-doorway: ad-hoc knobs on a recipe without any, graded by the task check',async t=>{
 const root=await mkdtemp(join(tmpdir(),'revise-bench-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await prepare(root,['widen-doorway']);
 const dir=join(root,'widen-doorway'),recipe=await readJSON(join(dir,'wall.json'));
 assert.equal(recipe.knobs,undefined);
 // One "opening" knob: pillars and their colliders keep their outer edges, the lintel and trim follow.
 const pair=(l,r,field,scale,offset)=>[{part:l,field,scale:-scale,offset:-offset},{part:r,field,scale,offset}];
 const knobs={opening:{range:[0.9,2],step:0.01,bind:[
  {part:'pillar-left',field:'size.0',scale:-.5,offset:1.2},{part:'pillar-right',field:'size.0',scale:-.5,offset:1.2},...pair('pillar-left','pillar-right','at.0',.25,.6),
  {part:'col-left',field:'collider.box.0',scale:-.5,offset:1.2},{part:'col-right',field:'collider.box.0',scale:-.5,offset:1.2},...pair('col-left','col-right','at.0',.25,.6),
  {part:'lintel',field:'size.0'},{part:'col-lintel',field:'collider.box.0'},{part:'head',field:'size.0'},...pair('jamb-left','jamb-right','at.0',.5,-.03)]}};
 const r=await reviseAsset({recipe,knobs,change:[{knob:'opening',toward:'+',until:'pass'}],keep:{sockets:true,bounds:['x','y']},
  require:{clearance:[{id:'cart',min:[-.65,.02,-.5],max:[.65,2,.5],colliders:true}]}});
 assert.equal(r.ok,true,r.explanation.join('\n'));
 assert.deepEqual(r.best.values,{opening:1.42});
 assert.match(r.limits[0].message,/^opening 1\.41 puts \d+ triangles into clearance zone cart \(first: jamb-(left|right)\)$/);
 assert.equal(r.knobs[0].source,'request');assert.equal(r.best.recipe.knobs,undefined);
 await writeJSON(join(dir,'out/wall.json'),r.best.recipe);
 await writeJSON(join(dir,'result.json'),{status:'done'});
 const g=await gradeTask('widen-doorway',dir);
 assert.equal(g.outcome,'pass',JSON.stringify(g.checks.filter(c=>!c.pass)));
});

test('knob validation: unknown part, missing field, non-numeric field, value outside the range, with codes and paths',async()=>{
 const one=bind=>({...door,knobs:{w:{range:[0,1],bind:[bind]}}});
 codes(()=>build(one({part:'nope',field:'size.0'})),'KNOB_PART','$.knobs.w.bind.0.part');
 codes(()=>build(one({part:'lintel',field:'size.3'})),'KNOB_FIELD','$.knobs.w.bind.0.field');
 codes(()=>build(one({part:'lintel',field:'radius'})),'KNOB_FIELD','$.knobs.w.bind.0.field');
 codes(()=>build(one({part:'lintel',field:'material'})),'KNOB_FIELD_TYPE','$.knobs.w.bind.0.field');
 codes(()=>build(one({part:'lintel',field:'size'})),'KNOB_FIELD_TYPE','$.knobs.w.bind.0.field');
 codes(()=>build(one({part:'lintel',field:'size.0',scale:0})),'KNOB_BINDING','$.knobs.w.bind.0.scale');
 codes(()=>build(one({part:'lintel',field:'size.0',extra:1})),'UNKNOWN_KEY','$.knobs.w.bind.0.extra');
 codes(()=>build({...door,knobs:{w:{range:[1,0],bind:[{part:'lintel',field:'size.0'}]}}}),'KNOB_RANGE','$.knobs.w.range');
 codes(()=>build({...door,knobs:{w:{range:[0,1],bind:[{part:'lintel',field:'size.0'},{part:'lintel',field:'size.0',scale:2}]}}}),'KNOB_CONFLICT','$.knobs.w.bind.1');
 codes(()=>build({...door,knobs:{'1w':{range:[0,1],bind:[{part:'lintel',field:'size.0'}]}}}),'KNOB_NAME','$.knobs.1w');
 // Values: outside the range, unknown knob; and in a request.
 codes(()=>applyKnobs(door,{opening:1.8}),'KNOB_RANGE','$values.opening');
 codes(()=>applyKnobs(door,{width:1}),'KNOB_UNKNOWN','$values.width');
 await rejects(reviseAsset({recipe:door,change:[{knob:'opening',target:2}]}),'KNOB_RANGE','$revise.change.0.target');
 await rejects(reviseAsset({recipe:door,change:[{knob:'width',toward:'+'}]}),'KNOB_UNKNOWN','$revise.change.0.knob');
 await rejects(reviseAsset({recipe:door,change:[{knob:'opening'}]}),'REVISE_CHANGE','$revise.change.0');
 await rejects(reviseAsset({recipe:door,knobs:{opening:{range:[0,1],bind:[{part:'head',field:'size.1'}]}},change:[{knob:'opening',toward:'+'}]}),'KNOB_NAME','$revise.knobs.opening');
 await rejects(reviseAsset({recipe:door,knobs:{trim:{range:[0,2],bind:[{part:'head',field:'size.0'}]}},change:[{knob:'trim',toward:'+'}]}),'KNOB_CONFLICT','$revise.knobs.trim');
 await rejects(reviseAsset({recipe:door,change:[{knob:'opening',toward:'+'}],keep:{parts:['gone-*']}}),'REVISE_KEEP','$revise.keep.parts.0');
 await rejects(reviseAsset({recipe:door,change:[{knob:'opening',toward:'+'}],require:{kit:{openingFit:{}}}}),'REVISE_REQUIRE','$revise.require.kit.openingFit');
 const {knobs:_,...plain}=door;
 await rejects(reviseAsset({recipe:plain,change:[{knob:'opening',toward:'+'}]}),'KNOB','$revise.knobs');
 // A knob reads its current value back from the recipe; writing it changes nothing.
 const same=applyKnobs(door,{opening:.9});
 assert.deepEqual(same.recipe,door);assert.equal(same.fields.length,15);assert.ok(same.fields.every(f=>f.before===f.after));
});

test('knobs never change the build: identical GLB and report with and without them',async()=>{
 const {knobs:_,...plain}=door;
 const a=build(door),b=build(plain);
 assert.deepEqual(a.glb,b.glb);assert.deepEqual(a.report,b.report);
 const r=await reviseAsset({recipe:door,...doorRequest,preview:false});
 const p=await reviseAsset({recipe:plain,knobs:door.knobs,...doorRequest,preview:false});
 assert.deepEqual(p.best.glb,r.best.glb);assert.deepEqual(p.best.values,r.best.values);
});

test('deterministic: the same request gives the same result twice',async()=>{
 const a=await reviseAsset({recipe:door,...doorRequest},builtinBakeCodec),b=await reviseAsset({recipe:door,...doorRequest},builtinBakeCodec);
 assert.deepEqual(reviseSummary(a),reviseSummary(b));
 assert.deepEqual(a.best.glb,b.best.glb);assert.deepEqual(a.preview.compare.png,b.preview.compare.png);
});

test('infeasible: ok false, nothing chosen, and each blocking requirement named with the values where it flips',async()=>{
 const zone={id:'wide-cart',min:[-.73,.05,-.3],max:[.73,1.5,.3]};
 const r=await reviseAsset({recipe:door,change:[{knob:'opening',toward:'+'}],keep:{sockets:true,floor:true},require:{clearance:[zone]}});
 assert.equal(r.ok,false);assert.equal(r.best,undefined);assert.equal(r.limits.length,0);
 const by=Object.fromEntries(r.blocking.map(b=>[b.check,b]));
 assert.deepEqual(Object.keys(by).sort(),['clearance.wide-cart','recipe-budget.triangles']);
 // The budget allows up to 1.59; the cart needs 1.62 (jambs are 0.08 m wide).
 assert.deepEqual(by['recipe-budget.triangles'].passes,[[.8,1.59]]);assert.deepEqual(by['recipe-budget.triangles'].fails,[[1.6,1.7]]);
 assert.deepEqual(by['clearance.wide-cart'].passes,[[1.62,1.7]]);assert.deepEqual(by['clearance.wide-cart'].fails,[[.8,1.61]]);
 assert.match(r.explanation[0],/^No candidate passes every check/);
 assert.ok(r.explanation.some(l=>/recipe-budget\.triangles fails at opening 1\.6–1\.7 and passes at 0\.8–1\.59/.test(l)),r.explanation.join('\n'));
 // The CLI writes the report only, and exits 1.
 const root=await mkdtemp(join(tmpdir(),'revise-cli-'));
 try{
  await writeFile(join(root,'revise.json'),JSON.stringify({change:[{knob:'opening',toward:'+'}],require:{clearance:[zone]}}));
  const cli=spawnSync(process.execPath,[here('../cli.mjs'),'revise',here('../examples/kit-door.json'),'revise.json','out'],{cwd:root,encoding:'utf8'});
  assert.equal(cli.status,1,cli.stderr);
  const v=JSON.parse(cli.stdout);assert.equal(v.ok,false);assert.deepEqual(v.files,['report.json']);
  await assert.rejects(access(join(root,'out','model.glb')));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('two knobs: a joint seed when neither knob alone passes, then coordinate descent on each goal',async()=>{
 // Clear height under the door head; the lintel above shrinks to keep the 2 m module.
 const height={range:[1.4,1.8],step:.01,bind:[
  {part:'jamb-west',field:'size.1'},{part:'jamb-west',field:'at.1',scale:.5},{part:'jamb-east',field:'size.1'},{part:'jamb-east',field:'at.1',scale:.5},
  {part:'head',field:'at.1',offset:.04},{part:'studs',field:'at.1',offset:.04},
  {part:'lintel',field:'size.1',scale:-1,offset:1.92},{part:'lintel',field:'at.1',scale:.5,offset:1.04},
  {part:'col-lintel',field:'collider.box.1',scale:-1,offset:1.92},{part:'col-lintel',field:'at.1',scale:.5,offset:1.04}]};
 const request={recipe:door,knobs:{height},change:[{knob:'opening',toward:'+'},{knob:'height',target:1.75}],keep:{sockets:true,floor:true,bounds:['x','max.y']},
  require:{clearance:[{id:'cart',min:[-.6,.05,-.3],max:[.6,1.7,.3],colliders:true}]}};
 const r=await reviseAsset(request);
 assert.equal(r.ok,true,r.explanation.join('\n'));
 assert.deepEqual(r.best.values,{opening:1.59,height:1.75});
 assert.equal(r.search.strategy,'coordinate-descent');assert.equal(r.search.jointSeed,true);assert.equal(r.search.converged,true);
 assert.equal(r.base.ok,false);
 const [w,h]=r.limits;
 assert.equal(w.reason,'requirement');assert.equal(w.message,"opening 1.6 (with height 1.75) exceeds the recipe's triangles budget 340 (404)");
 assert.equal(h.reason,'target');
 assert.ok(r.search.candidates<=r.search.maxCandidates);
 const again=await reviseAsset(request);assert.deepEqual(reviseSummary(again),reviseSummary(r));
 // Bounds and sockets held, and the new frame really is taller.
 const geo=inspectStaticGeometry(r.best.glb);assert.ok(Math.abs(geo.bounds.max[1]-2)<1e-6);
 assert.equal(r.best.recipe.parts[3].parts[0].size[1],1.75);
});

test('keep regions, parts and the art-only profile hold or name what moved; until pass stops at the base when it already passes',async()=>{
 // The west wall is kept exactly, so the opening can only grow on the east side: no symmetric knob value keeps it.
 const r=await reviseAsset({recipe:door,change:[{knob:'opening',toward:'+'}],keep:{regions:[{id:'west-face',min:[-1,.5,.19],max:[-.9,1.5,.21]}],parts:['wall-west']}});
 assert.equal(r.best.values.opening,.9);
 assert.ok(r.warnings.some(w=>w.code==='REVISE_UNCHANGED'));
 assert.match(r.limits[0].message,/^opening 0\.91 changes kept region west-face: \d+ triangles removed, \d+ added; moves kept part wall-west/);
 // art-only keeps markers: the colliders follow the knob, so the profile blocks any change.
 const p=await reviseAsset({recipe:door,change:[{knob:'opening',toward:'+'}],keep:{profile:'art-only'}});
 assert.match(p.limits[0].message,/breaks the art-only contract: COLLIDER_SIZE col-east/);
 const u=await reviseAsset({recipe:door,change:[{knob:'opening',toward:'-',until:'pass'}]});
 assert.equal(u.best.values.opening,.9);assert.equal(u.limits[0].reason,'unchanged');
 assert.ok(u.unchecked.some(x=>x.area==='interface')&&u.unchecked.some(x=>x.area==='requirements'));
});
