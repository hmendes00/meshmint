import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildLODs,RecipeError} from '../dist/index.js';

const lantern=()=>JSON.parse(readFileSync(new URL('../examples/starter-lantern.json',import.meta.url)));
const alternateRibs=['rib-1','rib-3','rib-5','rib-7'];

test('triangle collapse alone cannot halve a low-poly prop, recipe edits can',async()=>{
 const collapse=await buildLODs(lantern(),{levels:[{ratio:.5,maxError:.01}]});
 assert.equal(collapse.base.report.triangles,444);
 assert.ok(collapse.levels[0].report.triangles>400);
 assert.deepEqual(collapse.warnings.map(w=>w.code),['LOD_TARGET_MISSED']);

 const edited=await buildLODs(lantern(),{levels:[{ratio:.5,maxError:.01,sides:4,drop:alternateRibs}]});
 const l=edited.levels[0];
 // Collapse targets round up per material group, so the level lands at 224 rather than exactly 222.
 assert.equal(l.report.triangles,224);
 assert.deepEqual(edited.warnings,[]);
 assert.deepEqual(l.semantic.dropped,['rib-1','strut-1','rib-3','strut-3','rib-5','strut-5','rib-7','strut-7']);
 assert.deepEqual(l.semantic.resided,['pedestal','lower-trim','amber-core','light-cap','roof','finial']);
 assert.deepEqual(l.semantic.triangles,{before:444,after:228});
 assert.ok(l.collapseRatio>.9&&l.collapseRatio<1);
 assert.ok(!l.report.parts.some(p=>alternateRibs.includes(p.id)));
 assert.ok(edited.unchecked.some(u=>u.area==='recipe-edit-deviation'));
 assert.ok(!collapse.unchecked.some(u=>u.area==='recipe-edit-deviation'));
});

test('edits that already meet the ratio skip collapse',async()=>{
 const x=await buildLODs(lantern(),{levels:[{ratio:.9,maxError:.01,drop:['rib-*']}]});
 assert.equal(x.levels[0].collapseRatio,1);
 assert.deepEqual(x.levels[0].metrics,[]);
 assert.equal(x.levels[0].report.triangles,348);
});

test('levels apply their own edits independently',async()=>{
 const x=await buildLODs(lantern(),{levels:[{ratio:.8,maxError:.01,sides:6},{ratio:.5,maxError:.02,sides:4,drop:alternateRibs}]});
 assert.ok(x.levels[0].report.parts.some(p=>p.id==='rib-1'));
 assert.ok(!x.levels[1].report.parts.some(p=>p.id==='rib-1'));
 assert.ok(x.levels[1].report.triangles<x.levels[0].report.triangles);
});

test('dropping a socket or collider is refused and unmatched patterns warn',async()=>{
 const r={name:'marker prop',palette:{iron:'#555555'},parts:[
  {id:'body',shape:'cylinder',radius:.5,height:1,sides:16,material:'iron'},
  {id:'handle',parts:[{id:'grip',shape:'box',size:[.1,.4,.1],at:[0,.8,0],material:'iron'},{id:'hand',socket:'grip',at:[0,.8,0]}]}]};
 await assert.rejects(buildLODs(r,{levels:[{ratio:.5,maxError:.01,drop:['handle']}]}),
  e=>e instanceof RecipeError&&/socket or collider hand/.test(e.message));
 const x=await buildLODs(r,{levels:[{ratio:.5,maxError:.01,drop:['grip','spout-*'],sides:8}]});
 assert.deepEqual(x.levels[0].semantic.dropped,['grip']);
 assert.deepEqual(x.warnings.filter(w=>w.code==='LOD_DROP_UNMATCHED').map(w=>w.message),['No part ID matched spout-*.']);
});

test('bad edit values are rejected',async()=>{
 for(const level of [{ratio:.5,maxError:.01,sides:2},{ratio:.5,maxError:.01,bevel:true},{ratio:.5,maxError:.01,drop:'rib-*'},{ratio:.5,maxError:.01,simplify:true}])
  await assert.rejects(buildLODs(lantern(),{levels:[level]}),RecipeError,JSON.stringify(level));
});
