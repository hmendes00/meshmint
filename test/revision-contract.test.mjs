import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildAsync,checkRevision,snapshotRevision} from '../dist/index.js';
function recipe() {return {
 name:'contract-test',palette:{teal:'#467f85'},
 parts:[{id:'housing',shape:'box',size:[1,1,1],material:'teal',at:[0,1,0]},
  {id:'post',at:[3,0,1],rotate:[0,90,0],parts:[{id:'hook',at:[0,1,1],socket:'lantern'},{id:'profile',at:[0,0,0],collider:{box:[1,2,3]}}]}],
 clips:[{name:'Swing',duration:1,loop:true,tracks:[{node:'housing',move:[[0,0,0,0],[.5,.1,0,0],[1,0,0,0]]}]}]
 };}
const asset=async edit=>{const r=recipe();edit?.(r);return (await buildAsync(r,{strict:true})).glb};
test('art-only changes pass with correct world markers, box metadata and a named loop',async()=>{
 const a=await asset(),b=await asset(r=>{r.palette.teal='#bb7355';r.parts[0].bevel=.06});
 const check=checkRevision(a,b,{budget:{draws:1,triangles:1000,textures:0},require:{markers:2,clips:1}});
 assert.equal(check.pass,true);
 assert.deepEqual(check.before.clips,[{name:'Swing',from:0,to:1,loop:true}]);
 const hook=check.before.markers.find(m=>m.kind==='socket');assert.ok(Math.hypot(...hook.world.slice(12,15).map((v,i)=>v-[4,1,1][i]))<1e-12);
 assert.equal(check.before.metrics.triangles,12);assert.ok(check.after.metrics.triangles>12);
});
test('trap parent rotations, box sizes, removed clip and mobile limits',async()=>{
 const a=await asset(),b=await asset(r=>{r.parts[1].rotate=[0,30,0];r.parts[1].parts[1].collider.box=[2,2,3];r.clips[0].name='SwingFast'});
 const check=checkRevision(a,b,{budget:{bytes:100}});
 assert.equal(check.pass,false);
 for(const code of ['OVER_BUDGET','MARKER_POSITION','MARKER_BASIS','COLLIDER_SIZE','CLIP_REMOVED','CLIP_ADDED'])assert.ok(check.issues.some(x=>x.code===code),code);
});
test('trap time/loop changes and empty required coverage',async()=>{
 const a=await asset(),b=await asset(r=>{r.clips[0].loop=false;r.clips[0].duration=1.2;r.clips[0].tracks[0].move[2][0]=1.2});
 const check=checkRevision(a,b,{require:{markers:3,clips:2}});
 assert.deepEqual(check.issues.map(x=>x.code),['MISSING_COVERAGE','MISSING_COVERAGE','CLIP_CONTRACT']);
 assert.throws(()=>snapshotRevision(new Uint8Array(20)),/GLB/);
 assert.throws(()=>checkRevision(a,b,{budget:{triangle:100}}),/Unknown/);
});
test('public CLI returns nonzero and actionable JSON on bad revision', async()=>{
 const dir=mkdtempSync(join(tmpdir(),'revision-cli-'));
 try {
  const a=join(dir,'before.glb'),b=join(dir,'next.glb'),c=join(dir,'contract.json');
  writeFileSync(a,await asset());writeFileSync(b,await asset(r=>{r.parts[1].at=[3.04,0,1]}));writeFileSync(c,JSON.stringify({require:{markers:2}}));
  const result=spawnSync(process.execPath,['cli.mjs','revision-check',a,b,c],{encoding:'utf8'});
  assert.equal(result.status,1,result.stderr);
  assert.equal(JSON.parse(result.stdout).issues.filter(x=>x.code==='MARKER_POSITION').length,2);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('exact motion catches changed mid-pose despite a stable clip name and timeline',async()=>{
 const a=await asset(), b=await asset(r=>r.clips[0].tracks[0].move[1][1]=-.12);
 assert.equal(checkRevision(a,b).pass,true);
 const res=checkRevision(a,b,{exactMotion:true});
 assert.deepEqual(res.issues.map(x=>x.code),['TRACK_CHANGED']);
 assert.match(res.issues[0].id,/Swing.*housing.*translation/);
});
test('exact motion ignores moved binary offsets after swapping art',async()=>{
 const a=await asset(), b=await asset(r=>{r.parts[0].bevel=.1;r.palette.teal='#de552a'});
 assert.equal(checkRevision(a,b,{exactMotion:true}).pass,true);
});
test('a pass lists what was not compared, and exactMotion moves curves to checked',async()=>{
 const a=await asset(),b=await asset(r=>{r.clips[0].tracks[0].move[1]=[.5,.4,0,0]});
 const loose=checkRevision(a,b,{budget:{triangles:1000}});
 assert.equal(loose.pass,true);
 assert.deepEqual(loose.checked,['markers','clips','budget.triangles']);
 const curves=loose.unchecked.find(u=>u.area==='animation-curves');
 assert.equal(curves.enable,'exactMotion: true');
 assert.match(loose.unchecked.find(u=>u.area==='budget').reason,/bytes, draws, textures/);
 assert.ok(['geometry','materials'].every(area=>loose.unchecked.some(u=>u.area===area)));
 const exact=checkRevision(a,b,{exactMotion:true});
 assert.equal(exact.pass,false);
 assert.ok(exact.checked.includes('animation-curves'));
 assert.ok(!exact.unchecked.some(u=>u.area==='animation-curves'));
});
test('profiles expand to explicit checks and can be overridden',async()=>{
 const a=await asset();
 const recolor=await asset(r=>{r.palette.teal='#bb7355'});
 const reshaped=await asset(r=>{r.parts[0].size=[1.2,1,1]});
 const retimed=await asset(r=>{r.clips[0].tracks[0].move[1]=[.5,.4,0,0]});
 const m=checkRevision(a,recolor,{profile:'materials-only'});
 assert.equal(m.pass,true);assert.equal(m.profile,'materials-only');
 assert.ok(m.checked.includes('geometry')&&m.checked.includes('animation-curves'));
 const g=checkRevision(a,reshaped,{profile:'materials-only'});
 assert.deepEqual(g.issues.map(i=>[i.code,i.id]),[['GEOMETRY_CHANGED','/housing']]);
 assert.match(g.issues[0].detail,/moved 100\.00 mm/);
 // art-only lets the shape change but not the keyframes.
 assert.equal(checkRevision(a,reshaped,{profile:'art-only'}).pass,true);
 assert.ok(checkRevision(a,retimed,{profile:'art-only'}).issues.some(i=>i.code==='TRACK_CHANGED'));
 // animation-only is the reverse.
 assert.equal(checkRevision(a,retimed,{profile:'animation-only'}).pass,true);
 assert.equal(checkRevision(a,reshaped,{profile:'animation-only'}).pass,false);
 // An explicit option wins over the profile.
 assert.equal(checkRevision(a,retimed,{profile:'art-only',exactMotion:false}).pass,true);
 assert.throws(()=>checkRevision(a,a,{profile:'anything'}),/Unknown revision profile/);
});
